import { startRiver } from "./start";
// The rigged sailor: loads, sits, hikes, ducks under the boom through a tack, changes hands,
// settles on the new side and goes in the water in a capsize. Saves a close-up of each from
// three fixed cameras, and checks the head stays under the boom whenever the boom is over it.
// Run after `npm run build`: npx playwright test tests/e2e/sailor.spec.ts
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { Boat } from "../../src/sim/boat";
import type { InputEvent, Key } from "../../src/sim/race";

const shots = ".artifacts/screens/sailor/";
const GO = 163;
const T0 = GO + 470;
const CAMERAS = ["abeam", "cockpit", "quarter"] as const;
type SailorSeen = NonNullable<ReturnType<Window["__tomtom"]["sailor"]>>;
type Moment = "now" | "ducked" | "crossing" | "swimming" | "climbing";

const hold = (key: Key, from: number, to: number): InputEvent[] => [
  { tick: from, type: "down", key },
  { tick: to, type: "up", key },
];

// Luff up at the start so the rivals sail clear, then bear away onto a close reach on port tack.
const opening: InputEvent[] = [
  ...hold("ArrowLeft", GO + 10, GO + 50),
  ...hold("c", GO + 50, GO + 52),
  ...hold("ArrowRight", GO + 330, GO + 342),
  ...hold("c", GO + 342, GO + 344),
];
const tack = hold("ArrowLeft", T0, T0 + 200);
const capsize = [...hold("ArrowRight", T0, T0 + 14), ...hold("ArrowUp", T0, T0 + 900), ...hold("d", T0 + 30, T0 + 900)];

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function sailTo(page: Page, url: string, events: InputEvent[], tick: number) {
  const pinned = url.includes("quality=") ? url : url + (url.includes("?") ? "&" : "?") + "quality=high";
  await page.goto(pinned);
  if (!pinned.includes("debugCam=")) await startRiver(page);
  await page.waitForFunction(() => window.__tomtom?.frames() > 10 && window.__tomtom.sailor()?.rigged === true);
  await page.evaluate((script) => window.__tomtom.replayRig(script as never), [...opening, ...events]);
  await page.waitForFunction((until) => window.__tomtom.state().tick >= until, tick, { timeout: 60_000 });
}

/**
 * Runs the same replay once per camera and saves a screenshot at the first frame the moment holds.
 * Returns the sailor and boat as they were on that frame.
 */
async function capture(page: Page, name: string, events: InputEvent[], from: number, moment: Moment = "now") {
  let seen: { sailor: SailorSeen; boat: Boat } | null = null;
  for (const camera of CAMERAS) {
    await sailTo(page, "/?debugCam=" + camera, events, from);
    const handle = await page.waitForFunction((want) => {
      const sailor = window.__tomtom.sailor();
      const { boat } = window.__tomtom.state();
      if (!sailor) return false;
      const holds = want === "now"
        || (want === "ducked" && sailor.boomClear !== null && sailor.duck > 0.8)
        || (want === "crossing" && boat.tack === "starboard" && Math.abs(sailor.x) < 0.1)
        || (want === "swimming" && boat.recover > 0.9 && boat.recover < 1.25)
        || (want === "climbing" && boat.recover > 0 && boat.recover < 0.62);
      return holds ? { sailor, boat: { ...boat, wake: [] } } : false;
    }, moment, { timeout: 30_000, polling: "raf" });
    await page.screenshot({ path: `${shots}${name}-${camera}.png` });
    seen = (await handle.jsonValue()) as { sailor: SailorSeen; boat: Boat };
  }
  return seen!;
}

test.describe("rigged sailor", () => {
  test.setTimeout(300_000);

  test("sitting on the windward side, hands on the tiller extension and the sheet", async ({ page }) => {
    const errors = watchErrors(page);
    const { sailor, boat } = await capture(page, "sitting", [], T0);
    expect(boat.tack).toBe("port");
    expect(sailor.x).toBeLessThan(-0.35); // port tack: the windward side is port
    expect(sailor.seat).toBeGreaterThan(0.95);
    expect(sailor.hike).toBeLessThan(0.05);
    expect(sailor.duck).toBeLessThan(0.05);
    expect(sailor.rightSteers).toBe(1); // on the port side the right hand is the aft one
    expect(sailor.headTop[1]).toBeGreaterThan(0.9);
    // The steering hand is aft of the sheet hand.
    expect(sailor.tillerHand[2]).toBeGreaterThan(sailor.sheetHand[2]);
    expect(errors).toEqual([]);
  });

  test("hiking out", async ({ page }) => {
    const errors = watchErrors(page);
    const { sailor } = await capture(page, "hiking", hold("a", T0 - 90, T0 + 400), T0);
    expect(sailor.hike).toBeGreaterThan(0.9);
    expect(sailor.x).toBeLessThan(-0.55);
    expect(sailor.headTop[0]).toBeLessThan(-0.8); // head well outboard of the gunwale
    expect(errors).toEqual([]);
  });

  test("tack: duck under the boom, cross, change hands, settle to starboard", async ({ page }) => {
    const errors = watchErrors(page);
    // Mid-tack: the boom is over the sailor's head.
    const ducked = await capture(page, "tack-duck", tack, T0, "ducked");
    expect(ducked.sailor.boomClear).toBeGreaterThan(0);
    // Crossing the middle of the boat, facing forward.
    await capture(page, "tack-cross", tack, T0, "crossing");
    // Settled on the new side: seated to starboard, boom to port, the left hand now steering.
    const settled = await capture(page, "starboard-tack", tack, T0 + 420);
    expect(settled.boat.tack).toBe("starboard");
    expect(settled.boat.boom).toBeLessThan(0);
    expect(settled.sailor.x).toBeGreaterThan(0.35);
    expect(settled.sailor.seat).toBeGreaterThan(0.95);
    expect(settled.sailor.duck).toBeLessThan(0.05);
    expect(settled.sailor.rightSteers).toBe(0);
    expect(errors).toEqual([]);
  });

  test("the head stays below the boom all through a tack and a gybe", async ({ page }) => {
    const errors = watchErrors(page);
    const worst = async (events: InputEvent[], until: number) => {
      await sailTo(page, "/?debugCam=quarter", events, T0);
      return page.evaluate(async (end) => {
        let least = Infinity;
        let at = "";
        let under = 0;
        let passes = 0;
        let offRod = 0;
        let handsJump = 0;
        let jumpAt = "";
        let last: number[] | null = null;
        let lastAcross: number | null = null;
        let lastBelow = Infinity;
        let before = performance.now();
        while (window.__tomtom.state().tick < end) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          // A slow frame covers more time, so steps are scaled to a 60 Hz frame.
          const now = performance.now();
          const frames = Math.max(1, (now - before) / (1000 / 60));
          before = now;
          const sailor = window.__tomtom.sailor()!;
          const where = `duck ${sailor.duck.toFixed(2)}, seat ${sailor.seat.toFixed(2)}, x ${sailor.x.toFixed(2)}, boom ${window.__tomtom.state().boat.boom.toFixed(2)}`;
          if (sailor.boomClear !== null) {
            under++;
            if (sailor.boomClear < least) {
              least = sailor.boomClear;
              at = where;
            }
          }
          // The boom can cross the head between two frames, as it does when it slams over in a gybe:
          // then the head must have been below it on both.
          if (sailor.boomAcross !== null && lastAcross !== null && Math.sign(sailor.boomAcross) !== Math.sign(lastAcross)) {
            passes++;
            const lower = Math.min(sailor.boomBelow, lastBelow);
            if (lower < least) {
              least = lower;
              at = "boom passing over, " + where;
            }
          }
          lastAcross = sailor.boomAcross;
          lastBelow = sailor.boomBelow;
          if (sailor.swim < 0.01) offRod = Math.max(offRod, sailor.extensionOff ?? 0);
          const hands = [...sailor.tillerHand, ...sailor.sheetHand];
          if (last) {
            for (let i = 0; i < 6; i++) {
              const stepped = Math.abs(hands[i] - last[i]) / frames;
              if (stepped > handsJump) {
                handsJump = stepped;
                jumpAt = `${i < 3 ? "tiller" : "sheet"} hand ${"xyz"[i % 3]}, duck ${sailor.duck.toFixed(2)}, seat ${sailor.seat.toFixed(2)}, x ${sailor.x.toFixed(2)}, right steers ${sailor.rightSteers.toFixed(2)}`;
              }
            }
          }
          last = hands;
        }
        return { least, at, under, passes, offRod, handsJump, jumpAt, tack: window.__tomtom.state().boat.tack };
      }, until);
    };
    const tacked = await worst(tack, T0 + 420);
    console.log(`tack: boom over the head for ${tacked.under} frames and across it ${tacked.passes} times, least clearance ${tacked.least.toFixed(3)} m (${tacked.at}); largest hand step ${tacked.handsJump.toFixed(3)} m per 60 Hz frame (${tacked.jumpAt}); grip at most ${(tacked.offRod * 1000).toFixed(1)} mm off the drawn extension`);
    expect(tacked.tack).toBe("starboard");
    expect(tacked.under).toBeGreaterThan(3);
    expect(tacked.least).toBeGreaterThan(0);
    expect(tacked.handsJump).toBeLessThan(0.12); // the tiller extension and sheet never jump, nor does the duck snap
    expect(tacked.offRod).toBeLessThan(0.01);
    // Gybe: bear away until the wind crosses the stern.
    const gybed = await worst(hold("ArrowRight", T0, T0 + 330), T0 + 520);
    console.log(`gybe: boom over the head for ${gybed.under} frames and across it ${gybed.passes} times, least clearance ${gybed.least.toFixed(3)} m (${gybed.at}); grip at most ${(gybed.offRod * 1000).toFixed(1)} mm off the drawn extension`);
    expect(gybed.tack).toBe("starboard");
    // The check must have something to check: the boom was seen over the head, or seen to cross it.
    expect(gybed.under + gybed.passes).toBeGreaterThan(0);
    expect(Number.isFinite(gybed.least)).toBe(true);
    expect(gybed.least).toBeGreaterThan(0);
    expect(gybed.offRod).toBeLessThan(0.01);
    expect(errors).toEqual([]);
  });

  // Review finding: hiked out and forward with the helm hard over, the hand was 11.4 cm past the end of the extension.
  test("keeps hold of the tiller extension hiked out and forward with the helm hard over", async ({ page }) => {
    const errors = watchErrors(page);
    const keys = (["a", "w", "ArrowLeft"] as const).flatMap((key) => hold(key, T0, T0 + 600));
    await sailTo(page, "/?debugCam=portquarter", keys, T0);
    const seen = await page.evaluate(async (end) => {
      let offRod = 0;
      let furthest = 0;
      let samples = 0;
      let shot = false;
      while (window.__tomtom.state().tick < end) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const sailor = window.__tomtom.sailor()!;
        const { boat } = window.__tomtom.state();
        if (sailor.extensionOff === null || sailor.swim > 0.01) continue;
        samples++;
        offRod = Math.max(offRod, sailor.extensionOff);
        // Tiller end in the boat's frame, as src/render/boat.ts places it (TILLER_LEN 0.72, TILLER_Y 0.43, RUDDER_Z 1.25, 35° of helm).
        const helm = (boat.steer * 35 * Math.PI) / 180;
        const tip = [-Math.sin(helm) * 0.72, 0.43, 1.25 - Math.cos(helm) * 0.72];
        furthest = Math.max(furthest, Math.hypot(...sailor.tillerHand.map((v, i) => v - tip[i])));
        if (!shot && sailor.hike > 0.95 && boat.steer < -0.95 && boat.fore > 0.8) {
          shot = true;
          document.documentElement.dataset.reach = "1";
        }
      }
      return { offRod, furthest, samples, shot };
    }, T0 + 110);
    await page.screenshot({ path: shots + "reach-helm-over.png" });
    console.log(`A+W+Left: steering hand at most ${(seen.furthest * 100).toFixed(1)} cm from the tiller's end, grip at most ${(seen.offRod * 1000).toFixed(1)} mm off the drawn extension, over ${seen.samples} frames`);
    expect(seen.samples).toBeGreaterThan(30);
    expect(seen.shot).toBe(true);
    expect(seen.furthest).toBeLessThanOrEqual(0.7);
    expect(seen.offRod).toBeLessThan(0.01);
    expect(errors).toEqual([]);
  });

  // Review finding: the ghost was styled once, before its sailor model had loaded, so the sailor stayed solid.
  test("the ghost's sailor is as see-through as its boat and casts no shadow", async ({ page }) => {
    const errors = watchErrors(page);
    const best = JSON.stringify({ finishTime: 327.4, events: JSON.parse(readFileSync("tests/fixtures/learn-script.json", "utf8")) });
    await page.addInitScript((saved) => localStorage.setItem("tom-tom-ghost-v7", saved), best);
    await page.goto("/?quality=high&debugCam=portquarter&debugBoat=ghost");
    await page.waitForFunction(() => window.__tomtom?.frames() > 10 && window.__tomtom.ghostSailor() !== null);
    const look = await page.evaluate(() => window.__tomtom.ghostSailor()!);
    expect(look.transparent).toBe(true);
    expect(look.opacity).toBeCloseTo(0.35, 5);
    expect(look.depthWrite).toBe(false);
    expect(look.castShadow).toBe(false);
    // Kit region ids in the texture's alpha would make the opacity patchy; the ghost's copy is opaque throughout.
    expect(look.lowestAlpha).toBe(255);
    // Tom Tom sits head to wind while the ghost sails on, so the ghost is seen on its own.
    await page.evaluate((script) => window.__tomtom.replayRig(script as never), [
      ...hold("ArrowLeft", GO + 10, GO + 50), ...hold("c", GO + 50, GO + 52),
    ]);
    await page.waitForFunction((until) => window.__tomtom.state().tick >= until && window.__tomtom.ghost().visible, GO + 420, { timeout: 60_000 });
    await page.screenshot({ path: ".artifacts/screens/ghost-sailor.png" });
    expect(errors).toEqual([]);
  });

  test("capsize: into the water, then back aboard", async ({ page }) => {
    const errors = watchErrors(page);
    const swimming = await capture(page, "capsize", capsize, T0, "swimming");
    expect(swimming.sailor.swim).toBeGreaterThan(0.8);
    await capture(page, "capsize-climb", capsize, T0, "climbing");
    // Back aboard and seated again a moment after she is righted.
    await page.waitForFunction(() => window.__tomtom.state().boat.recover <= 0, undefined, { timeout: 30_000 });
    await page.waitForTimeout(1200);
    const after = await page.evaluate(() => window.__tomtom.sailor()!);
    expect(after.swim).toBeLessThan(0.05);
    expect(after.seat).toBeGreaterThan(0.9);
    expect(errors).toEqual([]);
  });

  // Review finding: the pose kept its history by rendered frames, so going back to tick 673 of a paused replay
  // drew the cap 56 cm from where live play had it. tests/sailor-replay.test.ts holds the pose track to this;
  // here the game itself is taken there.
  test("a replay taken to a tick shows the sailor live play showed there", async ({ page }) => {
    const errors = watchErrors(page);
    await sailTo(page, "/?debugCam=quarter", capsize, T0);
    // Live play: the sailor on every frame through the capsize, by the tick the frame showed.
    const live = await page.evaluate(async (end) => {
      const seen: Record<number, { head: number[]; hand: number[]; swim: number }> = {};
      while (window.__tomtom.state().tick < end) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const sailor = window.__tomtom.sailor()!;
        seen[window.__tomtom.state().tick] = { head: sailor.headTop, hand: sailor.tillerHand, swim: sailor.swim };
      }
      return seen;
    }, T0 + 420);
    const shown = Object.keys(live).map(Number);
    const nearest = (tick: number) => shown.reduce((a, b) => (Math.abs(b - tick) < Math.abs(a - tick) ? b : a));
    // The replay of the race so far, opened as the "Watch replay" button opens it.
    await page.evaluate(() => document.getElementById("watch")!.click());
    const scrub = page.getByRole("slider", { name: "Replay position" });
    const taken = async (tick: number) => {
      await scrub.fill(String(tick));
      return page.evaluate(async () => {
        for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
        const sailor = window.__tomtom.sailor()!;
        return { tick: window.__tomtom.state().tick, head: sailor.headTop, hand: sailor.tillerHand, off: sailor.extensionOff };
      });
    };
    const apart = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    let worst = 0;
    // Tick 673 as she heels, in the water, climbing back aboard, and righted and going over again; then back
    // to the first, as the review did.
    const ticks = [T0 + 40, T0 + 130, T0 + 170, T0 + 250, T0 + 400, T0 + 40].map(nearest);
    for (const tick of ticks) {
      const replayed = await taken(tick);
      expect(replayed.tick).toBe(tick);
      const cap = apart(replayed.head, live[tick].head);
      const hand = apart(replayed.hand, live[tick].hand);
      worst = Math.max(worst, cap, hand);
      expect(cap, `cap at tick ${tick}`).toBeLessThan(0.01);
      expect(hand, `steering hand at tick ${tick}`).toBeLessThan(0.01);
      // And the hand is on the extension as it is drawn there.
      if (live[tick].swim < 0.01) expect(replayed.off, `grip off the extension at tick ${tick}`).toBeLessThan(0.01);
    }
    console.log(`replay taken to ticks ${ticks.join(", ")}: cap and steering hand at most ${(worst * 1000).toFixed(2)} mm from live play`);
    await page.screenshot({ path: shots + "replay-tick.png" });
    expect(errors).toEqual([]);
  });

  test("four rigged sailors within the budget; the stand-in still works", async ({ page }) => {
    const errors = watchErrors(page);
    await sailTo(page, "/?debugCam=abeam", [], T0);
    const cost = await page.evaluate(() => ({
      boatMs: window.__tomtom.boatMs(),
      rigged: [0, 1, 2, 3].map((i) => window.__tomtom.sailor(i)?.rigged),
    }));
    console.log(`4 boats with rigged sailors: ${cost.boatMs.toFixed(3)} ms CPU per frame`);
    expect(cost.rigged).toEqual([true, true, true, true]);
    expect(cost.boatMs).toBeLessThan(1.0);
    // Rivals wear their own colours on the same model.
    await page.goto("/?quality=high");
    await startRiver(page);
    await page.waitForFunction(() => window.__tomtom?.frames() > 10 && window.__tomtom.sailor(3)?.rigged === true);
    await page.waitForFunction(() => window.__tomtom.state().tick >= 150);
    await page.screenshot({ path: shots + "fleet-start.png" });

    // Without the model the boat keeps its procedural sailor.
    await page.goto("/?quality=high&debugCam=abeam&sailor=standin");
    await page.waitForFunction(() => window.__tomtom?.frames() > 30);
    expect(await page.evaluate(() => window.__tomtom.sailor()?.rigged)).toBe(false);
    await page.screenshot({ path: shots + "standin.png" });
    expect(errors).toEqual([]);
  });
});

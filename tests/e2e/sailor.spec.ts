// The rigged sailor: loads, sits, hikes, ducks under the boom through a tack, changes hands,
// settles on the new side and goes in the water in a capsize. Saves a close-up of each from
// three fixed cameras, and checks the head stays under the boom whenever the boom is over it.
// Run after `npm run build`: npx playwright test tests/e2e/sailor.spec.ts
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
  await page.goto(url);
  await page.waitForFunction(() => window.__tomtom?.frames() > 10 && window.__tomtom.sailor()?.rigged === true);
  await page.evaluate((script) => window.__tomtom.replay(script as never), [...opening, ...events]);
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
        let handsJump = 0;
        let jumpAt = "";
        let last: number[] | null = null;
        let before = performance.now();
        while (window.__tomtom.state().tick < end) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          // A slow frame covers more time, so steps are scaled to a 60 Hz frame.
          const now = performance.now();
          const frames = Math.max(1, (now - before) / (1000 / 60));
          before = now;
          const sailor = window.__tomtom.sailor()!;
          if (sailor.boomClear !== null) {
            under++;
            if (sailor.boomClear < least) {
              least = sailor.boomClear;
              at = `duck ${sailor.duck.toFixed(2)}, seat ${sailor.seat.toFixed(2)}, x ${sailor.x.toFixed(2)}, boom ${window.__tomtom.state().boat.boom.toFixed(2)}`;
            }
          }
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
        return { least, at, under, handsJump, jumpAt, tack: window.__tomtom.state().boat.tack };
      }, until);
    };
    const tacked = await worst(tack, T0 + 420);
    console.log(`tack: boom over the head for ${tacked.under} frames, least clearance ${tacked.least.toFixed(3)} m (${tacked.at}); largest hand step ${tacked.handsJump.toFixed(3)} m per 60 Hz frame (${tacked.jumpAt})`);
    expect(tacked.tack).toBe("starboard");
    expect(tacked.under).toBeGreaterThan(3);
    expect(tacked.least).toBeGreaterThan(0);
    expect(tacked.handsJump).toBeLessThan(0.12); // the tiller extension and sheet never jump, nor does the duck snap
    // Gybe: bear away until the wind crosses the stern.
    const gybed = await worst(hold("ArrowRight", T0, T0 + 330), T0 + 520);
    console.log(`gybe: boom over the head for ${gybed.under} frames, least clearance ${gybed.least.toFixed(3)} m (${gybed.at})`);
    expect(gybed.tack).toBe("starboard");
    expect(gybed.least).toBeGreaterThan(0);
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
    await page.goto("/");
    await page.waitForFunction(() => window.__tomtom?.frames() > 10 && window.__tomtom.sailor(3)?.rigged === true);
    await page.waitForFunction(() => window.__tomtom.state().tick >= 150);
    await page.screenshot({ path: shots + "fleet-start.png" });

    // Without the model the boat keeps its procedural sailor.
    await page.goto("/?debugCam=abeam&sailor=standin");
    await page.waitForFunction(() => window.__tomtom?.frames() > 30);
    expect(await page.evaluate(() => window.__tomtom.sailor()?.rigged)).toBe(false);
    await page.screenshot({ path: shots + "standin.png" });
    expect(errors).toEqual([]);
  });
});

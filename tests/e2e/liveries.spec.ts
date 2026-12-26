import { startRiver } from "./start";
// Club liveries: every rival model is painted as its club boat (sail cloth, hull, name art, life jackets),
// the two-up boat carries two sailors, painted textures are shared between races and freed, and the cost
// stays within the budget. Saves close-ups under .artifacts/screens/liveries/.
// Run after `npm run build`: npx playwright test tests/e2e/liveries.spec.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { FLEET, pickRivals } from "../../src/sim/fleet";
import type { InputEvent, Key } from "../../src/sim/race";

const shots = ".artifacts/screens/liveries/";
/** The recorded rig manoeuvres use the prototype start. */
const GO = 163;

const hold = (key: Key, from: number, to: number): InputEvent[] => [
  { tick: from, type: "down", key },
  { tick: to, type: "up", key },
];
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

const ready = (page: Page, boats: number) =>
  page.waitForFunction((count) => {
    const liveries = window.__tomtom?.liveries();
    return window.__tomtom?.frames() > 10 && liveries.rivals.length === count && liveries.rivals.every((rival) => rival.ready);
  }, boats, { timeout: 60_000 });

/** A club series seed whose five rivals include the two-up boat. */
const JUST_CRUISIN_SEED = Array.from({ length: 60 }, (_, i) => i + 1)
  .find((seed) => pickRivals(100 + seed, 5).some((boat) => boat.crew === 2))!;

type Pair = {
  helm: NonNullable<ReturnType<Window["__tomtom"]["sailor"]>>;
  crew: NonNullable<ReturnType<Window["__tomtom"]["crew"]>>;
};

test.describe("club liveries", () => {
  test.setTimeout(240_000);

  test("a club start: five named boats, each painted as its club boat", async ({ page }, info) => {
    const errors = watchErrors(page);
    await page.goto("/?quality=" + info.project.name);
    await startRiver(page);
    await page.waitForFunction(() => window.__tomtom?.frames() > 10);
    await page.evaluate(() => window.__tomtom.replay([], { startMode: "club" }));
    await ready(page, 5);
    const seen = await page.evaluate(() => ({
      names: window.__tomtom.state().rivals.map((rival) => rival.entry?.name),
      liveries: window.__tomtom.liveries(),
    }));
    const expected = pickRivals(101, 5);
    expect(seen.names).toEqual(expected.map((boat) => boat.name));
    expect(seen.liveries.rivals.map((rival) => `${rival.sail} ${rival.name}`)).toEqual(expected.map((boat) => `${boat.sail} ${boat.name}`));
    for (const rival of seen.liveries.rivals) {
      // Budget: no hull texture larger than 1024 × 512.
      expect(rival.hull[0]).toBeLessThanOrEqual(1024);
      expect(rival.hull[1]).toBeLessThanOrEqual(512);
      expect(rival.cloth[0] * rival.cloth[1]).toBeLessThanOrEqual(512 * 1024);
    }
    // One hull atlas and one sail per boat, all in use.
    expect(seen.liveries.textures.inUse).toBe(10);
    await page.waitForFunction(() => window.__tomtom.state().tick >= 240);
    await page.screenshot({ path: `.artifacts/screens/${info.project.name}-club-start-five.png` });
    // The place card counts the whole fleet.
    await expect(page.locator("#race-place")).toHaveText("6 boats");
    expect(errors).toEqual([]);
  });

  test("close-ups of the roster's liveries", async ({ page }, info) => {
    test.skip(info.project.name !== "high", "art check on the high-quality project");
    test.setTimeout(600_000);
    const errors = watchErrors(page);
    mkdirSync(shots + "atlas", { recursive: true });
    await page.goto("/?quality=high");
    await startRiver(page);
    await page.waitForFunction(() => window.__tomtom?.frames() > 10);
    // The instruments would cover the hulls.
    await page.addStyleTag({ content: ".hud { visibility: hidden !important }" });
    // Three rivals sail a learn race; paint them as each of the roster's boats in turn.
    const boats = FLEET.filter((boat) => boat.name !== "Tom Tom");
    for (let from = 0; from < boats.length; from += 3) {
      const three = [0, 1, 2].map((i) => boats[(from + i) % boats.length]);
      await page.evaluate((names) => window.__tomtom.dress(names), three.map((boat) => boat.name));
      await ready(page, 3);
      // Luff up at the start so Tom Tom drops astern and the rivals sail clear of each other.
      await page.evaluate((script) => window.__tomtom.replayRig(script as never), hold("ArrowLeft", GO + 10, GO + 50));
      await page.waitForFunction((until) => window.__tomtom.state().tick >= until, GO + 300, { timeout: 60_000 });
      for (let i = 0; i < 3 && from + i < boats.length; i++) {
        const file = slug(three[i].sail + " " + three[i].name);
        // The rivals are on port tack here, so the port side is the windward one: sailor, name and sail in view.
        for (const [view, suffix] of [["portlivery", ""], ["portname", "-name"]] as const) {
          await page.evaluate(([cam, boat]) => window.__tomtom.look(cam as string, boat as number), [view, i + 1]);
          const frame = await page.evaluate(() => window.__tomtom.frames());
          await page.waitForFunction((start) => window.__tomtom.frames() > start + 2, frame);
          await page.screenshot({ path: `${shots}${file}${suffix}.png` });
        }
        // The painted hull atlas itself: both sides' name art, flat.
        const art = await page.evaluate((rival) => window.__tomtom.hullArt(rival), i + 1);
        expect(art).not.toBeNull();
        writeFileSync(`${shots}atlas/${file}.png`, Buffer.from(art!.split(",")[1], "base64"));
      }
    }
    expect(errors).toEqual([]);
  });

  test("Just Cruisin carries two sailors: the second child forward, both hiking", async ({ page }, info) => {
    test.skip(info.project.name !== "high", "art check on the high-quality project");
    const errors = watchErrors(page);
    await page.goto("/?quality=high&debugCam=portquarter&debugBoat=1");
    await page.waitForFunction(() => window.__tomtom?.frames() > 10);
    await page.addStyleTag({ content: ".hud { visibility: hidden !important }" });
    await page.evaluate(() => window.__tomtom.replayRig([], "fun"));
    await page.evaluate(() => window.__tomtom.dress(["Just Cruisin"]));
    await ready(page, 3);
    expect((await page.evaluate(() => window.__tomtom.liveries())).rivals.map((rival) => rival.crew)).toEqual([true, true, true]);
    await page.evaluate((script) => window.__tomtom.replayRig(script as never, "fun"), hold("ArrowLeft", GO + 10, GO + 50));
    // As a rival: both sitting out on the windward side, the crew ahead of the helm.
    const handle = await page.waitForFunction((from) => {
      const helm = window.__tomtom.sailor(1);
      const crew = window.__tomtom.crew(1);
      if (window.__tomtom.state().tick < from || !helm?.rigged || !crew?.rigged) return false;
      return helm.seat > 0.95 && helm.duck < 0.05 && crew.seat > 0.95 ? { helm, crew } : false;
    }, GO + 200, { timeout: 60_000, polling: "raf" });
    const rival = (await handle.jsonValue()) as Pair;
    await page.screenshot({ path: shots + "just-cruisin-two-up.png" });
    expect(Math.sign(rival.crew.x)).toBe(Math.sign(rival.helm.x));
    expect(Math.abs(rival.crew.hike - rival.helm.hike)).toBeLessThan(0.05);
    // The bow is −Z: the crew, close behind the thwart, is well forward of the helm.
    expect(rival.crew.headTop[2]).toBeLessThan(rival.helm.headTop[2] - 0.35);

    // Rival helms sit out but never hike right out. To see the pair hiked out, the player's own model is
    // painted as Just Cruisin and the A key held, as in the single-hander's hiking check.
    const T0 = GO + 470;
    await page.evaluate(() => {
      window.__tomtom.dress(undefined, "Just Cruisin");
      window.__tomtom.look("portquarter");
    });
    await page.waitForFunction(() => window.__tomtom.sailor(0)?.rigged === true && window.__tomtom.crew(0)?.rigged === true);
    await page.evaluate((script) => window.__tomtom.replayRig(script as never, "fun"), [
      ...hold("ArrowLeft", GO + 10, GO + 50), ...hold("c", GO + 50, GO + 52),
      ...hold("ArrowRight", GO + 330, GO + 342), ...hold("c", GO + 342, GO + 344),
      ...hold("a", T0 - 90, T0 + 400),
    ]);
    const hiking = await page.waitForFunction((from) => {
      const helm = window.__tomtom.sailor(0);
      const crew = window.__tomtom.crew(0);
      if (window.__tomtom.state().tick < from || !helm || !crew) return false;
      return helm.hike > 0.95 && crew.hike > 0.95 && helm.duck < 0.05 && crew.duck < 0.05 ? { helm, crew } : false;
    }, T0, { timeout: 60_000, polling: "raf" });
    const own = (await hiking.jsonValue()) as Pair;
    await page.screenshot({ path: shots + "just-cruisin-hiking.png" });
    for (const view of ["bow", "port"]) {
      await page.evaluate((cam) => window.__tomtom.look(cam), view);
      const frame = await page.evaluate(() => window.__tomtom.frames());
      await page.waitForFunction((start) => window.__tomtom.frames() > start + 2, frame);
      await page.screenshot({ path: `${shots}just-cruisin-hiking-${view}.png` });
    }
    // Both hiked right out on the port side, heads outboard of the gunwale, the crew forward.
    for (const sailor of [own.helm, own.crew]) {
      expect(sailor.x).toBeLessThan(-0.5);
      expect(sailor.headTop[0]).toBeLessThan(-0.8);
    }
    expect(own.crew.headTop[2]).toBeLessThan(own.helm.headTop[2] - 0.35);
    console.log(`Just Cruisin: as a rival, helm and crew seated out at z ${rival.helm.headTop[2].toFixed(2)} and ${rival.crew.headTop[2].toFixed(2)}; hiked out, heads at x ${own.helm.headTop[0].toFixed(2)} and ${own.crew.headTop[0].toFixed(2)}`);
    expect(errors).toEqual([]);
  });

  // Review finding: the crew sat forward of the thwart and crossed the boat through the centreboard case. It
  // now sits close behind the thwart and crosses the cockpit floor ahead of the helm, who follows.
  test("the two-up boat tacks: the crew crosses first, the helm after, both under the boom", async ({ page }, info) => {
    test.skip(info.project.name !== "high", "art check on the high-quality project");
    const errors = watchErrors(page);
    const T0 = GO + 470;
    await page.goto("/?quality=high&debugCam=cockpit");
    await page.waitForFunction(() => window.__tomtom?.frames() > 10);
    await page.addStyleTag({ content: ".hud { visibility: hidden !important }" });
    // The player's own model painted as Just Cruisin, so the pair can be tacked from the keys.
    await page.evaluate(() => window.__tomtom.replayRig([], "fun"));
    await page.evaluate(() => window.__tomtom.dress(undefined, "Just Cruisin"));
    await page.waitForFunction(() => window.__tomtom.sailor(0)?.rigged === true && window.__tomtom.crew(0)?.rigged === true);
    await page.evaluate((script) => window.__tomtom.replayRig(script as never, "fun"), [
      ...hold("ArrowLeft", GO + 10, GO + 50), ...hold("c", GO + 50, GO + 52),
      ...hold("ArrowRight", GO + 330, GO + 342), ...hold("c", GO + 342, GO + 344),
      ...hold("ArrowLeft", T0, T0 + 200),
    ]);
    type Both = { helm: Pair["helm"]; crew: Pair["crew"]; tack: string; tick: number };
    const when = async (moment: "crew" | "helm" | "settled") => {
      const handle = await page.waitForFunction(([want, from]) => {
        const helm = window.__tomtom.sailor(0);
        const crew = window.__tomtom.crew(0);
        const { boat, tick } = window.__tomtom.state();
        if (tick < (from as number) || !helm || !crew) return false;
        const holds = (want === "crew" && Math.abs(crew.x) < 0.12)
          || (want === "helm" && crew.x > 0.2 && Math.abs(helm.x) < 0.12)
          || (want === "settled" && boat.tack === "starboard" && helm.seat > 0.95 && crew.seat > 0.95 && helm.duck < 0.05 && crew.duck < 0.05 && helm.x > 0.35);
        return holds ? { helm, crew, tack: boat.tack, tick } : false;
      }, [moment, T0] as const, { timeout: 60_000, polling: "raf" });
      await page.screenshot({ path: `${shots}two-up-tack-${moment === "settled" ? "3-settled" : moment === "crew" ? "1-crew-crossing" : "2-helm-crossing"}.png` });
      return (await handle.jsonValue()) as Both;
    };
    const crewCrossing = await when("crew");
    const helmCrossing = await when("helm");
    const settled = await when("settled");
    // The crew is in the middle of the boat while the helm is still on the old side, and on the new side by
    // the time the helm is in the middle: they are never crossing the same floor together.
    expect(crewCrossing.helm.x).toBeLessThan(-0.2);
    expect(helmCrossing.crew.x).toBeGreaterThan(0.2);
    expect(helmCrossing.tick).toBeGreaterThan(crewCrossing.tick + 10);
    // Low under the boom as each crosses.
    expect(crewCrossing.crew.headTop[1]).toBeLessThan(0.62);
    expect(helmCrossing.helm.headTop[1]).toBeLessThan(0.58);
    // Both sitting out on the new windward side, the crew ahead of the helm.
    expect(settled.tack).toBe("starboard");
    expect(settled.crew.x).toBeGreaterThan(0.35);
    expect(settled.crew.headTop[2]).toBeLessThan(settled.helm.headTop[2] - 0.2);
    console.log(`two-up tack: crew amidships at tick ${crewCrossing.tick} with the helm at x ${crewCrossing.helm.x.toFixed(2)}; helm amidships at tick ${helmCrossing.tick} with the crew at x ${helmCrossing.crew.x.toFixed(2)}; cap tops ${crewCrossing.crew.headTop[1].toFixed(2)} m and ${helmCrossing.helm.headTop[1].toFixed(2)} m`);
    expect(errors).toEqual([]);
  });

  test("Club sailor races with six solo helms", async ({ page }, info) => {
    const errors = watchErrors(page);
    await page.goto("/?quality=" + info.project.name);
    await startRiver(page);
    await page.waitForFunction(() => window.__tomtom?.frames() > 10);
    await page.evaluate((seed) => window.__tomtom.replay([], { startMode: "club", series: { results: [], seed } }), JUST_CRUISIN_SEED);
    await ready(page, 5);
    const liveries = await page.evaluate(() => window.__tomtom.liveries());
    expect(liveries.rivals.filter((rival) => rival.crew).map((rival) => rival.name)).toEqual([]);
    await page.waitForFunction(() => window.__tomtom.state().tick >= 400);
    await page.screenshot({ path: `.artifacts/screens/${info.project.name}-club-start-solo.png` });
    expect(errors).toEqual([]);
  });

  // Review finding: this took the faster of two painted runs against one plain run, and timed only the boats'
  // update, not what they cost the renderer to submit. Painted and plain runs now alternate, each side is
  // judged on the median of its runs, and the renderer's submission is timed and budgeted on its own.
  test("the liveries cost no more than 0.3 ms of CPU per frame to update, and 0.5 ms to submit", async ({ page }, info) => {
    test.setTimeout(420_000);
    const errors = watchErrors(page);
    const median = (values: number[]) => {
      const sorted = [...values].sort((a, b) => a - b);
      return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2;
    };
    // The same six-boat club fleet, Just Cruisin among it, at the same point of the start sequence.
    const cost = async (url: string) => {
      await page.goto(url);
      if (!url.includes("debugCam=")) await startRiver(page);
      await page.waitForFunction(() => window.__tomtom?.frames() > 10);
      await page.evaluate((seed) => window.__tomtom.replay([], { assistance: "fun", startMode: "club", series: { results: [], seed } }), JUST_CRUISIN_SEED);
      await page.waitForFunction(() => [0, 1, 2, 3, 4, 5].every((boat) => window.__tomtom.sailor(boat)?.rigged) && window.__tomtom.state().tick >= 200, undefined, { timeout: 60_000 });
      // Both timers are rolling averages; take each one's median over three seconds.
      const update: number[] = [];
      const submit: number[] = [];
      for (let i = 0; i < 30; i++) {
        await page.waitForTimeout(100);
        const seen = await page.evaluate(() => ({ update: window.__tomtom.boatMs(), submit: window.__tomtom.renderMs() }));
        update.push(seen.update);
        submit.push(seen.submit);
      }
      const crews = (await page.evaluate(() => window.__tomtom.liveries())).rivals.filter((rival) => rival.crew).length;
      return { update: median(update), submit: median(submit), crews };
    };
    const base = "/?quality=" + info.project.name;
    // Painted, plain, painted, plain …: whatever drifts over the minute (thermal state, another test's load)
    // falls on both sides alike.
    const painted: Awaited<ReturnType<typeof cost>>[] = [];
    const plain: Awaited<ReturnType<typeof cost>>[] = [];
    for (let round = 0; round < 4; round++) {
      painted.push(await cost(base));
      plain.push(await cost(base + "&liveries=off"));
    }
    const list = (runs: typeof painted, key: "update" | "submit") => runs.map((run) => run[key].toFixed(3)).join(", ");
    const update = median(painted.map((run) => run.update)) - median(plain.map((run) => run.update));
    const submit = median(painted.map((run) => run.submit)) - median(plain.map((run) => run.submit));
    console.log(`${info.project.name}: six boats, four runs each way, alternating. Update: painted ${list(painted, "update")} ms, plain ${list(plain, "update")} ms per frame; medians differ by ${update.toFixed(3)} ms. Renderer submission: painted ${list(painted, "submit")} ms, plain ${list(plain, "submit")} ms; medians differ by ${submit.toFixed(3)} ms`);
    // Measure the full twelve-sailor fleet with and without liveries.
    expect(painted.map((run) => run.crews)).toEqual([5, 5, 5, 5]);
    expect(plain.map((run) => run.crews)).toEqual([5, 5, 5, 5]);
    expect(update).toBeLessThanOrEqual(0.3);
    expect(submit).toBeLessThanOrEqual(0.5);
    expect(errors).toEqual([]);
  });

  test("painted textures are shared between races and freed when boats leave", async ({ page }, info) => {
    const errors = watchErrors(page);
    await page.goto("/?quality=" + info.project.name);
    await startRiver(page);
    await page.waitForFunction(() => window.__tomtom.environment().ready, undefined, { timeout: 60_000 });
    await ready(page, 3);
    const sample = async (boats: number) => {
      await ready(page, boats);
      // A few frames, so everything newly made has been uploaded and everything disposed has gone.
      const from = await page.evaluate(() => window.__tomtom.frames());
      await page.waitForFunction((start) => window.__tomtom.frames() > start + 6, from);
      return page.evaluate(() => window.__tomtom.liveries());
    };
    const club = (seed: number) => page.evaluate((s) => window.__tomtom.replay([], { startMode: "club", series: { results: [], seed: s } }), seed);
    const learn = () => page.evaluate(() => window.__tomtom.replay([], { startMode: "learn" }));

    // Learn and club fleets in turn: the second time round nothing is painted again.
    await club(1);
    const first = await sample(5);
    await learn();
    await sample(3);
    await club(1);
    const again = await sample(5);
    await learn();
    const settled = await sample(3);
    await club(1);
    const third = await sample(5);
    await learn();
    const later = await sample(3);
    expect(again.textures.made).toBe(first.textures.made);
    expect(again.kits.made).toBe(first.kits.made);
    // Which of the four sailors have a ponytail is drawn afresh for each race, so the shapes held differ by up to those.
    // Over several more races anything kept from each would show past that.
    const shapes = [settled.gpu.geometries, later.gpu.geometries];
    const pictures = { club: [first, again, third].map((s) => s.gpu.textures), learn: [settled, later].map((s) => s.gpu.textures) };
    for (let race = 0; race < 5; race++) {
      await club(1);
      pictures.club.push((await sample(5)).gpu.textures);
      await learn();
      const { gpu } = await sample(3);
      shapes.push(gpu.geometries);
      pictures.learn.push(gpu.textures);
    }
    // A picture goes to the graphics card when it is first seen, a mark's sign for one, so an early count can be short. By
    // the last four of the same races the count is steady, where anything kept from each would still be adding to it.
    for (const [mode, counts] of Object.entries(pictures)) expect(new Set(counts.slice(-4)).size, `${mode}: ${counts.join(" ")}`).toBe(1);
    expect(Math.max(...shapes) - Math.min(...shapes), shapes.join(" ")).toBeLessThanOrEqual(4);
    expect(later.textures).toEqual(settled.textures);

    // New line-ups each series: boats that have left are freed, so the cache and the GPU stay bounded.
    let most = 0;
    let last = settled;
    for (let seed = 2; seed <= 9; seed++) {
      await club(seed);
      last = await sample(5);
      most = Math.max(most, last.gpu.textures);
      // Never more painted textures than the boats on the water plus the few kept for the next race.
      expect(last.textures.held).toBeLessThanOrEqual(10 + 16);
      expect(last.kits.held).toBeLessThanOrEqual(6 + 9);
    }
    expect(last.textures.disposed).toBeGreaterThan(0);
    expect(last.kits.disposed).toBeGreaterThan(0);
    expect(last.textures.made - last.textures.disposed).toBe(last.textures.held);
    console.log(`${info.project.name}: ${last.textures.made} hull and sail textures painted over 8 line-ups, ${last.textures.disposed} freed, ${last.textures.held} held; ${last.kits.made} kit textures painted, ${last.kits.disposed} freed; GPU textures at most ${most} (${first.gpu.textures} with the first club fleet)`);
    expect(most).toBeLessThanOrEqual(first.gpu.textures + 16 + 9);
    expect(errors).toEqual([]);
  });
});

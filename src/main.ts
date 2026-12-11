// Entry point: fixed 60 Hz sim, variable-rate rendering, keyboard input, replay hook.
import { Quaternion, Vector3, WebGLRenderer } from "three";
import { bindAudio } from "./audio/control";
import { bindLadder } from "./challenges/ladder";
import { releaseHelm } from "./challenges/runner";
import { createChallengeProps } from "./render/challenge-props";
import { CoachMemory, updateCoach } from "./coach/rules";
import { bindVoice } from "./coach/voice";
import { bindGhost } from "./ghost/ghost";
import { MomentLog } from "./replay/moments";
import { bindReview } from "./replay/review";
import { bindKeyboard, bindTouch, type InputSink } from "./input";
import { bindFeelMode, syncHud } from "./hud";
import { createBoatModel, type BoatView } from "./render/boat";
import { ChaseCamera, debugView } from "./render/camera";
import { parseTime } from "./render/environment/sun";
import { PoseTrack } from "./render/pose-track";
import { toWorld, type Quality } from "./render/frame";
import { liveryKey, liveryTextures } from "./render/sabot/livery";
import { cockpitAt, sailorModel } from "./render/sabot/sailor";
import { createGpuTimer } from "./render/gpuTimer";
import { kitTextures } from "./render/sabot/sailor-asset";
import { createSpray } from "./render/spray";
import { createWater, type WaterFrame } from "./render/water";
import { configureRenderer, createWorld } from "./render/world";
import {
  applyEvent, CLUB_RIVALS, createRace, stepRace, TICK, type InputEvent, type RaceOptions, type RaceState,
} from "./sim/race";
import { FLEET, TOM_TOM, type FleetBoat } from "./sim/fleet";
import { createSeries, restoreSeries } from "./sim/series";

const params = new URLSearchParams(location.search);
const quality: Quality = params.get("quality") === "low" ? "low" : "high";
/** Art-check views such as `?debugCam=abeam`; changes the camera only. */
let debugCam = params.get("debugCam");
/** Which boat an art-check view frames: a rival's number in the fleet (`&debugBoat=2`) or `ghost`. Tom Tom when absent. */
let debugBoat = params.get("debugBoat");
/** Art-check pose such as `?debugHeel=35`: draws Tom Tom heeled that many degrees. Looks only; the sim is untouched. */
const debugHeel = params.has("debugHeel") ? Number(params.get("debugHeel")) || 0 : null;
/** `?time=morning|afternoon|evening`: where the sun is; afternoon unless asked. */
const timeOfDay = parseTime(params.get("time"));

/** `?liveries=off` draws the rivals as plain hulls under white sails, one sailor each: the baseline the liveries' cost is measured against. */
const liveries = params.get("liveries") !== "off";

/** `?sailor=standin` keeps the procedural sailor, as when the rigged model fails to load. */
if (params.get("sailor") === "standin") sailorModel.url = null;

const canvas = document.getElementById("scene") as HTMLCanvasElement;
// Stencil is needed for the cockpit mask that keeps the water out of the hulls (COCKPIT_STENCIL).
const renderer = new WebGLRenderer({
  canvas, antialias: quality === "high", powerPreference: "high-performance", stencil: true,
});
configureRenderer(renderer, quality);
const world = createWorld(renderer, quality, timeOfDay);
const chase = new ChaseCamera(1);
const water = createWater(world.scene, quality, { horizon: world.lighting.waterHorizon, body: world.lighting.waterBody });
const spray = createSpray(world.scene, quality, water.heightAt);
const drawTargets = createChallengeProps(world.scene, water.heightAt);
let ladder: ReturnType<typeof bindLadder>;
/** GPU time per frame, measured only when asked for with `?gpuTimer=1`. */
const gpuTimer = params.has("gpuTimer") ? createGpuTimer(renderer) : null;

// The river banks load a moment after start-up; the water then learns where they are.
let environmentReady = false;
world.environment.ready.then(
  (data) => {
    const mask = data.manifest.sections.shoreMask;
    water.setShore({
      data: data.shoreMask, width: mask.width, height: mask.height, west: mask.west, south: mask.south, cell: mask.cell,
      distanceRange: mask.distanceRange,
    });
    environmentReady = true;
  },
  (error) => console.error("The river scenery failed to load:", error),
);

let race: RaceState = createRace();
const views: BoatView[] = [];
/** Keeps the sailors in the boat models posed tick by tick, for the race sailed and for its replay. */
const poses = new PoseTrack(() => views);
const review = bindReview(canvas, chase, () => restart(), () => {
  hudClock = Infinity;
  sound.reset();
}, poses.replay);
const displayedRace = (): RaceState => ladder?.run?.state ?? review.state ?? race;
const sound = bindAudio(quality, displayedRace);
const voice = bindVoice(document.querySelector("#voice")!);
const ghost = bindGhost(world.scene, quality, document.querySelector("#ghost")!);
let coach = new CoachMemory();
let moments = new MomentLog(race);
views.push(createBoatModel({ kind: "tomtom" }, quality));
world.scene.add(views[0].group);
/** Sail numbers/names of the rival models currently in the scene. */
let rivalKey = "";

/** Art check: roster boats to paint the rival models as, in place of the race's own (`window.__tomtom.dress`). */
let dressed: FleetBoat[] | null = null;
let ownDressed: FleetBoat | undefined;

/**
 * Rivals come from the club fleet and can change between races; rebuild their models when they do. Each
 * model is painted as its club boat. The new models are built before the old ones are let go, so a boat
 * in both fleets keeps its painted textures, and the rest are freed by the texture caches.
 */
function syncRivalViews(state: RaceState) {
  const boats = state.rivals.map((rival, i) => (liveries ? dressed?.[i] ?? rival.entry?.fleet : undefined));
  const key = state.rivals.map((rival, i) => (boats[i] ? liveryKey(boats[i]) : `${rival.entry?.number}:${rival.entry?.name}`)).join("|");
  if (key === rivalKey) return;
  rivalKey = key;
  const old = views.splice(1);
  state.rivals.forEach((rival, i) => {
    const entry = rival.entry!;
    const view = createBoatModel({ kind: "rival", number: entry.number, colour: entry.colour, fleet: boats[i] }, quality);
    views.push(view);
    world.scene.add(view.group);
  });
  for (const view of old) {
    world.scene.remove(view.group);
    view.dispose();
  }
  poses.forget();
}
syncRivalViews(race);

/**
 * Poses the sailors for the tick the race being sailed has reached: a challenge run when one is on, the live
 * race otherwise. Their poses carry on from tick to tick, so this follows every sim step (see PoseTrack); a
 * replay poses its own ticks through `poses.replay`.
 */
function poseSailed() {
  const run = ladder?.run;
  if (run) poses.sail(run.state, run.rivals);
  else poses.sail(race, race.rivals, true);
}
poseSailed();

// Pending events are applied when the sim reaches their tick (input for a tick applies before its step).
let pending: InputEvent[] = [];
let replaying = false;

// Keys name the course: times and part-sailed series from the old one-mark course do not carry over to laps.
const bestKey = "tom-tom-3d-best-laps";
const seriesKey = "tom-tom-club-series-laps";
let best: number | null = null;
let clubSeries = createSeries();
try {
  const saved = Number(localStorage.getItem(bestKey));
  if (Number.isFinite(saved) && saved > 0) best = saved;
  clubSeries = restoreSeries(JSON.parse(localStorage.getItem(seriesKey) ?? "null"), CLUB_RIVALS + 1);
} catch {
  /* storage unavailable */
}

/** Options the current race was created with, so replays and the ghost re-simulate the same race. */
let raceOptions: RaceOptions = {};

function restart(script?: InputEvent[], options?: RaceOptions) {
  if (ladder?.run || ladder?.menu) ladder.exit();
  hudClock = Infinity;
  review.close();
  const startMode = options?.startMode ?? race.startMode;
  const series = script ? { results: race.series?.results.slice(0, race.raceNumber - 1) ?? [] } : clubSeries;
  raceOptions = { startMode, series: options?.series ?? series };
  race = createRace(raceOptions);
  syncRivalViews(race);
  poseSailed();
  coach = new CoachMemory();
  moments = new MomentLog(race);
  ghost.reset();
  voice.clear();
  sound.reset();
  pending = [...(script ?? [])].sort((a, b) => a.tick - b.tick);
  replaying = script !== undefined;
  chase.reset(race.boat);
  recorded = [];
}

let recorded: InputEvent[] = [];
const inputSink: InputSink = {
  tick: () => ladder?.run?.state.tick ?? race.tick,
  push(event) {
    if (ladder.menu) return;
    if (ladder.run) { ladder.run.input(event); return; }
    if (replaying || review.state || race.mode !== "sailing") return;
    pending.push(event);
  },
  restart: () => { if (ladder.run) ladder.retry(); else if (!ladder.menu) restart(); },
};
bindKeyboard(inputSink);
bindTouch(inputSink, params.get("touch") === "1");
ladder = bindLadder({
  instruments: bindFeelMode(), voice: voice.say,
  launched() {
    review.close(); voice.clear(); sound.reset(); chase.reset(displayedRace().boat); hudClock = Infinity;
  },
  changed() {
    if (ladder.run) ladder.run.pause();
    else if (!replaying && !review.state) pending.push(...releaseHelm(race.held, pending, race.tick));
    voice.clear();
  },
  leave() { sound.reset(); voice.clear(); chase.reset(race.boat); hudClock = Infinity; },
}, params.get("unlockClub") === "1");

function step() {
  if (ladder.menu || ladder.run) { ladder.step(); return; }
  if (race.mode === "finished") return;
  while (pending.length && pending[0].tick <= race.tick) {
    const event = pending.shift()!;
    applyEvent(race, event);
    recorded.push(event);
  }
  const boatWasRacing = !race.boat.finished;
  stepRace(race, TICK);
  moments.observe(race);
  const call = updateCoach(race, coach);
  if (call) voice.say(call.say);
  // Tom Tom crosses the finish. In a club race the race carries on while the fleet finishes,
  // so act on the moment of finishing, not on every tick afterwards.
  if (boatWasRacing && race.boat.finished && race.boat.finishTime !== null && race.startMode === "learn") {
    // The ghost and personal best are learn-mode races, which always start the same way.
    ghost.save({ finishTime: race.boat.finishTime, events: recorded });
    // Scripted replays (the test hook) don't count as Toby's personal best.
    if (!replaying && (best === null || race.boat.finishTime < best)) {
      best = race.boat.finishTime;
      try {
        localStorage.setItem(bestKey, String(best));
      } catch {
        /* storage unavailable */
      }
    }
  }
  // stepRace may have just ended the race (TypeScript can't see that mutation, hence the widening).
  if ((race.mode as RaceState["mode"]) === "finished" && race.series && !replaying) {
    clubSeries = race.series;
    try {
      localStorage.setItem(seriesKey, JSON.stringify(clubSeries));
    } catch {
      /* Series still works for this session. */
    }
  }
}

function resize() {
  const { clientWidth: width, clientHeight: height } = canvas;
  renderer.setSize(width, height, false);
  chase.camera.aspect = width / height;
  chase.camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);
resize();

let previous = performance.now();
let accumulator = 0;
let elapsed = 0;
let hudClock = 0;
let frames = 0;
/** Rolling average of the CPU time spent updating all boat models, in milliseconds. */
let boatMs = 0;
/** Rolling average of the CPU time spent in renderer.render: handing the frame's draws to the GPU, in milliseconds. */
let renderMs = 0;
let lastShownTick = 0;
function frame(now: number) {
  const dt = Math.min((now - previous) / 1000, 0.25);
  previous = now;
  elapsed += dt;
  if (review.state) { if (!ladder.menu) review.advance(dt); }
  else accumulator += dt;
  let steps = 0;
  while (accumulator >= TICK && steps < 8) {
    step();
    // The sailors are posed for every sim tick, not once a frame, so a pose never depends on the display rate.
    poseSailed();
    accumulator -= TICK;
    steps++;
  }
  if (steps === 8) accumulator = 0; // drop time rather than spiral after a long stall
  // A race or challenge run that has only just come on is posed as it stands; a replay poses its own ticks.
  if (!review.state) poseSailed();

  // Camera first: the water grid and wake mask are positioned around it.
  const shown = displayedRace();
  const rivals = ladder.run?.rivals ?? shown.rivals;
  const sceneTime = review.state ? shown.tick * TICK : elapsed;
  const sceneDt = review.state ? Math.min(0.25, Math.abs(shown.tick - lastShownTick) * TICK) : dt;
  lastShownTick = shown.tick;
  const heading = review.orbitHeading();
  if (heading === undefined) {
    chase.update(shown.boat, dt, rivals);
    // Look past the sail so Toby can see a small pickup directly ahead of the bow.
    if (ladder.run) chase.camera.translateX(-1.65);
    const framed = debugBoat === "ghost" ? ghost.boat() : shown.rivals[Number(debugBoat) - 1];
    debugView(debugCam, chase.camera, framed ?? shown.boat);
  }
  sound.update(chase.camera);
  // The ghost is a learn-mode best race; it doesn't line up with a club start.
  const ghostVisible = !ladder.run && !review.state && race.mode === "sailing" && race.startMode === "learn";
  ghost.update(race.tick, ghostVisible, elapsed, dt, water.heightAt);
  world.follow(shown.boat.x, shown.boat.z);
  const boats = [shown.boat, ...rivals];
  views.forEach((view, i) => { view.group.visible = i < boats.length; });
  drawTargets(ladder.run, sceneTime);
  const waterFrame: WaterFrame = {
    time: sceneTime, dt: sceneDt, wind: { speed: shown.boat.wind, from: shown.boat.from }, boats, camera: chase.camera,
  };
  water.update(waterFrame);
  spray.update(waterFrame);
  const boatsFrom = performance.now();
  boats.forEach((boat, i) => {
    const drawn = i === 0 && debugHeel !== null ? { ...boat, heel: debugHeel } : boat;
    views[i].update(drawn, { time: sceneTime, dt: sceneDt, waterHeight: water.heightAt(boat.x, boat.z, sceneTime) });
  });
  boatMs += (performance.now() - boatsFrom - boatMs) * 0.05;
  for (const bob of world.markBobs) {
    bob.mesh.visible = !ladder.run;
    bob.mesh.position.y = Math.sin(sceneTime * 1.6 + bob.phase) * 0.06;
    bob.mesh.rotation.z = Math.sin(sceneTime * 1.3 + bob.phase) * 0.05;
  }
  world.environment.update(elapsed, race.boat.from);
  const renderFrom = performance.now();
  if (gpuTimer) gpuTimer.measure(() => renderer.render(world.scene, chase.camera));
  else renderer.render(world.scene, chase.camera);
  renderMs += (performance.now() - renderFrom - renderMs) * 0.05;
  frames++;

  hudClock += dt;
  if (hudClock > 0.075) {
    syncHud(shown, heading ?? chase.heading, best, {
      coachLine: coach.active?.say, savedRaces: clubSeries.results.length, challenge: ladder.run, clubLocked: !ladder.club,
    });
    hudClock = 0;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

document.getElementById("again")!.addEventListener("click", () => restart());
document.getElementById("watch")!.addEventListener("click", () => {
  review.open(recorded, race.tick, moments.list(), moments.goTick, raceOptions);
  hudClock = Infinity;
  voice.clear();
  sound.reset();
});

// Keep native slider, select and button keyboard operation while the helm is listening.
for (const control of document.querySelectorAll("#review, #voice, #ghost, #result")) {
  control.addEventListener("keydown", event => {
    const key = (event as KeyboardEvent).key;
    if (key === " " || (key.startsWith("Arrow") && (event.target instanceof HTMLSelectElement ||
        event.target instanceof HTMLInputElement))) event.stopPropagation();
  });
}
document.getElementById("race-mode")!.addEventListener("click", (event) => {
  (event.currentTarget as HTMLButtonElement).blur();
  if (race.startMode === "learn" && !ladder.club) { ladder.showMenu(); return; }
  restart(undefined, { startMode: race.startMode === "learn" ? "club" : "learn" });
});

// The credit links open in a new tab. Give the keyboard back to the helm afterwards: a link left
// focused would be followed again by the next Enter.
for (const link of document.querySelectorAll<HTMLAnchorElement>("#credit a")) {
  link.addEventListener("click", () => link.blur());
}

// Test and replay hook for Playwright. Not part of gameplay.
declare global {
  interface Window {
    __tomtom: {
      quality: Quality;
      state: () => RaceState;
      replay: (events: InputEvent[], options?: RaceOptions) => void;
      replayChallenge: (events: InputEvent[]) => void;
      ghost: typeof ghost.status;
      recorded: () => InputEvent[];
      frames: () => number;
      audio: () => { state: AudioContextState; levels: Record<string, number>; cues: { tick: number; name: string }[] };
      audioMs: () => number;
      captureAudio: typeof sound.capture;
      /** Rolling average CPU milliseconds per frame spent in BoatView.update for all boats. */
      boatMs: () => number;
      /**
       * Rolling average CPU milliseconds per frame spent in renderer.render (scene traversal, uniform and
       * texture uploads, draw calls): what the boats cost to submit, which boatMs leaves out.
       */
      renderMs: () => number;
      /** Rendered tilt of Tom Tom's mast from vertical, in degrees, as last drawn. */
      playerTiltDeg: () => number;
      /**
       * A boat's sailor as last drawn (0 = Tom Tom): whether the rigged model is shown and, if so, what it is
       * doing. Positions are in the boat's frame. `boomClear` is how far the top of the cap is below the
       * underside of the boom where the boom passes over it, or null when the boom is not over the head.
       */
      sailor: (boat?: number) => {
        rigged: boolean; seat: number; hike: number; duck: number; swim: number; rightSteers: number; x: number;
        headTop: [number, number, number]; tillerHand: [number, number, number]; sheetHand: [number, number, number];
        boomClear: number | null;
        /**
         * How far the steering hand's grip point, read from the drawn skeleton, is from the tiller extension
         * as drawn: zero when the hand is on the rod. Null while the stand-in sailor is shown.
         */
        extensionOff: number | null;
        /** Sideways distance of the top of the cap from the boom's line seen from above, signed; null fore or aft of the boom. */
        boomAcross: number | null;
        /** How far the top of the cap is below the underside of the boom, wherever the boom is. */
        boomBelow: number;
      } | null;
      /** River scenery: whether it has loaded, and how much of it there is. */
      environment: () => { ready: boolean; time: string; sunAzimuth: number; sunElevation: number } & Record<string, number | string | boolean>;
      /** Draw calls and triangles in the last rendered frame (shadow pass included). */
      renderInfo: () => { calls: number; triangles: number };
      /** Hides or shows the river scenery, to measure what it costs. */
      showEnvironment: (visible: boolean) => void;
      /** Average GPU milliseconds per frame since the last reset; null without `?gpuTimer=1` or browser support. */
      gpuMs: (reset?: boolean) => number | null;
      /**
       * Draws the current frame with and without the flat far-water sheet and counts the pixels
       * around Tom Tom that differ. The animated water covers the sheet there, so anything above
       * zero is the sheet showing through a hull. Null until the scenery has loaded.
       */
      farWaterLeak: () => { pixels: number; box: number } | null;
      /** How the ghost's rigged sailor is drawn; null until there is a ghost and its model has loaded. */
      ghostSailor: typeof ghost.sailorLook;
      /** The second child in a rival's boat as last drawn (two-up boats only), in the boat's frame; null otherwise. */
      crew: (boat: number) => { rigged: boolean; seat: number; hike: number; duck: number; x: number; headTop: [number, number, number] } | null;
      /**
       * Art check: paints the rival models as these roster boats, by name in fleet order, whatever boats
       * the race drew. The sim is untouched. No names restores the race's own boats. `own` paints the
       * player's model as a roster boat too, so a livery can be seen under the player's hand (hiked out,
       * say); absent, the player's boat is Tom Tom in its own livery, as it always is in play.
       */
      dress: (names?: string[], own?: string) => void;
      /** Art check: points an art-check view (as `?debugCam=`) at a boat (as `&debugBoat=`) without reloading. */
      look: (view: string | null, boat?: number | "ghost") => void;
      /** Art check: a rival's painted hull atlas as a PNG data URL (rival 1 is the first). */
      hullArt: (rival: number) => string | null;
      /**
       * How each rival model is painted, and what the painted-texture caches and the GPU hold. `ready` once
       * every sailor model on the boat has loaded.
       */
      liveries: () => {
        rivals: { name: string; sail: string; hull: [number, number]; cloth: [number, number]; crew: boolean; ready: boolean }[];
        textures: typeof liveryTextures.stats;
        kits: typeof kitTextures.stats;
        gpu: { textures: number; geometries: number };
      };
    };
  }
}
const mastUp = new Vector3();
const gripAt = new Vector3();
const rodFrom = new Vector3();
const rodTo = new Vector3();
window.__tomtom = {
  quality,
  state: displayedRace,
  replay: (events, options) => restart(events, options),
  replayChallenge: events => ladder.retry(events),
  ghost: ghost.status,
  recorded: () => [...recorded],
  frames: () => frames,
  audio: sound.status,
  audioMs: sound.cpuMs,
  captureAudio: sound.capture,
  boatMs: () => boatMs,
  renderMs: () => renderMs,
  environment: () => ({
    ready: environmentReady, time: world.lighting.time, sunAzimuth: world.lighting.azimuth, sunElevation: world.lighting.elevation,
    ...world.environment.stats,
  }),
  renderInfo: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }),
  showEnvironment: (visible) => {
    world.environment.group.visible = visible;
  },
  gpuMs: (reset = false) => {
    const average = gpuTimer?.average() ?? null;
    if (reset) gpuTimer?.reset();
    return average;
  },
  farWaterLeak: () => {
    const sheet = world.scene.getObjectByName("far-water");
    if (!sheet) return null;
    const gl = renderer.getContext();
    const boat = displayedRace().boat;
    // The part of the picture within 1.7 m of the middle of the boat: the hull and what shows inside it.
    const corner = new Vector3();
    let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
    for (let k = 0; k < 8; k++) {
      toWorld(boat.x + (k & 1 ? 1.7 : -1.7), boat.z + (k & 2 ? 1.7 : -1.7), k & 4 ? 1.4 : -0.6, corner).project(chase.camera);
      left = Math.min(left, corner.x); right = Math.max(right, corner.x);
      bottom = Math.min(bottom, corner.y); top = Math.max(top, corner.y);
    }
    const pixel = (ndc: number, size: number) => Math.min(size, Math.max(0, Math.round((ndc * 0.5 + 0.5) * size)));
    const x = pixel(left, gl.drawingBufferWidth);
    const y = pixel(bottom, gl.drawingBufferHeight);
    const width = pixel(right, gl.drawingBufferWidth) - x;
    const height = pixel(top, gl.drawingBufferHeight) - y;
    if (width <= 0 || height <= 0) return { pixels: 0, box: 0 };
    const draw = () => {
      renderer.render(world.scene, chase.camera);
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    const withSheet = draw();
    sheet.visible = false;
    const withoutSheet = draw();
    sheet.visible = true;
    let pixels = 0;
    for (let k = 0; k < withSheet.length; k += 4) {
      if (Math.abs(withSheet[k] - withoutSheet[k]) + Math.abs(withSheet[k + 1] - withoutSheet[k + 1]) +
          Math.abs(withSheet[k + 2] - withoutSheet[k + 2]) > 6) pixels++;
    }
    return { pixels, box: width * height };
  },
  playerTiltDeg: () => {
    // The innermost child group carries the visual roll on top of the sim heel.
    const rig = views[0].group.children[0] ?? views[0].group;
    mastUp.set(0, 1, 0).applyQuaternion(rig.getWorldQuaternion(new Quaternion()));
    return (Math.acos(Math.min(1, Math.max(-1, mastUp.y))) * 180) / Math.PI;
  },
  sailor: (index = 0) => {
    const sailor = views[index]?.sailor;
    const state = sailor?.state;
    const boat = [race.boat, ...race.rivals][index];
    if (!sailor || !boat) return null;
    if (!state) {
      return {
        rigged: false, seat: 0, hike: 0, duck: 0, swim: 0, rightSteers: 0, x: 0, headTop: [0, 0, 0],
        tillerHand: sailor.tillerHand.toArray(), sheetHand: sailor.sheetHand.toArray(), boomClear: null,
        extensionOff: null, boomAcross: null, boomBelow: 0,
      };
    }
    // The steering grip against the extension rod as the boat model drew it.
    let extensionOff: number | null = null;
    if (sailor.steeringGrip(gripAt)) {
      views[index].extensionRod(rodFrom, rodTo);
      const rod = rodTo.sub(rodFrom);
      const along = Math.min(1, Math.max(0, gripAt.sub(rodFrom).dot(rod) / rod.lengthSq()));
      extensionOff = gripAt.addScaledVector(rod, -along).length();
    }
    // Is the boom over the head, seen from above? Then how far below its underside is the top of the cap?
    const cockpit = cockpitAt(boat.fore);
    const [x, y, z] = state.headTop.toArray();
    const sin = Math.sin(boat.boom);
    const cos = Math.cos(boat.boom);
    const along = x * sin + (z - cockpit.mastZ) * cos;
    const side = x * cos - (z - cockpit.mastZ) * sin;
    const across = Math.abs(side);
    const beside = along > 0 && along < cockpit.boomLen;
    const under = beside && across < 0.1;
    return {
      rigged: true, seat: state.seat, hike: state.hike, duck: state.duck, swim: state.swim,
      rightSteers: state.rightSteers, x: state.x, headTop: [x, y, z],
      tillerHand: sailor.tillerHand.toArray(), sheetHand: sailor.sheetHand.toArray(),
      boomClear: under ? cockpit.boomUnderY - y : null,
      extensionOff, boomAcross: beside ? side : null, boomBelow: cockpit.boomUnderY - y,
    };
  },
  ghostSailor: ghost.sailorLook,
  crew: (index) => {
    const crew = views[index]?.crew;
    if (!crew) return null;
    const state = crew.state;
    if (!state) return { rigged: false, seat: 0, hike: 0, duck: 0, x: 0, headTop: [0, 0, 0] };
    return { rigged: true, seat: state.seat, hike: state.hike, duck: state.duck, x: state.x, headTop: state.headTop.toArray() };
  },
  dress: (names, own) => {
    dressed = names?.length ? names.map((name) => FLEET.find((entry) => entry.name === name)!).filter(Boolean) : null;
    syncRivalViews(race);
    const boat = FLEET.find((entry) => entry.name === own && entry !== TOM_TOM);
    if (boat === ownDressed) return;
    ownDressed = boat;
    const view = createBoatModel(
      boat ? { kind: "rival", number: boat.sail, colour: boat.livery.sail, fleet: boat } : { kind: "tomtom" }, quality,
    );
    world.scene.remove(views[0].group);
    views[0].dispose();
    views[0] = view;
    world.scene.add(view.group);
    poses.forget();
  },
  look: (view, boat) => {
    debugCam = view;
    debugBoat = boat === undefined ? null : String(boat);
  },
  hullArt: (rival) => {
    const image = views[rival]?.hullMap.image as HTMLCanvasElement | undefined;
    return rival > 0 && image?.toDataURL ? image.toDataURL("image/png") : null;
  },
  liveries: () => ({
    rivals: views.slice(1).map((view, i) => {
      const size = (texture: { image: unknown }): [number, number] => {
        const image = texture.image as { width: number; height: number };
        return [image.width, image.height];
      };
      const boat = dressed?.[i] ?? race.rivals[i]?.entry?.fleet;
      return {
        name: boat?.name ?? "", sail: boat?.sail ?? "", hull: size(view.hullMap), cloth: size(view.sailMap),
        crew: view.crew !== null, ready: view.sailor.isRigged && (view.crew?.isRigged ?? true),
      };
    }),
    textures: liveryTextures.stats,
    kits: kitTextures.stats,
    gpu: { textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries },
  }),
};

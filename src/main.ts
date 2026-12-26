// Entry point: fixed 60 Hz sim, variable-rate rendering, keyboard input, replay hook.
import { Matrix4, Quaternion, Texture, Vector3, WebGLRenderer, type Material, type Object3D, type Scene } from "three";
import { bindCouch } from "./couch";
import { bindClubhouse, recordFinish, storageKey } from "./clubhouse";
import { bindGamepad } from "./gamepad";
import { bindTouchHelm } from "./touch-helm";
import { sailingOptions } from "./sailing-options";
import { Playback } from "./replay/playback";
import { brief } from "./briefing";
import { createConfetti } from "./celebrate";
import { saveStars } from "./stars";
import { courseSave, finishLine, finishPin, resetToCourse, markPoint, PROTOTYPE_COURSE, steadyWind } from "./sim/boat";
import { bindAudio } from "./audio/control";
import { bindBoatyard, savedBoat } from "./boatyard";
import { bindLadder } from "./challenges/ladder";
import { releaseHelm } from "./challenges/runner";
import { createChallengeProps } from "./render/challenge-props";
import { CoachMemory, updateCoach } from "./coach/rules";
import { bindVoice } from "./coach/voice";
import { bindGhost } from "./ghost/ghost";
import { MomentLog } from "./replay/moments";
import { bindReview } from "./replay/review";
import { bindReviewMap, bindRouteCard } from "./route/card";
import { RouteLog } from "./route/log";
import { bindInputMode, bindKeyboard, bindTouch, controlNames, type InputSink } from "./input";
import { bindFeelMode, spinHud, syncHud } from "./hud";
import { createBoatModel, fleetLivery, showWrecksStill, type BoatView } from "./render/boat";
import { ChaseCamera, debugView, frameSabot, overheadView } from "./render/camera";
import { parseTime } from "./render/environment/sun";
import { PoseTrack } from "./render/pose-track";
import { boatsNearestFirst, toWorld, type Quality } from "./render/frame";
import { liveryKey, liveryTextures } from "./render/sabot/livery";
import { cockpitAt, sailorModel, type SailorLook } from "./render/sabot/sailor";
import { Glide } from "./render/glide";
import { AUTO_SHARP_KEY, AutoSharp } from "./render/auto-sharp";
import { createGpuTimer } from "./render/gpuTimer";
import { kitTextures, loadSailorAsset } from "./render/sabot/sailor-asset";
import { QUALITY_KEY, ResolutionScaler, resolveQuality, resolveSharp, SHARP_KEY } from "./render/scaler";
import { createTraffic, ROWING_LANES, rowingPose } from "./render/traffic";
import { arrowTarget, createTargetArrow } from "./render/target-arrow";
import { wreckOrigin, wreckView } from "./render/wreck";
import { smoothstep } from "./render/sabot/dims";
import { loadSeason, recordSeason, showTimeSheet } from "./timesheet";
import { createSpray } from "./render/spray";
import { createWindArrows } from "./render/wind-arrows";
import { createGulls } from "./render/gulls";
import { createFish } from "./render/fish";
import { createWater, type WaterFrame } from "./render/water";
import { drawnShare, sceneSamples, solidContext, createPicture } from "./render/picture";
import { configureRenderer, createWorld } from "./render/world";
import {
  applyEvent, castsShadows, CLUB_RIVALS, createRace, LIVE_PHYSICS, racePlace, sailOnAfterRace, stepRace, TICK, type InputEvent, type RaceOptions, type RaceState,
} from "./sim/race";
import { raceGuide } from "./sim/pilot";
import { wreckAge, wreckDuration } from "./sim/wash";
import { fadeRaceLine, placeRaceLine, raceLine } from "./render/marks";
import { createSailGuide } from "./render/sail-guide";
import { FLEET, fleetBoat, TOM_TOM, type FleetBoat } from "./sim/fleet";
import { createSeries, restoreSeries, seriesWind, SERIES_WINDS } from "./sim/series";
import { adaptForNativeApp } from "./native-app";
import { startAnalytics } from "./analytics";
import { createCruise } from "./cruise";


declare const __TELEMETRY_AUTO__: boolean | undefined;

startAnalytics();

const params = new URLSearchParams(location.search);
const telemetryEnabled =
  params.get("telemetry") !== "0" &&
  (params.has("telemetry") ||
    params.has("benchmark") ||
    (typeof __TELEMETRY_AUTO__ === "boolean" && __TELEMETRY_AUTO__));
let savedQuality: string | null = null;
try { savedQuality = localStorage.getItem(QUALITY_KEY); } catch { /* storage unavailable */ }
const quality: Quality = resolveQuality(
  location.search,
  savedQuality,
  matchMedia("(pointer: coarse)").matches,
  navigator.hardwareConcurrency,
);
/** Art-check views such as `?debugCam=abeam`; changes the camera only. */
let debugCam = params.get("debugCam");
/** Which boat an art-check view frames: a rival's number in the fleet (`&debugBoat=2`) or `ghost`. Tom Tom when absent. */
let debugBoat = params.get("debugBoat");
/** Art-check pose such as `?debugHeel=35`: draws Tom Tom heeled that many degrees. Looks only; the sim is untouched. */
const debugHeel = params.has("debugHeel") ? Number(params.get("debugHeel")) || 0 : null;
/** `?time=morning|afternoon|evening`: where the sun is; afternoon unless asked. */
const timeOfDay = parseTime(params.get("time"));
const daylight = document.querySelector<HTMLSelectElement>("#daylight select")!;
daylight.value = timeOfDay;
daylight.onchange = () => {
  const url = new URL(location.href);
  url.searchParams.set("time", daylight.value);
  location.assign(url);
};

/** `?liveries=off` draws the rivals as plain hulls under white sails, one sailor each: the baseline the liveries' cost is measured against. */
const liveries = params.get("liveries") !== "off";
/**
 * Test-only `?timeScale=4`: runs that many fixed sim ticks per real tick (1 to 8), so the end-to-end tests can replay
 * a whole race quickly. Every tick is still the same fixed step, so a replay ends exactly as it would in real time.
 */
const timeScale = Math.min(8, Math.max(1, Math.round(Number(params.get("timeScale")) || 1)));

/** `?sailor=standin` keeps the procedural sailor, as when the rigged model fails to load. */
if (params.get("sailor") === "standin") sailorModel.url = null;

const optionsPanel = document.querySelector<HTMLDialogElement>("#options")!;
let docked = !debugCam;
function showDock(show: boolean) {
  docked = show;
  document.body.classList.toggle("docked", show);
}
showDock(docked);
const riverStudy = params.get("river") !== "off";
const canvas = document.getElementById("scene") as HTMLCanvasElement;
// Stencil is needed for the cockpit mask that keeps the water out of the hulls (COCKPIT_STENCIL).
// Hardware MSAA on high quality keeps masts, ropes, sail edges and silhouettes crisp without stair-stepping. There it is
// the picture's own target that has it (./render/picture.ts), and the canvas only takes the finished frame.
const samples = quality === "high" ? sceneSamples() : null;
const developing = !!samples;
const solid = developing ? solidContext(canvas) : null;
const renderer = new WebGLRenderer({
  canvas, ...solid && { context: solid }, antialias: quality === "high" && !developing, powerPreference: "high-performance", stencil: !developing, depth: !developing,
});
const scaler = new ResolutionScaler({
  quality,
  devicePixelRatio: window.devicePixelRatio,
  enabled: !debugCam && !params.has("fixedDpr"),
});
configureRenderer(renderer, quality, scaler.pixelRatio);
renderer.setOpaqueSort(boatsNearestFirst);
// Reading each program's logs back stalls the first frame of a race for over a second. Players are spared it: the
// art-check views (and ?checkShaders) still read them, and programs compiled at the dock are checked there.
renderer.debug.checkShaderErrors = import.meta.env.DEV || !!debugCam || params.has("checkShaders");
const picture = samples ? createPicture(renderer, scaler.pixelRatio, samples) : null;
/** GPU time per frame, measured when asked for with `?gpuTimer=1` or when telemetry is active. */
let gpuTimer = params.has("gpuTimer") || telemetryEnabled ? createGpuTimer(renderer) : null;
function saved(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function save(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* This session only. */ }
}
const chosenSharp = resolveSharp(location.search, saved(SHARP_KEY), !!picture);
/** Picks the picture until the sailor does. Not in a fixed view or a benchmark, which must come out the same each time. */
const picking = chosenSharp === null && !debugCam && !params.has("fixedDpr") && !telemetryEnabled;
const cardTimer = picking ? gpuTimer ?? createGpuTimer(renderer) : null;
let autoSharp = picking ? new AutoSharp(saved(AUTO_SHARP_KEY), !!cardTimer) : null;
/** Every pixel is drawn: because the sailor asked for it, even if the frame rate drops, or because there is time to. */
let sharp = chosenSharp ?? autoSharp?.sharp ?? false;
/** After a pause or a change to what is drawn, the next few frames say nothing about how the graphics card is coping. */
function resetPacing() {
  scaler.resetWindow();
  autoSharp?.resetWindow();
}
/** Fits the size the scene is drawn at to the window, the fleet and how the graphics card is coping. */
function fitPicture(ratio = scaler.pixelRatio) {
  const share = drawnShare(views.length, canvas.clientWidth * scaler.maxRatio, canvas.clientHeight * scaler.maxRatio, ratio / scaler.maxRatio, sharp);
  picture?.setRatio(scaler.maxRatio * share);
  picture?.setFine(sharp);
}
/** Pixels drawn for each CSS pixel. */
const drawnRatio = () => picture?.ratio ?? renderer.getPixelRatio();
const world = createWorld(renderer, quality, timeOfDay, riverStudy, !!picture);
const startRibbon = raceLine(false), finishRibbon = raceLine(true);
startRibbon.userData.noReflect = true;
finishRibbon.userData.noReflect = true;
world.scene.add(startRibbon, finishRibbon);
const chase = new ChaseCamera(1);
if (debugCam === "regatta") {
  chase.camera.zoom = 3.1;
  chase.camera.updateProjectionMatrix();
}
const water = createWater(world.scene, quality, {
  horizon: world.lighting.waterHorizon, body: world.lighting.waterBody, reflections: riverStudy,
});
// A powerboat's shaders are compiled as she is built, or the race would stop for them when she first came past.
const compile = (object: Object3D, scene?: Scene): Promise<unknown> =>
  picture ? picture.compile(object, chase.camera, scene) : renderer.compileAsync(object, chase.camera, scene);
const traffic = createTraffic(world.scene, (boat) => {
  water.invalidateReflectCache();
  void compile(boat, world.scene).catch(() => {});
});
const targetArrow = createTargetArrow(world.scene);
const spray = createSpray(world.scene, quality, water.heightAt, drawnRatio, new Vector3(...world.lighting.spray));
const drawTargets = createChallengeProps(world.scene, water.heightAt);
let ladder: ReturnType<typeof bindLadder>;

const qualityButton = document.querySelector<HTMLButtonElement>("#quality-toggle");
let resetQualityConfirm = () => {};
if (qualityButton) {
  const baseLabel = quality === "high" ? "Graphics: High" : "Graphics: Low";
  const nextQuality: Quality = quality === "high" ? "low" : "high";
  const nextName = nextQuality === "high" ? "High" : "Low";
  let armed = false;
  resetQualityConfirm = () => {
    armed = false;
    qualityButton.textContent = baseLabel;
    qualityButton.setAttribute("aria-pressed", String(quality === "low"));
  };
  resetQualityConfirm();
  qualityButton.title = quality === "high"
    ? "Switch to Low graphics for smoother sailing on older laptops or tablets"
    : "Switch to High graphics for full river detail and shadows";
  qualityButton.addEventListener("click", () => {
    // Switching WebGL quality reloads the page: require a second click when paused mid-session
    // so the player never loses an active race or lesson by accident.
    if (!docked && !armed) {
      armed = true;
      qualityButton.textContent = `Switch to ${nextName}? (restarts)`;
      return;
    }
    let persisted = false;
    try {
      localStorage.setItem(QUALITY_KEY, nextQuality);
      persisted = localStorage.getItem(QUALITY_KEY) === nextQuality;
    } catch {
      /* storage unavailable: carry the choice in the URL below */
    }
    const url = new URL(location.href);
    if (persisted) url.searchParams.delete("quality");
    else url.searchParams.set("quality", nextQuality);
    location.assign(url.href);
  });
}

const sharpButton = document.querySelector<HTMLButtonElement>("#sharp-toggle")!;
function labelSharp() {
  sharpButton.textContent = sharp ? "Picture: Sharp" : "Picture: Smooth";
  sharpButton.setAttribute("aria-pressed", String(sharp));
  sharpButton.title = sharp
    ? "Every pixel is drawn. If sailing looks jerky, switch back to Smooth"
    : "Keeps sailing smooth. Sharp draws every pixel, for faster computers";
}
function turnSharp(on: boolean) {
  sharp = on;
  labelSharp();
  fitPicture();
  resetPacing();
}
labelSharp();
// Low graphics always draws straight to the screen.
sharpButton.hidden = !picture;
sharpButton.addEventListener("click", () => {
  autoSharp = null;
  turnSharp(!sharp);
  save(SHARP_KEY, sharp ? "1" : "0");
  // The sailor is looking at a paused race: show them the change straight away.
  if (frames) drawScene();
});

function precompileScene() {
  void compile(world.scene).then(() => {
    reportFailedPrograms();
    uploadTextures();
  }).catch(() => {});
}
/** Cheap once a program has compiled: only a broken one has its log read. */
function reportFailedPrograms() {
  const gl = renderer.getContext();
  for (const { program, name } of renderer.info.programs ?? []) {
    const linked = gl.getProgramParameter(program as WebGLProgram, gl.LINK_STATUS);
    if (!linked) console.error(`Shader ${name} failed: ${gl.getProgramInfoLog(program as WebGLProgram)}`);
  }
}
/** Sends the scene's pictures to the GPU while the home screen is up, hidden things' too, so a race starts at once. */
function uploadTextures() {
  world.scene.traverse((object) => {
    const { material } = object as { material?: Material | Material[] };
    for (const one of material ? [material].flat() : []) {
      for (const value of Object.values(one)) {
        if (value instanceof Texture && value.image && !(value as { isRenderTargetTexture?: boolean }).isRenderTargetTexture) {
          renderer.initTexture(value);
        }
      }
    }
  });
}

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
    water.invalidateReflectCache();
    // Pre-compile scenery shaders while still docked so clicking Start race never freezes.
    if (docked) precompileScene();
    void traffic.prepare();
  },
  (error) => console.error("The river scenery failed to load:", error),
);
if (sailorModel.url) {
  void loadSailorAsset(sailorModel.url).then(() => {
    // Give rigged sailors a microtask to attach, then precompile their skinned-mesh shaders.
    setTimeout(() => { if (docked) precompileScene(); }, 0);
  }, () => {});
}

let selected = savedBoat();
// Settle the sail and helm on a reach without advancing the player's race.
const showcase = createRace({ assistance: "fun", freeWind: 11 });
for (let i = 0; i < 120; i++) stepRace(showcase);
/** Then she sails slowly down the river for as long as the home screen is up. */
const cruise = createCruise(showcase);
let cruiseClock = 0;
let race: RaceState = createRace({ player: liveryKey(selected) });
const views: BoatView[] = [];
/** Keeps the sailors in the boat models posed tick by tick, for the race sailed and for its replay. */
const poses = new PoseTrack(() => views);
/** Draws whatever is being sailed between its ticks, so it moves evenly at any display rate. */
const glide = new Glide();
let jump = true;
const review = bindReview(canvas, chase, () => restart(), () => {
  jump = true;
  hudClock = Infinity;
  sound.reset();
}, {
  see(state) {
    poses.replay.see(state);
    glide.note(state, [state.boat, ...state.rivals], state.pass);
  },
  resume: poses.replay.resume,
});
const displayedRace = (): RaceState => ladder?.run?.state ?? review.state ?? race;
const sound = bindAudio(quality, displayedRace);
const voice = bindVoice(document.querySelector("#voice")!);
const ghost = bindGhost(world.scene, quality, document.querySelector("#ghost")!);
let coach = new CoachMemory();
let moments = new MomentLog(race);
/** Every boat's track through the race being sailed, for the finish card's map and the replay's corner map. */
let routeLog = new RouteLog();
/** The river's ground height, once the banks have loaded, so the route maps can draw them. */
let groundAt: ((x: number, z: number) => number) | undefined;
const routeCard = bindRouteCard(() => groundAt);
const resultCard = document.getElementById("result")!;
const reviewMap = bindReviewMap(() => groundAt);
const confetti = createConfetti(document.querySelector<HTMLCanvasElement>("#confetti")!);
/** The most skill stars earned on the course just raced, this race included; undefined for a scripted replay. */
let courseStars: number | undefined;
views.push(createBoatModel(fleetLivery(selected), quality, { player: true, riverStudy }));
world.scene.add(views[0].group);
/** Sail numbers/names of the rival models currently in the scene. */
let rivalKey = "";

/** Art check: roster boats to paint the rival models as, in place of the race's own (`window.__tomtom.dress`). */
let dressed: FleetBoat[] | null = null;
let artBoat: FleetBoat | undefined;
let ownDressed = selected;
function labelBoat(boat: FleetBoat) {
  canvas.setAttribute("aria-label", `${boat.name}, sail ${boat.sail}, sailing on the Lane Cove River`);
}
labelBoat(selected);

/**
 * Boys and girls are picked at random for the boats, afresh each race; a girl wears a ponytail. The sailor's own
 * helm is left as the player.
 */
const randomLook = (): SailorLook => ({ ponytail: Math.random() < 0.5 });
function pickSailors(view: BoatView, player: boolean) {
  view.setLooks(player ? null : randomLook(), randomLook());
}

function showBoat(boat: FleetBoat, twoUp = race.assistance === "fun") {
  if (boat === ownDressed && !!views[0].crew === twoUp) return;
  ownDressed = boat;
  labelBoat(boat);
  const view = createBoatModel(fleetLivery(boat), quality, { player: true, twoUp, riverStudy });
  pickSailors(view, true);
  world.scene.remove(views[0].group);
  views[0].dispose();
  views[0] = view;
  world.scene.add(view.group);
  water.invalidateReflectCache();
  poses.forget();
  jump = true;
}

/**
 * Rivals come from the club fleet and can change between races; rebuild their models when they do. Each
 * model is painted as its club boat. The new models are built before the old ones are let go, so a boat
 * in both fleets keeps its painted textures, and the rest are freed by the texture caches.
 */
function syncRivalViews(state: RaceState, twoUp = state.assistance === "fun") {
  const boats = state.rivals.map((rival, i) => (liveries ? dressed?.[i] ?? rival.entry?.fleet : undefined));
  const key = String(twoUp) + state.rivals.map((rival, i) => (boats[i] ? liveryKey(boats[i]) : `${rival.entry?.number}:${rival.entry?.name}`)).join("|");
  if (key === rivalKey) return;
  rivalKey = key;
  const old = views.splice(1);
  state.rivals.forEach((rival, i) => {
    const entry = rival.entry!;
    const view = createBoatModel(boats[i] ? fleetLivery(boats[i]) : { kind: "rival", number: entry.number, colour: entry.colour }, quality, { twoUp, riverStudy });
    pickSailors(view, false);
    views.push(view);
    world.scene.add(view.group);
  });
  for (const view of old) {
    world.scene.remove(view.group);
    view.dispose();
  }
  water.invalidateReflectCache();
  poses.forget();
  fitPicture();
  resetPacing();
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
/** Takes down where a sim step left the boats, for the picture to be drawn between steps. */
function noteSailed() {
  const run = ladder.run;
  if (run) glide.note(run.state, [run.state.boat, ...run.rivals], run.state.pass);
  else glide.note(race, [race.boat, ...race.rivals], race.pass);
}
poseSailed();

// Pending events are applied when the sim reaches their tick (input for a tick applies before its step).
let pending: InputEvent[] = [];
let replaying = false;
let practice = false;
let finishTick = Infinity;
let onBank = (_x: number, _z: number) => false;
const sailing = sailingOptions(assistance => {
  if (!docked && !ladder.run && !review.state && !replaying && race.mode === "sailing") {
    pending.push({ type: "assist", assistance, tick: race.tick });
  }
}, freeWind => restart(undefined, { startMode: "learn", freeWind }));

// Keep scores and ghosts separate for each route and the pre-wash game. The sprint's moved to -31 with its own finish
// line; each number of laps and the long river course keep their own.
const bestKey = () => storageKey(courseSave(race.boat.course, "tom-tom-best-sprint-31", "tom-tom-best-river-30", "tom-tom-best-"));
// Results refer to rival slots, which depend on the player's boat.
const seriesKey = () => storageKey("tom-tom-club-series-river" + (selected === TOM_TOM ? "" : ":" + liveryKey(selected)));
function loadSeries() {
  try {
    return restoreSeries(JSON.parse(localStorage.getItem(seriesKey()) ?? "null"), CLUB_RIVALS + 1);
  } catch { return createSeries(); }
}
let best: number | null = null;
let clubSeries = loadSeries();
function loadTime() {
  try {
    const saved = Number(localStorage.getItem(bestKey()));
    return Number.isFinite(saved) && saved > 0 ? saved : null;
  } catch { return null; }
}

/** Options the current race was created with, so replays and the ghost re-simulate the same race. */
let raceOptions: RaceOptions = { player: liveryKey(selected) };

function speedKey() { return storageKey("tom-tom-speed-" + race.wind.speed); }
function saveSpeed() {
  if (!race.outing) return;
  try {
    const previous = Number(localStorage.getItem(speedKey())) || 0;
    if (race.outing.peak > previous) localStorage.setItem(speedKey(), String(race.outing.peak));
  } catch { /* The session best is still on the HUD. */ }
}
window.addEventListener("pagehide", saveSpeed);

function restart(script?: InputEvent[], options?: RaceOptions, returningHome = false) {
  saveSpeed();
  if (ladder?.run || ladder?.menu) ladder.exit();
  showDock(false);
  optionsPanel.close();
  accumulator = 0;
  resetPacing();
  jump = true;
  hudClock = Infinity;
  review.close();
  const startMode = options?.startMode ?? race.startMode;
  const series = script ? { results: race.series?.results.slice(0, race.raceNumber - 1) ?? [] } : clubSeries;
  const player = options?.player === undefined ? selected : fleetBoat(options.player);
  const course = script || options ? options?.course : raceOptions.course;
  const riverCat = script ? options?.riverCat : !!course && Math.random() < 1 / 6;
  practice = false;
  finishTick = Infinity;
  const freeWind = options ? options.freeWind : raceOptions.freeWind;
  raceOptions = { assistance: script ? options?.assistance : sailing.assistance, freeWind, player: liveryKey(player), startMode, series: options?.series ?? series, course, riverCat, trafficRoll: script ? options?.trafficRoll : Math.random(),
    // A live race runs the fleet home after the sailor finishes, for the time sheet; scripted replays end as recorded.
    physics: script ? options?.physics : LIVE_PHYSICS, runOut: script ? options?.runOut : true, wrecks: script ? options?.wrecks : true };
  // Art checks can dress an unlabelled script. A recorded boat takes precedence.
  showBoat(script && options?.player === undefined && artBoat ? artBoat : player, raceOptions.assistance === "fun");
  race = createRace(raceOptions);
  if (race.outing) {
    try {
      const speed = Number(localStorage.getItem(speedKey()));
      if (Number.isFinite(speed) && speed > 0) race.outing.peak = speed;
    } catch { /* Session only. */ }
  } else syncRivalViews(race);
  // Scripted replays and art checks keep the boats as they were, so their pictures compare.
  if (!script) views.forEach((view, i) => pickSailors(view, i === 0));
  poseSailed();
  coach = new CoachMemory();
  moments = new MomentLog(race);
  routeLog = new RouteLog();
  confetti.clear();
  courseStars = undefined;
  best = loadTime();
  ghost.reset(race.boat.course);
  voice.clear();
  sound.reset();
  pending = [...(script ?? [])].sort((a, b) => a.tick - b.tick);
  replaying = script !== undefined;
  chase.reset(race.boat);
  recorded = [];
  if (!returningHome) telemetry?.onRaceStart(raceOptions, race, replaying);
}

let recorded: InputEvent[] = [];
const inputSink: InputSink = {
  tick: () => ladder?.run?.state.tick ?? race.tick,
  push(event) {
    // Always let a glance go, even if a menu opened while Q or E was held.
    if ("key" in event && event.type === "up" && (event.key === "q" || event.key === "e")) chase.glance(event.key, false);
    if (docked || optionsPanel.open || ladder.menu) return;
    if ("key" in event && (event.key === "q" || event.key === "e") &&
        ladder.run?.challenge.id !== "wind-lab" && !review.state) {
      // Held, Q and E glance over the port or starboard side; held together they look astern.
      chase.glance(event.key, event.type === "down");
      hudClock = Infinity;
      return;
    }
    if (ladder.run) { ladder.run.input(event); return; }
    if (replaying || review.state || race.mode !== "sailing") return;
    pending.push(event);
  },
  restart() {
    // R makes the keyboard forget its held keys without releasing them, so drop any glance even if the restart is refused.
    chase.glance("q", false);
    chase.glance("e", false);
    if (docked || optionsPanel.open || ladder.menu) return;
    if (ladder.run) ladder.retry();
    else raceAgain();
  },
};
// Touch or keyboard mode: from the device, then whichever the sailor uses. `?touch=1` / `?touch=0` pins it.
bindInputMode(params.get("touch") === "1" ? true : params.get("touch") === "0" ? false : null);
bindKeyboard(inputSink);
bindTouch(inputSink);
ladder = bindLadder({
  player: () => selected,
  docked: () => docked,
  race: launchRace,
  instruments: bindFeelMode(), voice: voice.say,
  launched() {
    showDock(false);
    jump = true;
    viewChoice = null;
    review.close(); voice.clear(); sound.reset(); chase.reset(displayedRace().boat); hudClock = Infinity;
  },
  changed() {
    if (ladder.run) ladder.run.pause();
    else if (!replaying && !review.state) pending.push(...releaseHelm(race.held, pending, race.tick));
    voice.clear();
  },
  leave() {
    // Take the first resumed step before drawing the shared models again.
    accumulator = TICK;
    jump = true;
    sound.reset(); voice.clear(); chase.reset(race.boat); hudClock = Infinity;
  },
});
const couch = bindCouch();
bindClubhouse();
/** Inputs that hold the rudder at an angle (a stick, the touch tiller) let go of a key without centring the rudder. */
const analogueSink: InputSink = {
  ...inputSink,
  push: event => inputSink.push(event.type === "up" || event.type === "down" ? { ...event, analogue: true } : event),
};
/** A race or lesson is being sailed, with no menu, pause or replay in the way. */
const helmActive = () =>
  !docked && !optionsPanel.open && !ladder.menu && !review.state &&
  (ladder.run ? ladder.run.stars === null : !replaying && race.mode === "sailing" && !race.boat.finished);
bindGamepad(analogueSink, displayedRace, pause, helmActive);
bindTouchHelm(analogueSink, displayedRace, helmActive, () => ladder?.run?.lesson === true,
  () => ladder?.run?.coached === true);

/**
 * Coach lessons can be watched from above (heading and wind) or close behind (boom and sailor). Each step
 * suggests one until the player picks with O or the view button; the pick then holds for the run.
 */
let viewChoice: "overhead" | "close" | null = null;
const viewButton = document.querySelector<HTMLButtonElement>("#view-toggle")!;
function lessonView() {
  const run = ladder?.run;
  if (!run?.coached) return "close";
  return viewChoice ?? run.stepInfo?.view ?? "close";
}
function toggleView() {
  if (!ladder.run?.coached || ladder.menu) return;
  viewChoice = lessonView() === "overhead" ? "close" : "overhead";
  viewButton.blur();
}
viewButton.addEventListener("click", toggleView);
window.addEventListener("keydown", e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.key.toLowerCase() !== "o" || optionsPanel.open) return;
  toggleView();
});

function launchRace(club: boolean) {
  const wind = club ? seriesWind(clubSeries.results.length === SERIES_WINDS.length ? createSeries() : clubSeries) : steadyWind;
  brief(wind, club, course => restart(undefined, { startMode: club ? "club" : "learn", course }));
}

// A phone held sideways has no room for the help under the settings: there it waits to be opened.
const help = optionsPanel.querySelector<HTMLDetailsElement>("#sail-help")!, helpPane = optionsPanel.querySelector<HTMLElement>(".options-scroll")!;
if (matchMedia("(max-height: 460px)").matches) help.open = false;
const cueMore = () => helpPane.classList.toggle("more", helpPane.scrollHeight - helpPane.scrollTop - helpPane.clientHeight > 40);
helpPane.addEventListener("scroll", cueMore, { passive: true });
help.addEventListener("toggle", cueMore);
new ResizeObserver(cueMore).observe(helpPane);

function pause() {
  if (optionsPanel.open || document.querySelector("#river-dialog[open]")) return;
  saveSpeed();
  if (ladder.run) ladder.run.pause();
  else if (!replaying && !review.state) pending.push(...releaseHelm(race.held, pending, race.tick));
  voice.clear();
  document.querySelector("#options-title")!.textContent = docked ? "Settings" : "Sailing paused";
  document.querySelector("#resume")!.textContent = docked ? "Done" : "Keep sailing";
  document.querySelector("#retry")!.textContent = ladder.run ? "Retry" : race.freeSail ? "Relaunch" : "Restart race";
  document.querySelector<HTMLElement>("#course-map")!.hidden = docked || !!race.freeSail || !!ladder.run || !!review.state || race.boat.finished;
  document.querySelector<HTMLElement>("#skills")!.hidden = docked || !!review.state;
  daylight.parentElement!.hidden = !docked;
  sailing.pause(docked || (!ladder.run && !review.state && !replaying && race.mode === "sailing"));
  optionsPanel.showModal();
  cueMore();
}
function home() {
  restart(undefined, { startMode: "learn" }, true);
  showDock(true);
  document.querySelector<HTMLButtonElement>("#sail")!.focus({ preventScroll: true });
}
const boatyard = bindBoatyard(selected, boat => showBoat(boat, sailing.assistance === "fun"), boat => {
  selected = boat;
  clubSeries = loadSeries();
  home();
});
document.querySelector("#course-map")!.addEventListener("click", () => brief(race.wind, race.startMode === "club", undefined, race));
document.querySelector("#pause")!.addEventListener("click", pause);
document.querySelector("#settings")!.addEventListener("click", pause);
document.querySelector("#home")!.addEventListener("click", home);
document.querySelector("#finish-home")!.addEventListener("click", home);
document.querySelector("#sail")!.addEventListener("click", () => launchRace(false));
document.querySelector("#club")!.addEventListener("click", () => launchRace(true));
document.querySelector("#resume")!.addEventListener("click", () => optionsPanel.close());
document.querySelector("#retry")!.addEventListener("click", () => {
  optionsPanel.close();
  inputSink.restart();
});
optionsPanel.addEventListener("close", () => {
  resetQualityConfirm();
  // Give Space back to the helm on resume. Home and Settings keep their dock focus.
  document.querySelector<HTMLButtonElement>("#pause")!.blur();
});
window.addEventListener("keydown", e => {
  if (e.defaultPrevented || e.key !== "Escape" || e.repeat || docked || optionsPanel.open || ladder.menu || ladder.run?.stars != null) return;
  if (race.mode === "finished" && !review.state && !ladder.run) return;
  e.preventDefault();
  pause();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && !docked && !replaying && (ladder.run || review.state || race.mode === "sailing")) pause();
});

function step() {
  if (ladder.menu || ladder.run) { ladder.step(); return; }
  if (race.mode === "finished") {
    sailOnAfterRace(race);
    return;
  }
  while (pending.length && pending[0].tick <= race.tick) {
    const event = pending.shift()!;
    if (event.type === "assist") {
      coach = new CoachMemory();
      voice.clear();
    }
    applyEvent(race, event);
    recorded.push(event);
    telemetry?.onInputEvent(event);
  }
  const boatWasRacing = !race.boat.finished;
  studio?.preparePhysics();
  stepRace(race, TICK);
  telemetry?.onRaceTick(race);
  if (race.freeSail) {
    if (onBank(race.boat.x, race.boat.z)) {
      resetToCourse(race.boat);
      race.announcement = "Shallow water! Back beside the first buoy.";
      race.announcementTime = 3;
      jump = true;
    }
    recorded.length = 0;
    return;
  }
  moments.observe(race);
  routeLog.observe(race);
  const call = race.assistance === "expert" ? null : updateCoach(race, coach);
  if (call) voice.say(call.say);
  // Crossing the finish line is the moment to celebrate, wherever Tom Tom placed: more paper for a podium.
  if (boatWasRacing && race.boat.finished && race.boat.finishTime !== null) {
    finishTick = race.tick;
    telemetry?.onRaceFinish(race);
    const place = racePlace(race);
    confetti.burst(Math.round((place === 1 ? 70 : place <= 3 ? 44 : 26) * (quality === "low" ? 0.6 : 1)));
    // Scripted replays (the test hook) don't count towards the stars kept for a course.
    if (!replaying && !practice) {
      courseStars = saveStars(race.boat.course, race.startMode === "club", moments.stars(race).filter(star => star.earned).length);
    }
  }
  // Tom Tom crosses the finish. In a club race the race carries on while the fleet finishes,
  // so act on the moment of finishing, not on every tick afterwards.
  if (boatWasRacing && race.boat.finished && race.boat.finishTime !== null && race.startMode === "learn") {
    // The ghost and personal best are learn-mode races, which always start the same way.
    if (!practice) ghost.save({ assistance: raceOptions.assistance, player: raceOptions.player, riverCat: race.riverCat, trafficRoll: race.trafficRoll, wrecks: race.wrecks, physics: race.physics, finishTime: race.boat.finishTime, events: recorded });
    // Scripted replays (the test hook) don't count as Toby's personal best.
    if (!practice && !replaying && (best === null || race.boat.finishTime < best)) {
      best = race.boat.finishTime;
      try {
        localStorage.setItem(bestKey(), String(best));
      } catch {
        /* storage unavailable */
      }
    }
  }
  // stepRace may have just ended the race (TypeScript can't see that mutation, hence the widening).
  if ((race.mode as RaceState["mode"]) === "finished" && !practice && !replaying) {
    recordFinish(race);
    season = recordSeason(race);
    if (!race.series) return;
    clubSeries = race.series;
    try {
      localStorage.setItem(seriesKey(), JSON.stringify(clubSeries));
    } catch {
      /* Series still works for this session. */
    }
  }
}

let resized = false;
let frames = 0;
function resize() {
  const { clientWidth: width, clientHeight: height } = canvas;
  renderer.setSize(width, height, false);
  fitPicture();
  chase.camera.aspect = width / height;
  chase.camera.updateProjectionMatrix();
  resized = true;
  // setSize clears the canvas, and this runs after the frame was drawn but before it is shown: draw it again, or
  // leaving the dock for a race would show one blank frame.
  if (frames) {
    drawScene();
    frames++;
  }
}
new ResizeObserver(resize).observe(canvas);
resize();

let previous = performance.now();
let accumulator = 0;
let elapsed = 0;
/** Scene time the rowing quads were last drawn at, or null while they are off the water. */
let rowingTime: number | null = null;
let hudClock = 0;
/** Where the player's boat was last drawn, sim metres: between two ticks (./render/glide.ts). */
const drawnAt = { x: 0, z: 0 };
/** Rolling average of the CPU time spent updating all boat models, in milliseconds. */
let boatMs = 0;
/** Rolling average of the CPU time spent in renderer.render: handing the frame's draws to the GPU, in milliseconds. */
let renderMs = 0;
let lastDrawnTick = 0;
const protest = document.querySelector<HTMLElement>("#protest")!;
const protestText = document.querySelector<HTMLElement>("#protest-text")!;
const guide = document.querySelector<HTMLElement>("#guide")!;
const sailGuide = createSailGuide();
const windArrows = createWindArrows(world.scene);
const gulls = createGulls(world.scene);
const fish = createFish(world.scene);
world.environment.ready.then((data) => {
  onBank = (x, z) => data.ground(x, z) > -0.3;
  groundAt = (x, z) => data.ground(x, z);
  windArrows.setLand(onBank);
}, () => {});
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
// With reduced motion a wreck is shown as it ends, not thrown about; its crew are posed to match.
showWrecksStill(reducedMotion.matches);
reducedMotion.addEventListener("change", () => showWrecksStill(reducedMotion.matches));
const projected = new Vector3();
let studio: ReturnType<typeof import("./studio").mountStudio> | undefined;
if (import.meta.env.DEV || params.has("studio")) {
  async function toggleStudio() {
    if (studio) return studio.toggle();
    const { mountStudio } = await import("./studio");
    if (studio) return;
    gpuTimer ??= cardTimer ?? createGpuTimer(renderer);
    studio = mountStudio(world, renderer, chase.camera, gpuTimer,
      () => race.freeSail && !docked && !ladder.run && !review.state ? race.boat : null);
  }
  window.addEventListener("keydown", event => {
    if (event.code !== "Backquote") return;
    event.preventDefault();
    if (!event.repeat) void toggleStudio();
  });
  if (params.has("studio")) void toggleStudio();
}
let telemetry: import("./telemetry").TelemetryController | undefined;
if (telemetryEnabled) {
  void import("./telemetry").then(({ mountTelemetry }) => {
    telemetry = mountTelemetry({
      renderer,
      quality,
      timeOfDay,
      riverStudy,
      liveries,
      fixedDpr: params.has("fixedDpr"),
      replay: (events, options) => restart(events, options),
    });
    const benchId = params.get("benchmark");
    if (benchId) void telemetry.loadBenchmarkById(benchId);
  });
}

function drawScene() {
  water.reflect(renderer, chase.camera);
  if (picture) picture.draw(world.scene, chase.camera);
  else renderer.render(world.scene, chase.camera);
}

function frame(now: number) {
  // The local multiplayer game renders its own scene. The dock is drawn no more than 60 times a second, 30 on low quality.
  if (docked && (couch.isOpen || (!resized && !jump && now - previous < (quality === "high" ? 15 : 32)))) {
    requestAnimationFrame(frame);
    return;
  }
  const frameStart = telemetry ? performance.now() : 0;
  const paused = docked || optionsPanel.open || ladder.menu || ladder.run?.stars != null;
  sound.soften(paused);
  const rawDtMs = now - previous;
  const dt = studio?.frozen ? 0 : Math.max(0, Math.min(rawDtMs / 1000, 0.25));
  previous = now;
  const preview = docked || boatyard.open;
  let dprStepped = false;
  if (preview && (!frames || hudClock === Infinity)) {
    syncHud(race, best, { savedRaces: clubSeries.results.length, practice });
    hudClock = 0;
  }
  if (paused && !preview) {
    // The part of a tick already drawn is kept, or the boats would slip back by it as the race goes on.
    resetPacing();
    if (hudClock === Infinity || !frames) {
      syncHud(displayedRace(), best, { savedRaces: clubSeries.results.length, challenge: ladder.run, practice });
      hudClock = 0;
    }
    if (frames) {
      if (!docked) resized = false;
      requestAnimationFrame(frame);
      return;
    }
  } else if (!preview && !debugCam) {
    const nextRatio = sharp ? null : scaler.sample(rawDtMs);
    if (nextRatio !== null) {
      dprStepped = true;
      if (picture) fitPicture(nextRatio);
      else {
        renderer.setPixelRatio(nextRatio);
        renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
      }
    }
    const picked = autoSharp?.sample(rawDtMs, scaler.frameMs, scaler.pixelRatio < scaler.maxRatio, cardTimer?.takeLast() ?? null) ?? null;
    if (picked !== null) {
      dprStepped = true;
      turnSharp(picked);
      save(AUTO_SHARP_KEY, picked ? "1" : "0");
    }
  }
  elapsed += dt;
  if (review.state) review.advance(dt);
  else if (!docked) {
    // Club controls lock at the horn. Run out the fleet in a few seconds,
    // preserving every fixed step, placing and replay pose.
    // A wreck plays out in real time before the fleet is run out.
    const waiting = !ladder.run && race.mode === "sailing" && race.boat.finished && (wreckAge(race, race.boat) ?? Infinity) >= wreckDuration(race.boat);
    accumulator += waiting ? Math.min(dt * 15, 0.25) : dt * timeScale;
  }
  // Even in fast-forward, cap work at 250 ms (15 ticks). Keep the fractional tick
  // so slower screens don't lose race time or fall behind the sail animation.
  const simFrom = telemetry ? performance.now() : 0;
  let simTicks = 0;
  // A key or tiller waiting on the next tick is sailed and drawn this frame, even if the screen came round a
  // moment before the tick was due; the time is paid back on the next one.
  const waitingInput = () => !simTicks && accumulator > 0 && !review.state && !docked && !replaying && !ladder.run && race.mode === "sailing" &&
    pending.length > 0 && pending[0].tick <= race.tick;
  while (accumulator >= TICK || waitingInput()) {
    step();
    // The sailors are posed for every sim tick, not once a frame, so a pose never depends on the display rate.
    poseSailed();
    noteSailed();
    accumulator -= TICK;
    simTicks++;
  }
  // A race or challenge run that has only just come on is posed as it stands; a replay poses its own ticks.
  if (!preview && !review.state) poseSailed();
  const simMs = telemetry ? performance.now() - simFrom : 0;

  // Camera first: the water grid and wake mask are positioned around it.
  const camFrom = telemetry ? performance.now() : 0;
  const shown = preview ? showcase : displayedRace();
  const twoUp = (preview ? sailing.assistance : shown.assistance) === "fun";
  if (!!views[0].crew !== twoUp) showBoat(ownDressed, twoUp);
  if (preview) {
    // With reduced motion she stays where she is, and so does the water.
    cruiseClock = reducedMotion.matches ? 0 : cruiseClock + dt;
    while (cruiseClock >= TICK) {
      cruiseClock -= TICK;
      if (cruise.step()) jump = true;
      poses.sail(showcase);
      glide.note(showcase, [showcase.boat]);
    }
    poses.sail(showcase);
  }
  canvas.classList.toggle("fading", preview && cruise.ending);
  if (!preview && views[1] && !!views[1].crew !== twoUp) syncRivalViews(race, twoUp);
  const rivals = preview ? [] : ladder.run?.rivals ?? shown.rivals;
  const boats = [shown.boat, ...rivals];
  // From here until it is drawn the race stands between its last two ticks; `drawnTick` is when, in ticks.
  const drawnTick = glide.place(shown, boats, preview ? cruiseClock / TICK : review.state ? review.fraction : Math.max(0, accumulator / TICK), shown.pass);
  const sceneTime = preview && reducedMotion.matches ? 0 : review.state ? drawnTick * TICK : elapsed;
  const sceneDt = review.state ? Math.min(0.25, Math.abs(drawnTick - lastDrawnTick) * TICK) : dt;
  lastDrawnTick = drawnTick;
  const heading = review.orbitHeading();
  const overhead = !preview && heading === undefined && !debugCam && lessonView() === "overhead";
  // The compass heading at the top of the overhead picture, so the HUD's wind arrow agrees with the screen.
  let overheadUp: number | undefined;
  // The label also changes with touch controls, which drop the key name.
  const viewLabel = controlNames(overhead ? "Close view (O)" : "From above (O)");
  if (viewButton.textContent !== viewLabel) {
    viewButton.setAttribute("aria-pressed", String(overhead));
    viewButton.textContent = viewLabel;
  }
  // A wreck is watched from where she was struck, the camera turning to look the way the pieces are thrown.
  const wreckAt = !preview && shown.boat.wreck ? Math.max(0, drawnTick - shown.boat.wreck.tick) * TICK : null;
  if (preview) frameSabot(chase.camera, shown.boat);
  else if (heading === undefined) {
    chase.update(wreckAt === null ? shown.boat : { ...shown.boat, ...wreckView(shown.boat, wreckAt) },
      studio ? dt * studio.smoothing : dt, rivals, docked || ladder.run ? 0 : shown.countdown, {
        heave: water.heightAt(shown.boat.x, shown.boat.z, sceneTime),
        gust: shown.boat.wind / shown.wind.speed,
        // A little space beside the mast keeps the next mark visible over the bow. Fixed views take none.
        side: debugCam || overhead ? 0 : Math.min(ladder.run ? 1.65 : 1.1, chase.camera.aspect * 1.7),
        close: sailing.close && !ladder.run && !shown.countdown,
        calm: reducedMotion.matches || overhead || !!debugCam || wreckAt !== null,
      });
    if (overhead) {
      overheadUp = (ladder.run!.course.overheadUp === "heading" ? shown.boat.heading : shown.boat.from) + chase.viewOffset;
      overheadView(chase.camera, shown.boat, overheadUp);
    }
    else if (!debugCam) {
      const portrait = Math.max(0, 1 - chase.camera.aspect);
      // On short upright phones, keep the boat and speed above the thumb pads.
      if (portrait > 0 && document.body.classList.contains("touch")) {
        const compact = Math.max(0, Math.min(1, (765 - innerHeight) / 200));
        chase.camera.translateZ(1.35 * compact);
        chase.camera.translateY(-0.67 * compact);
      }
    }
    // Pull back and up to see the sailors fly, with a jolt as she is hit.
    if (wreckAt !== null && !overhead && !debugCam) {
      const pull = Math.min(1, wreckAt / 0.7);
      chase.camera.translateZ(6 * pull);
      chase.camera.translateY(2.2 * pull);
      chase.camera.rotateX(-0.06 * pull);
      if (shown.boat.wreck?.kind === "RiverCat" && wreckAt > 1.9 && !reducedMotion.matches) {
        // Close in once the sailors land. Pan with the first few metres of the getaway.
        const camera = chase.camera;
        const { x, z } = wreckOrigin(shown.boat, wreckAt);
        const push = shown.boat.wreck.push;
        const blend = smoothstep(1.9, 4.6, wreckAt);
        // Let the RIB clear the edge before the rescue ends, even in landscape.
        const pan = 2 * smoothstep(8, 9.5, wreckAt) * (1 - smoothstep(9.5, 10.8, wreckAt));
        const back = Math.max(0, 4 / camera.aspect - 4);
        const before = camera.quaternion.clone();
        camera.position.lerp(new Vector3(x - push.x * back + push.z * 2, 2.45, -z + push.z * back + push.x * 2), blend);
        camera.lookAt(x + push.x * 7 - push.z * pan, .56, -z - push.z * 7 - push.x * pan);
        camera.quaternion.slerp(before, 1 - blend);
      }
      if (!reducedMotion.matches && wreckAt < 1) {
        const shake = 0.22 * (1 - wreckAt);
        chase.camera.rotateZ(0.12 * shake * Math.sin(wreckAt * 71));
        chase.camera.translateX(shake * Math.sin(wreckAt * 53));
        chase.camera.translateY(shake * Math.sin(wreckAt * 61));
      }
    }
    const framed = debugBoat === "ghost" ? ghost.boat() : shown.rivals[Number(debugBoat) - 1];
    debugView(debugCam, chase.camera, framed ?? shown.boat);
  }
  studio?.cameraOffset();
  // Mark the actual aiming point on the water. The bearing remains useful when it goes off screen.
  const racing = !shown.freeSail && !preview && !ladder.run && !shown.boat.finished && shown.mode === "sailing";
  const route = racing ? raceGuide(shown) : null;
  const line = route?.line;
  // The line has its own distance before the start.
  targetArrow.update(racing && !debugCam ? arrowTarget(shown.boat) : null, chase.camera, sceneTime, shown.boat.phase ? shown.boat : undefined);
  fadeRaceLine(startRibbon, racing && shown.boat.phase === 0, dt);
  const finishing = racing && shown.boat.phase === 2 && !shown.sailors[0].penalty;
  fadeRaceLine(finishRibbon, finishing, dt);
  if (finishing) placeRaceLine(finishRibbon, finishLine(shown.boat.course));
  const goal = ladder.run ? ladder.run.goal : shown.startMode === "learn" || finishing ? route?.target : null;
  guide.hidden = true;
  if (!preview && (ladder.run || line) && goal && !shown.boat.finished && !review.state && !debugCam && !shown.boat.recover) {
    chase.camera.updateMatrixWorld();
    toWorld(goal.x, goal.z, line ? 0.56 : 0.95, projected).project(chase.camera);
    if (projected.z < 1 && projected.z > 0 && Math.abs(projected.x) < .95 && Math.abs(projected.y) < .68) {
      guide.hidden = false;
      if (guide.textContent !== (line ?? "")) guide.textContent = line ?? "";
      guide.style.left = (50 + projected.x * 50) + "%";
      guide.style.top = (50 - projected.y * 50) + "%";
    }
  }
  // The rowing quads are on the water whenever ./render/traffic.ts draws them, positioned on sim time so
  // visuals, audio shouts and hull collisions line up exactly.
  const rowerTime = drawnTick * TICK;
  rowingTime = !preview && !ladder.run ? rowerTime : null;
  sound.update(chase.camera, rowingTime);
  // The ghost is a learn-mode best race; it doesn't line up with a club start.
  const ghostVisible = !race.freeSail && !preview && !ladder.run && !review.state && race.mode === "sailing" && race.startMode === "learn";
  ghost.update(race.tick, ghostVisible, elapsed, dt, water.heightAt, 1 + drawnTick - shown.tick);
  const camMs = telemetry ? performance.now() - camFrom : 0;
  const envFrom1 = telemetry ? performance.now() : 0;
  world.follow(shown.boat.x, shown.boat.z, sceneTime);
  views.forEach((view, i) => { view.group.visible = i < boats.length; });
  drawTargets(preview ? null : ladder.run ?? shown.outing ?? null, sceneTime);
  const envMs1 = telemetry ? performance.now() - envFrom1 : 0;
  const waterFrom = telemetry ? performance.now() : 0;
  const waterFrame: WaterFrame = {
    // The race breeze, not the boat's: Tom Tom's own breeze changes as the boat sails through a gust (boat.wind).
    time: sceneTime, dt: sceneDt, wind: { speed: shown.wind.speed, from: shown.wind.from }, boats, camera: chase.camera,
    pass: preview || ladder.run ? null : shown.pass,
    floats: [...(preview || ladder.run ? [] : shown.buoys.map(({ x, z, radius }) => ({ x, z, heading: 0, length: radius, beam: radius }))), ...world.environment.moored(),
      // A capsized or wrecked hull lies in the water as a buoy does, and the ripples lap round it.
      ...boats.filter(boat => boat.wreck || boat.recover > 0).map(({ x, z, heading }) => ({ x, z, heading, length: 1.25, beam: 0.7 }))],
    gusts: preview ? null : shown.gusts, raceSeconds: drawnTick * TICK, lees: !preview && !ladder.run && castsShadows(shown),
  };
  chase.camera.updateMatrixWorld();
  traffic.update(waterFrame.pass ?? null, sceneTime, water.heightAt, !preview && !ladder.run, shown.boat, rowerTime, chase.camera);
  if (studio) {
    waterFrame.waveScale = studio.waveScale;
    studio.styleBoat(views[0]);
  }
  water.update(waterFrame);
  spray.update(waterFrame);
  const waterMs = telemetry ? performance.now() - waterFrom : 0;
  const boatsFrom = performance.now();
  protest.hidden = true;
  const camX = chase.camera.position.x, camZ = -chase.camera.position.z;
  boats.forEach((boat, i) => {
    const drawn = i === 0 && debugHeel !== null ? { ...boat, heel: debugHeel } : boat;
    const cameraDistance = i === 0 || debugCam ? undefined : Math.hypot(boat.x - camX, boat.z - camZ);
    // Boats near enough for it to show ride the slope of the waves, and their sailors sway with them.
    const near = Math.hypot(boat.x - camX, boat.z - camZ) < 32;
    views[i].update(drawn, { jump, tick: reducedMotion.matches ? undefined : drawnTick, time: sceneTime, dt: sceneDt, waterHeight: water.heightAt(boat.x, boat.z, sceneTime),
      waterSlope: near ? water.slopeAt(boat.x, boat.z, boat.heading, sceneTime) : undefined, cameraDistance, lens: chase.camera.position });
    if (!boat.impact?.glareAt || boat.recover || preview || debugCam || shown.mode !== "sailing") return;
    const age = (drawnTick - boat.impact.tick) * TICK;
    if (age < 0.15 || age > 1.65) return;
    // Anchor the protest to the other helm's cap as the hull rolls and turns.
    const view = views[i];
    const cap = view.sailor.state?.headTop;
    if (cap) projected.copy(cap);
    else projected.set(boat.weight * 0.6, 1.2, 0.42);
    view.rig.updateWorldMatrix(true, false);
    chase.camera.updateMatrixWorld();
    projected.applyMatrix4(view.rig.matrixWorld).project(chase.camera);
    if (projected.z < 0 || projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) return;
    protest.hidden = false;
    protestText.textContent = "Oi!";
    protest.style.left = Math.min(innerWidth - 66, Math.max(14, (1 + projected.x) * innerWidth / 2)) + "px";
    protest.style.top = Math.max(48, (1 - projected.y) * innerHeight / 2 - 14) + "px";
    protest.style.opacity = String(Math.min(1, (1.65 - age) * 5));
  });
  // Rowers shout "Hey!" when the player bumps their quad.
  if (protest.hidden && rowingTime !== null && !preview && !debugCam && shown.mode === "sailing" && !shown.boat.recover) {
    const hit = shown.boat.impact;
    if (hit?.rower !== undefined) {
      const age = (drawnTick - hit.tick) * TICK;
      if (age >= 0 && age <= 1.65) {
        const quad = rowingPose(rowingTime, ROWING_LANES[hit.rower]);
        chase.camera.updateMatrixWorld();
        toWorld(quad.x, quad.z, 1.35, projected).project(chase.camera);
        if (projected.z >= 0 && projected.z <= 1 && Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1) {
          protest.hidden = false;
          protestText.textContent = "Hey!";
          protest.style.left = Math.min(innerWidth - 66, Math.max(14, (1 + projected.x) * innerWidth / 2)) + "px";
          protest.style.top = Math.max(48, (1 - projected.y) * innerHeight / 2 - 14) + "px";
          protest.style.opacity = String(Math.min(1, (1.65 - age) * 5));
        }
      }
    }
  }
  jump = false;
  const boatsDur = performance.now() - boatsFrom;
  boatMs += (boatsDur - boatMs) * 0.05;
  const envFrom2 = telemetry ? performance.now() : 0;
  const showWind = !preview && !debugCam && !docked && heading === undefined && shown.mode === "sailing" && !shown.boat.finished && !shown.boat.recover;
  windArrows.update(waterFrame, showWind && !document.body.classList.contains("feel"), reducedMotion.matches);
  // Birds hanging still in the air would look wrong, so reduced motion goes without them; art-check views too.
  gulls.update(sceneTime, sceneDt, shown.boat, !preview && !debugCam && !reducedMotion.matches);
  // Now and then a fish leaps ahead of the boat. Not on the dock, in art checks or with reduced motion.
  fish.update(sceneTime, shown.boat, !preview && !debugCam && !reducedMotion.matches && environmentReady,
    (x, z) => !onBank(x, z) && !onBank(x + 3, z) && !onBank(x - 3, z) && !onBank(x, z + 3) && !onBank(x, z - 3));
  sailGuide(shown, views[0], chase.camera, sceneTime, shown.countdown <= 0 || shown.boat.trimState === "drawing", showWind,
    !review.state && (!ladder.run?.lesson || ladder.run.index === 2));
  const { marks } = shown.boat.course, pin = finishPin(shown.boat.course);
  for (const [index, bob] of world.markBobs.entries()) {
    // The start line's two buoys, a buoy for each mark the river has room for, then a finish line's own buoy.
    const finishBob = index === world.markBobs.length - 1;
    const mark = finishBob ? undefined : marks[index - 2];
    // The race numbers its buoys the same way, with the finish buoy straight after the course's marks.
    const buoy = index < 2 ? index : mark ? index : finishBob && pin ? 2 + marks.length : -1;
    bob.mesh.visible = !preview && !ladder.run && buoy >= 0;
    if (bob.mesh.visible) bob.mesh.userData.fly?.(reducedMotion.matches ? 0 : sceneTime + bob.phase, shown.wind.from);
    const at = mark ? markPoint(mark) : finishBob ? pin : null;
    if (at) toWorld(at.x, at.z, 0, bob.mesh.position);
    bob.mesh.position.y = Math.sin(sceneTime * 1.6 + bob.phase) * 0.06;
    if (riverStudy && bob.mesh.visible) {
      bob.mesh.position.y = water.heightAt(bob.mesh.position.x, -bob.mesh.position.z, sceneTime);
    }
    bob.mesh.rotation.z = Math.sin(sceneTime * 1.3 + bob.phase) * 0.05;
    bob.mesh.rotation.x = 0;
    if (reducedMotion.matches) continue;
    for (const { impact } of boats) {
      if (buoy < 0 || impact?.buoy !== buoy) continue;
      const age = (drawnTick - impact.tick) * TICK;
      if (age < 0 || age > 2) continue;
      const lean = impact.strength * Math.sin(age * 11) * Math.exp(-age * 2.6);
      bob.mesh.rotation.z -= lean * impact.normal.x;
      bob.mesh.rotation.x -= lean * impact.normal.z;
      bob.mesh.position.y -= Math.abs(lean) * (mark ? 0.2 : 0.5);
    }
  }
  world.environment.update(sceneTime, shown.boat.from, chase.camera);
  const envMs = telemetry ? envMs1 + (performance.now() - envFrom2) : 0;
  // On the frames between those the mirror is drawn on (see water.reflect), so no one frame does both.
  const shadowUpdated = riverStudy && renderer.shadowMap.enabled && frames % 4 === 1;
  if (shadowUpdated) renderer.shadowMap.needsUpdate = true;
  else if (riverStudy) world.carryShadow();
  const renderFrom = performance.now();
  // The card is timed only while that may change the picture, as the timing costs a little itself.
  const timer = gpuTimer ?? (!preview && autoSharp?.deciding ? cardTimer : null);
  if (timer) timer.measure(drawScene);
  else drawScene();
  if (shadowUpdated) world.keepShadow();
  drawnAt.x = shown.boat.x;
  drawnAt.z = shown.boat.z;
  glide.restore();
  studio?.sample(now);
  const renderDur = performance.now() - renderFrom;
  renderMs += (renderDur - renderMs) * 0.05;
  frames++;
  resized = false;

  const hudFrom = telemetry ? performance.now() : 0;
  hudClock += dt;
  if (!preview) spinHud(shown);
  document.body.classList.toggle("underway", !ladder.run && !review.state && shown.boat.time > 12 && shown.countdown === 0);
  let hudSynced = false;
  if (!preview && hudClock > 0.075) {
    hudSynced = true;
    syncHud(shown, best, {
      coachLine: coach.active?.say,
      debrief: shown.mode === "finished" ? { stars: moments.stars(race), ...moments.report(), bestStars: courseStars } : undefined, savedRaces: clubSeries.results.length, challenge: ladder.run, practice,
    });
    hudClock = 0;
    // The finish card's map starts sailing the race again the first time the card is up for this race.
    if (!resultCard.hidden && shown === race) routeCard.show(race, routeLog);
    else if (resultCard.hidden) routeCard.hide();
  }
  const hudMs = telemetry ? performance.now() - hudFrom : 0;
  if (telemetry) {
    const mode = preview
      ? "dock"
      : review.state
        ? "review"
        : ladder.run
          ? "lesson"
          : shown.mode === "finished"
            ? "finished"
            : replaying
              ? "replay"
              : shown.freeSail
                ? "free"
                : "race";
    telemetry.recordFrame({
      frameIndex: frames,
      now,
      rawDtMs,
      cpuMs: performance.now() - frameStart,
      simMs,
      simTicks,
      camMs,
      waterMs,
      boatsMs: boatsDur,
      envMs,
      renderMs: renderDur,
      hudMs,
      gpuMs: gpuTimer?.takeLast() ?? null,
      shadowUpdated,
      hudSynced,
      dpr: drawnRatio(),
      dprStepped,
      calls: renderer.info.render.calls,
      tris: renderer.info.render.triangles,
      tick: shown.tick,
      mode,
      boatsN: boats.length,
      pass: waterFrame.pass?.kind ?? null,
      wreck: Boolean(shown.boat.wreck),
      x: shown.boat.x,
      z: shown.boat.z,
    });
  }
  if (review.state) reviewMap.draw(review.state.tick);
  else reviewMap.close();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

document.querySelector("#practise")!.addEventListener("click", () => {
  if (!review.state) return;
  // Rebuild up to five seconds before the selected instant. Past inputs belong to
  // the new replay, but no held key or future input should steer for the sailor.
  const tick = Math.max(0, Math.min(finishTick, review.state.tick) - 5 * 60);
  const playback = new Playback(recorded, raceOptions);
  moments = new MomentLog(playback.state);
  routeLog = new RouteLog();
  while (playback.state.tick < tick && playback.state.mode === "sailing") {
    playback.step();
    moments.observe(playback.state);
    routeLog.observe(playback.state);
  }
  race = playback.state;
  recorded = recorded.filter(event => event.tick < race.tick);
  pending = releaseHelm(race.held, [], race.tick);
  practice = true;
  replaying = false;
  review.close();
  coach = new CoachMemory();
  courseStars = undefined;
  voice.clear();
  sound.reset();
  chase.reset(race.boat);
  jump = true;
  accumulator = 0;
  hudClock = Infinity;
});

function raceAgain() {
  if (race.mode === "finished" && race.startMode === "club") launchRace(true);
  else restart();
}
document.getElementById("again")!.addEventListener("click", raceAgain);
// The club's time sheet for the race just finished, and the season's pointscore beside it.
let season = loadSeason();
document.getElementById("sheet-open")!.addEventListener("click", () => showTimeSheet(race, season));
document.getElementById("watch")!.addEventListener("click", () => {
  // The replay opens back at the start line: the finish's paper should not fall over it.
  confetti.clear();
  jump = true;
  review.open(recorded, race.tick, moments.list(), moments.goTick, raceOptions);
  reviewMap.open(race, routeLog);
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
// The credit links open in a new tab. Give the keyboard back to the helm afterwards: a link left
// focused would be followed again by the next Enter.
for (const link of document.querySelectorAll<HTMLAnchorElement>("#credit a")) {
  link.addEventListener("click", () => link.blur());
}
adaptForNativeApp();

// Test and replay hook for Playwright. Not part of gameplay.
declare global {
  interface Window {
    __tomtom: {
      quality: Quality;
      /** Current active renderer pixel ratio (may step down dynamically on GPU-bound devices). */
      pixelRatio: () => number;
      state: () => RaceState;
      /** Where the player's boat was last drawn, between two sim ticks (sim metres). */
      drawn: () => { x: number; z: number };
      cameraHeading: () => number;
      replay: (events: InputEvent[], options?: RaceOptions) => void;
      replayRig: (events: InputEvent[], assistance?: RaceOptions["assistance"]) => void;
      replayChallenge: (events: InputEvent[]) => void;
      ghost: typeof ghost.status;
      /** The skill stars for the race being sailed, as the finish card shows them. */
      stars: () => ReturnType<MomentLog["stars"]>;
      /** Finish-line confetti: pieces in the air now and bursts fired since the page loaded. */
      confetti: typeof confetti.status;
      recorded: () => InputEvent[];
      frames: () => number;
      audio: () => { state: AudioContextState; levels: Record<string, number>; cues: { tick: number; name: string }[] };
      audioMs: () => number;
      captureAudio: typeof sound.capture;
      /** Where the rowing quads are now (sim metres, compass heading); empty while they are off the water. */
      rowers: () => { x: number; z: number; heading: number }[];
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
      /** The leaping fish: how many leaps so far and whether one is in the air; `soon` brings the next one now. */
      fish: { status: () => { jumps: number; leaping: boolean }; soon: () => void };
      /** The arrow over what the sailor is sailing for: whether shown, and over where (sim metres). */
      arrow: () => { visible: boolean; x: number; z: number };
      /** Where the player's sailors are in the scene (sim x, z; height y), and the tops of their caps: for the wreck. */
      thrown: () => { x: number; y: number; z: number; thrownOut: boolean; headY: number | null; visible: boolean }[];
      /** Whether each boat's helm and crew wear a ponytail, as last dressed (0 = the player's boat). */
      ponytails: () => { helm: boolean; crew: boolean | null }[];
      /** River scenery: whether it has loaded, and how much of it there is. */
      environment: () => { ready: boolean; time: string; sunAzimuth: number; sunElevation: number } & Record<string, number | string | boolean>;
      /** Draw calls and triangles in the last rendered frame (shadow pass included). */
      renderInfo: () => { calls: number; triangles: number };
      /**
       * The wind arrows over the water as last drawn: whether shown, how many, the first arrow's direction
       * (compass degrees it points toward), the longest arrow in metres, and how far the steady breeze has carried them.
       */
      windArrows: () => { visible: boolean; count: number; toward: number | null; length: number | null; travelled: number };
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
       * say). When absent, use the boat chosen on the start screen.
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
  pixelRatio: drawnRatio,
  state: displayedRace,
  drawn: () => ({ ...drawnAt }),
  cameraHeading: () => chase.heading,
  replay: (events, options) => restart(events, options),
  // The recorded rig manoeuvres use the prototype start pose and tick 163.
  replayRig: (events, assistance) => restart(events, { assistance, course: PROTOTYPE_COURSE, startMode: "learn" }),
  replayChallenge: events => ladder.retry(events),
  ghost: ghost.status,
  stars: () => moments.stars(race),
  confetti: confetti.status,
  recorded: () => [...recorded],
  frames: () => frames,
  audio: sound.status,
  audioMs: sound.cpuMs,
  captureAudio: sound.capture,
  rowers: () => rowingTime === null ? [] : ROWING_LANES.map((lane) => rowingPose(rowingTime!, lane)),
  boatMs: () => boatMs,
  renderMs: () => renderMs,
  fish: { status: fish.status, soon: () => fish.soon(elapsed) },
  arrow: () => ({ visible: targetArrow.group.visible, x: targetArrow.group.position.x, z: -targetArrow.group.position.z }),
  thrown: () => [views[0].sailor, views[0].crew].filter(s => s !== null).map(s => {
    const at = s.group.getWorldPosition(new Vector3());
    const head = s.state?.headTop ? s.group.localToWorld(s.state.headTop.clone()) : null;
    return { x: at.x, y: at.y, z: -at.z, thrownOut: s.group.parent !== views[0].rig, headY: head?.y ?? null, visible: s.group.visible };
  }),
  ponytails: () => views.map(view => ({ helm: view.sailor.hasPonytail, crew: view.crew ? view.crew.hasPonytail : null })),
  environment: () => ({
    ready: environmentReady, time: world.lighting.time, sunAzimuth: world.lighting.azimuth, sunElevation: world.lighting.elevation,
    ...world.environment.stats,
  }),
  renderInfo: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }),
  windArrows: () => {
    const { mesh, travelled } = windArrows;
    if (!mesh.visible || mesh.count === 0) return { visible: mesh.visible, count: mesh.count, toward: null, length: null, travelled };
    const matrix = new Matrix4();
    mesh.getMatrixAt(0, matrix);
    const axis = new Vector3().setFromMatrixColumn(matrix, 0);
    // Sim north is Three −Z.
    const toward = (Math.atan2(axis.x, -axis.z) * 180 / Math.PI + 360) % 360;
    // The strongest gust produces the longest trail.
    let length = 0;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      length = Math.max(length, axis.setFromMatrixColumn(matrix, 0).length());
    }
    return { visible: true, count: mesh.count, toward, length, travelled };
  },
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
      drawScene();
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
    artBoat = FLEET.find(entry => entry.name === own);
    showBoat(artBoat ?? fleetBoat(raceOptions.player));
  },
  look: (view, boat) => {
    if (view === "regatta" || debugCam === "regatta") {
      chase.camera.zoom = view === "regatta" ? 3.1 : 1;
      chase.camera.updateProjectionMatrix();
    }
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

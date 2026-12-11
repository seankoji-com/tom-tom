// Entry point: fixed 60 Hz sim, variable-rate rendering, keyboard input, replay hook.
import { Quaternion, Vector3, WebGLRenderer } from "three";
import { bindAudio } from "./audio/control";
import { bindKeyboard } from "./input";
import { syncHud } from "./hud";
import { createBoatModel, type BoatView } from "./render/boat";
import { ChaseCamera, debugView } from "./render/camera";
import type { Quality } from "./render/frame";
import { createSpray } from "./render/spray";
import { createWater, type WaterFrame } from "./render/water";
import { configureRenderer, createWorld } from "./render/world";
import { rivalEntries } from "./sim/boat";
import { applyEvent, createRace, stepRace, TICK, type InputEvent, type RaceOptions, type RaceState } from "./sim/race";
import { createSeries, restoreSeries } from "./sim/series";

const params = new URLSearchParams(location.search);
const quality: Quality = params.get("quality") === "low" ? "low" : "high";
/** Art-check views such as `?debugCam=abeam`; changes the camera only. */
const debugCam = params.get("debugCam");

const canvas = document.getElementById("scene") as HTMLCanvasElement;
// Stencil is needed for the cockpit mask that keeps the water out of the hulls (COCKPIT_STENCIL).
const renderer = new WebGLRenderer({
  canvas, antialias: quality === "high", powerPreference: "high-performance", stencil: true,
});
configureRenderer(renderer, quality);
const world = createWorld(renderer, quality);
const chase = new ChaseCamera(1);
const water = createWater(world.scene, quality);
const spray = createSpray(world.scene, quality, water.heightAt);

let race: RaceState = createRace();
const sound = bindAudio(quality, () => race);
const views: BoatView[] = [
  createBoatModel({ kind: "tomtom" }, quality),
  ...rivalEntries.map((entry) => createBoatModel({ kind: "rival", number: entry.number, colour: entry.colour }, quality)),
];
for (const view of views) world.scene.add(view.group);

// Pending events are applied when the sim reaches their tick (input for a tick applies before its step).
let pending: InputEvent[] = [];
let replaying = false;

const bestKey = "tom-tom-3d-best";
const seriesKey = "tom-tom-club-series-v1";
let best: number | null = null;
let clubSeries = createSeries();
try {
  const saved = Number(localStorage.getItem(bestKey));
  if (Number.isFinite(saved) && saved > 0) best = saved;
  clubSeries = restoreSeries(JSON.parse(localStorage.getItem(seriesKey) ?? "null"), rivalEntries.length + 1);
} catch {
  /* storage unavailable */
}

function restart(script?: InputEvent[], options?: RaceOptions) {
  const startMode = options?.startMode ?? race.startMode;
  const series = script ? { results: race.series?.results.slice(0, race.raceNumber - 1) ?? [] } : clubSeries;
  race = createRace({ startMode, series: options?.series ?? series });
  sound.reset();
  pending = [...(script ?? [])].sort((a, b) => a.tick - b.tick);
  replaying = script !== undefined;
  chase.reset(race.boat);
  recorded = [];
}

let recorded: InputEvent[] = [];
bindKeyboard({
  tick: () => race.tick,
  push(event) {
    if (replaying) return;
    pending.push(event);
    recorded.push(event);
  },
  restart: () => restart(),
});

function step() {
  while (pending.length && pending[0].tick <= race.tick) applyEvent(race, pending.shift()!);
  const wasSailing = race.mode === "sailing";
  stepRace(race, TICK);
  if (!wasSailing || race.mode !== "finished" || replaying) return;
  if (race.series) {
    clubSeries = race.series;
    try {
      localStorage.setItem(seriesKey, JSON.stringify(clubSeries));
    } catch {
      /* Series still works for this session. */
    }
  } else if (race.boat.finishTime !== null) {
    if (best === null || race.boat.finishTime < best) {
      best = race.boat.finishTime;
      try {
        localStorage.setItem(bestKey, String(best));
      } catch {
        /* storage unavailable */
      }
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
function frame(now: number) {
  const dt = Math.min((now - previous) / 1000, 0.25);
  previous = now;
  elapsed += dt;
  accumulator += dt;
  let steps = 0;
  while (accumulator >= TICK && steps < 8) {
    step();
    accumulator -= TICK;
    steps++;
  }
  if (steps === 8) accumulator = 0; // drop time rather than spiral after a long stall

  // Camera first: the water grid and wake mask are positioned around it.
  chase.update(race.boat, dt, race.rivals);
  debugView(debugCam, chase.camera, race.boat);
  sound.update(chase.camera);
  world.follow(race.boat.x, race.boat.z);
  const boats = [race.boat, ...race.rivals];
  const waterFrame: WaterFrame = {
    time: elapsed, dt, wind: { speed: race.boat.wind, from: race.boat.from }, boats, camera: chase.camera,
  };
  water.update(waterFrame);
  spray.update(waterFrame);
  const boatsFrom = performance.now();
  boats.forEach((boat, i) => {
    views[i].update(boat, { time: elapsed, dt, waterHeight: water.heightAt(boat.x, boat.z, elapsed) });
  });
  boatMs += (performance.now() - boatsFrom - boatMs) * 0.05;
  for (const bob of world.markBobs) {
    bob.mesh.position.y = Math.sin(elapsed * 1.6 + bob.phase) * 0.06;
    bob.mesh.rotation.z = Math.sin(elapsed * 1.3 + bob.phase) * 0.05;
  }
  renderer.render(world.scene, chase.camera);
  frames++;

  hudClock += dt;
  if (hudClock > 0.075) {
    syncHud(race, chase.heading, best, clubSeries.results.length);
    hudClock = 0;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

document.getElementById("again")!.addEventListener("click", () => restart());
document.getElementById("race-mode")!.addEventListener("click", (event) => {
  (event.currentTarget as HTMLButtonElement).blur();
  restart(undefined, { startMode: race.startMode === "learn" ? "club" : "learn" });
});

// Test and replay hook for Playwright. Not part of gameplay.
declare global {
  interface Window {
    __tomtom: {
      quality: Quality;
      state: () => RaceState;
      replay: (events: InputEvent[], options?: RaceOptions) => void;
      recorded: () => InputEvent[];
      frames: () => number;
      audio: () => { state: AudioContextState; levels: Record<string, number>; cues: { tick: number; name: string }[] };
      audioMs: () => number;
      captureAudio: typeof sound.capture;
      /** Rolling average CPU milliseconds per frame spent in BoatView.update for all boats. */
      boatMs: () => number;
      /** Rendered tilt of Tom Tom's mast from vertical, in degrees, as last drawn. */
      playerTiltDeg: () => number;
    };
  }
}
const mastUp = new Vector3();
window.__tomtom = {
  quality,
  state: () => race,
  replay: (events, options) => restart(events, options),
  recorded: () => [...recorded],
  frames: () => frames,
  audio: sound.status,
  audioMs: sound.cpuMs,
  captureAudio: sound.capture,
  boatMs: () => boatMs,
  playerTiltDeg: () => {
    // The innermost child group carries the visual roll on top of the sim heel.
    const rig = views[0].group.children[0] ?? views[0].group;
    mastUp.set(0, 1, 0).applyQuaternion(rig.getWorldQuaternion(new Quaternion()));
    return (Math.acos(Math.min(1, Math.max(-1, mastUp.y))) * 180) / Math.PI;
  },
};

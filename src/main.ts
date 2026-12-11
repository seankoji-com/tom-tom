// Entry point: fixed 60 Hz sim, variable-rate rendering, keyboard input, replay hook.
import { Quaternion, Vector3, WebGLRenderer } from "three";
import { bindAudio } from "./audio/control";
import { bindKeyboard } from "./input";
import { syncHud } from "./hud";
import { createBoatModel, type BoatView } from "./render/boat";
import { ChaseCamera, debugView } from "./render/camera";
import type { Quality } from "./render/frame";
import { cockpitAt, sailorModel } from "./render/sabot/sailor";
import { createSpray } from "./render/spray";
import { createWater, type WaterFrame } from "./render/water";
import { configureRenderer, createWorld } from "./render/world";
import { rivalEntries } from "./sim/boat";
import { applyEvent, createRace, stepRace, TICK, type InputEvent, type RaceState } from "./sim/race";

const params = new URLSearchParams(location.search);
const quality: Quality = params.get("quality") === "low" ? "low" : "high";
/** Art-check views such as `?debugCam=abeam`; changes the camera only. */
const debugCam = params.get("debugCam");

/** `?sailor=standin` keeps the procedural sailor, as when the rigged model fails to load. */
if (params.get("sailor") === "standin") sailorModel.url = null;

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
let best: number | null = null;
try {
  const saved = Number(localStorage.getItem(bestKey));
  if (Number.isFinite(saved) && saved > 0) best = saved;
} catch {
  /* storage unavailable */
}

function restart(script: InputEvent[] = []) {
  race = createRace();
  sound.reset();
  pending = [...script].sort((a, b) => a.tick - b.tick);
  replaying = script.length > 0;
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
  if (wasSailing && race.mode === "finished" && race.boat.finishTime !== null && !replaying) {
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
    syncHud(race, chase.heading, best);
    hudClock = 0;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

document.getElementById("again")!.addEventListener("click", () => restart());

// Test and replay hook for Playwright. Not part of gameplay.
declare global {
  interface Window {
    __tomtom: {
      quality: Quality;
      state: () => RaceState;
      replay: (events: InputEvent[]) => void;
      recorded: () => InputEvent[];
      frames: () => number;
      audio: () => { state: AudioContextState; levels: Record<string, number>; cues: { tick: number; name: string }[] };
      audioMs: () => number;
      captureAudio: typeof sound.capture;
      /** Rolling average CPU milliseconds per frame spent in BoatView.update for all boats. */
      boatMs: () => number;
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
      } | null;
    };
  }
}
const mastUp = new Vector3();
window.__tomtom = {
  quality,
  state: () => race,
  replay: (events) => restart(events),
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
  sailor: (index = 0) => {
    const sailor = views[index]?.sailor;
    const state = sailor?.state;
    const boat = [race.boat, ...race.rivals][index];
    if (!sailor || !boat) return null;
    if (!state) {
      return {
        rigged: false, seat: 0, hike: 0, duck: 0, swim: 0, rightSteers: 0, x: 0, headTop: [0, 0, 0],
        tillerHand: sailor.tillerHand.toArray(), sheetHand: sailor.sheetHand.toArray(), boomClear: null,
      };
    }
    // Is the boom over the head, seen from above? Then how far below its underside is the top of the cap?
    const cockpit = cockpitAt(boat.fore);
    const [x, y, z] = state.headTop.toArray();
    const sin = Math.sin(boat.boom);
    const cos = Math.cos(boat.boom);
    const along = x * sin + (z - cockpit.mastZ) * cos;
    const across = Math.abs(x * cos - (z - cockpit.mastZ) * sin);
    const under = along > 0 && along < cockpit.boomLen && across < 0.1;
    return {
      rigged: true, seat: state.seat, hike: state.hike, duck: state.duck, swim: state.swim,
      rightSteers: state.rightSteers, x: state.x, headTop: [x, y, z],
      tillerHand: sailor.tillerHand.toArray(), sheetHand: sailor.sheetHand.toArray(),
      boomClear: under ? cockpit.boomUnderY - y : null,
    };
  },
};

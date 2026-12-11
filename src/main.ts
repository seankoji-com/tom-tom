// Entry point: fixed 60 Hz sim, variable-rate rendering, keyboard input, replay hook.
import { Quaternion, Vector3, WebGLRenderer } from "three";
import { bindAudio } from "./audio/control";
import { CoachMemory, updateCoach } from "./coach/rules";
import { bindVoice } from "./coach/voice";
import { bindGhost } from "./ghost/ghost";
import { MomentLog } from "./replay/moments";
import { bindReview } from "./replay/review";
import { bindKeyboard, bindTouch, type InputSink } from "./input";
import { bindFeelMode, syncHud } from "./hud";
import { createBoatModel, type BoatView } from "./render/boat";
import { ChaseCamera, debugView } from "./render/camera";
import type { Quality } from "./render/frame";
import { liveryKey, liveryTextures } from "./render/sabot/livery";
import { cockpitAt, sailorModel } from "./render/sabot/sailor";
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
const world = createWorld(renderer, quality);
const chase = new ChaseCamera(1);
const water = createWater(world.scene, quality);
const spray = createSpray(world.scene, quality, water.heightAt);

let race: RaceState = createRace();
const review = bindReview(canvas, chase, () => restart(), () => {
  hudClock = Infinity;
  sound.reset();
});
const displayedRace = (): RaceState => review.state ?? race;
const sound = bindAudio(quality, displayedRace);
const voice = bindVoice(document.querySelector("#voice")!);
const ghost = bindGhost(world.scene, quality, document.querySelector("#ghost")!);
let coach = new CoachMemory();
let moments = new MomentLog(race);
const views: BoatView[] = [createBoatModel({ kind: "tomtom" }, quality)];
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
}
syncRivalViews(race);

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
  clubSeries = restoreSeries(JSON.parse(localStorage.getItem(seriesKey) ?? "null"), CLUB_RIVALS + 1);
} catch {
  /* storage unavailable */
}

/** Options the current race was created with, so replays and the ghost re-simulate the same race. */
let raceOptions: RaceOptions = {};

function restart(script?: InputEvent[], options?: RaceOptions) {
  hudClock = Infinity;
  review.close();
  const startMode = options?.startMode ?? race.startMode;
  const series = script ? { results: race.series?.results.slice(0, race.raceNumber - 1) ?? [] } : clubSeries;
  raceOptions = { startMode, series: options?.series ?? series };
  race = createRace(raceOptions);
  syncRivalViews(race);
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
  tick: () => race.tick,
  push(event) {
    if (replaying || review.state || race.mode !== "sailing") return;
    pending.push(event);
  },
  restart: () => restart(),
};
bindKeyboard(inputSink);
bindTouch(inputSink, params.get("touch") === "1");
bindFeelMode();

function step() {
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
let lastShownTick = 0;
function frame(now: number) {
  const dt = Math.min((now - previous) / 1000, 0.25);
  previous = now;
  elapsed += dt;
  if (review.state) review.advance(dt);
  else accumulator += dt;
  let steps = 0;
  while (accumulator >= TICK && steps < 8) {
    step();
    accumulator -= TICK;
    steps++;
  }
  if (steps === 8) accumulator = 0; // drop time rather than spiral after a long stall

  // Camera first: the water grid and wake mask are positioned around it.
  const shown = displayedRace();
  const sceneTime = review.state ? shown.tick * TICK : elapsed;
  const sceneDt = review.state ? Math.min(0.25, Math.abs(shown.tick - lastShownTick) * TICK) : dt;
  lastShownTick = shown.tick;
  const heading = review.orbitHeading();
  if (heading === undefined) {
    chase.update(shown.boat, dt, shown.rivals);
    const framed = debugBoat === "ghost" ? ghost.boat() : shown.rivals[Number(debugBoat) - 1];
    debugView(debugCam, chase.camera, framed ?? shown.boat);
  }
  sound.update(chase.camera);
  // The ghost is a learn-mode best race; it doesn't line up with a club start.
  const ghostVisible = !review.state && race.mode === "sailing" && race.startMode === "learn";
  ghost.update(race.tick, ghostVisible, elapsed, dt, water.heightAt);
  world.follow(shown.boat.x, shown.boat.z);
  const boats = [shown.boat, ...shown.rivals];
  const waterFrame: WaterFrame = {
    time: sceneTime, dt: sceneDt, wind: { speed: shown.boat.wind, from: shown.boat.from }, boats, camera: chase.camera,
  };
  water.update(waterFrame);
  spray.update(waterFrame);
  const boatsFrom = performance.now();
  boats.forEach((boat, i) => {
    views[i].update(boat, { time: sceneTime, dt: sceneDt, waterHeight: water.heightAt(boat.x, boat.z, sceneTime) });
  });
  boatMs += (performance.now() - boatsFrom - boatMs) * 0.05;
  for (const bob of world.markBobs) {
    bob.mesh.position.y = Math.sin(sceneTime * 1.6 + bob.phase) * 0.06;
    bob.mesh.rotation.z = Math.sin(sceneTime * 1.3 + bob.phase) * 0.05;
  }
  renderer.render(world.scene, chase.camera);
  frames++;

  hudClock += dt;
  if (hudClock > 0.075) {
    syncHud(shown, heading ?? chase.heading, best, {
      coachLine: coach.active?.say, savedRaces: clubSeries.results.length,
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
  restart(undefined, { startMode: race.startMode === "learn" ? "club" : "learn" });
});

// Test and replay hook for Playwright. Not part of gameplay.
declare global {
  interface Window {
    __tomtom: {
      quality: Quality;
      state: () => RaceState;
      replay: (events: InputEvent[], options?: RaceOptions) => void;
      ghost: typeof ghost.status;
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
  ghost: ghost.status,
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

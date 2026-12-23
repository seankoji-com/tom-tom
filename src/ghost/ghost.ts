import type { Material, Mesh, Scene, Texture } from "three";
import { storageKey } from "../clubhouse/profiles";
import { courseSave, type Boat, type Course } from "../sim/boat";
import { fleetBoat, type FleetBoat } from "../sim/fleet";
import { createBoatModel, fleetLivery, type BoatView } from "../render/boat";
import type { Quality } from "../render/frame";
import { Glide } from "../render/glide";
import type { Playback } from "../replay/playback";
import { ghostPlayback, loadBest, storeBest, type BestRace } from "./record";

/** How solid the ghost is drawn. */
export const GHOST_OPACITY = 0.35;

/** The ghost's look for one mesh: see-through, casting and taking no shadow, and leaving the depth and stencil buffers alone. */
function ghostly(mesh: Mesh) {
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
    if (!material.colorWrite) mesh.visible = false; // Omit the solid boat's cockpit stencil.
    material.transparent = true;
    material.opacity = GHOST_OPACITY;
    material.depthWrite = false;
    material.stencilWrite = false;
    material.needsUpdate = true;
  }
}

/** Lowest alpha in a texture's image, 0 … 255, for checks; null when it cannot be read. */
function lowestAlpha(texture: Texture | null) {
  const image = texture?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
  if (!image) return null;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0);
  const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let lowest = 255;
  for (let i = 3; i < data.length; i += 4) lowest = Math.min(lowest, data[i]);
  return lowest;
}

export function bindGhost(scene: Scene, quality: Quality, button: HTMLButtonElement) {
  let best: BestRace | null = null;
  let key: string | undefined;
  let run: Playback | undefined;
  let view: BoatView | undefined;
  let model: FleetBoat | undefined;
  let worker: Worker | undefined;
  // Keep the hull at 60 Hz. A translucent sailor can follow at a fixed 20 Hz
  // without solving every limb six times on a slow display frame.
  const stride = 3;
  let shown = 0, requested = 0, done = false;
  let pose: Boat | undefined;
  // The ghost, like the boats in the race, is drawn between its ticks.
  const glide = new Glide();
  let clock = { tick: 0 };
  function note(boat: Boat, tick: number) {
    clock.tick = tick;
    glide.note(clock, [boat]);
  }
  const ahead = new Map<number, Boat>();
  let enabled = true;
  let cpu = 0, samples = 0;

  function sync() {
    button.disabled = !run;
    button.textContent = !run ? "Ghost" : enabled ? "Ghost on" : "Ghost off";
    button.title = run ? "Race your best time (G)" : "Finish a race to unlock your ghost";
    button.setAttribute("aria-pressed", String(!!run && enabled));
  }
  function toggle() {
    if (!run) return;
    enabled = !enabled;
    sync();
  }
  button.addEventListener("click", toggle);
  window.addEventListener("keydown", e => {
    if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat && e.key.toLowerCase() === "g") toggle();
  });
  function reset(course?: Course) {
    const next = storageKey(course ? courseSave(course, "tom-tom-ghost-sprint-15-v10", "tom-tom-ghost-v9", "tom-tom-ghost-v1-") : "tom-tom-ghost-v9");
    if (!best || key !== next) best = loadBest(undefined, next);
    key = next;
    if (view) view.group.visible = false;
    const boat = fleetBoat(best?.player);
    const twoUp = best?.assistance === "fun";
    if (best && (model !== boat || !!view?.crew !== twoUp)) {
      if (view) {
        scene.remove(view.group);
        view.dispose();
      }
      model = boat;
      view = createBoatModel(fleetLivery(boat), quality, { seeThrough: true, player: true, twoUp });
      view.group.name = "Personal best ghost";
      // Through the boat's own hook, so the sailor model is styled too when it finishes loading.
      view.style(ghostly);
      scene.add(view.group);
    }
    view?.restart();
    // Continue at the same cadence even while hidden so toggling never jumps.
    clock = { tick: 0 };
    run = best ? ghostPlayback(best, course, {
      see: (state) => {
        if (state.tick % stride === 0) view?.step(state.boat, state.tick, stride);
        note(state.boat, state.tick);
      },
    }) : undefined;
    worker?.terminate();
    worker = undefined;
    ahead.clear();
    shown = requested = 0;
    pose = run?.state.boat;
    done = false;
    if (run && best && typeof Worker !== "undefined") {
      try {
        const active = worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
        active.onmessage = ({ data }: MessageEvent<{ start: number; frames: Boat[]; done: boolean }>) => {
          if (worker !== active) return;
          data.frames.forEach((boat, i) => ahead.set(data.start + i + 1, boat));
          done = data.done;
        };
        active.onerror = () => {
          if (worker !== active) return;
          active.terminate();
          worker = undefined;
          ahead.clear();
          view?.restart();
          view?.step(run!.state.boat, 0);
        };
        active.postMessage({ best, course, until: requested = 180 });
      } catch { worker?.terminate(); worker = undefined; }
    }
    cpu = samples = 0;
    sync();
  }
  reset();
  return {
    reset,
    save(race: BestRace) { best = storeBest(best, { ...race, buoyContacts: true }, undefined, key); },
    update(tick: number, visible: boolean, time: number, dt: number, heightAt: (x: number, z: number, time: number) => number, fraction = 1) {
      if (!run || !view) return;
      view.group.visible = visible && enabled;
      if (!visible) return;
      const start = performance.now();
      if (worker && tick < shown) reset(run.state.boat.course);
      if (worker) {
        if (!done && tick + 90 > requested) worker.postMessage({ until: requested = tick + 180 });
        while (shown < tick && ahead.has(shown + 1)) {
          pose = ahead.get(++shown)!;
          ahead.delete(shown);
          note(pose, shown);
          if (shown % stride === 0) view.step(pose, shown, stride);
        }
      } else {
        run.seek(tick);
        shown = run.state.tick;
        pose = run.state.boat;
      }
      cpu += performance.now() - start;
      samples++;
      if (!enabled) return;
      const boat = pose!;
      glide.place(clock, [boat], fraction);
      view.update(boat, { dt, time, waterHeight: heightAt(boat.x, boat.z, time) });
      glide.restore();
    },
    status: () => ({ visible: view?.group.visible ?? false, tick: shown, ms: samples ? cpu / samples : 0 }),
    /** The ghost's boat as it is drawn, while it is shown. */
    boat: () => (view?.group.visible ? pose : undefined),
    /** How the ghost's rigged sailor is drawn, for checks; null until the model has loaded. Reads the texture back, so not for every frame. */
    sailorLook() {
      const mesh = view?.sailor.mesh;
      if (!mesh) return null;
      const material = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as Material & { map?: Texture | null };
      return {
        transparent: material.transparent, opacity: material.opacity, depthWrite: material.depthWrite,
        castShadow: mesh.castShadow, lowestAlpha: lowestAlpha(material.map ?? null),
      };
    },
  };
}

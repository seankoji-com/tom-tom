import { Mesh, type Scene } from "three";
import { createBoatModel, type BoatView } from "../render/boat";
import type { Quality } from "../render/frame";
import { Playback } from "../replay/playback";
import { loadBest, storeBest, type BestRace } from "./record";

export function bindGhost(scene: Scene, quality: Quality, button: HTMLButtonElement) {
  let best = loadBest();
  let run: Playback | undefined;
  let view: BoatView | undefined;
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
  function reset() {
    run = best ? new Playback(best.events) : undefined;
    if (run && !view) {
      view = createBoatModel({ kind: "tomtom" }, quality);
      view.group.name = "Personal best ghost";
      view.group.traverse(child => {
        if (!(child instanceof Mesh)) return;
        child.castShadow = false;
        child.receiveShadow = false;
        for (const material of Array.isArray(child.material) ? child.material : [child.material]) {
          if (!material.colorWrite) child.visible = false; // Omit the solid boat's cockpit stencil.
          material.transparent = true;
          material.opacity = 0.35;
          material.depthWrite = false;
          material.stencilWrite = false;
        }
      });
      scene.add(view.group);
    }
    cpu = samples = 0;
    sync();
  }
  reset();
  return {
    reset,
    save(race: BestRace) { best = storeBest(best, race); },
    update(tick: number, visible: boolean, time: number, dt: number, heightAt: (x: number, z: number, time: number) => number) {
      if (!run || !view) return;
      view.group.visible = visible && enabled;
      if (!visible) return;
      const start = performance.now();
      run.seek(tick);
      cpu += performance.now() - start;
      samples++;
      if (!enabled) return;
      const boat = run.state.boat;
      view.update(boat, { dt, time, waterHeight: heightAt(boat.x, boat.z, time) });
    },
    status: () => ({ visible: view?.group.visible ?? false, tick: run?.state.tick ?? 0, ms: samples ? cpu / samples : 0 }),
  };
}

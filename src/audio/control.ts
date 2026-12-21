import { Vector3, type Camera } from "three";
import { toWorld, windToward, type Quality } from "../render/frame";
import { radians } from "../sim/math";
import type { RaceState } from "../sim/race";
import { AudioEngine } from "./engine";
import { ROWING_LANES, rowingPose } from "../render/traffic";
import { mixRace, snapshot, type Mix, type Rowers } from "./mix";

const volumeKey = "tom-tom-audio-volume";
const muteKey = "tom-tom-audio-muted";

export function bindAudio(quality: Quality, race: () => RaceState) {
  const button = document.querySelector<HTMLButtonElement>("#speaker")!;
  const slider = document.querySelector<HTMLInputElement>("#volume")!;
  let volume = 0.75, muted = false, soft = false;
  try {
    const saved = localStorage.getItem(volumeKey);
    if (saved?.trim() && Number.isFinite(Number(saved))) {
      volume = Math.max(0, Math.min(1, Number(saved)));
    }
    muted = localStorage.getItem(muteKey) === "true";
  } catch { /* Private browsing can disable storage. */ }
  let engine: AudioEngine | undefined;
  let prev = snapshot(race());
  let levels: Partial<Mix["levels"] & { windPan: number }> = {};
  const cues: { tick: number; name: string }[] = [];
  const point = new Vector3();
  const right = new Vector3();
  // One slot per rival; the fleet size changes between learn and club races.
  const positions: { distance: number; pan: number }[] = [];
  const passing = { distance: 0, pan: 0 };
  const crews: Rowers[] = [];
  let cpuMs = 0, frames = 0;

  function syncVolume() {
    button.classList.toggle("silent", muted || volume === 0);
    button.setAttribute("aria-pressed", String(muted));
    const action = muted ? "Unmute sound" : "Mute sound";
    button.setAttribute("aria-label", action);
    button.title = action + " (M)";
    slider.value = String(volume);
    engine?.setVolume(muted ? 0 : soft ? volume * 0.12 : volume);
  }
  syncVolume();
  function persist() {
    syncVolume();
    try {
      localStorage.setItem(volumeKey, String(volume));
      localStorage.setItem(muteKey, String(muted));
    } catch { /* Session controls still work. */ }
  }
  function toggle() {
    muted = !muted;
    persist();
  }
  button.addEventListener("click", toggle);
  button.addEventListener("keydown", e => { if (e.key === " ") e.stopPropagation(); });
  slider.addEventListener("keydown", e => {
    if (e.key.startsWith("Arrow")) e.stopPropagation(); // native volume keys while the slider has focus
  });
  slider.addEventListener("pointerup", () => slider.blur());
  slider.addEventListener("input", () => {
    volume = slider.valueAsNumber;
    muted = false;
    persist();
  });

  function activate() {
    if (document.hidden) return;
    if (!engine) {
      engine = new AudioEngine(quality === "low");
      prev = snapshot(race()); // joining mid-race must not play earlier announcements
      syncVolume();
    }
    if (engine.context.state !== "running") void engine.context.resume().catch(() => {});
  }
  window.addEventListener("pointerdown", activate, { passive: true });
  window.addEventListener("keydown", e => {
    if (e.metaKey || e.altKey || e.ctrlKey) return;
    activate();
    if (e.key.toLowerCase() === "m" && !e.repeat) toggle();
  });
  document.addEventListener("visibilitychange", () => {
    if (!engine) return;
    // Skip what happened while hidden, but keep the warnings' pauses: a horn cut off by hiding the tab resumes
    // with it, and must not be joined by a second one.
    const { hornFor, hornTick, shoutTicks } = prev;
    prev = { ...snapshot(race()), hornFor, hornTick, shoutTicks };
    const change = document.hidden ? engine.context.suspend() : engine.context.resume();
    void change.catch(() => {});
  });
  return {
    soften(paused: boolean) {
      if (paused === soft) return;
      soft = paused;
      syncVolume();
    },
    reset() {
      prev = snapshot(race());
      levels = {};
      cues.length = 0;
      frames = cpuMs = 0;
      engine?.stopShots();
    },
    /** `rowing` is the scene time the rowing quads are drawn at, or null while they are not on the water. */
    update(camera: Camera, rowing: number | null = null) {
      if (!engine || document.hidden || engine.context.state !== "running") return;
      const start = performance.now();
      const state = race();
      right.set(1, 0, 0).applyQuaternion(camera.quaternion);
      const heading = radians(state.boat.heading);
      toWorld(state.boat.x - 1.2 * Math.sin(heading), state.boat.z - 1.2 * Math.cos(heading), 0, point);
      const sternPan = point.sub(camera.position).normalize().dot(right);
      positions.length = state.rivals.length;
      for (const [i, boat] of state.rivals.entries()) {
        positions[i] ??= { distance: 0, pan: 0 };
        toWorld(boat.x, boat.z, 0, point).sub(camera.position);
        positions[i].distance = point.length();
        positions[i].pan = positions[i].distance ? point.dot(right) / positions[i].distance : 0;
      }
      // The passing powerboat, so its engine is heard on the side it comes from and louder as it nears.
      let traffic: typeof passing | null = null;
      if (state.pass) {
        toWorld(state.pass.x, state.pass.z, 0, point).sub(camera.position);
        passing.distance = point.length();
        passing.pan = passing.distance ? point.dot(right) / passing.distance : 0;
        traffic = passing;
      }
      // The two rowing quads, where ./render/traffic.ts draws them, so a crew is heard shouting from its own side.
      crews.length = 0;
      if (rowing !== null) {
        for (const lane of ROWING_LANES) {
          const pose = rowingPose(rowing, lane);
          toWorld(pose.x, pose.z, 0, point).sub(camera.position);
          const distance = point.length();
          crews.push({ ...pose, distance, pan: distance ? point.dot(right) / distance : 0 });
        }
      }
      // Direction the wind comes FROM, in Three space, against the listener's right ear.
      windToward(state.boat.from, point).negate();
      const windPan = point.dot(right);
      const mix = mixRace(state, prev, positions, sternPan, windPan, traffic, crews);
      prev = mix.next;
      levels = { ...mix.levels, windPan: mix.windPan };
      engine.update(mix);
      for (const { tick, name } of mix.cues) cues.push({ tick, name });
      // Enough for a whole race round the river course, start horn included.
      if (cues.length > 2048) cues.splice(0, cues.length - 2048);
      cpuMs += performance.now() - start;
      frames++;
    },
    status: () => ({
      state: engine?.context.state ?? ("suspended" as const),
      levels: { ...levels }, cues: [...cues],
    }),
    cpuMs: () => frames ? cpuMs / frames : 0,
    capture: () => {
      if (!engine) throw new Error("Interact with the race before recording.");
      return engine.capture();
    },
  };
}

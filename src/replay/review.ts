import { Vector3 } from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { ChaseCamera } from "../render/camera";
import { toWorld } from "../render/frame";
import { TICK_RATE, type InputEvent, type RaceOptions } from "../sim/race";
import type { Moment } from "./moments";
import { Playback, type Follower } from "./playback";
import "./review.css";

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
/** Race-clock time for a tick, counted from the start gun like the HUD clock; pre-start shows as "−0:12". */
let goTick = 0;
const clock = (tick: number) => {
  const raw = (tick - goTick) / TICK_RATE;
  const seconds = Math.floor(Math.abs(raw));
  return (raw < 0 ? "−" : "") + Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
};

/**
 * @param follower shown the replay tick by tick (see Playback), for what is drawn to carry on from one tick to the next
 */
export function bindReview(
  canvas: HTMLCanvasElement, chase: ChaseCamera, restart: () => void, onSeek: () => void, follower?: Follower,
) {
  const panel = el("review");
  const scrub = el<HTMLInputElement>("scrub");
  const speed = el<HTMLSelectElement>("review-speed");
  const camera = el<HTMLSelectElement>("review-camera");
  const play = el<HTMLButtonElement>("play");
  const list = el("moments"), markers = el("markers"), time = el("review-time");
  let run: Playback | null = null;
  let end = 0, carry = 0;
  let playing = false;
  let orbit: OrbitControls | null = null;
  const target = new Vector3();
  const direction = new Vector3();

  function sync() {
    if (!run) return;
    const tick = run.state.tick;
    play.textContent = playing ? "Pause" : tick === end ? "Play again" : "Play";
    scrub.value = String(tick);
    const stamp = clock(tick) + " / " + clock(end);
    time.textContent = stamp;
    scrub.setAttribute("aria-valuetext", stamp);
    for (const button of list.querySelectorAll("button"))
      button.setAttribute("aria-current", String(Number(button.dataset.tick) === tick));
  }
  function seek(tick: number) {
    if (!run) return;
    playing = false;
    carry = 0;
    run.seek(tick);
    onSeek();
    if (!orbit) chase.reset(run.state.boat);
    sync();
  }
  scrub.addEventListener("input", () => seek(scrub.valueAsNumber));
  play.addEventListener("click", () => {
    if (run?.state.tick === end) seek(0);
    playing = !playing;
    sync();
  });
  camera.addEventListener("change", () => {
    orbit?.dispose();
    orbit = null;
    if (!run) return;
    if (camera.value === "orbit") {
      const boat = run.state.boat;
      orbit = new OrbitControls(chase.camera, canvas);
      toWorld(boat.x, boat.z, 0.9, orbit.target);
      orbit.enablePan = false;
      orbit.minDistance = 3;
      orbit.maxDistance = 22;
      orbit.maxPolarAngle = Math.PI * 0.48;
      orbit.update();
    } else chase.reset(run.state.boat);
  });
  el("review-again").addEventListener("click", restart);
  return {
    get state() { return run?.state; },
    /** How far the replay has run from the tick before the one it is at toward that one, 0 to 1. */
    get fraction() { return playing || carry > 0 ? carry : 1; },
    open(events: InputEvent[], finishTick: number, moments: Moment[], startGunTick = 0, options: RaceOptions = {}) {
      goTick = startGunTick;
      run = new Playback(events, options, follower);
      end = finishTick;
      carry = 0;
      playing = true;
      panel.hidden = false;
      document.body.classList.add("reviewing");
      scrub.max = String(end);
      speed.value = "1";
      camera.value = "chase";
      list.replaceChildren();
      markers.replaceChildren();
      for (const moment of moments) {
        const li = document.createElement("li"), button = document.createElement("button");
        const label = document.createElement("strong"), note = document.createElement("span");
        label.textContent = moment.label + " · " + clock(moment.tick);
        note.textContent = moment.note;
        button.append(label, note);
        button.dataset.tick = String(moment.tick);
        button.addEventListener("click", () => seek(moment.tick));
        li.append(button);
        list.append(li);
        const marker = document.createElement("i");
        marker.style.left = (moment.tick / end * 100) + "%";
        markers.append(marker);
      }
      chase.reset(run.state.boat);
      sync();
      play.focus();
    },
    close() {
      orbit?.dispose();
      orbit = null;
      run = null;
      panel.hidden = true;
      document.body.classList.remove("reviewing");
    },
    advance(dt: number) {
      if (!run || !playing) return;
      carry += dt * TICK_RATE * Number(speed.value);
      const ticks = Math.floor(carry);
      carry -= ticks;
      if (!ticks) return;
      run.seek(Math.min(end, run.state.tick + ticks));
      if (run.state.tick >= end || run.state.mode === "finished") {
        playing = false;
        carry = 0;
      }
      sync();
    },
    orbitHeading(): number | undefined {
      if (!orbit || !run) return;
      const boat = run.state.boat;
      toWorld(boat.x, boat.z, 0.9, target);
      chase.camera.position.sub(orbit.target).add(target);
      orbit.target.copy(target);
      orbit.update();
      chase.camera.getWorldDirection(direction);
      return Math.atan2(direction.x, -direction.z) * 180 / Math.PI;
    },
  };
}

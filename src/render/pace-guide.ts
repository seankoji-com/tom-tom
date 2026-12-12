import { Vector3, type Group, type PerspectiveCamera } from "three";
import type { Boat } from "../sim/boat";
import { chevrons } from "./chevrons";
import { clamp } from "../sim/math";

/** Wait for sustained speed, then keep the star through small dips. Use race
 * time so pausing and different render rates don't change the reward. */
export function createFastPace() {
  let current: Boat | undefined, since: number | undefined, fast = false;
  return (boat: Boat, enabled: boolean) => {
    const knots = boat.speed * 1.944;
    if (current !== boat || (since !== undefined && boat.time < since)) {
      current = boat;
      since = undefined;
      fast = false;
    }
    if (!enabled || boat.trimState !== "drawing" || knots < (fast ? 3.9 : 4.3)) {
      since = undefined;
      fast = false;
    } else {
      since ??= boat.time;
      fast = boat.time - since >= 0.7;
    }
    return fast;
  };
}

export function createPaceGuide(svg: SVGSVGElement) {
  const drive = svg.querySelector("#boat-drive")!, arrow = drive.querySelector("#drive-arrow")!;
  const trail = chevrons(22);
  const pace = drive.querySelector("#boat-pace")!;
  const label = pace.querySelector("text")!, card = document.querySelector("#speed-card")!;
  const fastPace = createFastPace();
  const bow = new Vector3(), stern = new Vector3();
  // Warnings can wrap to several lines. Measure on layout changes, never in
  // the frame loop. On very short phones the coach speaks above the boat.
  const message = document.querySelector<HTMLElement>("#message")!;
  let messageTop = Infinity;
  function measureMessage() {
    const top = message.getBoundingClientRect().top;
    messageTop = top > innerHeight / 2 ? top : Infinity;
  }
  new ResizeObserver(measureMessage).observe(message);
  window.addEventListener("resize", measureMessage);

  return (boat: Boat, hull: Group, camera: PerspectiveCamera, scale: number, enabled: boolean, phase: number) => {
    const fast = fastPace(boat, enabled);
    card.classList.toggle("fast", fast);
    drive.classList.toggle("fast", fast);
    drive.setAttribute("display", enabled ? "inline" : "none");
    if (!enabled) return -Math.PI / 2;

    // Display drive parallel to the keel, on the water opposite the sail.
    // The arrow responds to power immediately. Speed takes time to catch up.
    const offset = boat.tack === "port" ? -1.36 : 1.36;
    bow.set(offset, 0, -1.35).applyMatrix4(hull.matrixWorld).project(camera);
    stern.set(offset, 0, 1.1).applyMatrix4(hull.matrixWorld).project(camera);
    const portraitPads = innerWidth <= 690 && innerHeight > innerWidth && document.body.classList.contains("touch");
    const margin = 64 * scale;
    const x = clamp((1 + stern.x) * innerWidth / 2, 16, innerWidth - 16);
    // Leave room above the coach's two-line messages and both thumb pads.
    const bottom = portraitPads ? innerHeight - 3 * clamp(innerWidth * 0.14, 44, 56) - 119 : innerHeight;
    const baseY = Math.min((1 - stern.y) * innerHeight / 2, bottom - 24 * scale);
    const y = Math.min(baseY, messageTop - 45 * scale);
    const dx = (bow.x - stern.x) * innerWidth / 2, dy = (stern.y - bow.y) * innerHeight / 2;
    const angle = Math.atan2(dy, dx);
    const power = boat.trimState === "into wind" ? 0 : boat.drive;
    const maxLength = portraitPads ? clamp((innerHeight - 460) * 0.28, 32, 94) : 120;
    const room = Math.min(maxLength, Math.max(50, Math.hypot(dx, dy) / scale));
    const length = 15 + power * Math.max(18, room - (baseY - y) / scale);
    arrow.setAttribute("display", power > 0.12 ? "inline" : "none");
    arrow.setAttribute("transform", `translate(${x} ${y}) rotate(${angle * 180 / Math.PI}) scale(${scale})`);
    trail.start(0, 0, phase);
    trail.line(length, 0);
    arrow.setAttribute("d", trail.path());
    pace.setAttribute("transform", `translate(${clamp(x, margin, innerWidth - margin)} ${y + 24 * scale}) scale(${scale})`);
    const speed = (boat.speed * 1.944).toFixed(1) + " kn";
    if (label.textContent !== speed) label.textContent = speed;
    return angle;
  };
}

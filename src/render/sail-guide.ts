import { Vector3, type Group, type PerspectiveCamera } from "three";
import { boomAngle, sheetForWind, type Boat } from "../sim/boat";
import { clamp, difference } from "../sim/math";
import { windToward } from "./frame";
import { BOOM_LEN, BOOM_Y, MAST_Z } from "./sabot/dims";

/** Project the breeze and ideal boom onto the player's rig, including camera
 * lag, roll and heel. All positions are CSS pixels, independent of render DPR. */
export function createSailGuide() {
  const svg = document.querySelector<SVGSVGElement>("#sail-guide")!;
  const flow = svg.querySelector("#airflow")!, gust = svg.querySelector("#gust")!;
  const speed = svg.querySelector("#air-speed")!, knots = speed.querySelector("text")!;
  const cue = svg.querySelector("#trim-cue")!, target = cue.querySelector("#boom-target")!;
  const pointer = cue.querySelector("#trim-pointer")!, action = cue.querySelector("#trim-action")!;
  const text = action.querySelector("text")!;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const p = new Vector3(), source = new Vector3(), mast = new Vector3();

  return (boat: Boat, rig: Group, camera: PerspectiveCamera, time: number, visible: boolean, coach: boolean, guide: Vector3 | null) => {
    svg.style.display = visible ? "" : "none";
    if (!visible || document.body.classList.contains("feel")) return;
    const width = innerWidth, height = innerHeight;
    const scale = clamp(Math.min(width / 1150, height / 760), 0.76, 2.2);
    camera.updateMatrixWorld();
    rig.updateWorldMatrix(true, false);
    mast.set(0, 1.85, MAST_Z).applyMatrix4(rig.matrixWorld);
    windToward(boat.from, source).negate().add(mast).project(camera);
    mast.project(camera);
    const x = (1 + mast.x) * width / 2, y = (1 - mast.y) * height / 2;
    const angle = Math.atan2((source.y - mast.y) * height, (mast.x - source.x) * width);
    const dx = Math.cos(angle), dy = Math.sin(angle);
    // Windward edge of the sail. Leave a gap so the arrow never covers the yarns.
    const gap = 38 * scale;
    const ax = x - dx * gap;
    let ay = y - dy * gap;
    if (guide) {
      // Keep the course chevron clear. Slide the airflow down the mast
      // smoothly as a mark passes behind it, without changing its direction.
      const gx = (1 + guide.x) * width / 2, gy = (1 - guide.y) * height / 2;
      const along = clamp((ax - gx) * dx + (ay - gy) * dy, 0, 151 * scale);
      const separation = Math.abs(ax - along * dx - gx);
      const shift = clamp(gy + 27 * scale - (ay - along * dy), 0, 60 * scale);
      ay += shift * clamp(2.5 - separation / (30 * scale), 0, 1);
    }
    const roomX = (dx > 0 ? ax : width - ax) - 40 * scale;
    const roomY = (dy > 0 ? ay : height - ay) - 20 * scale;
    const length = Math.max(0, Math.min(151 * scale, roomX / Math.max(0.001, Math.abs(dx)), roomY / Math.max(0.001, Math.abs(dy))));
    speed.setAttribute("display", length < 60 * scale ? "none" : "inline");
    const arrow = clamp((length - 42 * scale) / 109, 0.28, scale);
    flow.setAttribute("transform", `translate(${ax} ${ay}) rotate(${angle * 180 / Math.PI}) scale(${arrow} ${scale})`);
    gust.setAttribute("stroke-dashoffset", reduced.matches ? "0" : String(-(time * boat.wind * 8 % 33)));
    speed.setAttribute("transform", `translate(${ax - length * dx} ${ay - length * dy}) scale(${scale})`);
    const label = Math.round(boat.wind) + " kn";
    if (knots.textContent !== label) knots.textContent = label;

    const state = boat.trimState;
    const help = coach && state !== "drawing";
    cue.setAttribute("display", help ? "inline" : "none");
    if (!help) return;
    const tight = state === "tight", stalled = state === "into wind";
    const relative = difference(boat.heading, boat.from);
    const side = relative < 0 ? -1 : 1;
    const ideal = side * boomAngle(sheetForWind(Math.abs(relative)));
    const project = (angle: number, length: number) => {
      p.set(Math.sin(angle) * length, BOOM_Y, MAST_Z + Math.cos(angle) * length)
        .applyMatrix4(rig.matrixWorld).project(camera);
      return [(1 + p.x) * width / 2, (1 - p.y) * height / 2];
    };
    const [mx, my] = project(0, 0);
    const [tx, ty] = project(ideal, BOOM_LEN);
    const [bx, by] = project(boat.boom, BOOM_LEN);
    target.setAttribute("d", stalled ? "" : `M${mx} ${my}L${tx} ${ty}`);
    const endX = stalled ? x : bx, endY = stalled ? y + 35 * scale : by;
    const cx = clamp(endX + side * 95 * scale, 51 * scale, width - 51 * scale);
    // On phones the boom can reach the edge. Put the prompt above the tip
    // rather than swapping sides across the sail as it moves.
    const cy = endY - Math.max(32 * scale, 86 * scale - Math.abs(cx - endX));
    pointer.setAttribute("d", `M${endX} ${endY}L${cx} ${cy}`);
    action.setAttribute("transform", `translate(${cx} ${cy}) scale(${scale})`);
    const touch = document.body.classList.contains("touch");
    const instruction = stalled ? "Turn away" : tight ? (touch ? "Ease" : "Ease ↓") : (touch ? "Sheet in" : "Pull in ↑");
    if (text.textContent !== instruction) text.textContent = instruction;
  };
}

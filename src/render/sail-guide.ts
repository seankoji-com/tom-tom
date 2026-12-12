import { Vector3, type PerspectiveCamera } from "three";
import type { BoatView } from "./boat";
import { boomAngle, sheetForWind, type Boat } from "../sim/boat";
import { clamp, difference } from "../sim/math";
import { windToward } from "./frame";
import { BOOM_LEN, BOOM_Y, MAST_Z } from "./sabot/dims";
import { chevrons } from "./chevrons";
import { createPaceGuide } from "./pace-guide";

/** Project the breeze and ideal boom onto the player's rig, including camera
 * lag, roll and heel. All positions are CSS pixels, independent of render DPR. */
export function createSailGuide() {
  const svg = document.querySelector<SVGSVGElement>("#sail-guide")!;
  const flow = svg.querySelector("#airflow")!;
  const air = chevrons(34, 19), lift = chevrons(22);
  const speed = svg.querySelector("#air-speed")!, knots = speed.querySelector("text")!;
  const cue = svg.querySelector("#trim-cue")!, target = cue.querySelector("#boom-target")!;
  const pointer = cue.querySelector("#trim-pointer")!, action = cue.querySelector("#trim-action")!;
  const text = action.querySelector("text")!;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const p = new Vector3(), source = new Vector3(), mast = new Vector3();
  const streams = svg.querySelector("#sail-streams")!;
  const outside = svg.querySelector("#outside-air")!, inside = svg.querySelector("#inside-air")!;
  const force = streams.querySelector("#sail-force")!;
  const forceArrows = force.querySelector("path")!;
  const forceLabel = force.querySelector("text")!;
  const pace = createPaceGuide(svg);
  let phase = 0, lastTime = 0;

  return (boat: Boat, view: BoatView, camera: PerspectiveCamera, time: number, started: boolean,
    visible: boolean, coach: boolean, guide: Vector3 | null) => {
    svg.style.display = visible ? "" : "none";
    const width = innerWidth, height = innerHeight;
    const scale = clamp(Math.min(width / 1150, height / 760), 0.76, 2.2);
    const { rig, sail } = view;
    const enabled = visible && !document.body.classList.contains("feel");
    if (enabled) {
      camera.updateMatrixWorld();
      sail.mesh.updateWorldMatrix(true, false);
    }
    // The wrap must span whole spacings for both kinds of arrows. Integrate
    // wind changes instead of letting gusts jump the arrows along the sail.
    phase = reduced.matches ? 0 : (phase + clamp(time - lastTime, 0, 0.25) * boat.wind * 6) % 374;
    lastTime = time;
    const bowAngle = pace(boat, view.group, camera, scale, enabled && started && coach, phase);
    if (!enabled) return;
    const relative = difference(boat.heading, boat.from);
    const run = Math.abs(relative) > 145;
    const panel = run ? 0.32 : 0.14;
    sail.pointAt(run ? 0.42 : 0, panel, mast);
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
    const portraitPads = width <= 690 && height > width && document.body.classList.contains("touch");
    const bottom = portraitPads ? height * 0.65 : height;
    const roomY = (dy > 0 ? ay : bottom - ay) - 20 * scale;
    const length = Math.max(0, Math.min(151 * scale, roomX / Math.max(0.001, Math.abs(dx)), roomY / Math.max(0.001, Math.abs(dy))));
    speed.setAttribute("display", length < 78 * scale ? "none" : "inline");
    flow.setAttribute("transform", `translate(${ax} ${ay}) rotate(${angle * 180 / Math.PI}) scale(${scale})`);
    const reach = Math.max(46, length / scale - 38);
    air.start(-reach, 0, reach + phase);
    air.line(0, 0);
    flow.setAttribute("d", air.path());
    speed.setAttribute("transform", `translate(${ax - length * dx} ${ay - length * dy}) scale(${scale})`);
    const label = Math.round(boat.wind) + " kn";
    if (knots.textContent !== label) knots.textContent = label;

    const state = boat.trimState;
    const drawing = state === "drawing";
    streams.setAttribute("display", drawing ? "inline" : "none");
    if (drawing) {
      // Draw in scaled pixels relative to the luff. Exaggerate the separation
      // of the two faces: the chase camera sees the sail section almost edge-on.
      streams.setAttribute("transform", `translate(${x} ${y}) scale(${scale})`);
      const sx = (ax - x) / scale, sy = (ay - y) / scale;
      sail.pointAt(run ? 0 : 0.42, panel, p).project(camera);
      const bx = (p.x - mast.x) * width / (2 * scale), by = (mast.y - p.y) * height / (2 * scale);
      sail.pointAt(1, panel, p).project(camera);
      const ex = (p.x - mast.x) * width / (2 * scale), ey = (mast.y - p.y) * height / (2 * scale);
      const side = relative < 0 ? -1 : 1;
      let fx = 0, fy = 0;
      if (run) {
        // Behind the boat the breeze strikes the middle and spills out both edges.
        for (const edge of [outside, inside]) {
          const tx = edge === outside ? ex : bx, ty = edge === outside ? ey : by;
          air.start(sx, sy, phase, edge === inside ? 32 : 0);
          air.curve(0, 0, tx * 0.55, ty * 0.55, tx * 1.3, ty * 1.3 + dy * 14);
          edge.setAttribute("d", air.path());
        }
      } else {
        const chord = Math.max(1, Math.hypot(ex, ey));
        const nx = side * ey / chord, ny = -side * ex / chord;
        const bend = clamp(chord * 0.14, 9, 20) * boat.drive;
        // Pass either side of the moving belly. Smooth joins keep the air
        // moving along the cloth and carry the exit tangent past the leech.
        const stream = (offset: number, outer: boolean) => {
          const mx = bx + nx * offset, my = by + ny * offset;
          const ox = ex - bx - nx * bend, oy = ey - by - ny * bend;
          // Only add the second row where the two streams are far enough apart.
          air.start(sx, sy, phase, outer ? 0 : Math.hypot(sx, sy) + 15);
          air.curve(sx + dx * 24, sy + dy * 24, mx - ex * 0.32, my - ey * 0.32, mx, my);
          // One row continues out into the wake after the streams reunite.
          if (outer) {
            air.curve(mx + ex * 0.32, my + ey * 0.32, ex - ox * 0.36, ey - oy * 0.36, ex, ey);
            air.line(ex + ox * 0.57, ey + oy * 0.57);
          } else {
            air.line(mx + (ex - bx) * 0.55, my + (ey - by) * 0.55);
          }
          return air.path();
        };
        outside.setAttribute("d", stream(bend + 9, true));
        inside.setAttribute("d", stream(-10, false));
        fx = bx + nx * (bend + 21) + ex * 0.1;
        fy = by + ny * (bend + 21) + ey * 0.1;
      }

      // A teaching diagram: lift is across the incoming arrow, toward the
      // bow. On a run show the forward push along the keel, clear of the
      // wind spilling sideways off the sail.
      const ux = run ? Math.cos(bowAngle) : side * dy;
      const uy = run ? Math.sin(bowAngle) : -side * dx;
      if (run) {
        // Start a little towards the leech so the row clears the sail number.
        fx = ex * 0.42 + ux * 22;
        fy = ey * 0.42 + uy * 22;
      }
      const pull = (run ? 32 : 20) + 33 * boat.drive;
      const hx = fx + ux * pull, hy = fy + uy * pull;
      force.setAttribute("display", coach && started && boat.drive > 0.12 ? "inline" : "none");
      lift.start(fx, fy, phase);
      lift.line(hx, hy);
      forceArrows.setAttribute("d", lift.path());
      forceLabel.setAttribute("x", String(hx + ux * 23));
      forceLabel.setAttribute("y", String(hy + uy * 16 + 6));
      const caption = run ? "Push" : "Lift";
      if (forceLabel.textContent !== caption) forceLabel.textContent = caption;
    }
    const help = coach && state !== "drawing";
    cue.setAttribute("display", help ? "inline" : "none");
    if (!help) return;
    const tight = state === "tight", stalled = state === "into wind";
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

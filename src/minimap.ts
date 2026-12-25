import { coursePoint, finishLine, lineCentre, lineEnds, markPoint, roundings, startLine } from "./sim/boat";
import { radians, type Point } from "./sim/math";
import type { RaceState } from "./sim/race";

/** Frame the whole course and every boat still racing, with room for the symbols at the edges. */
export function minimapLayout({ boat, rivals }: RaceState) {
  const marks = boat.course.marks.map(markPoint);
  const pins = [-1, 1].map(side => coursePoint(startLine.along, side * startLine.halfWidth));
  /** A course's own finish line, when it has one. */
  const finishPins = boat.course.finish ? lineEnds(boat.course.finish) : null;
  const active = rivals.filter(rival => !rival.finished);
  const points = [...marks, ...pins, ...finishPins ?? [], boat, ...active];
  const xs = points.map(p => p.x), zs = points.map(p => p.z);
  const left = Math.min(...xs), right = Math.max(...xs);
  const bottom = Math.min(...zs), top = Math.max(...zs);
  const cx = (left + right) / 2, cz = (bottom + top) / 2;
  // Inset far enough that the boat's arrow and a big next buoy never cover the north mark in the corner.
  const scale = Math.min(128 / (right - left), 96 / (top - bottom));
  const x = (p: Point) => 100 + (p.x - cx) * scale;
  const y = (p: Point) => 80 - (p.z - cz) * scale;
  return { marks, pins, finishPins, active, x, y };
}

export function drawMinimap(canvas: HTMLCanvasElement, state: RaceState, racing: boolean) {
  const { boat } = state;
  canvas.hidden = !racing || boat.finished || state.mode !== "sailing";
  if (canvas.hidden) return;
  const ctx = canvas.getContext("2d")!;
  const { marks, pins, finishPins, active, x, y } = minimapLayout(state);
  const gate = lineCentre(), home = finishLine(boat.course).centre;
  const next = !state.freeSail && boat.phase === 1 ? boat.leg % marks.length : -1;
  const destination = next >= 0 ? marks[next] : boat.phase === 2 ? home : gate;
  const label = next < 0 ? (boat.phase === 0 ? "Start" : "Finish") : "Buoy " + (next + 1);
  canvas.setAttribute("aria-label", "North up. " + (state.freeSail ? "Explore in any order." : label + " next.") + " Your boat points " + Math.round(boat.heading) + "°.");
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.clearRect(0, 0, 200, 160);
  ctx.lineJoin = "round";
  ctx.textAlign = "center";
  ctx.font = '16px "Lilita One", sans-serif';
  ctx.lineCap = "round";
  function line(points: Point[], color: string, width: number, dash: number[] = []) {
    ctx.beginPath();
    for (const p of points) ctx.lineTo(x(p), y(p));
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  const route = Array.from({ length: roundings(boat.course) }, (_, i) => marks[i % marks.length]);
  if (!state.freeSail) {
    line([gate, ...route, home], "#d6e9ff66", 1.5);
    line([boat, destination], "#7af2c4", 2, [4, 4]);
  }
  const outing = state.outing;
  const gateTarget = outing?.course.targets[outing.index];
  if (gateTarget?.kind === "gate") {
    ctx.strokeStyle = "#ffc94a";
    ctx.lineWidth = 2;
    ctx.strokeRect(x(gateTarget) - 5, y(gateTarget) - 5, 10, 10);
  }
  // The line she is sailing for is drawn bolder: a finish line of the course's own is white.
  line(pins, "#ffc94a", next < 0 && !(finishPins && boat.phase === 2) ? 4 : 2.5);
  if (finishPins) line(finishPins, "#ffffff", boat.phase === 2 ? 4 : 2.5);
  for (const pin of [...pins, ...finishPins ?? []]) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x(pin) - 2.5, y(pin) - 2.5, 5, 5);
  }
  // North: a small tick over the letter, in the corner the course is inset from.
  ctx.fillStyle = "#ff7a66";
  ctx.beginPath();
  ctx.moveTo(13, 5);
  ctx.lineTo(16.5, 11);
  ctx.lineTo(9.5, 11);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.fillText("N", 13, 24);
  marks.forEach((mark, i) => {
    ctx.beginPath();
    ctx.arc(x(mark), y(mark), i === next ? 12 : 9.5, 0, Math.PI * 2);
    // Mint is kept for the next mark; a buoy already found while free sailing turns gold.
    ctx.fillStyle = i === next ? "#7af2c4" : state.outing?.visited.includes(i) ? "#ffc94a" : "#d9561f";
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.fillStyle = i === next || state.outing?.visited.includes(i) ? "#06192c" : "#ffffff";
    ctx.fillText(String(i + 1), x(mark), y(mark) + 5.5);
  });
  for (const rival of active) {
    ctx.fillStyle = "#9fc8ee";
    ctx.beginPath();
    ctx.arc(x(rival), y(rival), 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.translate(x(boat), y(boat));
  ctx.rotate(radians(boat.heading));
  ctx.beginPath();
  ctx.moveTo(0, -11);
  ctx.lineTo(7, 8);
  ctx.lineTo(0, 5);
  ctx.lineTo(-7, 8);
  ctx.closePath();
  ctx.strokeStyle = "#06192c";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.fill();
}

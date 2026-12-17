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
  const scale = Math.min(160 / (right - left), 120 / (top - bottom));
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
  ctx.font = '18px "Lilita One", sans-serif';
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
    line([gate, ...route, home], "#c5f2ff99", 2, [4, 4]);
    line([boat, destination], "#80ffdc", 3, [5, 3]);
  }
  const outing = state.outing;
  const gateTarget = outing?.course.targets[outing.index];
  if (gateTarget?.kind === "gate") {
    ctx.strokeStyle = "#ffe35c";
    ctx.lineWidth = 3;
    ctx.strokeRect(x(gateTarget) - 5, y(gateTarget) - 5, 10, 10);
  }
  // The line she is sailing for is drawn bolder: a finish line of the course's own is white.
  line(pins, "#ffdb40", next < 0 && !(finishPins && boat.phase === 2) ? 5 : 3);
  if (finishPins) line(finishPins, "#fffef7", boat.phase === 2 ? 5 : 3);
  for (const pin of [...pins, ...finishPins ?? []]) {
    ctx.fillStyle = "#fffef7";
    ctx.fillRect(x(pin) - 3, y(pin) - 3, 6, 6);
  }
  ctx.fillStyle = "#fffef7";
  ctx.fillText("N", 14, 23);
  marks.forEach((mark, i) => {
    ctx.beginPath();
    ctx.arc(x(mark), y(mark), i === next ? 14 : 11, 0, Math.PI * 2);
    ctx.fillStyle = i === next || state.outing?.visited.includes(i) ? "#80ffdc" : "#c94416";
    ctx.fill();
    ctx.strokeStyle = "#fffef7";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = i === next ? "#042f50" : "#fffef7";
    ctx.fillText(String(i + 1), x(mark), y(mark) + 6);
  });
  for (const rival of active) {
    ctx.fillStyle = "#96c6f4";
    ctx.beginPath();
    ctx.arc(x(rival), y(rival), 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.translate(x(boat), y(boat));
  ctx.rotate(radians(boat.heading));
  ctx.beginPath();
  ctx.moveTo(0, -12);
  ctx.lineTo(8, 9);
  ctx.lineTo(0, 6);
  ctx.lineTo(-8, 9);
  ctx.closePath();
  ctx.strokeStyle = "#042f50";
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = "#fffef7";
  ctx.fill();
}

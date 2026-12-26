import type { ClubRig } from "../../sim/fleet";
import { SAIL, sailChord } from "./dims";

// In metres from the mast and above the boom. Numbers and country letters are inked on each face of the sail on
// their own contexts (`starboard`, `port`), so that each side reads true and the far one only shows through.
export function paintClubSail(
  ctx: CanvasRenderingContext2D, number: string, rig: ClubRig,
  starboard: CanvasRenderingContext2D, port: CanvasRenderingContext2D,
) {
  const metres = (target: CanvasRenderingContext2D, width: number, height: number) => {
    target.save();
    target.translate(width, height);
    target.scale(-width / SAIL.texW, -height / SAIL.texH);
  };
  metres(ctx, ctx.canvas.width, ctx.canvas.height);
  metres(starboard, ctx.canvas.width / 2, ctx.canvas.height / 2);
  metres(port, ctx.canvas.width / 2, ctx.canvas.height / 2);
  const line = (x: number, y: number, u: number, v: number, colour: string, width: number) => {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(u, v);
    ctx.stroke();
  };
  const { battens, ink, cloth } = rig;
  const black = cloth === "black";
  const darkSeams = rig.darkSeams || cloth === "smoke" || rig.emblem === "viper";
  const edge = darkSeams || black ? "#181c27" : "#fefcf3";
  const seam = darkSeams ? "#0b0d1999" : black ? "#282b38" : "#ffffffd9";
  if (cloth === "woven" || black) {
    for (const h of [0.31, 0.88, 1.38, 1.94, 2.53]) line(0, h, sailChord(h / 3), h + 0.08, seam, 0.009);
  } else {
    for (const h of [0.42, 0.82, 1.32, 1.82, 2.41, 2.92]) line(1.84, 0.015, 0.02, h, seam, 0.009);
    line(0.05, 2.98, 0.64, 0, seam, 0.008);
  }
  if (rig.whitePanel) {
    ctx.fillStyle = "#fcfcfa";
    ctx.beginPath();
    ctx.moveTo(0, 1.32);
    ctx.lineTo(1.53, 0.24);
    ctx.lineTo(1.68, 0);
    ctx.lineTo(0, 0);
    ctx.fill();
  }
  for (let i = 0; i < 16; i++) {
    line(sailChord(i / 16), 3 * i / 16, sailChord((i + 1) / 16), 3 * (i + 1) / 16, edge, 0.042);
  }
  line(0.025, 0, 0.025, 3, edge, 0.05);
  line(0, 0.025, SAIL.foot, 0.025, rig.foot ?? edge, 0.055);
  if (rig.corners) {
    ctx.fillStyle = rig.corners;
    for (const [x, y] of [[0, 0], [SAIL.foot, 0], [0, SAIL.luff]]) {
      ctx.beginPath();
      ctx.arc(x, y, 0.17, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  if (rig.stripes) for (const h of [1.03, 2.22]) line(0, h, 1.5, h - 0.09, rig.stripes, 0.033);
  if (rig.luffTabs && rig.foot) for (const h of [0.3, 0.78, 1.22, 1.55]) line(0, h, 0.11, h - 0.03, rig.foot, 0.024);
  ctx.lineCap = "round";
  for (const v of [0.27, 0.55, 0.77]) {
    const x = sailChord(v) - 0.015;
    const end = rig.fullBattens || v > 0.7 ? 0.04 : x * 0.54;
    const y = v * SAIL.luff;
    line(x, y, end, y - 0.055, "#00000052", 0.054);
    line(x, y, end, y - 0.055, battens, 0.04);
  }
  if (black) {
    ctx.clearRect(0.82, 0.21, 0.43, 0.17);
    ctx.fillStyle = "#d5eeff4d";
    ctx.fillRect(0.82, 0.21, 0.43, 0.17);
  }
  // Sabot class mark.
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.moveTo(0.065, 2.55);
  ctx.bezierCurveTo(0.14, 2.57, 0.25, 2.49, 0.32, 2.54);
  ctx.bezierCurveTo(0.29, 2.38, 0.17, 2.52, 0.07, 2.45);
  ctx.fill();
  if (rig.emblem === "sun") {
    ctx.save();
    ctx.translate(0.51, 0.68);
    ctx.scale(1.2, 0.87);
    ctx.beginPath();
    ctx.arc(0, 0, 0.09, 0, 2 * Math.PI);
    ctx.fill();
    for (let i = 0; i < 16; i++) {
      ctx.rotate(Math.PI / 8);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0.208, 0.021);
      ctx.lineTo(0.208, -0.021);
      ctx.fill();
    }
    ctx.restore();
  } else if (rig.emblem === "viper") {
    ctx.strokeStyle = ink;
    ctx.lineWidth = 0.019;
    ctx.beginPath();
    ctx.moveTo(0.49, 0.4);
    ctx.bezierCurveTo(0.31, 0.66, 0.34, 0.73, 0.49, 0.71);
    ctx.bezierCurveTo(0.64, 0.73, 0.67, 0.66, 0.49, 0.4);
    ctx.stroke();
    for (const side of [-1, 1]) line(0.49 + side * 0.08, 0.62, 0.49 + side * 0.03, 0.58, ink, 0.023);
  }
  const print = (label: string, x: number, y: number, reverse: boolean) => {
    const face = reverse ? port : starboard;
    face.save();
    face.translate(x, y);
    face.scale((reverse ? 1 : -1) / 500, -1 / 500);
    face.font = "bold 176px Arial, sans-serif";
    face.textAlign = "center";
    face.textBaseline = "middle";
    face.fillStyle = ink;
    face.fillText(label, 0, 0, label === "N" ? 97 : 354);
    face.restore();
  };
  print(number, 0.435, 1.81, false);
  print(number, 0.54, 1.42, true);
  if (!black && rig.emblem !== "viper") {
    print("N", 1.38, 0.42, false);
    print("N", 1.39, 0.17, true);
  }
  ctx.restore();
  starboard.restore();
  port.restore();
}

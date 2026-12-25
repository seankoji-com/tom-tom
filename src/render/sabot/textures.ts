// Canvas-generated textures for the Sabot: hull livery atlas, sail cloth and rope.
// Everything is drawn procedurally at load, so no image files ship with the boat.
import { CanvasTexture, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace, type Texture } from "three";
import type { ClubRig } from "../../sim/fleet";
import { paintClubSail } from "./club-sail";
import { INK_DARK, inkFor, mixHex, parseHex } from "./colour";
import { LOA, SAIL, sailChord, seeded } from "./dims";

export function makeCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return [canvas, canvas.getContext("2d")!] as const;
}

export function finish(canvas: HTMLCanvasElement): Texture {
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = 8;
  return texture;
}

// ── Hull atlas ───────────────────────────────────────────────────────────────
// 2048 × 1024. Rows from the top: starboard topsides, port topsides, timber grain, plain white.
export const ATLAS_W = 2048;
export const ATLAS_H = 1024;
export const STRIP_H = 384;
const TIMBER_Y = 768;
const TIMBER_H = 192;

export interface UvRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

const rect = (y: number, height: number, margin: number): UvRect => ({
  u0: 0,
  u1: 1,
  v0: 1 - (y + height - margin) / ATLAS_H,
  v1: 1 - (y + margin) / ATLAS_H,
});

export const ATLAS = {
  starboard: rect(0, STRIP_H, 2),
  port: rect(STRIP_H, STRIP_H, 2),
  timber: rect(TIMBER_Y, TIMBER_H, 8),
  // The registration occupies the otherwise unused right end of the white strip.
  stern: { u0: 1600 / ATLAS_W, u1: 1780 / ATLAS_W, v0: 2 / ATLAS_H, v1: 62 / ATLAS_H },
  white: { u0: 0.02, u1: 0.03, v0: 0.01, v1: 0.02 } as UvRect,
};

/** Slant height of the topsides the livery strip is stretched over. */
export const TOPSIDE_HEIGHT = 0.36;
export const HULL_PPM = ATLAS_W / LOA;

function drawSplash(ctx: CanvasRenderingContext2D, random: () => number) {
  // Red-orange paint splash built from blocky fragments, like the vinyl on the real boat.
  const colours = ["#c22d08", "#b02606", "#cf3a0c", "#9c2005"];
  for (let i = 0; i < 70; i++) {
    const along = (random() - 0.5) * 2;
    const spread = 1 - Math.abs(along) ** 1.6;
    const x = along * 300;
    const y = (random() - 0.5) * 120 * (0.35 + 0.65 * spread);
    const w = 26 + random() * 74 * (0.4 + 0.6 * spread);
    const h = 14 + random() * 44 * (0.4 + 0.6 * spread);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((random() - 0.5) * 0.5);
    ctx.fillStyle = colours[Math.floor(random() * colours.length)];
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.restore();
  }
  // Loose flecks thrown off each end.
  for (let i = 0; i < 26; i++) {
    const end = random() < 0.5 ? -1 : 1;
    const x = end * (290 + random() * 90);
    const y = (random() - 0.5) * 110;
    const size = 5 + random() * 16;
    ctx.fillStyle = colours[Math.floor(random() * colours.length)];
    ctx.fillRect(x, y, size * 1.5, size);
  }
}

/** Centred hull decal. The dock fits the same lettering into its narrower badge. */
export function drawTomTomDecal(ctx: CanvasRenderingContext2D, seed = 7000, letterScale = 1) {
  ctx.save();
  drawSplash(ctx, seeded(seed));
  ctx.font = '900 122px Impact, "Arial Black", "Helvetica Neue", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  const words: [string, number, number, number][] = [
    ["TOM", -128, 4, -0.07],
    ["TOM", 132, -4, -0.03],
  ];
  for (const [word, x, y, tilt] of words) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    ctx.scale(letterScale, 1);
    ctx.transform(1, 0, -0.14, 1, 0, 0);
    ctx.strokeStyle = "#141210";
    ctx.lineWidth = 20;
    ctx.strokeText(word, 0, 0);
    const fill = ctx.createLinearGradient(0, -55, 0, 55);
    fill.addColorStop(0, "#ffe024");
    fill.addColorStop(1, "#f0ad00");
    ctx.fillStyle = fill;
    ctx.fillText(word, 0, 0);
    ctx.restore();
  }
  ctx.restore();
}

function drawLiveryStrip(ctx: CanvasRenderingContext2D, top: number, starboard: boolean, study: boolean) {
  // Positions are fractions of the hull length from the bow. Seen from port the bow is on the
  // left; seen from starboard it is on the right, so the starboard strip is laid out mirrored
  // while the lettering itself still reads left to right.
  const x = (fromBow: number) => (starboard ? 1 - fromBow : fromBow) * ATLAS_W;
  const stretch = STRIP_H / TOPSIDE_HEIGHT / HULL_PPM;
  const place = (fromBow: number, down: number, draw: () => void) => {
    ctx.save();
    ctx.translate(x(fromBow), top + down * STRIP_H);
    ctx.scale(1, stretch);
    draw();
    ctx.restore();
  };
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, ATLAS_W, STRIP_H);
  ctx.clip();
  if (study) {
    // Clear ivory gelcoat with a lip shadow and reflected green light along the chine.
    const shade = ctx.createLinearGradient(0, top, 0, top + STRIP_H);
    shade.addColorStop(0, "#9a9586");
    shade.addColorStop(.14, "#fffdf5");
    shade.addColorStop(.68, "#fffef9");
    shade.addColorStop(1, "#b7c1b1");
    ctx.fillStyle = shade;
    ctx.fillRect(0, top, ATLAS_W, STRIP_H);
    place(.74, .45, () => {
      ctx.scale(.95, 1.16);
      drawTomTomDecal(ctx, 7000, .94);
    });
    ctx.restore();
    return;
  }
  place(0.125, 0.57, () => {
    ctx.font = '900 180px "Arial Black", "Helvetica Neue", Arial, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#a01020";
    ctx.fillText("9", 0, 6);
  });
  place(0.4, 0.4, () => {
    ctx.font = '700 66px Optima, Candara, "Gill Sans", "Trebuchet MS", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#0c0c0e";
    ctx.fillText("GFS CLUB BOAT", 0, 0);
  });
  place(0.775, 0.47, () => drawTomTomDecal(ctx, starboard ? 9 : 7000));
  ctx.restore();
}

export function drawTimber(ctx: CanvasRenderingContext2D, varnished = false) {
  const random = seeded(41);
  const base = ctx.createLinearGradient(0, TIMBER_Y, 0, TIMBER_Y + TIMBER_H);
  base.addColorStop(0, "#a8692f");
  base.addColorStop(0.5, "#985a24");
  base.addColorStop(1, "#a3652c");
  ctx.fillStyle = base;
  ctx.fillRect(0, TIMBER_Y, ATLAS_W, TIMBER_H);
  if (varnished) {
    // Short overlapping fibres and rubbed patches in the varnish. Avoid
    // stripes running the entire length of the tiller and rudder cheeks.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, TIMBER_Y, ATLAS_W, TIMBER_H);
    ctx.clip();
    ctx.fillStyle = "#b77443";
    ctx.fillRect(0, TIMBER_Y, ATLAS_W, TIMBER_H);
    for (let i = 0; i < 5200; i++) {
      const x = random() * (ATLAS_W + 260) - 260;
      const y = TIMBER_Y + random() * TIMBER_H;
      const length = 3 + random() ** 3 * 330;
      const drift = Math.sin(y * .14 + x * .005) * length * .018;
      ctx.strokeStyle = random() < .48 ? "rgba(68,30,16,.13)" : "rgba(255,199,129,.12)";
      ctx.lineWidth = .3 + 1.2 * random();
      ctx.beginPath();
      ctx.moveTo(x,y);
      ctx.quadraticCurveTo(x + length * .5,y + drift,x + length,y + drift * .6);
      ctx.stroke();
    }
    for (let i = 0; i < 100; i++) {
      const x = random() * ATLAS_W, y = TIMBER_Y + random() * TIMBER_H;
      ctx.fillStyle = i % 3 ? "rgba(66,38,29,.15)" : "rgba(255,226,184,.19)";
      for (let j = 0; j < 12; j++) {
        ctx.fillRect(x + random()*26, y + random()*5, random()*11, random()*1.3);
      }
    }
    ctx.restore();
    return;
  }
  for (let i = 0; i < 170; i++) {
    const y = TIMBER_Y + random() * TIMBER_H;
    const drift = (random() - 0.5) * 14;
    ctx.strokeStyle = random() < 0.5 ? "rgba(70,36,10,0.3)" : "rgba(200,140,80,0.2)";
    ctx.lineWidth = 0.6 + random() * 2.2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(ATLAS_W * 0.3, y + drift, ATLAS_W * 0.7, y - drift, ATLAS_W, y + drift * 0.4);
    ctx.stroke();
  }
}

/**
 * Atlas for the hull material: Tom Tom's with its decals, or a plain one. A rival painted as a club boat has
 * its own atlas of the same layout (./livery.ts).
 */
export function hullAtlas(tomtom: boolean, study = false): Texture {
  const [canvas, ctx] = makeCanvas(ATLAS_W, ATLAS_H);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, ATLAS_W, ATLAS_H);
  drawTimber(ctx, tomtom);
  if (tomtom) {
    drawLiveryStrip(ctx, 0, true, study);
    drawLiveryStrip(ctx, STRIP_H, false, study);
    if (study) {
      ctx.translate(1600, 962);
      ctx.fillStyle = "#10233f";
      ctx.beginPath();
      ctx.moveTo(104, 9);
      ctx.lineTo(147, 18);
      ctx.lineTo(104, 26);
      ctx.fill();
      ctx.fillStyle = "#ffcb4b";
      ctx.font = "bold 9px sans-serif";
      ctx.fillText("GFS", 105, 21);
      ctx.fillStyle = "#131e2c";
      ctx.font = "900 13px sans-serif";
      ctx.fillText("4044", 110, 39);
      ctx.font = "900 20px sans-serif";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#10233f";
      ctx.strokeText("9", 151, 27);
      ctx.fillStyle = "#ffcf42";
      ctx.fillText("9", 151, 27);
    }
  }
  return finish(canvas);
}

// ── Sail ─────────────────────────────────────────────────────────────────────
// Drawn as the sail looks from starboard: luff on the right, foot at the bottom.
// The mesh shows the same texture mirrored from port, which is what you see through real cloth.
const BLUE = "#11279a";

export interface SailArt {
  study?: boolean;
  /** Sail number. */
  number: string;
  /** Tom Tom's full dress: class badge, NZ, MC Sails badge, blue tape, window. */
  full: boolean;
  /**
   * Cloth colour, "#rrggbb", for a coloured sail. The cloth stays as see-through as the plain laminate, and
   * the numbers are printed in whichever of black and white reads better on it. Plain silver-white when absent.
   */
  cloth?: string;
  rig?: ClubRig;
}

/** The plain laminate's colour. */
const LAMINATE = "#dde2e6";

export function sailTexture(art: SailArt): Texture {
  const scale = art.full ? 1 : 0.5;
  const W = 1024 * scale;
  const H = 2048 * scale;
  const [canvas, ctx] = makeCanvas(W, H);
  const ppmX = W / SAIL.texW;
  const ppmY = H / SAIL.texH;
  const random = seeded(7000);
  const X = (fromLuff: number) => W - fromLuff * ppmX;
  const Y = (height: number) => H - height * ppmY;
  // What is printed on one face only, at half the cloth's size: the starboard face on the left half of the sheet,
  // the port face on the right, both laid out as the cloth is. The sail's material shows each to its own side.
  const [ink, inked] = makeCanvas(W, H / 2);
  const face = (port: boolean) => {
    const [canvas, context] = makeCanvas(W / 2, H / 2);
    return { canvas, context, at: port ? W / 2 : 0 };
  };
  const faces = [face(false), face(true)];
  const done = () => {
    for (const each of faces) inked.drawImage(each.canvas, each.at, 0);
    const texture = finish(canvas);
    const marks = finish(ink);
    texture.userData.ink = marks;
    texture.addEventListener("dispose", () => marks.dispose());
    return texture;
  };
  /** Draws in a local frame of 500 units per metre, origin at a point on the sail, y down. */
  const place = (fromLuff: number, height: number, turn: number, draw: () => void, mirror = false) => {
    ctx.save();
    ctx.translate(X(fromLuff), Y(height));
    ctx.scale((mirror ? -1 : 1) * (ppmX / 500), ppmY / 500);
    ctx.rotate(turn);
    draw();
    ctx.restore();
  };
  const line = (a: [number, number], b: [number, number]) => {
    ctx.beginPath();
    ctx.moveTo(X(a[0]), Y(a[1]));
    ctx.lineTo(X(b[0]), Y(b[1]));
    ctx.stroke();
  };

  // Coloured cloth keeps its own colour in the doubled and reinforced parts, a little paler; only the tape
  // down the leech stays white.
  const cloth = art.cloth ?? (art.study ? "#dfe5ec" : LAMINATE);
  const tinted = art.cloth !== undefined;
  const pale = (toward: number, alpha: number, plain: string) => {
    if (!tinted) return plain;
    const [r, g, b] = parseHex(mixHex(cloth, "#ffffff", toward));
    return `rgba(${r},${g},${b},${alpha})`;
  };
  const inkColour = tinted ? inkFor(cloth) : "#121214";

  // Laminate: translucent film, silver-white unless the sail is a coloured one.
  // Dinghy cloth is all but opaque; only the films and smoked laminates let much of the river through.
  ctx.globalAlpha = art.rig ? { black: 1, woven: 0.99, smoke: 0.9, film: 0.92 }[art.rig.cloth] : 0.985;
  ctx.fillStyle = cloth;
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 1;
  // Crinkles catch the light in irregular facets.
  for (let i = 0; i < 90; i++) {
    const x = random() * W;
    const y = random() * H;
    const r = (40 + random() * 150) * scale;
    ctx.fillStyle = random() < 0.55 ? "rgba(255,255,255,0.09)" : "rgba(150,162,174,0.07)";
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (random() - 0.5) * r * 2, y + (random() - 0.5) * r);
    ctx.lineTo(x + (random() - 0.5) * r, y + (random() - 0.5) * r * 2);
    ctx.closePath();
    ctx.fill();
  }
  // Scrim: the reinforcing grid inside the laminate.
  const pitch = (art.rig ? 12 : 8) * scale;
  if (art.rig?.cloth === "black" || art.rig?.cloth === "woven") ctx.globalAlpha = 0.12;
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(118,130,142,0.2)";
  ctx.beginPath();
  for (let x = 0; x < W; x += pitch) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, H);
  }
  for (let y = 0; y < H; y += pitch) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(W, y + 0.5);
  }
  ctx.stroke();
  ctx.strokeStyle = "rgba(255,255,255,0.2)";
  ctx.beginPath();
  for (let d = -H; d < W; d += pitch * 3) {
    ctx.moveTo(d, 0);
    ctx.lineTo(d + H * 0.55, H);
  }
  ctx.stroke();

  if (art.rig) {
    ctx.globalAlpha = 1;
    paintClubSail(ctx, art.number, art.rig, faces[0].context, faces[1].context);
    return done();
  }

  // Radial panel seams fanning from the clew, as on the real sail.
  ctx.lineCap = "round";
  for (const height of [0.45, 0.95, 1.5, 2.1, 2.7]) {
    // Where two panels overlap the cloth is double, and reads a shade darker.
    ctx.strokeStyle = "rgba(108,122,142,0.17)";
    ctx.lineWidth = 26 * scale;
    line([SAIL.foot, 0.02], [0.04, height]);
    ctx.strokeStyle = tinted ? "rgba(255,255,255,0.3)" : "rgba(255,255,255,0.6)";
    ctx.lineWidth = (art.study ? 8 : 5) * scale;
    line([SAIL.foot, 0.02], [0.04, height]);
    ctx.strokeStyle = "rgba(92,102,116,0.42)";
    ctx.lineWidth = 2 * scale;
    ctx.setLineDash([9 * scale, 5 * scale]);
    line([SAIL.foot, 0.032], [0.04, height + 0.011]);
    line([SAIL.foot, 0.008], [0.04, height - 0.011]);
    ctx.setLineDash([]);
    if (art.study) {
      ctx.save();
      ctx.setLineDash([3, 2]);
      ctx.strokeStyle = "rgba(54,67,85,.55)";
      ctx.lineWidth = 1.3;
      line([SAIL.foot, .016], [.04, height - .006]);
      ctx.restore();
    }
  }
  ctx.strokeStyle = tinted ? "rgba(255,255,255,0.26)" : "rgba(255,255,255,0.5)";
  ctx.lineWidth = 4 * scale;
  line([0.1, SAIL.luff], [0.62, 0.06]);

  // Leech tape.
  ctx.strokeStyle = "rgba(252,252,252,0.95)";
  ctx.lineWidth = 12 * scale;
  ctx.beginPath();
  for (let i = 0; i <= 24; i++) {
    const v = i / 24;
    const x = X(sailChord(v) - 0.012);
    const y = Y(v * SAIL.luff);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Luff sleeve: a doubled band of cloth around the mast.
  ctx.fillStyle = pale(0.16, 0.97, "rgba(250,251,252,0.97)");
  ctx.fillRect(X(0.085), 0, 0.085 * ppmX, H);
  ctx.strokeStyle = "rgba(130,140,150,0.35)";
  ctx.lineWidth = 2 * scale;
  line([0.085, 0], [0.085, SAIL.luff]);

  // Corner reinforcement patches.
  ctx.fillStyle = pale(0.28, 0.8, "rgba(250,250,251,0.75)");
  for (const [corner, size] of [[SAIL.foot, 0.42], [0, 0.34]] as const) {
    const dir = corner === 0 ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(X(corner), Y(0));
    ctx.lineTo(X(corner + dir * size), Y(0));
    ctx.lineTo(X(corner + dir * size * 0.12), Y(size * 0.95));
    ctx.closePath();
    ctx.fill();
  }
  // Head patch with its white tape.
  ctx.fillStyle = pale(0.3, 0.98, "rgba(251,251,250,0.98)");
  ctx.beginPath();
  ctx.moveTo(X(0), Y(SAIL.luff + 0.03));
  ctx.lineTo(X(SAIL.head + 0.03), Y(SAIL.luff + 0.03));
  ctx.lineTo(X(sailChord(0.9)), Y(SAIL.luff * 0.9));
  ctx.lineTo(X(0), Y(SAIL.luff * 0.9));
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(226,222,208,1)";
  ctx.lineWidth = 16 * scale;
  line([0.0, SAIL.luff * 0.9], [sailChord(0.9), SAIL.luff * 0.9 + 0.06]);

  // Battens in their pockets, running in from the leech.
  for (const v of [0.3, 0.56, 0.8]) {
    place(sailChord(v) - 0.01, v * SAIL.luff, 0.2, () => {
      ctx.fillStyle = pale(0.36, 1, "rgba(252,252,250,1)");
      ctx.strokeStyle = "rgba(150,158,166,0.7)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.shadowColor = "rgba(30,40,55,0.45)";
      ctx.shadowOffsetY = 5 * scale;
      ctx.shadowBlur = 6 * scale;
      ctx.roundRect(0, -11, 190, 22, 8);
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(196, 0, 34, 22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
  }

  // Sail numbers. The starboard face has the upper row; the port face the lower, printed mirrored on the sheet, so
  // that it reads correctly from port.
  const numbers = (fromLuff: number, height: number, port: boolean) => {
    const { context } = faces[+port];
    context.save();
    context.translate(X(fromLuff) / 2, Y(height) / 2);
    context.scale((port ? -1 : 1) * (ppmX / 1000), ppmY / 1000);
    context.font = '900 176px "Helvetica Neue", Arial, sans-serif';
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.scale(art.study ? 1.02 : .92, art.study ? 1.08 : 1);
    if (tinted) {
      // A hairline of the other ink keeps the figures' edges crisp where the cloth is mid-toned.
      context.lineJoin = "round";
      context.lineWidth = 7;
      context.strokeStyle = inkColour === INK_DARK ? "rgba(255,255,255,0.35)" : "rgba(0,0,0,0.35)";
      context.strokeText(art.number, 0, 0);
    }
    context.fillStyle = inkColour;
    context.fillText(art.number, 0, 0);
    context.restore();
  };
  numbers(0.47, 1.82, false);
  numbers(0.6, 1.5, true);

  if (art.full) {
    // Blue foot tape and the short blue stripes up the luff.
    ctx.fillStyle = BLUE;
    ctx.fillRect(0, Y(0.065), W, 0.065 * ppmY);
    ctx.fillStyle = "rgba(250,250,252,0.9)";
    ctx.fillRect(0, Y(0.085), W, 0.02 * ppmY);
    ctx.strokeStyle = BLUE;
    ctx.lineWidth = 15;
    ctx.lineCap = "butt";
    for (const height of [0.36, 1.02, 1.68, 2.3]) line([0.012, height + 0.05], [0.2, height - 0.015]);

    // Window: a clear panel low in the sail.
    const wx = X(1.02);
    const wy = Y(0.47);
    const ww = 0.4 * ppmX;
    const wh = 0.2 * ppmY;
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "rgba(0,0,0,0.72)";
    ctx.beginPath();
    ctx.roundRect(wx, wy, ww, wh, 14);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "rgba(196,220,238,0.16)";
    ctx.beginPath();
    ctx.roundRect(wx, wy, ww, wh, 14);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.95)";
    ctx.lineWidth = 6;
    ctx.stroke();

    // Class badge near the head: a blue sabot (clog).
    place(0.2, 2.56, -0.12, () => {
      ctx.fillStyle = BLUE;
      ctx.beginPath();
      ctx.moveTo(-62, 8);
      ctx.bezierCurveTo(-70, -22, -34, -30, -8, -16);
      ctx.bezierCurveTo(4, -40, 20, -52, 44, -50);
      ctx.bezierCurveTo(62, -44, 60, -10, 56, 14);
      ctx.bezierCurveTo(30, 30, -30, 34, -62, 8);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "rgba(234,238,241,0.9)";
      ctx.beginPath();
      ctx.ellipse(40, -30, 12, 9, -0.3, 0, Math.PI * 2);
      ctx.fill();
    });

    // "NZ" in blue up the leech near the clew, on each face.
    for (const [letter, height] of [["N", 0.42], ["Z", 0.17]] as const) {
      for (const [port, { context }] of faces.entries()) {
        context.save();
        context.translate(X(1.43 - height * 0.28) / 2, Y(height) / 2);
        context.scale((port ? -1 : 1) * (ppmX / 1000), ppmY / 1000);
        context.font = '900 150px "Helvetica Neue", Arial, sans-serif';
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.fillStyle = BLUE;
        context.fillText(letter, 0, 0);
        context.restore();
      }
    }

    // Sailmaker's badge by the tack.
    place(0.19, 0.2, 0, () => {
      ctx.fillStyle = "#f7f8f9";
      ctx.strokeStyle = "#27427e";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(0, 0, 30, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#27427e";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = '900 24px "Helvetica Neue", Arial, sans-serif';
      ctx.fillText("MC", 0, -6);
      ctx.font = '700 11px "Helvetica Neue", Arial, sans-serif';
      ctx.fillText("SAILS", 0, 13);
    });
  }
  return done();
}

// ── Rope ─────────────────────────────────────────────────────────────────────
/** Braided-rope pattern: u runs round the rope, v along it. */
export function ropeTexture(base: string, fleck: string): Texture {
  const [canvas, ctx] = makeCanvas(32, 64);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 32, 64);
  ctx.strokeStyle = "rgba(0,0,0,0.16)";
  ctx.lineWidth = 2;
  for (let y = -32; y < 96; y += 8) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(32, y + 16);
    ctx.stroke();
  }
  ctx.strokeStyle = fleck;
  ctx.lineWidth = 3;
  for (let y = -32; y < 96; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y + 4);
    ctx.lineTo(32, y + 20);
    ctx.stroke();
  }
  const texture = finish(canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  return texture;
}

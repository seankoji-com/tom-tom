// Club boat liveries: each rival's hull name painted in its own style, and its sailors' kit.
//
// The roster (src/sim/fleet.ts) gives a name colour and a name-art style per boat. Everything here is
// lettering and simple shapes drawn on a canvas at load. No logos, and no characters from the films, shows
// or games some of the boats are named after: a name is painted as words, with a generic motif beside it.
//
// The hull atlas has the same layout as Tom Tom's (./textures.ts) at half the size, 1024 × 512, so the hull
// geometry's UVs serve both. Painting is done in the full-size atlas's units under a 0.5 scale.
import type { Texture } from "three";
import { liveryKey, type FleetBoat, type NameArt } from "../../sim/fleet";
import { hashText, hexNumber, luminance, mixHex, shadeHex } from "./colour";
import { seeded } from "./dims";
import type { SailorKit } from "./sailor-asset";
import { SharedCache } from "./shared-cache";
import { ATLAS_H, ATLAS_W, drawTimber, finish, HULL_PPM, makeCanvas, STRIP_H, TOPSIDE_HEIGHT } from "./textures";

/** Size of a rival's hull atlas, pixels. */
export const LIVERY_W = 1024;
export const LIVERY_H = 512;

/** Where along the hull the name is centred, as a fraction of its length from the bow, and how far down the topsides. */
const NAME_FROM_BOW = 0.6;
const NAME_DOWN = 0.46;
/** The painters work in a box about 1,100 units by 240; this fits it between the cove line and the water. */
const NAME_SCALE = 0.92;
/** Widest a painted name runs, in atlas units (2048 to the hull's length): about 0.75 m. */
const NAME_WIDTH = 620;

type Ctx = CanvasRenderingContext2D;

/** What a name painter is given. It draws about the origin: x toward the right of the strip, y down. */
interface Brush {
  ctx: Ctx;
  name: string;
  colour: string;
  /** Which way the bow lies along the strip: −1 on the port side (bow to the left), 1 on the starboard side. */
  fore: 1 | -1;
  random: () => number;
}
type Painter = (brush: Brush) => void;

const DARK = "#17181c";
const IMPACT = 'Impact, "Arial Black", "Helvetica Neue", sans-serif';
const SANS = '"Helvetica Neue", Arial, sans-serif';
const ROUND = '"Arial Rounded MT Bold", "Helvetica Neue", Arial, sans-serif';
const SERIF = 'Georgia, "Times New Roman", serif';
const SCRIPT = '"Snell Roundhand", "Brush Script MT", "Segoe Script", cursive';
const COMIC = '"Marker Felt", "Chalkboard SE", "Comic Sans MS", sans-serif';

/** Sets the largest font up to `size` at which `text` is no wider than `widest`; returns the text's width. */
function fitFont(ctx: Ctx, text: string, family: string, size: number, widest = NAME_WIDTH, weight = "900", italic = false) {
  const font = (px: number) => `${italic ? "italic " : ""}${weight} ${px}px ${family}`;
  ctx.font = font(size);
  let width = ctx.measureText(text).width;
  if (width > widest) {
    ctx.font = font(Math.max(36, Math.floor((size * widest) / width)));
    width = ctx.measureText(text).width;
  }
  return width;
}

/** The name itself, centred on (x, y), with an optional outline under the fill. */
function word(ctx: Ctx, text: string, x: number, y: number, fill: string, outline?: string, outlineWidth = 0) {
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  if (outline && outlineWidth > 0) {
    ctx.strokeStyle = outline;
    ctx.lineWidth = outlineWidth;
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

/**
 * Centres of a word and a motif set side by side, the motif toward the bow, so the pair is centred on the
 * origin. Returns [word x, motif x].
 */
function beside(wordWidth: number, motifWidth: number, gap: number, fore: number): [number, number] {
  const total = wordWidth + gap + motifWidth;
  return [(-fore * (total - wordWidth)) / 2, (fore * (total - motifWidth)) / 2];
}

/** A spiral line winding inward from `radius`. */
function spiral(ctx: Ctx, x: number, y: number, radius: number, turns: number, hand: number, start = 0) {
  ctx.beginPath();
  for (let i = 0; i <= 48; i++) {
    const t = i / 48;
    const angle = start + hand * t * turns * Math.PI * 2;
    const r = radius * (1 - 0.86 * t);
    const px = x + Math.cos(angle) * r;
    const py = y + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
}

function disc(ctx: Ctx, x: number, y: number, rx: number, ry = rx, turn = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, turn, 0, Math.PI * 2);
  ctx.fill();
}

/** A closed shape from points given heading toward +x, drawn heading toward `fore`. */
function shape(ctx: Ctx, x: number, y: number, fore: number, scale: number, points: number[][]) {
  ctx.beginPath();
  points.forEach((p, i) => {
    const at = (k: number) => [x + fore * scale * p[k], y + scale * p[k + 1]] as const;
    if (i === 0) ctx.moveTo(...at(0));
    else if (p.length === 2) ctx.lineTo(...at(0));
    else ctx.bezierCurveTo(...at(0), ...at(2), ...at(4));
  });
  ctx.closePath();
  ctx.fill();
}

const flames: Painter = ({ ctx, name, colour, fore, random }) => {
  const text = name.toUpperCase();
  const width = fitFont(ctx, text, IMPACT, 124, NAME_WIDTH, "900", true);
  // Flames stream aft off the back of the word.
  const aft = -fore;
  const tongues = Array.from({ length: 7 }, (_, i) => ({ y: -66 + i * 22 + (random() - 0.5) * 8, reach: 150 + random() * 150 }));
  for (const [tint, share] of [[colour, 1], ["#f6921e", 0.7], ["#ffd83a", 0.4]] as const) {
    ctx.fillStyle = tint;
    for (const { y, reach } of tongues) {
      // Each tongue is pointed at both ends and starts behind the last letters.
      const x = aft * (width / 2 - 70);
      const length = aft * (90 + reach * share);
      const half = 9 + 18 * share;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(x + length * 0.2, y - half * 1.7, x + length * 0.6, y - half * 0.5, x + length, y - half * 0.4);
      ctx.bezierCurveTo(x + length * 0.6, y + half * 1.2, x + length * 0.25, y + half * 1.5, x, y);
      ctx.closePath();
      ctx.fill();
    }
  }
  word(ctx, text, 0, 0, colour, DARK, 12);
};

const scriptSwirls: Painter = ({ ctx, name, colour }) => {
  const width = fitFont(ctx, name, SCRIPT, 168, 560, "700", true);
  ctx.strokeStyle = colour;
  ctx.lineCap = "round";
  ctx.lineWidth = 7;
  for (const side of [-1, 1]) spiral(ctx, side * (width / 2 + 78), 6, 50, 2.1, side, side > 0 ? Math.PI : 0);
  ctx.beginPath();
  ctx.moveTo(-width / 2 - 30, 78);
  ctx.bezierCurveTo(-width / 4, 112, width / 4, 50, width / 2 + 30, 82);
  ctx.stroke();
  word(ctx, name, 0, -8, colour);
};

const shield: Painter = ({ ctx, name, colour, fore }) => {
  const text = name.toUpperCase();
  const width = fitFont(ctx, text, SERIF, 100, 500, "700");
  const [wordX, x] = beside(width, 150, 40, fore);
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.moveTo(x - 70, -92);
  ctx.lineTo(x + 70, -92);
  ctx.lineTo(x + 70, 4);
  ctx.bezierCurveTo(x + 70, 60, x + 30, 86, x, 102);
  ctx.bezierCurveTo(x - 30, 86, x - 70, 60, x - 70, 4);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = DARK;
  ctx.lineJoin = "round";
  ctx.lineWidth = 7;
  ctx.stroke();
  // A plain gold chevron and a bar across the top.
  ctx.strokeStyle = "#f4c430";
  ctx.lineWidth = 20;
  ctx.beginPath();
  ctx.moveTo(x - 46, 34);
  ctx.lineTo(x, -8);
  ctx.lineTo(x + 46, 34);
  ctx.stroke();
  ctx.fillStyle = "#f4c430";
  ctx.fillRect(x - 54, -76, 108, 18);
  word(ctx, text, wordX, 0, colour);
};

const koruWaves: Painter = ({ ctx, name, colour, fore }) => {
  const width = fitFont(ctx, name, ROUND, 120, 540);
  const [wordX, x] = beside(width, 150, 44, fore);
  ctx.strokeStyle = colour;
  ctx.lineCap = "round";
  ctx.lineWidth = 13;
  // An unfurling frond at the bow end, its stem running back under the word as a line of curling waves.
  spiral(ctx, x, -14, 70, 1.8, fore, fore > 0 ? Math.PI * 0.6 : Math.PI * 0.4);
  ctx.lineWidth = 9;
  const left = wordX - width / 2;
  for (let i = 0; i < 5; i++) {
    const crest = left + ((i + 0.5) * width) / 5;
    ctx.beginPath();
    ctx.moveTo(crest - width / 10, 92);
    ctx.quadraticCurveTo(crest - width / 30, 60, crest + width / 22, 70);
    ctx.stroke();
    spiral(ctx, crest + width / 22 - 2, 80, 12, 0.9, 1, -Math.PI / 2);
  }
  word(ctx, name, wordX, -12, colour);
};

const musicNotes: Painter = ({ ctx, name, colour }) => {
  const width = fitFont(ctx, name, COMIC, 118, 520, "700");
  const reach = width / 2 + 170;
  // A stave behind, with notes at either end.
  ctx.strokeStyle = colour;
  ctx.globalAlpha = 0.32;
  ctx.lineWidth = 4;
  for (let i = 0; i < 5; i++) {
    ctx.beginPath();
    ctx.moveTo(-reach, -60 + i * 30);
    ctx.lineTo(reach, -60 + i * 30);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = colour;
  ctx.lineCap = "round";
  const note = (x: number, y: number, stem: number) => {
    disc(ctx, x, y, 21, 15, -0.4);
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(x + 18, y - 4);
    ctx.lineTo(x + 18, y - stem);
    ctx.stroke();
  };
  // A quaver with its flag, and a beamed pair.
  const single = -width / 2 - 96;
  note(single, 34, 104);
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(single + 18, -70);
  ctx.quadraticCurveTo(single + 58, -52, single + 44, -8);
  ctx.stroke();
  const pair = width / 2 + 62;
  note(pair, 44, 100);
  note(pair + 66, 22, 100);
  ctx.lineWidth = 16;
  ctx.beginPath();
  ctx.moveTo(pair + 18, -56);
  ctx.lineTo(pair + 84, -78);
  ctx.stroke();
  word(ctx, name, 0, 0, colour, "#ffffff", 14);
};

const cartoonFace: Painter = ({ ctx, name, colour, fore }) => {
  const width = fitFont(ctx, name, COMIC, 110, 500, "700");
  const [wordX, x] = beside(width, 200, 34, fore);
  const skin = "#efc69a";
  // A plain cartoon monkey face: round head, round ears, a pale face patch, dot eyes and a smile.
  ctx.fillStyle = colour;
  for (const side of [-1, 1]) disc(ctx, x + side * 82, -10, 32);
  ctx.fillStyle = skin;
  for (const side of [-1, 1]) disc(ctx, x + side * 82, -10, 17);
  ctx.fillStyle = colour;
  disc(ctx, x, 0, 80);
  ctx.fillStyle = skin;
  for (const side of [-1, 1]) disc(ctx, x + side * 24, -16, 34);
  disc(ctx, x, 30, 54, 40);
  ctx.fillStyle = DARK;
  for (const side of [-1, 1]) disc(ctx, x + side * 24, -18, 9);
  for (const side of [-1, 1]) disc(ctx, x + side * 8, 18, 4);
  ctx.strokeStyle = DARK;
  ctx.lineCap = "round";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(x, 24, 30, Math.PI * 0.16, Math.PI * 0.84);
  ctx.stroke();
  word(ctx, name, wordX, 0, colour);
};

const lightning: Painter = ({ ctx, name, colour }) => {
  const text = name.toUpperCase();
  const width = fitFont(ctx, text, IMPACT, 122, 540, "900", true);
  const bolt = [[20, -100], [-40, 10], [-6, 10], [-28, 100], [46, -22], [10, -22], [34, -100]];
  for (const side of [-1, 1]) {
    ctx.beginPath();
    bolt.forEach(([px, py], i) => {
      const x = side * (width / 2 + 84) + side * px;
      if (i === 0) ctx.moveTo(x, py);
      else ctx.lineTo(x, py);
    });
    ctx.closePath();
    ctx.fillStyle = "#f8c820";
    ctx.fill();
    ctx.strokeStyle = colour;
    ctx.lineJoin = "round";
    ctx.lineWidth = 7;
    ctx.stroke();
  }
  word(ctx, text, 0, 0, colour, DARK, 10);
};

const splashBurst: Painter = ({ ctx, name, colour, random }) => {
  const text = name.toUpperCase();
  const width = fitFont(ctx, text, IMPACT, 120, 500);
  ctx.fillStyle = colour;
  for (let i = 0; i < 46; i++) {
    const along = (random() - 0.5) * 2;
    const taper = 1 - 0.6 * Math.abs(along) ** 1.6;
    disc(ctx, along * (width / 2 + 90), (random() - 0.5) * 170 * taper, (16 + random() * 44) * taper);
  }
  for (let i = 0; i < 12; i++) {
    const end = random() < 0.5 ? -1 : 1;
    disc(ctx, end * (width / 2 + 110 + random() * 90), (random() - 0.5) * 150, 5 + random() * 12);
  }
  word(ctx, text, 0, 0, DARK, "#ffffff", 12);
};

const comicBurst: Painter = ({ ctx, name, colour, random }) => {
  const text = name.toUpperCase();
  const width = fitFont(ctx, text, COMIC, 104, 480, "700");
  ctx.save();
  ctx.rotate(-0.05);
  // A jagged burst panel behind the words, as in a comic strip.
  const points = 22;
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const angle = (i / (points * 2)) * Math.PI * 2;
    const spike = i % 2 === 0 ? 1 + random() * 0.14 : 0.76;
    const x = Math.cos(angle) * (width / 2 + 104) * spike;
    const y = Math.sin(angle) * 106 * spike;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = "#ffd92e";
  ctx.fill();
  ctx.strokeStyle = DARK;
  ctx.lineJoin = "miter";
  ctx.lineWidth = 8;
  ctx.stroke();
  word(ctx, text, 0, 0, colour, DARK, 12);
  ctx.restore();
};

const pawPrints: Painter = ({ ctx, name, colour, fore }) => {
  const width = fitFont(ctx, name, ROUND, 112, 500);
  ctx.fillStyle = colour;
  const paw = (x: number, y: number, size: number, turn: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(turn);
    ctx.scale(size, size);
    // The walking direction is up the print: a pad with four toes ahead of it.
    disc(ctx, 0, 14, 28, 23);
    for (const [tx, ty, turned] of [[-33, -16, -0.5], [-12, -36, -0.15], [12, -36, 0.15], [33, -16, 0.5]]) {
      disc(ctx, tx, ty, 10, 14, turned);
    }
    ctx.restore();
  };
  // A trail of prints walking toward the bow, past the name.
  const heading = (fore * Math.PI) / 2;
  const edge = width / 2;
  paw(-fore * (edge + 190), 44, 0.8, heading + 0.2);
  paw(-fore * (edge + 96), -34, 0.9, heading - 0.25);
  paw(fore * (edge + 84), 40, 1, heading + 0.2);
  paw(fore * (edge + 176), -38, 0.9, heading - 0.25);
  paw(fore * (edge + 262), 30, 0.78, heading + 0.2);
  word(ctx, name, 0, 0, colour);
};

const mantaSilhouette: Painter = ({ ctx, name, colour }) => {
  fitFont(ctx, name, SCRIPT, 98, 550, "700", true);
  word(ctx, name, 0, 22, colour);
  ctx.strokeStyle = "#4197ac";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(-94, 83);
  ctx.bezierCurveTo(-20, 55, 10, 101, 100, 72);
  ctx.stroke();
  ctx.save();
  ctx.translate(0, -65);
  ctx.rotate(-Math.PI / 2);
  ctx.scale(0.48, 0.66);
  ctx.fillStyle = "#21455a";
  // Two head fins, swept wings and a long tail over the lettering.
  shape(ctx, 0, 0, 1, 1, [
    [60, -10], [86, -22], [72, -3], [72, 3], [86, 22], [60, 10],
    [40, 42, 12, 98, -22, 110],
    [-22, 62, -42, 24, -64, 5],
    [-132, 1], [-132, -1], [-64, -5],
    [-42, -24, -22, -62, -22, -110],
    [12, -98, 40, -42, 60, -10],
  ]);
  ctx.restore();
};

const swordfishSilhouette: Painter = ({ ctx, name, colour, fore }) => {
  const width = fitFont(ctx, name, SANS, 108, 470, "900", true);
  const [wordX, x] = beside(width, 290, 34, fore);
  ctx.fillStyle = colour;
  // Side on, bill toward the bow: long bill, tall first dorsal fin, crescent tail.
  shape(ctx, x - fore * 20, 6, fore, 1, [
    [165, 4], [62, -10],
    [30, -32, -30, -34, -74, -10],
    [-88, -26, -98, -44, -112, -58],
    [-100, -34, -98, -16, -96, 0],
    [-98, 16, -100, 34, -116, 54],
    [-98, 42, -88, 24, -74, 10],
    [-30, 30, 30, 22, 62, 10],
  ]);
  shape(ctx, x - fore * 20, 6, fore, 1, [[30, -26], [22, -70, 4, -82, -16, -86], [-8, -60, -6, -42, -2, -28]]);
  shape(ctx, x - fore * 20, 6, fore, 1, [[18, 18], [4, 40, -8, 52, -24, 58], [-10, 38, -6, 26, 0, 16]]);
  ctx.fillStyle = "#ffffff";
  disc(ctx, x - fore * 20 + fore * 44, 0, 5);
  word(ctx, name, wordX, 0, colour);
};

const retroSurf: Painter = ({ ctx, name, colour, fore }) => {
  const width = fitFont(ctx, name, ROUND, 112, 500, "900", true);
  const [wordX, x] = beside(width, 196, 40, fore);
  // A setting sun cut into bands.
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, 62, 98, Math.PI, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  const bands = ["#ffd23f", "#ffb627", "#ff8c1a", "#f2643d", "#e85d9e"];
  bands.forEach((band, i) => {
    ctx.fillStyle = band;
    ctx.fillRect(x - 100, -38 + i * 20, 200, 20 - i * 2.4);
  });
  ctx.restore();
  // A swell rolling under the lot.
  ctx.strokeStyle = "#1aa39a";
  ctx.lineCap = "round";
  ctx.lineWidth = 11;
  const reach = (width + 236) / 2;
  ctx.beginPath();
  for (let i = 0; i <= 40; i++) {
    const px = -reach + (i / 40) * reach * 2;
    const py = 86 + Math.sin((i / 40) * Math.PI * 6) * 9;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
  word(ctx, name, wordX + 6, 6, shadeHex(colour, 0.5));
  word(ctx, name, wordX, 0, colour);
};

const snakeScales: Painter = ({ ctx, name, colour, fore }) => {
  const text = name.toUpperCase();
  const width = fitFont(ctx, text, IMPACT, 122, 520);
  // A snake lying under the word, head toward the bow.
  const reach = width / 2 + 60;
  const body = (t: number) => [fore * (-reach + t * reach * 2), 84 + Math.sin(t * Math.PI * 5) * 13] as const;
  ctx.strokeStyle = colour;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = 34;
  ctx.beginPath();
  for (let i = 0; i <= 60; i++) {
    const [px, py] = body(i / 60);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.strokeStyle = mixHex(colour, "#ffffff", 0.55);
  ctx.lineWidth = 3.5;
  for (let i = 2; i < 58; i++) {
    const [px, py] = body(i / 60);
    ctx.beginPath();
    ctx.arc(px, py - 15, 15, Math.PI * 0.2, Math.PI * 0.8);
    ctx.stroke();
  }
  const [hx, hy] = body(1);
  ctx.fillStyle = colour;
  disc(ctx, hx + fore * 20, hy - 2, 36, 23);
  ctx.fillStyle = "#f4e04a";
  disc(ctx, hx + fore * 30, hy - 10, 6);
  ctx.strokeStyle = "#c81d25";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(hx + fore * 54, hy);
  ctx.lineTo(hx + fore * 84, hy);
  ctx.lineTo(hx + fore * 100, hy - 10);
  ctx.moveTo(hx + fore * 84, hy);
  ctx.lineTo(hx + fore * 100, hy + 10);
  ctx.stroke();
  word(ctx, text, 0, -22, colour, DARK, 9);
};

const stencil: Painter = ({ ctx, name, colour }) => {
  const text = name.toUpperCase();
  const width = fitFont(ctx, text, IMPACT, 112, NAME_WIDTH);
  word(ctx, text, 0, 0, colour);
  // The bridges a stencil leaves: narrow unpainted bars through the letters. White here is bare hull.
  ctx.fillStyle = "#ffffff";
  for (let x = -width / 2 + 20; x < width / 2; x += 44) ctx.fillRect(x, -80, 7, 160);
  // Crate marks at each end.
  ctx.strokeStyle = colour;
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  ctx.lineWidth = 11;
  for (const side of [-1, 1]) {
    const x = side * (width / 2 + 38);
    ctx.beginPath();
    ctx.moveTo(x, -86);
    ctx.lineTo(x + side * 34, -86);
    ctx.lineTo(x + side * 34, 86);
    ctx.lineTo(x, 86);
    ctx.stroke();
  }
};

const jungleStripes: Painter = ({ ctx, name, colour }) => {
  const text = name.toUpperCase();
  const width = fitFont(ctx, text, IMPACT, 122, 520, "900", true);
  // Tiger stripes across the lot, heavy at the ends and thinning behind the word.
  ctx.fillStyle = colour;
  const count = 13;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const x = (t - 0.5) * (width + 330);
    const edge = Math.abs(t - 0.5) * 2;
    const tall = 78 + 44 * edge;
    const wide = 10 + 26 * edge;
    const top = i % 2 === 0 ? -tall : tall;
    ctx.globalAlpha = 0.3 + 0.7 * edge;
    ctx.beginPath();
    ctx.moveTo(x - 20, top);
    ctx.quadraticCurveTo(x + wide + 14, top * 0.2, x + 12, -top * 0.9);
    ctx.quadraticCurveTo(x - wide + 14, top * 0.2, x - 20, top);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  word(ctx, text, 0, 0, colour, "#ffffff", 16);
};

const handwriting: Painter = ({ ctx, name, colour }) => {
  fitFont(ctx, name, SCRIPT, 145, NAME_WIDTH, "500", true);
  ctx.transform(1, 0, -0.21, 1.34, 0, 0);
  word(ctx, name, 0, 0, colour, colour, 1.5);
};

const racingGreen: Painter = ({ ctx, name, colour }) => {
  const label = name.toUpperCase();
  fitFont(ctx, label, IMPACT, 130, NAME_WIDTH, "900", true);
  ctx.transform(1, 0, -0.13, 1.25, 0, 0);
  word(ctx, label, 0, 0, colour, "#7da955", 10);
  word(ctx, label, 0, 0, colour, "#0a1922", 5);
};

const italicGreen: Painter = ({ ctx, name, colour }) => {
  const width = fitFont(ctx, name, SERIF, 150, 500, "700", true);
  word(ctx, name, 0, -14, colour);
  // A swash underline, thick in the middle.
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.moveTo(-width / 2 - 40, 74);
  ctx.quadraticCurveTo(0, 108, width / 2 + 60, 58);
  ctx.quadraticCurveTo(0, 88, -width / 2 - 40, 74);
  ctx.fill();
};

const laserBeam: Painter = ({ ctx, name, colour, fore }) => {
  const text = name.toUpperCase();
  const width = fitFont(ctx, text, SANS, 100, 540, "900", true);
  // A beam fired toward the bow under the words: a bright core inside a glow, from a flare at the stern end.
  const from = -fore * (width / 2 + 120);
  const to = fore * (width / 2 + 190);
  const y = 62;
  ctx.strokeStyle = colour;
  ctx.lineCap = "round";
  for (const [thick, alpha] of [[40, 0.14], [22, 0.3], [8, 1]]) {
    ctx.globalAlpha = alpha;
    ctx.lineWidth = thick;
    ctx.beginPath();
    ctx.moveTo(from, y);
    ctx.lineTo(to, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.lineWidth = 5;
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const long = i % 2 === 0 ? 44 : 26;
    ctx.beginPath();
    ctx.moveTo(from, y);
    ctx.lineTo(from + Math.cos(angle) * long, y + Math.sin(angle) * long);
    ctx.stroke();
  }
  word(ctx, text, 0, -14, colour);
};

/** One painter per name-art style on the roster. */
export const NAME_ART: Record<NameArt, Painter> = {
  flames,
  "script-swirls": scriptSwirls,
  shield,
  "koru-waves": koruWaves,
  "music-notes": musicNotes,
  "cartoon-face": cartoonFace,
  lightning,
  "splash-burst": splashBurst,
  "comic-burst": comicBurst,
  "paw-prints": pawPrints,
  "manta-silhouette": mantaSilhouette,
  "swordfish-silhouette": swordfishSilhouette,
  "retro-surf": retroSurf,
  "snake-scales": snakeScales,
  stencil,
  "jungle-stripes": jungleStripes,
  handwriting,
  "racing-green": racingGreen,
  "italic-green": italicGreen,
  "laser-beam": laserBeam,
};

/**
 * Painted hull and sail textures by roster boat. Kept while a model of the boat is alive, and the sixteen most
 * recently let go (eight boats: a club fleet and the learn fleet) are kept after that for the next race.
 */
export const liveryTextures = new SharedCache<Texture>(16);

/** One roster boat's key in the texture caches. Sail numbers repeat on the roster, so the name is part of it. */
export { liveryKey } from "../../sim/fleet";

/**
 * Paints a boat's hull atlas into a context sized, or scaled, to the full-size atlas (2048 × 1024 units):
 * timber for the rails, and the name in its style on each side. The paint is on white: the hull's own colour
 * comes from the hull geometry's vertex colours, which the texture multiplies.
 */
export function paintHullLivery(ctx: Ctx, boat: FleetBoat) {
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, ATLAS_W, ATLAS_H);
  drawTimber(ctx);
  const { nameArt, nameColour } = boat.livery;
  const stretch = STRIP_H / TOPSIDE_HEIGHT / HULL_PPM;
  for (const starboard of [true, false]) {
    const top = starboard ? 0 : STRIP_H;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, ATLAS_W, STRIP_H);
    ctx.clip();
    // A cove line under the gunwale in the name's colour.
    if (!boat.livery.rig) {
      ctx.fillStyle = nameColour;
      ctx.fillRect(0, top + STRIP_H * 0.09, ATLAS_W, 9);
    }
    // Seen from port the bow is on the left; seen from starboard it is on the right. The strip is laid out
    // mirrored for starboard, while the lettering itself still reads left to right.
    const down = boat.livery.rig ? 0.36 : NAME_DOWN;
    ctx.translate((starboard ? 1 - NAME_FROM_BOW : NAME_FROM_BOW) * ATLAS_W, top + down * STRIP_H);
    const scale = nameArt === "handwriting" ? 1.42 : boat.livery.rig ? 1.08 : NAME_SCALE;
    ctx.scale(scale, scale * stretch);
    // The same seed on both sides, so the two sides match.
    NAME_ART[nameArt]({ ctx, name: boat.name, colour: nameColour, fore: starboard ? 1 : -1, random: seeded(hashText(liveryKey(boat))) });
    ctx.restore();
  }
}

/** A roster boat's hull atlas, 1024 × 512. */
export function hullLiveryTexture(boat: FleetBoat): Texture {
  const [canvas, ctx] = makeCanvas(LIVERY_W, LIVERY_H);
  ctx.scale(LIVERY_W / ATLAS_W, LIVERY_H / ATLAS_H);
  paintHullLivery(ctx, boat);
  return finish(canvas);
}

/** Bright paint and cloth are toned down a little so that, lit by sun and sky, they read as the roster's colours. */
const IN_SUN = 0.82;
const CAPS = [0x162c52, 0xa9a9a3, 0x141d1a, 0xd9d4c4, 0x7a1f2b, 0x2f6b4f, 0xe7e2d2];
const SLEEVES = [0x202329, 0x14213f, 0x143735, 0x58131c, 0x3a3d45, 0xd8d6cf];

/**
 * What a roster boat's sailor wears: the boat's life jacket colour, with a cap and sleeves that are the same
 * for that boat every time. The second child in a two-up boat (`seat` 1) gets a different cap and sleeves.
 */
export function kitFor(boat: FleetBoat, seat = 0): SailorKit {
  const pick = hashText(liveryKey(boat)) + seat * 5;
  const sleeves = SLEEVES[((pick >>> 4) + seat * 2) % SLEEVES.length];
  return {
    jacket: hexNumber(shadeHex(boat.livery.lifeJacket, IN_SUN)),
    // Dark straps vanish on a black jacket.
    straps: luminance(boat.livery.lifeJacket) < 0.06 ? 0x8c9096 : 0x16171a,
    cap: CAPS[pick % CAPS.length],
    sleeves,
    cuffs: sleeves,
    shorts: 0x20232b,
  };
}

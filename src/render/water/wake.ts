import { CanvasTexture, LinearFilter, Vector2 } from "three";
import type { Boat } from "../../sim/boat";
import type { Quality } from "../frame";

export const WAKE_SPAN = 64;
const WAKE_LIFE = 4;
/** Seconds the broken water straight astern lasts, between the arms. */
const CHURN_LIFE = 2.6;

export function createWakeMask(quality: Quality) {
  const canvas = document.createElement("canvas");
  // Crisp Kelvin V-wake lace at 320px on high quality (repainted at 30 Hz).
  const size = quality === "high" ? 320 : 192;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const texture = new CanvasTexture(canvas);
  texture.flipY = false;
  texture.generateMipmaps = false;
  texture.minFilter = LinearFilter;
  const origin = new Vector2();
  const clocks = new WeakMap<Boat, { sim: number; render: number }>();
  const brush = document.createElement("canvas");
  brush.width = brush.height = 32;
  const paint = brush.getContext("2d")!;
  const edge = paint.createRadialGradient(16, 16, 1, 16, 16, 16);
  edge.addColorStop(0, "white");
  edge.addColorStop(0.55, "rgba(255,255,255,0.65)");
  edge.addColorStop(1, "rgba(255,255,255,0)");
  paint.fillStyle = edge;
  paint.fillRect(0, 0, 32, 32);
  let painted = false;
  let lastPaint = -Infinity;
  let lastOriginX = NaN;
  let lastOriginZ = NaN;
  const WAKE_INTERVAL = 1 / 30;

  function update(boats: readonly Boat[], cameraX: number, cameraZ: number, time: number) {
    const scale = size / WAKE_SPAN;
    const nextX = Math.round(cameraX * scale) / scale - WAKE_SPAN / 2;
    const nextZ = Math.round(cameraZ * scale) / scale - WAKE_SPAN / 2;
    const jumped = Math.abs(nextX - lastOriginX) > 4 || Math.abs(nextZ - lastOriginZ) > 4;
    if (!jumped && time >= lastPaint && time - lastPaint < WAKE_INTERVAL) return;
    lastPaint = time;
    lastOriginX = nextX;
    lastOriginZ = nextZ;
    // Snapping the origin to a texel keeps thin wake crests stable as the camera moves.
    origin.set(nextX, nextZ);
    if (painted) ctx.clearRect(0, 0, size, size);
    const wasPainted = painted;
    painted = false;
    for (const boat of boats) {
      let clock = clocks.get(boat);
      if (clock?.sim !== boat.time) {
        clock = { sim: boat.time, render: time };
        clocks.set(boat, clock);
      }
      for (const point of boat.wake) {
        const age = boat.time - point.time + time - clock.render;
        if (age < 0 || age >= WAKE_LIFE) continue;
        const x = (point.x - origin.x) * scale;
        const z = (-point.z - origin.y) * scale;
        if (x < -40 || x > size + 40 || z < -40 || z > size + 40) continue;
        const heading = Math.atan2(-point.direction.z, point.direction.x);
        // Even a slow boat leaves a trail that shows.
        const energy = Math.min(1, point.power / 2.6) ** 0.7;
        const fade = (1 - age / WAKE_LIFE) ** 0.9 * energy;
        // For each shed crest, spread the two arms at about 19° to the track.
        const spread = 0.20 + age * point.power * 0.34;
        const length = 0.26 + point.power * 0.23 + age * 0.06;
        for (const side of [-1, 1]) {
          ctx.setTransform(scale, 0, 0, scale, x, z);
          ctx.rotate(heading);
          ctx.translate(-0.16 * age, side * spread);
          ctx.rotate(-side * 0.33);
          // An arm that runs across the texels has to cover two or three of them, or it breaks up into beads: paint it
          // wider and thinner instead.
          const arm = 0.14 + age * 0.037;
          const width = Math.max(arm, (quality === "high" ? 2.6 : 1.8) / scale);
          ctx.globalAlpha = Math.min(1, fade * Math.sqrt(arm / width));
          ctx.drawImage(brush, -length / 2, -width / 2, length, width);
        }
        if (age < CHURN_LIFE) {
          ctx.setTransform(scale, 0, 0, scale, x, z);
          ctx.rotate(heading);
          ctx.globalAlpha = 0.46 * fade * (1 - age / CHURN_LIFE);
          // The water her transom drags along, spreading as it settles.
          ctx.drawImage(brush, -length * 0.55, -0.17 - 0.05 * age, length * 1.1, 0.34 + 0.10 * age);
        }
        painted = true;
      }
    }
    ctx.resetTransform();
    if (painted || wasPainted) texture.needsUpdate = true;
  }
  return { texture, origin, update };
}

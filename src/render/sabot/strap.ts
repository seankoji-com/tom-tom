// The hiking strap: flat webbing along the centreline, pulled tight over whatever insteps are under it, so the
// sailors' boots hook under it rather than pass through it. Its vertices are part of the hull's soft geometry
// (./hull.ts) and are moved there, so it costs no draw call of its own.
import { BoxGeometry, Matrix4, Vector3, type BufferAttribute, type BufferGeometry } from "three";

export const STRAP_HALF_WIDTH = 0.021;
const THICKNESS = 0.005;
const SEGMENTS = 26;
/** How far above the line between its fixings the strap can be pushed. */
const MOST_LIFT = 0.13;

/** Height of the straight strap between its two fixings at a fore-and-aft position. */
const lineAt = ([from, to]: StrapEnds, z: number) => from.y + ((to.y - from.y) * (z - from.z)) / (to.z - from.z);

export type StrapEnds = readonly [Vector3, Vector3];

/**
 * Points on top of a boot's forefoot, in the foot joint's frame (+Z toward the toe): measured off the shipped
 * model. The shaft of the boot is left out, as the webbing runs in front of the ankle.
 */
export const INSTEP: readonly Vector3[] = [[0.05, 0.022], [0.07, 0.006], [0.095, -0.006], [0.125, -0.012], [0.155, -0.026]]
  .flatMap(([along, up]) => [-0.027, 0.004, 0.034].map((across) => new Vector3(across, up, along)));

export function buildStrap([from, to]: StrapEnds) {
  const run = to.clone().sub(from);
  return new BoxGeometry(STRAP_HALF_WIDTH * 2, THICKNESS, run.length(), 1, 1, SEGMENTS).applyMatrix4(
    new Matrix4().makeRotationX(-Math.atan2(run.y, run.z)).setPosition(from.clone().add(to).multiplyScalar(0.5)),
  );
}

/** Where the strap has to pass over something: a fore-and-aft position and the least height of its middle there. */
interface Over {
  z: number;
  y: number;
}

/** Moves the strap's vertices within the hull's soft geometry. */
export class Strap {
  /** Heights of the vertices less the straight line's, as built. */
  private readonly rest: Float32Array;
  private readonly position: BufferAttribute;
  private readonly over: Over[] = [];
  private readonly taut: Over[] = [];
  private count = 0;
  private lifted = false;

  constructor(
    geometry: BufferGeometry, private readonly ends: StrapEnds, private readonly start: number, private readonly length: number,
  ) {
    this.position = geometry.getAttribute("position") as BufferAttribute;
    this.rest = new Float32Array(length);
    for (let i = 0; i < length; i++) this.rest[i] = this.position.getY(start + i) - lineAt(ends, this.position.getZ(start + i));
  }

  /** Forgets last frame's boots. */
  clear() {
    this.count = 0;
  }

  /** A point on top of a boot, in the boat's frame: taken into account if the strap runs over it. */
  press(point: Vector3) {
    const [from, to] = this.ends;
    if (Math.abs(point.x) > STRAP_HALF_WIDTH + 0.012 || point.z <= from.z + 0.02 || point.z >= to.z - 0.02) return;
    const line = lineAt(this.ends, point.z);
    const y = Math.min(point.y + THICKNESS / 2 + 0.004, line + MOST_LIFT);
    // Well above the straight strap is a leg or a boot passing over, not one hooked under.
    if (y <= line || point.y > line + MOST_LIFT) return;
    const at = (this.over[this.count] ??= { z: 0, y: 0 });
    at.z = point.z;
    at.y = y;
    this.count++;
  }

  /** Lays the strap taut over the points pressed since `clear`. */
  lay() {
    if (!this.count && !this.lifted) return;
    this.lifted = this.count > 0;
    // Webbing under tension is the upper hull of its fixings and what stands under it.
    const points = this.over.slice(0, this.count).sort((a, b) => a.z - b.z);
    const [from, to] = this.ends;
    const taut = this.taut;
    taut.length = 0;
    for (const point of [from, ...points, to]) {
      while (taut.length > 1) {
        const a = taut[taut.length - 2], b = taut[taut.length - 1];
        if ((b.z - a.z) * (point.y - a.y) - (b.y - a.y) * (point.z - a.z) < 0) break;
        taut.pop();
      }
      taut.push(point);
    }
    for (let i = 0; i < this.length; i++) {
      const v = this.start + i;
      const z = this.position.getZ(v);
      let k = 1;
      while (k < taut.length - 1 && taut[k].z < z) k++;
      const a = taut[k - 1], b = taut[k];
      const t = Math.min(1, Math.max(0, (z - a.z) / Math.max(1e-6, b.z - a.z)));
      this.position.setY(v, a.y + (b.y - a.y) * t + this.rest[i]);
    }
    this.position.clearUpdateRanges();
    this.position.addUpdateRange(this.start * 3, this.length * 3);
    this.position.needsUpdate = true;
  }
}

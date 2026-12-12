// Reading Overpass extracts into local-metre geometry.
import { toLocal } from "./config.mjs";
import { osmInput } from "./inputs.mjs";

/** Reads an archived extract (tools/environment/inputs/), refusing one that fails its checksum. */
export function loadOsm(name) {
  const data = osmInput(name);
  if (data.remark) throw new Error(`osm-${name}.json is incomplete: ${data.remark}`);
  return data;
}

/**
 * A way's geometry as runs of local points. Overpass clips geometry to the bounding box
 * and leaves `null` for nodes outside it, so one way can give several runs.
 */
export function runs(geometry) {
  const out = [];
  let current = [];
  for (const node of geometry ?? []) {
    if (node) {
      const p = toLocal(node.lat, node.lon);
      p.key = node.lat.toFixed(7) + "," + node.lon.toFixed(7);
      current.push(p);
    } else if (current.length) {
      out.push(current);
      current = [];
    }
  }
  if (current.length) out.push(current);
  return out;
}

/** The single run of an unclipped way, or its longest run. */
export function points(element) {
  const all = runs(element.geometry);
  return all.sort((a, b) => b.length - a.length)[0] ?? [];
}

export const isClosed = (pts) => pts.length > 3 && pts[0].key === pts[pts.length - 1].key;

/** Joins way fragments end to end into rings. Fragments cut by the bounding box are closed straight across. */
export function assembleRings(fragments) {
  const pending = fragments.filter((f) => f.length > 1).map((f) => [...f]);
  const rings = [];
  while (pending.length) {
    let ring = pending.pop();
    let grown = true;
    while (grown && ring[0].key !== ring[ring.length - 1].key) {
      grown = false;
      for (let k = 0; k < pending.length; k++) {
        const other = pending[k];
        const tail = ring[ring.length - 1].key;
        const head = ring[0].key;
        if (other[0].key === tail) ring = ring.concat(other.slice(1));
        else if (other[other.length - 1].key === tail) ring = ring.concat(other.slice(0, -1).reverse());
        else if (other[other.length - 1].key === head) ring = other.concat(ring.slice(1));
        else if (other[0].key === head) ring = other.slice(1).reverse().concat(ring);
        else continue;
        pending.splice(k, 1);
        grown = true;
        break;
      }
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

/** All rings (outer and inner) of a way or multipolygon relation, for even-odd filling. */
export function ringsOf(element) {
  if (element.type === "way") return assembleRings(runs(element.geometry));
  if (element.type !== "relation") return [];
  const fragments = [];
  for (const member of element.members ?? []) {
    if (member.type === "way") fragments.push(...runs(member.geometry));
  }
  return assembleRings(fragments);
}

export function area(ring) {
  let sum = 0;
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k];
    const b = ring[(k + 1) % ring.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return sum / 2;
}

export function centroid(ring) {
  let x = 0;
  let z = 0;
  for (const p of ring) {
    x += p.x;
    z += p.z;
  }
  return { x: x / ring.length, z: z / ring.length };
}

/** Smallest enclosing rectangle of a footprint: centre, size (w ≥ d) and the bearing of the long side. */
export function boundingRectangle(ring) {
  const pts = [...ring].sort((a, b) => a.x - b.x || a.z - b.z);
  const cross = (o, a, b) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (const p of pts.reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  let best = null;
  for (let k = 0; k < hull.length; k++) {
    const a = hull[k];
    const b = hull[(k + 1) % hull.length];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < 1e-6) continue;
    const ux = (b.x - a.x) / length;
    const uz = (b.z - a.z) / length;
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of hull) {
      const u = p.x * ux + p.z * uz;
      const v = -p.x * uz + p.z * ux;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const size = (maxU - minU) * (maxV - minV);
    if (best && size >= best.size) continue;
    const cu = (minU + maxU) / 2;
    const cv = (minV + maxV) / 2;
    let w = maxU - minU;
    let d = maxV - minV;
    // Angle of the u axis, measured from +x toward +z (north), in radians.
    let angle = Math.atan2(uz, ux);
    if (d > w) {
      [w, d] = [d, w];
      angle += Math.PI / 2;
    }
    best = { size, x: cu * ux - cv * uz, z: cu * uz + cv * ux, w, d, angle: ((angle % Math.PI) + Math.PI) % Math.PI };
  }
  return best;
}

export function pointInRing(x, z, ring) {
  let inside = false;
  for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
    const a = ring[k];
    const b = ring[j];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

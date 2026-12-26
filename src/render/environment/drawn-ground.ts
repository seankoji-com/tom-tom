// The height of the ground as it is drawn. The map's own heights (EnvironmentData.ground) are what the ground is built
// from, but its mesh runs straight between points metres apart, and along the river a modelled bank stands over it. A tree
// stood on the map's height would be cut through by the one that is seen, or hang above it.
import { Mesh, type Object3D } from "three";

/** Side of a cell of the look-up, metres. */
const CELL = 8;

/** Heights of the ground meshes under `parts` within `reach` of the middle of the course; null where there are none. */
export function drawnGround(parts: readonly Object3D[], reach: number): (x: number, north: number) => number | null {
  // Three corners to a triangle, x, y and scene z.
  const corners: number[] = [];
  const cells = new Map<number, number[]>();
  const key = (i: number, j: number) => (i + 4096) * 8192 + j + 4096;
  const take = (mesh: Mesh) => {
    const { position } = mesh.geometry.attributes, { index } = mesh.geometry;
    const count = index ? index.count : position.count;
    const vertex = (k: number) => (index ? index.getX(k) : k);
    for (let k = 0; k < count; k += 3) {
      const [a, b, c] = [vertex(k), vertex(k + 1), vertex(k + 2)];
      const xs = [position.getX(a), position.getX(b), position.getX(c)], zs = [position.getZ(a), position.getZ(b), position.getZ(c)];
      const west = Math.min(...xs), east = Math.max(...xs), far = Math.min(...zs), near = Math.max(...zs);
      if (west > reach || east < -reach || far > reach || near < -reach) continue;
      const id = corners.length / 9;
      for (const v of [a, b, c]) corners.push(position.getX(v), position.getY(v), position.getZ(v));
      for (let i = Math.floor(Math.max(west, -reach) / CELL); i <= Math.floor(Math.min(east, reach) / CELL); i++) {
        for (let j = Math.floor(Math.max(far, -reach) / CELL); j <= Math.floor(Math.min(near, reach) / CELL); j++) {
          const at = key(i, j), list = cells.get(at);
          if (list) list.push(id);
          else cells.set(at, [id]);
        }
      }
    }
  };
  for (const part of parts) part.traverse((object) => { if (object instanceof Mesh && /^(terrain|shore-strip)/.test(object.name)) take(object); });
  return (x, north) => {
    const z = -north;
    let top = -Infinity;
    for (const id of cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) {
      const o = id * 9;
      const ax = corners[o], az = corners[o + 2], bx = corners[o + 3], bz = corners[o + 5], cx = corners[o + 6], cz = corners[o + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-9) continue;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) continue;
      top = Math.max(top, u * corners[o + 1] + v * corners[o + 4] + (1 - u - v) * corners[o + 7]);
    }
    return top === -Infinity ? null : top;
  };
}

import type { BufferGeometry } from "three";

/**
 * Vertex normals for cloth that is bent afresh every frame: the same normals as BufferGeometry.computeVertexNormals,
 * worked out straight from the arrays. A club fleet has 42 pieces of cloth moving at once, and three's version spends
 * longer copying vectors in and out than doing the sums. Needs an index and plain float positions.
 */
export function clothNormals(geometry: BufferGeometry) {
  const index = geometry.index!.array;
  const p = geometry.attributes.position.array;
  const n = geometry.attributes.normal.array;
  n.fill(0);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
    const ux = p[c] - p[b], uy = p[c + 1] - p[b + 1], uz = p[c + 2] - p[b + 2];
    const vx = p[a] - p[b], vy = p[a + 1] - p[b + 1], vz = p[a + 2] - p[b + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    n[a] += x; n[a + 1] += y; n[a + 2] += z;
    n[b] += x; n[b + 1] += y; n[b + 2] += z;
    n[c] += x; n[c + 1] += y; n[c + 2] += z;
  }
  for (let i = 0; i < n.length; i += 3) {
    const length = Math.sqrt(n[i] * n[i] + n[i + 1] * n[i + 1] + n[i + 2] * n[i + 2]) || 1;
    n[i] /= length;
    n[i + 1] /= length;
    n[i + 2] /= length;
  }
  geometry.attributes.normal.needsUpdate = true;
}

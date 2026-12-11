// Raster helpers for the bake: a north-up grid in local metres, polygon and line painting,
// flood fill and an exact Euclidean distance transform.

export class Grid {
  /** Cell (i, j) covers x ∈ west + i·cell …, z ∈ south + j·cell …; j grows northward. */
  constructor(extent, cell, Type = Uint8Array) {
    this.west = extent.west;
    this.south = extent.south;
    this.cell = cell;
    this.width = Math.round((extent.east - extent.west) / cell);
    this.height = Math.round((extent.north - extent.south) / cell);
    this.data = new Type(this.width * this.height);
  }
  col(x) {
    return Math.floor((x - this.west) / this.cell);
  }
  row(z) {
    return Math.floor((z - this.south) / this.cell);
  }
  inside(i, j) {
    return i >= 0 && j >= 0 && i < this.width && j < this.height;
  }
  /** Nearest-cell lookup; `outside` is returned beyond the grid. */
  at(x, z, outside = 0) {
    const i = this.col(x);
    const j = this.row(z);
    return this.inside(i, j) ? this.data[j * this.width + i] : outside;
  }
  /** Bilinear lookup at cell centres, clamped at the edges. */
  sample(x, z) {
    const fx = Math.min(this.width - 1.001, Math.max(0, (x - this.west) / this.cell - 0.5));
    const fz = Math.min(this.height - 1.001, Math.max(0, (z - this.south) / this.cell - 0.5));
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const d = this.data;
    const o = j * this.width + i;
    return (
      d[o] * (1 - tx) * (1 - tz) + d[o + 1] * tx * (1 - tz) + d[o + this.width] * (1 - tx) * tz + d[o + this.width + 1] * tx * tz
    );
  }
  set(i, j, value) {
    if (this.inside(i, j)) this.data[j * this.width + i] = value;
  }
  /** 8-connected line between two points in metres (blocks a 4-connected flood fill). */
  line(a, b, value) {
    let i0 = this.col(a.x);
    let j0 = this.row(a.z);
    const i1 = this.col(b.x);
    const j1 = this.row(b.z);
    const di = Math.abs(i1 - i0);
    const dj = Math.abs(j1 - j0);
    if (di + dj > 4 * (this.width + this.height)) return;
    const si = i0 < i1 ? 1 : -1;
    const sj = j0 < j1 ? 1 : -1;
    let error = di - dj;
    for (;;) {
      this.set(i0, j0, value);
      if (i0 === i1 && j0 === j1) break;
      const twice = 2 * error;
      if (twice > -dj) {
        error -= dj;
        i0 += si;
      }
      if (twice < di) {
        error += di;
        j0 += sj;
      }
    }
  }
  polyline(points, value) {
    for (let k = 1; k < points.length; k++) this.line(points[k - 1], points[k], value);
  }
  /** Stamps discs along a polyline: a road or path of the given width. */
  stroke(points, width, value) {
    const radius = width / 2;
    const reach = Math.ceil(radius / this.cell);
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1];
      const b = points[k];
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / this.cell));
      for (let s = 0; s <= steps; s++) {
        const x = a.x + ((b.x - a.x) * s) / steps;
        const z = a.z + ((b.z - a.z) * s) / steps;
        const ci = this.col(x);
        const cj = this.row(z);
        for (let j = cj - reach; j <= cj + reach; j++) {
          for (let i = ci - reach; i <= ci + reach; i++) {
            if (Math.hypot(i - ci, j - cj) * this.cell <= radius) this.set(i, j, value);
          }
        }
      }
    }
  }
  /** Even-odd scanline fill of one or more rings (holes are just more rings). */
  fill(rings, value) {
    let low = Infinity;
    let high = -Infinity;
    for (const ring of rings) {
      for (const p of ring) {
        low = Math.min(low, p.z);
        high = Math.max(high, p.z);
      }
    }
    const j0 = Math.max(0, this.row(low));
    const j1 = Math.min(this.height - 1, this.row(high));
    const crossings = [];
    for (let j = j0; j <= j1; j++) {
      const z = this.south + (j + 0.5) * this.cell;
      crossings.length = 0;
      for (const ring of rings) {
        for (let k = 0; k < ring.length; k++) {
          const a = ring[k];
          const b = ring[(k + 1) % ring.length];
          if (a.z <= z === b.z <= z) continue;
          crossings.push(a.x + ((z - a.z) / (b.z - a.z)) * (b.x - a.x));
        }
      }
      crossings.sort((p, q) => p - q);
      for (let k = 0; k + 1 < crossings.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((crossings[k] - this.west) / this.cell - 0.5));
        const i1 = Math.min(this.width - 1, Math.floor((crossings[k + 1] - this.west) / this.cell - 0.5));
        for (let i = i0; i <= i1; i++) this.data[j * this.width + i] = value;
      }
    }
  }
}

/** 4-connected flood fill from seed cells over cells where `open(index)` is true. Returns a 0/1 mask. */
export function flood(grid, seeds, open) {
  const { width, height } = grid;
  const mask = new Uint8Array(width * height);
  const stack = [];
  for (const [i, j] of seeds) {
    if (grid.inside(i, j) && open(j * width + i)) {
      mask[j * width + i] = 1;
      stack.push(j * width + i);
    }
  }
  while (stack.length) {
    const index = stack.pop();
    const i = index % width;
    const j = (index - i) / width;
    if (i > 0 && !mask[index - 1] && open(index - 1)) (mask[index - 1] = 1), stack.push(index - 1);
    if (i < width - 1 && !mask[index + 1] && open(index + 1)) (mask[index + 1] = 1), stack.push(index + 1);
    if (j > 0 && !mask[index - width] && open(index - width)) (mask[index - width] = 1), stack.push(index - width);
    if (j < height - 1 && !mask[index + width] && open(index + width)) (mask[index + width] = 1), stack.push(index + width);
  }
  return mask;
}

/** Exact squared distance (in cells) from every cell to the nearest cell where `target[index]` is set. */
export function distanceTransform(target, width, height) {
  const INF = 1e20;
  const out = new Float64Array(width * height);
  for (let k = 0; k < out.length; k++) out[k] = target[k] ? 0 : INF;
  const size = Math.max(width, height);
  const f = new Float64Array(size);
  const d = new Float64Array(size);
  const v = new Int32Array(size);
  const z = new Float64Array(size + 1);
  function pass(n) {
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s;
      do {
        const p = v[k];
        s = (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p);
      } while (s <= z[k] && --k >= 0);
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      const p = v[k];
      d[q] = (q - p) * (q - p) + f[p];
    }
  }
  for (let i = 0; i < width; i++) {
    for (let j = 0; j < height; j++) f[j] = out[j * width + i];
    pass(height);
    for (let j = 0; j < height; j++) out[j * width + i] = d[j];
  }
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) f[i] = out[j * width + i];
    pass(width);
    for (let i = 0; i < width; i++) out[j * width + i] = d[i];
  }
  return out;
}

/** In-place 3×3 binomial blur on a Float32Array grid. */
export function blur(data, width, height, passes = 1) {
  const temp = new Float32Array(data.length);
  for (let pass = 0; pass < passes; pass++) {
    for (let j = 0; j < height; j++) {
      for (let i = 0; i < width; i++) {
        const left = data[j * width + Math.max(0, i - 1)];
        const right = data[j * width + Math.min(width - 1, i + 1)];
        temp[j * width + i] = 0.25 * left + 0.5 * data[j * width + i] + 0.25 * right;
      }
    }
    for (let j = 0; j < height; j++) {
      for (let i = 0; i < width; i++) {
        const down = temp[Math.max(0, j - 1) * width + i];
        const up = temp[Math.min(height - 1, j + 1) * width + i];
        data[j * width + i] = 0.25 * down + 0.5 * temp[j * width + i] + 0.25 * up;
      }
    }
  }
  return data;
}

/** Deterministic random numbers so a rebake from the same data gives the same files. */
export function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth value noise in [0, 1], for patchy species mixes. */
export function valueNoise(x, z, scale, seed = 0) {
  const fx = x / scale;
  const fz = z / scale;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = fx - ix;
  const tz = fz - iz;
  const sx = tx * tx * (3 - 2 * tx);
  const sz = tz * tz * (3 - 2 * tz);
  const h = (a, b) => {
    const s = Math.sin(a * 127.1 + b * 311.7 + seed * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };
  return (
    h(ix, iz) * (1 - sx) * (1 - sz) + h(ix + 1, iz) * sx * (1 - sz) + h(ix, iz + 1) * (1 - sx) * sz + h(ix + 1, iz + 1) * sx * sz
  );
}

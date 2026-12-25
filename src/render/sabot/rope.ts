// Ropes that move every frame (mainsheet, bridle). One mesh holds several runs;
// each run is a tube whose centreline is rewritten per frame, with no allocation.
import {
  BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, MeshStandardMaterial, Sphere, Vector3, type Texture,
} from "three";

export interface RopeRun {
  segments: number;
  radius: number;
}

interface Layout extends RopeRun {
  /** First ring-centre index and first vertex index of this run. */
  centre: number;
  vertex: number;
}

export class Ropes {
  readonly mesh: Mesh;
  private readonly geometry = new BufferGeometry();
  private readonly runs: Layout[] = [];
  private readonly centres: Float32Array;
  private readonly position: Float32Array;
  private readonly normal: Float32Array;
  private readonly ring: number;
  private readonly cos: Float32Array;
  private readonly sin: Float32Array;

  constructor(runs: RopeRun[], radial: number, texture: Texture) {
    this.ring = radial + 1; // one extra vertex closes the texture seam
    this.cos = new Float32Array(this.ring);
    this.sin = new Float32Array(this.ring);
    for (let r = 0; r < this.ring; r++) {
      this.cos[r] = Math.cos((r / radial) * Math.PI * 2);
      this.sin[r] = Math.sin((r / radial) * Math.PI * 2);
    }
    let centre = 0;
    let vertex = 0;
    const index: number[] = [];
    const uv: number[] = [];
    for (const run of runs) {
      this.runs.push({ ...run, centre, vertex });
      for (let s = 0; s <= run.segments; s++) {
        for (let r = 0; r < this.ring; r++) uv.push(r / radial, s * 1.5);
      }
      for (let s = 0; s < run.segments; s++) {
        for (let r = 0; r < radial; r++) {
          const a = vertex + s * this.ring + r;
          const b = a + this.ring;
          // Counter-clockwise seen from outside, so front faces point along the outward normals.
          index.push(a, a + 1, b, a + 1, b + 1, b);
        }
      }
      centre += run.segments + 1;
      vertex += (run.segments + 1) * this.ring;
    }
    this.centres = new Float32Array(centre * 3);
    this.position = new Float32Array(vertex * 3);
    this.normal = new Float32Array(vertex * 3);
    const position = new BufferAttribute(this.position, 3);
    const normal = new BufferAttribute(this.normal, 3);
    position.setUsage(DynamicDrawUsage);
    normal.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("position", position);
    this.geometry.setAttribute("normal", normal);
    this.geometry.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
    this.geometry.setIndex(index);
    this.geometry.boundingSphere = new Sphere(new Vector3(0, 0.5, 0.4), 3);
    this.mesh = new Mesh(this.geometry, new MeshStandardMaterial({ map: texture, roughness: 0.85 }));
    // A 6 mm line is sub-texel in the shadow map; skipping its shadow pass saves one draw per boat.
    this.mesh.castShadow = false;
  }

  /**
   * Lays a run from a to b. `sag` is how far the middle hangs below the straight line,
   * in metres, so 0 gives a taut rope. `sway` pushes the belly sideways (x, z).
   */
  hang(run: number, a: Vector3, b: Vector3, sag = 0, swayX = 0, swayZ = 0) {
    const { segments, centre } = this.runs[run];
    const c = this.centres;
    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      const belly = 4 * t * (1 - t);
      const k = (centre + s) * 3;
      c[k] = a.x + (b.x - a.x) * t + swayX * belly;
      c[k + 1] = a.y + (b.y - a.y) * t - sag * belly;
      c[k + 2] = a.z + (b.z - a.z) * t + swayZ * belly;
    }
  }

  /**
   * Lays a slack run from a to b as it falls: leaving a toward `by` and coming into b from there, without a corner.
   */
  drape(run: number, a: Vector3, by: Vector3, b: Vector3) {
    const { segments, centre } = this.runs[run];
    const c = this.centres;
    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      const from = (1 - t) * (1 - t), pull = 2 * t * (1 - t), to = t * t;
      const k = (centre + s) * 3;
      c[k] = a.x * from + by.x * pull + b.x * to;
      c[k + 1] = a.y * from + by.y * pull + b.y * to;
      c[k + 2] = a.z * from + by.z * pull + b.z * to;
    }
  }

  /** Rebuilds the tubes from the centrelines set by hang(). */
  commit() {
    const { centres: c, position, normal, ring, cos, sin } = this;
    for (const run of this.runs) {
      let o = run.vertex * 3;
      for (let s = 0; s <= run.segments; s++) {
        const k = (run.centre + s) * 3;
        const k0 = (run.centre + Math.max(0, s - 1)) * 3;
        const k1 = (run.centre + Math.min(run.segments, s + 1)) * 3;
        let tx = c[k1] - c[k0];
        let ty = c[k1 + 1] - c[k0 + 1];
        let tz = c[k1 + 2] - c[k0 + 2];
        const tl = Math.hypot(tx, ty, tz) || 1;
        tx /= tl;
        ty /= tl;
        tz /= tl;
        // Any vector not along the rope will do as a reference for the ring's frame.
        const steep = Math.abs(ty) > 0.9;
        const rx = steep ? 1 : 0;
        const ry = steep ? 0 : 1;
        let ax = ty * 0 - tz * ry;
        let ay = tz * rx - tx * 0;
        let az = tx * ry - ty * rx;
        const al = Math.hypot(ax, ay, az) || 1;
        ax /= al;
        ay /= al;
        az /= al;
        const bx = ty * az - tz * ay;
        const by = tz * ax - tx * az;
        const bz = tx * ay - ty * ax;
        for (let r = 0; r < ring; r++) {
          const nx = ax * cos[r] + bx * sin[r];
          const ny = ay * cos[r] + by * sin[r];
          const nz = az * cos[r] + bz * sin[r];
          normal[o] = nx;
          normal[o + 1] = ny;
          normal[o + 2] = nz;
          position[o] = c[k] + nx * run.radius;
          position[o + 1] = c[k + 1] + ny * run.radius;
          position[o + 2] = c[k + 2] + nz * run.radius;
          o += 3;
        }
      }
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.normal.needsUpdate = true;
  }

  dispose() {
    this.geometry.dispose();
    (this.mesh.material as MeshStandardMaterial).dispose();
  }
}

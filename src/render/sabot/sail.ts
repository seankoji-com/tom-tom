// Sail cloth: a deforming grid that fills to leeward, twists, luffs and flogs,
// plus the red and green telltales. All positions are in the boom pivot's frame
// (+Z along the boom from the mast, +Y up), so the sail swings with the boom.
import { asShown } from "../picture";
import {
  BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  Sphere, Vector3, type Texture,
} from "three";
import type { Boat } from "../../sim/boat";
import { clothNormals } from "../cloth-normals";
import { ease, SAIL, sailChord } from "./dims";

export type TelltaleMode = "sim" | "rigid" | "none";

export interface SailOptions {
  study?: boolean;
  texture: Texture;
  opaqueNumbers?: boolean;
  /** A rival's sail: thinned where it stands between the camera and the player's boat. */
  rival?: boolean;
  /** Creases, weave and the far side's ink showing through; left out on low quality. */
  creases?: boolean;
  /** Columns along the chord and rows up the luff. */
  columns: number;
  rows: number;
  telltales: TelltaleMode;
}

/**
 * Where the player's boat is in the camera's frame; at the camera until it is drawn. A rival's sail nearer than
 * that, and over it on the screen, stands between the camera and the player, and is thinned out.
 */
export const sailFocus = { value: new Vector3() };

/** Sailcloth: nearly opaque, glowing where the sun is behind it, creased along the lines its load runs. */
export function sailMaterial(
  texture: Texture, showThrough = 0.13, study = false, load = { value: 0.6 }, rival = false, creases = true,
) {
  const material = new MeshStandardMaterial({
    map: texture,
    side: DoubleSide,
    transparent: true,
    color: 0xe8e8e8,
    roughness: study ? .46 : 0.62,
    metalness: 0,
  });
  // Keep front/back winding available to the shader. Three flips the winding
  // on its second transparent pass, making both sides appear front-facing.
  // One pass is also half the drawing, and saves three working the program out afresh for each pass, every frame. The
  // cloth writes depth and hardly ever overlaps itself, so the order of its two sides does not show.
  material.forceSinglePass = true;
  const ink = (texture.userData.ink as Texture | undefined) ?? null;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.sailInk = { value: ink };
    shader.uniforms.showThrough = { value: showThrough };
    shader.uniforms.sailLoad = load;
    shader.uniforms.sailFocus = sailFocus;
    shader.fragmentShader = "uniform sampler2D sailInk;\nuniform float showThrough;\nuniform float sailLoad;\nuniform vec3 sailFocus;\n"
      + shader.fragmentShader;
    if (ink) {
      // The front face of the mesh is the one seen from port, whose ink is on the right half of the sheet.
      shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `
        #include <map_fragment>
        {
          vec2 dx = dFdx(vMapUv) * vec2(.5, 1.), dy = dFdy(vMapUv) * vec2(.5, 1.);
          vec2 starboard = vec2(vMapUv.x * .5, vMapUv.y), port = starboard + vec2(.5, 0.);
          vec4 near = textureGrad(sailInk, gl_FrontFacing ? port : starboard, dx, dy);
          ${creases ? `
          if (vViewPosition.z < 18.0) {
            vec4 far = textureGrad(sailInk, gl_FrontFacing ? starboard : port, dx, dy);
            diffuseColor.rgb = mix(diffuseColor.rgb, far.rgb, far.a * showThrough);
          }` : ""}
          diffuseColor.rgb = mix(diffuseColor.rgb, near.rgb * diffuse, near.a * .96);
        }`);
    }
    // Creases: a fan out of the clew and another from the tack as the cloth is pulled, soft wrinkles up the luff
    // when it is not; then the weave. Each fades before it gets finer than a pixel.
    if (creases) shader.fragmentShader = shader.fragmentShader.replace("#include <normal_fragment_maps>", `
      #include <normal_fragment_maps>
      if (vViewPosition.z < 13.0) {
        vec2 at = vec2((1.0 - vMapUv.x) * ${SAIL.texW}, vMapUv.y * ${SAIL.texH.toFixed(2)});
        vec2 fromClew = at - vec2(${SAIL.foot}, .03);
        float radius = length(fromClew);
        float fan = atan(fromClew.y, fromClew.x) * 46.0 + sin(radius * 7.0);
        float clew = sin(fan) * exp(-radius * 1.6) * (1.0 - smoothstep(0.4, 2.8, fwidth(fan))) * (.35 + .65 * sailLoad);
        float round_ = atan(at.y - .04, at.x + .02) * 30.0 + sin(length(at) * 9.0);
        float tack = sin(round_) * exp(-length(at) * 2.4) * (1.0 - smoothstep(0.4, 2.8, fwidth(round_)));
        float up = at.y * 38.0 - at.x * 17.0 + 2.0 * sin(at.y * 6.0);
        float luff = sin(up) * exp(-at.x * 6.0) * (1.0 - smoothstep(0.4, 2.8, fwidth(up))) * (1.0 - .7 * sailLoad);
        float warp = dot(at, vec2(520.0, 205.0)) + 3.0 * sin(at.y * 30.0);
        float weave = sin(warp) * (1.0 - smoothstep(.4, 2.8, fwidth(warp)));
        float rumple = sin(at.x * 9.0 + sin(at.y * 5.0) * 2.0) * sin(at.y * 7.0 - at.x * 3.0);
        vec3 across = cross(dFdy(-vViewPosition), normal);
        vec3 along = cross(normal, dFdx(-vViewPosition));
        vec3 tangent = across * dFdx(vMapUv.x) + along * dFdy(vMapUv.x);
        tangent *= inversesqrt(max(dot(tangent, tangent), 1e-16));
        vec3 bitangent = cross(normal, tangent);
        normal = normalize(normal + tangent * (.03 * weave + .07 * rumple + .08 * tack + .1 * luff) + bitangent * (.13 * clew + .06 * tack));
      }`);
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_fragment_end>",
      `#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
        for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
          float through = saturate( dot( - normal, directionalLights[ i ].direction ) );
          vec3 glowTint = vec3( 1.08, 0.98, 0.84 );
          reflectedLight.directDiffuse += 0.7 * through * glowTint * directionalLights[ i ].color * BRDF_Lambert( material.diffuseColor );
        }
      #endif`,
    );
    if (rival) {
      shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", `
        if (sailFocus.z < 0.0) {
          float nearer = 1.0 - smoothstep(-sailFocus.z - 3.0, -sailFocus.z - .8, vViewPosition.z);
          vec2 apart = -vViewPosition.xy / vViewPosition.z - sailFocus.xy / -sailFocus.z;
          diffuseColor.a *= 1.0 - .8 * nearer * (1.0 - smoothstep(.16, .42, length(apart * vec2(1.0, .7))));
        }
        #include <opaque_fragment>`);
    }
  };
  material.customProgramCacheKey = () => "sabot-sail" + (ink ? "-ink" : "") + (rival ? "-rival" : "") + (creases ? "" : "-plain");
  return material;
}

/** Height fraction over which the cloth goes from the boom's groove to its full belly (about 20 cm). */
const FOOT_SHELF = 0.07;

const TELL_NODES = 6;
const TELL_SEGMENT = 0.092;
const TELL_HALF_WIDTH = 0.039;
/** Telltale positions as (chord fraction, height fraction). */
const TELL_SPOTS: [number, number][] = [[0.3, 0.28], [0.34, 0.7]];

interface Telltale {
  column: number;
  row: number;
  /** −1 = port face (red), 1 = starboard face (green). */
  face: number;
  droop: number;
  flutter: number;
  phase: number;
}

export class Sail {
  readonly mesh: Mesh<BufferGeometry, MeshStandardMaterial>;
  readonly telltaleMesh: Mesh | null = null;
  private readonly geometry = new BufferGeometry();
  private readonly position: Float32Array;
  private readonly columns: number;
  private readonly rows: number;
  // Per-column and per-row shape tables.
  private readonly us: Float32Array;
  private readonly camber: Float32Array;
  private readonly luffEnvelope: Float32Array;
  private readonly flogEnvelope: Float32Array;
  private readonly chords: Float32Array;
  private readonly depth: Float32Array;
  // Smoothed state.
  private side = 0;
  private fill = 0.5;
  private flat = 0;
  private snap = 0;
  private tack = 0;
  private luffing = 0;
  private flogging = 0;
  private readonly telltales: Telltale[] = [];
  private readonly mode: TelltaleMode;
  private readonly yarnScale: number;
  private tellPosition: Float32Array | null = null;
  /** How hard the cloth is working, 0 to 1, for its creases. */
  private readonly load = { value: 0.6 };

  constructor(options: SailOptions) {
    const { columns, rows } = options;
    this.columns = columns;
    this.rows = rows;
    this.mode = options.telltales;
    this.yarnScale = options.study ? .62 : 1;
    const count = (columns + 1) * (rows + 1);
    this.position = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    this.us = new Float32Array(columns + 1);
    this.camber = new Float32Array(columns + 1);
    this.luffEnvelope = new Float32Array(columns + 1);
    this.flogEnvelope = new Float32Array(columns + 1);
    this.chords = new Float32Array(rows + 1);
    this.depth = new Float32Array(rows + 1);
    for (let i = 0; i <= columns; i++) {
      // Slightly closer spacing near the luff, where the cloth curves and luffs most.
      const u = (i / columns) ** 1.15;
      this.us[i] = u;
      this.camber[i] = Math.sin(Math.PI * u ** 0.72); // deepest about 40% back from the luff
      this.luffEnvelope[i] = Math.sin(Math.PI * Math.min(1, u / 0.6)) * (1 - 0.5 * u);
      this.flogEnvelope[i] = u ** 1.2;
    }
    for (let j = 0; j <= rows; j++) {
      const v = j / rows;
      this.chords[j] = sailChord(v);
      // The foot's bolt rope is held straight in the boom's groove, but the soft panel above it is free to
      // belly out: the cloth leaves the boom on the centreline and is already near full depth a hand's width up.
      const shelf = Math.min(1, v / FOOT_SHELF);
      this.depth[j] = Math.sin(Math.PI * Math.min(1, 0.2 + 0.8 * v)) ** 0.5 * (1 - (1 - shelf) ** 2);
      for (let i = 0; i <= columns; i++) {
        const k = (j * (columns + 1) + i) * 2;
        uv[k] = 1 - (this.us[i] * this.chords[j]) / SAIL.texW;
        uv[k + 1] = (v * SAIL.luff) / SAIL.texH;
      }
    }
    const index: number[] = [];
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < columns; i++) {
        const a = j * (columns + 1) + i;
        const b = a + columns + 1;
        index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const position = new BufferAttribute(this.position, 3);
    position.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("position", position);
    this.geometry.setAttribute("uv", new BufferAttribute(uv, 2));
    const normal = new BufferAttribute(new Float32Array(count * 3), 3);
    normal.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("normal", normal);
    this.geometry.setIndex(index);
    // Fixed, generous bounds: cheaper than recomputing them every frame.
    this.geometry.boundingSphere = new Sphere(new Vector3(0, SAIL.tackY + SAIL.luff / 2, SAIL.foot / 2), 2.4);
    this.mesh = new Mesh(this.geometry,
      sailMaterial(options.texture, options.opaqueNumbers ? 0 : 0.13, options.study, this.load, options.rival, options.creases));
    this.mesh.castShadow = true;
    this.mesh.renderOrder = 5;

    if (this.mode !== "none") {
      for (const [u, v] of TELL_SPOTS) {
        const column = Math.min(columns - 1, Math.round(u ** (1 / 1.15) * columns));
        const row = Math.round((options.study && v > .5 ? .79 : v) * rows);
        for (const face of [-1, 1]) {
          this.telltales.push({ column, row, face, droop: 0.06, flutter: 0.1, phase: this.telltales.length * 1.7 });
        }
      }
      const verts = this.telltales.length * TELL_NODES * 2;
      this.tellPosition = new Float32Array(verts * 3);
      const colour = new Float32Array(verts * 3);
      const tellIndex: number[] = [];
      this.telltales.forEach((tell, t) => {
        const rgb = tell.face < 0 ? [1, 0.012, 0.03] : [0, 0.56, 0.22];
        for (let n = 0; n < TELL_NODES * 2; n++) colour.set(rgb, (t * TELL_NODES * 2 + n) * 3);
        for (let n = 0; n < TELL_NODES - 1; n++) {
          const a = t * TELL_NODES * 2 + n * 2;
          tellIndex.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      });
      const tellGeometry = new BufferGeometry();
      const tellAttribute = new BufferAttribute(this.tellPosition, 3);
      tellAttribute.setUsage(DynamicDrawUsage);
      tellGeometry.setAttribute("position", tellAttribute);
      tellGeometry.setAttribute("color", new BufferAttribute(colour, 3));
      tellGeometry.setIndex(tellIndex);
      tellGeometry.boundingSphere = this.geometry.boundingSphere;
      this.telltaleMesh = new Mesh(tellGeometry, asShown(new MeshBasicMaterial({ vertexColors: true, side: DoubleSide })));
    }
  }

  /** Nearest point on the live cloth, in world space. Fractions run from
   * mast to leech and from foot to head, as for the telltales. */
  pointAt(u: number, v: number, out: Vector3) {
    const column = Math.round(u ** (1 / 1.15) * this.columns);
    const row = Math.round(v * this.rows);
    return out.fromArray(this.position, (row * (this.columns + 1) + column) * 3)
      .applyMatrix4(this.mesh.matrixWorld);
  }

  update(boat: Boat, time: number, dt: number) {
    const state = boat.trimState;
    const drawing = state === "drawing" || state === "tight";
    // Leeward is the side the boom is on; the cloth passes through flat as the boom crosses.
    const leeward = Math.min(1, Math.max(-1, boat.boom / 0.12));
    this.side = ease(this.side, leeward * (state === "into wind" ? 0.3 : 1), 7, dt);
    const fillTarget = drawing
      ? Math.min(1, 0.25 + 0.6 * boat.drive + 0.5 * boat.sheetLoad)
      : state === "flapping" ? 0.16 : 0.06;
    this.fill = ease(this.fill, fillTarget, 4.5, dt);
    this.flat = ease(this.flat, state === "tight" ? 1 : 0, 4, dt);
    this.luffing = ease(this.luffing, state === "into wind" ? 1 : 0, 5, dt);
    this.flogging = ease(this.flogging, state === "flapping" ? 1 : 0, 5, dt);

    // The battens pop through once as the boom crosses. Each panel takes
    // slightly longer to fill than the one beneath it.
    const tack = Math.abs(boat.boom) > 0.1 ? Math.sign(boat.boom) : this.tack;
    if (this.tack && tack !== this.tack) this.snap = 1;
    this.tack = tack;
    this.snap *= Math.exp(-3.2 * dt);
    this.load.value = Math.min(1, Math.max(this.flat, this.fill * 0.6 + boat.sheetLoad * 0.6));
    const breeze = boat.wind / 9;
    const depthScale = (0.032 + 0.151 * this.fill) * (1 - 0.5 * this.flat);
    // The leech opens (twists off) as the sheet is eased, and stands up straight when overtrimmed.
    const twist = this.side * (0.05 + (0.17 * this.fill + 0.16 * boat.sheet) * (1 - 0.7 * this.flat));
    const luffAmp = (this.luffing * 0.12 + this.flogging * 0.065) * breeze;
    const flogAmp = (this.flogging * 0.15 + this.luffing * 0.095) * breeze;
    // A moving pocket of pressure, not a rigid scaling of the whole rig.
    // The phases depend on position so a fleet doesn't breathe in unison.
    const puff = time * 2.15 + 0.13 * boat.x + 0.18 * boat.z;
    const load = this.fill * (1 - 0.76 * this.flat) * Math.min(1, breeze);
    const ripple = load * (0.005 + boat.sheet * 0.012);
    const t1 = time * 15;
    const t2 = time * 4.3;
    const t3 = time * 11.5;
    const t4 = time * 19;
    const { position, columns, rows, us, camber, luffEnvelope, flogEnvelope, chords, depth } = this;
    let k = 0;
    for (let j = 0; j <= rows; j++) {
      const v = j / rows;
      const chord = chords[j];
      const swell = 0.22 * Math.sin(puff - 3.7 * v) + 0.085 * Math.sin(1.73 * puff - 5.3 * v);
      const refill = this.snap * Math.sin(5.8 * (1 - this.snap) - 1.7 * v);
      const belly = this.side * chord * depthScale * depth[j] * (1 + load * swell + 0.54 * refill);
      const angle = twist * v ** 1.3;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      // The foot is held in the boom's groove, so the flutter builds from nothing there.
      const free = Math.min(1, v / 0.15);
      const luffRow = luffAmp * free * (0.7 + 0.3 * Math.sin(t2 + 11 * v));
      const flogRow = flogAmp * free;
      const y = SAIL.tackY + v * SAIL.luff;
      for (let i = 0; i <= columns; i++) {
        const along = us[i] * chord;
        // Confine travelling folds to the panel, leaving the foot and mast fixed.
        let x = camber[i] * (belly + ripple * depth[j] * us[i] * Math.sin(t3 - 10 * us[i] - 4 * v));
        if (luffRow > 1e-4) x += luffRow * luffEnvelope[i] * Math.sin(t1 - 9 * along + 5.3 * v);
        if (flogRow > 1e-4) {
          x += flogRow * flogEnvelope[i] * (Math.sin(t3 - 6.5 * along + 3.1 * v) + 0.45 * Math.sin(t4 - 13 * along - 4 * v));
        }
        position[k] = x * cos + along * sin;
        position[k + 1] = y;
        position[k + 2] = SAIL.z0 - x * sin + along * cos;
        k += 3;
      }
    }
    this.geometry.attributes.position.needsUpdate = true;
    clothNormals(this.geometry);
    if (this.tellPosition) this.updateTelltales(state, time, dt);
  }

  private updateTelltales(state: Boat["trimState"], time: number, dt: number) {
    const out = this.tellPosition!;
    const position = this.position;
    const normal = this.geometry.attributes.normal.array as Float32Array;
    const stride = this.columns + 1;
    const lee = this.side >= 0 ? 1 : -1;
    this.telltales.forEach((tell, t) => {
      // Windward telltale lifts when the sail is eased too far or pinched; leeward one stalls when overtrimmed.
      let droop = 0.06;
      let flutter = 0.1;
      if (this.mode === "sim") {
        const leeward = tell.face === lee;
        if (state === "tight") [droop, flutter] = leeward ? [1.15, 0.5] : [0.06, 0.12];
        else if (state === "flapping") [droop, flutter] = leeward ? [0.3, 0.3] : [-0.8, 0.65];
        else if (state === "into wind") [droop, flutter] = [0.95, 0.7];
        tell.droop = ease(tell.droop, droop, 5, dt);
        tell.flutter = ease(tell.flutter, flutter, 5, dt);
      } else {
        tell.droop = droop;
        tell.flutter = 0;
      }
      const a = (tell.row * stride + tell.column) * 3;
      const b = a + 3;
      // Chord direction and surface normal where the telltale is stuck on.
      let tx = position[b] - position[a];
      let ty = position[b + 1] - position[a + 1];
      let tz = position[b + 2] - position[a + 2];
      const length = Math.hypot(tx, ty, tz) || 1;
      tx /= length;
      ty /= length;
      tz /= length;
      // The sail normal's sign depends on winding; force it out through this telltale's face.
      const outward = tell.face * Math.sign(normal[a] || 1);
      const nx = normal[a] * outward;
      const nz = normal[a + 2] * outward;
      let px = position[a] + nx * 0.012;
      // Stagger the two faces so the yarns don't merge when seen through the cloth.
      let py = position[a + 1] + tell.face * 0.085;
      let pz = position[a + 2] + nz * 0.012;
      let o = t * TELL_NODES * 6;
      for (let n = 0; n < TELL_NODES; n++) {
        const wave = tell.flutter * Math.sin(time * 17 + tell.phase - n * 1.15) * (n / (TELL_NODES - 1));
        const angle = tell.droop + wave;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        // Direction of this segment: streaming aft along the chord, tipped down by the droop angle.
        const dx = tx * cos;
        const dy = ty * cos - sin;
        const dz = tz * cos;
        // Ribbon width lies in the sail's surface, square to the yarn.
        const width = TELL_HALF_WIDTH * this.yarnScale;
        const wx = -sin * tx * width;
        const wy = cos * width;
        const wz = -sin * tz * width;
        const sway = wave * 0.012 * n;
        out[o] = px + wx + nx * sway;
        out[o + 1] = py + wy;
        out[o + 2] = pz + wz + nz * sway;
        out[o + 3] = px - wx + nx * sway;
        out[o + 4] = py - wy;
        out[o + 5] = pz - wz + nz * sway;
        o += 6;
        px += dx * TELL_SEGMENT * this.yarnScale;
        py += dy * TELL_SEGMENT * this.yarnScale;
        pz += dz * TELL_SEGMENT * this.yarnScale;
      }
    });
    this.telltaleMesh!.geometry.attributes.position.needsUpdate = true;
  }

  dispose() {
    this.geometry.dispose();
    (this.mesh.material as MeshStandardMaterial).dispose();
    if (this.telltaleMesh) {
      this.telltaleMesh.geometry.dispose();
      (this.telltaleMesh.material as MeshBasicMaterial).dispose();
    }
  }
}

import { hullWaveGLSL, HULLS } from "./hull-wave";
import { RIDGE, washGLSL } from "./wash";
import { BufferAttribute, BufferGeometry, Float32BufferAttribute, Vector3, Vector4 } from "three";
import { radians, unit } from "../../sim/math";
import { windToward, type Quality } from "../frame";

// Wavelength (m), amplitude (m), propagation offset (degrees), initial phase.
// Longest waves only appear as centimetres of sheltered-river chop.
// Together with the ripples drawn on them (./fragment.ts) they are as steep as water measured at sea in 9 knots.
const CHOP = [
  [4.7, 0.050, -7, 0.6],
  [2.8, 0.038, 24, 2.4],
  [1.65, 0.024, -29, 5.1],
  [0.92, 0.011, 9, 3.7],
  [3.6, 0.028, -32, 4.2],
  [1.21, 0.013, 32, 0.2],
  [0.68, 0.006, -16, 2.8],
  [0.48, 0.003, 19, 1.6],
] as const;
const HORIZONTAL = 0.68;
/**
 * How far the crests are taken to bunch up for a given wave, so that the steepest few of these low ones break. Low
 * quality adds up only the four longest waves, whose crests bunch up less.
 */
export const FOLD_GAIN: Record<Quality, number> = { high: 1.7, low: 2.03 };
const NEAR_SPAN = 15;
const LOD = { start: 10, end: 18, startByWavelength: 4, endByWavelength: 15 };

export const RIVER_HORIZON = 0x8ca6ad;

// A single mesh with closely spaced quads under the chase camera. The quads
// widen continuously out to the photographic bank, with no joins between LODs.
const gridHalf = (quality: Quality, study = false) => (quality === "high" ? (study ? 72 : 104) : 56);
/** Vertex spacing at the grid centre. The grid follows the camera in steps of this size so waves don't swim. */
export const gridStep = (quality: Quality, study = false) => NEAR_SPAN / gridHalf(quality, study);

export function createWaterGrid(quality: Quality, study = false) {
  const half = gridHalf(quality, study);
  const width = 2 * half + 1;
  const positions = new Float32Array(width * width * 3);
  const indices = new Uint16Array((width - 1) ** 2 * 6);
  function coordinate(index: number) {
    const u = (index - half) / half;
    return NEAR_SPAN * u + Math.sign(u) * 1185 * Math.abs(u) ** 9;
  }
  let triangle = 0;
  for (let z = 0; z < width; z++) {
    for (let x = 0; x < width; x++) {
      const vertex = z * width + x;
      positions[vertex * 3] = coordinate(x);
      positions[vertex * 3 + 2] = coordinate(z);
      if (z === width - 1 || x === width - 1) continue;
      indices.set([vertex, vertex + width, vertex + 1, vertex + 1, vertex + width, vertex + width + 1], triangle);
      triangle += 6;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  return geometry;
}

const HULL_HALF_LENGTH = 0.9;
const HULL_HALF_BEAM = 0.5;
/** A wave's slope along a hull from one end to the other: `k` waves per metre that way, over 2π. */
const across = (k: number, half: number) => Math.sin(k * half) / half;

export function createChop(quality: Quality, _study = false) {
  const waves = CHOP.slice(0, quality === "high" ? 8 : 4);
  const vectors = waves.map(() => new Vector4());
  const phases = waves.map(([, , , phase]) => phase);
  const inverseNumbers = waves.map(([wavelength]) => wavelength / (2 * Math.PI));
  const wind = new Vector3();
  const centre = new Vector3();
  let previousFrom = NaN;
  let previousSpeed = NaN;

  let previousScale = 1;
  function setWind(from: number, speed: number, scale = 1) {
    if (from === previousFrom && speed === previousSpeed && scale === previousScale) return;
    previousScale = scale;
    previousFrom = from;
    previousSpeed = speed;
    windToward(from, wind);
    const strength = Math.min(1.07, Math.max(0, speed / 9)) * scale;
    for (const [i, [wavelength, amplitude, spread]] of waves.entries()) {
      const k = 2 * Math.PI / wavelength;
      const bearing = radians(from + 180 + spread);
      vectors[i].set(Math.sin(bearing) * k, -Math.cos(bearing) * k, amplitude * strength, Math.sqrt(9.81 * k));
    }
  }
  setWind(30, 9);

  function heightAt(x: number, z: number, time: number) {
    // Invert the horizontal Gerstner displacement before evaluating height at
    // a fixed scene point. The steepness sum stays below one, so it converges.
    let px = x;
    let pz = -z;
    let height = 0;
    for (let iteration = 0; iteration < 5; iteration++) {
      let offsetX = 0;
      let offsetZ = 0;
      height = 0;
      const radius = Math.max(Math.abs(px - centre.x), Math.abs(pz - centre.z));
      for (let i = 0; i < vectors.length; i++) {
        const wave = vectors[i];
        const inverseK = inverseNumbers[i];
        const start = LOD.start + LOD.startByWavelength * inverseK;
        const end = LOD.end + LOD.endByWavelength * inverseK;
        const t = Math.min(1, Math.max(0, (radius - start) / (end - start)));
        const amplitude = wave.z * (1 - t * t * (3 - 2 * t));
        const angle = wave.x * px + wave.y * pz - wave.w * time + phases[i];
        const offset = HORIZONTAL * amplitude * Math.cos(angle) * inverseK;
        offsetX += wave.x * offset;
        offsetZ += wave.y * offset;
        height += amplitude * Math.sin(angle);
      }
      const nextX = x - offsetX;
      const nextZ = -z - offsetZ;
      // Within a millimetre of settled: another round would not move the surface to see.
      const settled = Math.abs(nextX - px) + Math.abs(nextZ - pz) < 1e-3;
      px = nextX;
      pz = nextZ;
      if (settled) break;
    }
    return height;
  }

  /**
   * Slope of the water under a hull at a sim-space point and heading, up toward the bow and up toward starboard.
   * Worked out from the waves themselves in one pass. Waves shorter than the hull pass under it without tipping it.
   */
  function slopeAt(x: number, z: number, heading: number, time: number, out = { fore: 0, side: 0 }) {
    const { x: ahead, z: north } = unit(heading);
    out.fore = out.side = 0;
    for (let i = 0; i < vectors.length; i++) {
      const wave = vectors[i];
      const rise = wave.z * Math.cos(wave.x * x - wave.y * z - wave.w * time + phases[i]);
      // Scene −z is north; starboard of a heading (x, z) is (z, −x).
      const fore = wave.x * ahead - wave.y * north;
      const side = wave.x * north + wave.y * ahead;
      out.fore += rise * across(fore, HULL_HALF_LENGTH);
      out.side += rise * across(side, HULL_HALF_BEAM);
    }
    return out;
  }

  return { vectors, phases, wind, centre, setWind, heightAt, slopeAt };
}

export const waveVertex = /* glsl */ `
  #include <common>
  ${washGLSL}
  ${hullWaveGLSL}
  #include <shadowmap_pars_vertex>
  #include <fog_pars_vertex>
  uniform vec4 waves[WAVE_COUNT];
  uniform float phases[WAVE_COUNT];
  uniform float time;
  varying vec3 vWaterPosition;
  varying vec3 vWaterNormal;
  varying float vFold;
  varying float vHullLift;

  void main() {
    vec2 point = position.xz + floor(cameraPosition.xz / GRID_STEP + 0.5) * GRID_STEP;
    vec2 displacement = vec2(0.0);
    vec2 slope = vec2(0.0);
    mat2 tangent = mat2(1.0);
    float height = 0.0;
    float radius = max(abs(position.x), abs(position.z));
    for (int i = 0; i < WAVE_COUNT; ++i) {
      vec4 wave = waves[i];
      float k = length(wave.xy);
      vec2 direction = wave.xy / k;
      // Fade waves where the expanding mesh can no longer resolve them.
      float fade = 1.0 - smoothstep(
        ${LOD.start}.0 + ${LOD.startByWavelength}.0 / k,
        ${LOD.end}.0 + ${LOD.endByWavelength}.0 / k, radius);
      float angle = dot(wave.xy, point) - wave.w * time + phases[i];
      float s = sin(angle);
      float c = cos(angle);
      float amplitude = wave.z * fade;
      float pinch = ${HORIZONTAL} * amplitude * k * s;
      displacement += ${HORIZONTAL} * amplitude * c * direction;
      slope += amplitude * c * wave.xy;
      tangent -= pinch * mat2(direction * direction.x, direction * direction.y);
      height += amplitude * s;
    }
    // How far the crests have bunched the surface together: 0 flat, toward 1 as a wave is about to break.
    vFold = FOLD_GAIN * (1.0 - (tangent[0].x * tangent[1].y - tangent[0].y * tangent[1].x));
    vec3 across = vec3(tangent[0].x, slope.x, tangent[0].y);
    vec3 along = vec3(tangent[1].x, slope.y, tangent[1].y);
    vWaterNormal = cross(along, across);
    vWaterPosition = vec3(point.x + displacement.x, height, point.y + displacement.y);
    #ifdef MOTOR
      vWaterPosition.y += ${RIDGE} * motorWash(vWaterPosition.xz).x;
    #endif
    // Like the waves, a hull's own fade out before the mesh is too coarse to hold their shape. Their slope and foam,
    // drawn by the fragment shader, carry on without them.
    vHullLift = 0.0;
    float held = 1.0 - smoothstep(5.5, 10.0, radius);
    if (held > 0.0) {
      for (int i = 0; i < ${HULLS}; ++i) {
        vec4 state = hullStates[i];
        vec2 at = hullLocal(vWaterPosition.xz, hulls[i]);
        if (state.w > 0.0 && dot(at, at) < 25.0) vHullLift += held * state.w * hullLift(at, Hull(hullPort[i], hullStarboard[i], state.y, state.z));
      }
      vWaterPosition.y += vHullLift;
    }
    vec4 worldPosition = vec4(vWaterPosition, 1.0);
    vec4 mvPosition = viewMatrix * worldPosition;
    gl_Position = projectionMatrix * mvPosition;
    #include <shadowmap_vertex>
    #include <fog_vertex>
  }
`;

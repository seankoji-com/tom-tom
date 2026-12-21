import { washGLSL } from "./wash";
import { BufferAttribute, BufferGeometry, Float32BufferAttribute, Vector3, Vector4 } from "three";
import { radians } from "../../sim/math";
import { windToward, type Quality } from "../frame";

// Wavelength (m), amplitude (m), propagation offset (degrees), initial phase.
// Longest waves only appear as centimetres of sheltered-river chop.
const CHOP = [
  [4.7, 0.052, -7, 0.6],
  [2.8, 0.044, 24, 2.4],
  [1.65, 0.036, -29, 5.1],
  [0.92, 0.022, 9, 3.7],
  [3.6, 0.027, -32, 4.2],
  [1.21, 0.021, 32, 0.2],
  [0.68, 0.012, -16, 2.8],
  [0.48, 0.008, 19, 1.6],
] as const;
const HORIZONTAL = 0.68;
const NEAR_SPAN = 15;
const LOD = { start: 10, end: 18, startByWavelength: 4, endByWavelength: 15 };

export const RIVER_HORIZON = 0x8ca6ad;

// A single mesh with closely spaced quads under the chase camera. The quads
// widen continuously out to the photographic bank, with no joins between LODs.
const gridHalf = (quality: Quality, study = false) => (quality === "high" ? (study ? 56 : 104) : 56);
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

export function createChop(quality: Quality, study = false) {
  const waves = CHOP.slice(0, quality === "high" ? (study ? 4 : 8) : 4);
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
      px = x - offsetX;
      pz = -z - offsetZ;
    }
    return height;
  }

  return { vectors, phases, wind, centre, setWind, heightAt };
}

export const waveVertex = /* glsl */ `
  #include <common>
  ${washGLSL}
  #include <shadowmap_pars_vertex>
  #include <fog_pars_vertex>
  uniform vec4 waves[WAVE_COUNT];
  uniform float phases[WAVE_COUNT];
  uniform float time;
  varying vec3 vWaterPosition;
  varying vec3 vWaterNormal;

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
    vec3 across = vec3(tangent[0].x, slope.x, tangent[0].y);
    vec3 along = vec3(tangent[1].x, slope.y, tangent[1].y);
    vWaterNormal = cross(along, across);
    vWaterPosition = vec3(point.x + displacement.x, height, point.y + displacement.y);
    vWaterPosition.y += 0.22 * motorWash(vWaterPosition.xz).x;
    vec4 worldPosition = vec4(vWaterPosition, 1.0);
    vec4 mvPosition = viewMatrix * worldPosition;
    gl_Position = projectionMatrix * mvPosition;
    #include <shadowmap_vertex>
    #include <fog_vertex>
  }
`;

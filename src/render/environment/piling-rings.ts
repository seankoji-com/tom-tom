// Where the river stands round a pile: a dark meniscus, and a broken ring of bubbles that the lap of the ripples opens and
// closes. Flat cards on the water, one draw call for every pile near the course; the water itself never hears of them.
import { InstancedBufferAttribute, InstancedMesh, Matrix4, PlaneGeometry, Quaternion, ShaderMaterial, Vector3, type Texture } from "three";
import { hash } from "./data";
import type { Lighting } from "./sun";

/** A pile standing in the water: scene x and z, and its radius. */
export interface Pile { x: number; z: number; radius: number }

/** Piles further than this from the middle of the course are too far off for a ring to be seen. */
const REACH = 420;
/** The ring's card is this many times the pile's radius from its middle to its edge. */
const SPREAD = 3.6;
/** Height above the still river: clear of the small waves the far water has, and seen past by the near ones. */
const HEIGHT = 0.05;

export function createPilingRings(piles: readonly Pile[], foam: Texture, lighting: Lighting) {
  const near = piles.filter(({ x, z }) => Math.hypot(x, z) < REACH);
  const time = { value: 0 };
  const material = new ShaderMaterial({
    transparent: true, depthWrite: false,
    // Drawn as if a little nearer than it is, so a ripple crossing it does not cut it in two.
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -24,
    uniforms: { foamMap: { value: foam }, daylight: { value: new Vector3(...lighting.spray) }, time },
    vertexShader: /* glsl */ `
      attribute float seed;
      varying vec2 at;
      varying float vSeed;
      varying float away;
      void main() {
        at = uv * 2.0 - 1.0;
        vSeed = seed;
        vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
        away = distance(world.xyz, cameraPosition);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D foamMap;
      uniform vec3 daylight;
      uniform float time;
      varying vec2 at;
      varying float vSeed;
      varying float away;
      void main() {
        float out_ = length(at) * ${SPREAD.toFixed(1)};
        if (out_ > ${SPREAD.toFixed(1)}) discard;
        float angle = atan(at.y, at.x);
        // The lap reaches a little further on one side than the other, and never the same way for long.
        float lap = 1.55 + 0.22 * sin(time * 1.3 + vSeed * 17.0) + 0.24 * sin(2.0 * angle + time * 0.7 + vSeed * 9.0) + 0.14 * sin(5.0 * angle - time * 0.9 + vSeed * 31.0);
        float froth = texture2D(foamMap, at * 0.7 + vSeed * 3.7 + 0.01 * time).r;
        float off = (out_ - lap) / 0.34;
        float ring = exp(-off * off) * smoothstep(0.34, 0.72, froth + 0.16 * sin(3.0 * angle + vSeed * 40.0));
        float shade = 0.55 * (1.0 - smoothstep(0.95, 2.1, out_));
        float seen = 1.0 - smoothstep(110.0, ${REACH.toFixed(1)}, away);
        vec3 colour = mix(vec3(0.010, 0.020, 0.018), vec3(0.80, 0.86, 0.86) * daylight, clamp(ring * 1.4, 0.0, 1.0));
        gl_FragColor = vec4(colour, max(shade, 0.78 * ring) * seen);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const geometry = new PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const seeds = new Float32Array(near.map((_, i) => hash(i, 3)));
  geometry.setAttribute("seed", new InstancedBufferAttribute(seeds, 1));
  const mesh = new InstancedMesh(geometry, material, near.length);
  mesh.name = "piling-rings";
  const matrix = new Matrix4(), place = new Vector3(), size = new Vector3(), flat = new Quaternion();
  near.forEach(({ x, z, radius }, i) => mesh.setMatrixAt(i, matrix.compose(place.set(x, HEIGHT, z), flat, size.setScalar(radius * SPREAD))));
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 1;
  mesh.userData.noReflect = true;
  return { mesh, update(seconds: number) { time.value = seconds; } };
}

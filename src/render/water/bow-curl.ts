// The crest a moving hull throws up round her bow: a low wall of water that climbs her pram bow and shoulders, leans out
// and falls away along her sides, breaking along its top. The water's own mesh (./hull-wave.ts) is too coarse to hold a
// lip like that, so it is a strip of its own round each hull near the camera.
import {
  BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, ShaderMaterial, Vector3, type Color, type Scene, type Texture,
} from "three";
import { smoothstep } from "../sabot/dims";
import { bowWave, HULLS, type createHullWater } from "./hull-wave";

/** Places along the strip, from one quarter round the bow to the other, and up and over it. */
const ALONG = 45, OVER = 7;
/**
 * The section of the crest: out from its line and up, as shares of its width and height. The water heaps up from the hull,
 * leans out over the top and curls down.
 */
const SECTION = [[-1.15, -0.3], [-0.6, 0.3], [-0.1, 0.86], [0.22, 1], [0.62, 0.84], [0.95, 0.38], [1.1, -0.35]] as const;
/**
 * How far the crest stands off the waterline, metres: her topsides flare out over it, and her bow slopes away ahead of it.
 */
const FLARE = 0.1, FOREFOOT = 0.2;
/** Metres ahead of the middle that each side of the strip runs aft to. */
const AFT = -0.35;
/** The crest stands this many times as high as the bow wave the water's mesh is lifted by, above that wave's own water. */
const LIP = 1.15;

/** Where the strip runs in the boat's frame at `t`, -1 at its port end round the bow to 1: metres ahead and to starboard. */
export function curlLine(t: number, port: ArrayLike<number>, starboard: ArrayLike<number>, bow: number) {
  const side = t < 0 ? port : starboard, sign = Math.sign(t) || 1, u = Math.abs(t);
  // The first part of each half crosses the flat of the bow, and the rest goes aft along the side.
  const corner = 0.24, shoulder = side[0];
  const front = bow + FOREFOOT, first = shoulder + FLARE;
  if (u <= corner) return { ahead: front - 0.05 * (u / corner) ** 2, out: sign * first * 0.86 * (u / corner), aft: 0 };
  const aft = (u - corner) / (1 - corner), ahead = front - 0.05 + (AFT - front + 0.05) * aft;
  // The waterline where it is known: at the shoulder, amidships forward and amidships aft.
  const near = ahead > 0.37
    ? side[1] + (side[0] - side[1]) * Math.min(1, (ahead - 0.37) / 0.35)
    : side[2] + (side[1] - side[2]) * Math.min(1, Math.max(0, (ahead + 0.37) / 0.74));
  const round = first * 0.86 + (near + FLARE - first * 0.86) * smoothstep(0, 0.2, aft);
  // It peels away from her as it runs aft.
  return { ahead, out: sign * (round + 0.24 * aft ** 1.4), aft };
}

/** Height of the crest at a place along the strip as a share of its most: full at the bow's corners, gone by its ends. */
export const curlHeight = (aft: number, u: number) => (0.45 + 0.55 * smoothstep(0.05, 0.3, u)) * Math.exp(-2.1 * aft) * (1 - smoothstep(0.72, 1, aft));

/** Lumps in the crest that stay on the water as she sails through it: `at` is metres along her track. */
const lumps = (at: number, seed: number) => 0.5 * Math.sin(at * 7.1 + seed) + 0.32 * Math.sin(at * 13.7 + 2.1 * seed) + 0.18 * Math.sin(at * 23.3 + 0.7 * seed);

export function createBowCurls(
  scene: Scene, hulls: ReturnType<typeof createHullWater>, heightAt: (x: number, z: number, time: number) => number,
  look: { foam: Texture; sunDirection: Vector3; sunLight: Color; body: Color },
) {
  const count = HULLS * ALONG * OVER;
  const position = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage);
  // Metres along her track, up and over the crest, how white it is and how solid.
  const crest = new BufferAttribute(new Float32Array(count * 4), 4).setUsage(DynamicDrawUsage);
  const index: number[] = [];
  for (let hull = 0; hull < HULLS; hull++) for (let i = 0; i < ALONG - 1; i++) for (let j = 0; j < OVER - 1; j++) {
    const a = (hull * ALONG + i) * OVER + j, b = a + OVER;
    index.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", position);
  geometry.setAttribute("crest", crest);
  geometry.setIndex(index);
  const material = new ShaderMaterial({
    transparent: true, depthWrite: false, side: DoubleSide,
    uniforms: {
      foamMap: { value: look.foam }, sunDirection: { value: look.sunDirection }, sunLight: { value: look.sunLight }, body: { value: look.body },
    },
    vertexShader: /* glsl */ `
      attribute vec4 crest;
      varying vec4 vCrest;
      varying vec3 vAt;
      void main() {
        vCrest = crest;
        vec4 world = modelMatrix * vec4(position, 1.0);
        vAt = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D foamMap;
      uniform vec3 sunDirection;
      uniform vec3 sunLight;
      uniform vec3 body;
      varying vec4 vCrest;
      varying vec3 vAt;
      void main() {
        if (vCrest.w < 0.004) discard;
        vec3 normal = normalize(cross(dFdx(vAt), dFdy(vAt)));
        if (normal.y < 0.0) normal = -normal;
        vec3 view = normalize(cameraPosition - vAt);
        vec3 tint = sunLight / max(sunLight.r, 0.001);
        float lit = 0.42 + 0.58 * max(0.0, dot(normal, sunDirection));
        // Clear green water at its foot, torn white along the top and down the side it falls on.
        vec2 lace = texture2D(foamMap, vec2(vCrest.x * 1.3 + 0.16 * vCrest.y, vCrest.y * 0.5)).rg;
        float torn = texture2D(foamMap, vec2(vCrest.x * 3.1 + 0.4 - 0.3 * vCrest.y, vCrest.y * 1.1)).r;
        float broken = 0.55 * lace.r + 0.45 * torn;
        float top = smoothstep(0.1, 0.5, vCrest.y);
        float white = 1.0 - smoothstep(0.40, 0.84, broken + 0.62 * (1.0 - vCrest.z * top));
        float rim = pow(max(0.0, 1.0 - abs(dot(normal, view))), 3.0);
        vec3 water = body * vec3(1.5, 2.1, 1.8) * (0.5 + 0.9 * lit) + 0.24 * rim * tint;
        vec3 foam = mix(vec3(0.60, 0.72, 0.78), vec3(1.0, 1.02, 1.0) * mix(vec3(1.0), tint, 0.5), lit) * (0.72 + 0.34 * lace.g);
        // Its two feet are under the water, and thin out before they get there.
        float foot = smoothstep(0.0, 0.3, vCrest.y - 0.12 * broken) * (1.0 - smoothstep(0.62, 0.92, vCrest.y + 0.34 * (broken - 0.5)));
        gl_FragColor = vec4(mix(water, foam, white), vCrest.w * foot * mix(0.46, 0.96, white));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = "bow-curls";
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.userData.noReflect = true;
  scene.add(mesh);
  const levels = [0, 0, 0];
  return {
    mesh,
    /** Call after the hulls' own update. */
    update(time: number) {
      let any = false;
      for (let hull = 0; hull < HULLS; hull++) {
        const state = hulls.states[hull], place = hulls.places[hull], speed = state.y;
        const shown = state.w * smoothstep(0.1, 0.3, speed);
        const first = hull * ALONG * OVER;
        if (shown <= 0) {
          for (let i = 0; i < ALONG * OVER; i++) crest.setW(first + i, 0);
          continue;
        }
        any = true;
        const port = hulls.port[hull].toArray(), starboard = hulls.starboard[hull].toArray();
        const bow = 0.83 + 0.17 * Math.abs(state.z);
        const most = LIP * bowWave(speed * 2.6, state.z * 25);
        const width = 0.07 + 0.13 * speed;
        const spot = (ahead: number, out: number) => ({ x: place.x + place.z * ahead - place.w * out, z: place.y + place.w * ahead + place.z * out });
        // The river's own waves lift it: worked out at the bow and at either end, and run straight between.
        for (const [i, out] of [[0, -0.7], [1, 0], [2, 0.7]] as const) {
          const at = spot(i === 1 ? 0.9 : 0.1, out);
          levels[i] = heightAt(at.x, -at.z, time);
        }
        for (let i = 0; i < ALONG; i++) {
          const t = (2 * i) / (ALONG - 1) - 1, u = Math.abs(t);
          const line = curlLine(t, port, starboard, bow);
          const track = hulls.runs[hull] + line.ahead;
          const lump = lumps(track * 0.9, hull * 2.3 + (t < 0 ? 1.7 : 0));
          // The side she leans on ploughs the most.
          const low = 1 + 0.45 * state.z * Math.sign(t) * smoothstep(0, 0.3, u);
          const height = most * low * curlHeight(line.aft, u) * (1 + 0.34 * lump);
          const wide = width * (0.65 + 0.7 * line.aft) * (1 + 0.2 * lump);
          const level = levels[1] + (levels[t < 0 ? 0 : 2] - levels[1]) * line.aft + 0.8 * (most / LIP) * curlHeight(line.aft, u);
          // Out from her: ahead across the bow, turning to abeam round the corner.
          const turn = smoothstep(0.14, 0.4, u) * 1.25, ahead = Math.cos(turn), out = Math.sin(turn) * Math.sign(t);
          for (let j = 0; j < OVER; j++) {
            const [away, up] = SECTION[j];
            const at = spot(line.ahead + ahead * away * wide, line.out + out * away * wide);
            const k = first + i * OVER + j;
            position.setXYZ(k, at.x, level + (up < 0 ? up * 0.05 : up * height), at.z);
            crest.setXYZW(k, track - 1.1 * Math.abs(line.out) + 0.3 * (t < 0 ? 1 : 0), j / (OVER - 1), Math.min(1, 0.52 + 0.55 * speed + 0.25 * lump), shown * (1 - smoothstep(0.55, 0.95, line.aft)));
          }
        }
      }
      // Never hidden, only empty: put on the graphics card the first time a boat gathers way, it would cost that frame.
      geometry.setDrawRange(0, any ? Infinity : 0);
      if (any) position.needsUpdate = crest.needsUpdate = true;
    },
    dispose() {
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
}

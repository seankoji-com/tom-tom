// The water a hull pushes aside: the wave it piles up at the bow, the hollow along its side, the crests that roll off
// its shoulders and quarters, and the wave that closes in behind the transom. The vertex shader lifts the surface with
// it, the fragment shader takes its slope and breaks foam along it, and ../spray.ts throws drops from its crest.
//
// Places are metres ahead of the middle of the boat and to starboard of her centreline.
import { Vector4, type Camera } from "three";
import type { Boat } from "../../sim/boat";
import { unit } from "../../sim/math";

/** Hulls the shader moves water round at once: the player's and the nearest of the others. */
export const HULLS = 4;
/** Other boats' water fades out between these distances from the camera, metres. */
const FADE = { start: 22, end: 32 };
/** Speed at which the bow wave is at its full height, metres per second. */
const FULL_SPEED = 2.6;

// The Sabot's waterline (the lines are in ../sabot/hull.ts): the pram bow is lifted clear, so the water meets her from
// 0.83 m ahead of the middle to the transom. A box with rounded corners, drawn in toward the bow.
const LINE = { middle: -0.195, halfLength: 0.91, halfBeam: 0.37, taper: 0.17, corner: 0.12 };
/** Heeled, she floats on her low side: how far her waterline moves that way, metres, and the heel that takes it there. */
const LEE_SHIFT = 0.1;
const LEE_HEEL = 15;

const step01 = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** How far her waterline has moved to starboard at a heel in degrees (positive: starboard side low). */
export const leeShift = (heel: number) => LEE_SHIFT * Math.max(-1, Math.min(1, heel / LEE_HEEL));

/** Metres off the waterline of a hull upright in the water, negative inside it. The shader's hullEdge, for the tests. */
export function hullEdge(ahead: number, starboard: number) {
  const along = ahead - LINE.middle;
  const outX = Math.abs(along) - LINE.halfLength;
  const outY = Math.abs(starboard) - (LINE.halfBeam - LINE.taper * step01(0.3, 1.05, along));
  return Math.hypot(Math.max(outX, 0), Math.max(outY, 0)) + Math.min(Math.max(outX, outY), 0) - LINE.corner;
}

/** Height of the crest at the bow, metres, at a boat speed in metres per second. */
export const bowWave = (speed: number) => 0.15 * Math.min(1, Math.max(0, speed / FULL_SPEED)) ** 1.2;

/** Keeps the shader's hulls: `places` are x, z and the way she points (scene axes); `states` are the level of the water she floats on, speed 0–1, the shift of her waterline to starboard, and how much she shows. */
export function createHullWater(heightAt: (x: number, z: number, time: number) => number) {
  const places = Array.from({ length: HULLS }, () => new Vector4(0, 0, 0, -1));
  const states = Array.from({ length: HULLS }, () => new Vector4());
  const near: { boat: Boat; away: number }[] = [];
  return {
    places,
    states,
    update(boats: readonly Boat[], camera: Camera, time: number) {
      near.length = 0;
      for (let i = 1; i < boats.length; i++) {
        const away = Math.hypot(boats[i].x - camera.position.x, -boats[i].z - camera.position.z);
        if (away < FADE.end) near.push({ boat: boats[i], away });
      }
      near.sort((a, b) => a.away - b.away);
      for (let i = 0; i < HULLS; i++) {
        const boat = i === 0 ? boats[0] : near[i - 1]?.boat;
        if (!boat || boat.wreck || boat.recover > 0) {
          states[i].set(0, 0, 0, 0);
          continue;
        }
        const ahead = unit(boat.heading);
        places[i].set(boat.x, -boat.z, ahead.x, -ahead.z);
        states[i].set(heightAt(boat.x, boat.z, time), Math.min(1, Math.max(0, boat.speed / FULL_SPEED)), leeShift(boat.heel),
          i === 0 ? 1 : 1 - step01(FADE.start, FADE.end, near[i - 1].away));
      }
    },
  };
}

export const hullWaveGLSL = /* glsl */ `
  uniform vec4 hulls[${HULLS}];
  uniform vec4 hullStates[${HULLS}];

  // A place in the water as metres ahead of a hull's middle and to starboard of its (heeled) centreline.
  vec2 hullLocal(vec2 p, vec4 hull, vec4 state) {
    vec2 from = p - hull.xy;
    return vec2(dot(from, hull.zw), dot(from, vec2(-hull.w, hull.z)) - state.z);
  }

  // Metres off the waterline, negative inside it.
  float hullEdge(vec2 at) {
    at.x -= ${LINE.middle};
    vec2 outside = abs(at) - vec2(${LINE.halfLength}, ${LINE.halfBeam} - ${LINE.taper} * smoothstep(0.3, 1.05, at.x));
    return length(max(outside, 0.0)) + min(max(outside.x, outside.y), 0.0) - ${LINE.corner};
  }

  float bump(float x) { return exp(-x * x); }

  // Crests rolling off the shoulders (x) and the quarters (y), 0-1. They fall away astern as she leaves them behind.
  vec2 hullCrests(vec2 at) {
    float side = abs(at.y);
    float fromBow = 0.72 - at.x;
    float fromStern = -0.95 - at.x;
    return vec2(
      bump((side - 0.36 - 0.40 * fromBow) / (0.17 + 0.05 * max(fromBow, 0.0))) * smoothstep(-0.1, 0.35, fromBow) * exp(-0.62 * max(fromBow, 0.0)),
      0.7 * bump((side - 0.42 - 0.34 * fromStern) / (0.17 + 0.05 * max(fromStern, 0.0))) * smoothstep(-0.1, 0.4, fromStern) * exp(-0.55 * max(fromStern, 0.0)));
  }

  // How far a hull lifts the water beside it, metres.
  float hullLift(vec2 at, float speed) {
    if (speed < 0.02) return 0.0;
    float ring = max(hullEdge(at), 0.0);
    float shape = bump((at.x - 0.80) / 0.34) * exp(-ring * 4.2)
      - 0.42 * bump((at.x + 0.20) / 0.62) * exp(-ring * 3.4)
      + 0.46 * bump((at.x + 1.75) / 0.36) * bump(at.y / 0.50);
    vec2 crests = hullCrests(at);
    return 0.15 * pow(speed, 1.2) * (shape + 0.62 * crests.x + 0.62 * crests.y);
  }
`;

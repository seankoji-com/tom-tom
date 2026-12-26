// The water a hull pushes aside: the wave it piles up at the bow, the hollow along its side, the crests that roll off
// its shoulders and quarters, and the wave that closes in behind the transom. The vertex shader lifts the surface with
// it, the fragment shader takes its slope and breaks foam along it, and ../spray.ts throws drops from its crest.
//
// Places are metres ahead of the middle of the boat and to starboard of her centreline.
import { Vector2, Vector3, Vector4, type Camera } from "three";
import type { Boat } from "../../sim/boat";
import { radians, unit } from "../../sim/math";
import { section, stationAt } from "../sabot/hull";
import { smoothstep } from "../sabot/dims";
import { rivalShare } from "../sabot/lens-fade";

/** Hulls the shader moves water round at once: the player's and the nearest of the others. */
export const HULLS = 4;
/** Other boats' water fades out between these distances from the camera, metres. */
const FADE = { start: 22, end: 32 };
/** Speed at which the bow wave is at its full height, metres per second. */
const FULL_SPEED = 2.6;

/** Metres ahead of the middle at which the waterline is measured: shoulder, midships forward and aft, transom. */
const STATIONS = [0.72, 0.37, -0.37, -1.19] as const;
/** The waterline runs from here at the bow, further forward as she heels and dips a corner of the pram bow, to the transom. */
const BOW = { upright: 0.83, heeled: 1.0 };
const TRANSOM = -1.22;
const CORNER = 0.12;
/** Heel at which the low side takes all it is going to of the bow wave, degrees. */
const FULL_HEEL = 25;
/** The waterline is worked out for every other degree of heel up to this, by when the gunwale is under. */
const MOST_HEEL = 40;
const STEP = 2;

/**
 * How far the water's edge is from the centreline on the low and the high side at a station, from the hull's own lines
 * turned through a heel in degrees. With the gunwale under, the low edge is the gunwale.
 */
export function heeledEdges(ahead: number, heel: number) {
  const half = section(stationAt(-ahead));
  const cos = Math.cos(radians(heel)), sin = Math.sin(radians(heel));
  // Round the section from the high gunwale under the keel to the low one: out toward the low side, and height.
  const ring = [...half.map(([x, y]) => [-x, y]).reverse(), ...half.slice(1)].map(([x, y]) => [x * cos + y * sin, y * cos - x * sin]);
  let high = 0, low = ring[ring.length - 1][0];
  for (let i = 1; i < ring.length; i++) {
    const [x0, y0] = ring[i - 1], [x1, y1] = ring[i];
    if (y0 < 0 === y1 < 0) continue;
    const x = x0 + ((x1 - x0) * y0) / (y0 - y1);
    if (y1 < 0) high = -x;
    else low = x;
  }
  return { low, high };
}

/** The edges at STATIONS, low side then high, for each STEP of heel. */
const EDGES = Array.from({ length: MOST_HEEL / STEP + 1 }, (_, i) => {
  const edges = STATIONS.map((ahead) => heeledEdges(ahead, i * STEP));
  return [edges.map((edge) => edge.low), edges.map((edge) => edge.high)];
});

/** Fills `port` and `starboard` with the distances from the centreline to the water's edge at STATIONS (positive heel: starboard low). */
export function waterline(heel: number, port: Vector4, starboard: Vector4) {
  const at = Math.min(MOST_HEEL, Math.abs(heel)) / STEP;
  const i = Math.min(EDGES.length - 2, Math.floor(at));
  const [low, high] = heel < 0 ? [port, starboard] : [starboard, port];
  low.fromArray(EDGES[i][0]).lerp(scratch.fromArray(EDGES[i + 1][0]), at - i);
  high.fromArray(EDGES[i][1]).lerp(scratch.fromArray(EDGES[i + 1][1]), at - i);
}
const scratch = new Vector4();

/** How the crest grows with speed: she already has a fair one at half of FULL_SPEED. */
const GROWTH = 0.85;
/** Crest at the bow at full speed, metres, and the share of it left at FULL_HEEL, when her low rail is a hand above the water. */
const CREST = 0.15;
const HEELED = 0.5;
/** How much more of it the low side takes than the middle, and the high side less, at FULL_HEEL. */
const LOW_SIDE = 0.15;

/** Height of the crest beside the bow on the low side, metres, at a boat speed in metres per second and a heel in degrees. */
export function bowWave(speed: number, heel = 0) {
  const heeled = Math.min(1, Math.abs(heel) / FULL_HEEL);
  return CREST * Math.min(1, Math.max(0, speed / FULL_SPEED)) ** GROWTH * (1 - (1 - HEELED) * heeled) * (1 + LOW_SIDE * heeled);
}

/**
 * Keeps the shader's hulls: `places` are x, z and the way she points (scene axes); `states` are the level of the water
 * she floats on, speed 0–1, heel −1 (port side low) to 1, and how much she shows; `port` and `starboard` her waterline.
 */
export function createHullWater(heightAt: (x: number, z: number, time: number) => number, fades = false) {
  const slots = (x: number, y: number, z: number, w: number) => Array.from({ length: HULLS }, () => new Vector4(x, y, z, w));
  const places = slots(0, 0, 0, -1), states = slots(0, 0, 0, 0), port = slots(0, 0, 0, 0), starboard = slots(0, 0, 0, 0);
  const near: { boat: Boat; away: number }[] = [];
  const at = new Vector3(), player = new Vector3();
  const span = new Vector2();
  /** Metres each hull has sailed, over which its foam streams aft; and the race time that was worked out at. */
  const sailed = new WeakMap<Boat, { run: number; time: number }>();
  const runs = Array.from({ length: HULLS }, () => 0);
  /** `fades`: a rival thins out near the lens (../sabot/lens-fade.ts), and the water she stirs has to go with her. */
  const shown = (boat: Boat, own: Boat, camera: Camera) => fades
    ? rivalShare(camera.position, at.set(boat.x, 0.6, -boat.z), player.set(own.x, 0.6, -own.z)) : 1;
  return {
    /** How near the eye the water any hull stirs begins, and how far off it ends: outside that no pixel need ask. */
    span,
    runs,
    places,
    states,
    port,
    starboard,
    update(boats: readonly Boat[], camera: Camera, time: number) {
      near.length = 0;
      for (let i = 1; i < boats.length; i++) {
        const away = Math.hypot(boats[i].x - camera.position.x, -boats[i].z - camera.position.z);
        if (away < FADE.end) near.push({ boat: boats[i], away });
      }
      near.sort((a, b) => a.away - b.away);
      span.set(Infinity, 0);
      for (let i = 0; i < HULLS; i++) {
        const boat = i === 0 ? boats[0] : near[i - 1]?.boat;
        if (!boat || boat.wreck || boat.recover > 0) {
          states[i].set(0, 0, 0, 0);
          continue;
        }
        const off = Math.hypot(boat.x - camera.position.x, -boat.z - camera.position.z, camera.position.y);
        span.set(Math.min(span.x, off - 5.5), Math.max(span.y, off + 5.5));
        const ahead = unit(boat.heading);
        places[i].set(boat.x, -boat.z, ahead.x, -ahead.z);
        states[i].set(heightAt(boat.x, boat.z, time), Math.min(1, Math.max(0, boat.speed / FULL_SPEED)),
          Math.min(1, Math.max(-1, boat.heel / FULL_HEEL)), i === 0 ? 1 : (1 - smoothstep(FADE.start, FADE.end, near[i - 1].away)) * shown(boat, boats[0], camera));
        waterline(boat.heel, port[i], starboard[i]);
        let track = sailed.get(boat);
        if (!track) sailed.set(boat, track = { run: 0, time: boat.time });
        const passed = boat.time - track.time;
        // Kept small, or the shader would lose its fine places in it.
        if (passed > 0 && passed < 1) track.run = (track.run + passed * boat.speed) % 200;
        track.time = boat.time;
        runs[i] = track.run;
      }
    },
  };
}

const glsl = (value: number) => value.toFixed(3);

export const hullWaveGLSL = /* glsl */ `
  uniform vec4 hulls[${HULLS}];
  uniform vec4 hullStates[${HULLS}];
  uniform vec4 hullPort[${HULLS}];
  uniform vec4 hullStarboard[${HULLS}];

  struct Hull { vec4 port; vec4 starboard; float speed; float heel; };

  // A place in the water as metres ahead of a hull's middle and to starboard of its centreline.
  vec2 hullLocal(vec2 p, vec4 place) {
    vec2 from = p - place.xy;
    return vec2(dot(from, place.zw), dot(from, vec2(-place.w, place.z)));
  }

  // Water further than 5 m from a hull is none of its business; its effect dies away before that.
  float hullReach(vec2 at) { return 1.0 - smoothstep(14.0, 25.0, dot(at, at)); }

  // Between the stations the waterline runs straight.
  float hullSide(vec4 side, float ahead) {
    vec3 t = clamp((vec3(${STATIONS.slice(0, 3).map(glsl).join(", ")}) - ahead)
      / vec3(${[0, 1, 2].map((i) => glsl(STATIONS[i] - STATIONS[i + 1])).join(", ")}), 0.0, 1.0);
    return mix(mix(mix(side.x, side.y, t.x), side.z, t.y), side.w, t.z);
  }

  float hullBow(Hull hull) { return mix(${glsl(BOW.upright)}, ${glsl(BOW.heeled)}, abs(hull.heel)); }

  // Metres off the waterline, negative inside it.
  float hullEdge(vec2 at, Hull hull) {
    float port = hullSide(hull.port, at.x);
    float starboard = hullSide(hull.starboard, at.x);
    float bow = hullBow(hull);
    vec2 outside = vec2(abs(at.x - 0.5 * (bow + ${glsl(TRANSOM)})) - 0.5 * (bow - ${glsl(TRANSOM)}),
      abs(at.y - 0.5 * (starboard - port)) - 0.5 * (starboard + port)) + ${glsl(CORNER)};
    return length(max(outside, 0.0)) + min(max(outside.x, outside.y), 0.0) - ${glsl(CORNER)};
  }

  float bump(float x) { return exp(-x * x); }

  // -1 on the high side of a heeled hull to 1 on the low side, which ploughs the most water.
  float hullLow(vec2 at, Hull hull) { return hull.heel * clamp(at.y / 0.35, -1.0, 1.0); }

  // Crests rolling off the shoulders (x) and the quarters (y), 0-1. They fall away astern as she leaves them behind.
  vec2 hullCrests(vec2 at, Hull hull) {
    float middle = 0.5 * (hull.port.y + hull.starboard.y);
    float side = abs(at.y - 0.5 * (hull.starboard.y - hull.port.y));
    float fromBow = hullBow(hull) - 0.11 - at.x;
    float fromStern = -0.95 - at.x;
    return vec2(
      bump((side - 0.82 * middle - 0.40 * fromBow) / (0.17 + 0.05 * max(fromBow, 0.0))) * smoothstep(-0.1, 0.35, fromBow) * exp(-0.62 * max(fromBow, 0.0)),
      0.7 * bump((side - 0.95 * middle - 0.34 * fromStern) / (0.17 + 0.05 * max(fromStern, 0.0))) * smoothstep(-0.1, 0.4, fromStern) * exp(-0.55 * max(fromStern, 0.0)));
  }

  // Whether a hull stirs the water at a place at all: beside her, or in the wedge that opens out astern of her bow.
  bool hullStirs(vec2 at) {
    return dot(at, at) < 25.0 && at.x < 2.2 && abs(at.y) < 1.75 + 0.5 * max(1.0 - at.x, 0.0);
  }

  // How far a hull lifts the water beside it, metres, given how far off her waterline it is and the crests there. Its shapes are broad enough for the mesh close to the camera.
  float hullLiftBy(vec2 at, Hull hull, float edge, vec2 crests) {
    if (hull.speed < 0.02) return 0.0;
    float ring = max(edge, 0.0);
    float centre = 0.5 * (hull.starboard.w - hull.port.w);
    float shape = bump((at.x - hullBow(hull) + 0.06) / 0.42) * bump(ring / 0.36)
      - 0.36 * bump((at.x + 0.25) / 0.62) * bump(ring / 0.42)
      + 0.46 * bump((at.x + 1.75) / 0.42) * bump((at.y - centre) / 0.50);
    return ${glsl(CREST)} * pow(hull.speed, ${glsl(GROWTH)}) * mix(1.0, ${glsl(HEELED)}, abs(hull.heel)) * (1.0 + ${glsl(LOW_SIDE)} * hullLow(at, hull)) * hullReach(at) * (shape + 0.55 * crests.x + 0.55 * crests.y);
  }
  float hullLift(vec2 at, Hull hull) { return hullLiftBy(at, hull, hullEdge(at, hull), hullCrests(at, hull)); }
`;

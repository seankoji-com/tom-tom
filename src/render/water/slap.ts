// Waves breaking against the hulls. A wave that climbs a hull's weather bow or quarter faster than the hull lifts to
// it bursts: ../spray.ts throws the drops up and the water shader leaves a patch of foam that spreads and fades.
import { Vector4 } from "three";
import type { Boat } from "../../sim/boat";
import { difference, unit } from "../../sim/math";

/** A wave bursting on a hull this frame, in sim metres. */
export interface Slap {
  boat: Boat;
  x: number;
  z: number;
  /** Away from the hull where it struck. */
  out: { x: number; z: number };
  /** 0 a lap … 1 a good thump. */
  strength: number;
}

/** Patches of foam the shader draws at once, all beside the player's boat. */
export const SLAP_PATCHES = 3;
const PATCH_LIFE = 2.2;
/** Boats further than this from the camera are not watched, metres. */
const NEAR = 32;
/** Places on the weather side that waves strike, metres ahead of the middle and out from the centreline. */
const PLACES = [[1.02, 0.36], [0.1, 0.6]] as const;
/** How far up a hull, and how fast, a wave climbs before it breaks: metres, metres per second. */
const CLIMB = 0.055;
const PACE = 0.52;

interface Watch {
  climb: number[];
  quiet: number[];
  /** Where and on which side the hull was last watched, and in which update. */
  x: number;
  z: number;
  side: number;
  update: number;
}
/** A hull that moves further than this between frames, metres, has been put somewhere else. */
const JUMP = 2;

/** Watches the water against each near hull. `patches` are x, z (scene axes), strength and radius for the shader. */
export function createSlaps(heightAt: (x: number, z: number, time: number) => number) {
  const watches = new WeakMap<Boat, Watch>();
  const slaps: Slap[] = [];
  const patches = Array.from({ length: SLAP_PATCHES }, () => new Vector4());
  const born = patches.map(() => ({ at: -Infinity, strength: 0 }));
  let next = 0;
  let updates = 0;
  let player: Boat | undefined;
  return {
    patches,
    update(boats: readonly Boat[], cameraX: number, cameraZ: number, time: number, dt: number): readonly Slap[] {
      slaps.length = 0;
      if (boats[0] !== player) {
        player = boats[0];
        for (const b of born) b.at = -Infinity;
      }
      if (dt > 0) {
        updates++;
        for (const boat of boats) {
          if (boat.wreck || boat.recover > 0 || Math.hypot(boat.x - cameraX, -boat.z - cameraZ) > NEAR) continue;
          let watch = watches.get(boat);
          if (!watch) watches.set(boat, watch = { climb: PLACES.map(() => 0), quiet: PLACES.map(() => 0), x: boat.x, z: boat.z, side: 0, update: -1 });
          const ahead = unit(boat.heading);
          const side = difference(boat.from, boat.heading) < 0 ? -1 : 1;
          // How fast the water climbs is known only from the same place on the same side a frame ago: not after a tack,
          // a jump, or a while capsized or too far off to watch.
          const jumped = Math.hypot(boat.x - watch.x, boat.z - watch.z) > JUMP;
          const fresh = jumped || watch.update !== updates - 1 || watch.side !== side;
          if (jumped && boat === player) for (const b of born) b.at = -Infinity;
          Object.assign(watch, { x: boat.x, z: boat.z, side, update: updates });
          // Starboard of a heading (x, z) is (z, −x) with z north.
          const out = { x: side * ahead.z, z: -side * ahead.x };
          const level = heightAt(boat.x, boat.z, time);
          for (const [i, [fore, across]] of PLACES.entries()) {
            const x = boat.x + ahead.x * fore + out.x * across;
            const z = boat.z + ahead.z * fore + out.z * across;
            const climb = heightAt(x, z, time) - level;
            const pace = fresh ? 0 : (climb - watch.climb[i]) / dt;
            const crossed = !fresh && watch.climb[i] < CLIMB && climb >= CLIMB;
            watch.climb[i] = climb;
            watch.quiet[i] = Math.max(0, watch.quiet[i] - dt);
            if (!crossed || pace < PACE || watch.quiet[i] > 0) continue;
            watch.quiet[i] = 1.2;
            const strength = Math.min(1, 0.2 + (pace - PACE) * 1.2 + 0.08 * boat.speed);
            slaps.push({ boat, x, z, out, strength });
            if (boat !== player) continue;
            patches[next].set(x, -z, 0, 0);
            born[next].at = time;
            born[next].strength = strength;
            next = (next + 1) % SLAP_PATCHES;
          }
        }
      }
      for (let i = 0; i < SLAP_PATCHES; i++) {
        const age = time - born[i].at;
        const alive = age >= 0 && age < PATCH_LIFE;
        patches[i].z = alive ? born[i].strength * (1 - age / PATCH_LIFE) ** 1.5 : 0;
        patches[i].w = alive ? 0.24 + 0.34 * Math.sqrt(age) : 1;
      }
      return slaps;
    },
  };
}

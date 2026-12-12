// Coordinate bridge between the sim and Three.js.
//
// Sim:    metres; +x east, +z north; headings are compass degrees clockwise from north.
// Three:  right-handed, +Y up. Sim north (+z) maps to Three −Z, so the scene is not mirrored.
//
// Boat models are built with the bow toward local −Z, starboard toward local +X, mast up +Y.
//   group.rotation.order = "YXZ"
//   group.rotation.y = yawFor(heading)     → bow points along the compass heading
//   group.rotation.z = heelFor(heel)       → positive sim heel tips the mast to starboard
//   boomPivot.rotation.y = boat.boom       → positive boom swings the boom to starboard
import { Vector3 } from "three";
import { radians } from "../sim/math";

export const toWorld = (x: number, z: number, y = 0, out = new Vector3()) => out.set(x, y, -z);
export const yawFor = (heading: number) => -radians(heading);
export const heelFor = (heel: number) => -radians(heel);
/** Unit vector, in Three space, of the direction the wind blows toward. */
export const windToward = (from: number, out = new Vector3()) => {
  const toward = radians(from + 180);
  return out.set(Math.sin(toward), 0, -Math.cos(toward));
};

export type Quality = "high" | "low";

/**
 * Stencil value written by each boat's invisible cockpit lid (drawn after the hull, before
 * the water). The water material skips pixels carrying it, so the sea never shows inside a
 * hull. Requires a WebGLRenderer created with `stencil: true`.
 */
export const COCKPIT_STENCIL = 1;

/** Spray draws after the sails (renderOrder 5), which write depth, so droplets sort correctly against them. */
export const SPRAY_RENDER_ORDER = 6;

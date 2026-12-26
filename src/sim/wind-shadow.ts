import { clamp, unit, type Point } from "./math";
import { between, dot, HULL_LENGTH } from "./rules";

/** How far downwind of a sail its shadow reaches, metres. */
export const SHADOW_LENGTH = 4.5 * HULL_LENGTH;

/** Wind headings point upwind. This taper starts at the sail and widens downwind. */
export function windShadowAt(boat: Point, sail: Point, from: number) {
  const downwind = unit(from + 180);
  const offset = between(sail, boat);
  const depth = dot(offset, downwind);
  if (depth <= 1e-9 || depth >= SHADOW_LENGTH) return 0;
  const side = Math.abs(offset.x * downwind.z - offset.z * downwind.x);
  const width = 0.2 * HULL_LENGTH + 0.24 * depth;
  return (1 - depth / SHADOW_LENGTH) * clamp(1 - side / width, 0, 1);
}

// Pure maths helpers. Units: metres, seconds, compass degrees clockwise from north.
// World axes: +X east, +Z north (+Y up in the renderer only).

export interface Point {
  x: number;
  z: number;
}

export const radians = (value: number) => (value * Math.PI) / 180;
export const degrees = (value: number) => (value * 180) / Math.PI;
export const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const wrap = (value: number) => ((value % 360) + 360) % 360;
/** Signed shortest angle a − b in degrees, in [−180, 180). */
export const difference = (a: number, b: number) => wrap(a - b + 180) - 180;
/** Frame-rate-independent exponential approach toward target. */
export const approach = (value: number, target: number, rate: number, dt: number) =>
  mix(value, target, 1 - Math.exp(-rate * dt));
/** Unit vector for a compass heading. */
export const unit = (heading: number): Point => ({ x: Math.sin(radians(heading)), z: Math.cos(radians(heading)) });
export const bearingTo = (x: number, z: number, point: Point) =>
  wrap(degrees(Math.atan2(point.x - x, point.z - z)));
export const distance = (x: number, z: number, point: Point) => Math.hypot(point.x - x, point.z - z);

const compassPoints = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
export const compassPoint = (heading: number) =>
  compassPoints[Math.round(wrap(heading) / 45) % compassPoints.length];
export const bearingText = (value: number) => String(Math.round(wrap(value)) % 360).padStart(3, "0") + "°";

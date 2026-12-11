// Chase camera. Heading smoothing is ported from the prototype frame():
// look slightly toward the next race target and ease toward it at rate 2.6.
import { PerspectiveCamera, Vector3 } from "three";
import { coursePoint, markAcross, markAlong, raceTarget, type Boat } from "../sim/boat";
import { bearingTo, clamp, difference, wrap } from "../sim/math";
import { toWorld, yawFor } from "./frame";

const BACK = 7.2;
const UP = 3.1;
const LOOK_AHEAD = 6;

export class ChaseCamera {
  readonly camera: PerspectiveCamera;
  heading = 96;
  private readonly target = new Vector3();
  private readonly offset = new Vector3();

  constructor(aspect: number) {
    this.camera = new PerspectiveCamera(58, aspect, 0.1, 5000);
  }

  reset(boat: Boat) {
    this.heading = 96;
    this.update(boat, 10);
  }

  update(boat: Boat, dt: number) {
    const goal = boat.finished ? null : raceTarget(boat);
    const bias = goal ? clamp(difference(bearingTo(boat.x, boat.z, goal), boat.heading), -7, 7) : 0;
    const viewHeading = wrap(boat.heading + bias * 0.66);
    this.heading = wrap(this.heading + difference(viewHeading, this.heading) * (1 - Math.exp(-2.6 * dt)));
    const yaw = yawFor(this.heading);
    toWorld(boat.x, boat.z, 0, this.target);
    // Bow is local −Z, so "behind" is +Z rotated by yaw.
    this.offset.set(Math.sin(yaw) * BACK, UP, Math.cos(yaw) * BACK);
    this.camera.position.copy(this.target).add(this.offset);
    const ahead = new Vector3(-Math.sin(yaw) * LOOK_AHEAD, 0.9, -Math.cos(yaw) * LOOK_AHEAD);
    this.camera.lookAt(this.target.clone().add(ahead));
  }
}

/** Fixed views of the player's boat for art checks: `?debugCam=abeam` and friends. Camera only. */
const DEBUG_VIEWS: Record<string, { right: number; up: number; back: number; lookUp: number }> = {
  abeam: { right: 5.2, up: 1.5, back: -0.1, lookUp: 1.72 },
  port: { right: -5.2, up: 1.5, back: -0.1, lookUp: 1.72 },
  quarter: { right: 2.6, up: 1.5, back: 3.2, lookUp: 0.75 },
  portquarter: { right: -2.6, up: 1.5, back: 3.2, lookUp: 0.75 },
  cockpit: { right: 1.5, up: 1.9, back: 1.9, lookUp: 0.3 },
  bow: { right: -1.6, up: 1.1, back: -3.6, lookUp: 0.8 },
};

export function debugView(name: string | null, camera: PerspectiveCamera, boat: Boat) {
  if (name === "mark") {
    // Close on the turning mark, with the sun behind the camera.
    const mark = coursePoint(markAlong, markAcross);
    const at = toWorld(mark.x, mark.z, 0);
    camera.position.set(at.x - 2.6, 1.1, at.z - 2.2);
    camera.lookAt(at.x, 0.5, at.z);
    return true;
  }
  const view = name && Object.hasOwn(DEBUG_VIEWS, name) ? DEBUG_VIEWS[name] : undefined;
  if (!view) return false;
  const yaw = yawFor(boat.heading);
  const centre = toWorld(boat.x, boat.z, 0);
  // Starboard is local +X and astern is local +Z, both turned by the boat's yaw.
  camera.position.set(
    centre.x + Math.cos(yaw) * view.right + Math.sin(yaw) * view.back,
    view.up,
    centre.z - Math.sin(yaw) * view.right + Math.cos(yaw) * view.back,
  );
  camera.lookAt(centre.x, view.lookUp, centre.z);
  return true;
}

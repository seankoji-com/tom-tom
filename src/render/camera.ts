// Chase camera. Heading smoothing is ported from the prototype frame():
// look slightly toward the next race target and ease toward it at rate 2.6.
import { PerspectiveCamera, Vector3 } from "three";
import { raceTarget, type Boat } from "../sim/boat";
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

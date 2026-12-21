// Chase camera. Heading smoothing is ported from the prototype frame():
// look slightly toward the next race target and ease toward it at rate 2.6.
import { PerspectiveCamera, Vector3 } from "three";
import { courseHeading, markPoint, raceTarget, type Boat } from "../sim/boat";
import { bearingTo, clamp, difference, unit, wrap } from "../sim/math";
import { toWorld, yawFor } from "./frame";

const BACK = 8.4;
const UP = 3.05;
/** Aim point ahead of the boat. Low and close, so Tom Tom sits above the control panel, not under it. */
const LOOK_AHEAD = 4.5;
const LOOK_UP = 0.64;
/** A rival this close to the sight line (m) lifts the camera so we look over its sail. */
const CLEAR_RADIUS = 1.8;
const MAX_LIFT = 2.6;

export class ChaseCamera {
  readonly camera: PerspectiveCamera;
  heading = 96;
  /** Degrees the view is turned from ahead, in [−180, 180), easing toward where the held Q and E keys look. */
  viewOffset = 0;
  private readonly glancing = new Set<"q" | "e">();
  private chaseHeading = 96;
  /** Current extra height used to see over a rival between the camera and Tom Tom. */
  lift = 0;
  private readonly target = new Vector3();
  private readonly offset = new Vector3();
  private readonly look = new Vector3();

  constructor(aspect: number) {
    this.camera = new PerspectiveCamera(58, aspect, 0.1, 5000);
  }

  /** Q looks to port and E to starboard while held; both together look astern. */
  glance(key: "q" | "e", held: boolean) {
    if (held) this.glancing.add(key);
    else this.glancing.delete(key);
  }

  /** Where the held keys point the view, in degrees from ahead. */
  get glanceTarget() {
    const port = this.glancing.has("q"), starboard = this.glancing.has("e");
    return port && starboard ? 180 : port ? -90 : starboard ? 90 : 0;
  }

  reset(boat: Boat) {
    this.viewOffset = 0;
    this.glancing.clear();
    this.chaseHeading = 96;
    this.lift = 0;
    this.update(boat, 10);
  }

  update(boat: Boat, dt: number, others: readonly Boat[] = [], countdown = 0) {
    const goal = boat.finished ? null : raceTarget(boat);
    const bias = goal ? clamp(difference(bearingTo(boat.x, boat.z, goal), boat.heading), -7, 7) : 0;
    const viewHeading = wrap(boat.heading + bias * 0.66 + clamp(boat.boom * 10, -8, 8));
    this.chaseHeading = wrap(this.chaseHeading + difference(viewHeading, this.chaseHeading) * (1 - Math.exp(-2.6 * dt)));
    // Blend the two views by time left, without feeding the blend back into the next frame.
    // Turn the head quickly, but never in one jump.
    this.viewOffset = difference(this.viewOffset + difference(this.glanceTarget, this.viewOffset) * (1 - Math.exp(-9 * dt)), 0);
    const t = clamp(countdown / 6, 0, 1);
    const wide = t * t * (3 - 2 * t);
    this.heading = wrap(this.chaseHeading + difference(courseHeading, this.chaseHeading) * wide + this.viewOffset);
    const extra = wide * Math.max(0, 1 / this.camera.aspect - 1);
    const yaw = yawFor(this.heading);
    toWorld(boat.x, boat.z, 0, this.target);
    // Bow is local −Z, so "behind" is +Z rotated by yaw.
    const distance = BACK + wide * 5 + extra * 10;
    const backX = Math.sin(yaw) * distance;
    const backZ = Math.cos(yaw) * distance;
    this.lift += (sightLineLift(this.target.x, this.target.z, backX, backZ, others) - this.lift) * (1 - Math.exp(-3 * dt));
    this.offset.set(backX, UP + this.lift + wide * 10 + extra * 10, backZ);
    this.camera.position.copy(this.target).add(this.offset);
    this.look.set(-Math.sin(yaw) * LOOK_AHEAD, LOOK_UP, -Math.cos(yaw) * LOOK_AHEAD).add(this.target);
    // The overhead view turns the camera's up; the chase view always keeps the sky up.
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.look);
  }
}

/** Height of the lessons' overhead view: high enough to see the boat, the buoy and the wind together. */
export const OVERHEAD_HEIGHT = 26;

/**
 * Looks straight down on the boat from above, with `up` (a compass heading: the wind's source, or the bow) at
 * the top of the picture. The boat sits a little below the middle so more water shows ahead of it.
 */
export function overheadView(camera: PerspectiveCamera, boat: Boat, up: number) {
  const ahead = unit(up);
  const at = toWorld(boat.x + ahead.x * 3, boat.z + ahead.z * 3, 0);
  camera.position.set(at.x, OVERHEAD_HEIGHT, at.z);
  // Sim z is north and Three's −Z is north, so a compass direction (x, z) is (x, 0, −z) in the scene.
  camera.up.set(ahead.x, 0, -ahead.z);
  camera.lookAt(at);
}

/**
 * How much to raise the camera so no rival sits on the sight line from the camera to Tom Tom.
 * Works in the horizontal plane (Three x/z); `backX/backZ` is the camera offset behind the boat.
 */
export function sightLineLift(tx: number, tz: number, backX: number, backZ: number, others: readonly Boat[]) {
  const length2 = backX * backX + backZ * backZ;
  let lift = 0;
  for (const other of others) {
    // Rival in Three space, relative to Tom Tom: sim z is north, Three −Z is north.
    const rx = other.x - tx;
    const rz = -other.z - tz;
    const t = (rx * backX + rz * backZ) / length2;
    if (t <= 0.08 || t >= 1) continue; // not between the camera and Tom Tom
    const across = Math.hypot(rx - backX * t, rz - backZ * t);
    if (across >= CLEAR_RADIUS) continue;
    lift = Math.max(lift, MAX_LIFT * (1 - across / CLEAR_RADIUS) * Math.min(1, t / 0.25));
  }
  return lift;
}

/** Keep space below the hull for the boat name, even in a narrow preview. */
export function frameSabot(camera: PerspectiveCamera, boat: Boat) {
  const yaw = yawFor(boat.heading) + 0.48;
  const distance = Math.max(5.38, 3.9 / camera.aspect);
  const x = boat.x, z = -boat.z;
  camera.position.set(x - Math.cos(yaw) * distance, 1.88, z + Math.sin(yaw) * distance);
  camera.lookAt(x, 1.51, z);
}

/** Fixed views of the player's boat for art checks: `?debugCam=abeam` and friends. Camera only. */
const DEBUG_VIEWS: Record<string, { right: number; up: number; back: number; lookUp: number }> = {
  river: { right: 5.6, up: 1.12, back: 2.65, lookUp: 1.37 },
  transom: { right: 1.65, up: .84, back: 2.94, lookUp: .63 },
  helm: { right: 1.14, up: .86, back: 1.96, lookUp: .32 },
  tiller: { right: -1.15, up: 1.54, back: 1.56, lookUp: .36 },
  regatta: { right: 18, up: 3.15, back: -2.8, lookUp: 1.45 },
  abeam: { right: 5.2, up: 1.5, back: -0.1, lookUp: 1.72 },
  port: { right: -5.2, up: 1.5, back: -0.1, lookUp: 1.72 },
  quarter: { right: 2.6, up: 1.5, back: 3.2, lookUp: 0.75 },
  portquarter: { right: -2.6, up: 1.5, back: 3.2, lookUp: 0.75 },
  cockpit: { right: 1.5, up: 1.9, back: 1.9, lookUp: 0.3 },
  bow: { right: -1.6, up: 1.1, back: -3.6, lookUp: 0.8 },
  // Close on one side for a livery: the name on the hull and the number on the sail both in view.
  livery: { right: 3.5, up: 1.0, back: 0.25, lookUp: 1.38 },
  portlivery: { right: -3.5, up: 1.0, back: 0.25, lookUp: 1.38 },
  // Closer still, on the painted name.
  name: { right: 2.1, up: 0.55, back: 0.2, lookUp: 0.3 },
  portname: { right: -2.1, up: 0.55, back: 0.2, lookUp: 0.3 },
};

/**
 * Fixed views of the river scenery, in sim metres (x east, z north) with heights above the water:
 * `?debugCam=club`, `aerial`, `across` and `maskedge`. Camera only.
 */
const SCENERY_VIEWS: Record<string, { from: [number, number, number]; at: [number, number, number] }> = {
  harbour: { from: [-470, 47, 238], at: [600, 4, -160] },
  yacht: { from: [-122, 2.1, -108], at: [-112, 3.6, -115] },
  coachroof: { from: [-117, 2.6, -115], at: [-113, 1.24, -113.8] },
  cruiser: { from: [164, 3.4, 22], at: [173, 1.9, 20] },
  villas: { from: [115, 6, -92], at: [148, 12, -125] },
  waterfront: { from: [91, 3.5, -79], at: [148, 9, -125] },
  moorings: { from: [-91, 2.3, -120], at: [-105, 6, -160] },
  // Looking back at the clubhouse and Longueville Wharf from the water off the point.
  club: { from: [-128, 4.5, 122], at: [-82, 5, 146] },
  foreshore: { from: [-209, 45, 84], at: [-112, 1, 173] },
  launch: { from: [-127, 1.4, 126], at: [-111, 2, 149] },
  // High over Woolwich, looking north-west across the course to the Longueville point.
  aerial: { from: [300, 430, -520], at: [-40, 0, 70] },
  // From the club's deck across the river to the Hunters Hill bank, as in the owner's photos.
  across: { from: [-92, 6.5, 132], at: [-380, 6, -120] },
  // Over the water where the shore mask's west edge (x = −512 m) meets the sheltered north bank.
  maskedge: { from: [-436, 34, 296], at: [-540, 0, 344] },
  // High over the race course, looking north: all four marks, the start line and the bend of the river.
  course: { from: [28, 150, -95], at: [28, 0, -24] },
  // Low over the start, looking up the beat: gust and lull patches on the water near and far.
  breeze: { from: [-12, 24, -62], at: [30, 0, 4] },
};

export function debugView(name: string | null, camera: PerspectiveCamera, boat: Boat) {
  const scenery = name && Object.hasOwn(SCENERY_VIEWS, name) ? SCENERY_VIEWS[name] : undefined;
  if (scenery) {
    const [x, up, z] = scenery.from;
    toWorld(x, z, up, camera.position);
    camera.lookAt(toWorld(scenery.at[0], scenery.at[2], scenery.at[1]));
    return true;
  }
  if (name === "mark") {
    // Close on the top mark, with the sun behind the camera.
    const mark = markPoint(boat.course.marks[0]);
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
  const aft = name === "helm" ? 1.18 : name === "tiller" ? .94 : 0;
  camera.lookAt(centre.x + Math.sin(yaw)*aft, view.lookUp, centre.z + Math.cos(yaw)*aft);
  return true;
}

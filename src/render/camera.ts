// Chase camera. It rides just behind and above the boat on critically damped springs: it leads into a turn, draws
// in lower, closer and a little wider as the boat powers up, leans with her heel and breathes with the water. Its
// heading looks slightly toward the next race target, as the prototype's did.
import { PerspectiveCamera, Vector3 } from "three";
import { courseHeading, markPoint, raceTarget, type Boat } from "../sim/boat";
import { bearingTo, clamp, difference, radians, unit, wrap } from "../sim/math";
import { heelFor, toWorld, yawFor } from "./frame";
import { Spring } from "./spring";

const BACK = 8.4;
const UP = 3.05;
const FOV = 58;
/** Aim point ahead of the boat. Low and close, so Tom Tom sits above the control panel, not under it. */
const LOOK_AHEAD = 4.5;
const LOOK_UP = 0.64;
/** A rival this close to the sight line (m) lifts the camera so we look over its sail. */
const CLEAR_RADIUS = 1.8;
const MAX_LIFT = 4.8;
/** Height on Tom Tom, m, that the camera must see over a rival: the sailor's shoulders. */
const SEE = 0.7;
/** Seconds ahead the sight line is also tried, and how much each counts, so the lift starts before the rival does. */
const AHEAD = [[0, 1], [0.6, 0.95], [1.2, 0.8]] as const;
/** Degrees a second she swings at full rudder, near enough to say where the camera is going. */
const SWING = 32;
/** A rival this close to the camera itself (m, over the water) sends it up above her masthead. */
const NEAR_RADIUS = 3.4;
const NEAR_LIFT = 3.4;
/** A boat moved further than this between frames was put there (a reset, a tow), not sailed there. */
const JUMP = 4;
/** Degrees the camera rolls for each degree of heel, and the most it leans. */
const LEAN = 0.14;
const MAX_LEAN = 4.5;

/** What the camera feels besides the boat: all optional, so a bare `update(boat, dt)` is a plain chase. */
export interface Ride {
  /** Height of the water under the boat, metres, to breathe with. */
  heave?: number;
  /** The breeze on the boat against the race's own: above 1 in a gust. */
  gust?: number;
  /** Metres to sit to port of the boat, leaving the view over the bow clear. */
  side?: number;
  /** Come in closer (the "close camera" option). */
  close?: boolean;
  /** Reduced motion and fixed views: hold the lens, the horizon and the distance still. */
  calm?: boolean;
}

export class ChaseCamera {
  readonly camera: PerspectiveCamera;
  heading = 96;
  /** Degrees the view is turned from ahead, in [−180, 180), easing toward where the held Q and E keys look. */
  viewOffset = 0;
  private readonly glancing = new Set<"q" | "e">();
  /** Current extra height used to see over a rival between the camera and Tom Tom. */
  lift = 0;
  private readonly chase = new Spring(4.2);
  private readonly glanced = new Spring(11);
  private readonly followX = new Spring(14);
  private readonly followZ = new Spring(14);
  private readonly power = new Spring(1.8);
  private readonly lean = new Spring(3.2);
  private readonly bob = new Spring(3.5);
  private readonly beside = new Spring(2.8);
  private readonly lifted = new Spring(4);
  private snapping = true;
  private readonly target = new Vector3();
  private readonly look = new Vector3();

  constructor(aspect: number) {
    this.camera = new PerspectiveCamera(FOV, aspect, 0.1, 5000);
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
    this.glanced.snap(0);
    this.snapping = true;
    this.update(boat, 0);
  }

  update(boat: Boat, dt: number, others: readonly Boat[] = [], countdown = 0, ride: Ride = {}) {
    const snap = this.snapping;
    this.snapping = false;
    const to = (spring: Spring, goal: number) => snap ? spring.snap(goal) : spring.step(goal, dt);
    const calm = !!ride.calm;

    const goal = boat.finished ? null : raceTarget(boat);
    const bias = goal ? clamp(difference(bearingTo(boat.x, boat.z, goal), boat.heading), -7, 7) : 0;
    // The rudder says which way she is about to go, so the view starts round with it.
    const lead = calm ? 0 : boat.steer * 9 * clamp(boat.speed / 1.4, 0, 1);
    const viewHeading = wrap(boat.heading + bias * 0.66 + clamp(boat.boom * 10, -8, 8) + lead);
    const chaseHeading = wrap(snap ? this.chase.snap(viewHeading) : this.chase.turn(viewHeading, dt));
    this.viewOffset = difference(snap ? this.glanced.snap(this.glanceTarget) : this.glanced.turn(this.glanceTarget, dt), 0);
    // Blend the two views by time left, without feeding the blend back into the next frame.
    const t = clamp(countdown / 6, 0, 1);
    const wide = t * t * (3 - 2 * t);
    this.heading = wrap(chaseHeading + difference(courseHeading, chaseHeading) * wide + this.viewOffset);
    const extra = wide * Math.max(0, 1 / this.camera.aspect - 1);
    const yaw = yawFor(this.heading);

    // Follow the boat a touch behind, unless she was put somewhere else.
    toWorld(boat.x, boat.z, 0, this.target);
    if (!snap && Math.hypot(this.target.x - this.followX.x, this.target.z - this.followZ.x) > JUMP) {
      this.followX.snap(this.target.x);
      this.followZ.snap(this.target.z);
    }
    this.target.set(to(this.followX, this.target.x), 0, to(this.followZ, this.target.z));

    // How hard she is sailing: way on, and a gust in the sail.
    const pressing = boat.finished || boat.recover > 0 ? 0
      : clamp((boat.speed - 0.8) / 1.4 + clamp(((ride.gust ?? 1) - 1) * 1.5, -0.2, 0.3), 0, 1);
    const power = calm ? this.power.snap(0) : to(this.power, pressing);
    const fov = FOV + 6 * power;
    if (Math.abs(this.camera.fov - fov) > 0.005) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }

    // Bow is local −Z, so "behind" is +Z rotated by yaw; port is −X.
    const distance = BACK - 1.1 * power - (ride.close && !countdown ? 2.3 : 0) + wide * 5 + extra * 10;
    const height = UP - 0.5 * power - (ride.close && !countdown ? 0.75 : 0) + wide * 10 + extra * 10;
    const backX = Math.sin(yaw) * distance;
    const backZ = Math.cos(yaw) * distance;
    // The lens looks over the windward side, so the sail never stands between it and the way ahead.
    const portrait = Math.max(0, 1 - this.camera.aspect);
    const room = ride.side ?? 0;
    const side = to(this.beside, room * (0.8 + 0.3 * Math.sin(boat.boom)) - (room ? portrait * (0.8 + Math.sin(boat.boom)) : 0));
    const sideX = -Math.cos(yaw) * side, sideZ = Math.sin(yaw) * side;

    // Over any rig between here and her, now or in a moment as she turns and they sail on.
    let clear = nearLift(this.target.x + backX + sideX, this.target.z + backZ + sideZ, others);
    for (const [seconds, weight] of AHEAD) {
      const swung = yawFor(this.heading + (boat.finished ? 0 : boat.steer * SWING * seconds));
      const way = unit(boat.heading);
      clear = Math.max(clear, weight * sightLineLift(
        this.target.x + way.x * boat.speed * seconds, this.target.z - way.z * boat.speed * seconds,
        Math.sin(swung) * distance - Math.cos(swung) * side, Math.cos(swung) * distance + Math.sin(swung) * side,
        seconds ? others.map((other) => sailedOn(other, seconds)) : others, height));
    }
    this.lift = to(this.lifted, clear);

    // Breathe with the water under her, and with the pitch a wake gives her.
    const bob = calm ? this.bob.snap(0) : to(this.bob, clamp((ride.heave ?? 0) * 0.7 + (boat.trimPitch ?? 0) * 0.013, -0.2, 0.2));
    this.camera.position.set(this.target.x + backX + sideX, Math.max(1.2, height + this.lift + bob), this.target.z + backZ + sideZ);
    this.look.set(this.target.x - Math.sin(yaw) * LOOK_AHEAD + sideX, LOOK_UP + bob * 0.5,
      this.target.z - Math.cos(yaw) * LOOK_AHEAD + sideZ);
    // The overhead view turns the camera's up; the chase view keeps the sky up, then leans with her.
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.look);
    // Looking astern, her heel reads the other way round on screen.
    const heel = clamp(boat.heel * LEAN, -MAX_LEAN, MAX_LEAN) * Math.cos(radians(this.viewOffset)) * (1 - wide);
    const lean = calm ? this.lean.snap(0) : to(this.lean, heel);
    this.camera.rotateZ(heelFor(lean));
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

/** How much to raise the camera when a rival is right where it wants to be, so it never looks out of her sail. */
export function nearLift(x: number, z: number, others: readonly Boat[]) {
  let lift = 0;
  for (const other of others) {
    const gap = Math.hypot(other.x - x, -other.z - z);
    lift = Math.max(lift, NEAR_LIFT * clamp((NEAR_RADIUS - gap) / 1.4, 0, 1));
  }
  return lift;
}

/** Where a boat will be if she holds on as she is. */
function sailedOn(boat: Boat, seconds: number): Boat {
  const way = unit(boat.heading);
  return { ...boat, x: boat.x + way.x * boat.speed * seconds, z: boat.z + way.z * boat.speed * seconds };
}

/**
 * How much to raise the camera so no rival's hull or sail hides Tom Tom's sailor. Works in the horizontal plane
 * (Three x/z); `backX/backZ` is the camera's offset from her and `height` its height before any lift.
 */
export function sightLineLift(
  tx: number, tz: number, backX: number, backZ: number, others: readonly Boat[], height = UP,
) {
  const length2 = backX * backX + backZ * backZ;
  let lift = 0;
  for (const other of others) {
    // Sim z is north and Three's −Z is north.
    const way = unit(other.heading);
    const mastX = other.x + way.x * 0.75, mastZ = -(other.z + way.z * 0.75);
    const boom = radians(other.heading + 180) - other.boom;
    // Down the sail from the masthead to the end of the boom, which stands lower.
    for (let part = 0; part <= 3; part++) {
      const along = part / 3;
      const rx = mastX + Math.sin(boom) * 2.1 * along - tx;
      const rz = mastZ - Math.cos(boom) * 2.1 * along - tz;
      const t = (rx * backX + rz * backZ) / length2;
      if (t <= 0.08 || t >= 1) continue; // not between the camera and Tom Tom
      const across = Math.hypot(rx - backX * t, rz - backZ * t);
      if (across >= CLEAR_RADIUS) continue;
      const over = SEE + (4.6 - 3 * along - SEE) / Math.max(t, 0.2) - height;
      // Eased in from the side, so a rival crossing the line never jolts the view.
      const near = Math.min(1, (CLEAR_RADIUS - across) / 1.2) * Math.min(1, (t - 0.08) / 0.12);
      lift = Math.max(lift, clamp(over, 0, MAX_LIFT) * near);
    }
  }
  return lift;
}

/** Keep space below the hull for the boat name, even in a narrow preview. */
export function frameSabot(camera: PerspectiveCamera, boat: Boat) {
  if (camera.fov !== FOV) {
    camera.fov = FOV;
    camera.updateProjectionMatrix();
  }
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

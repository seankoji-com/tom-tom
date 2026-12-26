// Poses the rigged sailor from the sailing state, once for every sim tick, in the boat's frame
// (bow −Z, starboard +X, up +Y; see ../frame.ts).
//
// What a pose carries over from the one before (the eased weight, the duck, the pace of the joints) is carried
// from sim tick to sim tick at the sim's fixed step, never by rendered frame, so the sailor at a tick is the
// same at any display rate and in a replay.
//
// The rig (art/sailor, public/sailor.glb) has identity rest rotations, so each joint is given a
// rotation in the boat's frame and its local rotation is that with the parent's taken off.
// The trunk is placed from ./sailor-pose.ts; arms and legs are two-bone reaches (./sailor-ik.ts)
// to the tiller extension, the mainsheet, the cockpit floor and the hiking strap.
import { Euler, Quaternion, Vector3, type Object3D } from "three";
import { boomAngle, raceTarget, resetHeading, tackForWind, type Boat } from "../../sim/boat";
import { bearingTo, difference, radians } from "../../sim/math";
import { TICK, TICK_RATE } from "../../sim/race";
import { boarding, climbing, splashdown } from "../../sim/wash";
import { ease, EXTENSION_LEN, lerp, smoothstep } from "./dims";
import { aimRotation, lookRotation, solveTwoBone, uprightRotation } from "./sailor-ik";
import type { SwayPose } from "./sailor-sway";
import {
  boomDistance, boomSideSoon, boomSweepThreat, boomThreatAhead, capsizeProgress, capsizeRoll, glance, glare, headCeiling, HELM_CROSSING,
  inWater, lookAround, rightHandSteers, seatPose, SEATED_WEIGHT,
  type Cockpit, type SeatInput, type SeatPose,
} from "./sailor-pose";

/** Per-hand measures from the asset, in the rig's bind axes. */
export interface HandMeasure {
  /** From the wrist joint to where a held rope or tiller extension sits in the palm. */
  grip: number[];
  /** Wrist toward the knuckles. */
  finger: number[];
  /** Along the knuckles, little finger toward index finger. */
  across: number[];
  /** Out of the palm. */
  palm: number[];
}
export interface RigMeasures {
  hands: { l: HandMeasure; r: HandMeasure };
  /** Top of the cap in the bind pose. */
  capTop: number[];
}

/** What the sailor is doing this tick, for checks and debugging. */
export interface SailorState {
  /** 0 crossing the middle … 1 seated on the side. */
  seat: number;
  hike: number;
  /** 0 upright … 1 folded under the boom. */
  duck: number;
  /** 0 aboard … 1 in the water after a capsize. */
  swim: number;
  /** 1 when the right hand steers, 0 when the left does; in between during the change of hands. */
  rightSteers: number;
  /** Athwartships position of the hips. */
  x: number;
  /**
   * 0 when the pose drawn is the pose solved. Above zero the solved pose asked for more movement in the tick
   * than a body makes and the drawn one is following it: the largest turn still owed by a joint, radians, or
   * the part of the tick's movement held back.
   */
  behind: number;
}

const SIDES = ["_l", "_r"] as const;
const X = new Vector3(1, 0, 0);
const Z = new Vector3(0, 0, 1);
/** How far the collarbones slope down from square, radians. */
const SHOULDER_DROP = 0.09;
const Y = new Vector3(0, 1, 0);
const WRIST_LIMIT = 0.95;
/** How far forward a lone helm shifts for the tiller, metres. */
const TILLER_ROOM = 0.16;
/** Furthest and nearest the steering hand holds the extension from its hinge: a short grip shows past the hand. */
const HOLD_FAR = EXTENSION_LEN - 0.04;
const HOLD_NEAR = 0.22;
/** How quickly the elbow swings round the arm, and the hand turns on the wrist, toward where they want to be, per second. */
const ELBOW_RATE = 12;
const WRIST_RATE = 16;
/** And the most either does, radians per second, however far it has to go; likewise the head turning to look. */
const ELBOW_SWING = 8;
const WRIST_SWING = 10;
const LOOK_RATE = 5;
/** Least upward part of the direction the crew's elbows point, of 1: level or above. */
const ELBOW_UP = 0.1;
/** Frames of the sim's weight remembered for a sailor who moves after another (see Cockpit.follows). */
const PAST = 256;
/** Cosine of the most the neck turns the head from where the chest faces (about 72°). */
const NECK_TURN = 0.3;
/** Shoulder travel per radian the back leans, metres: how far a lean toward the tiller moves the steering arm. */
const LEAN_ARM = 0.33;
/** The boom counts as over the head, seen from above, within this distance of it. */
const BOOM_OVERHEAD = 0.2;
/** Nearest a hand's hold comes to its own shoulder. */
const SHOULDER_CLEAR = 0.17;
/** Height of the hiking strap above the cockpit floor at the sailor's feet. */
export const STRAP_ABOVE_FLOOR = 0.085;
/** How far to the sailor's side of the strap the ankles stay, so the webbing crosses the instep. */
const STRAP_CLEAR = 0.06;
/**
 * Furthest forward a lone helm's feet go, taken midway between them: the mainsheet's coil lies against the thwart
 * forward of this (./hull.ts SHEET_TAIL).
 */
const COIL_CLEAR_Z = 0.29;
/**
 * How fast the sailor moves about the boat, however fast the sim's weight moves: the hips' speed, metres per
 * second, and how fast the trunk turns and leans, radians per second. Crossing the boat takes about 0.6 s.
 */
const HIP_PACE = 1.9;
const LEAN_PACE = 5.5;
/**
 * The most the pose as drawn changes, whatever the solver asks for: any joint's turn in the boat's frame,
 * radians per second (23° in a tick); the hips' travel and either elbow's, metres per second (5.5 cm and
 * 7.5 cm in a tick). Sailing along the solved pose is inside these and is drawn as solved. A jump in what
 * the sailor is asked to do (the helm centred in one tick, the boat righted and reset) is followed at this pace,
 * the hands leaving what they hold and coming back to it.
 */
const TURN_LIMIT = ((23 * Math.PI) / 180) * 60;
const HIP_LIMIT = 0.055 * 60;
const ELBOW_LIMIT = 0.075 * 60;

// Scratch values: one pose is solved at a time, so these are shared by every sailor.
const v1 = new Vector3();
const v2 = new Vector3();
const v3 = new Vector3();
const pole = new Vector3();
const mid = new Vector3();
const end = new Vector3();
const normal = new Vector3();
const facing = new Vector3();
const outboard = new Vector3();
const up = new Vector3();
const pelvisUp = new Vector3();
const left = new Vector3();
const chestForward = new Vector3();
const worldUp = new Vector3();
const lookWanted = new Vector3();
const tillerGrip = new Vector3();
const sheetHold = new Vector3();
const tillerAxis = new Vector3();
const sheetAxis = new Vector3();
const handTarget = new Vector3();
const barAxis = new Vector3();
const fingerDir = new Vector3();
const wrist = new Vector3();
const footTarget = new Vector3();
const toe = new Vector3();
const footUp = new Vector3();
const gripOffset = new Vector3();
const pelvisLeft = new Vector3();
const headAt = new Vector3();
const holdAt = new Vector3();
const tillerHold = new Vector3();
const tillerTipNow = new Vector3();
const chestAhead = new Vector3();
const nearest = new Vector3();
const alongArm = new Vector3();
const elbowWanted = new Vector3();
const elbowNow = new Vector3();
const reachLean = new Vector3();
const missBy = new Vector3();
const q1 = new Quaternion();
const q2 = new Quaternion();
const qIdeal = new Quaternion();
const handRotation = new Quaternion();
const palms = [new Vector3(), new Vector3()];
const swayTurn = new Euler();
// Seats, likewise: the one sat in this tick, and the two compared in pacing the weight (see pacedWeight).
const seatInput: SeatInput = { weight: 0, fore: 0, windward: 1 };
const seatNow = {} as SeatPose;
const seatFrom = {} as SeatPose;
const seatTo = {} as SeatPose;
/** The seat for a weight, left in `into`. */
function seatFor(weight: number, fore: number, windward: number, cockpit: Cockpit, into: SeatPose) {
  seatInput.weight = weight;
  seatInput.fore = fore;
  seatInput.windward = windward;
  return seatPose(seatInput, cockpit, into);
}

class Limb {
  readonly upperRest = new Vector3();
  readonly lowerRest = new Vector3();
  readonly hinge = new Vector3();
  readonly upperLen: number;
  readonly lowerLen: number;
  constructor(readonly root: number, readonly middle: number, readonly tip: number, offsets: Vector3[]) {
    this.upperRest.copy(offsets[middle]);
    this.lowerRest.copy(offsets[tip]);
    this.upperLen = this.upperRest.length();
    this.lowerLen = this.lowerRest.length();
    this.hinge.crossVectors(this.upperRest, this.lowerRest).normalize();
    this.upperRest.normalize();
    this.lowerRest.normalize();
  }
}

export class SailorRig {
  /** Where the tiller extension and the mainsheet are held this tick, in the boat's frame. */
  readonly tillerHand = new Vector3();
  readonly sheetHand = new Vector3();
  /** Top of the cap, in the boat's frame. */
  readonly headTop = new Vector3();
  /** The hips and ankles as last drawn, in the boat's frame. */
  readonly hips = new Vector3();
  readonly feet = [new Vector3(), new Vector3()];
  readonly state: SailorState = { seat: 1, hike: 0, duck: 0, swim: 0, rightSteers: 1, x: 0, behind: 0 };
  /** False draws each tick's solved pose as it is, however far it is from the last: for checks of the solver alone. */
  follows = true;

  private readonly bones: Object3D[] = [];
  private readonly index = new Map<string, number>();
  private readonly parent: number[] = [];
  private readonly offset: Vector3[] = [];
  private readonly q: Quaternion[] = [];
  private readonly p: Vector3[] = [];
  private readonly arms: Limb[];
  private readonly legs: Limb[];
  private readonly grip: Vector3[];
  private readonly handFinger: Vector3[];
  private readonly handAcross: Vector3[];
  // What carries each arm from one tick to the next: which way the elbow points (in the chest's frame), how the
  // hand is turned on the wrist (in the forearm's frame) and which way round it wraps what it holds. Each is
  // kept twice, as it was last tick and as solved this tick, so the arms can be solved again within a tick.
  private readonly elbowWas = [new Vector3(), new Vector3()];
  private readonly elbow = [new Vector3(), new Vector3()];
  private readonly wristWas = [new Quaternion(), new Quaternion()];
  private readonly wristTurn = [new Quaternion(), new Quaternion()];
  private readonly wrapWas = [1, 1];
  private readonly wrap = [1, 1];
  private readonly capTop = new Vector3();
  private readonly look = new Vector3(0, 0, -1);
  // The pose as drawn last tick, which this tick's solved pose is followed from (see follow): each joint's
  // rotation and place in the boat's frame. `aim` is scratch for the pose being tried.
  private readonly shownQ: Quaternion[] = [];
  private readonly shownP: Vector3[] = [];
  private readonly aimQ: Quaternion[] = [];
  private readonly aimHips = new Vector3();
  /** How far the change of hands has gone for the lines: 0 the left hand has the extension, 1 the right. */
  private handsMix = 1;
  /** Whether the pose drawn has a sway laid over it, and where the tick itself put the hands and the cap. */
  private swayed = false;
  private readonly stillTiller = new Vector3();
  private readonly stillSheet = new Vector3();
  private readonly stillHead = new Vector3();
  private weight = 0;
  private duck = 0;
  private duckWanted = 0;
  private swim = 0;
  private rightSteers = true;
  private swap = 1;
  private boomRate = 0;
  private lastBoom = 0;
  private lastSheet = 0;
  private hauling = 0;
  private sink = 0;
  private tuck = 0;
  /** False until a pose has been drawn that the next can carry on from. */
  private started = false;
  /** The sim tick last posed for; not a number when there is none to carry on from. */
  private tick = NaN;
  // Where the sim's weight was over the last moments, oldest first, for a sailor who moves after another.
  private readonly pastWeight = new Float32Array(PAST);
  private readonly pastStep = new Float32Array(PAST);
  private pastCount = 0;
  /** The cockpit's measures where the sailor sits, for the fore-and-aft weight they were last worked out for. */
  private cockpit: Cockpit | null = null;
  private cockpitFore = NaN;

  /**
   * @param root an object whose descendants are the rig's joints, found by name
   * @param cockpitAt cockpit measures where the sailor sits for a fore-and-aft weight (−1 aft … 1 forward)
   * @param phase offsets this sailor's glances and breathing from the others'
   * @param crew true for the second child in a two-up boat, who sits, hikes and ducks with the boat but
   *   holds neither the tiller extension nor the mainsheet
   */
  constructor(
    root: Object3D, measures: RigMeasures, private readonly cockpitAt: (fore: number) => Cockpit, private readonly phase = 0,
    private readonly crew = false,
  ) {
    const visit = (object: Object3D, parent: number) => {
      let me = parent;
      if ((object as { isBone?: boolean }).isBone) {
        me = this.bones.length;
        this.bones.push(object);
        this.index.set(object.name, me);
        this.parent.push(parent);
        this.offset.push(object.position.clone());
        this.q.push(new Quaternion());
        this.p.push(new Vector3());
        this.shownQ.push(new Quaternion());
        this.shownP.push(new Vector3());
        this.aimQ.push(new Quaternion());
      }
      for (const child of object.children) visit(child, me);
    };
    visit(root, -1);
    const j = (name: string) => {
      const found = this.index.get(name);
      if (found === undefined) throw new Error("sailor rig has no joint " + name);
      return found;
    };
    this.arms = SIDES.map((s) => new Limb(j("upper_arm" + s), j("forearm" + s), j("hand" + s), this.offset));
    this.legs = SIDES.map((s) => new Limb(j("thigh" + s), j("shin" + s), j("foot" + s), this.offset));
    const hands = [measures.hands.l, measures.hands.r];
    this.grip = hands.map((h) => new Vector3().fromArray(h.grip));
    this.handFinger = hands.map((h) => new Vector3().fromArray(h.finger));
    this.handAcross = hands.map((h) => new Vector3().fromArray(h.across));
    // Hands closed round what they hold: the fingers curl toward the palm, the thumb closes across it.
    SIDES.forEach((s, i) => {
      const finger = this.handFinger[i];
      const palm = v1.fromArray(hands[i].palm);
      const curl = v2.crossVectors(finger, palm).normalize();
      this.bones[j("fingers" + s)].quaternion.setFromAxisAngle(curl, 1.05);
      this.bones[j("fingers2" + s)].quaternion.setFromAxisAngle(curl, 1.3);
      const thumb = v3.copy(this.offset[j("thumb" + s)]);
      const turn = Math.sign(thumb.cross(finger).dot(palm)) || 1;
      this.bones[j("thumb" + s)].quaternion.setFromAxisAngle(finger, -0.55 * turn);
    });
    // Top of the cap, relative to the head joint.
    let head = j("head");
    this.capTop.fromArray(measures.capTop);
    while (head >= 0) {
      this.capTop.sub(this.offset[head]);
      head = this.parent[head];
    }
  }

  /** A point given in a foot joint's frame, in the boat's frame as last drawn: for the strap laid over the boot. */
  onFoot(i: number, local: Vector3, out: Vector3) {
    const tip = this.legs[i].tip;
    return out.copy(local).applyQuaternion(this.q[tip]).add(this.p[tip]);
  }

  private joint(name: string) {
    return this.index.get(name)!;
  }

  /** Top of the cap in the head joint's own frame (+Z the way the face looks, +Y up the head). */
  get capTopOnHead(): Readonly<Vector3> {
    return this.capTop;
  }

  /** Gives a joint its rotation in the boat's frame and places it from its parent. */
  private place(name: string, rotation: Quaternion) {
    const i = this.joint(name);
    const parent = this.parent[i];
    this.q[i].copy(rotation);
    this.p[i].copy(this.offset[i]).applyQuaternion(this.q[parent]).add(this.p[parent]);
    return i;
  }

  /**
   * Pose about the hips in the water. `swimming` 0 to 1 blends treading water in place (legs hanging nearly straight
   * and kicking in turn, hands sculling) into swimming along: leaning forward on the life jacket with the head up,
   * hands paddling ahead in turn and legs kicking out behind. `seated` 0 to 1 then brings the sailor up to sit, on the
   * RIB's tube or the upturned hull. The boat places the hips.
   */
  private treadWater(age: number, seated: number, swimming = 0) {
    const pull = Math.sin(Math.PI * seated);
    const swim = swimming * (1 - seated);
    const stroke = Math.sin(age * 5 + this.phase) * (1 - seated);
    const pelvis = this.joint("pelvis");
    this.p[pelvis].set(0, 0, 0);
    // The life jacket keeps a swimmer's chest up, so she leans forward but never lies flat.
    const lean = 0.9 * swim;
    this.q[pelvis].setFromAxisAngle(X, lean);
    for (const name of ["spine_01", "spine_02", "chest"]) this.place(name, this.q[pelvis]);
    // Chin up, looking where she is going.
    this.place("neck", q1.setFromAxisAngle(X, lean * 0.5));
    this.place("head", q1.setFromAxisAngle(X, lean * 0.15));
    for (const [i, side] of SIDES.entries()) {
      const sign = i ? -1 : 1;
      const arm = this.arms[i], leg = this.legs[i];
      const shoulder = this.place("clavicle" + side, this.q[pelvis]);
      this.p[arm.root].copy(this.offset[arm.root]).applyQuaternion(this.q[shoulder]).add(this.p[shoulder]);
      // Each hand in turn reaches ahead at the surface and pulls back under the chest.
      const paddle = age * 4.4 + this.phase + i * Math.PI;
      pole.set(sign, -1, -.4 * (1 - swim));
      handTarget.set(sign * (.37 + .11 * stroke), .22 + .06 * stroke, .24 - .09 * stroke)
        .lerp(v1.set(sign * (.17 + .04 * Math.sin(paddle)), .03 + .12 * Math.sin(paddle), .5 + .22 * Math.cos(paddle)), swim)
        .lerp(v1.set(sign * .21, .07 + .08 * pull, .24 + .14 * pull), seated);
      this.reach(arm, handTarget);
      this.q[arm.tip].copy(this.q[arm.middle]);
      this.p[leg.root].copy(this.offset[leg.root]).applyQuaternion(this.q[pelvis]);
      // Treading, the legs hang almost straight and kick in turn; swimming, they trail behind and flutter.
      const reach = 0.92 * (leg.upperLen + leg.lowerLen);
      const kick = Math.sin(age * 6 + this.phase + i * Math.PI);
      v2.set(0, -1, 0).applyQuaternion(this.q[pelvis]);
      footTarget.set(sign * .04, -reach, .16 * kick).add(this.p[leg.root])
        .lerp(v1.copy(this.p[leg.root]).addScaledVector(v2, reach).add(v2.set(0, .1 * kick, 0)), swim)
        .lerp(v1.set(.12 * sign, -.33 + .24 * pull, .32), seated);
      // Knees bend toward the front of the body.
      pole.set(.12 * sign, 0, 1).applyQuaternion(this.q[pelvis]);
      this.reach(leg, footTarget);
      this.q[leg.tip].identity().slerp(this.q[leg.middle], swim);
    }
  }

  /** Solves a limb to `target`, sets its two bones and returns where its end joint landed (in `end`). */
  private reach(limb: Limb, target: Vector3) {
    const root = this.p[limb.root];
    const reached = solveTwoBone(root, target, pole, limb.upperLen, limb.lowerLen, mid, end, normal);
    v1.copy(mid).sub(root);
    v2.copy(end).sub(mid);
    aimRotation(limb.upperRest, limb.hinge, v1, normal, this.q[limb.root]);
    aimRotation(limb.lowerRest, limb.hinge, v2, normal, this.q[limb.middle]);
    this.p[limb.middle].copy(mid);
    this.p[limb.tip].copy(end);
    return reached;
  }

  /** Brings a direction of looking to within the neck's turn of the chest: `cos` is the cosine of the most it turns. */
  private withinNeck(direction: Vector3, cos: number) {
    const ahead = direction.dot(chestForward);
    if (ahead >= cos) return;
    v1.copy(direction).addScaledVector(chestForward, -ahead);
    if (v1.lengthSq() < 1e-4) v1.copy(this.look).addScaledVector(chestForward, -this.look.dot(chestForward));
    if (v1.lengthSq() < 1e-4) v1.copy(left);
    direction.copy(chestForward).multiplyScalar(cos).addScaledVector(v1.normalize(), Math.sqrt(1 - cos * cos));
  }

  /**
   * Places the hips, spine and head. Kept apart from the limbs so it can be run again, lower, when the boom
   * is found to be over the head.
   * @param sink extra drop of the hips, metres
   * @param tuck extra forward fold of the back, radians
   * @param glancing false on a repeat run, so the eased look direction moves once per tick
   */
  private poseTrunk(
    boat: Boat, time: number, step: number, seat: SeatPose, cockpit: Cockpit, lee: number, sink: number, tuck: number,
    glancing: boolean,
  ) {
    const side = seat.side;
    const duck = this.duck;
    const swim = this.swim;
    const breath = 0.02 * Math.sin(time * 1.75 + this.phase);
    // Never quite still: small shifts to stay balanced, two slow waves that do not repeat together.
    const balance = 0.022 * Math.sin(time * 0.93 + this.phase * 2.1) + 0.012 * Math.sin(time * 2.31 + this.phase);
    const cross = glare(boat, this.tick);
    const turn = seat.facing * (1 - 0.3 * duck);
    const crossing = cockpit.crossing ?? HELM_CROSSING;
    const leanForward = lerp(seat.leanForward, crossing.pitch, duck) + breath + tuck;
    // A gust lays her over, and the sailor leans out against it at once, more than the seat alone asks.
    const gust = smoothstep(4, 16, Math.abs(boat.heel)) * seat.seat * (1 - this.swim);
    const leanOut = (seat.leanOut + 0.09 * gust + balance * seat.seat * (1 - this.swim)) * (1 - duck);
    facing.set(-side * Math.sin(turn), 0, -Math.cos(turn));
    if (cross) {
      const delta = cross.bearing + side * turn;
      const twist = Math.atan2(Math.sin(delta), Math.cos(delta));
      facing.applyAxisAngle(Y, -Math.max(-0.58, Math.min(0.58, twist)) * cross.weight * (1 - duck));
    }
    outboard.set(side, 0, 0);
    up.set(0, Math.cos(leanForward) * Math.cos(leanOut), 0)
      .addScaledVector(facing, Math.sin(leanForward))
      .addScaledVector(outboard, Math.sin(leanOut) * Math.cos(leanForward))
      .normalize();
    // Leaning toward the tiller, when the steering arm cannot otherwise reach its extension (see update).
    up.add(reachLean).normalize();
    // Which way the chest faces with the back folded that far: toward `facing`, tipped down with the fold. The
    // spine alone does not say: folded to the horizontal and past it, "as near `facing` as the spine allows"
    // has no answer and then the opposite one, and the trunk rolls over on its back.
    chestAhead.copy(facing).multiplyScalar(Math.cos(leanForward)).addScaledVector(Y, -Math.sin(leanForward));
    const hips = this.p[this.joint("pelvis")];
    hips.set(
      seat.x * (1 - 0.42 * duck * seat.seat),
      // Never lower than the crossing crouch can go, whatever sink is left over from ducking up on the side.
      Math.max(lerp(seat.y, cockpit.floorY + crossing.hip, duck) - sink, cockpit.floorY + crossing.hip - crossing.sink),
      seat.z - crossing.duckAhead * duck * seat.seat,
    );

    // In the water after a capsize: upright in the world beside the cockpit, facing the boat.
    if (swim > 0.001) {
      v1.set(lee * 0.3, 0.47, cockpit.swimZ ?? cockpit.seatZ - 0.2);
      hips.lerp(v1, swim);
      facing.lerp(v1.set(0, -1, 0), swim).normalize();
      up.lerp(v1.copy(worldUp).addScaledVector(facing, 0.22), swim).normalize();
      chestAhead.lerp(facing, swim).normalize();
    }
    pelvisUp.copy(Y).lerp(up, 0.45).lerp(up, swim).normalize();

    const root = this.joint("root");
    this.q[root].identity();
    this.p[root].set(0, 0, 0);
    const pelvis = this.joint("pelvis");
    uprightRotation(pelvisUp, v1.copy(facing).lerp(chestAhead, 0.45).lerp(chestAhead, swim), this.q[pelvis]);
    uprightRotation(up, chestAhead, qIdeal);
    this.place("spine_01", q1.copy(this.q[pelvis]).slerp(qIdeal, 0.35));
    this.place("spine_02", q1.copy(this.q[pelvis]).slerp(qIdeal, 0.7));
    const chest = this.place("chest", qIdeal);
    left.set(1, 0, 0).applyQuaternion(this.q[chest]);
    chestForward.set(0, 0, 1).applyQuaternion(this.q[chest]);

    // ── Head: glance at the telltales, the next mark and ahead; look under the boom when ducking ──
    const neck = this.place("neck", this.q[chest]);
    headAt.copy(this.offset[this.joint("head")]).applyQuaternion(this.q[neck]).add(this.p[neck]);
    const sin = Math.sin(boat.boom);
    const cos = Math.cos(boat.boom);
    const what = glance(time + this.phase * 1.7);
    if (what === "telltales") lookWanted.set(sin * 0.5, 1.85, cockpit.mastZ + cos * 0.5).sub(headAt);
    else if (what === "mark" && !boat.finished) {
      const bearing = radians(difference(bearingTo(boat.x, boat.z, raceTarget(boat)), boat.heading));
      lookWanted.set(Math.sin(bearing), -0.04, -Math.cos(bearing));
    } else {
      const around = lookAround(time + this.phase * 1.7);
      if (around) lookWanted.copy(facing).applyAxisAngle(Y, around.turn).setY(around.lift);
      else lookWanted.set(sin * 0.25, 0.02, -1);
    }
    if (cross) {
      const angle = cross.bearing + cross.shake;
      lookWanted.normalize().lerp(v1.set(Math.sin(angle), -0.12, -Math.cos(angle)), cross.weight);
    }
    lookWanted.normalize();
    // The eyes do the rest of the looking up: the head tips back only so far.
    lookWanted.y = Math.min(lookWanted.y, 0.2);
    lookWanted.normalize();
    lookWanted.lerp(v1.copy(facing).multiplyScalar(0.9).addScaledVector(Y, -0.42 - tuck), duck).normalize();
    lookWanted.lerp(v1.set(0, -0.8, -0.3 * lee), swim).normalize();
    // The neck turns only so far from the chest: a look further round than that stops at the edge of what it
    // can reach, on the side it is already looking when the thing looked at is dead astern.
    this.withinNeck(lookWanted, NECK_TURN);
    if (glancing) {
      if (!this.started) this.look.copy(lookWanted);
      else {
        // Turned toward where it wants to look at a limited pace, about the axis between the two, so the head
        // comes round the same way whether the glance moves a little or right across.
        const angle = this.look.angleTo(lookWanted);
        const turn = Math.min(angle * (1 - Math.exp(-4.5 * step)), LOOK_RATE * step);
        if (angle > 1e-4 && angle < Math.PI - 0.05) this.look.applyAxisAngle(v1.crossVectors(this.look, lookWanted).normalize(), turn);
        else if (angle >= Math.PI - 0.05) this.look.lerp(chestForward, 0.2);
        this.look.normalize();
        // The chest may have turned away under a look that has not caught up.
        this.withinNeck(this.look, NECK_TURN - 0.1);
      }
    }
    // The head stays nearer level than the back, as the eyes want the horizon.
    lookRotation(this.look, v1.copy(Y).lerp(up, 0.35 + 0.65 * swim), qIdeal);
    this.place("neck", q1.copy(this.q[chest]).slerp(qIdeal, 0.45));
    const head = this.place("head", qIdeal);
    this.headTop.copy(this.capTop).applyQuaternion(this.q[head]).add(this.p[head]);
  }

  /**
   * Moves a hold on the tiller extension (in `holdAt`) to where an arm can reach it without the extension
   * leaving its travel: along the straight line toward the reachable end of that travel nearest the shoulder.
   * The hand's grip point is past the wrist, so the arm's own length is a safe measure of reach.
   */
  private holdWithinReach(shoulder: Vector3, tillerTip: Vector3, arm: Limb) {
    const reach = arm.upperLen + arm.lowerLen - 0.006;
    v1.copy(holdAt).sub(shoulder);
    const c = v1.lengthSq() - reach * reach;
    if (c <= 0) return;
    nearest.copy(shoulder).sub(tillerTip);
    const away = nearest.length();
    if (away < 1e-4) return;
    nearest.multiplyScalar(Math.min(HOLD_FAR, Math.max(HOLD_NEAR, away)) / away).add(tillerTip);
    // First point of the line from the hold to `nearest` that is within reach of the shoulder.
    v2.copy(nearest).sub(holdAt);
    const a = v2.lengthSq();
    const b = 2 * v1.dot(v2);
    const inside = b * b - 4 * a * c;
    const t = a > 1e-10 && inside >= 0 ? Math.min(1, Math.max(0, (-b - Math.sqrt(inside)) / (2 * a))) : 1;
    holdAt.addScaledVector(v2, t);
  }

  /**
   * Which way an arm's elbow points this tick, left in `pole`. It heads for the wanted direction (`pole` on
   * the way in) by turning about the line from shoulder to hand at a limited rate from where it pointed last
   * tick, so the elbow never jumps: not when the wanted direction swings past the arm's own line, where a
   * pole on its own picks an arbitrary side.
   */
  private swingElbow(i: number, shoulder: Vector3, target: Vector3, step: number) {
    const chest = this.q[this.joint("chest")];
    this.elbow[i].copy(this.elbowWas[i]);
    alongArm.copy(target).sub(shoulder);
    if (alongArm.lengthSq() < 1e-8) return;
    alongArm.normalize();
    elbowWanted.copy(pole).addScaledVector(alongArm, -pole.dot(alongArm));
    const sure = elbowWanted.length() / pole.length();
    elbowNow.copy(this.elbowWas[i]).applyQuaternion(chest);
    elbowNow.addScaledVector(alongArm, -elbowNow.dot(alongArm));
    if (!this.started || elbowNow.lengthSq() < 1e-6) {
      if (sure < 1e-3) return;
      elbowNow.copy(elbowWanted).normalize();
    } else {
      elbowNow.normalize();
      if (sure > 1e-3) {
        elbowWanted.normalize();
        const angle = Math.atan2(v1.crossVectors(elbowNow, elbowWanted).dot(alongArm), elbowNow.dot(elbowWanted));
        // The nearer the wanted direction is to the arm's line, the less it says about where the elbow belongs.
        const swing = angle * (1 - Math.exp(-ELBOW_RATE * step)) * smoothstep(0.02, 0.35, sure);
        elbowNow.applyAxisAngle(alongArm, Math.sign(swing) * Math.min(Math.abs(swing), ELBOW_SWING * step));
      }
    }
    // The crew's elbows never point down: folded forward, the thwart is under its arms.
    if (this.crew && elbowNow.y < ELBOW_UP) {
      elbowNow.y = ELBOW_UP;
      elbowNow.addScaledVector(alongArm, -elbowNow.dot(alongArm));
      if (elbowNow.lengthSq() > 1e-6) elbowNow.normalize();
      else elbowNow.copy(elbowWanted);
    }
    pole.copy(elbowNow);
    this.elbow[i].copy(elbowNow).applyQuaternion(q1.copy(chest).invert());
  }

  /**
   * Keeps a hold `clear` off a shoulder. A hold passing through the shoulder (as between the thwart and the
   * tiller, climbing back aboard) leaves a folded arm no direction to lie in. It is pushed straight out from
   * the shoulder, and the deeper inside it would be, the more toward in front and below: a hold that comes
   * through the shoulder is taken round it on that side, and nowhere jumps from one side to the other.
   */
  private clearOfShoulder(hold: Vector3, shoulder: Vector3, clear: number) {
    v1.copy(hold).sub(shoulder);
    const off = v1.length();
    if (off >= clear) return;
    v2.copy(chestForward).addScaledVector(up, -0.7).normalize();
    v1.addScaledVector(v2, clear - off);
    if (v1.lengthSq() < 1e-8) v1.copy(v2);
    hold.copy(shoulder).addScaledVector(v1.normalize(), clear);
  }

  /**
   * Solves one arm so that its hand's grip is on `handTarget`, wrapped round `barAxis`, and leaves the grip's
   * place in `palms`.
   */
  private solveArm(i: number, step: number) {
    const sign = i === 0 ? 1 : -1; // 0 = left arm (the rig's +X), 1 = right
    const arm = this.arms[i];
    const shoulder = this.p[arm.root];
    this.clearOfShoulder(handTarget, shoulder, SHOULDER_CLEAR);
    // Elbow down by the ribs, a little out and back: further back for the hand drawing in the sheet than for the
    // one on the tiller, which would otherwise wing out behind.
    const steering = this.crew ? 0 : i === 1 ? this.swap : 1 - this.swap;
    pole.copy(up).multiplyScalar(-0.8 + 0.35 * this.duck).addScaledVector(left, sign * (0.55 + 0.45 * this.duck)).addScaledVector(chestForward, -0.45 + 0.3 * steering);
    // The crew folds forward over the thwart with its hands on its knees: its elbows go out, not down onto it.
    if (this.crew) pole.copy(left).multiplyScalar(sign).addScaledVector(chestForward, -0.5).addScaledVector(Y, 0.15);
    this.swingElbow(i, shoulder, handTarget, step);

    // The wrist goes where it puts the grip on the hold, which depends on how the hand is turned, and the
    // hand's turn is measured from the forearm. Settle the three together, starting from the hold itself.
    const forearm = this.q[arm.middle];
    this.reach(arm, handTarget);
    for (let pass = 0; pass < 2; pass++) {
      handRotation.copy(forearm).multiply(this.wristWas[i]);
      wrist.copy(this.grip[i]).applyQuaternion(handRotation).negate().add(handTarget);
      this.reach(arm, wrist);
    }
    // Turn the hand to wrap what it holds, as far as the wrist bends. The hand keeps the way round it had,
    // unless that is clearly the wrong way for where the forearm now lies.
    fingerDir.copy(this.p[arm.tip]).sub(this.p[arm.middle]).normalize();
    const lie = v1.copy(this.handAcross[i]).applyQuaternion(forearm).dot(barAxis);
    let wrap = this.wrapWas[i];
    if (!this.started || lie * wrap < -0.35) wrap = lie < 0 ? -1 : 1;
    this.wrap[i] = wrap;
    if (wrap < 0) barAxis.negate();
    v2.copy(fingerDir).addScaledVector(barAxis, -fingerDir.dot(barAxis));
    if (v2.lengthSq() < 1e-6) v2.copy(fingerDir);
    aimRotation(this.handFinger[i], this.handAcross[i], v2, barAxis, qIdeal);
    const bend = forearm.angleTo(qIdeal);
    q1.copy(forearm).slerp(qIdeal, bend > WRIST_LIMIT ? WRIST_LIMIT / bend : 1);
    q1.premultiply(q2.copy(forearm).invert());
    const turn = this.wristTurn[i].copy(this.wristWas[i]);
    if (this.started) {
      const owed = turn.angleTo(q1);
      turn.slerp(q1, Math.min(1 - Math.exp(-WRIST_RATE * step), owed > 1e-6 ? (WRIST_SWING * step) / owed : 1));
    } else turn.copy(q1);
    // Last pass: the wrist goes exactly where this hand puts its grip on the hold.
    handRotation.copy(forearm).multiply(turn);
    gripOffset.copy(this.grip[i]).applyQuaternion(handRotation);
    wrist.copy(handTarget).sub(gripOffset);
    this.reach(arm, wrist);
    this.q[this.joint("hand" + SIDES[i])].copy(handRotation);
    palms[i].copy(this.p[arm.tip]).add(gripOffset);
  }

  /**
   * Places a collarbone, let down from the chest's square shoulders as a relaxed child's are, and lifting a little
   * with each breath.
   */
  private shoulder(i: number) {
    const chest = this.joint("chest");
    const drop = SHOULDER_DROP - 0.025 * Math.sin((this.tick / TICK_RATE) * 1.75 + this.phase);
    q1.setFromAxisAngle(Z, i === 0 ? -drop : drop).premultiply(this.q[chest]);
    return this.place("clavicle" + SIDES[i], q1);
  }

  /**
   * The crew's arms: one hand works the mainsheet and the other braces on a knee. Both hold the boat when the
   * sailor is in the water.
   */
  private poseCrewArms(step: number, cockpit: Cockpit, lee: number, stroke: number, block: Vector3) {
    const hips = this.p[this.joint("pelvis")];
    const swim = this.swim;
    for (let i = 0; i < 2; i++) {
      const sign = i === 0 ? 1 : -1;
      const arm = this.arms[i];
      const clavicle = this.shoulder(i);
      this.p[arm.root].copy(this.offset[arm.root]).applyQuaternion(this.q[clavicle]).add(this.p[clavicle]);
      handTarget.copy(hips).addScaledVector(facing, 0.27).addScaledVector(left, sign * 0.115).addScaledVector(Y, 0.15);
      if (i === 0) handTarget.addScaledVector(facing, -0.11 * stroke).addScaledVector(Y, 0.08 + 0.06 * stroke);
      if (cockpit.footForward !== undefined) handTarget.z = Math.max(handTarget.z, cockpit.footForward + 0.02);
      if (i === 0) barAxis.copy(block).sub(handTarget).normalize();
      else barAxis.copy(left);
      if (swim > 0.001) {
        // Holding on to the thwart from forward of it, on the half the helm's hands are not on.
        handTarget.lerp(v1.set(-lee * (cockpit.holdSide ?? 1) * (0.12 + 0.2 * i), cockpit.sheerY - 0.08, cockpit.holdZ ?? cockpit.seatZ - 0.42), swim);
        barAxis.lerp(v1.set(1, 0, 0), swim).normalize();
      }
      this.solveArm(i, step);
    }
    return 0;
  }

  /**
   * Solves both arms for the trunk as it is posed: the steering hand to the tiller extension, the other to
   * the mainsheet. Nothing here feeds one tick's solved joints into the next. Only the elbow's direction and
   * the hand's turn on the wrist are carried over, each eased toward where this tick wants it; they are worked
   * out from last tick's values every time, so this can be run again in the same tick.
   * @returns how far the hand on the extension is from its hold, metres, with the offset left in `missBy`
   */
  private poseArms(
    boat: Boat, step: number, seat: SeatPose, cockpit: Cockpit, lee: number, tillerTip: Vector3, sheetBlock: Vector3,
    stroke: number,
  ) {
    if (this.crew) return this.poseCrewArms(step, cockpit, lee, stroke, sheetBlock);
    if (cockpit.follows !== undefined) stroke = 0;
    tillerTipNow.copy(tillerTip);
    const hips = this.p[this.joint("pelvis")];
    const duck = this.duck;
    const swim = this.swim;
    const inboard = -seat.side * seat.seat;
    tillerGrip.copy(hips)
      .addScaledVector(Y, 0.22 - 0.07 * (1 - seat.seat) - 0.06 * duck)
      .addScaledVector(v1.set(inboard, 0, 0), 0.31);
    tillerGrip.z += 0.1 + 0.16 * (1 - seat.seat);
    // Crossing under the boom the extension is held out toward the tiller, or it would lie along the forearm to the chest.
    tillerGrip.lerp(tillerTip, 0.26 * duck);
    v1.copy(tillerGrip).sub(tillerTip);
    const span = v1.length();
    if (span > HOLD_FAR) tillerGrip.copy(tillerTip).addScaledVector(v1, HOLD_FAR / span);
    else if (span < HOLD_NEAR) {
      tillerGrip.copy(tillerTip).addScaledVector(span > 1e-4 ? v1.divideScalar(span) : v1.set(0, 0.5, -0.86), HOLD_NEAR);
    }

    sheetHold.copy(hips)
      // Ducking, over the knees and ahead of them, so the rope runs clear of the legs.
      .addScaledVector(facing, 0.27 + 0.04 * boat.sheetLoad - 0.12 * stroke + 0.09 * duck)
      .addScaledVector(Y, 0.27 + 0.05 * stroke - 0.16 * (1 - seat.seat) * (1 - duck) - 0.02 * duck);
    sheetHold.z -= 0.13 * seat.seat;
    sheetAxis.copy(sheetBlock).sub(sheetHold).normalize();
    // Under load the sheet pulls the hand toward its block.
    sheetHold.addScaledVector(sheetAxis, 0.04 * boat.sheetLoad);

    // Where the extension is held: the comfortable place by the hip, or as near it as the steering arm
    // reaches. Halfway through a change of hands both hands are on it, so the hold passes from the one arm's
    // place to the other's and both hands go to the same point of the one rod.
    const toRight = smoothstep(0.42, 0.58, this.swap);
    for (let i = 0; i < 2; i++) {
      const arm = this.arms[i];
      const clavicle = this.shoulder(i);
      const shoulder = this.p[arm.root];
      shoulder.copy(this.offset[arm.root]).applyQuaternion(this.q[clavicle]).add(this.p[clavicle]);
      if (i === 0 ? toRight < 1 : toRight > 0) {
        holdAt.copy(tillerGrip);
        this.holdWithinReach(shoulder, tillerTip, arm);
        if (i === 0) tillerHold.copy(holdAt);
        else tillerHold.lerp(holdAt, toRight);
      }
    }
    if (toRight > 0 && toRight < 1) {
      // Midway, the shared hold is where both arms reach.
      holdAt.copy(tillerHold);
      for (let round = 0; round < 2; round++) {
        for (const arm of this.arms) this.holdWithinReach(this.p[arm.root], tillerTip, arm);
      }
      tillerHold.lerp(holdAt, 4 * toRight * (1 - toRight));
    }
    // The extension pivots on the tiller, so its hold can be anywhere within the rod's length of the tiller's
    // end: it is kept off the shoulder of each arm that is on it, and stays one hold for both hands.
    for (let i = 0; i < 2; i++) {
      const onIt = smoothstep(0, 0.4, i === 1 ? this.swap : 1 - this.swap);
      this.clearOfShoulder(tillerHold, this.p[this.arms[i].root], SHOULDER_CLEAR * onIt);
    }
    v1.copy(tillerHold).sub(tillerTip);
    const held = v1.length();
    if (held > HOLD_FAR) tillerHold.copy(tillerTip).addScaledVector(v1, HOLD_FAR / held);
    tillerAxis.copy(tillerHold).sub(tillerTip).normalize();

    let short = 0;
    missBy.set(0, 0, 0);
    for (let i = 0; i < 2; i++) {
      const steers = i === 1 ? this.swap : 1 - this.swap;
      // Changing hands: the hand taking the tiller arrives before the other lets go, and both are fully on
      // it for as long as the hold is passing from one to the other.
      const onTiller = smoothstep(0, 0.4, steers);
      handTarget.copy(sheetHold).lerp(tillerHold, onTiller);
      barAxis.copy(sheetAxis).lerp(tillerAxis, onTiller).normalize();
      if (swim > 0.001) {
        // Holding on to the thwart while in the water.
        handTarget.lerp(v1.set(-lee * (0.1 + 0.2 * i), cockpit.sheerY - 0.08, cockpit.holdZ ?? cockpit.seatZ - 0.5), swim);
        barAxis.lerp(v1.set(1, 0, 0), swim).normalize();
      }
      const held = onTiller * (1 - swim);
      this.solveArm(i, step);

      v1.copy(handTarget).sub(palms[i]);
      const miss = v1.length() * held;
      if (miss > short) {
        short = miss;
        missBy.copy(v1).multiplyScalar(held);
      }
    }
    this.handsMix = toRight;
    return short;
  }

  /**
   * Places every joint from the hips and the joints' rotations for a pose part of the way (`part`, 0 … 1) from
   * the one drawn last tick to the one aimed for, leaving it in `q` and `p`.
   */
  private blend(part: number) {
    const pelvis = this.joint("pelvis");
    for (let i = 0; i < this.bones.length; i++) {
      this.q[i].copy(this.shownQ[i]).slerp(this.aimQ[i], part);
      const parent = this.parent[i];
      if (i === pelvis) this.p[i].copy(this.shownP[i]).lerp(this.aimHips, part);
      else if (parent < 0) this.p[i].set(0, 0, 0);
      else this.p[i].copy(this.offset[i]).applyQuaternion(this.q[parent]).add(this.p[parent]);
    }
  }

  /** How far the further-travelling elbow is from where it was drawn, with the pose blended `part` of the way (see blend). */
  private elbowTravel(part: number) {
    this.blend(part);
    return Math.max(
      this.p[this.arms[0].middle].distanceTo(this.shownP[this.arms[0].middle]),
      this.p[this.arms[1].middle].distanceTo(this.shownP[this.arms[1].middle]),
    );
  }

  /**
   * Draws the solved pose (in `q` and `p`) no faster than a body moves. Each joint turns toward its solved
   * rotation by at most TURN_LIMIT and the hips travel by at most HIP_LIMIT; if an elbow would still travel
   * further than ELBOW_LIMIT, the whole pose goes only as far toward the solved one as keeps it within that.
   * A pose solved within the limits is drawn exactly as solved. The joints are then placed from the hips out,
   * so the skeleton stays whole; hands that could not keep up are, for those ticks, off what they hold.
   */
  private follow(step: number) {
    const pelvis = this.joint("pelvis");
    const count = this.bones.length;
    this.state.behind = 0;
    if (this.started && this.follows) {
      const turn = TURN_LIMIT * step;
      for (let i = 0; i < count; i++) {
        const angle = this.shownQ[i].angleTo(this.q[i]);
        this.aimQ[i].copy(this.q[i]);
        if (angle > turn) {
          this.aimQ[i].copy(this.shownQ[i]).slerp(this.q[i], turn / angle);
          this.state.behind = Math.max(this.state.behind, angle - turn);
        }
      }
      const travel = this.aimHips.copy(this.p[pelvis]).sub(this.shownP[pelvis]).length();
      this.aimHips.copy(this.p[pelvis]);
      const most = HIP_LIMIT * step;
      if (travel > most) this.aimHips.copy(this.shownP[pelvis]).lerp(this.p[pelvis], most / travel);
      const reach = ELBOW_LIMIT * step;
      if (this.elbowTravel(1) > reach) {
        let low = 0;
        let high = 1;
        for (let i = 0; i < 7; i++) {
          const part = (low + high) / 2;
          if (this.elbowTravel(part) > reach) high = part;
          else low = part;
        }
        this.blend(low);
        // Held back as a whole: behind by at least the part of the hips' and elbows' travel not made.
        this.state.behind = Math.max(this.state.behind, 1 - low);
      }
    }
    for (let i = 0; i < count; i++) {
      this.shownQ[i].copy(this.q[i]);
      this.shownP[i].copy(this.p[i]);
    }
  }

  /** The weight as it was `ago` seconds earlier: this tick's is remembered and the oldest still needed returned. */
  private earlier(weight: number, ago: number, step: number) {
    if (this.pastCount === PAST) {
      this.pastWeight.copyWithin(0, 1);
      this.pastStep.copyWithin(0, 1);
      this.pastCount--;
    }
    this.pastWeight[this.pastCount] = weight;
    this.pastStep[this.pastCount++] = step;
    // Drop what is older than needed: everything before the last entry that is at least `ago` old.
    let age = 0;
    let keep = this.pastCount - 1;
    while (keep > 0 && age + this.pastStep[keep] <= ago) age += this.pastStep[keep--];
    if (keep > 0) {
      this.pastWeight.copyWithin(0, keep, this.pastCount);
      this.pastStep.copyWithin(0, keep, this.pastCount);
      this.pastCount -= keep;
    }
    return this.pastWeight[0];
  }

  /**
   * How far the sailor's place in the boat may go this tick toward where the sim's weight is: all the way,
   * unless that moves the hips or turns the trunk faster than a body crosses a boat. Then only as far as that
   * pace allows, so a weight thrown across in a quarter of a second is followed by a sailor who takes half a
   * second and more, along the same path.
   */
  private pacedWeight(wanted: number, cockpit: Cockpit, fore: number, windward: number, step: number) {
    if (!this.started) return wanted;
    seatFor(this.weight, fore, windward, cockpit, seatFrom);
    if (this.withinPace(wanted, cockpit, fore, windward, step)) return wanted;
    let low = this.weight;
    let high = wanted;
    for (let i = 0; i < 8; i++) {
      const middle = (low + high) / 2;
      if (this.withinPace(middle, cockpit, fore, windward, step)) low = middle;
      else high = middle;
    }
    return low;
  }

  /** Whether the seat for `weight` is within a tick's movement of the seat the sailor is in (in `seatFrom`). */
  private withinPace(weight: number, cockpit: Cockpit, fore: number, windward: number, step: number) {
    const from = seatFrom;
    const to = seatFor(weight, fore, windward, cockpit, seatTo);
    const hips = HIP_PACE * step;
    const lean = LEAN_PACE * step;
    // The chest's direction over the water is what turns: facing is measured from the bow on either side.
    const turned = Math.abs(to.side * to.facing - from.side * from.facing);
    return Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) <= hips && turned <= lean
      && Math.abs(to.side * to.leanOut - from.side * from.leanOut) <= lean && Math.abs(to.leanForward - from.leanForward) <= lean;
  }

  /** Forgets the poses drawn so far: the next is the pose its own sim state asks for, as the first one was. */
  restart() {
    this.tick = NaN;
  }

  /**
   * What the next pose carries on from: every value a step reads that an earlier step left, as a list of
   * numbers. After `recall` of a list the rig goes on exactly as it did from the tick the list was made at,
   * which is how a replay taken back to a tick shows the sailor live play showed there. The joints themselves
   * are not put back: they are as drawn from the next step on.
   */
  remember(): number[] {
    const tape: number[] = [];
    this.memory(tape, false);
    return tape;
  }

  recall(tape: readonly number[]) {
    this.memory(tape as number[], true);
  }

  /** Writes what is carried from tick to tick to `tape`, or reads it back: one walk for both, so neither can miss a value. */
  private memory(tape: number[], back: boolean) {
    let at = 0;
    const n = (value: number) => (back ? tape[at++] : (tape[at++] = value));
    const v = (vector: Vector3) => vector.set(n(vector.x), n(vector.y), n(vector.z));
    const q = (turn: Quaternion) => turn.set(n(turn.x), n(turn.y), n(turn.z), n(turn.w));
    this.tick = n(this.tick);
    this.started = n(+this.started) > 0;
    this.weight = n(this.weight);
    this.duck = n(this.duck);
    this.duckWanted = n(this.duckWanted);
    this.swim = n(this.swim);
    this.rightSteers = n(+this.rightSteers) > 0;
    this.swap = n(this.swap);
    this.handsMix = n(this.handsMix);
    this.boomRate = n(this.boomRate);
    this.lastBoom = n(this.lastBoom);
    this.lastSheet = n(this.lastSheet);
    this.hauling = n(this.hauling);
    this.sink = n(this.sink);
    this.tuck = n(this.tuck);
    v(this.look);
    for (let i = 0; i < 2; i++) {
      v(this.elbowWas[i]);
      q(this.wristWas[i]);
      this.wrapWas[i] = n(this.wrapWas[i]);
    }
    for (let i = 0; i < this.bones.length; i++) {
      q(this.shownQ[i]);
      v(this.shownP[i]);
    }
    this.pastCount = n(this.pastCount);
    for (let i = 0; i < this.pastCount; i++) {
      this.pastWeight[i] = n(this.pastWeight[i]);
      this.pastStep[i] = n(this.pastStep[i]);
    }
  }

  /**
   * Poses the sailor from the sim state at a sim tick. The pose carries on from the one for the tick before:
   * called for every tick in turn, what is drawn at a tick depends on the race up to it and on nothing else.
   * For any other tick (the first, or after a jump in a replay) there is no pose to carry on from, and the
   * sailor is drawn as that tick's state alone asks.
   * @param tick the sim tick `boat` is the state of
   * @param tillerTip end of the tiller, where the extension is hinged
   * @param sheetBlock the ratchet block on the thwart that the mainsheet tail comes out of
   */
  step(boat: Boat, tick: number, tillerTip: Vector3, sheetBlock: Vector3, stride = 1) {
    if (tick !== this.tick + stride) this.started = false;
    this.tick = tick;
    const step = TICK * stride;
    const time = tick / TICK_RATE;
    const windward = boat.tack === "port" ? -1 : 1;
    const recovering = boat.recover > 0;

    // ── Inputs smoothed for the eye ──
    // While she is being righted the sim's weight is frozen; head for where the reset will seat the sailor.
    let weightWanted = boat.weight;
    if (recovering && capsizeProgress(boat.recover) > 0.5) {
      const resetTack = tackForWind(boat.from, resetHeading(boat), boat.tack);
      weightWanted = (resetTack === "port" ? -1 : 1) * SEATED_WEIGHT;
    }
    // The cockpit's measures change only as the weight goes fore and aft: worked out again then, kept otherwise.
    if (boat.fore !== this.cockpitFore) {
      this.cockpit = this.cockpitAt(boat.fore);
      this.cockpitFore = boat.fore;
    }
    const cockpit = this.cockpit!;
    if (!this.started) this.pastCount = 0;
    if (cockpit.follows) weightWanted = this.earlier(weightWanted, cockpit.follows, step);
    if (!this.started) {
      // Nothing to carry on from: everything eased from tick to tick starts where this tick's state puts it.
      this.weight = weightWanted;
      this.lastBoom = boat.boom;
      this.lastSheet = boat.sheet;
      this.rightSteers = weightWanted < 0;
      this.swap = this.rightSteers ? 1 : 0;
      this.boomRate = 0;
      this.hauling = 0;
      this.swim = inWater(boat.recover);
      this.sink = 0;
      this.tuck = 0;
    }
    this.weight = this.pacedWeight(ease(this.weight, weightWanted, recovering ? 5 : 14, step), cockpit, boat.fore, windward, step);
    this.boomRate = ease(this.boomRate, (boat.boom - this.lastBoom) / step, 18, step);
    this.lastBoom = boat.boom;
    this.swim = ease(this.swim, inWater(boat.recover), 12, step);
    const swim = this.swim;

    const seat = seatFor(this.weight, boat.fore, windward, cockpit, seatNow);
    const side = seat.side;
    // Pulled up to the side the sailor sits on, the tiller's end comes to their thigh: they shift forward to make room.
    // With a crew aboard there is none to shift into.
    if (!this.crew && !cockpit.follows) seat.z -= TILLER_ROOM * smoothstep(0.06, 0.26, side * tillerTip.x) * seat.seat * (1 - swim);

    // ── Duck: is the boom at (or about to be at) the head of the un-ducked pose? ──
    const tall = Math.cos(Math.max(seat.leanOut, seat.leanForward));
    const headX = seat.x + side * 0.55 * Math.sin(seat.leanOut);
    const headTop = seat.y + 0.1 + 0.66 * tall;
    // The boom is on its way to the side it will lie on; anything in its path ducks now, before it arrives.
    const apparent = difference(boat.from, boat.heading);
    const boomGoal = boomSideSoon(apparent, boat.steer) * boomAngle(boat.sheet);
    // The sim swings the boom to leeward at the angle the sheet allows, and no further.
    const boomStops = (apparent < 0 ? 1 : -1) * boomAngle(boat.sheet);
    const threat = recovering ? 0 : Math.max(
      boomThreatAhead(headX, seat.z - 0.05, headTop, boat.boom, this.boomRate, cockpit, boomStops),
      boomSweepThreat(headX, seat.z - 0.05, headTop, boat.boom, boomGoal, cockpit),
    );
    // Coming back aboard after a capsize is done low too, under the boom, before sitting up.
    const low = Math.max(threat, smoothstep(0.03, 0.3, swim));
    // Eased twice, so the duck starts and ends gently instead of snapping.
    if (!this.started) this.duckWanted = this.duck = low;
    this.duckWanted = ease(this.duckWanted, low, low > this.duckWanted ? 18 : 7, step);
    this.duck = ease(this.duck, this.duckWanted, this.duckWanted > this.duck ? 18 : 7, step);
    const duck = this.duck;
    this.sink = ease(this.sink, 0, 4, step);
    this.tuck = ease(this.tuck, 0, 4, step);

    // ── Trunk and head ──
    // In the water after a capsize the sailor is upright in the world, so the boat's roll is needed.
    const roll = radians(capsizeRoll(boat.heel, boat.recover));
    worldUp.set(-Math.sin(roll), Math.cos(roll), 0);
    const lee = Math.sign(roll) || 1;
    const hips = this.p[this.joint("pelvis")];
    const pelvis = this.joint("pelvis");
    reachLean.set(0, 0, 0);
    this.poseTrunk(boat, time, step, seat, cockpit, lee, this.sink, this.tuck, true);

    // The aft hand steers with the tiller extension; the forward hand holds the mainsheet.
    this.rightSteers = swim > 0.3 ? this.rightSteers : rightHandSteers(this.rightSteers, hips.x);
    const swapWanted = this.rightSteers ? 1 : 0;
    // Change hands only once sitting up on the new side, where both hands can reach the extension.
    if (duck < 0.3 && seat.seat > 0.9) {
      this.swap += Math.sign(swapWanted - this.swap) * Math.min(Math.abs(swapWanted - this.swap), step / 0.75);
    }
    // Hauling in shows as the sheet hand pulling back toward the chest.
    const rate = (boat.sheet - this.lastSheet) / step;
    this.lastSheet = boat.sheet;
    this.hauling = ease(this.hauling, Math.min(1, Math.abs(rate) * 4) * (rate < 0 ? 1 : -0.5), 8, step);
    const stroke = this.hauling * (0.5 + 0.5 * Math.sin(time * 9));

    // The trunk and the arms are settled together, a few passes at most.
    // How far the head may be pressed down this tick ahead of the boom: a quick movement, not a jump.
    let sinkLeft = this.started ? 3 * step : Infinity;
    let tuckLeft = this.started ? 9 * step : Infinity;
    for (let ducks = 0, leans = 0; ;) {
      // Whatever the timing, the head is never left where the boom is. As the boom closes in it brings a
      // ceiling down over the head; under it the hips sink and the back folds further, at no more than that
      // pace. With the boom over the head now, they go all the way at once.
      const away = boomDistance(this.headTop.x, this.headTop.z, boat.boom, cockpit);
      const overhead = away < BOOM_OVERHEAD;
      const over = this.headTop.y - (overhead ? cockpit.boomUnderY - 0.035 : headCeiling(away, cockpit));
      const crossing = cockpit.crossing ?? HELM_CROSSING;
      const room = Math.max(0, hips.y - (cockpit.floorY + crossing.hip - crossing.sink));
      let down = room > 0 ? Math.min(over, room) + 0.002 : 0;
      let fold = Math.min(Math.max(0, over - room) * 2.6, Math.max(0, crossing.tuck - this.tuck));
      if (!overhead) {
        down = Math.min(down, sinkLeft);
        fold = Math.min(fold, tuckLeft);
      }
      // Not while in the water or half out of it: that pose is not one the boom is ducked under.
      if (ducks < 3 && swim < 0.15 && over > 0.001 && down + fold > 1e-4) {
        ducks++;
        sinkLeft -= down;
        tuckLeft -= fold;
        this.sink += down;
        this.tuck += fold;
        this.poseTrunk(boat, time, step, seat, cockpit, lee, this.sink, this.tuck, false);
        continue;
      }
      // Hiked out or sitting forward with the helm hard over, the tiller's end can be further off than the arm
      // and the extension reach between them. Then the back leans toward it, bringing the shoulder with it,
      // until the hand is on the extension. Measured on the solved arm, so it is exact, not estimated.
      const short = this.poseArms(boat, step, seat, cockpit, lee, tillerTip, sheetBlock, stroke);
      if (short < 0.001 || leans >= 5) break;
      leans++;
      reachLean.addScaledVector(missBy.addScaledVector(up, -missBy.dot(up)), 1 / LEAN_ARM);
      this.poseTrunk(boat, time, step, seat, cockpit, lee, this.sink, this.tuck, false);
    }
    for (let i = 0; i < 2; i++) {
      this.elbowWas[i].copy(this.elbow[i]);
      this.wristWas[i].copy(this.wristTurn[i]);
      this.wrapWas[i] = this.wrap[i];
    }

    // ── Legs ──
    pelvisLeft.set(1, 0, 0).applyQuaternion(this.q[pelvis]);
    const floor = cockpit.floorY + 0.075;
    const settled = seat.seat * (1 - duck);
    const hike = seat.hike * (1 - duck);
    // A sailor close behind the thwart keeps legs and feet aft of it: seated, the feet are straight inboard
    // of the hips with the knees up between; crouched, the knees are up and apart, not forward under the thwart.
    const behindThwart = cockpit.footForward !== undefined;
    const footForward = cockpit.footForward ?? -Infinity;
    for (let i = 0; i < 2; i++) {
      const sign = i === 0 ? 1 : -1;
      const leg = this.legs[i];
      this.p[leg.root].copy(this.offset[leg.root]).applyQuaternion(this.q[pelvis]).add(hips);
      // Crouched in the middle: feet under the body, knees forward and apart.
      footTarget.copy(hips).addScaledVector(facing, 0.13).addScaledVector(pelvisLeft, sign * 0.14);
      footTarget.y = floor;
      if (behindThwart) {
        // The thwart is where the knees would go. In the middle they go out to either side instead; on the
        // side, sitting up or ducked, the feet are inboard of the hips with the knees up between.
        footTarget.set(hips.x + sign * pelvisLeft.x * 0.17, floor, hips.z + 0.02);
        v1.set(hips.x - side * 0.34, floor, hips.z + sign * pelvisLeft.z * 0.09);
        footTarget.lerp(v1, seat.seat);
        pole.set(sign * pelvisLeft.x, 0.2, 0.25).lerp(v1.set(-side * 0.5, 1, 0.1), seat.seat);
      } else {
        // Seated on the side: feet on the floor in front, toward the middle of the boat.
        v1.copy(hips).addScaledVector(facing, 0.4).addScaledVector(pelvisLeft, sign * 0.1);
        // Toes under the strap: the ankles just to the sailor's side of it, the toes reaching across.
        v1.x = side * (STRAP_CLEAR + 0.005);
        v1.y = floor;
        footTarget.lerp(v1, settled);
        pole.copy(Y).addScaledVector(facing, lerp(1.4, 0.35, settled)).addScaledVector(pelvisLeft, sign * 0.5 * (1 - settled));
      }
      // Crouched or seated, a lone helm's feet stay aft of the sheet's coil.
      const clear = behindThwart ? footForward : COIL_CLEAR_Z + sign * pelvisLeft.z * 0.09;
      footTarget.z = Math.max(footTarget.z, clear);
      // Hiking: insteps hooked under the strap on the centreline.
      v1.set(side * STRAP_CLEAR, cockpit.floorY + STRAP_ABOVE_FLOOR - 0.045, Math.max(hips.z + sign * pelvisLeft.z * 0.09, clear));
      footTarget.lerp(v1, hike);
      toe.copy(facing).addScaledVector(pelvisLeft, sign * 0.35 * (1 - settled));
      if (behindThwart) toe.lerp(v1.set(-side, 0, -0.25), settled);
      footUp.copy(Y);
      toe.lerp(v1.copy(outboard).multiplyScalar(-0.45).addScaledVector(Y, 0.9), hike);
      footUp.lerp(v1.copy(outboard).multiplyScalar(0.9).addScaledVector(Y, 0.45), hike);
      if (swim > 0.001) {
        // Legs hanging in the water, kicking a little.
        const kick = 0.09 * Math.sin(time * 6 + i * Math.PI + this.phase);
        v1.copy(hips).addScaledVector(worldUp, -0.6).addScaledVector(facing, 0.06 + kick).addScaledVector(pelvisLeft, sign * 0.1);
        footTarget.lerp(v1, swim);
        pole.lerp(facing, swim);
        toe.lerp(v1.copy(worldUp).negate().addScaledVector(facing, 0.3), swim);
        footUp.lerp(facing, swim);
        // Coming back aboard close behind the thwart, the knees stay on this side of it.
        if (behindThwart) pole.z = Math.max(pole.z, 0.25);
      }
      this.reach(leg, footTarget);
      lookRotation(toe, footUp, this.q[leg.tip]);
    }

    // ── The pose as drawn: the solved one, followed no faster than a body moves ──
    this.follow(step);
    if (boat.wreck) {
      // In the water after a wreck: picked up by the RIB after the RiverCat, or back onto the hull otherwise.
      const age = (tick - boat.wreck.tick) * TICK;
      if (age >= splashdown(this.crew)) {
        if (boat.wreck.kind === "RiverCat") this.treadWater(age, boarding(age, this.crew));
        else {
          const { climb, stroke } = climbing(age, this.crew);
          this.treadWater(age, climb, stroke);
        }
      }
    }
    const head = this.joint("head");
    this.headTop.copy(this.capTop).applyQuaternion(this.q[head]).add(this.p[head]);
    for (let i = 0; i < 2; i++) {
      const hand = this.arms[i].tip;
      palms[i].copy(this.grip[i]).applyQuaternion(this.q[hand]).add(this.p[hand]);
    }
    if (this.crew) {
      this.tillerHand.copy(palms[1]);
      this.sheetHand.copy(palms[0]);
    } else {
      // Both hands are on the extension halfway through the change, so each line passes between them there.
      // Let go of both in the water: the extension drops along the tiller and the sheet trails aft from its block.
      const mix = this.handsMix;
      this.tillerHand.copy(palms[0]).lerp(palms[1], mix).lerp(v1.copy(tillerTip).add(v2.set(0, -0.12, -0.5)), swim);
      this.sheetHand.copy(palms[1]).lerp(palms[0], mix).lerp(v1.copy(sheetBlock).add(v2.set(0, -0.1, 0.3)), swim);
    }

    this.writePose(pelvis);
    this.started = true;
    this.swayed = false;
    this.state.seat = seat.seat;
    this.state.hike = seat.hike;
    this.state.duck = duck;
    this.state.swim = swim;
    this.state.rightSteers = this.swap;
    this.state.x = hips.x;
  }

  /**
   * Lays the body's own movement (./sailor-sway.ts) over the pose of the last tick, for the frame being drawn: the
   * trunk leans from the hips, the head less, and the arms are solved again to hands that stay with what they hold.
   * It starts from the tick's pose every time and nothing in `step` reads it, so poses still depend on ticks alone.
   * @param tillerTip end of the tiller, which the steering hand stays within the extension's length of
   */
  sway(sway: SwayPose, tillerTip: Vector3) {
    if (!this.started || !this.cockpit) return;
    if (!this.swayed) {
      this.stillTiller.copy(this.tillerHand);
      this.stillSheet.copy(this.sheetHand);
      this.stillHead.copy(this.headTop);
    }
    // Not under the boom, where the head has no room, nor on the way in or out of the water.
    const room = smoothstep(BOOM_OVERHEAD + 0.02, 0.5, boomDistance(this.stillHead.x, this.stillHead.z, this.lastBoom, this.cockpit));
    const much = room * (1 - smoothstep(0, 0.4, this.duck)) * (1 - smoothstep(0, 0.1, this.swim)) * smoothstep(0.6, 1, this.state.seat);
    // All of that is the tick's, so with no sway in this tick the pose it wrote still stands.
    if (much === 0) return;
    this.swayed = true;
    for (let i = 0; i < this.bones.length; i++) {
      this.q[i].copy(this.shownQ[i]);
      this.p[i].copy(this.shownP[i]);
    }
    const lean = (name: string, part: number, side: number, fore: number, twist: number) => {
      const i = this.joint(name);
      const parent = this.parent[i];
      swayTurn.set(fore * part, twist * part, side * part);
      this.q[i].premultiply(q1.setFromEuler(swayTurn));
      this.p[i].copy(this.offset[i]).applyQuaternion(this.q[parent]).add(this.p[parent]);
      return i;
    };
    const side = sway.side * much, fore = sway.fore * much, twist = sway.twist * much;
    lean("spine_01", 0.4, side, fore, twist);
    lean("spine_02", 0.72, side, fore, twist);
    const chest = lean("chest", 1, side, fore, twist);
    lean("neck", 0.6, sway.headSide * much, sway.headFore * much, twist);
    const head = lean("head", 1, sway.headSide * much, sway.headFore * much, 0.5 * twist);
    this.headTop.copy(this.capTop).applyQuaternion(this.q[head]).add(this.p[head]);
    left.set(1, 0, 0).applyQuaternion(this.q[chest]);
    chestForward.set(0, 0, 1).applyQuaternion(this.q[chest]);

    for (let i = 0; i < 2; i++) {
      const arm = this.arms[i];
      lean("clavicle" + SIDES[i], 1, side, fore, twist);
      const clavicle = this.joint("clavicle" + SIDES[i]);
      const shoulder = this.p[arm.root].copy(this.offset[arm.root]).applyQuaternion(this.q[clavicle]).add(this.p[clavicle]);
      const moved = v3.copy(shoulder).sub(this.shownP[arm.root]);
      const tip = this.shownP[arm.tip];
      const steers = this.crew ? 0 : i === 1 ? this.handsMix : 1 - this.handsMix;
      // The hand on the sheet goes along with the body; the hand on the tiller mostly stays with the tiller.
      handTarget.copy(tip).addScaledVector(moved, lerp(0.35, 0.12, steers));
      const free = much * (1 - steers) * (this.crew && i === 1 ? 0.7 : 1);
      handTarget.addScaledVector(Y, sway.handUp * free).addScaledVector(chestForward, -sway.handIn * free);
      if (steers > 0) {
        // The extension is only so long: the hand on it stops where it ends.
        v2.copy(this.stillTiller).add(handTarget).sub(tip).sub(tillerTip);
        const over = v2.length() - EXTENSION_LEN;
        if (over > 0) handTarget.addScaledVector(v2.normalize(), -over * steers);
      }
      // The elbow keeps the side it had, wandering a little. The carried direction settles it for a straight arm.
      alongArm.copy(tip).sub(this.shownP[arm.root]).normalize();
      pole.copy(this.shownP[arm.middle]).sub(this.shownP[arm.root]);
      pole.addScaledVector(alongArm, -pole.dot(alongArm));
      pole.addScaledVector(v1.copy(this.elbowWas[i]).applyQuaternion(this.q[chest]), 0.01);
      pole.addScaledVector(left, (i === 0 ? 1 : -1) * 0.018 * sway.elbows * much);
      this.reach(arm, handTarget);
      palms[i].copy(this.p[arm.tip]).sub(tip);
    }
    // What the hands hold goes with them: the lines and the extension are drawn to these.
    const mix = this.crew ? 1 : this.handsMix;
    this.tillerHand.copy(this.stillTiller).add(v1.copy(palms[0]).lerp(palms[1], mix));
    this.sheetHand.copy(this.stillSheet).add(v1.copy(palms[1]).lerp(palms[0], mix));
    this.writePose(this.joint("pelvis"));
  }

  /** Seated astride the rescue boat's jockey seat, hands on the wheel. */
  driveRib(look: number) {
    const pelvis = this.joint("pelvis");
    const root = this.joint("root");
    this.q[root].identity();
    this.p[root].set(0, 0, 0);
    this.p[pelvis].set(0, 0, 0);
    this.q[pelvis].identity();
    for (const name of ["spine_01", "spine_02", "chest"])
      this.place(name, q1.setFromAxisAngle(v1.set(1, 0, 0), .14));
    this.place("neck", q1.setFromAxisAngle(Y, look * .5));
    this.place("head", q1.setFromAxisAngle(Y, look));
    SIDES.forEach((side, i) => {
      const sign = i ? -1 : 1;
      const arm = this.arms[i], leg = this.legs[i];
      const shoulder = this.place("clavicle" + side, this.q[this.joint("chest")]);
      this.p[arm.root].copy(this.offset[arm.root]).applyQuaternion(this.q[shoulder]).add(this.p[shoulder]);
      pole.set(sign, -1, -.3);
      this.reach(arm, handTarget.set(sign * .12, .22, .36));
      this.q[arm.tip].copy(this.q[arm.middle]);
      this.p[leg.root].copy(this.offset[leg.root]);
      pole.set(.4 * sign, 0, 1);
      this.reach(leg, footTarget.set(.17 * sign, -.4, .17));
      this.q[leg.tip].identity();
    });
    this.writePose(pelvis);
  }

  private writePose(pelvis: number) {
    this.hips.copy(this.p[pelvis]);
    for (let i = 0; i < 2; i++) this.feet[i].copy(this.p[this.legs[i].tip]);
    for (let i = 0; i < this.bones.length; i++) {
      const parent = this.parent[i];
      const bone = this.bones[i];
      const name = bone.name;
      if (name.startsWith("fingers") || name.startsWith("thumb")) continue; // fixed curl, set once
      if (parent < 0) {
        bone.position.copy(this.p[i]);
        bone.quaternion.copy(this.q[i]);
      } else {
        if (i === pelvis) bone.position.copy(this.p[i]);
        bone.quaternion.copy(this.q[parent]).invert().multiply(this.q[i]);
      }
    }
  }
}

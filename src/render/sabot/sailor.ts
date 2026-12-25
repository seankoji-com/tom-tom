// The sailor in each boat.
//
// `Sailor` is what the boat model uses. It shows the rigged, skinned sailor (public/sailor.glb, posed by
// ./sailor-rig.ts) once that has loaded, and until then, or if loading fails, the capsule-built
// `ProceduralSailor` below. That stand-in has no skeleton: each sim tick its joints are solved in the
// boat's frame and the limb meshes are laid between them.
import {
  BoxGeometry, CapsuleGeometry, CylinderGeometry, Group, Matrix4, Mesh, MeshStandardMaterial,
  SphereGeometry, Vector3, type BufferGeometry, type Vector4,
} from "three";
import type { Boat } from "../../sim/boat";
import { TICK, TICK_RATE } from "../../sim/race";
import { BOOM_LEN, BOOM_Y, EXTENSION_LEN, ease, lerp, MAST_Z, SEAT_Z, smoothstep } from "./dims";
import { beam, Bucket, floorAt, sheer, stationAt, THWART_AFT_Z, THWART_TOP } from "./hull";
import { loadSailorAsset, RiggedSailor, type SailorKit } from "./sailor-asset";
import { glare, HELM_CROSSING, HIP_ABOVE_SEAT, type Cockpit } from "./sailor-pose";
import type { SailorState } from "./sailor-rig";
import { Sway, type DeckMotion } from "./sailor-sway";
import { INSTEP, type Strap } from "./strap";

export type { SailorKit } from "./sailor-asset";

/**
 * Toby: grey cap, red life jacket with black straps, navy long sleeves with orange forearms, dark shorts.
 * The same colours are painted into the model's texture (art/sailor/atlas.py); a test keeps the two in step.
 */
export const TOBY_KIT: SailorKit = {
  jacket: 0xb00d16, straps: 0x0c0c0e, cap: 0x6a7078, sleeves: 0x14213f, cuffs: 0xd95a08, shorts: 0x151b29,
};

const instep = new Vector3();

/** Where the rigged model is fetched from; null keeps every boat on the procedural stand-in. */
export const sailorModel: { url: string | null } = { url: import.meta.env.BASE_URL + "sailor.glb" };

/** Cockpit measures where the sailor sits, for a fore-and-aft weight of −1 (aft) … 1 (forward). */
export function cockpitAt(fore: number): Cockpit {
  const z = SEAT_Z - fore * 0.24;
  const station = stationAt(z);
  return {
    floorY: floorAt(z), sheerY: sheer(station), halfBeam: beam(station), seatZ: SEAT_Z,
    boomUnderY: BOOM_Y - 0.085, mastZ: MAST_Z, boomLen: BOOM_LEN,
  };
}

/**
 * Where a sailor sits. `helm` sails alone. In a two-up boat the `crew` sits at the forward end of the
 * cockpit, close behind the thwart, and the helm (`helm-two-up`) at its after end.
 */
export type Seat = "helm" | "helm-two-up" | "crew";

/**
 * The crew's seat: on the side just aft of the thwart, feet on the cockpit floor behind it.
 *
 * There is no room for a second child forward of the thwart. The centreboard case fills the middle of the
 * boat from under the thwart to within 12 cm of the foredeck's bulkhead, so nobody crosses there except over
 * the case, and from on top of the case or the thwart a back folded flat enough to pass under the boom ends
 * in the bulkhead or the mast. Aft of the thwart the floor is clear, and the crew crosses it as a helm does.
 */
const CREW_Z = THWART_AFT_Z + 0.215;
/** The helm of a two-up boat sits this far aft of a single-hander, behind the crew. */
const TWO_UP_HELM_AFT = 0.18;
/** Share of the sim's fore-and-aft weight movement the helm and the crew of a two-up boat make. */
const TWO_UP_TRAVEL = 0.3;
const CREW_TRAVEL = 0.1;
/** Height of the crew's hip joint, crossing, above the top of the thwart its chest lies over. */
const CREW_HIP_ABOVE_THWART = 0.015;
/** Seconds the helm of a two-up boat waits for the crew to cross ahead of it. */
const TWO_UP_HELM_FOLLOWS = 0.45;

/**
 * Cockpit measures for a seat. seatPose puts the hips at `seatZ − fore × 0.24`; a seat that moves less than
 * that carries the difference in `seatZ`.
 */
export function cockpitFor(seat: Seat): (fore: number) => Cockpit {
  if (seat === "helm") return cockpitAt;
  const crew = seat === "crew";
  const home = crew ? CREW_Z : SEAT_Z + TWO_UP_HELM_AFT;
  const travel = crew ? CREW_TRAVEL : TWO_UP_TRAVEL;
  return (fore) => {
    const z = home - fore * 0.24 * travel;
    const station = stationAt(z);
    const cockpit: Cockpit = {
      floorY: floorAt(z), sheerY: sheer(station), halfBeam: beam(station), seatZ: z + fore * 0.24,
      boomUnderY: BOOM_Y - 0.085, mastZ: MAST_Z, boomLen: BOOM_LEN,
    };
    if (!crew) {
      // The helm crosses behind the crew and after it, drawing back as it ducks and folding a little less
      // far than a single-hander, so that its head stops short of the crew's back.
      cockpit.crossing = { ...HELM_CROSSING, ahead: -0.08, duckAhead: -0.1, pitch: 1.15 };
      cockpit.holdZ = THWART_AFT_Z - 0.02;
      cockpit.swimZ = z + 0.06;
      cockpit.follows = TWO_UP_HELM_FOLLOWS;
      // Sitting further aft, its thighs lie higher over the rail: its hips sit lower to rest on it.
      cockpit.hipAboveSeat = HIP_ABOVE_SEAT - 0.009;
      return cockpit;
    }
    // The crew crosses crouched behind the thwart with its back folded forward over it, so its hips are
    // higher than a helm's and its back less steeply folded: its chest has to clear the thwart, and its head
    // the centreboard case beyond. Where its head passes, the boom carries no blocks: the bare spar is the
    // lowest thing there.
    cockpit.crossing = { ahead: 0, hip: THWART_TOP + CREW_HIP_ABOVE_THWART - cockpit.floorY, pitch: 1.15, duckAhead: 0, sink: 0, tuck: 0.9 };
    cockpit.boomUnderY = BOOM_Y - 0.021;
    cockpit.footForward = THWART_AFT_Z + 0.1;
    cockpit.holdZ = THWART_AFT_Z - 0.03;
    cockpit.swimZ = z + 0.12;
    cockpit.holdSide = -1;
    return cockpit;
  };
}

export interface SailorOptions {
  /** Where this sailor sits; the helm of a single-hander when absent. */
  seat?: Seat;
  /**
   * Names this sailor's kit texture in the cache shared between boats, so a boat that races again finds
   * its sailors' textures already painted. One of its own when absent.
   */
  kitKey?: string;
  /** Called with the rigged mesh when it arrives, so the boat can give it the same draw settings as its other parts. */
  dress?: (mesh: Mesh) => void;
  /** Offsets this sailor's glances and breathing from the others'. */
  phase?: number;
  /**
   * The sailor will be drawn see-through (the ghost). Its texture then gets an opaque alpha channel: the
   * model's own texture keeps kit region ids there, which would show as patchy transparency.
   */
  seeThrough?: boolean;
  /** Cloth, foam and skin worked into the surface (./sailor-material.ts): high quality only. */
  detail?: boolean;
}

/** How a sailor looks under the cap: a girl wears her hair in a ponytail out of the back of it. */
export interface SailorLook {
  ponytail: boolean;
}

/**
 * The hair painted on the model (art/sailor/atlas.py HAIR, a little lighter, as its strands are painted), so a
 * ponytail is the same colour as the hair showing under the cap.
 */
export const HAIR = 0x221a15;

/**
 * A ponytail as it comes out of the gap at the back of a cap: the root just inside the gap, a tie round it just
 * outside, then a tapering tail. Built hanging down its own −Y from the gap at the origin, so it swings by
 * turning about the origin and never reaches up over the cap.
 */
export function ponytail(material: MeshStandardMaterial) {
  const tail = new Group();
  tail.name = "ponytail";
  const bucket = new Bucket();
  bucket.add(new CylinderGeometry(0.031, 0.031, 0.016, 12), 0x1b1b1b, move(0, -0.024, 0));
  const strand = new CapsuleGeometry(1, 1, 4, 10);
  const position = strand.attributes.position;
  for (let i = 0; i < position.count; i++) {
    // From the root (the capsule's top, t = 0) to the tip (t = 1): thick at the tie, thin at the tip, a little
    // flatter side to side.
    const t = (1.5 - position.getY(i)) / 3;
    const r = 0.029 - 0.019 * t;
    position.setXYZ(i, position.getX(i) * r * 0.85, 0.02 - 0.23 * t, position.getZ(i) * r);
  }
  strand.computeVertexNormals();
  bucket.add(strand, 0xffffff);
  const mesh = new Mesh(bucket.build(), material);
  mesh.castShadow = true;
  tail.add(mesh);
  return tail;
}

export class Sailor {
  readonly group = new Group();
  /** Where the hands hold the mainsheet and the tiller extension this frame, in the boat's frame. */
  readonly sheetHand = new Vector3();
  readonly tillerHand = new Vector3();
  private standIn: ProceduralSailor | null;
  private rigged: RiggedSailor | null = null;
  private disposed = false;
  private look: SailorLook = { ponytail: false };
  private tail: Group | null = null;
  private tailMaterial: MeshStandardMaterial | null = null;
  private readonly dress?: (mesh: Mesh) => void;
  private readonly phase: number;
  private readonly swaying: Sway;
  /** How the ponytail hangs for the tick posed, before the sway swings it. */
  private readonly hang = new Vector3(0.5, 0, 0);
  /** Whichever of the two has a pose to draw, and the sim tick it was last posed for. */
  private posed: object | null = null;
  private tick = 0;

  constructor(kit: SailorKit, options: SailorOptions = {}) {
    const seat = options.seat ?? "helm";
    const seatAt = cockpitFor(seat);
    this.dress = options.dress;
    this.phase = options.phase ?? 0;
    this.swaying = new Sway(this.phase);
    this.standIn = new ProceduralSailor(kit, seat);
    this.group.add(this.standIn.group);
    if (!sailorModel.url) return;
    loadSailorAsset(sailorModel.url).then((asset) => {
      if (this.disposed) return;
      this.rigged = new RiggedSailor(asset, kit, seatAt, options.phase ?? 0, {
        opaque: options.seeThrough, crew: seat === "crew", key: options.kitKey, detail: options.detail,
      });
      // The model arrives after the boat was built and styled, so the boat styles it here, every time.
      options.dress?.(this.rigged.mesh);
      this.group.add(this.rigged.group);
      if (this.standIn) {
        this.group.remove(this.standIn.group);
        this.standIn.dispose();
        this.standIn = null;
      }
      this.wearLook();
    }).catch((error: unknown) => {
      // Keep sailing with the stand-in.
      console.warn("Rigged sailor unavailable, using the stand-in:", error);
    });
  }

  /** Gives the sailor a look: a ponytail of some colour, or none. */
  setLook(look: SailorLook) {
    this.look = look;
    this.wearLook();
  }

  /** Whether the sailor has a ponytail showing, for checks. */
  get hasPonytail() {
    return !!this.tail?.parent && this.tail.visible;
  }

  /** Puts the ponytail on whichever head is shown, out of the gap at the back of the cap. */
  private wearLook() {
    if (!this.look.ponytail) {
      if (this.tail) this.tail.visible = false;
      return;
    }
    if (!this.tail) {
      this.tailMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.78, color: HAIR });
      this.tail = ponytail(this.tailMaterial);
      const mesh = this.tail.children[0] as Mesh;
      mesh.renderOrder = -2;
      this.dress?.(mesh);
    }
    this.tail.visible = true;
    const head = this.rigged?.group.getObjectByName("head") ?? this.standIn?.headMesh ?? null;
    if (!head) return;
    if (this.tail.parent !== head) head.add(this.tail);
    if (this.rigged) {
      // The gap sits just above the cap's back rim, 9.5 cm under the button. There the back of the cap is 10.7 cm
      // behind the button (measured from public/sailor.glb), and the tail comes out at its surface.
      const top = this.rigged.rig.capTopOnHead;
      this.tail.position.set(top.x, top.y - 0.095, top.z - 0.107);
    } else this.tail.position.set(0, 0.01, -0.095);
    // Turned about +X, the tail's −Y falls down and back (−Z).
    this.tail.rotation.set(0.5, 0, 0);
  }

  /**
   * Where the hips and feet press on the boat, written to three of `out` from `from`: x, y, z and how far the
   * shadow reaches. Nothing while there is no one aboard.
   */
  contacts(out: Vector4[], from: number, aboard: boolean) {
    const rig = this.rigged?.rig;
    for (let i = 0; i < 3; i++) {
      const at = rig ? (i ? rig.feet[i - 1] : rig.hips) : this.standIn ? (i ? this.standIn.feet[i - 1] : this.standIn.hips) : null;
      if (at && aboard) out[from + i].set(at.x, at.y - (i ? 0.05 : 0.09), at.z, i ? 0.1 : 0.19);
      else out[from + i].set(0, 0, 0, 0);
    }
  }

  /** Lets the hiking strap know where the tops of this sailor's boots are, as last drawn. */
  pressStrap(strap: Strap) {
    const rig = this.rigged?.rig;
    if (!rig) return;
    for (let i = 0; i < 2; i++) for (const point of INSTEP) strap.press(rig.onFoot(i, point, instep));
  }

  /** True once the rigged model is the one being drawn. */
  get isRigged() {
    return this.rigged !== null;
  }

  /** Draws the rigged model in fewer triangles while it is far off. */
  setFar(far: boolean) {
    this.rigged?.setFar(far);
  }

  /** The rigged model's mesh, once it is the one being drawn. */
  get mesh(): Mesh | null {
    return this.rigged?.mesh ?? null;
  }

  /** The steering hand's grip point in the boat's frame, from the skeleton as last drawn; null while the stand-in is shown. */
  steeringGrip(out: Vector3) {
    return this.rigged?.steeringGrip(out) ?? null;
  }

  /** What the rigged sailor is doing this frame, with the top of the cap; null while the stand-in is shown. */
  get state(): (SailorState & { headTop: Vector3 }) | null {
    return this.rigged ? { ...this.rigged.rig.state, headTop: this.rigged.rig.headTop } : null;
  }

  /**
   * Poses the sailor from the sim state at a sim tick. Called for every tick in turn, the pose carries on from
   * the tick before, so what is drawn at a tick depends on the race up to it and not on how often it is drawn;
   * for any other tick the sailor is drawn as that tick's state alone asks (see SailorRig.step).
   * @param tick the sim tick `boat` is the state of
   * @param tillerTip end of the tiller, where the extension is hinged
   * @param sheetBlock the ratchet block on the thwart that the mainsheet tail comes out of
   */
  step(boat: Boat, tick: number, tillerTip: Vector3, sheetBlock: Vector3, stride = 1) {
    const active = this.rigged?.rig ?? this.standIn;
    if (!active) return;
    active.step(boat, tick, tillerTip, sheetBlock, stride);
    // The ponytail swings back as the boat heels and bounces a little with the chop.
    if (this.tail?.visible) {
      const time = tick / TICK_RATE;
      this.hang.set(0.5 + 0.12 * Math.sin(time * 2.6 + this.phase), 0, 0.006 * boat.heel + 0.08 * Math.sin(time * 1.9 + this.phase));
      this.tail.rotation.set(this.hang.x, 0, this.hang.z);
    }
    this.tick = tick;
    this.posed = active;
    this.sheetHand.copy(active.sheetHand);
    this.tillerHand.copy(active.tillerHand);
  }

  /**
   * Before drawing: gives the sailor a pose if the one shown has none yet, as when the rigged model has only
   * just loaded or nothing has stepped the boat. It is posed for the tick last stepped, from the state drawn.
   */
  ready(boat: Boat, tillerTip: Vector3, sheetBlock: Vector3) {
    if (this.posed !== (this.rigged?.rig ?? this.standIn)) this.step(boat, this.tick, tillerTip, sheetBlock);
  }

  /**
   * For the frame being drawn: lets the body carry on as the boat moves under it (./sailor-sway.ts), over the pose
   * of the last tick. The stand-in, a figure without a spine, does not.
   */
  sway(deck: DeckMotion, time: number, dt: number, tillerTip: Vector3) {
    const rig = this.rigged?.rig;
    if (!rig || this.posed !== rig) return;
    const pose = this.swaying.update(deck, time, dt);
    rig.sway(pose, tillerTip);
    this.sheetHand.copy(rig.sheetHand);
    this.tillerHand.copy(rig.tillerHand);
    if (this.tail?.visible) this.tail.rotation.set(this.hang.x - 1.6 * pose.fore, 0, this.hang.z - 1.6 * pose.side);
  }

  /** The boat has jumped: the body has no momentum from where it was. */
  still() {
    this.swaying.reset();
  }

  /** Forgets the poses so far, so the next is drawn afresh: for when the boat is given another race to follow. */
  restart() {
    this.rigged?.rig.restart();
    this.standIn?.restart();
  }

  /** What the sailor's next pose carries on from (see SailorRig.remember), with which of the two models it is of. */
  remember(): SailorMemory {
    const active = this.rigged?.rig ?? this.standIn!;
    return { of: active, tape: active.remember() };
  }

  /** Whether `recall` can put this back: the model it was remembered by is still the one shown. */
  recalls(memory: SailorMemory) {
    return memory.of === (this.rigged?.rig ?? this.standIn);
  }

  /** Puts the sailor back as remembered, to go on from the tick it was remembered at. Posed again from the next step. */
  recall(memory: SailorMemory) {
    if (this.recalls(memory)) memory.of.recall(memory.tape);
  }

  dispose() {
    this.disposed = true;
    this.standIn?.dispose();
    this.rigged?.dispose();
    (this.tail?.children[0] as Mesh | undefined)?.geometry.dispose();
    this.tailMaterial?.dispose();
  }
}

/** A sailor's pose memory: see Sailor.remember. */
export interface SailorMemory {
  of: { recall(tape: readonly number[]): void };
  tape: number[];
}

const SKIN = 0xb47855;
const TORSO = 0.4;
const UPPER_ARM = 0.22;
const FOREARM = 0.2;
const THIGH = 0.34;
const SHIN = 0.34;

const move = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z);
/** Capsule running from the origin up +Y, so it can be laid from one joint toward the next. */
const limb = (radius: number, length: number) => new CapsuleGeometry(radius, length, 3, 8).translate(0, length / 2, 0);

interface Parts {
  torso: BufferGeometry;
  head: BufferGeometry;
  upperArm: BufferGeometry;
  forearm: BufferGeometry;
  thigh: BufferGeometry;
  shin: BufferGeometry;
}

function buildParts(kit: SailorKit): Parts {
  // Torso: origin at the hips, +Y up the spine, +Z out of the chest.
  const torso = new Bucket();
  torso.add(new SphereGeometry(0.105, 12, 8).scale(1.12, 0.78, 0.92), kit.shorts);
  torso.add(new CapsuleGeometry(0.09, 0.2, 3, 10).scale(1.12, 1, 0.8), kit.sleeves, move(0, 0.21, 0));
  torso.add(new CylinderGeometry(0.118, 0.106, 0.26, 14).scale(1, 1, 0.84), kit.jacket, move(0, 0.21, 0.004));
  for (const x of [-0.078, 0.078]) torso.add(new BoxGeometry(0.058, 0.075, 0.19), kit.jacket, move(x, 0.355, 0));
  for (const y of [0.15, 0.255]) torso.add(new CylinderGeometry(0.121, 0.119, 0.022, 14).scale(1, 1, 0.85), kit.straps, move(0, y, 0.004));
  torso.add(new BoxGeometry(0.014, 0.24, 0.012), kit.straps, move(0, 0.21, 0.1));
  torso.add(new CylinderGeometry(0.036, 0.04, 0.08, 8), SKIN, move(0, 0.4, 0));

  // Head: origin at its centre, +Z is the way the face looks.
  const head = new Bucket();
  head.add(new SphereGeometry(0.094, 16, 12).scale(1, 1.08, 1), SKIN);
  head.add(new SphereGeometry(0.097, 12, 10).scale(1, 1.02, 1), 0x2a1c14, move(0, 0.006, -0.016));
  head.add(new SphereGeometry(0.101, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), kit.cap, move(0, 0.022, 0));
  head.add(new BoxGeometry(0.14, 0.012, 0.1), kit.cap, move(0, 0.03, 0.125).multiply(new Matrix4().makeRotationX(0.12)));
  for (const x of [-0.034, 0.034]) head.add(new SphereGeometry(0.011, 6, 5), 0x1c1512, move(x, -0.012, 0.087));

  const upperArm = new Bucket().add(limb(0.037, UPPER_ARM), kit.sleeves);
  const forearm = new Bucket()
    .add(limb(0.032, FOREARM), kit.sleeves)
    .add(new CylinderGeometry(0.036, 0.036, 0.034, 8), kit.cuffs, move(0, FOREARM - 0.03, 0))
    .add(new SphereGeometry(0.036, 8, 6).scale(1, 1.2, 0.85), SKIN, move(0, FOREARM + 0.025, 0));
  const thigh = new Bucket().add(limb(0.049, THIGH), SKIN).add(limb(0.06, 0.2), kit.shorts);
  const shin = new Bucket()
    .add(limb(0.041, SHIN), SKIN)
    .add(new SphereGeometry(0.05, 8, 6).scale(1, 1.25, 1.1), 0x22252b, move(0, SHIN + 0.02, 0.012));
  return {
    torso: torso.build(), head: head.build(), upperArm: upperArm.build(), forearm: forearm.build(),
    thigh: thigh.build(), shin: shin.build(),
  };
}

// Scratch vectors: the pose is solved without allocating.
const UP = new Vector3(0, 1, 0);
const pelvis = new Vector3();
const facing = new Vector3();
const right = new Vector3();
const spine = new Vector3();
const neck = new Vector3();
const look = new Vector3();
const root = new Vector3();
const target = new Vector3();
const pole = new Vector3();
const joint = new Vector3();
const end = new Vector3();
const dir = new Vector3();
const tmp = new Vector3();
const grip = new Vector3();
const basisX = new Vector3();
const basisZ = new Vector3();
const matrix = new Matrix4();

/** Two-bone reach from `root` toward `target`; writes the middle joint and the reachable end. */
function reach(l1: number, l2: number) {
  dir.copy(target).sub(root);
  const wanted = dir.length() || 1e-6;
  const d = Math.min(l1 + l2 - 1e-3, Math.max(Math.abs(l1 - l2) + 1e-3, wanted));
  dir.multiplyScalar(1 / wanted);
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const off = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  // Bend toward the pole direction, squared off against the reach direction.
  tmp.copy(pole).addScaledVector(dir, -pole.dot(dir));
  if (tmp.lengthSq() < 1e-8) tmp.set(0, 1, 0);
  tmp.normalize();
  joint.copy(root).addScaledVector(dir, along).addScaledVector(tmp, off);
  end.copy(root).addScaledVector(dir, d);
}

function lay(mesh: Mesh, from: Vector3, to: Vector3) {
  mesh.position.copy(from);
  dir.copy(to).sub(from).normalize();
  mesh.quaternion.setFromUnitVectors(UP, dir);
}

/** The capsule-built stand-in: a stylised ten-year-old, about 1.38 m. */
export class ProceduralSailor {
  readonly group = new Group();
  /** Where the hands ended up this frame, in the boat's frame. */
  readonly sheetHand = new Vector3();
  readonly tillerHand = new Vector3();
  /** Where the hips and the feet are this frame, in the boat's frame, for checks. */
  readonly hips = new Vector3();
  readonly feet = [new Vector3(), new Vector3()];
  private readonly parts: Parts;
  private readonly material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
  private readonly torso: Mesh;
  private readonly head: Mesh;
  /** The head, for things worn on it (a ponytail). */
  get headMesh() {
    return this.head;
  }
  private readonly arms: { upper: Mesh; fore: Mesh }[];
  private readonly legs: { thigh: Mesh; shin: Mesh }[];
  private readonly seatAt: (fore: number) => Cockpit;
  private readonly crew: boolean;
  private lastSheet = 0;
  private hauling = 0;
  /** The sim tick last posed for; not a number when there is none to carry on from. */
  private tick = NaN;

  /**
   * @param seat where this sailor sits. The `crew` of a two-up boat sits close behind the thwart and, like the
   *   rigged crew, works the mainsheet with one hand and braces with the other.
   */
  constructor(kit: SailorKit, seat: Seat = "helm") {
    this.seatAt = cockpitFor(seat);
    this.crew = seat === "crew";
    this.parts = buildParts(kit);
    const mesh = (geometry: BufferGeometry) => {
      const m = new Mesh(geometry, this.material);
      m.castShadow = true;
      this.group.add(m);
      return m;
    };
    this.torso = mesh(this.parts.torso);
    this.head = mesh(this.parts.head);
    this.arms = [0, 1].map(() => ({ upper: mesh(this.parts.upperArm), fore: mesh(this.parts.forearm) }));
    this.legs = [0, 1].map(() => ({ thigh: mesh(this.parts.thigh), shin: mesh(this.parts.shin) }));
  }

  /** Forgets the poses so far (see SailorRig.restart). */
  restart() {
    this.tick = NaN;
  }

  /** What the next pose carries on from, and putting it back (see SailorRig.remember). */
  remember(): number[] {
    return [this.tick, this.lastSheet, this.hauling];
  }

  recall(tape: readonly number[]) {
    [this.tick, this.lastSheet, this.hauling] = tape;
  }

  /**
   * Poses the sailor from the sim state at a sim tick, carrying on from the tick before (see SailorRig.step).
   * @param tillerTip end of the tiller, where the extension is hinged
   * @param sheetBlock the ratchet block on the thwart that the mainsheet tail comes out of
   */
  step(boat: Boat, tick: number, tillerTip: Vector3, sheetBlock: Vector3, stride = 1) {
    const fresh = tick !== this.tick + stride;
    this.tick = tick;
    const time = tick / TICK_RATE;
    // Athwartships: in the bottom of the boat near the middle, up on the gunwale and leaning out when hiking.
    const weight = boat.weight;
    const out = Math.abs(weight);
    const sideSign = weight < 0 ? -1 : 1;
    const hike = smoothstep(0.48, 0.9, out);
    const cockpit = this.seatAt(boat.fore);
    const z = cockpit.seatZ - boat.fore * 0.24;
    const floor = floorAt(z);
    const x = sideSign * (out < 0.5 ? 0.68 * out : 0.34 + 0.44 * (out - 0.5));
    pelvis.set(x, lerp(floor + 0.1, sheer(stationAt(z)) + 0.05, hike), z);
    this.hips.copy(pelvis);

    // Faces across the boat toward the sail, turning to face the bow while crossing the middle.
    const yaw = Math.min(1, Math.max(-1, x / 0.22)) * 0.85 * (Math.PI / 2);
    facing.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    right.set(-facing.z, 0, facing.x);

    // Duck when the boom is close overhead, as in a tack or gybe.
    const boomX = Math.tan(Math.max(-1.4, Math.min(1.4, boat.boom))) * (z - MAST_Z);
    const duck = (1 - smoothstep(0.16, 0.4, Math.abs(x - boomX))) * (pelvis.y + 0.62 > BOOM_Y ? 1 : 0);
    const lean = hike * 0.62;
    spine.set(sideSign * Math.sin(lean), Math.cos(lean), 0).addScaledVector(facing, 0.14 + 1.15 * duck).normalize();
    neck.copy(pelvis).addScaledVector(spine, TORSO);

    // Torso frame: spine up, chest toward the facing direction.
    basisZ.copy(facing).addScaledVector(spine, -facing.dot(spine)).normalize();
    basisX.crossVectors(spine, basisZ);
    matrix.makeBasis(basisX, spine, basisZ);
    this.torso.position.copy(pelvis);
    this.torso.quaternion.setFromRotationMatrix(matrix);

    // Head: looks up the sail and a little toward the bow.
    look.copy(facing).multiplyScalar(0.8).add(tmp.set(0, 0.22 - 0.5 * duck, -0.55)).normalize();
    const cross = glare(boat, tick);
    if (cross) {
      const angle = cross.bearing + cross.shake;
      look.lerp(tmp.set(Math.sin(angle), -0.12, -Math.cos(angle)), cross.weight * (1 - duck)).normalize();
    }
    basisX.crossVectors(UP, look).normalize();
    tmp.crossVectors(look, basisX);
    matrix.makeBasis(basisX, tmp, look);
    this.head.position.copy(neck).addScaledVector(spine, 0.085).addScaledVector(UP, 0.05);
    this.head.quaternion.setFromRotationMatrix(matrix);

    // Hands. The aft hand steers with the tiller extension; the forward hand holds the mainsheet.
    grip.copy(pelvis).addScaledVector(facing, 0.26).addScaledVector(UP, 0.2);
    grip.z += 0.14;
    tmp.copy(grip).sub(tillerTip);
    const span = tmp.length();
    if (span > EXTENSION_LEN) grip.copy(tillerTip).addScaledVector(tmp, EXTENSION_LEN / span);

    // Hauling in shows as the sheet hand pulling back toward the chest, hand over hand.
    if (fresh) {
      this.lastSheet = boat.sheet;
      this.hauling = 0;
    }
    const rate = (boat.sheet - this.lastSheet) / (TICK * stride);
    this.lastSheet = boat.sheet;
    this.hauling = ease(this.hauling, Math.min(1, Math.abs(rate) * 4) * (rate < 0 ? 1 : -0.5), 8, TICK * stride);
    const stroke = cockpit.follows !== undefined && !this.crew ? 0 : this.hauling * (0.5 + 0.5 * Math.sin(time * 9));
    const hold = tmp
      .copy(pelvis)
      .addScaledVector(facing, 0.3 + 0.07 * boat.sheetLoad - 0.14 * stroke)
      .addScaledVector(UP, 0.27 + 0.05 * stroke);
    hold.z -= 0.17;
    // Under load the sheet pulls the hand toward its block.
    look.copy(sheetBlock).sub(hold).normalize();
    hold.addScaledVector(look, 0.05 * boat.sheetLoad);

    // On the port side the sailor's right hand is the aft one; swap smoothly while crossing.
    const rightIsAft = smoothstep(-0.5, 0.5, facing.x);
    const holdX = hold.x;
    const holdY = hold.y;
    const holdZ = hold.z;
    for (let i = 0; i < 2; i++) {
      const sign = i === 0 ? 1 : -1; // 0 = right arm, 1 = left arm
      const steers = i === 0 ? rightIsAft : 1 - rightIsAft;
      root.copy(neck).addScaledVector(spine, -0.045).addScaledVector(right, sign * 0.16);
      target.set(
        lerp(holdX, grip.x, steers),
        lerp(holdY, grip.y, steers),
        lerp(holdZ, grip.z, steers),
      );
      pole.set(0, -1, 0).addScaledVector(right, sign * 0.5).addScaledVector(facing, -0.4);
      if (this.crew) {
        // Keep the free hand on the knee and pull the sheet with the other.
        target.copy(pelvis).addScaledVector(facing, 0.24).addScaledVector(right, sign * 0.115).addScaledVector(UP, 0.14);
        if (i === 1) target.addScaledVector(facing, -0.11 * stroke).addScaledVector(UP, 0.08 + 0.06 * stroke);
        if (cockpit.footForward !== undefined) target.z = Math.max(target.z, cockpit.footForward + 0.02);
        pole.set(0, 0.15, 0).addScaledVector(right, sign).addScaledVector(facing, -0.5);
      }
      reach(UPPER_ARM, FOREARM + 0.02);
      lay(this.arms[i].upper, root, joint);
      lay(this.arms[i].fore, joint, end);
      // The palm sits just beyond the wrist the reach solved for.
      const hand = this.crew ? (i === 0 ? this.tillerHand : this.sheetHand) : steers > 0.5 ? this.tillerHand : this.sheetHand;
      hand.copy(end);
    }

    // Legs: knees up with feet braced on the floor toward the middle of the boat.
    const legReach = lerp(0.4, 0.36, hike);
    for (let i = 0; i < 2; i++) {
      const sign = i === 0 ? 1 : -1;
      root.copy(pelvis).addScaledVector(right, sign * 0.085);
      target.copy(pelvis).addScaledVector(facing, legReach).addScaledVector(right, sign * 0.12);
      pole.set(0, 1, 0).addScaledVector(facing, 0.35);
      if (cockpit.footForward !== undefined) {
        // Close behind the thwart the feet stay aft of it, and the knees go up and apart, not forward under it.
        target.z = Math.max(target.z, cockpit.footForward);
        pole.set(0, 1, 0.3).addScaledVector(right, sign * 0.6);
      }
      target.y = floorAt(target.z) + 0.07;
      reach(THIGH, SHIN);
      lay(this.legs[i].thigh, root, joint);
      lay(this.legs[i].shin, joint, end);
      this.feet[i].copy(end);
    }
  }

  dispose() {
    for (const geometry of Object.values(this.parts)) geometry.dispose();
    this.material.dispose();
  }
}

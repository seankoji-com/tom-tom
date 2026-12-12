// Drives the sailor rig without a browser, on the skeleton and skin shipped in public/sailor.glb:
// the joints as plain bones, the skin worked out on the CPU, and a race sailed tick by tick with the same
// tiller and boom points src/render/boat.ts hands the rig.
import { readFileSync } from "node:fs";
import { Bone, Matrix4, Object3D, Quaternion, Vector3 } from "three";
import { MAST_FOOT, MAST_Z, RUDDER_MAX, RUDDER_Z, TILLER_LEN, TILLER_Y } from "../../src/render/sabot/dims";
import {
  beam, BULKHEAD_Z, CENTRE_SHEET, COCKPIT_SOLIDS, foredeckTop, MAST_RADIUS, stationAt, STERN_SHEET, type SheetLayout,
} from "../../src/render/sabot/hull";
import { cockpitFor, type Seat } from "../../src/render/sabot/sailor";
import { SailorRig, type RigMeasures } from "../../src/render/sabot/sailor-rig";
import type { Boat } from "../../src/sim/boat";
import { applyEvent, createRace, stepRace, TICK, type InputEvent, type Key, type RaceOptions, type RaceState } from "../../src/sim/race";

interface GltfJson {
  asset: { extras: { kit: Record<string, { id: number; base: number[] }>; hands: RigMeasures["hands"]; measures: { capTopM: number[]; statureM: number } } };
  nodes: { name: string; translation?: number[]; children?: number[] }[];
  accessors: { bufferView: number; count: number }[];
  meshes: { primitives: { attributes: Record<string, number>; indices: number }[] }[];
  images: { bufferView: number }[];
  bufferViews: { byteOffset: number; byteLength: number }[];
  skins: { joints: number[]; inverseBindMatrices: number }[];
}

/** Reads the GLB container: its JSON chunk and binary chunk. */
function readGlb(path: string) {
  const file = readFileSync(path);
  const jsonLength = file.readUInt32LE(12);
  const json = JSON.parse(file.subarray(20, 20 + jsonLength).toString("utf8")) as GltfJson;
  const binary = file.subarray(20 + jsonLength + 8);
  return { bytes: file.length, json, binary };
}

export const glb = readGlb("public/sailor.glb");
export const measures: RigMeasures = { hands: glb.json.asset.extras.hands, capTop: glb.json.asset.extras.measures.capTopM };

/** The bytes of one accessor, copied so they are aligned for a typed array. */
function accessorBytes(index: number) {
  const view = glb.json.bufferViews[glb.json.accessors[index].bufferView];
  return new Uint8Array(glb.binary.subarray(view.byteOffset, view.byteOffset + view.byteLength)).buffer;
}

const primitive = glb.json.meshes[0].primitives[0];
const skin = glb.json.skins[0];
const bindPositions = new Float32Array(accessorBytes(primitive.attributes.POSITION));
const skinJoints = new Uint8Array(accessorBytes(primitive.attributes.JOINTS_0));
const skinWeights = new Float32Array(accessorBytes(primitive.attributes.WEIGHTS_0));
const inverseBind = new Float32Array(accessorBytes(skin.inverseBindMatrices));
/** Vertices in the shipped skin. */
export const VERTICES = bindPositions.length / 3;

export interface Skeleton {
  root: Object3D;
  joint: (name: string) => Bone;
  /** Where every skinned vertex is in the boat's frame for the pose the bones hold: x, y, z per vertex. */
  skinned: () => Float32Array;
}

/** Builds the rig's joints as plain bones from the model's node table. */
export function skeleton(): Skeleton {
  const { nodes } = glb.json;
  const bones = nodes.map((node) => {
    const bone = new Bone();
    bone.name = node.name;
    if (node.translation) bone.position.fromArray(node.translation);
    return bone;
  });
  nodes.forEach((node, i) => node.children?.forEach((child) => bones[i].add(bones[child])));
  const root = new Object3D();
  root.add(bones[nodes.findIndex((node) => node.name === "root")]);
  const byName = new Map(bones.map((bone) => [bone.name, bone]));
  const palette = skin.joints.map(() => new Matrix4());
  const out = new Float32Array(VERTICES * 3);
  const skinned = () => {
    root.updateMatrixWorld(true);
    skin.joints.forEach((node, k) => {
      palette[k].fromArray(inverseBind, k * 16).premultiply(bones[node].matrixWorld);
    });
    for (let v = 0; v < VERTICES; v++) {
      const x = bindPositions[v * 3];
      const y = bindPositions[v * 3 + 1];
      const z = bindPositions[v * 3 + 2];
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let k = 0; k < 4; k++) {
        const weight = skinWeights[v * 4 + k];
        if (weight === 0) continue;
        const e = palette[skinJoints[v * 4 + k]].elements;
        sx += weight * (e[0] * x + e[4] * y + e[8] * z + e[12]);
        sy += weight * (e[1] * x + e[5] * y + e[9] * z + e[13]);
        sz += weight * (e[2] * x + e[6] * y + e[10] * z + e[14]);
      }
      out[v * 3] = sx;
      out[v * 3 + 1] = sy;
      out[v * 3 + 2] = sz;
    }
    return out;
  };
  return { root, joint: (name: string) => byName.get(name)!, skinned };
}

/** Every joint the rig poses, in the model's order. */
export const JOINTS = skin.joints.map((node) => glb.json.nodes[node].name);

export const down = (key: Key, tick: number): InputEvent => ({ tick, type: "down", key });
export const up = (key: Key, tick: number): InputEvent => ({ tick, type: "up", key });
export const hold = (key: Key, from: number, to: number): InputEvent[] => [down(key, from), up(key, to)];
/** The sim's "Go!" tick in a learn race; the boats start sailing on the next one. */
export const GO = 163;

/**
 * Where the boat model puts the tiller's end, and the ratchet block the mainsheet tail comes out of, for a
 * sailing state: a single-hander's centre mainsheet unless another layout is given.
 */
export function gearPoints(boat: Boat, tillerTip: Vector3, sheetBlock: Vector3, sheet: SheetLayout = CENTRE_SHEET) {
  const helm = boat.steer * RUDDER_MAX;
  tillerTip.set(-Math.sin(helm) * TILLER_LEN, TILLER_Y, RUDDER_Z - Math.cos(helm) * TILLER_LEN);
  sheetBlock.set(...sheet.ratchet);
}

/** The mainsheet layout of the boat a sailor in `seat` sails: the two-up boat sheets from the stern. */
export const sheetFor = (seat: Seat) => (seat === "crew" || seat === "helm-two-up" ? STERN_SHEET : CENTRE_SHEET);

/**
 * A rigged sailor on the shipped skeleton, posed with the tiller and boom points src/render/boat.ts hands it:
 * what a PoseTrack drives of a boat model, as the model passes it on to its sailor.
 */
export function posedSailor(seat: Seat = "helm") {
  const { root, joint } = skeleton();
  const sheet = sheetFor(seat);
  const rig = new SailorRig(root, measures, cockpitFor(seat), 0, seat === "crew");
  const tillerTip = new Vector3();
  const sheetBlock = new Vector3();
  return {
    rig,
    /** Poses the sailor for a sim tick, as BoatView.step in src/render/boat.ts does. */
    step(boat: Boat, tick: number) {
      gearPoints(boat, tillerTip, sheetBlock, sheet);
      rig.step(boat, tick, tillerTip, sheetBlock);
    },
    restart: () => rig.restart(),
    remember: () => rig.remember(),
    recalls: (_tape: number[]) => true,
    recall: (tape: number[]) => rig.recall(tape),
    /** The top of the cap and the steering hand's grip point, in the boat's frame, from the posed bones. */
    seen() {
      root.updateMatrixWorld(true);
      const side = rig.state.rightSteers > 0.5 ? "r" : "l";
      return {
        cap: rig.headTop.clone(),
        grip: new Vector3().fromArray(measures.hands[side].grip).applyMatrix4(joint("hand_" + side).matrixWorld),
      };
    },
  };
}

/** What the boat model draws and the rig holds on one sim tick. */
export interface Sailed {
  tick: number;
  race: RaceState;
  boat: Boat;
  rig: SailorRig;
  tillerTip: Vector3;
  /** Where a hand's grip point is, from the posed bones alone. */
  grip: (side: "l" | "r") => Vector3;
  /** A joint's rotation in the boat's frame. */
  turned: (name: string) => Quaternion;
  /** A joint's position in the boat's frame. */
  at: (name: string) => Vector3;
  /** The skin for this pose (see Skeleton.skinned); the array is reused from tick to tick. */
  skinned: () => Float32Array;
  /** The other sailor in the same boat, when `partner` was asked for. */
  partner: { rig: SailorRig; at: (name: string) => Vector3 } | null;
}

export interface SailOptions {
  /** Key script; ticks are the race's own. */
  script?: InputEvent[];
  ticks: number;
  race?: RaceOptions;
  /** Which boat the sailor is in: 0 Tom Tom, 1… the rivals. A function picks it from the race. */
  boat?: number | ((race: RaceState) => number);
  seat?: Seat;
  /** Poses nothing before this tick: the sim alone runs up to it. */
  from?: number;
  /** False shows each tick's solved pose as it is, without the limit on how fast the drawn pose follows it. */
  follows?: boolean;
  /** Poses a second sailor in the same boat, in this seat. */
  partner?: Seat;
}

/**
 * Sails a race from its opening state with a key script and poses a rig on every 60 Hz tick, for the helm of
 * a single-hander unless a seat is given.
 */
export function sail(options: SailOptions, each: (seen: Sailed) => void) {
  const { root, joint, skinned } = skeleton();
  const seat = options.seat ?? "helm";
  const sheet = sheetFor(seat);
  const rig = new SailorRig(root, measures, cockpitFor(seat), 0, seat === "crew");
  rig.follows = options.follows ?? true;
  const other = options.partner ? skeleton() : null;
  const otherRig = other && new SailorRig(other.root, measures, cockpitFor(options.partner!), 1.7, options.partner === "crew");
  const partner = other && otherRig
    ? { rig: otherRig, at: (name: string) => new Vector3().setFromMatrixPosition(other.joint(name).matrixWorld) }
    : null;
  const race = createRace(options.race);
  const index = typeof options.boat === "function" ? options.boat(race) : options.boat ?? 0;
  const tillerTip = new Vector3();
  const sheetBlock = new Vector3();
  const script = options.script ?? [];
  for (let i = 0; i < options.ticks; i++) {
    for (const event of script) if (event.tick === race.tick) applyEvent(race, event);
    stepRace(race, TICK);
    if (race.tick < (options.from ?? 0)) continue;
    const boat = index === 0 ? race.boat : race.rivals[index - 1];
    gearPoints(boat, tillerTip, sheetBlock, sheet);
    rig.step(boat, race.tick, tillerTip, sheetBlock);
    otherRig?.step(boat, race.tick, tillerTip, sheetBlock);
    root.updateMatrixWorld(true);
    other?.root.updateMatrixWorld(true);
    each({
      tick: race.tick, race, boat, rig, tillerTip, skinned, partner,
      grip: (side) => new Vector3().fromArray(measures.hands[side].grip).applyMatrix4(joint("hand_" + side).matrixWorld),
      turned: (name) => joint(name).getWorldQuaternion(new Quaternion()),
      at: (name) => new Vector3().setFromMatrixPosition(joint(name).matrixWorld),
    });
  }
}

/**
 * Which solid part of the boat a point in the boat's frame is inside, if any: the thwart, the centreboard
 * case with its capping and the lowered board's head, the decked-over bow, or the mast.
 */
export function solidAround(x: number, y: number, z: number): string | null {
  for (const solid of COCKPIT_SOLIDS) {
    if (Math.abs(x - solid.centre[0]) < solid.size[0] / 2 && Math.abs(y - solid.centre[1]) < solid.size[1] / 2
      && Math.abs(z - solid.centre[2]) < solid.size[2] / 2) return solid.name;
  }
  if (Math.hypot(x, z - MAST_Z) < MAST_RADIUS && y > MAST_FOOT) return "mast";
  if (z < BULKHEAD_Z && y < foredeckTop(z) && Math.abs(x) < beam(stationAt(z))) return "foredeck";
  return null;
}

/** The joint a vertex of the skin follows most. */
export function leadJoint(vertex: number) {
  let lead = 0;
  for (let k = 1; k < 4; k++) if (skinWeights[vertex * 4 + k] > skinWeights[vertex * 4 + lead]) lead = k;
  return JOINTS[skinJoints[vertex * 4 + lead]];
}

/** How many vertices of a skin (x, y, z per vertex) are inside each solid part of the boat. */
export function verticesInside(skin: Float32Array, allowed?: (solid: string, vertex: number) => boolean) {
  const inside: Record<string, number> = {};
  for (let v = 0; v < skin.length; v += 3) {
    const solid = solidAround(skin[v], skin[v + 1], skin[v + 2]);
    if (solid && !allowed?.(solid, v / 3)) inside[solid] = (inside[solid] ?? 0) + 1;
  }
  return inside;
}

/** How far each joint turned and travelled between two ticks, kept as the worst seen. */
export interface Motion {
  /** Largest turn of any joint in one tick, degrees, with the joint and tick it happened on. */
  turn: number;
  turnAt: string;
  /** Largest travel of either elbow in one tick, metres. */
  elbow: number;
  elbowAt: string;
  /** Largest turn of each joint, degrees. */
  byJoint: Record<string, number>;
  ticks: number;
}

/** Follows every joint from tick to tick; call `see` once per tick with the pose just solved. */
export function motionWatch() {
  const motion: Motion = { turn: 0, turnAt: "", elbow: 0, elbowAt: "", byJoint: {}, ticks: 0 };
  let last: { q: Quaternion[]; elbows: Vector3[] } | null = null;
  const see = (seen: Sailed, note = "") => {
    const q = JOINTS.map((name) => seen.turned(name));
    const elbows = [seen.at("forearm_l"), seen.at("forearm_r")];
    if (last) {
      motion.ticks++;
      JOINTS.forEach((name, i) => {
        const turn = (q[i].angleTo(last!.q[i]) * 180) / Math.PI;
        motion.byJoint[name] = Math.max(motion.byJoint[name] ?? 0, turn);
        if (turn > motion.turn) {
          motion.turn = turn;
          motion.turnAt = `${name} at tick ${seen.tick}${note && ", " + note}`;
        }
      });
      elbows.forEach((elbow, i) => {
        const travel = elbow.distanceTo(last!.elbows[i]);
        if (travel > motion.elbow) {
          motion.elbow = travel;
          motion.elbowAt = `${i === 0 ? "left" : "right"} elbow at tick ${seen.tick}${note && ", " + note}`;
        }
      });
    }
    last = { q, elbows };
  };
  return { motion, see };
}

// The rigged sailor without a browser: the limb solver, which pose a sailing state selects,
// the shipped model's budgets, and the full rig driven on the real skeleton from public/sailor.glb.
import { readFileSync } from "node:fs";
import { Bone, Box3, Mesh, MeshStandardMaterial, Object3D, Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  BOOM_LEN, BOOM_Y, EXTENSION_LEN, extensionDrawn, MAST_Z, RUDDER_MAX, RUDDER_Z, TILLER_LEN, TILLER_Y,
} from "../src/render/sabot/dims";
import { CENTRE_SHEET } from "../src/render/sabot/hull";
import { cockpitAt, HAIR, ponytail, TOBY_KIT } from "../src/render/sabot/sailor";
import { aimRotation, solveTwoBone } from "../src/render/sabot/sailor-ik";
import {
  boomSideSoon, boomSweepThreat, boomThreat, capsizeRoll, inWater, rightHandSteers, seatPose, SEATED_WEIGHT, type Cockpit,
} from "../src/render/sabot/sailor-pose";
import { SailorRig, type RigMeasures } from "../src/render/sabot/sailor-rig";
import { PROTOTYPE_COURSE, makeBoat, type Boat } from "../src/sim/boat";
import { applyEvent, createRace, stepRace, TICK, type InputEvent, type Key } from "../src/sim/race";
import { splashdown } from "../src/sim/wash";

// Cockpit measures at the sailor's station, as src/render/sabot/sailor.ts derives them from the hull lines.
const cockpit: Cockpit = {
  floorY: -0.0755, sheerY: 0.3004, halfBeam: 0.594, seatZ: 0.42, boomUnderY: BOOM_Y - 0.085, mastZ: MAST_Z, boomLen: BOOM_LEN,
};

interface GltfJson {
  asset: { extras: { kit: Record<string, { id: number; base: number[] }>; hands: RigMeasures["hands"]; measures: { capTopM: number[]; statureM: number } } };
  nodes: { name: string; translation?: number[]; children?: number[] }[];
  accessors: { count: number }[];
  meshes: { primitives: { indices: number }[] }[];
  images: { bufferView: number }[];
  bufferViews: { byteOffset: number; byteLength: number }[];
  skins: { joints: number[] }[];
}

/** Reads the GLB container: its JSON chunk and binary chunk. */
function readGlb(path: string) {
  const file = readFileSync(path);
  const jsonLength = file.readUInt32LE(12);
  const json = JSON.parse(file.subarray(20, 20 + jsonLength).toString("utf8")) as GltfJson;
  const binary = file.subarray(20 + jsonLength + 8);
  return { bytes: file.length, json, binary };
}

const glb = readGlb("public/sailor.glb");

/** Builds the rig's joints as plain bones from the model's node table. */
function skeleton() {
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
  return { root, joint: (name: string) => byName.get(name)! };
}

const measures: RigMeasures = { hands: glb.json.asset.extras.hands, capTop: glb.json.asset.extras.measures.capTopM };

function rigFor(change: Partial<Boat>, seconds = 2) {
  const { root, joint } = skeleton();
  const rig = new SailorRig(root, measures, () => cockpit);
  const boat = { ...makeBoat(), ...change };
  const helm = boat.steer * (35 * Math.PI) / 180;
  const tillerTip = new Vector3(-Math.sin(helm) * TILLER_LEN, TILLER_Y, RUDDER_Z - Math.cos(helm) * TILLER_LEN);
  const sheetBlock = new Vector3(...CENTRE_SHEET.ratchet);
  for (let i = 0; i < seconds * 60; i++) rig.step(boat, i, tillerTip, sheetBlock);
  root.updateMatrixWorld(true);
  const at = (name: string) => new Vector3().setFromMatrixPosition(joint(name).matrixWorld);
  /** Where the hand's grip point is, from the posed bones alone. */
  const grip = (side: "l" | "r") => new Vector3().fromArray(measures.hands[side].grip).applyMatrix4(joint("hand_" + side).matrixWorld);
  return { rig, boat, at, grip, tillerTip, sheetBlock, joint };
}

const down = (key: Key, tick: number): InputEvent => ({ tick, type: "down", key });
const up = (key: Key, tick: number): InputEvent => ({ tick, type: "up", key });
/** The original one-mark start used by these recorded rig manoeuvres. */
const GO = 163;

/** What the boat model draws and the rig holds on one sim tick. */
interface Sailed {
  tick: number;
  boat: Boat;
  rig: SailorRig;
  tillerTip: Vector3;
  /** Where a hand's grip point is, from the posed bones alone. */
  grip: (side: "l" | "r") => Vector3;
  /** A joint's rotation in the boat's frame. */
  turned: (name: string) => Quaternion;
}

/**
 * Sails a learn race from its opening state with a key script and poses the rig on every 60 Hz tick,
 * with the same tiller and boom points src/render/boat.ts gives it.
 */
function sail(script: InputEvent[], ticks: number, each: (seen: Sailed) => void) {
  const { root, joint } = skeleton();
  const rig = new SailorRig(root, measures, cockpitAt);
  const race = createRace({ course: PROTOTYPE_COURSE });
  const tillerTip = new Vector3();
  const sheetBlock = new Vector3();
  for (let i = 0; i < ticks; i++) {
    for (const event of script) if (event.tick === race.tick) applyEvent(race, event);
    stepRace(race, TICK);
    const boat = race.boat;
    const helm = boat.steer * RUDDER_MAX;
    tillerTip.set(-Math.sin(helm) * TILLER_LEN, TILLER_Y, RUDDER_Z - Math.cos(helm) * TILLER_LEN);
    sheetBlock.set(...CENTRE_SHEET.ratchet);
    rig.step(boat, race.tick, tillerTip, sheetBlock);
    root.updateMatrixWorld(true);
    each({
      tick: race.tick, boat, rig, tillerTip,
      grip: (side) => new Vector3().fromArray(measures.hands[side].grip).applyMatrix4(joint("hand_" + side).matrixWorld),
      turned: (name) => joint(name).getWorldQuaternion(new Quaternion()),
    });
  }
}

/**
 * How far a grip point is from the tiller extension as src/render/boat.ts draws it: a rod from the tiller's
 * end toward the published steering hand, `extensionDrawn` long. Zero when the grip is on the rod.
 */
function offExtension(grip: Vector3, tillerTip: Vector3, tillerHand: Vector3) {
  const aim = tillerHand.clone().sub(tillerTip);
  const drawn = extensionDrawn(aim.length());
  aim.normalize();
  const along = Math.min(drawn, Math.max(0, grip.clone().sub(tillerTip).dot(aim)));
  return grip.distanceTo(tillerTip.clone().addScaledVector(aim, along));
}

describe("two-bone reach", () => {
  const solve = (target: Vector3, pole = new Vector3(0, -1, 0)) => {
    const mid = new Vector3();
    const end = new Vector3();
    const root = new Vector3(0.1, 0.9, 0.2);
    const reached = solveTwoBone(root, target, pole, 0.19, 0.2, mid, end);
    return { reached, root, mid, end };
  };

  it("puts the end joint on a reachable target and keeps both bone lengths", () => {
    for (const target of [new Vector3(0.3, 0.8, 0.35), new Vector3(0.1, 0.6, 0.25), new Vector3(-0.1, 1.0, 0.4)]) {
      const { reached, root, mid, end } = solve(target);
      expect(reached).toBe(true);
      expect(end.distanceTo(target)).toBeLessThan(1e-6);
      expect(mid.distanceTo(root)).toBeCloseTo(0.19, 6);
      expect(end.distanceTo(mid)).toBeCloseTo(0.2, 6);
    }
  });

  it("bends the middle joint toward the pole", () => {
    const down = solve(new Vector3(0.35, 0.9, 0.2), new Vector3(0, -1, 0));
    const up = solve(new Vector3(0.35, 0.9, 0.2), new Vector3(0, 1, 0));
    expect(down.mid.y).toBeLessThan(0.9);
    expect(up.mid.y).toBeGreaterThan(0.9);
  });

  it("stretches straight toward a target out of reach, and says so", () => {
    const { reached, root, mid, end } = solve(new Vector3(1.5, 0.9, 0.2));
    expect(reached).toBe(false);
    expect(end.distanceTo(root)).toBeCloseTo(0.39, 3);
    expect(Number.isFinite(mid.x + mid.y + mid.z)).toBe(true);
    expect(end.x).toBeGreaterThan(root.x);
  });

  it("turns a bone onto its solved direction about its own hinge", () => {
    const rest = new Vector3(0.6, -0.8, 0);
    const hinge = new Vector3(0, 0, 1);
    const direction = new Vector3(0, 0.3, 1).normalize();
    const normal = new Vector3(1, 0, 0);
    const turn = aimRotation(rest, hinge, direction, normal, new Quaternion());
    expect(rest.clone().applyQuaternion(turn).distanceTo(direction)).toBeLessThan(1e-6);
    expect(hinge.clone().applyQuaternion(turn).dot(normal)).toBeGreaterThan(0.999);
  });
});

describe("pose selection", () => {
  it("seats the sailor on the windward side by default: port on port tack", () => {
    const port = seatPose({ weight: -SEATED_WEIGHT, fore: 0, windward: -1 }, cockpit);
    expect(port.side).toBe(-1);
    expect(port.seat).toBeCloseTo(1, 5);
    expect(port.hike).toBe(0);
    expect(port.x).toBeCloseTo(-(cockpit.halfBeam - 0.075), 3);
    expect(port.y).toBeGreaterThan(cockpit.sheerY); // hips above the gunwale: sitting on it
    expect(port.facing).toBeGreaterThan(0.7); // side-on, facing across the boat
    const starboard = seatPose({ weight: SEATED_WEIGHT, fore: 0, windward: 1 }, cockpit);
    expect(starboard.x).toBeCloseTo(-port.x, 6);
  });

  it("blends from sitting in to hiking out as the weight goes out", () => {
    const poses = [0.42, 0.6, 0.8, 1].map((weight) => seatPose({ weight, fore: 0, windward: 1 }, cockpit));
    for (let i = 1; i < poses.length; i++) {
      expect(poses[i].hike).toBeGreaterThan(poses[i - 1].hike);
      expect(poses[i].x).toBeGreaterThan(poses[i - 1].x);
      expect(poses[i].leanOut).toBeGreaterThan(poses[i - 1].leanOut);
    }
    expect(poses[3].hike).toBe(1);
    expect(poses[3].leanOut).toBeGreaterThan(0.5);
  });

  it("crosses the middle low, facing forward and ahead of the tiller", () => {
    const middle = seatPose({ weight: 0, fore: 0, windward: 1 }, cockpit);
    expect(middle.seat).toBe(0);
    expect(middle.x).toBeCloseTo(0, 6);
    expect(middle.facing).toBe(0);
    expect(middle.y).toBeLessThan(cockpit.floorY + 0.25);
    expect(middle.z).toBeLessThan(cockpit.seatZ - 0.15);
    expect(middle.leanForward).toBeGreaterThan(1);
    // The hips move continuously through the middle of the boat.
    const before = seatPose({ weight: -0.01, fore: 0, windward: 1 }, cockpit);
    const after = seatPose({ weight: 0.01, fore: 0, windward: 1 }, cockpit);
    expect(Math.abs(after.x - before.x)).toBeLessThan(0.03);
  });

  it("moves fore and aft with the weight", () => {
    const forward = seatPose({ weight: 0.42, fore: 1, windward: 1 }, cockpit);
    const aft = seatPose({ weight: 0.42, fore: -1, windward: 1 }, cockpit);
    expect(forward.z).toBeLessThan(aft.z - 0.4); // the bow is −Z
  });

  it("sees the boom coming only when it is over the head and the head is high enough to meet it", () => {
    const top = 1.1;
    expect(boomThreat(-0.5, 0.4, top, 0.4, cockpit)).toBe(0); // boom out to starboard, sailor to port
    expect(boomThreat(-0.5, 0.4, top, -0.37, cockpit)).toBeGreaterThan(0.9); // boom swung over the port side
    expect(boomThreat(0, 0.3, top, 0, cockpit)).toBe(1); // boom amidships, sailor crossing
    expect(boomThreat(0, 0.3, 0.4, 0, cockpit)).toBe(0); // already below it
    expect(boomThreat(0, MAST_Z + BOOM_LEN + 0.6, top, 0, cockpit)).toBe(0); // aft of the boom's end
  });

  it("ducks for a boom that is about to sweep across, before it moves", () => {
    const top = 1.1;
    // Seated to port, boom out to starboard: no threat where it is, but its swing to port passes over the head.
    expect(boomThreat(-0.5, 0.4, top, 0.4, cockpit)).toBe(0);
    expect(boomSweepThreat(-0.5, 0.4, top, 0.4, -0.4, cockpit)).toBeGreaterThan(0.9);
    expect(boomSweepThreat(-0.5, 0.4, top, 0.4, 0.3, cockpit)).toBe(0); // staying to leeward
    // Port tack (wind on the port side, boom to starboard). Sailing along, the boom stays to starboard.
    expect(boomSideSoon(-45, 0)).toBe(1);
    // Luffing through head to wind with the helm still over: the boom is about to go to port.
    expect(boomSideSoon(-10, -0.8)).toBe(-1);
    expect(boomSideSoon(-10, 0.8)).toBe(1); // bearing away again: it is not
    expect(boomSideSoon(8, -0.8)).toBe(-1); // through the wind: to leeward on the new tack
    // Running by the lee toward a gybe on starboard tack, turning further off the wind.
    expect(boomSideSoon(172, 0)).toBe(-1);
    expect(boomSideSoon(172, -0.8)).toBe(1);
  });

  it("keeps each hand's job while crossing and changes hands on the new side", () => {
    expect(rightHandSteers(false, -0.5)).toBe(true); // on the port side the right hand is aft
    expect(rightHandSteers(true, 0)).toBe(true); // crossing: the extension stays in the old hand, behind the back
    expect(rightHandSteers(true, 0.1)).toBe(true);
    expect(rightHandSteers(true, 0.5)).toBe(false); // seated to starboard: the left hand takes over
  });

  it("puts the sailor in the water in the middle of a capsize and back aboard by the end", () => {
    expect(inWater(0)).toBe(0);
    expect(inWater(1.85)).toBe(0);
    expect(inWater(1.0)).toBe(1);
    expect(inWater(0.05)).toBe(0);
    expect(capsizeRoll(50, 1.85)).toBeCloseTo(50, 5); // starts from the sim's heel
    expect(capsizeRoll(50, 1.2)).toBeCloseTo(86, 5); // laid right over
    expect(capsizeRoll(-50, 1.2)).toBeCloseTo(-86, 5);
    expect(Math.abs(capsizeRoll(50, 0.001))).toBeLessThan(1); // righted
  });
});

describe("shipped model", () => {
  const { json } = glb;

  it("is within the size and triangle budgets, with one texture of at most 1024 px", () => {
    expect(glb.bytes).toBeLessThanOrEqual(3_000_000);
    const triangles = json.accessors[json.meshes[0].primitives[0].indices].count / 3;
    expect(triangles).toBeLessThanOrEqual(15_000);
    expect(json.images).toHaveLength(1);
    const view = json.bufferViews[json.images[0].bufferView];
    const png = glb.binary.subarray(view.byteOffset, view.byteOffset + view.byteLength);
    expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
    expect(png.readUInt32BE(16)).toBeLessThanOrEqual(1024);
    expect(png.readUInt32BE(20)).toBeLessThanOrEqual(1024);
  });

  it("is a ten-year-old's height and carries the 27-joint rig", () => {
    expect(json.asset.extras.measures.statureM).toBeGreaterThan(1.38);
    expect(json.asset.extras.measures.statureM).toBeLessThan(1.46); // 1.40 m plus sole and cap
    expect(json.skins[0].joints).toHaveLength(27);
  });

  it("is painted in Toby's kit, the same colours the game holds", () => {
    const painted = Object.fromEntries(
      Object.entries(json.asset.extras.kit).map(([name, { base }]) => [name, (base[0] << 16) | (base[1] << 8) | base[2]]),
    );
    expect(painted).toEqual(TOBY_KIT);
  });
});

describe("rig on the real skeleton", () => {
  it("holds the tiller extension as it is drawn, and the sheet: each grip within 1 cm of the gear", () => {
    for (const change of [
      {}, { weight: 0.42, tack: "starboard" as const, boom: -0.4 }, { weight: -1 }, { fore: 0.8 }, { steer: 0.6 },
      { weight: -1, fore: 1, steer: -1 }, { weight: 1, fore: 1, steer: 1, tack: "starboard" as const, boom: -0.4 },
    ]) {
      const { rig, grip, tillerTip } = rigFor(change);
      const steering = rig.state.rightSteers > 0.5 ? "r" : "l";
      const sheeting = steering === "r" ? "l" : "r";
      // On the rod the boat model draws, not merely where the rig says the hand is.
      expect(offExtension(grip(steering), tillerTip, rig.tillerHand)).toBeLessThan(0.01);
      expect(grip(sheeting).distanceTo(rig.sheetHand)).toBeLessThan(0.01);
    }
  });

  it("keeps the grip within the tiller extension's length of the tiller, wherever the sailor sits", () => {
    let furthest = 0;
    for (const weight of [-1, -0.7, -0.42, 0.42, 0.7, 1]) {
      for (const fore of [-1, 0, 1]) {
        for (const steer of [-1, -0.5, 0, 0.5, 1]) {
          const { rig, grip, tillerTip } = rigFor({ weight, fore, steer, tack: weight > 0 ? "starboard" : "port", boom: weight > 0 ? -0.4 : 0.4 }, 1);
          const steering = rig.state.rightSteers > 0.5 ? "r" : "l";
          furthest = Math.max(furthest, grip(steering).distanceTo(tillerTip));
          expect(offExtension(grip(steering), tillerTip, rig.tillerHand)).toBeLessThan(0.01);
        }
      }
    }
    expect(furthest).toBeLessThanOrEqual(EXTENSION_LEN);
  });

  // Review finding: holding A, W and Left from the opening state left the steering palm 81.4 cm from the
  // tiller's end, 11.4 cm past the end of the 70 cm extension.
  it("keeps hold of the extension hiked out and forward with the helm hard over (A, W and Left held)", () => {
    let worst = 0;
    let furthest = 0;
    let at = 0;
    sail([down("a", 0), down("w", 0), down("ArrowLeft", 0)], 400, ({ tick, rig, grip, tillerTip }) => {
      const steering = rig.state.rightSteers > 0.5 ? "r" : "l";
      const off = offExtension(grip(steering), tillerTip, rig.tillerHand);
      furthest = Math.max(furthest, grip(steering).distanceTo(tillerTip));
      if (off > worst) {
        worst = off;
        at = tick;
      }
    });
    console.log(`A+W+Left: palm at most ${(furthest * 100).toFixed(1)} cm from the tiller's end; worst gap to the drawn extension ${(worst * 100).toFixed(1)} cm at ${(at * TICK).toFixed(2)} s`);
    expect(furthest).toBeLessThanOrEqual(EXTENSION_LEN);
    expect(worst).toBeLessThan(0.005);
  });

  it("keeps the steering hand on the drawn extension through a tack and a gybe, the change of hands included", () => {
    const T0 = GO + 470;
    const scripts = {
      tack: [down("ArrowLeft", T0), up("ArrowLeft", T0 + 200)],
      gybe: [down("ArrowRight", T0), up("ArrowRight", T0 + 330)],
    };
    for (const [name, script] of Object.entries(scripts)) {
      let worst = 0;
      let at = "";
      let changing = 0;
      sail(script, T0 + 600, ({ boat, rig, grip, tillerTip }) => {
        if (rig.state.swim > 0.01) return;
        const steering = rig.state.rightSteers > 0.5 ? "r" : "l";
        if (rig.state.rightSteers > 0.02 && rig.state.rightSteers < 0.98) changing++;
        const off = offExtension(grip(steering), tillerTip, rig.tillerHand);
        if (off > worst) {
          worst = off;
          at = `${(rig.tillerHand.distanceTo(tillerTip) * 100).toFixed(1)} cm from the tiller's end, seat ${rig.state.seat.toFixed(2)}, duck ${rig.state.duck.toFixed(2)}, right steers ${rig.state.rightSteers.toFixed(2)}, helm ${boat.steer.toFixed(2)}`;
        }
      });
      console.log(`${name}: steering grip at most ${(worst * 1000).toFixed(1)} mm off the drawn extension (${at}); ${changing} frames changing hands`);
      expect(changing).toBeGreaterThan(20); // the hands did change over
      expect(worst).toBeLessThan(0.005);
    }
  });

  // Review finding: after A and Right for 5 s, centring the helm with A still held, the steering forearm
  // turned more than 90° from one 60 Hz frame to the next, over and over.
  it("never snaps the steering arm from frame to frame (A and Right for 5 s, then the helm centred)", () => {
    for (const from of [GO, GO + 7, 400]) {
      let worst = 0;
      let at = 0;
      let flips = 0;
      let last: Quaternion | null = null;
      let lastSide = "";
      sail(
        [down("a", from), down("ArrowRight", from), up("ArrowRight", from + 300), down("c", from + 300), up("c", from + 302)],
        from + 700,
        ({ tick, rig, turned }) => {
          const steering = rig.state.rightSteers > 0.5 ? "r" : "l";
          const now = turned("forearm_" + steering);
          // Aboard, and the same hand as last frame: a capsize or a change of hands is a different movement.
          if (last && steering === lastSide && rig.state.swim < 0.01) {
            const turn = now.angleTo(last);
            if (turn > Math.PI / 2) flips++;
            if (turn > worst) {
              worst = turn;
              at = tick;
            }
          }
          last = now;
          lastSide = steering;
        },
      );
      console.log(`A+Right from tick ${from}: steering forearm turned at most ${((worst * 180) / Math.PI).toFixed(1)}° in a frame (tick ${at}); frames over 90°: ${flips}`);
      expect(flips).toBe(0);
      // The sim centres the rudder in one tick, so the tiller's end jumps 41 cm; nothing else moves the arm this fast.
      expect(worst).toBeLessThan((30 * Math.PI) / 180);
    }
  });

  it("steers with the aft hand: right on the port side, left on the starboard side", () => {
    const port = rigFor({ weight: -0.42, tack: "port" });
    expect(port.rig.state.rightSteers).toBe(1);
    expect(port.rig.tillerHand.z).toBeGreaterThan(port.rig.sheetHand.z);
    const starboard = rigFor({ weight: 0.42, tack: "starboard", boom: -0.4 });
    expect(starboard.rig.state.rightSteers).toBe(0);
    expect(starboard.rig.tillerHand.z).toBeGreaterThan(starboard.rig.sheetHand.z);
  });

  it("sits with the hips on the windward gunwale and the feet on the cockpit floor", () => {
    const { at } = rigFor({});
    expect(at("pelvis").x).toBeLessThan(-0.45);
    expect(at("pelvis").y).toBeGreaterThan(cockpit.sheerY + 0.05);
    for (const foot of ["foot_l", "foot_r"]) {
      expect(at(foot).y).toBeGreaterThan(cockpit.floorY + 0.03);
      expect(at(foot).y).toBeLessThan(cockpit.floorY + 0.12);
      expect(Math.abs(at(foot).x)).toBeLessThan(cockpit.halfBeam - 0.1);
    }
  });

  it("hikes with the shoulders outboard and the feet hooked at the centreline strap", () => {
    const { at, rig } = rigFor({ weight: -1 });
    expect(rig.state.hike).toBeGreaterThan(0.95);
    expect(at("chest").x).toBeLessThan(-(cockpit.halfBeam + 0.1));
    expect(rig.headTop.x).toBeLessThan(-0.85);
    for (const foot of ["foot_l", "foot_r"]) {
      expect(Math.abs(at(foot).x)).toBeLessThan(0.16);
      expect(at(foot).y).toBeLessThan(cockpit.floorY + 0.14);
    }
  });

  it("gets the head under the boom when the boom is over it", () => {
    // Seated to port with the boom swung across onto the port side, as at the start of a tack.
    const { rig } = rigFor({ boom: -0.3 }, 1);
    expect(rig.state.duck).toBeGreaterThan(0.9);
    expect(rig.headTop.y).toBeLessThan(cockpit.boomUnderY);
    // Crossing the middle with the boom amidships.
    const crossing = rigFor({ weight: 0, boom: 0 }, 1);
    expect(crossing.rig.headTop.y).toBeLessThan(cockpit.boomUnderY);
    // Sitting up again once the boom has gone to leeward.
    const clear = rigFor({ boom: 0.4 }, 2);
    expect(clear.rig.state.duck).toBeLessThan(0.02);
    expect(clear.rig.headTop.y).toBeGreaterThan(0.95);
  });

  it("leaves the boat in a capsize and lets go of the tiller extension and sheet", () => {
    const { rig, at, grip } = rigFor({ heel: 50, recover: 1.0 }, 1);
    expect(rig.state.swim).toBeGreaterThan(0.95);
    expect(at("pelvis").y).toBeGreaterThan(cockpit.sheerY); // out past the gunwale plane of the boat on her side
    // Both hands are on the thwart, forward of where the sheet and extension were held.
    for (const side of ["l", "r"] as const) {
      expect(grip(side).z).toBeLessThan(0.05);
      expect(Math.abs(grip(side).y - (cockpit.sheerY - 0.08))).toBeLessThan(0.08);
    }
  });

  it("never produces a broken pose across the sailing states", () => {
    for (const weight of [-1, -0.42, -0.1, 0, 0.1, 0.42, 1]) {
      for (const boom of [-1.2, -0.3, 0, 0.3, 1.2]) {
        const { rig, joint } = rigFor({ weight, boom, tack: weight > 0 ? "starboard" : "port" }, 0.5);
        expect(Number.isFinite(rig.headTop.lengthSq() + rig.tillerHand.lengthSq() + rig.sheetHand.lengthSq())).toBe(true);
        for (const name of ["pelvis", "chest", "head", "hand_l", "hand_r", "foot_l", "foot_r"]) {
          const q = joint(name).quaternion;
          expect(Math.abs(q.length() - 1)).toBeLessThan(1e-6);
        }
      }
    }
  });
});

describe("a girl's ponytail", () => {
  it("hangs down from the gap at the back of the cap and never reaches up over it", () => {
    const tail = ponytail(new MeshStandardMaterial());
    const box = new Box3().setFromObject(tail);
    // The root sits just inside the gap at the origin; the rest falls below it.
    expect(box.max.y).toBeLessThan(0.025);
    expect(box.min.y).toBeLessThan(-0.18);
    (tail.children[0] as Mesh).geometry.dispose();
  });

  it("is the colour of the hair painted under the cap", () => {
    const painted = Number(/^HAIR = (0x[0-9a-f]+)/m.exec(readFileSync("art/sailor/atlas.py", "utf8"))![1]);
    const channels = (hex: number) => [hex >> 16, (hex >> 8) & 255, hex & 255];
    // The painted strands are lifted up to 15%, so allow a few levels either way.
    channels(HAIR).forEach((level, i) => expect(Math.abs(level - channels(painted)[i])).toBeLessThan(8));
  });
});

describe("a sailor thrown clear of a wreck", () => {
  const wrecked = { wreck: { tick: 0, kind: "Cruiser", push: { x: 1, z: 0 }, spin: 220 }, finished: true } as Partial<Boat>;
  /** Head, knees and feet relative to the hips, `seconds` after the hit. The sailor faces +Z. */
  const shape = (seconds: number) => {
    const { at } = rigFor(wrecked, seconds);
    const pelvis = at("pelvis");
    return {
      head: at("head").sub(pelvis),
      knees: ["shin_l", "shin_r"].map((name) => at(name).sub(pelvis)),
      feet: ["foot_l", "foot_r"].map((name) => at(name).sub(pelvis)),
    };
  };

  it("treads water with the legs hanging and kicking in turn, not sitting", () => {
    const tread = shape(splashdown(false) + 0.2);
    for (const knee of tread.knees) expect(knee.y).toBeLessThan(-0.2);
    for (const foot of tread.feet) expect(foot.y).toBeLessThan(-0.55);
    expect(Math.abs(tread.feet[0].z - tread.feet[1].z)).toBeGreaterThan(0.1);
  });

  it("leans into the stroke with the head forward and the legs trailing while swimming to the hull", () => {
    const swim = shape(splashdown(false) + 1.05);
    expect(swim.head.z).toBeGreaterThan(0.3);
    for (const foot of swim.feet) expect(foot.z).toBeLessThan(-0.35);
  });

  it("sits on the hull with the knees bent over its side once aboard", () => {
    const seated = shape(6);
    for (const knee of seated.knees) {
      expect(knee.y).toBeGreaterThan(-0.1);
      expect(knee.z).toBeGreaterThan(0.25);
    }
  });
});

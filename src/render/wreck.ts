// A Sabot run down by a powerboat, played big for fun: the hull is launched and lands upside down, the rig and
// rudder are torn off, the sailors fly out and splash down in their life jackets, and splinters rain on the water.
// Everything is worked out from the seconds since the hit, so a replay draws the same wreck at the same tick.
import {
  BoxGeometry, Color, DoubleSide, Group, InstancedMesh, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D,
  Quaternion, RingGeometry, Vector3,
} from "three";
import type { Boat } from "../sim/boat";
import { spunAngle, thrownDistance } from "../sim/wash";
import { seeded } from "./sabot/dims";
import { toWorld, yawFor } from "./frame";

const GRAVITY = 9.8;
/** Seconds the hull is in the air, and how high it goes (metres). */
export const HULL_FLIGHT = 1.3;
const HULL_LIFT = 6.4;

/** The hull's pose `age` seconds after the hit: lift above the water, roll and pitch in radians. Lands upside down. */
export function hullPose(age: number, side: number, time: number) {
  if (age < HULL_FLIGHT) {
    const t = age / HULL_FLIGHT;
    const ease = t * t * (3 - 2 * t);
    return {
      lift: HULL_LIFT * age - 0.5 * (2 * HULL_LIFT / HULL_FLIGHT) * age * age,
      roll: side * 3 * Math.PI * ease,
      pitch: 0.7 * Math.sin(Math.PI * t),
    };
  }
  // Upside down, her bottom just showing, rocking in the chop. Turned over, the hull hangs below her waterline,
  // so she is lifted for the bottom to float clear.
  return { lift: 0.3 + 0.04 * Math.sin(time * 1.7), roll: side * Math.PI + 0.05 * Math.sin(time * 1.3), pitch: 0.04 * Math.sin(time * 1.1) };
}

/** Where the boat was struck, and which way she was heading: worked back from where the sim has thrown her since. */
export function wreckOrigin(boat: Boat, age: number) {
  const w = boat.wreck!;
  const thrown = thrownDistance(age);
  return { x: boat.x - w.push.x * thrown, z: boat.z - w.push.z * thrown, heading: boat.heading - spunAngle(age, w.spin) };
}

/** Where to watch a wreck from: a little short of where she was struck, looking the way everything is thrown. */
export function wreckView(boat: Boat, age: number) {
  const w = boat.wreck!;
  const origin = wreckOrigin(boat, age);
  return { x: origin.x - w.push.x * 2, z: origin.z - w.push.z * 2, heading: (Math.atan2(w.push.x, w.push.z) * 180 / Math.PI + 360) % 360 };
}

/** Something thrown off the boat: where it starts in the boat's frame, how it is thrown, how it lies once down. */
export interface Throw {
  /** Start in the boat's frame (metres; x to starboard, y up, z aft). */
  from: [number, number, number];
  /** Speed along the push, across it (to the push's left), and up, metres per second. */
  push: number;
  side: number;
  up: number;
  /** Turns while in the air, and the height it floats at once down. */
  turns: number;
  float: number;
  /** Lies flat on the water once down (a sail), rather than upright (a sailor in a life jacket). */
  flat?: boolean;
}

const scratch = new Vector3();
const axis = new Vector3();
const q = new Quaternion();

/** Flight time of a throw from `y0` metres up at `up` metres per second. */
const landing = (y0: number, up: number) => (up + Math.sqrt(up * up + 2 * GRAVITY * y0)) / GRAVITY;

/**
 * Places a thrown object in the scene `age` seconds after the hit. Returns the seconds since it landed (negative
 * while it is still in the air) and where, so the caller can splash.
 */
export function placeThrow(object: Object3D, plan: Throw, boat: Boat, age: number, time: number, out: Vector3) {
  const w = boat.wreck!;
  const origin = wreckOrigin(boat, age);
  const yaw = yawFor(origin.heading);
  // The start, turned with the boat as she was heading when struck.
  scratch.set(...plan.from).applyAxisAngle(axis.set(0, 1, 0), yaw);
  const start = toWorld(origin.x, origin.z, 0, out).add(scratch);
  // The push in Three space (sim north is −Z), and the side to its left.
  const px = w.push.x, pz = -w.push.z;
  const lx = -pz, lz = px;
  const flight = landing(start.y, plan.up);
  const t = Math.min(age, flight);
  // Once down it drifts on a little and slows.
  const drift = age > flight ? 0.6 * (1 - Math.exp(-(age - flight))) : 0;
  const along = plan.push * t + Math.sign(plan.push || 1) * drift, across = plan.side * t + Math.sign(plan.side || 1) * drift * 0.5;
  object.position.set(
    start.x + px * along + lx * across,
    age < flight ? start.y + plan.up * t - 0.5 * GRAVITY * t * t : plan.float + 0.05 * Math.sin(time * 1.8 + plan.turns),
    start.z + pz * along + lz * across,
  );
  object.quaternion.setFromAxisAngle(axis.set(0, 1, 0), yaw);
  if (age < flight) {
    // Tumbling end over end across the line of flight.
    object.quaternion.premultiply(q.setFromAxisAngle(axis.set(-lx, 0, -lz).normalize(), plan.turns * 2 * Math.PI * (t / flight)));
  } else if (plan.flat) {
    object.quaternion.multiply(q.setFromAxisAngle(axis.set(0, 0, 1), Math.PI / 2));
  }
  out.set(object.position.x, 0, object.position.z);
  return age - flight;
}

/** Splinters of hull and a few white rings where things hit the water, drawn in the scene's own frame. */
export class WreckDebris {
  readonly group = new Group();
  private readonly shards: InstancedMesh;
  private readonly rings: Mesh[] = [];
  private readonly ringMaterial: MeshBasicMaterial[] = [];
  private readonly flights: { v: Vector3; spin: Vector3; from: Vector3 }[] = [];
  private readonly pose = new Object3D();

  constructor(hull: Color) {
    this.group.name = "wreck";
    this.group.userData.apart = true;
    const random = seeded(77);
    const count = 22;
    // Torn to a point at one end, as split ply is.
    const splinter = new BoxGeometry(0.30, 0.012, 0.075);
    const corners = splinter.getAttribute("position");
    for (let i = 0; i < corners.count; i++) if (corners.getX(i) > 0) corners.setXYZ(i, corners.getX(i), corners.getY(i), 0.15 * corners.getZ(i) + 0.02);
    splinter.computeVertexNormals();
    this.shards = new InstancedMesh(splinter, new MeshStandardMaterial({ roughness: 0.7 }), count);
    this.shards.frustumCulled = false;
    const wood = new Color(0x9a6a3a), white = new Color(0x9c9a92);
    for (let i = 0; i < count; i++) {
      this.shards.setColorAt(i, i % 4 === 0 ? hull : i % 4 === 1 ? white : wood);
      const angle = random() * Math.PI * 2;
      const speed = 2 + random() * 5;
      this.flights.push({
        v: new Vector3(Math.cos(angle) * speed, 3 + random() * 6, Math.sin(angle) * speed),
        spin: new Vector3(random() * 14 - 7, random() * 14 - 7, random() * 14 - 7),
        from: new Vector3(random() - 0.5, 0.3 + random() * 0.4, random() * 2 - 1),
      });
    }
    this.group.add(this.shards);
    for (let i = 0; i < 4; i++) {
      const material = new MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, side: DoubleSide });
      const ring = new Mesh(new RingGeometry(0.55, 1, 28).rotateX(-Math.PI / 2), material);
      ring.visible = false;
      this.rings.push(ring);
      this.ringMaterial.push(material);
      this.group.add(ring);
    }
  }

  /**
   * Draws the debris `age` seconds after the hit, struck at `origin` (sim metres) and pushed along `push`.
   * `splashes` are where and how long ago things landed (negative: not yet).
   */
  update(origin: { x: number; z: number }, push: { x: number; z: number }, age: number, time: number,
    splashes: { at: Vector3; since: number }[]) {
    const centre = toWorld(origin.x, origin.z, 0, scratch);
    this.flights.forEach((f, i) => {
      // Thrown mostly the way the powerboat was going.
      const vx = f.v.x + push.x * 3, vz = f.v.z - push.z * 3;
      const down = landing(f.from.y, f.v.y);
      const t = Math.min(age, down);
      const settle = age > down ? 0.4 * (1 - Math.exp(-(age - down))) : 0;
      this.pose.position.set(
        centre.x + f.from.x + vx * t + vx * 0.1 * settle,
        age < down ? f.from.y + f.v.y * t - 0.5 * GRAVITY * t * t : 0.02 + 0.03 * Math.sin(time * 2 + i),
        centre.z + f.from.z + vz * t + vz * 0.1 * settle,
      );
      this.pose.rotation.set(f.spin.x * t, f.spin.y * t, age < down ? f.spin.z * t : 0);
      this.pose.updateMatrix();
      this.shards.setMatrixAt(i, this.pose.matrix);
    });
    this.shards.instanceMatrix.needsUpdate = true;
    this.rings.forEach((ring, i) => {
      const splash = splashes[i];
      const since = splash?.since ?? -1;
      ring.visible = since >= 0 && since < 1.6;
      if (!ring.visible) return;
      ring.position.set(splash.at.x, 0.04, splash.at.z);
      ring.scale.setScalar(0.6 + since * 3.2);
      this.ringMaterial[i].opacity = 0.38 * (1 - since / 1.6) ** 1.5;
    });
  }

  dispose() {
    this.group.removeFromParent();
    this.shards.geometry.dispose();
    (this.shards.material as MeshStandardMaterial).dispose();
    this.shards.dispose();
    for (const ring of this.rings) ring.geometry.dispose();
    for (const material of this.ringMaterial) material.dispose();
  }
}

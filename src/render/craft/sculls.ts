// The rowing quads: two carbon shells and the eight rowers in them. Everything is instanced, so both crews together are a
// few draws. Each rower follows the oars: up the slide with straight arms to the catch, legs, back and arms to the finish.
import {
  CapsuleGeometry, Color, CylinderGeometry, DoubleSide, Frustum, Group, InstancedMesh, Matrix4, MeshStandardMaterial, Object3D, Quaternion,
  Sphere, SphereGeometry, Vector3, type BufferGeometry, type Camera, type Scene,
} from "three";
import { ROWING_LANES, rowingPose } from "../../sim/rowers";
import { toWorld, yawFor } from "../frame";
import { Bucket } from "../sabot/hull";
import { dimSkyLight } from "../sabot/skylight";
import { mould, pipe, type Point, sheet } from "./kit";

const CREW = 4, CREWS = ROWING_LANES.length;
/** Metres between seats, and where the oarlocks are. */
const SEAT = 1.36, LOCK = { x: 0.79, y: 0.36, z: 0.4 };
const HANDLE = -0.9;
const THIGH = 0.47, SHIN = 0.48, UPPER = 0.31, FORE = 0.31, TRUNK = 0.5;
const seatAt = (k: number) => (k - (CREW - 1) / 2) * SEAT;

/** Half the shell's width and its depth, from one end (0) to the other (1). */
const girth = (t: number) => 0.31 * Math.sin(Math.PI * t) ** 0.72;

function shell() {
  const gloss = new Bucket(), matt = new Bucket(), metal = new Bucket();
  const skin = (t: number, a: number): Point => [girth(t) * Math.sin(a), 0.2 - (0.12 + 0.24 * girth(t) / 0.31) * Math.cos(a) ** 1.4, 12 * t - 6];
  for (const side of [-1, 1]) {
    // The instance colour paints the shell; a white band runs along under the gunwale.
    for (const [colour, from, to] of [[0xffffff, 0, 1.12], [0xf6f3ea, 1.12, 1.3], [0xffffff, 1.3, Math.PI / 2]] as const) {
      sheet(gloss, colour, 36, colour === 0xffffff ? 3 : 1, (u, v) => {
        const [x, y, z] = skin(u, from + (to - from) * v);
        return [side * x, y, z];
      });
    }
  }
  // Canvas decks fore and aft, crowned, and the open well between.
  const open = 2.75;
  for (const [from, to] of [[0, 0.5 - open / 12], [0.5 + open / 12, 1]]) {
    sheet(gloss, 0xf6f3ea, 14, 6, (u, v) => {
      const t = from + (to - from) * u, across = 2 * v - 1;
      return [girth(t) * across, 0.2 + 0.09 * (1 - across * across) * girth(t) / 0.31, 12 * t - 6];
    });
  }
  sheet(matt, 0x20262a, 14, 4, (u, v) => {
    const t = 0.5 + (2 * u - 1) * open / 12, across = 2 * v - 1;
    return [girth(t) * across * 0.96, 0.2 - 0.17 * Math.sqrt(Math.max(0, 1 - across ** 4)), 12 * t - 6];
  });
  for (const side of [-1, 1]) {
    pipe(matt, 0xd9d2bd, 0.016, ...Array.from({ length: 9 }, (_, i): Point => {
      const t = 0.5 + (i / 4 - 1) * open / 12;
      return [side * girth(t), 0.215, 12 * t - 6];
    }));
  }
  for (let k = 0; k < CREW; k++) {
    const z = seatAt(k);
    for (const side of [-1, 1]) {
      // Slide rails, foot stretchers, shoes, and the riggers out to the gates.
      pipe(metal, 0xbfc9ce, 0.011, [side * 0.12, 0.23, z - 0.34], [side * 0.12, 0.23, z + 0.36]);
      mould(matt, 0x1a1e22, [side * 0.09, 0.27, z + 0.8], [0.085, 0.24, 0.07], 0.03, 0.72);
      pipe(metal, 0x2a3035, 0.014, [side * 0.27, 0.22, z + 0.12], [side * 0.55, 0.29, z + 0.27], [side * LOCK.x, LOCK.y - 0.05, z + LOCK.z]);
      pipe(metal, 0x2a3035, 0.014, [side * 0.27, 0.22, z + 0.68], [side * 0.55, 0.29, z + 0.53], [side * LOCK.x, LOCK.y - 0.05, z + LOCK.z]);
      metal.add(new CylinderGeometry(0.018, 0.018, 0.14, 10).translate(side * LOCK.x, LOCK.y, z + LOCK.z), 0xd8b24a);
    }
  }
  // Bow ball.
  gloss.add(new SphereGeometry(0.035, 12, 8).translate(0, 0.2, -6.0), 0xf6f3ea);
  return { gloss: gloss.build(), matt: matt.build(), metal: metal.build() };
}

/** A sculling oar lying along +X from the gate: handle inboard, spoon blade outboard. */
function oar() {
  const b = new Bucket();
  b.add(new CylinderGeometry(0.02, 0.024, 2.5, 10).rotateZ(Math.PI / 2).translate(0.42, 0, 0), 0x1c2126);
  b.add(new CylinderGeometry(0.021, 0.021, 0.2, 10).rotateZ(Math.PI / 2).translate(HANDLE, 0, 0), 0x2f8f6b);
  b.add(new CylinderGeometry(0.034, 0.034, 0.12, 12).rotateZ(Math.PI / 2).translate(0, 0, 0), 0xe9ebea);
  sheet(b, 0xffe15a, 8, 4, (u, v) => {
    const wide = 0.115 * Math.min(1, u * 4) ** 0.6 * (1 - 0.12 * u), across = 2 * v - 1;
    return [1.62 + 0.46 * u, 0.035 * across * across - 0.03 * u * u, wide * across];
  });
  return b.build();
}

/** Hips to shoulders, standing on the origin and facing +Z. */
function trunk() {
  const b = new Bucket();
  // Rowing shorts, rounded under, then the singlet.
  b.add(new SphereGeometry(1, 12, 6).scale(0.165, 0.11, 0.135).translate(0, 0.03, 0.01), 0x1a2128);
  const outline: [number, number][] = [[0.03, 0.155], [0.12, 0.155], [0.24, 0.13], [0.38, 0.165], [0.47, 0.175], [0.53, 0.13], [0.565, 0.06], [0.6, 0.05]];
  sheet(b, 0xffffff, 14, 12, (u, v) => {
    const s = v * (outline.length - 1), k = Math.min(outline.length - 2, Math.floor(s)), f = s - k, e = f * f * (3 - 2 * f);
    const y = outline[k][0] + (outline[k + 1][0] - outline[k][0]) * f, r = outline[k][1] + (outline[k + 1][1] - outline[k][1]) * e;
    const a = u * Math.PI * 2;
    return [r * Math.cos(a) * (y > 0.4 ? 1.12 : 1), y, 0.66 * r * Math.sin(a)];
  });
  return b.build();
}

/** A head on its neck, facing +Z, in a peaked cap. */
function head() {
  const b = new Bucket(), skin = 0xd6a07c;
  b.add(new CylinderGeometry(0.047, 0.053, 0.12, 12).translate(0, 0.02, 0), skin);
  b.add(new SphereGeometry(0.1, 14, 10).scale(0.84, 1.12, 0.96).translate(0, 0.15, 0.012), skin);
  b.add(new SphereGeometry(0.02, 8, 6).scale(0.8, 1, 1.3).translate(0, 0.142, 0.108), skin);
  b.add(new SphereGeometry(0.103, 12, 5, 0, Math.PI * 2, Math.PI * 0.42, Math.PI * 0.32).rotateX(0.5).scale(0.88, 1.08, 1).translate(0, 0.155, -0.006), 0x4a3020);
  b.add(new SphereGeometry(0.108, 14, 5, 0, Math.PI * 2, 0, Math.PI * 0.46).scale(0.88, 1.06, 1).translate(0, 0.168, 0.005), 0xf7f7f3);
  b.add(new SphereGeometry(0.085, 10, 3, 0, Math.PI * 2, 0, Math.PI * 0.5).scale(0.85, 0.16, 1).translate(0, 0.185, 0.085), 0xf7f7f3);
  return b.build();
}

/** Bends a limb of two lengths from `a` toward `b`, its joint pushed toward `pole`. Leaves the joint in `out`. */
function joint(a: Vector3, b: Vector3, first: number, second: number, pole: Vector3, out: Vector3) {
  const reach = Math.min(a.distanceTo(b), (first + second) * 0.999);
  const along = (reach * reach + first * first - second * second) / (2 * reach);
  const off = Math.sqrt(Math.max(0, first * first - along * along));
  const line = b.clone().sub(a).normalize();
  const side = pole.clone().addScaledVector(line, -pole.dot(line)).normalize();
  return out.copy(a).addScaledVector(line, along).addScaledVector(side, off);
}

const STRIPS = [0x0f6ea8, 0xc43a22];
const UP = new Vector3(0, 1, 0);

export function createSculls(scene: Scene) {
  const group = new Group();
  group.name = "rowing-quads";
  const instanced = (geometry: BufferGeometry, count: number, roughness: number, metalness = 0, mirrored = false) => {
    const mesh = new InstancedMesh(geometry, new MeshStandardMaterial({ vertexColors: true, roughness, metalness, side: DoubleSide }), count);
    mesh.frustumCulled = false;
    mesh.userData.noReflect = !mirrored;
    dimSkyLight(mesh);
    group.add(mesh);
    return mesh;
  };
  const parts = shell();
  const hulls = [instanced(parts.gloss, CREWS, 0.24, 0, true), instanced(parts.matt, CREWS, 0.75), instanced(parts.metal, CREWS, 0.3, 0.7)];
  const oars = instanced(oar(), CREWS * CREW * 2, 0.4);
  const trunks = instanced(trunk(), CREWS * CREW, 0.8, 0, true), heads = instanced(head(), CREWS * CREW, 0.7);
  // Thighs, shins, upper arms and forearms, a pair of each: one unit-long limb, stretched to fit.
  const limb = new Bucket();
  limb.add(new CapsuleGeometry(0.5, 0.9, 3, 9).scale(1, 0.55, 1).translate(0, 0.5, 0), 0xffffff);
  const limbs = instanced(limb.build(), CREWS * CREW * 8, 0.75);
  const tones = [0xd9a684, 0xb87d58, 0xe2b594, 0x8a5a3c];
  const paint = new Color();
  for (let crew = 0; crew < CREWS; crew++) {
    hulls[0].setColorAt(crew, paint.set(STRIPS[crew]));
    for (let k = 0; k < CREW; k++) {
      const rower = crew * CREW + k;
      trunks.setColorAt(rower, paint.set(STRIPS[crew]));
      heads.setColorAt(rower, paint.set(0xffffff));
      const skin = new Color(tones[(k + 2 * crew) % tones.length]);
      // Rowing shorts to the knee; bare arms and shins.
      for (let l = 0; l < 8; l++) limbs.setColorAt(rower * 8 + l, l < 2 ? paint.set(0x1a2128) : skin);
    }
  }
  scene.add(group);

  const boat = new Object3D(), pivot = new Object3D(), matrix = new Matrix4(), part = new Matrix4(), turn = new Quaternion();
  const hip = new Vector3(), shoulder = new Vector3(), foot = new Vector3(), hand = new Vector3(), knee = new Vector3(), elbow = new Vector3();
  const from = new Vector3(), way = new Vector3(), size = new Vector3(), pole = new Vector3();
  // A crew not drawn is shrunk to nothing.
  const away = new Matrix4().makeScale(0, 0, 0);
  boat.rotation.order = "YXZ";
  pivot.rotation.order = "YXZ";

  function segment(slot: number, a: Vector3, b: Vector3, thick: number) {
    way.copy(b).sub(a);
    const length = way.length();
    turn.setFromUnitVectors(UP, way.divideScalar(length || 1));
    limbs.setMatrixAt(slot, matrix.multiplyMatrices(boat.matrix, part.compose(a, turn, size.set(thick, length, thick))));
  }

  const view = new Frustum(), projection = new Matrix4(), reach = new Sphere(new Vector3(), 9);
  /**
   * Rows both crews to where they are at `time` seconds of the race. With a camera, a crew behind it or too far off to
   * make out is left undrawn. The spheres are wide enough for a boat's reflection to stay in the picture with her.
   */
  return (time: number, visible: boolean, camera?: Camera) => {
    group.visible = visible;
    if (!visible) return;
    if (camera) view.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    let hidden = 0;
    ROWING_LANES.forEach((lane, crew) => {
      const phase = time * 2.9 + lane, pose = rowingPose(time, lane);
      toWorld(pose.x, pose.z, 0, reach.center);
      const drawn = !camera || (reach.center.distanceTo(camera.position) < 260 && view.intersectsSphere(reach));
      if (!drawn) {
        away.setPosition(0, -500, 0);
        for (const mesh of hulls) mesh.setMatrixAt(crew, away);
        for (const [mesh, each] of [[oars, CREW * 2], [trunks, CREW], [heads, CREW], [limbs, CREW * 8]] as const)
          for (let i = 0; i < each; i++) mesh.setMatrixAt(crew * each + i, away);
        hidden++;
        return;
      }
      // 1 at the catch, blades toward the bow and knees up; 0 at the finish.
      const compressed = 0.5 + 0.5 * Math.sin(phase);
      toWorld(pose.x, pose.z, 0.02 * Math.sin(phase), boat.position);
      boat.rotation.y = yawFor(pose.heading);
      boat.updateMatrix();
      for (const mesh of hulls) mesh.setMatrixAt(crew, boat.matrix);
      for (let k = 0; k < CREW; k++) {
        const rower = crew * CREW + k, z = seatAt(k), slot = rower * 8;
        const lean = -0.34 + 0.82 * compressed;
        hip.set(0, 0.31, z - 0.2 + 0.42 * compressed);
        turn.setFromAxisAngle(way.set(1, 0, 0), lean);
        trunks.setMatrixAt(rower, matrix.multiplyMatrices(boat.matrix, part.compose(hip, turn, size.set(1, 1, 1))));
        from.set(0, 0.57, 0).applyQuaternion(turn).add(hip);
        // Eyes on the horizon astern, whatever the back is doing.
        turn.setFromAxisAngle(way.set(1, 0, 0), lean * 0.25);
        heads.setMatrixAt(rower, matrix.multiplyMatrices(boat.matrix, part.compose(from, turn, size.set(1, 1, 1))));
        for (const side of [-1, 1]) {
          const i = side > 0 ? 1 : 0;
          pivot.position.set(side * LOCK.x, LOCK.y + 0.03, z + LOCK.z);
          pivot.rotation.set(0, (side < 0 ? Math.PI : 0) + side * 0.63 * Math.sin(phase), -0.13 - 0.09 * Math.cos(phase));
          pivot.updateMatrix();
          oars.setMatrixAt((rower * 2) + i, matrix.multiplyMatrices(boat.matrix, pivot.matrix));
          // One hand over the other where the handles cross.
          hand.set(HANDLE, 0, 0).applyMatrix4(pivot.matrix);
          shoulder.set(side * 0.18, TRUNK * 0.96, 0).applyAxisAngle(way.set(1, 0, 0), lean).add(hip);
          joint(shoulder, hand, UPPER, FORE, pole.set(side * 0.8, -1, -0.5), elbow);
          segment(slot + 4 + i, shoulder, elbow, 0.082);
          segment(slot + 6 + i, elbow, hand, 0.064);
          from.copy(hip).setX(side * 0.09).setY(0.34);
          foot.set(side * 0.09, 0.31, z + 0.78);
          joint(from, foot, THIGH, SHIN, pole.set(side * 0.25, 1, 0), knee);
          segment(slot + i, from, knee, 0.135);
          segment(slot + 2 + i, knee, foot, 0.095);
        }
      }
    });
    if (hidden === CREWS) group.visible = false;
    else for (const mesh of [...hulls, oars, trunks, heads, limbs]) mesh.instanceMatrix.needsUpdate = true;
  };
}

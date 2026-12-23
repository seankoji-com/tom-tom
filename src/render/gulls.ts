// Silver gulls wheeling over the river: the only living things on the water besides the sailors.
// All the birds are one mesh whose points are moved on the CPU each frame, so they cost a single draw call.
import { BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, MeshLambertMaterial, Vector3, type Scene } from "three";
import { toWorld } from "./frame";

/** One bird's place in the air at a moment, in sim coordinates: metres east, north and up, and its compass heading. */
export interface GullPose { x: number; z: number; y: number; heading: number; bank: number; flap: number }

const BIRDS = 6;
/** Half the wingspan in metres. A silver gull spans about 0.95 m; drawn half as big again, it reads from a dinghy. */
const WING = 0.74;
/** Rings along the body and points round each; ribs along each wing and points across each. */
const RINGS = 9, ROUND = 8, RIBS = 7, CHORD = 3;
const BODY = RINGS * ROUND, POINTS = BODY + 2 * RIBS * CHORD;
/** The body from the tip of the bill to the end of the tail: how far along, how thick, and how high it rides. */
const PROFILE = [
  [0.33, 0.004, -0.006], [0.27, 0.014, 0], [0.24, 0.034, 0.008], [0.19, 0.042, 0.012], [0.12, 0.056, 0.004],
  [0, 0.07, -0.008], [-0.14, 0.05, -0.004], [-0.24, 0.026, 0.004], [-0.36, 0.05, 0.008],
] as const;

/**
 * Where gull `index` is at `time` seconds, circling `centre`. Pure, and a function of time alone: a replay sees
 * the same birds at the same tick, and a paused game holds them still.
 */
export function gullPose(index: number, time: number, centre: { x: number; z: number }): GullPose {
  // Each bird has its own circle, height, pace and direction, fixed by its number.
  const seed = index * 2.399963;
  const turn = index % 2 ? -1 : 1;
  const radius = 17 + 9 * ((index * 0.618) % 1) + 4 * Math.sin(time * 0.05 + seed);
  const pace = (0.21 + 0.07 * ((index * 0.37) % 1)) * turn;
  const angle = seed + time * pace;
  // The circle's own centre wanders, so the flock never looks like a carousel.
  const drift = 9;
  const x = centre.x + Math.sin(time * 0.031 + seed) * drift + Math.sin(angle) * radius;
  const z = centre.z + Math.cos(time * 0.027 + seed * 1.7) * drift + Math.cos(angle) * radius;
  // Low enough to cross the chase camera's view of the far bank, and clear of a Sabot's 3.4 m mast.
  const y = 5.2 + 2.4 * ((index * 0.71) % 1) + 0.8 * Math.sin(time * 0.23 + seed * 3);
  // Flying round a circle clockwise from above, the tangent is the angle plus a quarter turn.
  const heading = ((angle + turn * Math.PI / 2) * 180 / Math.PI % 360 + 360) % 360;
  // A gull flaps a few beats, then glides on set wings.
  const cycle = (time * 0.19 + index * 0.37) % 1;
  const beating = cycle < 0.42 ? Math.sin(Math.PI * cycle / 0.42) : 0;
  const flap = beating * Math.sin(time * 15 + seed) * 0.62 + (1 - beating) * 0.16;
  return { x, z, y, heading, bank: turn * 0.38, flap };
}

export function createGulls(scene: Scene) {
  const positions = new Float32Array(BIRDS * POINTS * 3);
  const colours = new Float32Array(BIRDS * POINTS * 3);
  const normals = new Float32Array(BIRDS * POINTS * 3);
  const index: number[] = [];
  const white = [0.97, 0.97, 0.95], grey = [0.62, 0.66, 0.71], tip = [0.09, 0.1, 0.12], bill = [0.78, 0.17, 0.1];
  for (let bird = 0; bird < BIRDS; bird++) {
    const first = bird * POINTS;
    for (let ring = 0; ring < RINGS; ring++) for (let k = 0; k < ROUND; k++) {
      colours.set(ring < 2 ? bill : white, (first + ring * ROUND + k) * 3);
      if (ring + 1 === RINGS) continue;
      const a = first + ring * ROUND + k, b = first + ring * ROUND + (k + 1) % ROUND;
      index.push(a, a + ROUND, b, b, a + ROUND, b + ROUND);
    }
    for (let wing = 0; wing < 2; wing++) for (let rib = 0; rib < RIBS; rib++) for (let k = 0; k < CHORD; k++) {
      const at = first + BODY + (wing * RIBS + rib) * CHORD + k;
      // Pale grey wings with a white leading edge out to black tips.
      colours.set(rib >= RIBS - 1 ? tip : rib === RIBS - 2 && k > 0 ? tip : k === 0 && rib > 2 ? white : grey, at * 3);
      if (rib + 1 < RIBS && k + 1 < CHORD) index.push(at, at + CHORD, at + 1, at + 1, at + CHORD, at + CHORD + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setIndex(index);
  const position = new BufferAttribute(positions, 3), normal = new BufferAttribute(normals, 3);
  position.setUsage(DynamicDrawUsage);
  normal.setUsage(DynamicDrawUsage);
  geometry.setAttribute("position", position);
  geometry.setAttribute("color", new BufferAttribute(colours, 3));
  geometry.setAttribute("normal", normal);
  const mesh = new Mesh(geometry, new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }));
  mesh.name = "gulls";
  mesh.userData.noReflect = true;
  // The points move every frame, so the bounding sphere would be stale; the flock is always near the camera.
  mesh.frustumCulled = false;
  scene.add(mesh);

  const at = new Vector3(), forward = new Vector3(), right = new Vector3(), up = new Vector3(0, 1, 0);
  const p = new Vector3();
  const centre = { x: 0, z: 0 };
  let placed = false;

  /** Writes a point given along the bird (forward), across it (out along a wing) and up, in metres, and which way it faces. */
  function put(slot: number, along: number, across: number, lift: number, outX: number, outY: number) {
    p.copy(at).addScaledVector(forward, along).addScaledVector(right, across).addScaledVector(up, lift).toArray(positions, slot * 3);
    // Lit mostly from above whichever way a wing faces, so the flock never flickers dark as it banks.
    p.copy(right).multiplyScalar(outX).addScaledVector(up, outY).normalize().toArray(normals, slot * 3);
  }

  return {
    mesh,
    /**
     * Moves the flock for `time`. The birds circle a point that follows the boat at a walking pace, so they keep
     * the sailor company round the course without ever seeming tied to the mast.
     */
    update(time: number, dt: number, boat: { x: number; z: number }, visible: boolean) {
      mesh.visible = visible;
      if (!visible) return;
      const dx = boat.x - centre.x, dz = boat.z - centre.z;
      // A new race, or a replay that jumps: start over the boat rather than chase across the river.
      if (!placed || Math.hypot(dx, dz) > 90) {
        centre.x = boat.x;
        centre.z = boat.z;
        placed = true;
      } else {
        const follow = 1 - Math.exp(-dt * 0.35);
        centre.x += dx * follow;
        centre.z += dz * follow;
      }
      for (let bird = 0; bird < BIRDS; bird++) {
        const pose = gullPose(bird, time, centre);
        toWorld(pose.x, pose.z, pose.y, at);
        const heading = pose.heading * Math.PI / 180;
        // Sim north is Three −Z.
        forward.set(Math.sin(heading), 0, -Math.cos(heading));
        right.set(-forward.z, 0, forward.x);
        let slot = bird * POINTS;
        PROFILE.forEach(([along, thick, ride], ring) => {
          // The tail is a flat fan.
          const flat = ring === RINGS - 1 ? 0.14 : 1;
          for (let k = 0; k < ROUND; k++) {
            const a = k / ROUND * Math.PI * 2, x = Math.cos(a), y = Math.sin(a);
            put(slot++, along, x * thick, ride + y * thick * flat, x * 0.8, 0.45 + y);
          }
        });
        for (const side of [1, -1]) {
          // The inner wing lifts with the beat and the outer panel lifts further, so the wing bends at the wrist.
          // Banking raises the outside wing and drops the inside one.
          const lean = pose.bank * side;
          const wrist = (pose.flap - lean) * WING * 0.45, end = (pose.flap * 1.9 - lean) * WING * 0.8;
          for (let rib = 0; rib < RIBS; rib++) {
            const out = rib / (RIBS - 1), hand = Math.max(0, out * 2 - 1), arm = Math.min(1, out * 2);
            const lift = 0.02 + wrist * arm ** 1.2 + (end - wrist) * hand;
            // Forward to the wrist, then swept back to a point.
            const lead = 0.1 + 0.07 * Math.sin(arm * Math.PI / 2) - 0.2 * hand ** 1.4;
            const chord = (0.2 - 0.03 * arm) * (1 - hand ** 2.2) + 0.012;
            for (let k = 0; k < CHORD; k++) {
              const back = k / (CHORD - 1);
              put(slot++, lead - chord * back, side * (0.03 + (WING - 0.03) * out), lift + 0.09 * chord * Math.sin(Math.PI * back * 0.8), 0, 1);
            }
          }
        }
      }
      normal.needsUpdate = true;
      position.needsUpdate = true;
    },
  };
}

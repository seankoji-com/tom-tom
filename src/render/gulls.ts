// Silver gulls wheeling over the river: the only living things on the water besides the sailors.
// All the birds are one mesh whose points are moved on the CPU each frame, so they cost a single draw call.
import { BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, MeshLambertMaterial, Vector3, type Scene } from "three";
import { toWorld } from "./frame";

/** One bird's place in the air at a moment, in sim coordinates: metres east, north and up, and its compass heading. */
export interface GullPose { x: number; z: number; y: number; heading: number; bank: number; flap: number }

const BIRDS = 6;
/** Half the wingspan in metres. A silver gull spans about 0.95 m; drawn half as big again, it reads from a dinghy. */
const WING = 0.74;
/** Points per bird: a body of two triangles, and an inner and outer panel on each wing. */
const POINTS = 6 + 4 * 6;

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
  const white = [0.97, 0.97, 0.95], grey = [0.66, 0.7, 0.74], tip = [0.13, 0.14, 0.16];
  for (let bird = 0; bird < BIRDS; bird++) {
    // The body is white, the wings pale grey, and the outer wing panels end in black tips.
    const paint = [white, white, white, white, white, white,
      grey, grey, grey, grey, grey, grey, grey, tip, grey, grey, tip, tip,
      grey, grey, grey, grey, grey, grey, grey, tip, grey, grey, tip, tip];
    paint.forEach((colour, point) => colours.set(colour, (bird * POINTS + point) * 3));
    // Lit from above whichever way a wing faces, so the flock never flickers dark as it banks.
    for (let point = 0; point < POINTS; point++) normals.set([0, 1, 0], (bird * POINTS + point) * 3);
  }
  const geometry = new BufferGeometry();
  const position = new BufferAttribute(positions, 3);
  position.setUsage(DynamicDrawUsage);
  geometry.setAttribute("position", position);
  geometry.setAttribute("color", new BufferAttribute(colours, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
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

  /** Writes a point given along the bird (forward), across it (out along a wing) and up, in metres. */
  function put(slot: number, along: number, across: number, lift: number) {
    p.copy(at).addScaledVector(forward, along).addScaledVector(right, across).addScaledVector(up, lift);
    positions[slot * 3] = p.x;
    positions[slot * 3 + 1] = p.y;
    positions[slot * 3 + 2] = p.z;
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
        // Body: a slim diamond from bill to tail.
        put(slot++, 0.3, 0, 0); put(slot++, 0, 0.07, 0); put(slot++, 0, -0.07, 0);
        put(slot++, -0.34, 0, 0.02); put(slot++, 0, -0.07, 0); put(slot++, 0, 0.07, 0);
        for (const side of [1, -1]) {
          // The inner wing lifts with the beat and the outer panel lifts further, so the wing bends at the wrist.
          // Banking raises the outside wing and drops the inside one.
          const lean = pose.bank * side;
          const elbow = WING * 0.5, wrist = (pose.flap - lean) * elbow * 0.9, end = (pose.flap * 1.9 - lean) * WING * 0.8;
          put(slot++, 0.14, 0, 0); put(slot++, 0.12, side * elbow, wrist); put(slot++, -0.13, 0, 0);
          put(slot++, -0.13, 0, 0); put(slot++, 0.12, side * elbow, wrist); put(slot++, -0.1, side * elbow, wrist);
          put(slot++, 0.12, side * elbow, wrist); put(slot++, 0.02, side * WING, end); put(slot++, -0.1, side * elbow, wrist);
          put(slot++, -0.1, side * elbow, wrist); put(slot++, 0.02, side * WING, end); put(slot++, -0.07, side * WING * 0.92, end);
        }
      }
      position.needsUpdate = true;
    },
  };
}

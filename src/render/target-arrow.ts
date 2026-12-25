// A big arrow hanging over what the sailor is sailing for: the start line, the next mark or the finish line.
import { BackSide, ConeGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial, type Camera, type Scene } from "three";
import { courseMark, finishLine, lineCentre, markPoint, type Boat } from "../sim/boat";
import { toWorld } from "./frame";
import { asShown } from "./picture";

/** Height of the arrow's tip above the water, metres, before it grows with distance. */
const TIP = 2.6;

/** Where the arrow points for a boat: the line before the start and after the last mark, the next mark otherwise. */
export function arrowTarget(boat: Pick<Boat, "phase" | "course" | "leg">) {
  if (boat.phase === 0) return lineCentre();
  if (boat.phase === 2) return finishLine(boat.course).centre;
  return markPoint(courseMark(boat));
}

export function createTargetArrow(scene: Scene) {
  const group = new Group();
  group.name = "target-arrow";
  // A bright chevron with a dark rim behind it, so it reads against sky, water and hills alike.
  const bright = asShown(new MeshBasicMaterial({ color: 0x8dffcf }));
  // The rim is drawn from its back faces only: behind the bright arrow wherever they overlap, it shows as an
  // outline round the edge (an inverted-hull outline).
  const rim = asShown(new MeshBasicMaterial({ color: 0x063b48, side: BackSide }));
  const head = new ConeGeometry(0.62, 1.05, 4).rotateX(Math.PI).translate(0, 0.525, 0);
  const shaft = new CylinderGeometry(0.22, 0.22, 1.1, 4).translate(0, 1.6, 0);
  for (const [material, grow] of [[rim, 1.2], [bright, 1]] as const) {
    for (const geometry of [head, shaft]) {
      const mesh = new Mesh(geometry, material);
      mesh.scale.setScalar(grow);
      mesh.renderOrder = 7;
      group.add(mesh);
    }
  }
  group.visible = false;
  group.userData.noReflect = true;
  scene.add(group);
  return {
    group,
    /** Shows the arrow over `target` (sim metres), or hides it for null. */
    update(target: { x: number; z: number } | null, camera: Camera, time: number) {
      group.visible = target !== null;
      if (!target) return;
      toWorld(target.x, target.z, 0, group.position);
      // Grows with distance so a far mark is still marked, and bobs and turns so it catches the eye.
      const distance = camera.position.distanceTo(group.position);
      const scale = Math.min(9, Math.max(1, distance / 22));
      group.scale.setScalar(scale);
      group.position.y = TIP + (0.35 + 0.08 * scale) * Math.sin(time * 3.2) + scale * 0.4;
      group.rotation.y = time * 1.4;
    },
  };
}

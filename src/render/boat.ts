// Dinghy model. PLACEHOLDER — replaced by the Sabot model module (Fable, M1).
// Contract (keep stable for main.ts):
//   createBoatModel(livery, quality) → BoatView, whose group is added to the scene by main.ts.
//   BoatView.update(boat, frame): called once per rendered frame with the latest sim state.
// Orientation rules are in ./frame.ts.
import { BoxGeometry, CylinderGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial, Shape, ShapeGeometry } from "three";
import type { Boat } from "../sim/boat";
import { heelFor, toWorld, yawFor, type Quality } from "./frame";

export type Livery =
  | { kind: "tomtom" }
  | { kind: "rival"; number: string; colour: string };

export interface BoatFrame {
  time: number;
  dt: number;
  /** Water height under the boat, metres, if the water module provides one. */
  waterHeight?: number;
}

export interface BoatView {
  group: Group;
  update(boat: Boat, frame: BoatFrame): void;
  dispose(): void;
}

export function createBoatModel(livery: Livery, _quality: Quality): BoatView {
  const group = new Group();
  group.rotation.order = "YXZ";
  const hullColour = livery.kind === "tomtom" ? 0xf4f2ec : livery.colour;
  const hull = new Mesh(new BoxGeometry(1.15, 0.38, 2.4), new MeshStandardMaterial({ color: hullColour }));
  hull.position.y = 0.1;
  hull.castShadow = true;
  group.add(hull);
  const mast = new Mesh(new CylinderGeometry(0.03, 0.035, 4, 8), new MeshStandardMaterial({ color: 0xb9bcc0 }));
  mast.position.set(0, 2.2, -0.65);
  group.add(mast);
  const boomPivot = new Group();
  boomPivot.position.set(0, 0.85, -0.65);
  group.add(boomPivot);
  const boom = new Mesh(new BoxGeometry(0.05, 0.05, 2.0), new MeshStandardMaterial({ color: 0x2a2a2a }));
  boom.position.z = 1.0;
  boomPivot.add(boom);
  const sailShape = new Shape();
  sailShape.moveTo(0, 0);
  sailShape.lineTo(0, 3.3);
  sailShape.lineTo(1.95, 0);
  sailShape.closePath();
  const sail = new Mesh(
    new ShapeGeometry(sailShape),
    new MeshStandardMaterial({ color: 0xeef1f4, side: DoubleSide, transparent: true, opacity: 0.9 }),
  );
  sail.rotation.y = -Math.PI / 2;
  sail.position.y = 0.05;
  boomPivot.add(sail);
  return {
    group,
    update(boat, frame) {
      toWorld(boat.x, boat.z, frame.waterHeight ?? 0, group.position);
      group.rotation.y = yawFor(boat.heading);
      group.rotation.z = heelFor(boat.heel);
      boomPivot.rotation.y = boat.boom;
    },
    dispose() {
      group.traverse((child) => {
        if (child instanceof Mesh) {
          child.geometry.dispose();
          (child.material as MeshStandardMaterial).dispose();
        }
      });
    },
  };
}

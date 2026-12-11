// Water surface. PLACEHOLDER — replaced by the shader water module (Sol, M1).
// Contract (keep stable for main.ts):
//   createWater(scene, quality) → WaterView
//   WaterView.update(view): called once per rendered frame.
import { Mesh, MeshStandardMaterial, PlaneGeometry, type Camera, type Scene } from "three";
import type { Boat } from "../sim/boat";
import type { Quality } from "./frame";

export interface WaterFrame {
  /** Seconds since page load; continuous, not reset by restarts. */
  time: number;
  /** Seconds since the previous rendered frame. */
  dt: number;
  wind: { speed: number; from: number };
  /** Player first, then rivals. Read-only. */
  boats: readonly Boat[];
  camera: Camera;
}

export interface WaterView {
  update(frame: WaterFrame): void;
  dispose(): void;
}

export function createWater(scene: Scene, _quality: Quality): WaterView {
  const geometry = new PlaneGeometry(2000, 2000, 1, 1);
  geometry.rotateX(-Math.PI / 2);
  const material = new MeshStandardMaterial({ color: 0x1d4b5c, roughness: 0.25, metalness: 0.1 });
  const mesh = new Mesh(geometry, material);
  mesh.receiveShadow = true;
  scene.add(mesh);
  return {
    update() {},
    dispose() {
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
}

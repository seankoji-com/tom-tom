import { InstancedMesh, MeshBasicMaterial, PlaneGeometry, Scene, CanvasTexture, Matrix4, Vector3 } from "three";
import type { WaterFrame } from "./water";
import { windToward } from "./frame";

/** Sparse, soft streaks in the air above the river. One draw call, depth
 * tested against the boat and banks. The pointed end faces downwind. */
export function createWisps(scene: Scene) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  const fade = ctx.createLinearGradient(0, 0, 256, 0);
  fade.addColorStop(0, "#c2faff00");
  fade.addColorStop(.78, "#dcffffc0");
  fade.addColorStop(1, "#ffffff");
  ctx.strokeStyle = fade;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(2, 39);
  ctx.bezierCurveTo(103, 15, 154, 50, 249, 30);
  ctx.moveTo(229, 25);
  ctx.lineTo(249, 30);
  ctx.lineTo(233, 43);
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(66, 23);
  ctx.bezierCurveTo(115, 16, 155, 37, 207, 28);
  ctx.stroke();

  const material = new MeshBasicMaterial({ map: new CanvasTexture(canvas), transparent: true,
    opacity: 0.43, depthWrite: false, toneMapped: false });
  // A little fixed jitter keeps the streaks from marching in parallel ranks.
  const seeds = Array.from({ length: 96 }, (_, i) => ({
    x: i * 23.49 + Math.cos(i * 31.9) * 1.8,
    z: i * 15.73 + Math.sin(i * 11.3) * 1.8,
    height: 0.35 + (i * 0.37 % 1), phase: i * 7.3,
  }));
  const mesh = new InstancedMesh(new PlaneGeometry(), material, seeds.length);
  mesh.frustumCulled = false;
  scene.add(mesh);

  const offset = new Vector3(), wind = new Vector3(), centre = new Vector3();
  const scale = new Vector3(), up = new Vector3(), normal = new Vector3(), matrix = new Matrix4();
  // Wrap in a square around the boat, shrinking to nothing before each edge.
  const wrap = (v: number) => v - 38 * Math.round(v / 38);
  return ({ wind: breeze, boats, camera, dt, time }: WaterFrame, enabled: boolean) => {
    mesh.visible = enabled && breeze.speed > 0;
    if (!mesh.visible) return;
    windToward(breeze.from, wind);
    offset.addScaledVector(wind, dt * breeze.speed * 0.5144);
    const boat = boats[0];
    mesh.count = 0;
    for (const seed of seeds) {
      const x = wrap(seed.x + offset.x - boat.x);
      const z = wrap(seed.z + offset.z + boat.z);
      const distance = Math.hypot(x, z);
      if (distance <= 2 || distance >= 18) continue;
      const phase = time * 1.4 + seed.phase;
      const size = Math.min(1, distance - 2, (18 - distance) / 4) * (0.65 + 0.35 * Math.sin(phase));
      centre.set(boat.x + x, seed.height + 0.08 * Math.sin(phase), -boat.z + z);
      // Face the viewer around the wind axis. Only the width changes with
      // the view, so the tips still track the breeze as the camera turns.
      normal.subVectors(camera.position, centre);
      up.crossVectors(normal, wind).normalize();
      normal.crossVectors(wind, up);
      matrix.makeBasis(wind, up, normal).scale(scale.set(1.6 * size, 0.4 * size, 1));
      mesh.setMatrixAt(mesh.count++, matrix.setPosition(centre));
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
}

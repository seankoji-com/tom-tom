import {
  AdditiveBlending, CanvasTexture, Color, InstancedMesh, Matrix4, MeshBasicMaterial, PlaneGeometry, Vector3, type Scene,
} from "three";
import { GUST_RANGE, patchState, patchSum, type PatchState } from "../sim/gusts";
import { windToward } from "./frame";
import type { WaterFrame } from "./water";

/** How many arrows drift over the water at once. */
export const WIND_ARROWS = 240;
/** Metres per second the arrows drift for each knot of local breeze: slower than the air, so they can be read. */
const DRIFT_PER_KNOT = 0.2;
/** Height above still water. The chop is a few centimetres, so the arrows ride just clear of it. */
const ARROW_HEIGHT = 0.22;

/** A small open arrowhead with a fading tail, pointing along +x (downwind). */
function arrowTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  const fade = ctx.createLinearGradient(8, 0, 120, 0);
  fade.addColorStop(0, "#ffffff00");
  fade.addColorStop(0.6, "#ffffffa0");
  fade.addColorStop(1, "#ffffff");
  ctx.strokeStyle = fade;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(10, 32);
  ctx.lineTo(116, 32);
  ctx.moveTo(94, 14);
  ctx.lineTo(117, 32);
  ctx.lineTo(94, 50);
  ctx.stroke();
  return new CanvasTexture(canvas);
}

/**
 * Faint arrows drifting downwind just above the water all round the view: the breeze made visible. Each arrow
 * points the way the wind blows, and drifts, grows and brightens with the breeze where it is, gust and lull
 * patches included (src/sim/gusts.ts), so it agrees with the wind the boats sail in. One instanced draw call.
 */
export function createWindArrows(scene: Scene) {
  const material = new MeshBasicMaterial({
    map: arrowTexture(), transparent: true, opacity: 0.42, depthWrite: false, toneMapped: false, blending: AdditiveBlending,
  });
  const mesh = new InstancedMesh(new PlaneGeometry(1, 0.5), material, WIND_ARROWS);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  mesh.name = "wind-arrows";
  scene.add(mesh);
  // Start on a jittered grid in a unit square, so the arrows neither clump nor march in ranks.
  const columns = 16;
  const arrows = Array.from({ length: WIND_ARROWS }, (_, i) => ({
    x: ((i % columns) + 0.5 + 0.35 * Math.sin(i * 12.9898)) / columns,
    z: (Math.floor(i / columns) + 0.5 + 0.35 * Math.cos(i * 78.233)) / Math.ceil(WIND_ARROWS / columns),
    placed: false,
  }));
  let land: ((x: number, z: number) => boolean) | null = null;
  const states: PatchState[] = [];
  const toward = new Vector3(), look = new Vector3(), up = new Vector3(), normal = new Vector3();
  const centre = new Vector3(), scale = new Vector3(), matrix = new Matrix4(), colour = new Color();
  let span = 0;
  /** Metres an arrow in the steady breeze has drifted so far: still while reduced motion holds them. */
  let travelled = 0;

  return {
    mesh,
    get travelled() { return travelled; },
    /** Tells the arrows where the banks are, so none drift over land. */
    setLand(test: (x: number, z: number) => boolean) { land = test; },
    update({ wind, camera, dt, gusts, raceSeconds = 0 }: WaterFrame, enabled: boolean, still: boolean) {
      mesh.visible = enabled && wind.speed > 0;
      if (!mesh.visible) return;
      windToward(wind.from, toward);
      // The square of water the arrows cover: round where the camera looks at the river, larger from higher up.
      camera.getWorldDirection(look);
      const height = Math.max(0.5, camera.position.y);
      const newSpan = Math.min(170, Math.max(46, 46 + 2.4 * height));
      const reach = look.y < -0.02 ? Math.min(newSpan * 0.42, height / -look.y) : newSpan * 0.42;
      const flat = Math.hypot(look.x, look.z) || 1;
      const focusX = camera.position.x + (look.x / flat) * reach * Math.min(1, flat * 4);
      const focusZ = -(camera.position.z + (look.z / flat) * reach * Math.min(1, flat * 4));
      span = newSpan;
      const size = Math.min(3.2, Math.max(0.85, span / 48));
      if (gusts) patchState(gusts, raceSeconds, states);
      const step = still ? 0 : Math.min(dt, 0.25);
      travelled += wind.speed * DRIFT_PER_KNOT * step;
      mesh.count = 0;
      for (const arrow of arrows) {
        // Positions are kept in sim metres; the first frame lays the grid out over the square.
        if (!arrow.placed) {
          arrow.x = focusX + (arrow.x - 0.5) * span;
          arrow.z = focusZ + (arrow.z - 0.5) * span;
          arrow.placed = true;
        }
        const factor = gusts ? 1 + GUST_RANGE * patchSum(states, arrow.x, arrow.z) : 1;
        const knots = wind.speed * factor;
        // Sim north is Three −Z.
        arrow.x += toward.x * knots * DRIFT_PER_KNOT * step;
        arrow.z -= toward.z * knots * DRIFT_PER_KNOT * step;
        let dx = arrow.x - focusX, dz = arrow.z - focusZ;
        dx -= span * Math.round(dx / span);
        dz -= span * Math.round(dz / span);
        arrow.x = focusX + dx;
        arrow.z = focusZ + dz;
        if (land?.(arrow.x, arrow.z)) continue;
        // Shrink to nothing toward the square's edge, so arrows wrap round out of sight.
        const edge = Math.min(1, (span / 2 - Math.max(Math.abs(dx), Math.abs(dz))) / (span * 0.12));
        if (edge <= 0) continue;
        const strength = Math.min(1.6, Math.max(0.2, knots / 9));
        const length = size * (0.55 + 0.45 * strength) * edge;
        centre.set(arrow.x, ARROW_HEIGHT, -arrow.z);
        // Lie along the breeze and turn round its axis toward the camera: the head always shows the wind's way.
        normal.subVectors(camera.position, centre);
        up.crossVectors(normal, toward).normalize();
        normal.crossVectors(toward, up);
        matrix.makeBasis(toward, up, normal).scale(scale.set(length, length * 0.5, 1));
        mesh.setMatrixAt(mesh.count, matrix.setPosition(centre));
        // Additive: a brighter colour is a stronger arrow. Gusts glow, lulls fade.
        mesh.setColorAt(mesh.count, colour.setScalar(Math.min(1, 0.35 + 0.5 * strength)));
        mesh.count++;
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
    dispose() {
      scene.remove(mesh);
      mesh.geometry.dispose();
      material.map?.dispose();
      material.dispose();
    },
  };
}

import {
  Color, InstancedMesh, Matrix4, ShaderMaterial, PlaneGeometry, Vector3, type Scene,
} from "three";
import { GUST_RANGE, patchState, patchSum, type PatchState } from "../sim/gusts";
import { SHADOW_LENGTH, windShadowAt } from "../sim/wind-shadow";
import { windToward } from "./frame";
import { asShown } from "./picture";
import type { WaterFrame } from "./water";

/** How many arrows drift over the water at once. */
export const WIND_ARROWS = 120;
/** Metres per second the arrows drift for each knot of local breeze: slower than the air, so they can be read. */
const DRIFT_PER_KNOT = 0.2;
/** Height above still water. The chop is a few centimetres, so the arrows ride just clear of it. */
const ARROW_HEIGHT = 0.22;

/**
 * Fine, soft streaks with no arrowhead: each is brightest and widest at its downwind end and thins to nothing
 * behind, so it still reads which way the breeze blows. The instance colour carries opacity, phase and how hard
 * it is blowing there, so gusts thicken them and each moves differently in one draw call.
 */
export function createWindArrows(scene: Scene) {
  const material = asShown(new ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 point;
      varying vec3 wisp;
      void main() {
        point = vec2(0.965 - uv.x, (uv.y - 0.5) * 0.25);
        wisp = instanceColor.rgb;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 point;
      varying vec3 wisp;
      void main() {
        float x = clamp(point.x, 0., 1.), y = point.y;
        float curl = sin(3.2 * x) * 0.012;
        float strand = y - curl * sin(5. * x - wisp.y);
        float split = strand - 0.014 * x * sin(6. * x - wisp.y + 1.);
        // Never thinner than a pixel, or a far streak would sparkle.
        float width = max(0.6 * fwidth(y), mix(0.0034, 0.0012, x) * wisp.z);
        float soft = exp(-strand * strand / (width * width)) + 0.35 * exp(-split * split / (0.4 * width * width))
                   + 0.08 * exp(-strand * strand / (16. * width * width));
        float along = smoothstep(-0.02, 0.14, point.x) * pow(1. - x, 1.5);
        gl_FragColor = vec4(0.82, 0.9, 0.96, wisp.x * min(1., soft) * along);
        #include <colorspace_fragment>
      }
    `,
  }));
  const mesh = new InstancedMesh(new PlaneGeometry(1, 0.5), material, WIND_ARROWS);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  mesh.name = "wind-arrows";
  // Its colours exist from the start, or the shader compiled ahead of the race lacks them and fails.
  mesh.setColorAt(0, new Color());
  mesh.userData.noReflect = true;
  scene.add(mesh);
  // Start on a jittered grid in a unit square, so the arrows neither clump nor march in ranks.
  const columns = 11;
  const arrows = Array.from({ length: WIND_ARROWS }, (_, i) => ({
    x: 0, z: 0,
    u: ((i % columns) + 0.5 + 0.35 * Math.sin(i * 12.9898)) / columns,
    v: (Math.floor(i / columns) + 0.5 + 0.35 * Math.cos(i * 78.233)) / Math.ceil(WIND_ARROWS / columns),
    phase: i * 2.4, placed: false,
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
    update({ wind, camera, dt, gusts, raceSeconds = 0, lees, boats }: WaterFrame, enabled: boolean, still: boolean) {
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
      // Keep the distribution even when switching between close and overhead cameras.
      const rescale = span && (newSpan > span * 1.5 || newSpan < span / 1.5);
      span = newSpan;
      const size = Math.min(1.9, span / 48);
      if (gusts) patchState(gusts, raceSeconds, states);
      const step = still ? 0 : Math.min(dt, 0.25);
      travelled += wind.speed * DRIFT_PER_KNOT * step;
      mesh.count = 0;
      for (const arrow of arrows) {
        // Positions are kept in sim metres; the first frame lays the grid out over the square.
        if (!arrow.placed || rescale) {
          arrow.x = focusX + (arrow.u - 0.5) * span;
          arrow.z = focusZ + (arrow.v - 0.5) * span;
          arrow.placed = true;
        }
        let factor = gusts ? 1 + GUST_RANGE * patchSum(states, arrow.x, arrow.z) : 1;
        // Behind a sail there is little wind left to show.
        if (lees) {
          let lee = 0;
          for (const boat of boats) {
            if (boat.finished || boat.recover > 0 || Math.abs(boat.x - arrow.x) > SHADOW_LENGTH || Math.abs(boat.z - arrow.z) > SHADOW_LENGTH) continue;
            lee = Math.max(lee, windShadowAt(arrow, boat, wind.from));
          }
          factor *= 1 - 0.8 * lee;
        }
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
        // Fade out toward the square's edge, so arrows wrap round out of sight.
        const edge = Math.min(1, (span / 2 - Math.max(Math.abs(dx), Math.abs(dz))) / (span * 0.12));
        if (edge <= 0) continue;
        const strength = Math.min(1.6, Math.max(0.2, knots / 9));
        const length = size * (0.65 + 0.85 * strength);
        arrow.phase += step * 4 * strength;
        centre.set(arrow.x, ARROW_HEIGHT, -arrow.z);
        // Lie along the breeze and turn round its axis toward the camera: the head always shows the wind's way.
        normal.subVectors(camera.position, centre);
        up.crossVectors(normal, toward).normalize();
        normal.crossVectors(toward, up);
        matrix.makeBasis(toward, up, normal).scale(scale.set(length, length * 0.5, 1));
        mesh.setMatrixAt(mesh.count, matrix.setPosition(centre));
        const distance = camera.position.distanceTo(centre);
        const haze = Math.max(0, Math.min(1, (height + 33 - distance) / 20));
        const opacity = haze * edge * Math.min(0.62, 0.08 + 0.34 * strength);
        mesh.setColorAt(mesh.count, colour.setRGB(opacity, arrow.phase, Math.max(0.6, strength * strength)));
        mesh.count++;
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
    dispose() {
      scene.remove(mesh);
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}

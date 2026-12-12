import { DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, Vector3 } from "three";
import { windToward } from "../frame";
import type { Boat } from "../../sim/boat";
import { MAST_TOP, MAST_Z } from "./dims";

/** The free end streams downwind even when the boat heels or changes tack. */
export function mastRibbon() {
  const segments = 16;
  const geometry = new PlaneGeometry(1, 1, segments, 1);
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ color: 0xff441c, side: DoubleSide, toneMapped: false }));
  mesh.position.set(0, MAST_TOP - 0.06, MAST_Z);
  mesh.frustumCulled = false;
  const positions = geometry.attributes.position;
  const inverse = new Quaternion(), point = new Vector3(), flow = new Vector3();
  return { mesh, update(boat: Boat, time: number) {
    mesh.getWorldQuaternion(inverse).invert();
    windToward(boat.from, flow);
    const breeze = boat.wind / 9;
    for (let i = 0; i <= segments; i++) {
      const f = i / segments;
      const wave = time * (6 + breeze * 5) - f * 10;
      const reach = f * (0.75 + Math.min(1, breeze) * 0.33);
      const sway = f * 0.075 * Math.cos(wave);
      const y = f * (0.07 * Math.sin(wave) - 0.25 / (0.4 + breeze * 2));
      for (let side = 0; side < 2; side++) {
        point.set(flow.x * reach - flow.z * sway, y + (0.5 - side) * (0.145 - f * 0.07),
          flow.z * reach + flow.x * sway).applyQuaternion(inverse);
        positions.setXYZ(i + side * (segments + 1), point.x, point.y, point.z);
      }
    }
    positions.needsUpdate = true;
  } };
}

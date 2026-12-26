import { asShown } from "../picture";
import {
  DataTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial,
  PlaneGeometry, Quaternion, SRGBColorSpace, Vector3,
} from "three";
import { windToward } from "../frame";
import type { Boat } from "../../sim/boat";
import { MAST_TOP, MAST_Z } from "./dims";

// Broad chevrons survive the small screen mip levels. At close range the
// darker hem and alternating threads give the ribbon a woven edge.
function ribbonCloth() {
  const w = 256, h = 32, pixels = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const edge = Math.abs(y - (h - 1) / 2);
    for (let x = 0; x < w; x++) {
      const u = x + edge * 1.25;
      const stripe = (u > 77 && u < 102) || (u > 146 && u < 171);
      const hem = edge > 13 || x < 6;
      const shade = ((x ^ y) & 1) * 10;
      const i = (y * w + x) * 4;
      pixels[i] = (hem ? 172 : 255) - shade;
      pixels[i + 1] = (hem ? 18 : stripe ? 249 : 54) - shade;
      pixels[i + 2] = (stripe && !hem ? 211 : 21) - shade;
      pixels[i + 3] = 255;
    }
  }
  const cloth = new DataTexture(pixels, w, h);
  cloth.colorSpace = SRGBColorSpace;
  cloth.generateMipmaps = true;
  cloth.minFilter = LinearMipmapLinearFilter;
  cloth.magFilter = LinearFilter;
  cloth.needsUpdate = true;
  return cloth;
}

/** The free end streams downwind even when the boat heels or changes tack. */
export function mastRibbon() {
  const segments = 16;
  const geometry = new PlaneGeometry(1, 1, segments, 1);
  const mesh = new Mesh(geometry, asShown(new MeshBasicMaterial({ map: ribbonCloth(), side: DoubleSide })));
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
        const width = 0.185 - f * 0.045 - Math.max(0, f - 0.75) * 0.53;
        point.set(flow.x * reach - flow.z * sway, y + (0.5 - side) * width,
          flow.z * reach + flow.x * sway).applyQuaternion(inverse);
        positions.setXYZ(i + side * (segments + 1), point.x, point.y, point.z);
      }
    }
    positions.needsUpdate = true;
  } };
}

// Moored yachts and cruisers in the mapped mooring fields. Each lies head to wind on its
// mooring and swings slowly from side to side, as boats do in a steady breeze.
import { Color, Group, InstancedMesh, Matrix4, Quaternion, Vector3 } from "three";
import { radians } from "../../sim/math";
import type { Quality } from "../frame";
import { MeshBuilder, sceneryMaterial } from "./build";
import type { EnvironmentData, Mooring } from "./data";

const HULLS = [0xf4f4ee, 0xf4f4ee, 0xe9e2cc, 0x27405f, 0xdfe9ee];
const DECK = 0xe6e2d6;
const CABIN = 0xf2f0e8;
const GLASS = 0x2a3238;
const SPAR = 0x8a99a5;
const COVER = 0x243e65;

/**
 * Unit-length hull: bow toward −Z, waterline at y = 0. `beam` and heights are shares of length.
 * The topsides take the instance colour; everything above keeps its own.
 */
function hull(builder: MeshBuilder, beam: number, freeboard: number, transom: number) {
  // Deck outline stations from bow to stern: z position and half-breadth.
  const stations: [number, number][] = [[-0.5, 0.004], [-0.36, 0.3 * beam], [-0.16, 0.46 * beam], [0.1, 0.5 * beam], [0.36, 0.45 * beam], [0.5, transom * beam]];
  const sheer = (z: number) => freeboard * (1 + 0.35 * Math.max(0, -z - 0.1));
  const deck = (k: number, side: number) => new Vector3(side * stations[k][1], sheer(stations[k][0]), stations[k][0]);
  const chine = (k: number, side: number) => new Vector3(side * stations[k][1] * 0.86, -0.02, stations[k][0] * 0.96);
  for (let k = 0; k + 1 < stations.length; k++) {
    for (const side of [-1, 1]) {
      builder.tint = 1;
      builder.quad(chine(k, side), chine(k + 1, side), deck(k + 1, side), deck(k, side), 0xffffff, new Vector3(side, 0.2, 0));
    }
    builder.tint = 0;
    builder.quad(deck(k, -1), deck(k + 1, -1), deck(k + 1, 1), deck(k, 1), DECK, new Vector3(0, 1, 0));
  }
  const last = stations.length - 1;
  builder.tint = 1;
  builder.quad(chine(last, -1), chine(last, 1), deck(last, 1), deck(last, -1), 0xffffff, new Vector3(0, 0, 1));
  builder.tint = 0;
  // The buoy is fixed at the mooring centre as the hull swings around it.
  builder.cylinder(new Vector3(0, -0.008, -0.9), 0.026, 0.033, 0xfff5de, 6, 0.018);
  return sheer;
}

function sloop() {
  const builder = new MeshBuilder();
  const sheer = hull(builder, 0.31, 0.105, 0.34);
  // Coachroof with dark windows, mast, boom with the mainsail stowed under a blue cover.
  builder.box(new Vector3(0, sheer(0) + 0.03, -0.02), new Vector3(0.2, 0.06, 0.34), 0, CABIN);
  builder.box(new Vector3(0, sheer(0) + 0.035, -0.02), new Vector3(0.205, 0.022, 0.26), 0, GLASS);
  builder.cylinder(new Vector3(0, sheer(0), -0.12), 0.014, 1.22, SPAR, 5, 0.010);
  builder.box(new Vector3(0, sheer(0) + 0.17, 0.09), new Vector3(0.03, 0.035, 0.42), 0, COVER);
  // The spreaders and the dark sail cover break up the line of the mast against the trees.
  builder.box(new Vector3(0, 0.76, -0.12), new Vector3(0.34, 0.012, 0.015), 0, SPAR);
  for (const side of [-1, 1]) {
    const out = new Vector3(side, 0, 0);
    for (const end of [-0.48, 0.48]) {
      const base = new Vector3(0, sheer(end), end);
      const top = new Vector3(0, 1.3, -0.12);
      const offset = new Vector3(0, 0, 0.007);
      builder.quad(base, top, top.clone().add(offset), base.clone().add(offset), 0x687681, out);
    }
  }
  // A navy canvas canopy over the cockpit.
  builder.box(new Vector3(0, 0.215, 0.25), new Vector3(0.215, 0.022, 0.22), 0, COVER);
  for (const x of [-0.094, 0.094])
    builder.box(new Vector3(x, 0.16, 0.24), new Vector3(0.01, 0.11, 0.01), 0, SPAR);
  return builder.build();
}

function cruiser() {
  const builder = new MeshBuilder();
  const sheer = hull(builder, 0.34, 0.13, 0.9);
  builder.box(new Vector3(0, sheer(0) + 0.055, -0.02), new Vector3(0.25, 0.11, 0.42), 0, CABIN);
  builder.box(new Vector3(0, sheer(0) + 0.07, -0.02), new Vector3(0.255, 0.045, 0.36), 0, GLASS);
  // Flybridge with a canopy.
  builder.box(new Vector3(0, sheer(0) + 0.14, 0.04), new Vector3(0.2, 0.05, 0.22), 0, CABIN);
  builder.box(new Vector3(0, sheer(0) + 0.24, 0.05), new Vector3(0.21, 0.012, 0.24), 0, COVER);
  for (const [x, z] of [[-0.09, -0.05], [0.09, -0.05], [-0.09, 0.15], [0.09, 0.15]]) {
    builder.box(new Vector3(x, sheer(0) + 0.2, z), new Vector3(0.008, 0.08, 0.008), 0, SPAR);
  }
  return builder.build();
}

export interface Yachts {
  group: Group;
  /** Swings every boat to the breeze. `from` is the compass bearing the wind blows from. */
  update(time: number, from: number): void;
}

export function createYachts(data: EnvironmentData, quality: Quality): Yachts {
  const group = new Group();
  group.name = "yachts";
  const reach = quality === "high" ? 1500 : 800;
  const all = data.manifest.yachts.filter((yacht) => Math.hypot(yacht.x, yacht.z) <= reach);
  const material = sceneryMaterial({ tinted: true });
  const fleets: { mesh: InstancedMesh; boats: Mooring[] }[] = [];
  const colour = new Color();
  for (const motor of [false, true]) {
    const boats = all.filter((yacht) => yacht.motor === motor);
    if (!boats.length) continue;
    const mesh = new InstancedMesh(motor ? cruiser() : sloop(), material, boats.length);
    mesh.name = motor ? "yachts-cruisers" : "yachts-sloops";
    boats.forEach((boat, k) => mesh.setColorAt(k, colour.setHex(HULLS[boat.hull % HULLS.length])));
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    fleets.push({ mesh, boats });
  }

  const matrix = new Matrix4();
  const position = new Vector3();
  const scale = new Vector3();
  const turn = new Quaternion();
  const up = new Vector3(0, 1, 0);
  let lastTime = -Infinity;
  let lastFrom = NaN;
  return {
    group,
    update(time, from) {
      // Moored hulls sway over ~57 s; 10 Hz updates stay smooth while cutting matrix uploads 6×.
      if (from === lastFrom && time >= lastTime && time - lastTime < 0.1) return;
      lastTime = time;
      lastFrom = from;
      for (const { mesh, boats } of fleets) {
        boats.forEach((boat, k) => {
          // Sheering about on the mooring: a slow swing of a dozen degrees either side of the wind.
          const swing = 13 * Math.sin(time * 0.11 + boat.phase) + 4 * Math.sin(time * 0.31 + boat.phase * 2.3);
          const heading = radians(from + swing);
          // The bow points into the wind and the boat lies downwind of its buoy.
          const scope = boat.length * 0.9;
          position.set(boat.x - Math.sin(heading) * scope, 0.02 * Math.sin(time * 0.9 + boat.phase), -(boat.z - Math.cos(heading) * scope));
          turn.setFromAxisAngle(up, -heading);
          matrix.compose(position, turn, scale.setScalar(boat.length));
          mesh.setMatrixAt(k, matrix);
        });
        mesh.instanceMatrix.needsUpdate = true;
      }
    },
  };
}

// The powerboats, the rowing quads and the club's boats (src/render/craft).
import { Box3, Group, InstancedMesh, Matrix4, Mesh, Scene, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { cabinLaunch, dinghy, supportRib } from "../src/render/craft/club-fleet";
import { cruiser } from "../src/render/craft/cruiser";
import { riverCat } from "../src/render/craft/rivercat";
import { createSculls } from "../src/render/craft/sculls";
import { speedboat } from "../src/render/craft/speedboat";
import { sailorModel } from "../src/render/sabot/sailor";
import { SCULL_RADIUS, SCULL_SPINE, rowingPose, ROWING_LANES } from "../src/sim/rowers";
import { passBeam } from "../src/sim/wash";

sailorModel.url = null;

/** The part of a boat low enough to run a Sabot down: below her rails and rigging. */
function hull(group: Group, top: number) {
  const box = new Box3(), p = new Vector3();
  group.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const { position } = object.geometry.attributes;
    for (let i = 0; i < position.count; i++) if (p.fromBufferAttribute(position, i).y < top) box.expandByPoint(p);
  });
  return box;
}

const triangles = (group: Group) => {
  let count = 0;
  group.traverse((object) => { if (object instanceof Mesh) count += object.geometry.attributes.position.count / 3; });
  return count;
};

describe("powerboats", () => {
  // Half length and half width are the ones the race runs Sabots down with (traffic in src/sim/wash.ts).
  it.each([
    ["Speedboat", speedboat, 3.5], ["Cruiser", cruiser, 4.5], ["RiverCat", riverCat, 9.5],
  ] as const)("%s is the size the race takes her to be", (kind, build, half) => {
    const boat = build(), box = hull(boat, 1);
    expect(Math.abs(-box.min.z - half)).toBeLessThan(0.7);
    expect(Math.abs(box.max.z - half)).toBeLessThan(0.7);
    expect(Math.abs(box.max.x - passBeam({ kind }))).toBeLessThan(0.2);
    expect(box.max.x).toBeCloseTo(-box.min.x, 1);
    // She sits in the water, not on it.
    expect(box.min.y).toBeLessThan(-0.3);
    // Three or four draws, and few enough triangles to pass by without a stutter.
    expect(boat.children.length).toBeLessThanOrEqual(5);
    expect(triangles(boat)).toBeLessThan(30_000);
    // A corner with no direction to face is drawn black or not at all.
    boat.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      const { position, normal } = object.geometry.attributes;
      expect(Array.from(position.array).every(Number.isFinite)).toBe(true);
      expect(Array.from(normal.array).every(Number.isFinite)).toBe(true);
    });
  });
});

describe("rowing quads", () => {
  const scene = new Scene(), row = createSculls(scene);
  const group = scene.getObjectByName("rowing-quads") as Group;
  const meshes = group.children as InstancedMesh[];

  it("lie where the race has them, as long as it takes them to be", () => {
    row(7, true);
    const shell = meshes[0], at = new Matrix4(), place = new Vector3();
    ROWING_LANES.forEach((lane, i) => {
      shell.getMatrixAt(i, at);
      place.setFromMatrixPosition(at);
      const pose = rowingPose(7, lane);
      expect(place.x).toBeCloseTo(pose.x);
      expect(place.z).toBeCloseTo(-pose.z);
    });
    shell.geometry.computeBoundingBox();
    const box = shell.geometry.boundingBox!;
    expect(Math.abs(box.max.z - (SCULL_SPINE + SCULL_RADIUS))).toBeLessThan(0.1);
  });

  it("keep every rower whole and in the boat right through the stroke", () => {
    const at = new Matrix4(), p = new Vector3(), boat = new Vector3();
    for (let time = 0; time < 2.4; time += 0.1) {
      row(time, true);
      for (const mesh of meshes) for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, at);
        expect(at.elements.every(Number.isFinite)).toBe(true);
        const crew = Math.floor(i / (mesh.count / 2)), pose = rowingPose(time, ROWING_LANES[crew]);
        p.setFromMatrixPosition(at);
        expect(p.distanceTo(boat.set(pose.x, 0, -pose.z))).toBeLessThan(4);
      }
    }
  });
});

it("the club's boats sit on the deck or in the water, bow toward -z, coloured and lit", () => {
  for (const [model, half] of [[dinghy([0xff0000], false), 1.55], [dinghy([0x262c34], true), 3.2], [supportRib(0x1b3252, true), 2.5], [supportRib(0xb82e2a, false), 2.1], [cabinLaunch(), 3.3]] as const) {
    model.computeBoundingBox();
    const { min, max } = model.boundingBox!;
    expect(-min.z).toBeGreaterThan(half * 0.7);
    expect(-min.z).toBeLessThan(half * 1.15);
    expect(max.x - min.x).toBeLessThan(2.8);
    expect(model.attributes.color.count).toBe(model.attributes.position.count);
    expect(Array.from(model.attributes.normal.array).every(Number.isFinite)).toBe(true);
  }
});

it("the club's cabin launch floats with her bow in the water, not over it", () => {
  const model = cabinLaunch(), { position } = model.attributes;
  model.computeBoundingBox();
  const stem = model.boundingBox!.min.z;
  // Her lowest point in each half metre back from the stem's foot.
  for (let from = 0.5; from < 6; from += 0.5) {
    let low = Infinity;
    for (let i = 0; i < position.count; i++) {
      const back = position.getZ(i) - stem;
      if (back >= from && back < from + 0.5) low = Math.min(low, position.getY(i));
    }
    expect(low, `${from} m back from the stem`).toBeLessThan(-0.1);
  }
});

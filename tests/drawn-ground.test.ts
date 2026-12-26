// What grows near the river stands on the ground as it is drawn, whichever of the meshes there is on top.
import { BufferGeometry, Float32BufferAttribute, Group, Mesh } from "three";
import { describe, expect, it } from "vitest";
import { drawnGround } from "../src/render/environment/drawn-ground";

/** A square of ground from (west, south) `size` metres on a side, at the height `at` gives each corner. */
function patch(name: string, west: number, south: number, size: number, at: (x: number, north: number) => number, indexed = false) {
  const corner = (i: number, j: number) => { const x = west + i * size, n = south + j * size; return [x, at(x, n), -n]; };
  const square = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)];
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute((indexed ? square : [0, 1, 2, 0, 2, 3].map(k => square[k])).flat(), 3));
  if (indexed) geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const mesh = new Mesh(geometry);
  mesh.name = name;
  return mesh;
}

describe("the ground as drawn", () => {
  it("is the height of the triangle at a place, indexed or not", () => {
    const slope = (x: number, north: number) => 0.2 * x - 0.1 * north + 3;
    for (const indexed of [false, true]) {
      const height = drawnGround([patch("terrain-0-0", -20, -20, 50, slope, indexed)], 100);
      for (const [x, north] of [[0, 0], [-19, 12], [29, -19.5], [7.3, 28]]) expect(height(x, north)).toBeCloseTo(slope(x, north), 5);
    }
  });

  it("is the higher where the modelled bank stands over the land, and nothing where neither is", () => {
    const group = new Group();
    group.add(patch("terrain-0-0", 0, 0, 40, () => 1), patch("shore-strip", 10, 10, 10, () => 2.5));
    const height = drawnGround([group], 100);
    expect(height(15, 15)).toBeCloseTo(2.5);
    expect(height(30, 30)).toBeCloseTo(1);
    expect(height(-5, 5)).toBeNull();
  });

  it("takes no notice of water, houses or anything past its reach", () => {
    const height = drawnGround([patch("far-water", 0, 0, 40, () => 9), patch("houses", 0, 0, 40, () => 9), patch("terrain-far", 200, 0, 40, () => 9)], 100);
    expect(height(10, 10)).toBeNull();
    expect(height(210, 10)).toBeNull();
  });
});

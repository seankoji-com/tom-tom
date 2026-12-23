import { PlaneGeometry } from "three";
import { expect, it } from "vitest";
import { clothNormals } from "../src/render/cloth-normals";

it("gives bent cloth the normals three would", () => {
  const cloth = new PlaneGeometry(2, 3, 8, 12);
  const { position } = cloth.attributes;
  for (let i = 0; i < position.count; i++) position.setZ(i, 0.3 * Math.sin(2 * position.getX(i)) * Math.cos(position.getY(i)));
  const same = cloth.clone();
  clothNormals(cloth);
  same.computeVertexNormals();
  const ours = cloth.attributes.normal.array, theirs = same.attributes.normal.array;
  for (let i = 0; i < ours.length; i++) expect(ours[i]).toBeCloseTo(theirs[i], 5);
});

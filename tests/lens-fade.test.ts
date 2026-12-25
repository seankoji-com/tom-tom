// A rival at the lens fades as one boat, and is left alone at any ordinary distance.
import { MeshBasicMaterial, MeshStandardMaterial, ShaderChunk, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { lensFade, rivalShare, SOLID_FAR, SOLID_NEAR } from "../src/render/sabot/lens-fade";

type Shader = Parameters<MeshStandardMaterial["onBeforeCompile"]>[0];

function compiled(material: MeshStandardMaterial | MeshBasicMaterial) {
  const shader = { uniforms: {}, vertexShader: "", fragmentShader: "#include <clipping_planes_fragment>\n#include <opaque_fragment>" } as unknown as Shader;
  material.onBeforeCompile(shader, null as never);
  return shader;
}

describe("a rival close to the lens", () => {
  const lens = new Vector3(0, 0, 0), at = (x: number, z: number) => new Vector3(x, 0, z);

  it("is whole from two boats' lengths off and gone when the lens is on board", () => {
    expect(rivalShare(lens, at(0, SOLID_FAR), null)).toBe(1);
    expect(rivalShare(lens, at(0, 40), null)).toBe(1);
    expect(rivalShare(lens, at(0, SOLID_NEAR), null)).toBe(0);
  });

  it("fades between the lens and the player's boat, not beside or beyond her", () => {
    const player = at(0, 9);
    expect(rivalShare(lens, at(0, 6), player)).toBeLessThan(0.3);
    expect(rivalShare(lens, at(3, 6), player)).toBe(1);
    expect(rivalShare(lens, at(0, 12), player)).toBe(1);
    expect(rivalShare(lens, at(0, -6), player)).toBe(1);
  });

  it("fades her by one share, sail and all, and says which parts have to be made see-through for it", () => {
    const share = { value: .4 }, solids: unknown[] = [];
    const hull = new MeshStandardMaterial(), sail = new MeshStandardMaterial({ transparent: true });
    for (const material of [hull, sail, hull]) lensFade(material, share, solid => solids.push(solid));
    expect(solids).toEqual([hull]);
    for (const material of [hull, sail]) {
      expect(compiled(material).uniforms.lensShare).toBe(share);
      expect(compiled(material).fragmentShader).toContain("gl_FragColor.a *= lensShare");
      expect(material.forceSinglePass || material === sail).toBe(true);
    }
  });

  it("finds its place in three's shaders", () => {
    for (const { fragmentShader } of [{ fragmentShader: ShaderChunk.meshphysical_frag }, { fragmentShader: ShaderChunk.meshbasic_frag }]) {
      expect(fragmentShader).toContain("#include <opaque_fragment>");
    }
  });
});

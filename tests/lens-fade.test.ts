// A rival at the lens fades as one boat, and is left alone at any ordinary distance.
import { MeshBasicMaterial, MeshStandardMaterial, ShaderChunk } from "three";
import { describe, expect, it } from "vitest";
import { lensFade, SOLID_FAR, SOLID_NEAR, solidShare } from "../src/render/sabot/lens-fade";

type Shader = Parameters<MeshStandardMaterial["onBeforeCompile"]>[0];

function compiled(material: MeshStandardMaterial | MeshBasicMaterial) {
  const shader = { uniforms: {}, vertexShader: "", fragmentShader: "#include <clipping_planes_fragment>\n#include <opaque_fragment>" } as unknown as Shader;
  material.onBeforeCompile(shader, null as never);
  return shader;
}

describe("a rival close to the lens", () => {
  it("is whole from a boat's length off and gone when the lens is on board", () => {
    expect(solidShare(SOLID_FAR)).toBe(1);
    expect(solidShare(40)).toBe(1);
    expect(solidShare(SOLID_NEAR)).toBe(0);
    expect(solidShare((SOLID_NEAR + SOLID_FAR) / 2)).toBeCloseTo(.5);
  });

  it("dissolves her solid parts by her one share, and only thins her sail", () => {
    const share = { value: .4 };
    const hull = new MeshStandardMaterial(), sail = new MeshStandardMaterial({ transparent: true });
    lensFade(hull, share);
    lensFade(sail, share);
    expect(compiled(hull).uniforms.lensShare).toBe(share);
    expect(compiled(hull).fragmentShader).toContain("discard");
    expect(compiled(sail).fragmentShader).not.toContain("discard");
    expect(compiled(sail).fragmentShader).toContain("gl_FragColor.a *=");
    expect(hull.customProgramCacheKey()).not.toBe(sail.customProgramCacheKey());
  });

  it("finds its place in three's shaders", () => {
    for (const { fragmentShader } of [{ fragmentShader: ShaderChunk.meshphysical_frag }, { fragmentShader: ShaderChunk.meshbasic_frag }]) {
      expect(fragmentShader).toContain("#include <clipping_planes_fragment>");
      expect(fragmentShader).toContain("#include <opaque_fragment>");
    }
  });
});

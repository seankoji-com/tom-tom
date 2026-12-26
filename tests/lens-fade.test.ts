// A rival at the lens fades as one boat, and is left alone at any ordinary distance.
import { BoxGeometry, Color, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, ShaderChunk, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { hideInside, lensFade, rivalShare, SOLID_FAR, SOLID_NEAR } from "../src/render/sabot/lens-fade";
import { WreckDebris } from "../src/render/wreck";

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

  it("is drawn after everything else while she fades, nearest last, and then as she was", () => {
    const boat = () => {
      const group = new Group(), hull = new Mesh(new BoxGeometry(), new MeshStandardMaterial()), lid = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
      hull.renderOrder = -2;
      group.add(hull, lid);
      return { group, hull, lid };
    };
    const near = boat(), far = boat();
    hideInside(near.group, 3, near.lid);
    hideInside(far.group, 4.5, far.lid);
    for (const { hull, lid } of [near, far]) {
      const twin = hull.children[0] as Mesh;
      // Her own outline first, then her; and nothing for the cockpit's mask.
      expect(twin.renderOrder).toBeLessThan(hull.renderOrder);
      expect(twin.renderOrder).toBeGreaterThan(10);
      expect((twin.material as MeshBasicMaterial).colorWrite).toBe(false);
      expect(lid.children).toHaveLength(0);
    }
    expect((near.hull.children[0] as Mesh).renderOrder).toBeGreaterThan(far.hull.renderOrder);
    hideInside(near.group, 3, near.lid);
    expect(near.hull.children).toHaveLength(1);
    hideInside(near.group, null, near.lid);
    expect(near.hull.children).toHaveLength(0);
    expect(near.hull.renderOrder).toBe(-2);
  });

  it("leaves alone what rides along with her and flies on its own", () => {
    const group = new Group(), hull = new Mesh(new BoxGeometry(), new MeshStandardMaterial()), debris = new WreckDebris(new Color(0xffffff));
    group.add(hull, debris.group);
    hideInside(group, 4, new Mesh());
    expect(hull.children).toHaveLength(1);
    debris.group.traverse((part) => expect(part.userData.depthTwin).toBeUndefined());
    debris.group.children.forEach((part) => expect(part.renderOrder).toBeLessThan(10));
  });
});

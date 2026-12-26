// A lighter copy of a model for when it is far off: the same points, skinned the same, joined by fewer triangles.
import { BufferAttribute, BufferGeometry } from "three";

/** What is used of three's copy of meshoptimizer, which comes without types. */
interface Simplifier {
  ready: Promise<void>;
  simplify(indices: Uint32Array, positions: Float32Array, stride: number, target: number, error: number): [Uint32Array, number];
}

/** How far the lighter shape may stray, as a share of the model's size: about a centimetre and a half on a sailor. */
const STRAY = 0.01;

/**
 * The model joined by about `share` of its triangles. It shares every attribute with the one given, so it costs the
 * graphics card only a short list of corners, and neither should be disposed while the other is drawn. The one given
 * comes back when it cannot be made lighter.
 */
export async function farShape(geometry: BufferGeometry, share: number): Promise<BufferGeometry> {
  const { index } = geometry, position = geometry.getAttribute("position");
  if (!index) return geometry;
  try {
    // @ts-expect-error three ships this file without types.
    const { MeshoptSimplifier } = await import("three/examples/jsm/libs/meshopt_simplifier.module.js") as { MeshoptSimplifier: Simplifier };
    await MeshoptSimplifier.ready;
    const at = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) at.set([position.getX(i), position.getY(i), position.getZ(i)], i * 3);
    const target = Math.floor(index.count * share / 3) * 3;
    const [corners] = MeshoptSimplifier.simplify(Uint32Array.from(index.array), at, 3, target, STRAY);
    if (!corners.length || corners.length >= index.count) return geometry;
    const far = new BufferGeometry();
    for (const [name, attribute] of Object.entries(geometry.attributes)) far.setAttribute(name, attribute);
    far.setIndex(new BufferAttribute(position.count > 65535 ? corners : Uint16Array.from(corners), 1));
    return far;
  } catch (error) {
    console.info("Drawing far sailors in full:", error);
    return geometry;
  }
}

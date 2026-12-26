// Loads the rigged sailor (public/sailor.glb, built by art/sailor/run.py) once, and makes one
// posed copy per boat. Copies share the geometry; each has its own skeleton and kit texture.
import {
  CanvasTexture, MeshStandardMaterial, Sphere, SRGBColorSpace, Vector3, type BufferGeometry, type Group, type Object3D, type SkinnedMesh, type Texture,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { Boat } from "../../sim/boat";
import { fetchBinaryAsset } from "../gzip";
import { farShape } from "./far-shape";
import type { Cockpit } from "./sailor-pose";
import { SharedCache } from "./shared-cache";
import { dressSailor } from "./sailor-material";
import { SailorRig, type RigMeasures } from "./sailor-rig";

/** Colours of the gear a sailor wears, as sRGB hex. */
export interface SailorKit {
  jacket: number;
  straps: number;
  cap: number;
  sleeves: number;
  cuffs: number;
  shorts: number;
}

/** A kit region painted into the texture: its id in the alpha channel and the colour it was painted with. */
interface KitRegion {
  id: number;
  base: [number, number, number];
}

export interface SailorAsset {
  scene: Group;
  measures: RigMeasures;
  regions: Record<keyof SailorKit, KitRegion>;
  material: MeshStandardMaterial;
  map: Texture;
  triangles: number;
  /** The model in about a quarter of the triangles, for a sailor too far off to tell. */
  far: BufferGeometry;
}

declare const __SAILOR_ASSET_HASH__: string | undefined;

const pending = new Map<string, Promise<SailorAsset>>();

/**
 * Validates the 12-byte GLB 2.0 header ("glTF" magic, version 2, declared length in [12, byteLength])
 * and returns the declared GLB byte length, or null if malformed or truncated.
 */
export function glbDeclaredLength(buffer: ArrayBuffer): number | null {
  if (buffer.byteLength < 12) return null;
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2) return null;
  const declared = view.getUint32(8, true);
  return declared >= 12 && declared <= buffer.byteLength ? declared : null;
}

/** Loads the sailor model once per URL; concurrent/repeat callers for the same URL share one promise. */
export function loadSailorAsset(url: string): Promise<SailorAsset> {
  const hash = typeof __SAILOR_ASSET_HASH__ === "string" && __SAILOR_ASSET_HASH__ && !url.includes("?")
    ? `?v=${__SAILOR_ASSET_HASH__}`
    : "";
  const requestUrl = url + hash;
  const cached = pending.get(requestUrl);
  if (cached) return cached;
  const promise = fetchBinaryAsset(requestUrl, "sailor model", (buffer) => glbDeclaredLength(buffer) !== null)
    .then((buffer) => {
      const declared = glbDeclaredLength(buffer);
      if (declared === null) throw new Error("sailor model: invalid GLB");
      const glb = declared === buffer.byteLength ? buffer : buffer.slice(0, declared);
      return new GLTFLoader().parseAsync(glb, "");
    })
    .then(async (gltf) => {
      let mesh: SkinnedMesh | null = null;
      gltf.scene.traverse((child) => {
        if ((child as SkinnedMesh).isSkinnedMesh) mesh = child as SkinnedMesh;
      });
      const skinned = mesh as SkinnedMesh | null;
      const extras = (gltf.asset as { extras?: Record<string, unknown> }).extras;
      const material = skinned?.material as MeshStandardMaterial | undefined;
      if (!skinned || !extras || !material?.map) throw new Error("sailor.glb is missing its mesh, texture or measures");
      const measures = extras.measures as { capTopM: number[] };
      return {
        scene: gltf.scene,
        measures: { hands: extras.hands as RigMeasures["hands"], capTop: measures.capTopM },
        regions: extras.kit as SailorAsset["regions"],
        material,
        map: material.map,
        triangles: (skinned.geometry.index?.count ?? 0) / 3,
        far: await farShape(skinned.geometry, 0.25),
      };
    })
    .catch((error) => {
      if (pending.get(requestUrl) === promise) pending.delete(requestUrl);
      throw error;
    });
  pending.set(requestUrl, promise);
  return promise;
}

const luminance = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * The asset's texture repainted in a kit's colours. The texture's alpha channel names the kit region
 * of each texel; the painted shading is kept by scaling the new colour by the old texel's brightness.
 * The copy's alpha is opaque throughout. Returns null when the kit is the one already painted (Toby's),
 * unless `opaque` asks for a copy anyway: the asset's own texture still carries the region ids in its alpha,
 * which a see-through material would read as transparency.
 */
export function kitTexture(asset: SailorAsset, kit: SailorKit, opaque = false): Texture | null {
  const names = Object.keys(asset.regions) as (keyof SailorKit)[];
  const same = names.every((name) => {
    const [r, g, b] = asset.regions[name].base;
    return kit[name] === ((r << 16) | (g << 8) | b);
  });
  if (same && !opaque) return null;
  const image = asset.map.image as ImageBitmap;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  const hasRegion = new Uint8Array(256);
  const lutR = new Float32Array(256);
  const lutG = new Float32Array(256);
  const lutB = new Float32Array(256);
  const lutInvLight = new Float32Array(256);
  for (const name of names) {
    const { id, base } = asset.regions[name];
    const to = kit[name];
    hasRegion[id] = 1;
    lutR[id] = (to >> 16) & 255;
    lutG[id] = (to >> 8) & 255;
    lutB[id] = to & 255;
    lutInvLight[id] = 1 / Math.max(1, luminance(...base));
  }
  for (let i = 0; i < data.length; i += 4) {
    const id = data[i + 3];
    if (hasRegion[id]) {
      const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      const shade = Math.min(1.5, lum * lutInvLight[id]);
      data[i] = Math.min(255, lutR[id] * shade);
      data[i + 1] = Math.min(255, lutG[id] * shade);
      data[i + 2] = Math.min(255, lutB[id] * shade);
    }
    data[i + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = asset.map.wrapS;
  texture.wrapT = asset.map.wrapT;
  texture.minFilter = asset.map.minFilter;
  texture.magFilter = asset.map.magFilter;
  return texture;
}

/** A kit texture shared by key; null stands for the model's own texture, which is never disposed here. */
class SharedKit {
  constructor(readonly texture: Texture | null) {}
  dispose() {
    this.texture?.dispose();
  }
}

/**
 * Kit textures by key (a roster boat and seat), shared so a boat racing again does not repaint its sailors.
 * A few that nobody is wearing are kept: a club fleet and the learn fleet between them.
 */
export const kitTextures = new SharedCache<SharedKit>(9);

/** Room for a sailor in any pose, in the boat's frame: seated, hiked out over the side or crossing under the boom. */
const ROOM = new Sphere(new Vector3(0, 0.7, -0.3), 2.3);

/** One rigged sailor in a boat: a copy of the shared model wearing its own kit. */
export class RiggedSailor {
  readonly group: Group;
  readonly mesh: SkinnedMesh;
  readonly rig: SailorRig;
  private readonly material: MeshStandardMaterial;
  private readonly ownTexture: Texture | null;
  private readonly kitKey: string | undefined;
  private readonly hands: RigMeasures["hands"];
  private readonly near: BufferGeometry;
  private readonly far: BufferGeometry;

  /**
   * @param options.opaque give this sailor a texture with an opaque alpha channel, as a see-through material needs
   * @param options.crew the second child in a two-up boat (see SailorRig)
   * @param options.key names the kit texture in the cache shared between boats; one of this sailor's own when absent
   */
  constructor(
    asset: SailorAsset, kit: SailorKit, cockpitAt: (fore: number) => Cockpit, phase: number,
    options: { opaque?: boolean; crew?: boolean; key?: string; detail?: boolean } = {},
  ) {
    this.group = cloneSkinned(asset.scene) as Group;
    let found: SkinnedMesh | null = null;
    this.group.traverse((child: Object3D) => {
      if ((child as SkinnedMesh).isSkinnedMesh) found = child as SkinnedMesh;
    });
    this.mesh = found as unknown as SkinnedMesh;
    this.kitKey = options.key;
    this.ownTexture = options.key === undefined
      ? kitTexture(asset, kit, options.opaque)
      : kitTextures.acquire(options.key, () => new SharedKit(kitTexture(asset, kit, options.opaque))).texture;
    this.material = asset.material.clone();
    this.material.map = this.ownTexture ?? asset.map;
    if (options.detail) dressSailor(this.material, asset.map, kit.jacket, kit.sleeves);
    this.mesh.material = this.material;
    this.mesh.castShadow = true;
    this.near = this.mesh.geometry;
    this.far = asset.far;
    // The pose is set in the boat's frame, far from the bind pose three would measure. With room for any pose, a sailor
    // out of the picture, or out of reach of the shadows, is not drawn.
    this.mesh.boundingSphere = ROOM.clone();
    this.rig = new SailorRig(this.group, asset.measures, cockpitAt, phase, options.crew);
    this.hands = asset.measures.hands;
  }

  /** Draws the lighter shape while the sailor is far off. */
  setFar(far: boolean) {
    this.mesh.geometry = far ? this.far : this.near;
  }

  /** Poses the sailor for a sim tick (see SailorRig.step). */
  step(boat: Boat, tick: number, tillerTip: Vector3, sheetBlock: Vector3) {
    this.rig.step(boat, tick, tillerTip, sheetBlock);
  }

  /**
   * Where the steering hand's grip point is in the boat's frame, read from the skeleton as it was last drawn
   * (the bones' world matrices), not from the solver's own record of it. For checks.
   */
  steeringGrip(out: Vector3) {
    const side = this.rig.state.rightSteers > 0.5 ? "r" : "l";
    const hand = this.group.getObjectByName("hand_" + side);
    if (!hand) return null;
    out.fromArray(this.hands[side].grip).applyMatrix4(hand.matrixWorld);
    return this.group.worldToLocal(out);
  }

  dispose() {
    this.material.dispose();
    if (this.kitKey === undefined) this.ownTexture?.dispose();
    else kitTextures.release(this.kitKey);
    this.mesh.skeleton.dispose();
  }
}

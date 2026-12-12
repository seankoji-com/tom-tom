// The scene lights everything from a sky map that includes the sun, which is far brighter than
// painted surfaces want: it lays a white sheen over them and the tone mapping then turns reds
// pink and blues lavender. Three ignores a material's own envMapIntensity while the map comes
// from scene.environment, so these meshes take the same map explicitly and turn it down.
import type { Mesh, MeshStandardMaterial, Scene } from "three";

const SKY_STRENGTH = 0.38;

function useDimmedSky(this: Mesh, _renderer: unknown, scene: Scene, _camera: unknown, _geometry: unknown, material: MeshStandardMaterial) {
  const sky = scene.environment;
  if (sky && material.envMap !== sky) {
    material.envMap = sky;
    material.envMapIntensity = SKY_STRENGTH;
  }
}

/** Makes a lit mesh take the scene's sky light at reduced strength. */
export function dimSkyLight(mesh: Mesh) {
  mesh.onBeforeRender = useDimmedSky as Mesh["onBeforeRender"];
}

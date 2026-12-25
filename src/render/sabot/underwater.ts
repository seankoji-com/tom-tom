// The part of a foil that is under water, seen dimly through the surface. The river is drawn opaque, so a rudder
// would otherwise stop dead at the waterline and look as though it hung dry. This draws the same geometry again,
// only where the water (or anything else) is in front of it, and only where the line of sight goes into the water
// clear astern of the hull, so it never shows through the boat.
import { GreaterDepth, Mesh, MeshStandardMaterial, Vector3, type BufferGeometry, type Object3D, type Texture } from "three";

export function underwater(geometry: BufferGeometry, map: Texture, hull: Object3D, sternZ: number, waterLevel: () => number) {
  const material = new MeshStandardMaterial({
    map, vertexColors: true, roughness: 1, transparent: true, depthWrite: false, depthFunc: GreaterDepth,
  });
  const level = { value: 0 };
  const stern = { value: new Vector3() };
  const astern = { value: new Vector3(0, 0, 1) };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.waterLevel = level;
    shader.uniforms.sternAt = stern;
    shader.uniforms.astern = astern;
    shader.vertexShader = "varying vec3 wetPoint;\n" + shader.vertexShader.replace("#include <begin_vertex>", `
      #include <begin_vertex>
      wetPoint = (modelMatrix * vec4(position, 1.0)).xyz;`);
    shader.fragmentShader = "varying vec3 wetPoint;\nuniform float waterLevel;\nuniform vec3 sternAt, astern;\n"
      + shader.fragmentShader.replace("#include <opaque_fragment>", `
        #include <opaque_fragment>
        {
          // The waves stand a little above and below the level under the boat, and the blade is only drawn here where
          // the water hides it, so take some of what is above the level too: no gap opens at the surface.
          float depth = waterLevel - wetPoint.y;
          float surface = waterLevel + .09;
          if (depth < -.09 || cameraPosition.y <= surface) discard;
          // Where the line of sight meets the water.
          vec3 entry = mix(cameraPosition, wetPoint, min(1.0, (cameraPosition.y - surface) / max(cameraPosition.y - wetPoint.y, 1e-4)));
          if (dot(entry - sternAt, astern) < 0.0) discard;
          // Greener and fainter the deeper it goes.
          gl_FragColor.rgb = mix(gl_FragColor.rgb * vec3(.17, .33, .27), vec3(.012, .05, .042), smoothstep(-.02, .32, depth));
          gl_FragColor.a = .62 * (1.0 - .92 * smoothstep(.02, .42, depth));
        }`);
  };
  material.customProgramCacheKey = () => "sabot-underwater";
  const mesh = new Mesh(geometry, material);
  // After the water, which it is seen through.
  mesh.renderOrder = 1;
  mesh.userData.noReflect = true;
  mesh.onBeforeRender = () => {
    level.value = waterLevel();
    stern.value.set(0, 0, sternZ).applyMatrix4(hull.matrixWorld);
    astern.value.setFromMatrixColumn(hull.matrixWorld, 2).setY(0).normalize();
  };
  return mesh;
}

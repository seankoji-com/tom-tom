// The painted parts of the boat: gelcoat, varnished timber and the water's light on the topsides. On high quality the
// hull also carries its wear (the waterline's stain, scuffs, the wet band above the water), the non-skid floor, and
// the soft shadow in the corners of the cockpit and where the sailor sits and stands.
import { Vector4, type MeshPhysicalMaterial } from "three";
import { detailTexture } from "./detail-texture";
import { BOARD_Z, BOW_Z, LOA, MAST_Z } from "./dims";
import { BULKHEAD_Z, THWART_Z } from "./hull";

/**
 * What shades the cockpit, in the boat's frame. The first six are where the sailors press on the boat (hips and feet of
 * two), w the reach and 0 for none (a Vector4 starts with w 1, so each is zeroed). The last is the boom: where its
 * end is across (x) and along (y) the boat.
 */
export const contactPoints = () => Array.from({ length: 7 }, () => new Vector4(0, 0, 0, 0));

export interface GelcoatOptions {
  time: { value: number };
  /** Wear, wetness and timber varnish: high quality only. */
  detail: boolean;
  /** Given for the hull itself, which also gets the cockpit's shadows and the non-skid floor. */
  contacts?: Vector4[];
  /** A boat never seen from close to: its sailors shade the cockpit only where they touch it. */
  rival?: boolean;
}

const float = (n: number) => n.toFixed(3);

// The hull's lines, as ./hull.ts draws them (beam, sheer, keel).
const COCKPIT = /* glsl */ `
  uniform vec4 contacts[7];
  /** Sky hidden from a point by a body part standing over it: wider and fainter the higher the part is. */
  float under(vec3 p, vec4 part, float strength) {
    float high = part.y - p.y;
    if (part.w < .001 || high < -.03) return 1.0;
    float reach = part.w + .22 * max(high, 0.0);
    vec2 d = p.xz - part.xz;
    return 1.0 - strength * (part.w / reach) * exp(-dot(d, d) / (reach * reach));
  }
  /** The sailors over the floor and the tank: hips, thighs toward each boot, and the boots themselves. */
  float overhead(vec3 p) {
    float open_ = 1.0;
    for (int i = 0; i < 6; i += 3) {
      vec4 hips = contacts[i];
      // Most boats have one sailor.
      if (hips.w < .001) continue;
      open_ *= under(p, vec4(hips.xyz, hips.w * .95), .74);
      for (int k = 1; k < 3; k++) {
        vec4 foot = contacts[i + k];
        open_ *= under(p, vec4(mix(hips.xyz, foot.xyz, .45), hips.w * .6), .58);
        open_ *= under(p, vec4(foot.xyz, foot.w * .9), .74);
      }
    }
    // And the soft line of shade under the boom.
    vec2 from = vec2(0.0, ${float(MAST_Z)}), along = contacts[6].xy - from;
    vec2 off = p.xz - from - along * clamp(dot(p.xz - from, along) / max(dot(along, along), 1e-4), 0.0, 1.0);
    return open_ * (1.0 - .3 * contacts[6].w * exp(-dot(off, off) / .012));
  }
  float hullBeam(float t) { return t < .55 ? .3 + .3 * sin(1.5708 * t / .55) : .6 - .08 * pow((t - .55) / .45, 2.0); }
  float hullSheer(float t) { return t < .6 ? .3 + .085 * pow(1.0 - t / .6, 2.0) : .3 + .012 * pow((t - .6) / .4, 2.0); }
  float hullKeel(float t) { return t < .5 ? -.1 + .21 * pow(1.0 - t / .5, 2.2) : -.1 + .055 * pow((t - .5) / .5, 2.0); }
  /** 1 inside the cockpit; then how much of the sky the point can see, and how near the floor it is. */
  vec3 cockpit(vec3 p) {
    float t = clamp((p.z - ${float(BOW_Z)}) / ${float(LOA)}, 0.0, 1.0);
    float keel = hullKeel(t), sheer = hullSheer(t), beam = hullBeam(t), floor_ = keel + .018;
    float wall = mix(beam * (.75 + .05 * t), beam, clamp((p.y - keel - .05) / max(sheer - keel - .05, .01), 0.0, 1.0)) - .014;
    float inside = step(abs(p.x), wall + .006) * step(floor_ - .006, p.y) * step(p.y, sheer - .004)
      * step(${float(BULKHEAD_Z - 0.01)}, p.z) * step(p.z, 1.2);
    float low = 1.0 - smoothstep(.012, .05, p.y - floor_);
    float open_ = mix(.9, 1.0, smoothstep(floor_, sheer, p.y));
    open_ *= 1.0 - .34 * low * exp(-max(wall - abs(p.x), 0.0) / .055);
    open_ *= 1.0 - .16 * (1.0 - low) * exp(-max(p.y - floor_, 0.0) / .06);
    open_ *= 1.0 - .3 * exp(-abs(p.z - ${float(BULKHEAD_Z)}) / .065);
    open_ *= 1.0 - .2 * exp(-abs(p.z - .83) / .06) * step(p.y, sheer - .1);
    // Under the thwart, and along the foot of the centreboard case.
    float thwart = (p.z - ${float(THWART_Z)}) / .13;
    open_ *= 1.0 - .3 * exp(-thwart * thwart) * (1.0 - smoothstep(sheer - .13, sheer - .095, p.y));
    open_ *= 1.0 - .22 * low * exp(-max(abs(p.x) - .03, 0.0) / .045) * step(abs(p.z - ${float(BOARD_Z)}), .2);
    // Just under the gunwale's lip.
    open_ *= 1.0 - .12 * smoothstep(sheer - .045, sheer - .02, p.y) * step(wall - .02, abs(p.x));
    return vec3(inside, open_, low);
  }
`;

const DETAIL = /* glsl */ `
  uniform sampler2D wearDetail;
`;

export function gelcoat(material: MeshPhysicalMaterial, { time, detail, contacts, rival }: GelcoatOptions) {
  const hull = detail && !!contacts;
  material.customProgramCacheKey = () => "river-gelcoat" + (detail ? "-worn" : "") + (hull ? rival ? "-rival" : "-hull" : "");
  material.onBeforeCompile = (shader) => {
    shader.uniforms.lightTime = time;
    if (hull) shader.uniforms.contacts = { value: contacts };
    if (detail) shader.uniforms.wearDetail = { value: detailTexture() };
    shader.vertexShader = "varying vec3 hullPoint;\nvarying vec3 hullLocal;\n" + shader.vertexShader.replace("#include <begin_vertex>", `
      #include <begin_vertex>
      hullPoint = (modelMatrix * vec4(position, 1.)).xyz;
      hullLocal = position;
    `);
    const wear = /* glsl */ `
      float outside = panel;
      float timber = step(.05, vMapUv.y) * (1.0 - panel);
      float grit = 1.0 - smoothstep(.0012, .004, fwidth(hullLocal.x) + fwidth(hullLocal.z));
      // The baked noise (./detail-texture.ts), laid along the sides.
      vec2 side = vec2(hullLocal.z + hullLocal.x, hullLocal.y);
      float soil = texture2D(wearDetail, side * vec2(.56, 2.5)).g;
      vec4 patchy = texture2D(wearDetail, side * .42);
      // A ragged yellow-green line where she floats, and the small scratches of a boat dragged up a ramp.
      float afloat = (hullLocal.y - .012 - .02 * soil) / .016;
      float line = exp(-afloat * afloat) * outside;
      diffuseColor.rgb *= mix(vec3(1.0), vec3(.76, .73, .55), line * (.25 + .5 * texture2D(wearDetail, side * 1.9).g));
      float scuff = smoothstep(.72, .86, texture2D(wearDetail, vec2(hullLocal.z * .34 + hullLocal.y * .94, hullLocal.y * 5.9 - hullLocal.z * .62)).a)
        * smoothstep(.5, .75, patchy.g) * outside;
      diffuseColor.rgb *= 1.0 - .2 * scuff;
      // Gelcoat is never one even white: faintly yellowed and marbled.
      diffuseColor.rgb *= 1.05 - (1.0 - timber) * (.05 * patchy.a + .025 * soil);
      float wetLine = outside * (1.0 - smoothstep(.015, .075, hullLocal.y - .035 * texture2D(wearDetail, side * vec2(1.4, .5)).g));
      float drops = outside * smoothstep(.78, .9, texture2D(wearDetail, side * 2.2).r) * (1.0 - smoothstep(.05, .2, hullLocal.y)) * grit;
      diffuseColor.rgb *= 1.0 - .07 * wetLine;
      diffuseColor.rgb *= 1.0 + .25 * drops;
      // Varnish over the grain, darker along some of its fibres.
      diffuseColor.rgb *= 1.0 + timber * (.22 * texture2D(wearDetail, vec2(hullLocal.z * .11, (hullLocal.x + hullLocal.y) * 2.5)).r - .11);
    `;
    const floor_ = /* glsl */ `
      // The topsides are most of the hull on screen and are never in the cockpit, so they skip all this.
      vec3 well = panel < .5 ? cockpit(hullLocal) : vec3(0.0, 1.0, 0.0);
      float inside = well.x * (1.0 - step(.05, vMapUv.y));
      float tread = inside * well.z;
      diffuseColor.rgb *= 1.0 + tread * ((texture2D(wearDetail, hullLocal.xz * 3.6).r - .5) * .34 * grit - .2);
      float pressed = 1.0;
      if (panel < .5) {
        ${rival ? "" : "pressed = overhead(hullLocal);"}
        for (int i = 0; i < 6; i++) {
          vec3 d = (hullLocal - contacts[i].xyz) * vec3(1.0, 1.4, 1.0);
          pressed *= 1.0 - .62 * step(.001, contacts[i].w) * exp(-dot(d, d) / max(contacts[i].w * contacts[i].w, 1e-6));
        }
      }
      float held = mix(1.0, max(well.y, .45), inside) * pressed;
      // Wet footprints and a little grit washed to the low side.
      diffuseColor.rgb *= held * (1.0 - tread * .08 * smoothstep(.45, .8, texture2D(wearDetail, hullLocal.xz * .69).g));
    `;
    shader.fragmentShader = "varying vec3 hullPoint; varying vec3 hullLocal; uniform float lightTime;\n"
      + (detail ? DETAIL : "") + (hull ? COCKPIT : "") + shader.fragmentShader.replace(
        "#include <color_fragment>", `
        #include <color_fragment>
        float h = hullPoint.y;
        // The upper three quarters of the atlas contain the two topside strips.
        float panel = step(.25, vMapUv.y);
        float up = fract((vMapUv.y - .25) / .375);
        // The cockpit, deck and fittings share this material. Only the
        // exterior livery strips receive moving water light or wet gloss.
        float wet = panel * (1.0 - smoothstep(-.035, .145, h));
        vec2 p = hullPoint.xz;
        p += .027 * sin(p.yx * 23. + lightTime * 1.6);
        float caustic = sin(dot(p, vec2(17., 13.)) + h*11. + lightTime*2.5)
          + cos(dot(p, vec2(-9., 23.)) - h*15. - lightTime*3.);
        float focus = exp(-10. * caustic * caustic);
        vec3 bounce = mix(vec3(.98,.955,.89),vec3(.24,.42,.47), wet);
        bounce += vec3(.23,.37,.42) * panel * focus * (1.0 - smoothstep(.05,.30,h)) * ${detail ? ".42" : "1."};
        float lipShadow = panel * smoothstep(.82,.96,up);
        diffuseColor.rgb *= bounce * (1. - .52 * lipShadow);
        ${detail ? wear : ""}
        ${hull ? floor_ : ""}
      `).replace("#include <lights_physical_fragment>", `
        #include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat *= mix(.14, 1., panel);
          material.clearcoatRoughness = mix(material.clearcoatRoughness, .085, wet);
        #endif
        material.roughness *= 1. - panel * (.25 + .28 * wet);
        ${detail ? `
        #ifdef USE_CLEARCOAT
          material.clearcoat = mix(material.clearcoat, 1.0, max(timber, wetLine));
          material.clearcoatRoughness = mix(material.clearcoatRoughness, .06, max(wetLine, drops));
          material.clearcoatRoughness = mix(material.clearcoatRoughness, .13, timber);
        #endif
        material.roughness = mix(material.roughness, .34, timber) + .25 * scuff;
        ` : ""}
        ${hull ? `material.roughness = mix(material.roughness, .9, tread);
        #ifdef USE_CLEARCOAT
          material.clearcoat *= 1.0 - tread;
        #endif` : ""}
      `).replace("#include <lights_fragment_maps>", `
        #include <lights_fragment_maps>
        #ifdef USE_ENVMAP
          iblIrradiance *= .65;
          radiance *= .42;
          // Less of the sky reaches down into the cockpit, so the sun's shadows read there.
          ${hull ? "iblIrradiance *= 1.0 - .3 * inside;" : ""}
          #ifdef USE_CLEARCOAT
            clearcoatRadiance *= ${detail ? "mix(.24, .75, max(outside, timber))" : ".24"};
          #endif
          ${hull ? "radiance *= held;" : ""}
        #endif
      `).replace("#include <lights_fragment_end>", `
        #include <lights_fragment_end>
        ${hull ? "reflectedLight.directDiffuse *= (1.0 + .2 * inside) * mix(1.0, pressed, .35);" : ""}
      `);
  };
}

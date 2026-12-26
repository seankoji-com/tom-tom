import { CRESTS, SLOPE, SPACING, TRAIL } from "../../sim/wash";

// Same stern-relative coordinates as washAt. x = crest height fraction, y = propeller foam.
/** Height of the ridges, metres. */
export const RIDGE = 0.26;
export const washGLSL = /* glsl */ `
  uniform vec4 motor;
  vec2 motorWash(vec2 p) {
    if (motor.z == 0.0 && motor.w == 0.0) return vec2(0.0);
    vec2 delta = p - motor.xy;
    float back = -dot(delta, motor.zw);
    if (back <= 0.0 || back >= ${TRAIL}.0) return vec2(0.0);
    float across = abs(dot(delta, vec2(-motor.w, motor.z)));
    float inset = ${SLOPE} * back - across;
    float crest = clamp(floor(inset / ${SPACING} + 0.5), 0.0, ${CRESTS - 1}.0);
    float wave = max(0.0, 1.0 - abs(inset - crest * ${SPACING}) / 1.2);
    float churn = (1.0 - smoothstep(0.4 + back * 0.03, 1.5 + back * 0.13, across)) * (1.0 - smoothstep(4.0, 42.0, back));
    // Rounded over its top and into its foot, as a rolling wave is.
    wave *= wave * (3.0 - 2.0 * wave);
    return vec2(wave * min(1.0, (${TRAIL}.0 - back) / 15.0), churn);
  }
`;

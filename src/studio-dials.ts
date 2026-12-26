// The parts of the water shader Studio can turn up and down. Each names a piece of the shader's own text to multiply, so
// it has to change with the shader: tests/studio-dials.test.ts fails when one is no longer there.
export interface Dial {
  group: "River" | "Wind & foam";
  label: string;
  /** Name of the uniform that scales it. */
  id: string;
  /** What is multiplied, and the longer text it is found in when it is not unique by itself. */
  expression: string;
  match?: string;
}

export const WATER_DIALS: readonly Dial[] = [
  { group: "River", label: "Ripples", id: "studioRipples", expression: "rippled * (ruffled + 0.55 * wash.x)" },
  { group: "River", label: "Sparkle", id: "studioSparkle", expression: "sunLight", match: "colour += sunLight * min(" },
  { group: "River", label: "Reflections", id: "studioReflection", expression: "0.98", match: "float fresnel = 0.02 + 0.98 * pow(" },
  { group: "Wind & foam", label: "Gust contrast", id: "studioGust", expression: "(gustRange > 0.0 ? 0.42 : 0.10)" },
  { group: "Wind & foam", label: "Lull contrast", id: "studioLull", expression: "0.42 * lull" },
  { group: "Wind & foam", label: "Whitecaps", id: "studioCap", expression: "0.62 * spill" },
  { group: "Wind & foam", label: "Wake", id: "studioWake", expression: "wake", match: "float amount = max(max(cap, burst), max(wake, 0.62 * churn));" },
];

/** The shader with a dial's uniform worked into it. */
export function withDial(shader: string, { label, id, expression, match = expression }: Dial) {
  if (!shader.includes(match)) throw Error("Missing water expression: " + label);
  return "uniform float " + id + ";\n" + shader.replace(match, match.replace(expression, "(" + expression + " * " + id + ")"));
}

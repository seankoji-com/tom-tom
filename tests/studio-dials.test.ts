// Studio multiplies pieces of the water shader by its sliders. They must still be in the shader, once each.
import { describe, expect, it } from "vitest";
import { waterFragment } from "../src/render/water/fragment";
import { WATER_DIALS, withDial } from "../src/studio-dials";

describe("Studio's water sliders", () => {
  it.each(WATER_DIALS.map(dial => [dial.label, dial] as const))("%s still finds its place in the shader", (_, dial) => {
    expect(waterFragment.split(dial.match ?? dial.expression)).toHaveLength(2);
    expect(withDial(waterFragment, dial)).toContain(`${dial.expression} * ${dial.id})`);
  });

  it("all fit into the one shader", () => {
    const shader = WATER_DIALS.reduce(withDial, waterFragment);
    for (const { id } of WATER_DIALS) expect(shader.split(id)).toHaveLength(3);
  });

  it("says which one is missing", () => {
    expect(() => withDial("void main() {}", WATER_DIALS[0])).toThrow("Ripples");
  });
});

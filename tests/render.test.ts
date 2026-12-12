// Shape checks for the parts of the boat model that move with the sim:
// the sail fills to leeward, flattens when overtrimmed and flogs when eased,
// and a slack rope hangs while a loaded one runs straight.
import { Texture, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { Ropes } from "../src/render/sabot/rope";
import { Sail } from "../src/render/sabot/sail";
import { mastRibbon } from "../src/render/sabot/ribbon";
import { createFastPace } from "../src/render/pace-guide";
import { windToward } from "../src/render/frame";
import { makeBoat, type Boat } from "../src/sim/boat";

const COLUMNS = 8;
const ROWS = 12;

function settledSail(change: Partial<Boat>) {
  const sail = new Sail({ texture: new Texture(), columns: COLUMNS, rows: ROWS, telltales: "sim" });
  const boat = { ...makeBoat(), ...change };
  let time = 0;
  for (let i = 0; i < 180; i++) {
    time += 1 / 60;
    sail.update(boat, time, 1 / 60);
  }
  return { sail, boat, time };
}

/** Sideways position of the cloth halfway along the chord and halfway up, in the boom's frame. */
function belly(sail: Sail) {
  const position = sail.mesh.geometry.attributes.position;
  return position.getX((ROWS / 2) * (COLUMNS + 1) + COLUMNS / 2);
}

describe("boat speed reward", () => {
  it("requires sustained speed under sail, tolerates small dips and resets between races", () => {
    const fast = createFastPace();
    const boat = { ...makeBoat(), speed: 2.3 };
    expect(fast(boat, true)).toBe(false);
    boat.time = 0.6;
    expect(fast(boat, true)).toBe(false);
    boat.time = 0.8;
    expect(fast(boat, true)).toBe(true);
    boat.speed = 2.1;
    expect(fast(boat, true)).toBe(true);
    boat.speed = 1.9;
    expect(fast(boat, true)).toBe(false);
    boat.speed = 2.4;
    boat.time = 1.6;
    expect(fast(boat, true)).toBe(false);
    boat.time = 2.4;
    expect(fast(boat, true)).toBe(true);
    expect(fast({ ...boat }, true)).toBe(false);
    boat.time = 3;
    expect(fast(boat, false)).toBe(false);
    boat.time = 4;
    boat.trimState = "flapping";
    expect(fast(boat, true)).toBe(false);
  });
});

describe("rope tube winding", () => {
  it("faces outward, so the near wall is the one drawn", () => {
    const ropes = new Ropes([{ segments: 4, radius: 0.01 }], 6, new Texture());
    ropes.hang(0, new Vector3(0, 0, 0), new Vector3(0, 0, 1));
    ropes.commit();
    const geometry = ropes.mesh.geometry;
    const position = geometry.attributes.position;
    const normal = geometry.attributes.normal;
    const index = geometry.index!;
    const [a, b, c, n] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
    for (let t = 0; t < index.count; t += 3) {
      const [i, j, k] = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
      a.fromBufferAttribute(position, i);
      b.fromBufferAttribute(position, j);
      c.fromBufferAttribute(position, k);
      const face = b.sub(a).cross(c.sub(a)).normalize();
      n.fromBufferAttribute(normal, i).add(new Vector3().fromBufferAttribute(normal, j))
        .add(new Vector3().fromBufferAttribute(normal, k)).normalize();
      expect(face.dot(n)).toBeGreaterThan(0.5);
    }
  });
});

describe("sail cloth", () => {
  it("streams the mast ribbon downwind through heel and turns, flying higher in stronger wind", () => {
    const ribbon = mastRibbon();
    const boat = makeBoat();
    const tip = (wind: number) => {
      ribbon.update({ ...boat, wind }, 0);
      const point = new Vector3().fromBufferAttribute(ribbon.mesh.geometry.attributes.position, 16);
      return point.applyQuaternion(ribbon.mesh.quaternion);
    };
    for (const yaw of [0, 1.4, -2.8]) {
      ribbon.mesh.rotation.set(0.05, yaw, 0.48);
      expect(tip(9).dot(windToward(boat.from))).toBeGreaterThan(1);
      expect(tip(11).y).toBeGreaterThan(tip(4).y);
    }
  });

  it("lifts the windward yarn when loose and drops the leeward yarn when tight", () => {
    const drop = (trimState: Boat["trimState"], face: number) => {
      const { sail } = settledSail({ boom: 0.5, trimState });
      const yarns = sail.telltaleMesh!.geometry.attributes.position;
      const start = face * 12;
      return yarns.getY(start) - yarns.getY(start + 10);
    };
    expect(drop("flapping", 0)).toBeLessThan(-0.15);
    expect(drop("tight", 1)).toBeGreaterThan(0.2);
    for (const face of [0, 1]) expect(Math.abs(drop("drawing", face))).toBeLessThan(0.06);
  });

  it("fills to leeward, on whichever side the boom is", () => {
    expect(belly(settledSail({ boom: 0.4 }).sail)).toBeGreaterThan(0.05);
    expect(belly(settledSail({ boom: -0.4 }).sail)).toBeLessThan(-0.05);
  });

  it("billows visibly under steady load without pulling free of the boom or mast", () => {
    const { sail, boat, time } = settledSail({ boom: 0.4, trimState: "drawing" });
    const cloth = sail.mesh.geometry.attributes.position;
    const depths: number[] = [];
    for (let i = 0; i < 240; i++) {
      sail.update(boat, time + i / 60, 1 / 60);
      depths.push(belly(sail));
      for (let col = 0; col <= COLUMNS; col++) expect(cloth.getX(col)).toBeCloseTo(0, 6);
      for (let row = 0; row <= ROWS; row++) expect(cloth.getX(row * (COLUMNS + 1))).toBeCloseTo(0, 6);
    }
    expect(Math.max(...depths) - Math.min(...depths)).toBeGreaterThan(0.04);
    expect(Math.min(...depths)).toBeGreaterThan(0.05);
    sail.dispose();
  });

  it("is flatter when overtrimmed", () => {
    const drawing = belly(settledSail({ boom: 0.2, sheet: 0.2, trimState: "drawing" }).sail);
    const tight = belly(settledSail({ boom: 0.2, sheet: 0.2, trimState: "tight" }).sail);
    expect(tight).toBeGreaterThan(0);
    expect(tight).toBeLessThan(drawing * 0.75);
  });

  it("flogs when eased too far and keeps a steady leech when drawing", () => {
    const travel = (change: Partial<Boat>) => {
      const { sail, boat, time } = settledSail(change);
      const leech = (ROWS / 2) * (COLUMNS + 1) + COLUMNS;
      const position = sail.mesh.geometry.attributes.position;
      let low = Infinity;
      let high = -Infinity;
      for (let i = 1; i <= 60; i++) {
        sail.update(boat, time + i / 60, 1 / 60);
        low = Math.min(low, position.getX(leech));
        high = Math.max(high, position.getX(leech));
      }
      return high - low;
    };
    expect(travel({ boom: 0.9, trimState: "flapping", drive: 0.05, sheetLoad: 0.02 })).toBeGreaterThan(0.08);
    expect(travel({ boom: 0.4, trimState: "drawing" })).toBeLessThan(0.02);
  });

  it("keeps every vertex finite through a tack", () => {
    const sail = new Sail({ texture: new Texture(), columns: COLUMNS, rows: ROWS, telltales: "sim" });
    const boat = makeBoat();
    for (let i = 0; i <= 120; i++) {
      boat.boom = 0.4 - (0.8 * i) / 120;
      boat.trimState = i > 40 && i < 80 ? "into wind" : "drawing";
      sail.update(boat, i / 60, 1 / 60);
      const cloth = sail.mesh.geometry.attributes.position.array as Float32Array;
      const tells = sail.telltaleMesh!.geometry.attributes.position.array as Float32Array;
      expect(cloth.every(Number.isFinite)).toBe(true);
      expect(tells.every(Number.isFinite)).toBe(true);
    }
  });
});

describe("mainsheet rope", () => {
  const lowest = (sag: number) => {
    const ropes = new Ropes([{ segments: 8, radius: 0.01 }], 4, new Texture());
    ropes.hang(0, new Vector3(0, 1, 0), new Vector3(1, 1, 0), sag);
    ropes.commit();
    const position = ropes.mesh.geometry.attributes.position;
    let low = Infinity;
    for (let i = 0; i < position.count; i++) low = Math.min(low, position.getY(i));
    return low;
  };

  it("runs straight when loaded and hangs when slack", () => {
    expect(lowest(0)).toBeCloseTo(0.99, 3);
    expect(lowest(0.2)).toBeCloseTo(0.79, 2);
  });
});

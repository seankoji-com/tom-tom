// Club liveries without a browser: the ink chosen for each sail colour, the name painters driven on a
// recording canvas, the kits, the shared texture cache, and the crew of the two-up boat on the real skeleton.
import { readFileSync } from "node:fs";
import { Bone, Object3D, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { contrast, hexNumber, INK_DARK, INK_LIGHT, inkFor, luminance, mixHex, parseHex, shadeHex } from "../src/render/sabot/colour";
import { MAST_Z, RUDDER_Z, SEAT_Z, TILLER_LEN, TILLER_Y } from "../src/render/sabot/dims";
import { STERN_SHEET, THWART_AFT_Z } from "../src/render/sabot/hull";
import { kitFor, LIVERY_H, LIVERY_W, liveryKey, NAME_ART, paintHullLivery } from "../src/render/sabot/livery";
import { fleetBoat } from "../src/sim/fleet";
import { cockpitFor } from "../src/render/sabot/sailor";
import { SailorRig, type RigMeasures } from "../src/render/sabot/sailor-rig";
import { SharedCache } from "../src/render/sabot/shared-cache";
import { ATLAS_H, ATLAS_W, STRIP_H } from "../src/render/sabot/textures";
import { makeBoat, type Boat } from "../src/sim/boat";
import { FLEET, RIVALS, type FleetBoat, type NameArt } from "../src/sim/fleet";

/** A 2D context that draws nothing and records what it was asked to draw. */
function recordingCanvas() {
  const texts: { text: string; font: string; fill: string; x: number; y: number }[] = [];
  const paints = new Set<string>();
  /** Net horizontal placement: translate() calls outside save/restore pairs are enough for these painters. */
  const origins: number[][] = [[0, 0]];
  const state: Record<string, unknown> = { font: "10px sans-serif", fillStyle: "#000000", strokeStyle: "#000000" };
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key];
      if (key === "measureText") {
        // Width as a proportional face would give it: 0.55 of the font size per character.
        return (text: string) => ({ width: text.length * 0.55 * Number(/(\d+(?:\.\d+)?)px/.exec(String(target.font))![1]) });
      }
      if (key === "createLinearGradient") return () => ({ addColorStop: () => undefined });
      if (key === "save") return () => origins.push([...origins[origins.length - 1]]);
      if (key === "restore") return () => origins.pop();
      if (key === "translate") {
        return (x: number, y: number) => {
          const origin = origins[origins.length - 1];
          origin[0] += x;
          origin[1] += y;
        };
      }
      if (key === "fillText") {
        return (text: string, x: number, y: number) => {
          const origin = origins[origins.length - 1];
          paints.add(String(target.fillStyle));
          texts.push({ text, font: String(target.font), fill: String(target.fillStyle), x: origin[0] + x, y: origin[1] + y });
        };
      }
      if (key === "fill" || key === "fillRect") return () => paints.add(String(target.fillStyle));
      if (key === "stroke" || key === "strokeText") return () => paints.add(String(target.strokeStyle));
      return () => undefined;
    },
    set(target, key: string, value) {
      target[key] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, texts, paints };
}

describe("sail ink", () => {
  it("prints dark numbers on pale cloth and light numbers on dark cloth", () => {
    expect(inkFor("#f4c430")).toBe(INK_DARK); // yellow
    expect(inkFor("#eef1f4")).toBe(INK_DARK);
    expect(inkFor("#c9b6e4")).toBe(INK_DARK); // lilac
    expect(inkFor("#123a6b")).toBe(INK_LIGHT); // navy
    expect(inkFor("#1b1b1b")).toBe(INK_LIGHT);
    expect(inkFor("#8e44ad")).toBe(INK_LIGHT); // purple
  });

  it("gives every sail on the roster numbers that read: the better of the two inks, at 4.5 to 1 or more", () => {
    for (const boat of FLEET) {
      const cloth = boat.livery.sail;
      const ink = inkFor(cloth);
      const other = ink === INK_DARK ? INK_LIGHT : INK_DARK;
      expect(contrast(cloth, ink)).toBeGreaterThanOrEqual(contrast(cloth, other));
      expect(contrast(cloth, ink), `${boat.name} ${cloth}`).toBeGreaterThanOrEqual(4.5);
      // Still so once the cloth is toned down for sunlight, as the boat model does.
      expect(contrast(shadeHex(cloth, 0.8), inkFor(shadeHex(cloth, 0.8))), `${boat.name} in sun`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps the photographed sail numbers legible on their actual cloth", () => {
    const photos = FLEET.filter(b => b.livery.rig);
    expect(photos.map(b => b.sail).sort()).toEqual(["1477", "1490", "1585", "7014", "7021", "7043", "7081", "7115", "7116", "7117", "7123"]);
    for (const boat of photos) {
      const { rig, sail } = boat.livery;
      expect(contrast(shadeHex(sail, 0.8), rig!.ink), boat.name).toBeGreaterThanOrEqual(4.5);
      expect(rig!.cockpit).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(FLEET.find(b => b.sail === "7017")!.livery.rig).toBeUndefined();
  });

  it("mixes and shades colours channel by channel", () => {
    expect(parseHex("#ff8000")).toEqual([255, 128, 0]);
    expect(mixHex("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(shadeHex("#ff8040", 0.5)).toBe("#804020");
    expect(hexNumber("#12ab34")).toBe(0x12ab34);
    expect(luminance("#ffffff")).toBeCloseTo(1, 5);
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 3);
  });
});

describe("hull name art", () => {
  it("has a painter for every style on the roster, and the roster uses twenty styles", () => {
    const used = new Set<NameArt>(FLEET.map((boat) => boat.livery.nameArt));
    expect(used.size).toBe(20);
    for (const style of used) expect(typeof NAME_ART[style]).toBe("function");
    expect(Object.keys(NAME_ART).sort()).toEqual([...used].sort());
  });

  it("fits a hull atlas no larger than 1024 × 512, in the same proportions as Tom Tom's", () => {
    expect(LIVERY_W).toBeLessThanOrEqual(1024);
    expect(LIVERY_H).toBeLessThanOrEqual(512);
    expect(LIVERY_W / LIVERY_H).toBe(ATLAS_W / ATLAS_H);
  });

  it("paints each boat's name, and nothing but its name, once on each side in its own colour", () => {
    for (const boat of RIVALS) {
      const { ctx, texts, paints } = recordingCanvas();
      paintHullLivery(ctx, boat);
      // Lettering only: every piece of text drawn is the boat's own name.
      const words = new Set(texts.map((drawn) => drawn.text.toLowerCase()));
      expect([...words], boat.name).toEqual([boat.name.toLowerCase()]);
      // On both strips: starboard in the top band of the atlas, port in the next.
      const bands = new Set(texts.map((drawn) => Math.floor(drawn.y / STRIP_H)));
      expect([...bands].sort(), boat.name).toEqual([0, 1]);
      // The starboard strip is laid out mirrored, so its name sits forward of the middle from that side too.
      const xs = (band: number) => texts.filter((drawn) => Math.floor(drawn.y / STRIP_H) === band).map((drawn) => drawn.x);
      for (const x of xs(0)) expect(x).toBeLessThan(ATLAS_W / 2);
      for (const x of xs(1)) expect(x).toBeGreaterThan(ATLAS_W / 2);
      // In the roster's name colour.
      expect(paints.has(boat.livery.nameColour), boat.name).toBe(true);
    }
  });

  it("shrinks a long name to fit the hull, and never below a size that reads", () => {
    for (const boat of RIVALS) {
      const { ctx, texts } = recordingCanvas();
      paintHullLivery(ctx, boat);
      for (const drawn of texts) {
        const size = Number(/(\d+(?:\.\d+)?)px/.exec(drawn.font)![1]);
        expect(size).toBeGreaterThanOrEqual(36);
        // As the recording canvas measures it, no wider than 0.75 m of the 2.44 m hull.
        expect(drawn.text.length * 0.55 * size, boat.name).toBeLessThanOrEqual(620 + 1e-6);
      }
    }
  });

  it("paints both sides of a boat alike: the same seed drives the random parts", () => {
    const boat = RIVALS.find((entry) => entry.livery.nameArt === "flames")!;
    const first = recordingCanvas();
    const second = recordingCanvas();
    paintHullLivery(first.ctx, boat);
    paintHullLivery(second.ctx, boat);
    expect(first.texts).toEqual(second.texts);
    // Two boats of one name are still two keys.
    const twins = FLEET.filter((entry) => entry.name.toLowerCase() === "need for speed");
    expect(twins).toHaveLength(2);
    expect(liveryKey(twins[0])).not.toBe(liveryKey(twins[1]));
  });

  it("gives every boat its own sail number, and keeps the keys saved choices are filed under", () => {
    expect(new Set(FLEET.map((entry) => entry.sail)).size).toBe(FLEET.length);
    expect(new Set(FLEET.map(liveryKey)).size).toBe(FLEET.length);
    const swordFish = FLEET.find((entry) => entry.name === "SwordFish")!;
    expect(liveryKey(swordFish)).toBe("7000:SwordFish");
    expect(fleetBoat("7000:SwordFish")).toBe(swordFish);
  });
});

describe("sailors' kit", () => {
  it("dresses each boat's sailor in its life jacket colour, toned for sunlight", () => {
    for (const boat of RIVALS) {
      const kit = kitFor(boat);
      const [r, g, b] = parseHex(boat.livery.lifeJacket);
      const jacket = [(kit.jacket >> 16) & 255, (kit.jacket >> 8) & 255, kit.jacket & 255];
      for (const [i, channel] of [r, g, b].entries()) expect(Math.abs(jacket[i] - channel * 0.82)).toBeLessThanOrEqual(1);
      expect(kitFor(boat)).toEqual(kit); // the same every time
    }
  });

  it("keeps the straps visible on a black jacket", () => {
    const black = RIVALS.find((boat) => boat.livery.lifeJacket === "#111111")!;
    expect(kitFor(black).straps).toBe(0x8c9096);
    const yellow = RIVALS.find((boat) => boat.livery.lifeJacket === "#f4c430")!;
    expect(kitFor(yellow).straps).toBe(0x16171a);
  });

  it("gives the second child in the two-up boat the same jacket and a different cap", () => {
    const twoUp = FLEET.find((boat) => boat.crew === 2)!;
    expect(twoUp.name).toBe("Just Cruisin");
    const helm = kitFor(twoUp, 0);
    const crew = kitFor(twoUp, 1);
    expect(crew.jacket).toBe(helm.jacket);
    expect(crew.cap).not.toBe(helm.cap);
  });
});

describe("shared texture cache", () => {
  class Fake {
    disposed = false;
    constructor(readonly key: string) {}
    dispose() {
      this.disposed = true;
    }
  }
  const make = (made: Fake[], key: string) => () => {
    const fake = new Fake(key);
    made.push(fake);
    return fake;
  };

  it("makes a value once per key and shares it", () => {
    const cache = new SharedCache<Fake>(2);
    const made: Fake[] = [];
    const a = cache.acquire("a", make(made, "a"));
    expect(cache.acquire("a", make(made, "a"))).toBe(a);
    expect(made).toHaveLength(1);
    expect(cache.stats).toEqual({ held: 1, inUse: 1, made: 1, disposed: 0 });
    cache.release("a");
    expect(a.disposed).toBe(false); // still held by the other user
    expect(cache.stats.inUse).toBe(1);
  });

  it("keeps the most recently released values for the next race and disposes older ones", () => {
    const cache = new SharedCache<Fake>(2);
    const made: Fake[] = [];
    for (const key of ["a", "b", "c"]) cache.acquire(key, make(made, key));
    for (const key of ["a", "b", "c"]) cache.release(key);
    expect(made.map((fake) => fake.disposed)).toEqual([true, false, false]);
    expect(cache.stats).toEqual({ held: 2, inUse: 0, made: 3, disposed: 1 });
    // A kept value comes back without being made again.
    expect(cache.acquire("b", make(made, "b"))).toBe(made[1]);
    expect(made).toHaveLength(3);
    // A disposed one is made afresh.
    expect(cache.acquire("a", make(made, "a"))).not.toBe(made[0]);
    expect(cache.stats).toEqual({ held: 3, inUse: 2, made: 4, disposed: 1 });
  });

  it("never disposes a value in use, however many others come and go", () => {
    const cache = new SharedCache<Fake>(1);
    const made: Fake[] = [];
    const kept = cache.acquire("kept", make(made, "kept"));
    for (let i = 0; i < 6; i++) {
      cache.acquire("k" + i, make(made, "k" + i));
      cache.release("k" + i);
    }
    expect(kept.disposed).toBe(false);
    expect(cache.stats.held).toBe(2);
    expect(cache.stats.disposed).toBe(5);
  });

  it("ignores a release with no matching acquire, and trims what is idle on request", () => {
    const cache = new SharedCache<Fake>(4);
    const made: Fake[] = [];
    cache.release("never");
    cache.acquire("a", make(made, "a"));
    cache.release("a");
    cache.release("a");
    expect(made[0].disposed).toBe(false);
    cache.trim();
    expect(made[0].disposed).toBe(true);
    expect(cache.stats).toEqual({ held: 0, inUse: 0, made: 1, disposed: 1 });
  });
});

describe("the two-up boat's crew", () => {
  const file = readFileSync("public/sailor.glb");
  const jsonLength = file.readUInt32LE(12);
  const json = JSON.parse(file.subarray(20, 20 + jsonLength).toString("utf8")) as {
    asset: { extras: { hands: RigMeasures["hands"]; measures: { capTopM: number[] } } };
    nodes: { name: string; translation?: number[]; children?: number[] }[];
  };
  const measures: RigMeasures = { hands: json.asset.extras.hands, capTop: json.asset.extras.measures.capTopM };

  function pose(seat: "helm-two-up" | "crew", change: Partial<Boat>, seconds = 1.5) {
    const bones = json.nodes.map((node) => {
      const bone = new Bone();
      bone.name = node.name;
      if (node.translation) bone.position.fromArray(node.translation);
      return bone;
    });
    json.nodes.forEach((node, i) => node.children?.forEach((child) => bones[i].add(bones[child])));
    const root = new Object3D();
    root.add(bones[json.nodes.findIndex((node) => node.name === "root")]);
    const rig = new SailorRig(root, measures, cockpitFor(seat), 0, seat === "crew");
    const boat = { ...makeBoat(), ...change };
    const helm = (boat.steer * 35 * Math.PI) / 180;
    const tillerTip = new Vector3(-Math.sin(helm) * TILLER_LEN, TILLER_Y, RUDDER_Z - Math.cos(helm) * TILLER_LEN);
    const sheetBlock = new Vector3(...STERN_SHEET.ratchet);
    for (let i = 0; i < seconds * 60; i++) rig.step(boat, i, tillerTip, sheetBlock);
    root.updateMatrixWorld(true);
    const at = (name: string) => new Vector3().setFromMatrixPosition(bones[json.nodes.findIndex((node) => node.name === name)].matrixWorld);
    return { rig, at };
  }

  it("sits close behind the thwart, the helm aft of it, with room between them wherever the weight is", () => {
    for (const fore of [-1, 0, 1]) {
      const crewZ = cockpitFor("crew")(fore).seatZ - fore * 0.24;
      const helmZ = cockpitFor("helm-two-up")(fore).seatZ - fore * 0.24;
      // Aft of the thwart's after edge by more than the depth of the hips, at the forward end of the cockpit.
      // (Forward of the thwart the centreboard case leaves nowhere to cross the boat: tests/crew-clearance.test.ts.)
      expect(crewZ).toBeGreaterThan(THWART_AFT_Z + 0.12);
      expect(crewZ).toBeLessThan(0.25);
      expect(helmZ - crewZ).toBeGreaterThan(0.38);
      // The helm no further forward than a single-hander's seat.
      expect(helmZ).toBeGreaterThanOrEqual(SEAT_Z);
    }
    // They cross the same floor, so the helm waits for the crew to cross first.
    expect(cockpitFor("helm-two-up")(0).follows).toBeGreaterThan(0.3);
    expect(cockpitFor("crew")(0).follows).toBeUndefined();
  });

  it("hikes out with the helm, on the same side, with hands on the knees", () => {
    const helm = pose("helm-two-up", { weight: -1 });
    const crew = pose("crew", { weight: -1 });
    expect(crew.rig.state.hike).toBeGreaterThan(0.95);
    expect(helm.rig.state.hike).toBeGreaterThan(0.95);
    expect(crew.rig.headTop.x).toBeLessThan(-0.8);
    expect(crew.at("pelvis").z).toBeLessThan(helm.at("pelvis").z - 0.38);
    // Hands in front of the hips, inboard of the gunwale: not reaching aft for a tiller or a sheet.
    for (const hand of ["hand_l", "hand_r"]) {
      expect(crew.at(hand).distanceTo(crew.at("pelvis"))).toBeLessThan(0.45);
      expect(crew.at(hand).z).toBeLessThan(helm.at("pelvis").z - 0.25);
    }
  });

  it("gets its head under the boom too, and never takes a broken pose", () => {
    const cockpit = cockpitFor("crew")(0);
    const under = pose("crew", { boom: -0.3 }, 1);
    expect(under.rig.headTop.y).toBeLessThan(cockpit.boomUnderY);
    const crossing = pose("crew", { weight: 0, boom: 0 }, 1);
    expect(crossing.rig.headTop.y).toBeLessThan(cockpit.boomUnderY);
    // Crossing, the head stays aft of the mast.
    expect(crossing.rig.headTop.z).toBeGreaterThan(MAST_Z + 0.03);
    for (const weight of [-1, -0.42, 0, 0.42, 1]) {
      for (const boom of [-1.2, -0.3, 0, 0.3, 1.2]) {
        for (const recover of [0, 1]) {
          const { rig, at } = pose("crew", { weight, boom, recover, heel: recover ? 50 : 0, tack: weight > 0 ? "starboard" : "port" }, 0.5);
          expect(Number.isFinite(rig.headTop.lengthSq())).toBe(true);
          for (const name of ["pelvis", "head", "hand_l", "hand_r", "foot_l", "foot_r"]) {
            expect(Number.isFinite(at(name).lengthSq())).toBe(true);
          }
        }
      }
    }
  });
});

describe("roster art direction", () => {
  it("gives every rival a sail, life jacket, hull and name colour as #rrggbb", () => {
    for (const boat of RIVALS as readonly FleetBoat[]) {
      for (const colour of [boat.livery.sail, boat.livery.lifeJacket, boat.livery.hull, boat.livery.nameColour]) {
        expect(colour).toMatch(/^#[0-9a-f]{6}$/);
      }
      // The name has to show on the hull it is painted on. It is display lettering some 12 cm high, so the
      // bar is lower than for body text; the palest pairing on the roster is orange on cream, 2.46 to 1.
      expect(contrast(boat.livery.nameColour, boat.livery.hull), boat.name).toBeGreaterThanOrEqual(2.4);
    }
  });
});

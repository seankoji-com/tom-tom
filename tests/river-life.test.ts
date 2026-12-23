// The home screen's boat sailing down the river, sailors who move with the boat under them, and waves breaking on hulls.
import { readFileSync } from "node:fs";
import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { createCruise, CRUISE_REACH, CRUISE_SPEED } from "../src/cruise";
import { parseEnvironment, type Manifest } from "../src/render/environment/data";
import { EXTENSION_LEN } from "../src/render/sabot/dims";
import { lookAround } from "../src/render/sabot/sailor-pose";
import { cockpitFor, type Seat } from "../src/render/sabot/sailor";
import { SailorRig } from "../src/render/sabot/sailor-rig";
import { Sway, SWAY_LIMIT, type DeckMotion } from "../src/render/sabot/sailor-sway";
import { createSlaps } from "../src/render/water/slap";
import { createChop, FOLD_GAIN } from "../src/render/water/surface";
import { createRace, stepRace, TICK } from "../src/sim/race";
import { gearPoints, measures, sheetFor, skeleton } from "./helpers/sailor-harness";

/** The boat as src/main.ts settles her for the home screen. */
function showcase() {
  const state = createRace({ assistance: "fun", freeWind: 11 });
  for (let i = 0; i < 120; i++) stepRace(state);
  return state;
}
const still: DeckMotion = { roll: 0, pitch: 0, height: 0, speed: 1 };

describe("the home screen's boat", () => {
  it("sails slowly on in water clear of the banks and moorings, and is put back only while faded out", () => {
    const manifest = JSON.parse(readFileSync("public/environment/lane-cove.json", "utf8")) as Manifest;
    const file = readFileSync("public/environment/lane-cove.bin");
    const river = parseEnvironment(manifest, file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
    const state = showcase();
    const cruise = createCruise(state);
    const { boat } = state;
    let returns = 0;
    // Two whole trips and more.
    for (let i = 0; i < (5 * CRUISE_REACH) / CRUISE_SPEED / TICK; i++) {
      const { x, z } = boat;
      const faded = cruise.ending;
      if (cruise.step()) {
        returns++;
        expect(faded).toBe(true);
        // Her wake came with her: four seconds of it, from just behind the transom.
        for (const point of boat.wake) expect(Math.hypot(point.x - boat.x, point.z - boat.z)).toBeLessThan(4 * CRUISE_SPEED + 2);
      } else expect(Math.hypot(boat.x - x, boat.z - z)).toBeCloseTo(CRUISE_SPEED * TICK, 6);
      if (i % 60) continue;
      for (const [dx, dz] of [[0, 0], [8, 0], [-8, 0], [0, 8], [0, -8]]) expect(river.ground(boat.x + dx, boat.z + dz)).toBeLessThan(-0.3);
      for (const yacht of manifest.yachts) expect(Math.hypot(yacht.x - boat.x, yacht.z - boat.z)).toBeGreaterThan(12);
      expect(Math.abs(boat.heel)).toBeLessThan(10);
      expect(boat.weight).toBeLessThan(-0.35);
    }
    expect(returns).toBe(2);
  });
});

describe("a sailor's momentum", () => {
  const run = (hertz: number, seconds: number, deck: (t: number) => DeckMotion) => {
    const sway = new Sway(0);
    const seen: { t: number; side: number; fore: number }[] = [];
    for (let i = 0; i <= seconds * hertz; i++) {
      const { side, fore } = sway.update(deck(i / hertz), i / hertz, i ? 1 / hertz : 0);
      seen.push({ t: i / hertz, side, fore });
    }
    return seen;
  };
  /** What the deck's movement adds to the idle wandering. */
  const moved = (hertz: number, seconds: number, deck: (t: number) => DeckMotion) => {
    const idle = run(hertz, seconds, () => still);
    return run(hertz, seconds, deck).map((s, i) => ({ t: s.t, side: s.side - idle[i].side, fore: s.fore - idle[i].fore }));
  };

  it("is left behind by a roll, swings past and settles", () => {
    const seen = moved(60, 9, (t) => ({ ...still, roll: t < 1 ? 0 : 0.1 }));
    const early = seen.filter((s) => s.t > 1 && s.t < 1.3).map((s) => s.side);
    expect(Math.min(...early)).toBeLessThan(-0.05);
    const later = seen.filter((s) => s.t > 1.3 && s.t < 5).map((s) => s.side);
    // Not a creep back to rest: the body comes back more than once.
    let turns = 0;
    for (let i = 2; i < later.length; i++) if ((later[i] - later[i - 1]) * (later[i - 1] - later[i - 2]) < 0) turns++;
    expect(turns).toBeGreaterThanOrEqual(2);
    expect(Math.abs(seen.at(-1)!.side)).toBeLessThan(0.01);
  });

  it("is thrown aft when the boat picks up speed", () => {
    const seen = moved(60, 3, (t) => ({ ...still, speed: t < 1 ? 1 : 1.5 }));
    expect(Math.max(...seen.map((s) => s.fore))).toBeGreaterThan(0.03);
  });

  it("feels the same at 30 and 120 frames a second and stays within a lean a child can hold", () => {
    const rough = (t: number): DeckMotion => ({
      roll: 0.3 * Math.sin(t * 5), pitch: 0.2 * Math.sin(t * 4), height: 0.2 * Math.sin(t * 6), speed: 2 + Math.sin(t * 3),
    });
    const slow = run(30, 8, rough), fast = run(120, 8, rough);
    slow.forEach((s, i) => {
      expect(Math.abs(s.side - fast[i * 4].side)).toBeLessThan(0.05);
      expect(Math.abs(s.side)).toBeLessThanOrEqual(SWAY_LIMIT);
      expect(Math.abs(s.fore)).toBeLessThanOrEqual(SWAY_LIMIT);
    });
  });

  it("looks about now and then, not every time", () => {
    const looks = Array.from({ length: 60 }, (_, i) => lookAround(i * 9 + 7));
    const about = looks.filter((l) => l !== null);
    expect(about.length).toBeGreaterThan(25);
    expect(about.length).toBeLessThan(55);
    expect(about.some((l) => l.turn > 0.5)).toBe(true);
    expect(about.some((l) => l.turn < -0.5)).toBe(true);
    expect(lookAround(1)).toBeNull();
  });
});

describe("sway laid over the sailor's pose", () => {
  for (const seat of ["helm", "helm-two-up", "crew"] as Seat[]) {
    it(`moves the ${seat}'s body, leaves the seat and hands where they belong, and never touches the next tick`, () => {
      const make = () => {
        const bones = skeleton();
        return { bones, rig: new SailorRig(bones.root, measures, cockpitFor(seat), 0, seat === "crew") };
      };
      const plain = make(), swayed = make();
      const state = showcase();
      const cruise = createCruise(state);
      const tip = new Vector3(), block = new Vector3();
      const sway = new Sway(0);
      const place = (m: ReturnType<typeof make>, joint: string) => new Vector3().setFromMatrixPosition(m.bones.joint(joint).matrixWorld);
      let headMoved = 0;
      let last: Vector3 | null = null;
      for (let i = 0; i < 20 / TICK; i++) {
        cruise.step();
        gearPoints(state.boat, tip, block, sheetFor(seat));
        plain.rig.step(state.boat, state.tick, tip, block);
        swayed.rig.step(state.boat, state.tick, tip, block);
        // The tick's own pose is the same, whatever was laid over the last.
        expect(swayed.rig.headTop.distanceTo(plain.rig.headTop)).toBeLessThan(1e-9);
        expect(swayed.rig.remember()).toEqual(plain.rig.remember());
        const t = i * TICK;
        const pose = sway.update({ roll: 0.09 * Math.sin(t * 2.4), pitch: 0.06 * Math.sin(t * 3.1), height: 0.06 * Math.sin(t * 2), speed: 1 }, t, TICK);
        swayed.rig.sway(pose, tip);
        const head = swayed.rig.headTop.clone();
        // Laid over twice, as when a display draws faster than the sim ticks, it is the same.
        swayed.rig.sway(pose, tip);
        expect(swayed.rig.headTop.distanceTo(head)).toBeLessThan(1e-9);
        plain.bones.root.updateMatrixWorld(true);
        swayed.bones.root.updateMatrixWorld(true);
        headMoved = Math.max(headMoved, head.distanceTo(plain.rig.headTop));
        if (last) expect(head.distanceTo(last)).toBeLessThan(0.03);
        last = head;
        for (const joint of ["pelvis", "foot_l", "foot_r"]) expect(place(swayed, joint).distanceTo(place(plain, joint))).toBeLessThan(1e-6);
        for (const side of ["l", "r"] as const) {
          expect(place(swayed, "hand_" + side).distanceTo(place(plain, "hand_" + side))).toBeLessThan(0.13);
          // The lines are drawn to the hands, so the hands must be where the rig says they are.
          const grip = new Vector3().fromArray(measures.hands[side].grip).applyMatrix4(swayed.bones.joint("hand_" + side).matrixWorld);
          const steers = seat === "crew" ? side === "r" : (side === "r") === swayed.rig.state.rightSteers > 0.5;
          expect(grip.distanceTo(steers ? swayed.rig.tillerHand : swayed.rig.sheetHand)).toBeLessThan(0.002);
        }
        if (seat !== "crew") expect(swayed.rig.tillerHand.distanceTo(tip)).toBeLessThanOrEqual(EXTENSION_LEN + 1e-6);
      }
      expect(headMoved).toBeGreaterThan(0.05);
      expect(headMoved).toBeLessThan(0.2);
    });
  }
});

describe("the slope a hull rides", () => {
  it("agrees with the height of the water at the hull's ends and sides", () => {
    const chop = createChop("high");
    chop.setWind(30, 11);
    let off = 0, size = 0;
    for (let i = 0; i < 400; i++) {
      const time = i * 0.37, x = 5 + i * 0.11, z = -8, heading = i * 7;
      chop.centre.set(x, 2, -z);
      const a = (heading * Math.PI) / 180, fx = Math.sin(a), fz = Math.cos(a);
      const height = (fore: number, side: number) => chop.heightAt(x + fx * fore + fz * side, z + fz * fore - fx * side, time);
      const slope = chop.slopeAt(x, z, heading, time);
      const fore = (height(0.9, 0) - height(-0.9, 0)) / 1.8, side = height(0, 0.5) - height(0, -0.5);
      off += (slope.fore - fore) ** 2 + (slope.side - side) ** 2;
      size += fore ** 2 + side ** 2;
    }
    // The crests' sharpening is left out, so not exact; a wrong sign or axis would put this well past 1.
    expect(Math.sqrt(off / size)).toBeLessThan(0.45);
  });
});

describe("waves breaking on a hull", () => {
  const watch = (wind: number, seconds: number, from = 30) => {
    const chop = createChop("high");
    chop.setWind(from, wind);
    const slaps = createSlaps(chop.heightAt);
    const state = showcase();
    const cruise = createCruise(state);
    const seen: { strength: number; weather: number }[] = [];
    for (let i = 0; i < seconds / TICK; i++) {
      cruise.step();
      const { boat } = state;
      chop.centre.set(boat.x, 2, -boat.z);
      for (const slap of slaps.update([boat], boat.x, -boat.z, i * TICK, TICK)) {
        // The way the wind comes from, along the way the spray is thrown.
        const bearing = (from * Math.PI) / 180;
        seen.push({ strength: slap.strength, weather: slap.out.x * Math.sin(bearing) + slap.out.z * Math.cos(bearing) });
      }
    }
    return { seen, slaps, boat: state.boat };
  };

  it("happens every second or two in a breeze, on the weather side, and not in a calm", () => {
    const { seen } = watch(11, 60);
    console.log(`${seen.length} waves broke on the hull in a minute, mean strength ${(seen.reduce((s, x) => s + x.strength, 0) / seen.length).toFixed(2)}`);
    expect(seen.length).toBeGreaterThan(10);
    expect(seen.length).toBeLessThan(60);
    for (const { strength, weather } of seen) {
      expect(weather).toBeGreaterThan(0.5);
      expect(strength).toBeGreaterThan(0);
      expect(strength).toBeLessThanOrEqual(1);
    }
    expect(watch(1, 30).seen).toHaveLength(0);
  });

  it("leaves foam that stays in the water and fades, and breaks nothing on a hull held still or capsized", () => {
    const { slaps, boat } = watch(11, 60);
    const showing = () => slaps.patches.filter((patch) => patch.z > 0).map((patch) => ({ x: patch.x, y: patch.y, z: patch.z }));
    const before = showing();
    expect(before.length).toBeGreaterThan(0);
    expect(slaps.update([boat], boat.x, -boat.z, 60, 0)).toHaveLength(0);
    // Over she goes: no new bursts, whatever the waves do, and the foam already down fades where it lies.
    boat.recover = 1;
    slaps.update([boat], boat.x, -boat.z, 60.05, 0.05);
    showing().forEach((patch) => {
      const was = before.find((b) => b.x === patch.x && b.y === patch.y)!;
      expect(patch.z).toBeLessThan(was.z);
    });
    for (let i = 0; i < 20 / TICK; i++) expect(slaps.update([boat], boat.x, -boat.z, 60.05 + i * TICK, TICK)).toHaveLength(0);
    expect(showing()).toHaveLength(0);
  });

  it("is not set off by a tack, a jump, a righting or a boat coming back into view", () => {
    // Water a hand higher on the port side and to the east, and quite still: nothing ever climbs a hull.
    const slaps = createSlaps((x) => (x < 0 ? 0.2 * Math.min(1, -x) : x > 50 ? 0.2 * (x - 100) : 0));
    const { boat } = showcase();
    Object.assign(boat, { x: 0, z: 0, heading: 0, from: 45, recover: 0 });
    let time = 0;
    const see = (camera = 0) => slaps.update([boat], camera, 0, (time += TICK), TICK).length;
    expect(see() + see()).toBe(0);
    boat.from = 315; // tacked: the weather side is now the high one
    expect(see() + see()).toBe(0);
    boat.from = 45;
    expect(see()).toBe(0);
    boat.recover = 1;
    see();
    boat.recover = 0;
    boat.from = 315;
    expect(see() + see()).toBe(0);
    boat.from = 45;
    see(500); // out of sight
    boat.from = 315;
    expect(see() + see()).toBe(0);
    boat.from = 45;
    see();
    boat.x = 100; // put somewhere else
    expect(see(100) + see(100)).toBe(0);
  });
});

describe("whitecaps", () => {
  it("cover about as much of the river at low quality as at high", () => {
    // How far the crests bunch the surface together, as the vertex shader works it out (vFold), over open water.
    const cover = (quality: "high" | "low") => {
      const gain = FOLD_GAIN[quality];
      const chop = createChop(quality);
      chop.setWind(30, 9);
      let breaking = 0;
      const points = 40000;
      for (let n = 0; n < points; n++) {
        const x = (n % 200) * 1.37, z = Math.floor(n / 200) * 1.91;
        let xx = 1, xz = 0, zz = 1;
        chop.vectors.forEach((wave, i) => {
          const k = Math.hypot(wave.x, wave.y), dx = wave.x / k, dz = wave.y / k;
          const pinch = 0.68 * wave.z * k * Math.sin(wave.x * x + wave.y * z + chop.phases[i]);
          xx -= pinch * dx * dx; xz -= pinch * dx * dz; zz -= pinch * dz * dz;
        });
        if (gain * (1 - (xx * zz - xz * xz)) > 0.28) breaking++;
      }
      return breaking / points;
    };
    const high = cover("high"), low = cover("low");
    expect(high).toBeGreaterThan(0.005);
    expect(low / high).toBeGreaterThan(0.5);
    expect(low / high).toBeLessThan(1.6);
  });
});

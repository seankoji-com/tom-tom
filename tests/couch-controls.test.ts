import { describe, expect, it } from "vitest";
import { makeBoat, sheetForWind, SPRINT } from "../src/sim/boat";
import { difference } from "../src/sim/math";
import {
  boatInput, COUCH_CODES, DEFAULT_ASSISTS, IDLE, KEY_LAYOUTS, keyIntent, PAD, PadNav, padIntent, type PadSnapshot,
} from "../src/couch/controls";
import { assignControl, controlChoices, defaultSetup, parseSetup, serialiseSetup } from "../src/couch/app";
import { FLEET } from "../src/sim/fleet";

const pad = (buttons: Record<number, number> = {}, axes: number[] = [0, 0, 0, 0]): PadSnapshot => {
  const list = Array(17).fill(0);
  for (const [index, value] of Object.entries(buttons)) list[Number(index)] = value;
  return { axes, buttons: list };
};
const OFF = { trim: false, hike: false, helm: false };

describe("keyboard halves", () => {
  it("map each half to its own player without overlap", () => {
    const left = new Set(Object.values(KEY_LAYOUTS["keys-left"]).flat());
    const right = new Set(Object.values(KEY_LAYOUTS["keys-right"]).flat());
    for (const code of left) expect(right.has(code)).toBe(false);
    const held = new Set(["KeyD", "KeyW", "KeyQ", "ArrowLeft"]);
    expect(keyIntent(KEY_LAYOUTS["keys-left"], held)).toEqual({ turn: 1, helm: null, sheet: -1, lean: -1, centre: false });
    expect(keyIntent(KEY_LAYOUTS["keys-right"], held)).toMatchObject({ turn: -1, sheet: 0, lean: 0 });
    expect(COUCH_CODES.has("Period")).toBe(true);
    expect(COUCH_CODES.has("KeyR")).toBe(false);
  });
});

describe("gamepads", () => {
  it("steer with the stick, sheet with the triggers and hike with the bumpers", () => {
    expect(padIntent(pad())).toEqual(IDLE);
    const intent = padIntent(pad({ [PAD.rt]: 1, [PAD.rb]: 1 }, [-1, 0, 0, 0]));
    expect(intent.helm).toBeCloseTo(-1);
    expect(intent.sheet).toBeCloseTo(-1);
    expect(intent.lean).toBe(1);
    expect(padIntent(pad({ [PAD.lt]: 0.5 })).sheet).toBeGreaterThan(0.3);
    expect(padIntent(pad({}, [0.1, 0, 0, 0])).helm).toBeNull();
    expect(padIntent(pad({ [PAD.left]: 1 })).turn).toBe(-1);
  });

  it("turn held directions into one move, then repeats, and A/B/Start into single presses", () => {
    const nav = new PadNav();
    expect(nav.update(pad({ [PAD.down]: 1, [PAD.a]: 1 }), 0)).toMatchObject({ move: "down", confirm: true });
    expect(nav.update(pad({ [PAD.down]: 1, [PAD.a]: 1 }), 0.1)).toMatchObject({ move: null, confirm: false });
    expect(nav.update(pad({ [PAD.down]: 1 }), 0.5).move).toBe("down");
    expect(nav.update(pad({}, [0, -0.9, 0, 0]), 0.55).move).toBe("up");
    expect(nav.update(pad({ [PAD.start]: 1 }), 0.6).start).toBe(true);
    expect(nav.update(pad({ [PAD.b]: 1 }), 0.7).back).toBe(true);
  });
});

describe("assists", () => {
  const boat = () => {
    const b = makeBoat(null, SPRINT);
    b.heading = 120;
    b.from = 30;
    return b;
  };

  it("trims the sheet toward the wind only when the player leaves it alone", () => {
    const b = boat();
    b.sheet = 0;
    const target = sheetForWind(Math.abs(difference(b.from, b.heading)));
    expect(target).toBeGreaterThan(0.1);
    expect(boatInput(b, IDLE, DEFAULT_ASSISTS).sheet).toBe(1);
    expect(boatInput(b, { ...IDLE, sheet: -1 }, DEFAULT_ASSISTS).sheet).toBe(-1);
    expect(boatInput(b, IDLE, OFF).sheet).toBe(0);
  });

  it("centres the rudder when released only with the helm assist, and follows a stick either way", () => {
    const b = boat();
    b.steer = 0.6;
    expect(boatInput(b, IDLE, DEFAULT_ASSISTS).turn).toBeLessThan(0);
    expect(boatInput(b, IDLE, OFF).turn).toBe(0);
    expect(boatInput(b, { ...IDLE, helm: 1 }, OFF).turn).toBeGreaterThan(0);
    expect(boatInput(b, { ...IDLE, helm: 0.6 / 0.92 }, OFF).turn).toBeCloseTo(0);
  });

  it("hikes to the flattest seat when heeled, and leaves the player's own lean alone", () => {
    const b = boat();
    b.windHeel = 30;
    b.heel = 30;
    expect(boatInput(b, IDLE, DEFAULT_ASSISTS).lean).toBe(-1);
    expect(boatInput(b, { ...IDLE, lean: 1 }, DEFAULT_ASSISTS).lean).toBe(1);
    expect(boatInput(b, IDLE, OFF)).toMatchObject({ lean: 0, fore: 0 });
  });
});

describe("setup", () => {
  it("swaps controls rather than letting both racers share one, except in a time trial", () => {
    const setup = defaultSetup();
    assignControl(setup, 0, "keys-right");
    expect(setup.players.map((p) => p.control)).toEqual(["keys-right", "keys-left"]);
    assignControl(setup, 1, "pad-0");
    expect(setup.players[1].control).toBe("pad-0");
    setup.mode = "trial";
    assignControl(setup, 0, "pad-0");
    expect(setup.players.map((p) => p.control)).toEqual(["pad-0", "pad-0"]);
    expect(controlChoices([0, 2])).toEqual(["keys-left", "keys-right", "pad-0", "pad-2"]);
  });

  it("round-trips through storage, forgetting pads and ignoring junk", () => {
    const setup = defaultSetup();
    setup.mode = "best3";
    setup.courseId = "lap";
    setup.gusts = false;
    setup.players[1].fleet = FLEET[3];
    setup.players[0].control = "pad-1";
    setup.players[1].assists.trim = false;
    const back = parseSetup(serialiseSetup(setup));
    expect(back.mode).toBe("best3");
    expect(back.courseId).toBe("lap");
    expect(back.gusts).toBe(false);
    expect(back.players[1].fleet).toBe(FLEET[3]);
    expect(back.players[0].control).toBe("keys-left");
    expect(back.players[1].assists).toEqual({ trim: false, hike: true, helm: true });
    expect(parseSetup("{bad")).toEqual(defaultSetup());
    expect(parseSetup(JSON.stringify({ mode: "x", courseId: "moon", players: [null, 3] }))).toEqual(defaultSetup());
  });
});

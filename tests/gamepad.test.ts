import { describe, expect, it, vi } from "vitest";
import {
  ACTIONS, axis, BTN, createGamepad, DEFAULT_BINDINGS, DEFAULT_SETTINGS, Duty, Haptics, Keys, NO_SEAT, pickNeighbour, playRumble,
  promptsFor, rebind, REMAPPABLE, sanitiseSettings, seatFromStick, SteerLoop, steerTarget, STORAGE_KEY, trigger,
  type Box, type PadLike, type PadSettings,
} from "../src/gamepad";
import { gustComing } from "../src/audio/mix";
import type { InputSink } from "../src/input";
import { fleetInput } from "../src/sim/pilot";
import { applyEvent, createRace, LIVE_PHYSICS, runScript, stepRace, type InputEvent, type Key, type RaceState } from "../src/sim/race";

// ---------------------------------------------------------------- fakes

type FakePad = PadLike & { axes: number[]; buttons: { pressed: boolean; value: number }[]; effects: object[]; pulses: number[] };
function makePad(index = 0, id = "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)"): FakePad {
  const effects: object[] = [], pulses: number[] = [];
  return {
    id, index, connected: true, mapping: "standard", axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    effects, pulses,
    vibrationActuator: { playEffect: async (_type: string, params: object) => { effects.push(params); return "complete"; } },
  };
}
const press = (pad: FakePad, ...buttons: number[]) => buttons.forEach((b) => { pad.buttons[b] = { pressed: true, value: 1 }; });
const release = (pad: FakePad, ...buttons: number[]) => buttons.forEach((b) => { pad.buttons[b] = { pressed: false, value: 0 }; });
const pull = (pad: FakePad, button: number, value: number) => { pad.buttons[button] = { pressed: value > 0.5, value }; };

/** The few DOM members the controller touches, for the parts that are not under test. */
class FakeEl extends EventTarget {
  id = ""; hidden = false; disabled = false; open = false; type = ""; value = ""; min = ""; max = ""; step = ""; selectedIndex = 0;
  options: unknown[] = []; autofocus = false; clicks = 0; kids: FakeEl[] = [];
  readonly tagName: string;
  constructor(tag: string, public rect: Box, readonly doc: FakeDoc) { super(); this.tagName = tag.toUpperCase(); }
  getBoundingClientRect() { return { ...this.rect, width: this.rect.right - this.rect.left, height: this.rect.bottom - this.rect.top }; }
  click() { this.clicks++; this.dispatchEvent(new Event("click")); }
  focus() { this.doc.activeElement = this; }
  closest(selector: string) { return selector === "[hidden]" && this.hidden ? this : null; }
  hasAttribute(name: string) { return name === "autofocus" && this.autofocus; }
  scrollIntoView() {}
  querySelectorAll() { return this.kids; }
  close() { this.open = false; }
}
class FakeDoc extends EventTarget {
  hidden = false; activeElement: FakeEl | null = null;
  classes = new Set<string>();
  byId = new Map<string, FakeEl>();
  dialogs: FakeEl[] = [];
  body = { classList: { contains: (c: string) => this.classes.has(c), add: (c: string) => this.classes.add(c), remove: (c: string) => this.classes.delete(c) } };
  getElementById(id: string) { return this.byId.get(id) ?? null; }
  querySelectorAll(selector: string) { return selector === "dialog[open]" ? this.dialogs.filter((d) => d.open) : []; }
  el(tag: string, rect: Box, id = "") { const e = new FakeEl(tag, rect, this); e.id = id; if (id) this.byId.set(id, e); return e; }
}
const box = (left: number, top: number, w = 100, h = 40): Box => ({ left, top, right: left + w, bottom: top + h });

/** A race, a sink that feeds the sim the way main does (events apply at their stamped tick), and a controller. */
function rig(options: { active?: () => boolean; settings?: Partial<PadSettings>; race?: RaceState } = {}) {
  let race = options.race ?? createRace();
  const log: InputEvent[] = [];
  const queue: InputEvent[] = [];
  const restart = vi.fn();
  const pause = vi.fn();
  const sink: InputSink = { tick: () => race.tick, push: (e) => { log.push(e); queue.push(e); }, restart };
  const doc = new FakeDoc();
  const win = new EventTarget();
  const store = new Map<string, string>();
  if (options.settings) store.set(STORAGE_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, ...options.settings }));
  const pad = makePad();
  let pads: (PadLike | null)[] = [pad];
  const frames: ((t: number) => void)[] = [];
  const pad0 = { sailing: true };
  const ctl = createGamepad(sink, () => race, pause, options.active ?? (() => pad0.sailing), {
    doc: doc as unknown as Document,
    win: win as unknown as Window,
    pads: () => pads,
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, v); } },
    raf: (cb) => { frames.push(cb); },
  });
  let now = 1000;
  const applyDue = () => {
    while (queue.length && queue[0].tick <= race.tick) applyEvent(race, queue.shift()!);
  };
  return {
    get race() { return race; }, set race(next: RaceState) { race = next; queue.length = 0; },
    log, queue, restart, pause, sink, doc, win, pad, ctl, store, frames, state: pad0,
    setPads(next: (PadLike | null)[]) { pads = next; },
    /** One display frame: the pad is read, then `ticks` sim ticks run. */
    frame(ticks = 1) {
      now += 16;
      ctl.poll(now);
      for (let i = 0; i < ticks; i++) { applyDue(); stepRace(race); }
    },
    run(frames: number, ticks = 1) { for (let i = 0; i < frames; i++) this.frame(ticks); },
    /** The first poll meets the pad; actions start on the next. */
    connect() { now += 16; ctl.poll(now); },
    get now() { return now; },
    set now(v: number) { now = v; },
    held(): Key[] { return [...ctl.keys.held]; },
    keysOf(type: "down" | "up", key: Key) { return log.filter((e) => e.type === type && "key" in e && e.key === key); },
  };
}

// ---------------------------------------------------------------- stick and trigger maths

describe("stick maths", () => {
  it("removes the dead zone and stretches the rest to full travel", () => {
    expect(axis(0.1, 0.15)).toBe(0);
    expect(axis(-0.15, 0.15)).toBe(0);
    expect(axis(0.95, 0.15)).toBe(1);
    expect(axis(-1, 0.15)).toBe(-1);
    expect(axis(0.55, 0.15)).toBeCloseTo(0.5, 5);
    expect(axis(Number.NaN, 0.15)).toBe(0);
  });

  it("asks for a rudder angle from the left stick, finer near the middle, and nothing in the dead zone", () => {
    const s = { deadzone: 0.15, sensitivity: 1 };
    expect(steerTarget(0.12, s)).toBeNull();
    expect(steerTarget(1, s)).toBe(1);
    expect(steerTarget(-1, s)).toBe(-1);
    const half = steerTarget(0.55, s)!;
    expect(half).toBeGreaterThan(0.3);
    expect(half).toBeLessThan(0.5);
    // Sensitivity scales the angle and cannot ask for more than full rudder.
    expect(steerTarget(0.55, { ...s, sensitivity: 1.5 })!).toBeCloseTo(half * 1.5, 5);
    expect(steerTarget(1, { ...s, sensitivity: 0.5 })).toBe(0.5);
    expect(steerTarget(0.9, { ...s, sensitivity: 1.5 })).toBe(1);
    // A larger dead zone ignores more of the stick.
    expect(steerTarget(0.3, { ...s, deadzone: 0.4 })).toBeNull();
  });

  it("reads triggers as analogue 0 … 1, with a digital fallback", () => {
    expect(trigger(undefined)).toBe(0);
    expect(trigger({ pressed: false, value: 0.04 })).toBe(0);
    expect(trigger({ pressed: false, value: 1 })).toBe(1);
    expect(trigger({ pressed: false, value: 0.5 })).toBeCloseTo(0.5, 1);
    expect(trigger({ pressed: true, value: 0 })).toBe(1);
  });

  it("maps the right stick to the nine seats", () => {
    const dead = 0.15;
    const at = (deg: number, m = 1) => seatFromStick(Math.cos(deg * Math.PI / 180) * m, Math.sin(deg * Math.PI / 180) * m, dead);
    // Browser y is down: 270° is up the screen, which is forward in the boat.
    const seats: [number, number, number][] = [
      [0, 1, 0], [45, 1, -1], [90, 0, -1], [135, -1, -1], [180, -1, 0], [225, -1, 1], [270, 0, 1], [315, 1, 1],
    ];
    for (const [deg, lean, fore] of seats) expect(at(deg), `${deg}°`).toMatchObject({ lean, fore, active: true });
    // A push that is nearly straight up is straight up, not forward and across.
    expect(at(270 + 15)).toMatchObject({ lean: 0, fore: 1 });
    expect(at(0, 0.2)).toEqual(NO_SEAT);
    expect(seatFromStick(0, 0, dead)).toEqual(NO_SEAT);
  });

  it("makes it firmer to leave the middle seat than to stay out of it", () => {
    const dead = 0.15;
    const soft = 0.5; // past the 0.35 stay threshold once out, short of the 0.5 entry threshold
    expect(seatFromStick(soft, 0, dead).active).toBe(false);
    const out = seatFromStick(1, 0, dead);
    expect(seatFromStick(soft, 0, dead, out).active).toBe(true);
    expect(seatFromStick(0.2, 0, dead, out).active).toBe(false);
  });
});

describe("settings", () => {
  it("clamps stored numbers and falls back for junk", () => {
    const s = sanitiseSettings({ sensitivity: 9, deadzone: -3, vibration: "loud", autoCentre: "yes", prompts: "sometimes" });
    expect(s.sensitivity).toBe(1.5);
    expect(s.deadzone).toBe(0.05);
    expect(s.vibration).toBe(DEFAULT_SETTINGS.vibration);
    expect(s.autoCentre).toBe(true);
    expect(s.prompts).toBe("brief");
    expect(sanitiseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitiseSettings("junk")).toEqual(DEFAULT_SETTINGS);
  });

  it("repairs a stored layout: no reserved, shared or unknown buttons", () => {
    const s = sanitiseSettings({ bindings: { centre: BTN.RT, board: BTN.A, feel: BTN.A, viewLeft: 99, viewRight: "x", overhead: BTN.MENU } });
    const used = ACTIONS.map((a) => s.bindings[a]);
    expect(new Set(used).size).toBe(ACTIONS.length);
    for (const b of used) expect(REMAPPABLE).toContain(b);
    // The first claim on a button keeps it.
    expect(s.bindings.board).toBe(BTN.A);
  });

  it("swaps two actions when one takes the other's button, and ignores reserved buttons", () => {
    const next = rebind(DEFAULT_BINDINGS, "board", BTN.A);
    expect(next.board).toBe(BTN.A);
    expect(next.centre).toBe(DEFAULT_BINDINGS.board);
    expect(rebind(DEFAULT_BINDINGS, "board", BTN.RT)).toEqual(DEFAULT_BINDINGS);
    expect(rebind(DEFAULT_BINDINGS, "board", BTN.MENU)).toEqual(DEFAULT_BINDINGS);
    expect(rebind(DEFAULT_BINDINGS, "board", BTN.UP)).toEqual(DEFAULT_BINDINGS);
    const moved = rebind(DEFAULT_BINDINGS, "board", BTN.R3);
    expect(moved.board).toBe(BTN.R3);
    expect(new Set(Object.values(moved)).size).toBe(ACTIONS.length);
  });

  it("loads saved settings and saves changes", () => {
    const r = rig({ settings: { sensitivity: 0.8, vibration: 0.2 } });
    expect(r.ctl.settings.sensitivity).toBe(0.8);
    expect(r.ctl.settings.vibration).toBe(0.2);
    const broken = rig();
    broken.store.set(STORAGE_KEY, "{nope");
    expect(createGamepad(broken.sink, () => broken.race, broken.pause, () => true, {
      doc: broken.doc as unknown as Document, win: broken.win as unknown as Window, pads: () => [],
      storage: { getItem: (k) => broken.store.get(k) ?? null, setItem: () => {} }, raf: () => {},
    }).settings).toEqual(DEFAULT_SETTINGS);
  });
});

// ---------------------------------------------------------------- the rudder loop against the real sim

describe("steering the rudder with an analogue stick", () => {
  const settle = (stick: number, ticksPerPoll: number, frames = 120) => {
    const r = rig();
    r.connect();
    r.pad.axes[0] = stick;
    r.run(frames, ticksPerPoll);
    return r;
  };

  for (const ticks of [1, 2, 3]) {
    it(`holds the rudder at the stick's angle polling every ${ticks} tick(s)`, () => {
      for (const stick of [0.35, 0.6, -0.5, -0.85, 1, -1]) {
        const target = steerTarget(stick, DEFAULT_SETTINGS)!;
        const r = settle(stick, ticks);
        expect(Math.abs(r.race.boat.steer - target), `stick ${stick}`).toBeLessThan(0.02 + 1.9 / 60 * ticks);
      }
    });
  }

  it("straightens the rudder when the stick is let go", () => {
    const r = settle(0.9, 1, 60);
    expect(r.race.boat.steer).toBeGreaterThan(0.5);
    r.pad.axes[0] = 0;
    r.run(4);
    expect(r.race.boat.steer).toBe(0);
    expect(r.held()).toEqual([]);
    expect(r.keysOf("down", "c")).toHaveLength(1);
    expect(r.keysOf("up", "c")).toHaveLength(1);
  });

  it("keeps the angle on release when auto-centre is off, like the arrow keys", () => {
    const r = rig({ settings: { autoCentre: false } });
    r.connect();
    r.pad.axes[0] = 0.9;
    r.run(60);
    const held = r.race.boat.steer;
    r.pad.axes[0] = 0;
    r.run(30);
    expect(r.race.boat.steer).toBeCloseTo(held, 5);
    expect(r.keysOf("down", "c")).toHaveLength(0);
  });

  it("reverses without waiting when the stick is thrown across", () => {
    const r = settle(1, 1, 60);
    expect(r.race.boat.steer).toBe(1);
    r.pad.axes[0] = -1;
    r.run(70);
    expect(r.race.boat.steer).toBe(-1);
  });

  it("does not chatter around its target", () => {
    const r = settle(0.5, 1, 100);
    const before = r.log.length;
    r.run(120);
    expect(r.log.length - before).toBeLessThanOrEqual(2);
  });

  it("holds the rudder on the centre key while it is held, whatever the stick says", () => {
    const r = rig();
    r.connect();
    press(r.pad, BTN.A);
    r.pad.axes[0] = 1;
    r.run(30);
    expect(r.race.boat.steer).toBe(0);
    expect(r.held()).toEqual(["c"]);
    release(r.pad, BTN.A);
    r.run(30);
    expect(r.race.boat.steer).toBeGreaterThan(0.5);
  });

  it("makes the same events for the same pad input, and a replay of them sails the same race", () => {
    const script = (r: ReturnType<typeof rig>) => {
      r.connect();
      for (let f = 0; f < 600; f++) {
        r.pad.axes[0] = Math.sin(f / 40) * 0.9;
        r.pad.axes[2] = f > 200 && f < 330 ? 0.9 : 0;
        pull(r.pad, BTN.RT, f % 150 < 70 ? 0.6 : 0);
        r.frame(f % 7 === 0 ? 2 : 1);
      }
    };
    const a = rig(), b = rig();
    script(a); script(b);
    expect(a.log).toEqual(b.log);
    expect(a.log.length).toBeGreaterThan(20);
    const replay = runScript(a.log, a.race.tick);
    expect(replay.boat.steer).toBeCloseTo(a.race.boat.steer, 10);
    expect(replay.boat.heading).toBeCloseTo(a.race.boat.heading, 10);
    expect(replay.boat.x).toBeCloseTo(a.race.boat.x, 10);
    expect(replay.boat.z).toBeCloseTo(a.race.boat.z, 10);
  });

  it("is a pure closed loop: presses toward the target and lets go within a step", () => {
    const loop = new SteerLoop();
    expect(loop.update(0.5, 0, 1, true)).toEqual({ dir: 1, centre: false });
    expect(loop.update(0.5, 0.49, 1, true).dir).toBe(0);
    expect(loop.update(null, 0.5, 1, true)).toEqual({ dir: 0, centre: true });
    expect(loop.update(null, 0, 1, true)).toEqual({ dir: 0, centre: false });
  });
});

// ---------------------------------------------------------------- sheet, weight, buttons

describe("sheet, weight and buttons", () => {
  const downTicks = (r: ReturnType<typeof rig>, key: Key, from: number, to: number) => {
    let on = false, count = 0, at = 0;
    for (const e of r.log) {
      if (!("key" in e) || e.key !== key) continue;
      if (e.tick > at && on) count += Math.min(e.tick, to) - Math.max(at, from);
      on = e.type === "down";
      at = e.tick;
    }
    if (on) count += to - Math.max(at, from);
    return count;
  };

  it("pulls the sheet in with RT and eases it with LT, in proportion to the pull", () => {
    const full = rig();
    full.connect();
    pull(full.pad, BTN.RT, 1);
    full.run(60);
    expect(full.held()).toEqual(["ArrowUp"]);
    expect(full.keysOf("down", "ArrowUp")).toHaveLength(1);

    const half = rig();
    half.connect();
    pull(half.pad, BTN.RT, 0.5);
    half.run(120);
    const share = downTicks(half, "ArrowUp", 0, half.race.tick) / half.race.tick;
    expect(share).toBeGreaterThan(0.4);
    expect(share).toBeLessThan(0.6);

    const ease = rig();
    ease.connect();
    pull(ease.pad, BTN.LT, 1);
    ease.run(10);
    expect(ease.held()).toEqual(["ArrowDown"]);
    release(ease.pad, BTN.LT);
    ease.run(3);
    expect(ease.held()).toEqual([]);
  });

  it("lets two pulled triggers cancel, and the harder pull win by the difference", () => {
    const r = rig();
    r.connect();
    pull(r.pad, BTN.RT, 1); pull(r.pad, BTN.LT, 1);
    r.run(30);
    expect(r.held()).toEqual([]);
    pull(r.pad, BTN.LT, 0.3);
    r.run(100);
    expect(r.held().includes("ArrowDown")).toBe(false);
    expect(r.keysOf("down", "ArrowUp").length).toBeGreaterThan(5);
  });

  it("sits the sailor in the seat the right stick points at, and back to the middle on release", () => {
    const r = rig();
    r.connect();
    r.pad.axes[2] = 1; r.pad.axes[3] = -1;
    r.frame();
    expect(r.held().sort()).toEqual(["d", "w"]);
    r.pad.axes[2] = -1; r.pad.axes[3] = 0;
    r.frame();
    expect(r.held()).toEqual(["a"]);
    r.pad.axes[2] = 0; r.pad.axes[3] = 1;
    r.frame();
    expect(r.held()).toEqual(["s"]);
    r.pad.axes[3] = 0;
    r.frame();
    expect(r.held()).toEqual([]);
  });

  it("toggles the board, flips feel mode and the lesson view, and turns the camera with held shoulder buttons", () => {
    const r = rig();
    const feel = r.doc.el("button", box(0, 0), "feel-toggle");
    const view = r.doc.el("button", box(0, 0), "view-toggle");
    r.connect();
    press(r.pad, BTN.X);
    r.frame();
    expect(r.log.filter((e) => e.type === "board")).toHaveLength(1);
    r.run(5);
    expect(r.log.filter((e) => e.type === "board")).toHaveLength(1);
    release(r.pad, BTN.X);
    press(r.pad, BTN.Y);
    r.frame();
    expect(feel.clicks).toBe(1);
    release(r.pad, BTN.Y);
    press(r.pad, BTN.B);
    r.frame();
    expect(view.clicks).toBe(1);
    release(r.pad, BTN.B);
    press(r.pad, BTN.LB);
    r.frame();
    expect(r.held()).toEqual(["q"]);
    release(r.pad, BTN.LB);
    press(r.pad, BTN.RB);
    r.frame();
    expect(r.held()).toEqual(["e"]);
    release(r.pad, BTN.RB);
    r.frame();
    expect(r.held()).toEqual([]);
  });

  it("follows a changed layout", () => {
    const r = rig();
    r.ctl.settings.bindings = rebind(r.ctl.settings.bindings, "board", BTN.R3);
    r.connect();
    press(r.pad, BTN.X);
    r.frame();
    expect(r.log.filter((e) => e.type === "board")).toHaveLength(0);
    release(r.pad, BTN.X);
    press(r.pad, BTN.R3);
    r.frame();
    expect(r.log.filter((e) => e.type === "board")).toHaveLength(1);
  });

  it("works the wind lab's strength keys with the d-pad, only in the wind lab", () => {
    const r = rig();
    r.connect();
    press(r.pad, BTN.UP);
    r.frame();
    expect(r.held()).toEqual([]);
    r.doc.classes.add("wind-lab");
    r.frame();
    expect(r.held()).toEqual(["x"]);
    release(r.pad, BTN.UP);
    press(r.pad, BTN.DOWN);
    r.frame();
    expect(r.held()).toEqual(["z"]);
  });

  it("pauses with Menu, letting go of the keys first", () => {
    const r = rig();
    r.connect();
    r.pad.axes[0] = 1;
    r.run(10);
    expect(r.held()).toEqual(["ArrowRight"]);
    press(r.pad, BTN.MENU);
    r.frame();
    expect(r.pause).toHaveBeenCalledTimes(1);
    expect(r.held()).toEqual([]);
    expect(r.keysOf("up", "ArrowRight")).toHaveLength(1);
  });

  it("restarts only after Back is held for most of a second", () => {
    const r = rig();
    r.connect();
    press(r.pad, BTN.VIEW);
    r.frame();
    r.now += 500;
    r.frame();
    expect(r.restart).not.toHaveBeenCalled();
    release(r.pad, BTN.VIEW);
    r.frame();
    press(r.pad, BTN.VIEW);
    r.frame();
    r.now += 900;
    r.frame();
    expect(r.restart).toHaveBeenCalledTimes(1);
    r.now += 900;
    r.frame();
    expect(r.restart).toHaveBeenCalledTimes(1);
  });

  it("answers the lesson's prediction card with X, Y and B instead of sailing", () => {
    const r = rig();
    const a = r.doc.el("button", box(0, 0), "predict-a");
    const b = r.doc.el("button", box(0, 0), "predict-b");
    const skip = r.doc.el("button", box(0, 0), "predict-skip");
    const card = r.doc.el("div", box(0, 0), "predict");
    card.hidden = true;
    r.connect();
    press(r.pad, BTN.X);
    r.frame();
    expect([a.clicks, r.log.filter((e) => e.type === "board").length]).toEqual([0, 1]);
    release(r.pad, BTN.X);
    r.frame();
    card.hidden = false;
    press(r.pad, BTN.X);
    r.frame();
    release(r.pad, BTN.X); r.frame(); press(r.pad, BTN.Y);
    r.frame();
    release(r.pad, BTN.Y); r.frame(); press(r.pad, BTN.B);
    r.frame();
    expect([a.clicks, b.clicks, skip.clicks]).toEqual([1, 1, 1]);
    expect(r.log.filter((e) => e.type === "board")).toHaveLength(1);
  });

  it("ignores the press that woke the controller", () => {
    const r = rig();
    press(r.pad, BTN.X, BTN.A);
    r.connect();
    r.frame();
    expect(r.log).toEqual([]);
  });

  it("does not sail a finished boat", () => {
    const r = rig();
    r.connect();
    r.pad.axes[0] = 1;
    r.run(10);
    expect(r.held()).toEqual(["ArrowRight"]);
    r.race.boat.finished = true;
    r.frame();
    expect(r.held()).toEqual([]);
  });

  it("holds nothing back-to-front: keys are down-then-up events stamped with the current tick", () => {
    const keys = new Keys({ tick: () => 42, push: (e) => { sent.push(e); }, restart() {} });
    const sent: InputEvent[] = [];
    keys.set(new Set<Key>(["a", "w"]));
    keys.set(new Set<Key>(["w", "d"]));
    expect(sent).toEqual([
      { tick: 42, type: "down", key: "a" }, { tick: 42, type: "down", key: "w" },
      { tick: 42, type: "up", key: "a" }, { tick: 42, type: "down", key: "d" },
    ]);
    keys.forget();
    keys.releaseAll();
    expect(sent).toHaveLength(4);
  });

  it("spreads a duty cycle evenly", () => {
    for (const want of [0.1, 0.25, 0.5, 0.8, 1]) {
      const duty = new Duty();
      let on = 0;
      for (let i = 0; i < 1000; i++) on += Number(duty.update(want, 1));
      expect(on / 1000).toBeCloseTo(want, 1);
    }
    const duty = new Duty();
    expect(duty.update(0, 1)).toBe(false);
    expect(duty.update(1, 0)).toBe(false);
  });
});

// ---------------------------------------------------------------- safety

describe("losing the pad safely", () => {
  it("lets go, centres the rudder and pauses when the pad drops out mid-turn", () => {
    const r = rig();
    r.connect();
    r.pad.axes[0] = 1; pull(r.pad, BTN.RT, 1); r.pad.axes[2] = 1;
    r.run(30);
    expect(r.race.boat.steer).toBeGreaterThan(0.5);
    expect(r.held().length).toBeGreaterThan(2);
    r.setPads([]);
    r.frame();
    expect(r.held()).toEqual([]);
    expect(r.pause).toHaveBeenCalledTimes(1);
    expect(r.race.boat.steer).toBe(0);
    r.run(10);
    expect(r.race.boat.steer).toBe(0);
    expect(r.race.held.size).toBe(0);
    expect(r.pause).toHaveBeenCalledTimes(1);
  });

  it("stays quiet when an unused pad is unplugged", () => {
    const r = rig();
    r.connect();
    r.run(3);
    r.now += 20000;
    r.setPads([]);
    r.frame();
    expect(r.pause).not.toHaveBeenCalled();
    expect(r.log).toEqual([]);
  });

  it("lets go of everything when the window loses focus", () => {
    const r = rig();
    r.ctl.start();
    r.connect();
    r.pad.axes[0] = 1; r.pad.axes[3] = -1;
    r.run(10);
    expect(r.held().length).toBe(2);
    r.win.dispatchEvent(new Event("blur"));
    expect(r.held()).toEqual([]);
    expect(r.keysOf("up", "ArrowRight")).toHaveLength(1);
    r.ctl.dispose();
  });

  it("lets go when the tab is hidden", () => {
    const r = rig();
    r.ctl.start();
    r.connect();
    pull(r.pad, BTN.LT, 1);
    r.run(5);
    expect(r.held()).toEqual(["ArrowDown"]);
    r.doc.hidden = true;
    r.doc.dispatchEvent(new Event("visibilitychange"));
    expect(r.held()).toEqual([]);
    r.ctl.dispose();
  });

  it("lets go of the helm when sailing stops, and picks it up again when it resumes", () => {
    const r = rig();
    r.connect();
    r.pad.axes[0] = 1;
    r.run(20);
    r.state.sailing = false;
    r.frame();
    expect(r.held()).toEqual([]);
    r.run(10);
    expect(r.log.filter((e) => e.type === "down" && "key" in e && e.key === "ArrowRight")).toHaveLength(1);
    r.state.sailing = true;
    r.race.held.clear();
    r.frame();
    expect(r.held()).toEqual(["ArrowRight"]);
  });

  it("starts clean when a new race replaces the old one", () => {
    const r = rig();
    r.connect();
    r.pad.axes[2] = 1;
    r.run(10);
    expect(r.held()).toEqual(["d"]);
    expect(r.race.held.has("d")).toBe(true);
    // Main replaces the race: the new sim holds nothing, so the stick still held over has to press again.
    r.race = createRace();
    expect(r.race.held.size).toBe(0);
    r.frame();
    expect(r.held()).toEqual(["d"]);
    expect(r.keysOf("down", "d")).toHaveLength(2);
    r.frame();
    expect(r.race.held.has("d")).toBe(true);
  });

  it("yields completely while the couch game is playing", () => {
    const r = rig();
    r.connect();
    r.pad.axes[0] = 1; pull(r.pad, BTN.RT, 1);
    r.run(10);
    expect(r.held().length).toBe(2);
    const before = r.log.length;
    r.doc.classes.add("couch-playing");
    r.frame();
    expect(r.held()).toEqual([]);
    const afterRelease = r.log.length;
    expect(afterRelease).toBeGreaterThan(before);
    press(r.pad, BTN.X, BTN.A, BTN.MENU, BTN.VIEW);
    r.pad.axes[1] = 1; r.pad.axes[2] = 1;
    r.run(60);
    expect(r.log.length).toBe(afterRelease);
    expect(r.pause).not.toHaveBeenCalled();
    expect(r.restart).not.toHaveBeenCalled();
    expect(r.pad.effects).toEqual([]);
    // And it takes the controls back, with no phantom button presses, when the couch game ends.
    r.doc.classes.delete("couch-playing");
    r.frame();
    expect(r.log.filter((e) => e.type === "board")).toHaveLength(0);
    expect(r.pause).not.toHaveBeenCalled();
  });

  it("stops any rumble the moment the couch game starts", () => {
    const r = rig();
    const reset = vi.fn(async () => "ok");
    (r.pad.vibrationActuator as { reset?: () => Promise<unknown> }).reset = reset;
    r.connect();
    r.frame();
    r.doc.classes.add("couch-playing");
    r.frame();
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("follows the pad that is being used when two are connected", () => {
    const r = rig();
    const second = makePad(1, "Second pad");
    r.setPads([r.pad, second]);
    r.connect();
    r.run(2);
    second.axes[0] = 1;
    r.run(10);
    expect(r.held()).toEqual(["ArrowRight"]);
    expect(r.race.boat.steer).toBeGreaterThan(0.1);
  });

  it("loops only while a pad is connected", () => {
    const r = rig();
    r.ctl.start();
    expect(r.frames).toHaveLength(1);
    r.frames.shift()!(100);
    expect(r.frames).toHaveLength(1);
    r.setPads([]);
    r.frames.shift()!(116);
    expect(r.frames).toHaveLength(0);
    r.setPads([r.pad]);
    r.win.dispatchEvent(new Event("gamepadconnected"));
    expect(r.frames).toHaveLength(1);
    r.ctl.dispose();
    r.frames.shift()!(200);
    expect(r.frames).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- haptics

describe("rumble for real events", () => {
  const warm = (state = createRace()) => {
    const h = new Haptics();
    expect(h.observe(state, 0)).toEqual([]);
    return { h, state };
  };
  const advance = (state: RaceState, ticks = 1) => { state.tick += ticks; };
  const kinds = (h: Haptics, state: RaceState, now = 0) => h.observe(state, now).map((r) => r.kind);

  it("rumbles on a hull impact and on a buoy, harder for a harder knock", () => {
    const { h, state } = warm();
    advance(state);
    state.boat.impact = { tick: state.tick, strength: 1, normal: { x: 1, z: 0 } };
    const hard = h.observe(state, 0)[0];
    expect(hard.kind).toBe("hull");
    expect(kinds(h, state)).toEqual([]);
    advance(state);
    state.boat.impact = { tick: state.tick, strength: 0.38, normal: { x: 1, z: 0 } };
    const soft = h.observe(state, 0)[0];
    expect(soft.strong).toBeLessThan(hard.strong);
    advance(state);
    state.boat.impact = { tick: state.tick, strength: 0.7, normal: { x: 1, z: 0 }, buoy: 2 };
    expect(kinds(h, state)).toEqual(["buoy"]);
  });

  it("rumbles for a capsize and the righting", () => {
    const { h, state } = warm();
    advance(state);
    state.boat.recover = 3;
    expect(kinds(h, state)).toEqual(["capsize"]);
    advance(state);
    state.boat.recover = 1;
    expect(kinds(h, state)).toEqual([]);
    advance(state);
    state.boat.recover = 0;
    expect(kinds(h, state)).toEqual(["righted"]);
  });

  it("rumbles once for a gybe when free sail trims the event log", () => {
    const { h, state } = warm();
    while (state.log.length < 64) state.log.push({ tick: state.tick, text: "Sailing" });
    kinds(h, state);
    state.log.push({ tick: state.tick, text: "Gybe!", signal: "gybe", gybeBoat: 0 });
    state.log.splice(0, 32);
    expect(kinds(h, state)).toEqual(["gybe"]);
    expect(kinds(h, state)).toEqual([]);
  });

  it("rumbles for Tom Tom's gybes and protests, the start signals and the finish, not for rivals", () => {
    const { h, state } = warm();
    advance(state);
    state.log.push({ tick: state.tick, text: "Gybe!", signal: "gybe", gybeBoat: 1 });
    expect(kinds(h, state)).toEqual([]);
    state.log.push({ tick: state.tick, text: "Gybe!", signal: "gybe", gybeBoat: 0 });
    state.log.push({ tick: state.tick, text: "Crash", signal: "crash-gybe", gybeBoat: 0 });
    expect(kinds(h, state)).toEqual(["gybe", "crash-gybe"]);
    state.log.push({ tick: state.tick, text: "Protest!", protest: { boat: 1, rule: 10 } });
    expect(kinds(h, state)).toEqual([]);
    state.log.push({ tick: state.tick, text: "Protest!", protest: { boat: 0, rule: 10 } });
    expect(kinds(h, state)).toEqual(["protest"]);
    for (const signal of ["warning", "preparatory", "one-minute"] as const) state.log.push({ tick: state.tick, text: signal, signal });
    state.log.push({ tick: state.tick, text: "Go!", signal: "start" }, { tick: state.tick, text: "X", signal: "recall" });
    expect(kinds(h, state)).toEqual(["signal", "signal", "signal", "start", "recall"]);
    state.boat.finished = true;
    expect(kinds(h, state)).toEqual(["finish"]);
    expect(kinds(h, state)).toEqual([]);
  });

  it("rumbles when the boat crosses the ferry's wash, gently if it was clean", () => {
    const { h, state } = warm();
    advance(state);
    state.washFeedback = { clean: true, until: 5 };
    expect(h.observe(state, 0)[0]).toMatchObject({ kind: "wash-clean" });
    state.washFeedback = { clean: false, until: 9 };
    expect(h.observe(state, 0)[0]).toMatchObject({ kind: "wash-rough" });
    expect(kinds(h, state)).toEqual([]);
  });

  it("rumbles for a tack and a rounding by their signal, however they are worded", () => {
    const { h, state } = warm();
    advance(state);
    state.log.push({ tick: state.tick, text: "Over she goes", signal: "tack" }, { tick: state.tick, text: "Well done", signal: "mark" });
    expect(kinds(h, state)).toEqual(["tack", "mark"]);
    expect(kinds(h, state)).toEqual([]);
  });

  it("gets that signal from the sim when the sailor tacks", () => {
    const state = createRace({ freeWind: 9, assistance: "club", physics: 6 });
    const step = () => { stepRace(state); };
    for (let i = 0; i < 60; i++) step();
    Object.assign(state.boat, { heading: state.boat.from + 55, speed: 2, tack: "port" });
    const h = new Haptics();
    h.observe(state, 0);
    applyEvent(state, { tick: state.tick, type: "down", key: "ArrowLeft" });
    const felt: string[] = [];
    for (let i = 0; i < 240 && !felt.includes("tack"); i++) { step(); felt.push(...kinds(h, state, i * 16)); }
    expect(felt).toContain("tack");
  });

  it("gets it from the sim at each mark of a race that is not a club race, and of one that is", () => {
    for (const startMode of ["learn", "club"] as const) {
      const state = createRace({ assistance: "club", physics: LIVE_PHYSICS, startMode });
      const h = new Haptics();
      h.observe(state, 0);
      let rounded = 0, felt = 0;
      for (let i = 0; i < 200 * 60 && rounded < 2; i++) {
        const { turn } = fleetInput(state, 0), leg = state.boat.leg;
        for (const [key, want] of [["ArrowLeft", turn < -0.3], ["ArrowRight", turn > 0.3]] as const) {
          if (want !== state.held.has(key)) applyEvent(state, { tick: state.tick, type: want ? "down" : "up", key });
        }
        stepRace(state);
        if (state.boat.leg > leg) rounded++;
        felt += kinds(h, state, i * 16).filter(kind => kind === "mark").length;
      }
      expect(rounded, startMode).toBe(2);
      expect(felt, startMode).toBe(2);
    }
  }, 20_000);

  it("rumbles once as a gust comes down on her", () => {
    const { h, state } = warm(createRace({ freeWind: 9, assistance: "expert", physics: 6 }));
    state.gusts = createRace().gusts;
    while (gustComing(state) < 0.085 && state.tick < 60 * 3600) state.tick += 30;
    expect(gustComing(state)).toBeGreaterThan(0.08);
    expect(kinds(h, state)).toContain("gust");
    advance(state);
    expect(kinds(h, state)).not.toContain("gust");
  });

  it("flutters while the sail luffs, only while the sim runs, and not too often", () => {
    const { h, state } = warm();
    state.boat.trimState = "flapping";
    state.boat.speed = 1.2;
    advance(state);
    expect(kinds(h, state, 1000)).toEqual(["flap"]);
    advance(state);
    expect(kinds(h, state, 1100)).toEqual([]);
    advance(state);
    expect(kinds(h, state, 1400)).toEqual(["flap"]);
    // Paused: the tick does not move.
    expect(kinds(h, state, 2000)).toEqual([]);
    advance(state);
    state.boat.trimState = "drawing";
    expect(kinds(h, state, 2500)).toEqual([]);
  });

  it("does not replay old events when a new race starts", () => {
    const old = createRace();
    old.boat.impact = { tick: 50, strength: 1, normal: { x: 0, z: 1 } };
    old.log.push({ tick: 10, text: "Go!", signal: "start" });
    old.tick = 100;
    const h = new Haptics();
    expect(h.observe(old, 0)).toEqual([]);
    const fresh = createRace();
    fresh.boat.impact = { tick: 3, strength: 1, normal: { x: 0, z: 1 } };
    expect(h.observe(fresh, 0)).toEqual([]);
    advance(fresh, 10);
    fresh.boat.impact = { tick: fresh.tick, strength: 1, normal: { x: 0, z: 1 } };
    expect(kinds(h, fresh)).toEqual(["hull"]);
  });

  it("plays rumble through the dual-rumble actuator scaled by the vibration setting", async () => {
    const pad = makePad();
    expect(playRumble(pad, { kind: "t", strong: 1, weak: 0.5, ms: 200 }, 0.5)).toBe(true);
    expect(pad.effects).toEqual([{ startDelay: 0, duration: 200, weakMagnitude: 0.25, strongMagnitude: 0.5 }]);
    expect(playRumble(pad, { kind: "t", strong: 1, weak: 1, ms: 200 }, 0)).toBe(false);
    expect(playRumble(pad, { kind: "t", strong: 0, weak: 0, ms: 200 }, 1)).toBe(false);
    expect(pad.effects).toHaveLength(1);
  });

  it("falls back to the older single-motor pulse, and survives pads that cannot rumble or that fail", () => {
    const pad = makePad();
    pad.vibrationActuator = null;
    const pulse = vi.fn(async () => true);
    pad.hapticActuators = [{ pulse }];
    expect(playRumble(pad, { kind: "t", strong: 0.4, weak: 0.9, ms: 120 }, 1)).toBe(true);
    expect(pulse).toHaveBeenCalledWith(0.9, 120);
    const mute = makePad();
    mute.vibrationActuator = null;
    expect(playRumble(mute, { kind: "t", strong: 1, weak: 1, ms: 50 }, 1)).toBe(false);
    const broken = makePad();
    broken.vibrationActuator = { playEffect: () => { throw new Error("gone"); } };
    expect(playRumble(broken, { kind: "t", strong: 1, weak: 1, ms: 50 }, 1)).toBe(false);
    const rejecting = makePad();
    rejecting.vibrationActuator = { playEffect: () => Promise.reject(new Error("busy")) };
    expect(playRumble(rejecting, { kind: "t", strong: 1, weak: 1, ms: 50 }, 1)).toBe(true);
  });

  it("rumbles the pad in use when something happens, honours the setting, and lets a big rumble finish", () => {
    const r = rig();
    r.connect();
    r.frame();
    r.race.boat.impact = { tick: r.race.tick, strength: 1, normal: { x: 1, z: 0 } };
    r.frame();
    expect(r.pad.effects).toHaveLength(1);
    // A flutter does not cut across a capsize.
    r.race.boat.recover = 4;
    r.frame();
    expect(r.pad.effects).toHaveLength(2);
    r.race.boat.trimState = "flapping";
    r.race.boat.speed = 1;
    r.race.boat.recover = 4;
    r.run(5);
    expect(r.pad.effects).toHaveLength(2);

    const quiet = rig({ settings: { vibration: 0 } });
    quiet.connect();
    quiet.frame();
    quiet.race.boat.impact = { tick: quiet.race.tick, strength: 1, normal: { x: 1, z: 0 } };
    quiet.frame();
    expect(quiet.pad.effects).toEqual([]);
  });
});

// ---------------------------------------------------------------- menus

describe("pad-only menus", () => {
  const dialogRig = () => {
    const r = rig({ active: () => false });
    const dialog = r.doc.el("dialog", box(0, 0, 400, 400), "options");
    dialog.open = true;
    const first = r.doc.el("button", box(10, 10), "first");
    const right = r.doc.el("button", box(210, 10), "right");
    const below = r.doc.el("button", box(10, 100), "below");
    const slider = r.doc.el("input", box(10, 200, 300), "volume");
    Object.assign(slider, { type: "range", min: "0", max: "1", step: "0.05", value: "0.5" });
    const select = r.doc.el("select", box(10, 300, 300), "speed");
    select.options = [1, 2, 3];
    dialog.kids = [first, right, below, slider, select];
    r.doc.dialogs.push(dialog);
    const resume = r.doc.el("button", box(0, 0), "resume");
    return { r, dialog, first, right, below, slider, select, resume };
  };
  const tap = (r: ReturnType<typeof rig>, ...buttons: number[]) => {
    press(r.pad, ...buttons); r.frame(0); release(r.pad, ...buttons); r.frame(0);
  };

  it("focuses the first control of a menu that has just opened, honouring autofocus", () => {
    const { r, first, below } = dialogRig();
    r.connect();
    r.frame();
    expect(r.doc.activeElement).toBe(first);
    expect(r.doc.classes.has("pad-nav")).toBe(true);
    const again = dialogRig();
    again.below.autofocus = true;
    again.r.connect();
    again.r.frame();
    expect(again.r.doc.activeElement).toBe(again.below);
    expect(below).toBeDefined();
  });

  it("moves the focus with the d-pad and left stick by where controls are, and presses with A", () => {
    const { r, first, right, below, slider } = dialogRig();
    r.connect();
    r.frame();
    tap(r, BTN.RIGHT);
    expect(r.doc.activeElement).toBe(right);
    tap(r, BTN.LEFT);
    expect(r.doc.activeElement).toBe(first);
    tap(r, BTN.DOWN);
    expect(r.doc.activeElement).toBe(below);
    r.pad.axes[1] = 1;
    r.frame(0);
    expect(r.doc.activeElement).toBe(slider);
    r.pad.axes[1] = 0;
    r.frame(0);
    tap(r, BTN.UP);
    expect(r.doc.activeElement).toBe(below);
    tap(r, BTN.A);
    expect(below.clicks).toBe(1);
  });

  it("repeats a held direction after a short wait", () => {
    const { r, slider, select } = dialogRig();
    r.connect();
    r.frame();
    slider.focus();
    r.pad.axes[1] = 1;
    r.frame(0);
    expect(r.doc.activeElement).toBe(select);
    r.pad.axes[1] = -1;
    r.frame(0);
    r.pad.axes[1] = 1;
    r.frame(0);
    expect(r.doc.activeElement).toBe(select);
    // Held down on the last control: nothing further to reach.
    r.now += 500;
    r.frame(0);
    expect(r.doc.activeElement).toBe(select);
  });

  it("nudges a slider and a select with left and right", () => {
    const { r, slider, select } = dialogRig();
    const seen: string[] = [];
    slider.addEventListener("input", () => seen.push("input"));
    slider.addEventListener("change", () => seen.push("change"));
    r.connect();
    r.frame();
    slider.focus();
    tap(r, BTN.RIGHT);
    expect(Number(slider.value)).toBeCloseTo(0.55, 5);
    tap(r, BTN.LEFT); tap(r, BTN.LEFT);
    expect(Number(slider.value)).toBeCloseTo(0.45, 5);
    expect(seen).toEqual(["input", "change", "input", "change", "input", "change"]);
    select.focus();
    tap(r, BTN.RIGHT);
    expect(select.selectedIndex).toBe(1);
    tap(r, BTN.RIGHT); tap(r, BTN.RIGHT);
    expect(select.selectedIndex).toBe(2);
    tap(r, BTN.LEFT);
    expect(select.selectedIndex).toBe(1);
  });

  it("backs out of a dialog with B, through its own cancel handler when it has one", () => {
    const { r, dialog } = dialogRig();
    r.connect();
    r.frame();
    tap(r, BTN.B);
    expect(dialog.open).toBe(false);

    const guarded = dialogRig();
    const cancelled = vi.fn((e: Event) => e.preventDefault());
    guarded.dialog.addEventListener("cancel", cancelled);
    guarded.r.connect();
    guarded.r.frame();
    tap(guarded.r, BTN.B);
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(guarded.dialog.open).toBe(true);
  });

  it("lets a dialog's own arrow-key handling claim a direction first (the boat chooser)", () => {
    const { r, dialog, first, right } = dialogRig();
    const keys: string[] = [];
    dialog.addEventListener("keydown", (e) => { keys.push((e as Event & { key: string }).key); e.preventDefault(); });
    r.connect();
    r.frame();
    tap(r, BTN.RIGHT);
    tap(r, BTN.DOWN);
    expect(keys).toEqual(["ArrowRight", "ArrowDown"]);
    expect(r.doc.activeElement).toBe(first);
    expect(right.clicks).toBe(0);
  });

  it("does not let its arrow keys reach the keyboard controls", () => {
    const { r } = dialogRig();
    let reached = 0;
    r.win.addEventListener("keydown", () => { reached++; });
    r.connect();
    r.frame();
    tap(r, BTN.RIGHT);
    expect(reached).toBe(0);
  });

  it("closes the pause card with Menu, and sends no sailing events while a dialog is open", () => {
    const { r, resume } = dialogRig();
    r.connect();
    r.frame();
    r.pad.axes[0] = 1;
    press(r.pad, BTN.X);
    r.frame();
    release(r.pad, BTN.X);
    tap(r, BTN.MENU);
    expect(resume.clicks).toBe(1);
    expect(r.log.filter((e) => e.type === "board")).toHaveLength(0);
    expect(r.pause).not.toHaveBeenCalled();
  });

  it("does not click a button just because the pad was woken with A", () => {
    const { r, first } = dialogRig();
    press(r.pad, BTN.A);
    r.connect();
    r.frame();
    expect(first.clicks).toBe(0);
  });

  it("skips controls that are hidden, disabled or have no size", () => {
    const { r, dialog, first, right, below, slider } = dialogRig();
    right.hidden = true;
    below.disabled = true;
    const ghost = r.doc.el("button", box(10, 60, 0, 0));
    dialog.kids.push(ghost);
    r.connect();
    r.frame();
    tap(r, BTN.RIGHT);
    expect(r.doc.activeElement).not.toBe(right);
    first.focus();
    tap(r, BTN.DOWN);
    expect(r.doc.activeElement).toBe(slider);
    expect(ghost.clicks + below.clicks + right.clicks).toBe(0);
  });

  it("drives the title screen: Menu opens settings; it has no Back", () => {
    const r = rig({ active: () => false });
    r.doc.classes.add("docked");
    const dock = r.doc.el("main", box(0, 0, 800, 600), "dock");
    const sail = r.doc.el("button", box(10, 10), "sail");
    const ladder = r.doc.el("button", box(10, 80), "ladder-open");
    dock.kids = [sail, ladder];
    r.doc.el("div", box(0, 0), "tools").kids = [];
    r.connect();
    r.frame();
    expect(r.doc.activeElement).toBe(sail);
    tap(r, BTN.DOWN);
    expect(r.doc.activeElement).toBe(ladder);
    tap(r, BTN.A);
    expect(ladder.clicks).toBe(1);
    tap(r, BTN.B);
    expect(r.pause).not.toHaveBeenCalled();
    tap(r, BTN.MENU);
    expect(r.pause).toHaveBeenCalledTimes(1);
  });

  it("drives the finish card and the replay: play, skip, camera", () => {
    const r = rig({ active: () => false });
    const result = r.doc.el("div", box(0, 0, 800, 600), "result");
    const again = r.doc.el("button", box(10, 10), "again");
    const watch = r.doc.el("button", box(10, 80), "watch");
    result.kids = [again, watch];
    r.connect();
    r.frame();
    tap(r, BTN.DOWN);
    tap(r, BTN.A);
    expect(watch.clicks).toBe(1);
    result.hidden = true;

    const review = r.doc.el("section", box(0, 0, 800, 600), "review");
    const play = r.doc.el("button", box(10, 500), "play");
    const scrub = r.doc.el("input", box(10, 540, 500), "scrub");
    Object.assign(scrub, { type: "range", min: "0", max: "2000", step: "1", value: "400" });
    const camera = r.doc.el("select", box(10, 580, 100), "review-camera");
    camera.options = ["chase", "orbit"];
    review.kids = [play, scrub, camera];
    const inputs: string[] = [];
    scrub.addEventListener("input", () => inputs.push(scrub.value));
    r.frame();
    tap(r, BTN.X);
    expect(play.clicks).toBe(1);
    tap(r, BTN.RB);
    expect(scrub.value).toBe("700");
    tap(r, BTN.LB); tap(r, BTN.LB);
    expect(scrub.value).toBe("100");
    tap(r, BTN.LB); tap(r, BTN.LB);
    expect(scrub.value).toBe("0");
    expect(inputs.length).toBe(5);
    tap(r, BTN.Y);
    expect(camera.selectedIndex).toBe(1);
    tap(r, BTN.Y);
    expect(camera.selectedIndex).toBe(0);
    // The scrubber takes bigger strides than one tick when nudged directly.
    scrub.focus();
    tap(r, BTN.RIGHT);
    expect(Number(scrub.value)).toBeGreaterThanOrEqual(60);
    tap(r, BTN.MENU);
    expect(r.pause).toHaveBeenCalledTimes(1);
  });

  it("lets go of the helm when a dialog opens over the sailing", () => {
    const r = rig();
    r.connect();
    r.pad.axes[0] = 1;
    r.run(10);
    expect(r.held()).toEqual(["ArrowRight"]);
    const dialog = r.doc.el("dialog", box(0, 0, 100, 100), "options");
    dialog.open = true;
    r.doc.dialogs.push(dialog);
    r.frame();
    expect(r.held()).toEqual([]);
  });

  const remapRig = () => {
    const r = rig({ active: () => false });
    const dialog = r.doc.el("dialog", box(0, 0, 400, 400), "options");
    dialog.open = true;
    r.doc.dialogs.push(dialog);
    r.connect();
    r.frame();
    return r;
  };

  it("can remap a button from the controller alone, swapping with whatever held it, and saves the layout", () => {
    const r = remapRig();
    // A is still down from choosing the menu entry: that press is not the answer.
    press(r.pad, BTN.A);
    r.frame(0);
    r.ctl.remap("board");
    expect(r.ctl.listening).toBe("board");
    r.frame(0);
    expect(r.ctl.listening).toBe("board");
    release(r.pad, BTN.A);
    r.frame(0);
    press(r.pad, BTN.Y);
    r.frame(0);
    expect(r.ctl.listening).toBeNull();
    expect(r.ctl.settings.bindings.board).toBe(BTN.Y);
    expect(r.ctl.settings.bindings.feel).toBe(BTN.X);
    expect(JSON.parse(r.store.get(STORAGE_KEY)!).bindings.board).toBe(BTN.Y);
    // The menu did not also act on the button that was chosen.
    expect(r.doc.activeElement).toBeNull();
  });

  it("ignores buttons that belong to the sheet and the menus while listening, and cancels with Menu or by waiting", () => {
    const r = remapRig();
    r.ctl.remap("centre");
    for (const b of [BTN.RT, BTN.LT, BTN.UP, BTN.LEFT]) { press(r.pad, b); r.frame(0); release(r.pad, b); r.frame(0); }
    expect(r.ctl.listening).toBe("centre");
    expect(r.ctl.settings.bindings).toEqual(DEFAULT_BINDINGS);
    press(r.pad, BTN.MENU);
    r.frame(0);
    expect(r.ctl.listening).toBeNull();
    release(r.pad, BTN.MENU);
    r.frame(0);
    r.ctl.remap("centre");
    r.now += 6000;
    r.frame(0);
    expect(r.ctl.listening).toBeNull();
    expect(r.ctl.settings.bindings).toEqual(DEFAULT_BINDINGS);
    expect(r.store.get(STORAGE_KEY)).toBeUndefined();
  });
});

// ---------------------------------------------------------------- navigation geometry and prompts

describe("spatial navigation", () => {
  const grid: Box[] = [
    box(0, 0), box(200, 0), // 0 1
    box(0, 100), box(200, 100), // 2 3
    box(0, 300, 400), // 4 (wide)
  ];
  it("picks the nearest control in each direction", () => {
    expect(pickNeighbour(grid, 0, "right")).toBe(1);
    expect(pickNeighbour(grid, 0, "down")).toBe(2);
    expect(pickNeighbour(grid, 3, "left")).toBe(2);
    expect(pickNeighbour(grid, 3, "up")).toBe(1);
    expect(pickNeighbour(grid, 3, "down")).toBe(4);
    // From a wide control, the one nearest its middle.
    expect(pickNeighbour(grid, 4, "up")).toBe(3);
  });
  it("still reaches a control far off to one side when nothing is in line, such as a corner gear", () => {
    const boxes = [box(20, 300), box(1000, 10, 40, 40)];
    expect(pickNeighbour(boxes, 0, "right")).toBe(1);
    expect(pickNeighbour(boxes, 0, "up")).toBe(1);
    expect(pickNeighbour(boxes, 1, "left")).toBe(0);
    expect(pickNeighbour(boxes, 0, "left")).toBe(-1);
  });
  it("finds nothing past the edge", () => {
    expect(pickNeighbour(grid, 0, "left")).toBe(-1);
    expect(pickNeighbour(grid, 0, "up")).toBe(-1);
    expect(pickNeighbour(grid, 4, "down")).toBe(-1);
    expect(pickNeighbour(grid, 9, "down")).toBe(-1);
  });
  it("prefers a control in line over a nearer one that is off to the side", () => {
    const boxes = [box(0, 0), box(150, 50, 100, 40), box(0, 140)];
    expect(pickNeighbour(boxes, 0, "down")).toBe(2);
  });
});

describe("prompts", () => {
  it("say what the buttons do, following the layout", () => {
    const sail = promptsFor("sail", DEFAULT_SETTINGS);
    expect(sail.map((p) => p.glyph)).toContain("LS");
    expect(sail.find((p) => p.text === "Centre helm")?.glyph).toBe("A");
    const custom = { ...DEFAULT_SETTINGS, bindings: rebind(DEFAULT_BINDINGS, "centre", BTN.R3) };
    expect(promptsFor("sail", custom).find((p) => p.text === "Centre helm")?.glyph).toBe("RS");
  });
  it("change with the screen", () => {
    expect(promptsFor("dialog", DEFAULT_SETTINGS).map((p) => p.text)).toEqual(["Move", "Choose", "Back"]);
    expect(promptsFor("sail", DEFAULT_SETTINGS, true).map((p) => p.glyph)).toEqual(["X", "Y", "B"]);
    expect(promptsFor("review", DEFAULT_SETTINGS).some((p) => p.text === "Play or pause")).toBe(true);
    expect(promptsFor("dock", DEFAULT_SETTINGS).some((p) => p.text === "Settings")).toBe(true);
    expect(promptsFor("idle", DEFAULT_SETTINGS)).toEqual([]);
    expect(promptsFor("yield", DEFAULT_SETTINGS)).toEqual([]);
  });
});

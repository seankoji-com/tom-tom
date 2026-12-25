// Xbox-style browser Gamepad support, end to end.
//
// Sailing: the left stick sets the rudder angle (a closed loop over the sim's ←/→ keys, so every change is still a
// tick-stamped key event and a recorded race replays exactly), the triggers work the mainsheet (RT in, LT ease; pulse
// width scales with the pull), the right stick picks one of the nine weight seats (WASD), and buttons give centre,
// board, view, feel mode, pause and restart. Menus, dialogs, the replay and the lessons' prediction card can be driven
// by the pad alone. Everything is released when the pad drops out, the page loses focus, or the couch game takes over.
import { gustComing } from "./audio/mix";
import { TICK, type InputEvent, type Key, type RaceState } from "./sim/race";
import type { InputSink } from "./input";
import "./gamepad.css";

/** Standard-mapping button indices (the Xbox layout). */
export const BTN = {
  A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, L3: 10, R3: 11,
  UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15, GUIDE: 16,
} as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// ---------------------------------------------------------------- settings

export type Action = "centre" | "board" | "feel" | "viewLeft" | "viewRight" | "overhead" | "restart";
export const ACTIONS: readonly Action[] = ["centre", "board", "feel", "viewLeft", "viewRight", "overhead", "restart"];
export const ACTION_LABELS: Record<Action, string> = {
  centre: "Centre the helm", board: "Raise or lower the board", feel: "Feel mode", viewLeft: "Look to port (hold)",
  viewRight: "Look to starboard (hold)", overhead: "View from above (lessons)", restart: "Restart (hold)",
};
/** Triggers belong to the sheet, Menu is always pause, and the d-pad and Guide button belong to the menus. */
export const REMAPPABLE: readonly number[] = [BTN.A, BTN.B, BTN.X, BTN.Y, BTN.LB, BTN.RB, BTN.VIEW, BTN.L3, BTN.R3];
export type PromptMode = "brief" | "always" | "off";
export interface PadSettings {
  /** Rudder angle for a full stick push, 0.5 … 1.5 (above 1 reaches full rudder before the stick is fully over). */
  sensitivity: number;
  /** Stick dead zone, 0.05 … 0.4. */
  deadzone: number;
  /** Rumble strength, 0 (off) … 1. */
  vibration: number;
  /** Straighten the rudder when the stick is let go, as the keyboard's Space does. */
  autoCentre: boolean;
  prompts: PromptMode;
  bindings: Record<Action, number>;
}
export const DEFAULT_BINDINGS: Readonly<Record<Action, number>> = {
  centre: BTN.A, board: BTN.X, feel: BTN.Y, viewLeft: BTN.LB, viewRight: BTN.RB, overhead: BTN.B, restart: BTN.VIEW,
};
export const DEFAULT_SETTINGS: Readonly<PadSettings> = {
  sensitivity: 1, deadzone: 0.15, vibration: 0.7, autoCentre: true, prompts: "brief", bindings: { ...DEFAULT_BINDINGS },
};
export const STORAGE_KEY = "tom-tom-gamepad";

const num = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : fallback;

/** Anything read back from storage is untrusted: clamp the numbers and repair the layout (no shared or reserved buttons). */
export function sanitiseSettings(raw: unknown): PadSettings {
  const given = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const bindings = { ...DEFAULT_BINDINGS };
  const saved = given.bindings && typeof given.bindings === "object" ? given.bindings as Record<string, unknown> : {};
  const used = new Set<number>();
  for (const action of ACTIONS) {
    const want = saved[action];
    const ok = typeof want === "number" && REMAPPABLE.includes(want) && !used.has(want);
    bindings[action] = ok ? want : -1;
    if (ok) used.add(want);
  }
  // A damaged entry falls back to its default button when that is still free, else to any free remappable one.
  for (const action of ACTIONS) {
    if (bindings[action] !== -1) continue;
    const pick = [DEFAULT_BINDINGS[action], ...REMAPPABLE].find((b) => !used.has(b));
    bindings[action] = pick ?? DEFAULT_BINDINGS[action];
    used.add(bindings[action]);
  }
  return {
    sensitivity: num(given.sensitivity, 0.5, 1.5, DEFAULT_SETTINGS.sensitivity),
    deadzone: num(given.deadzone, 0.05, 0.4, DEFAULT_SETTINGS.deadzone),
    vibration: num(given.vibration, 0, 1, DEFAULT_SETTINGS.vibration),
    autoCentre: typeof given.autoCentre === "boolean" ? given.autoCentre : DEFAULT_SETTINGS.autoCentre,
    prompts: given.prompts === "always" || given.prompts === "off" || given.prompts === "brief" ? given.prompts : DEFAULT_SETTINGS.prompts,
    bindings,
  };
}

/** Gives `button` to `action`; whichever action had it takes the button `action` held, so no two share a button. */
export function rebind(bindings: Readonly<Record<Action, number>>, action: Action, button: number): Record<Action, number> {
  const next = { ...bindings };
  if (!REMAPPABLE.includes(button) || bindings[action] === button) return next;
  const other = ACTIONS.find((a) => a !== action && bindings[a] === button);
  if (other) next[other] = bindings[action];
  next[action] = button;
  return next;
}

// ---------------------------------------------------------------- stick maths

/** Stick positions beyond this count as fully over, so a worn stick can still reach full lock. */
const SATURATE = 0.95;

/** One axis with its dead zone removed and the rest stretched back to −1 … 1. */
export function axis(value: number, dead: number) {
  const a = Math.abs(value);
  if (!Number.isFinite(a) || a <= dead) return 0;
  return Math.sign(value) * Math.min(1, (a - dead) / (SATURATE - dead));
}

/** Rudder angle asked for by the left stick's x axis, or null while the stick is in its dead zone. */
export function steerTarget(x: number, settings: Pick<PadSettings, "deadzone" | "sensitivity">): number | null {
  const a = axis(x, settings.deadzone);
  if (a === 0) return null;
  return clamp(Math.sign(a) * Math.abs(a) ** 1.4 * settings.sensitivity, -1, 1);
}

/** Analogue trigger value 0 … 1 with a small dead zone; falls back to the digital button. */
export function trigger(button: { pressed: boolean; value: number } | undefined) {
  if (!button) return 0;
  const v = Number.isFinite(button.value) ? button.value : 0;
  return v > 0.06 ? Math.min(1, (v - 0.06) / 0.88) : button.pressed ? 1 : 0;
}

export interface Seat { lean: -1 | 0 | 1; fore: -1 | 0 | 1; active: boolean }
export const NO_SEAT: Readonly<Seat> = { lean: 0, fore: 0, active: false };
const SECTORS: readonly (readonly [-1 | 0 | 1, -1 | 0 | 1])[] = [
  [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
];
/**
 * The right stick picks one of the nine seats: eight compass sectors of 45° (so a push that is close to straight up
 * is straight up, not forward and across), and the middle. `lean` is −1 port … 1 starboard; `fore` is 1 forward, −1 aft.
 */
export function seatFromStick(x: number, y: number, dead: number, previous: Seat = NO_SEAT): Seat {
  const m = Math.hypot(x, y);
  const strength = m <= dead ? 0 : Math.min(1, (m - dead) / (SATURATE - dead));
  // Hysteresis: it takes a firmer push to leave the middle than to stay out of it.
  if (strength < (previous.active ? 0.35 : 0.5)) return NO_SEAT;
  const sector = (Math.round(Math.atan2(y, x) / (Math.PI / 4)) + 8) % 8;
  const [lean, down] = SECTORS[sector];
  return { lean, fore: down === 1 ? -1 : down === -1 ? 1 : 0, active: true };
}

// ---------------------------------------------------------------- tick-stamped key output

export const STEER_RATE = 1.9; // the sim's rudder rate, per second

/**
 * Closed loop that holds the rudder at a stick-given angle using only the sim's ←/→ keys. The sim moves the rudder at
 * a fixed rate while a key is held, so the loop presses toward the target, lets go within a step of it, and presses
 * again only past a wider margin (no chatter). Same inputs, same key events: replays stay exact.
 */
export class SteerLoop {
  dir: -1 | 0 | 1 = 0;
  private deflected = false;
  update(target: number | null, steer: number, ticks: number, autoCentre: boolean): { dir: -1 | 0 | 1; centre: boolean } {
    if (target === null) {
      const centre = this.deflected && autoCentre && Math.abs(steer) > 0.005;
      this.deflected = false;
      this.dir = 0;
      return { dir: 0, centre };
    }
    this.deflected = true;
    // Full lock asked for: keep pushing until the sim's own limit stops the rudder, not a step short of it.
    if (Math.abs(target) >= 1 && steer * Math.sign(target) < 1) return { dir: this.dir = Math.sign(target) as -1 | 1, centre: false };
    const step = STEER_RATE * TICK * clamp(ticks, 1, 4);
    const error = target - steer;
    const side = Math.sign(error) as -1 | 0 | 1;
    const far = Math.abs(error) > step + 0.02;
    if (this.dir === 0) {
      if (far) this.dir = side;
    } else if (side !== this.dir || Math.abs(error) < step * 0.5) {
      this.dir = far ? side : 0;
    }
    return { dir: this.dir, centre: false };
  }
  reset() { this.dir = 0; this.deflected = false; }
}

/** Pulse-width control: holds a key for `want` (0 … 1) of the ticks, spread evenly. */
export class Duty {
  private carry = 0;
  private on = false;
  update(want: number, ticks: number) {
    if (want <= 0) { this.carry = 0.5; return this.on = false; }
    if (ticks <= 0) return this.on;
    this.carry += want * ticks;
    this.on = this.carry >= ticks - 1e-9;
    if (this.on) this.carry -= ticks;
    return this.on;
  }
  reset() { this.carry = 0.5; this.on = false; }
}

/** The sim keys this pad holds down, pushed to the sink as tick-stamped events like the keyboard's. */
export class Keys {
  held = new Set<Key>();
  constructor(private readonly sink: InputSink) {}
  set(want: ReadonlySet<Key>) {
    const tick = this.sink.tick();
    for (const key of [...this.held]) {
      if (want.has(key)) continue;
      this.held.delete(key);
      this.sink.push({ tick, type: "up", key });
    }
    for (const key of want) {
      if (this.held.has(key)) continue;
      this.held.add(key);
      this.sink.push({ tick, type: "down", key });
    }
  }
  releaseAll() { this.set(new Set()); }
  /** The sim already let go of everything (a new race, a pause): drop the record without sending anything. */
  forget() { this.held.clear(); }
}

// ---------------------------------------------------------------- haptics

export interface Rumble { kind: string; strong: number; weak: number; ms: number }
const RUMBLES = {
  hull: { strong: 0.85, weak: 0.6, ms: 170 }, buoy: { strong: 0.55, weak: 0.4, ms: 140 },
  capsize: { strong: 1, weak: 0.8, ms: 650 }, righted: { strong: 0.2, weak: 0.4, ms: 140 },
  gybe: { strong: 0.4, weak: 0.25, ms: 130 }, "crash-gybe": { strong: 1, weak: 0.6, ms: 380 },
  protest: { strong: 0.3, weak: 0.5, ms: 220 }, start: { strong: 0.5, weak: 0.6, ms: 260 },
  signal: { strong: 0, weak: 0.3, ms: 80 }, recall: { strong: 0.8, weak: 0.5, ms: 420 },
  finish: { strong: 0.6, weak: 0.9, ms: 520 }, "wash-clean": { strong: 0.15, weak: 0.45, ms: 110 },
  "wash-rough": { strong: 0.5, weak: 0.25, ms: 130 }, flap: { strong: 0, weak: 0.2, ms: 70 },
  tack: { strong: 0.2, weak: 0.35, ms: 160 }, mark: { strong: 0.3, weak: 0.7, ms: 240 }, gust: { strong: 0.25, weak: 0.15, ms: 300 },
} as const;
const rumble = (kind: keyof typeof RUMBLES, scale = 1): Rumble => {
  const r = RUMBLES[kind];
  return { kind, strong: r.strong * scale, weak: r.weak * scale, ms: r.ms };
};

/** Turns what happens to Tom Tom in the sim into rumble. Watches one race at a time; a new race starts a clean slate. */
export class Haptics {
  private state: RaceState | null = null;
  private tick = 0;
  private lastEvent?: RaceState["log"][number];
  private impact = -1;
  private recover = 0;
  private finished = false;
  private wash: unknown = null;
  private flapAt = -Infinity;
  private gusting = false;
  /** Events since the last call; `now` is milliseconds (paces the luffing sail's flutter). */
  observe(state: RaceState, now: number): Rumble[] {
    const { boat } = state;
    if (state !== this.state || state.tick < this.tick) {
      this.state = state;
      this.lastEvent = state.log.at(-1);
      this.impact = boat.impact?.tick ?? -1;
      this.recover = boat.recover;
      this.finished = boat.finished;
      this.wash = state.washFeedback;
      this.tick = state.tick;
      return [];
    }
    const moved = state.tick > this.tick;
    this.tick = state.tick;
    const out: Rumble[] = [];
    // Free sail periodically drops the oldest entries, so an array offset can skip a gybe.
    const start = this.lastEvent ? state.log.lastIndexOf(this.lastEvent) + 1 : 0;
    for (const e of state.log.slice(start)) {
      if (e.signal === "start") out.push(rumble("start"));
      else if (e.signal === "recall") out.push(rumble("recall"));
      else if (e.signal === "warning" || e.signal === "preparatory" || e.signal === "one-minute") out.push(rumble("signal"));
      else if ((e.signal === "gybe" || e.signal === "crash-gybe") && e.gybeBoat === 0) out.push(rumble(e.signal));
      if (e.protest?.boat === 0) out.push(rumble("protest"));
      // Only Tom Tom's own tacks and roundings are announced.
      if (/^(Port|Starboard) tack\.$/.test(e.text)) out.push(rumble("tack"));
      else if (/\brounded\./.test(e.text)) out.push(rumble("mark"));
    }
    this.lastEvent = state.log.at(-1);
    const hit = boat.impact;
    if (hit && hit.tick > this.impact) {
      out.push(rumble(hit.buoy === undefined ? "hull" : "buoy", 0.6 + 0.4 * Math.min(1, hit.strength)));
      this.impact = hit.tick;
    }
    if (boat.recover > 0 && this.recover <= 0) out.push(rumble("capsize"));
    else if (boat.recover <= 0 && this.recover > 0) out.push(rumble("righted"));
    this.recover = boat.recover;
    if (boat.finished && !this.finished) out.push(rumble("finish"));
    this.finished = boat.finished;
    if (state.washFeedback && state.washFeedback !== this.wash) out.push(rumble(state.washFeedback.clean ? "wash-clean" : "wash-rough"));
    this.wash = state.washFeedback;
    const gusting = gustComing(state) > 0.08;
    if (moved && gusting && !this.gusting && state.mode === "sailing" && !boat.finished) out.push(rumble("gust"));
    this.gusting = gusting;
    // A flutter only while the sim is running: a paused game with a luffing sail stays still.
    if (moved && boat.trimState === "flapping" && state.mode === "sailing" && !boat.finished && boat.recover <= 0 &&
        boat.speed > 0.4 && now - this.flapAt >= 320) {
      this.flapAt = now;
      out.push(rumble("flap"));
    }
    return out;
  }
}

/** The parts of a Gamepad this module reads (the browser's Gamepad satisfies it). */
export interface PadLike {
  id: string;
  index: number;
  connected: boolean;
  mapping?: string;
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value: number }[];
  vibrationActuator?: { playEffect?(type: string, params: object): Promise<unknown>; reset?(): Promise<unknown> } | null;
  hapticActuators?: readonly { pulse?(value: number, ms: number): Promise<unknown> }[];
}

/** Plays one rumble on a pad: dual-rumble where the browser has it, the older single-motor pulse elsewhere. */
export function playRumble(pad: PadLike, r: Rumble, level: number): boolean {
  const k = clamp(level, 0, 1);
  if (k <= 0 || (r.strong <= 0 && r.weak <= 0)) return false;
  try {
    const act = pad.vibrationActuator;
    if (act?.playEffect) {
      Promise.resolve(act.playEffect("dual-rumble", {
        startDelay: 0, duration: r.ms, weakMagnitude: clamp(r.weak * k, 0, 1), strongMagnitude: clamp(r.strong * k, 0, 1),
      })).catch(() => {});
      return true;
    }
    const pulse = pad.hapticActuators?.[0]?.pulse;
    if (pulse) {
      Promise.resolve(pulse.call(pad.hapticActuators![0], clamp(Math.max(r.strong, r.weak) * k, 0, 1), r.ms)).catch(() => {});
      return true;
    }
  } catch { /* A pad that cannot rumble is not an error. */ }
  return false;
}

// ---------------------------------------------------------------- menus

export type Dir = "left" | "right" | "up" | "down";
export interface Box { left: number; top: number; right: number; bottom: number }

/** The control nearest `from` in a direction on screen, or −1. Overlapping neighbours beat distant ones. */
export function pickNeighbour(boxes: readonly Box[], from: number, dir: Dir): number {
  const a = boxes[from];
  if (!a) return -1;
  const horizontal = dir === "left" || dir === "right";
  const sign = dir === "right" || dir === "down" ? 1 : -1;
  const centre = (b: Box) => horizontal ? [(b.left + b.right) / 2, (b.top + b.bottom) / 2] : [(b.top + b.bottom) / 2, (b.left + b.right) / 2];
  const [fa, fp] = centre(a);
  // First look within about 45° of straight ahead; only if nothing is there, anything further that way (so a gear
  // in a far corner is still reachable).
  for (const strict of [true, false]) {
    let best = -1, bestScore = Infinity;
    boxes.forEach((b, i) => {
      if (i === from) return;
      const [ca, cp] = centre(b);
      const along = (ca - fa) * sign;
      if (along <= 1) return;
      const lo = horizontal ? Math.max(a.top, b.top) : Math.max(a.left, b.left);
      const hi = horizontal ? Math.min(a.bottom, b.bottom) : Math.min(a.right, b.right);
      const gap = Math.max(0, lo - hi);
      if (strict && gap > along) return;
      const score = along + 3 * gap + 0.25 * Math.abs(cp - fp);
      if (score < bestScore) { best = i; bestScore = score; }
    });
    if (best >= 0) return best;
  }
  return -1;
}

export type Context = "yield" | "dialog" | "result" | "review" | "dock" | "sail" | "idle";
const FOCUSABLE = "button, input, select, textarea, summary, a[href], [tabindex]";
const hiddenEl = (el: Element | null): boolean => !el || (el as HTMLElement).hidden === true;

/** What the pad's buttons say, shown as prompts. */
export interface Prompt { glyph: string; tone?: string; text: string }
export const BUTTON_GLYPH: Record<number, { glyph: string; tone?: string }> = {
  [BTN.A]: { glyph: "A", tone: "a" }, [BTN.B]: { glyph: "B", tone: "b" }, [BTN.X]: { glyph: "X", tone: "x" },
  [BTN.Y]: { glyph: "Y", tone: "y" }, [BTN.LB]: { glyph: "LB" }, [BTN.RB]: { glyph: "RB" }, [BTN.LT]: { glyph: "LT" },
  [BTN.RT]: { glyph: "RT" }, [BTN.VIEW]: { glyph: "View" }, [BTN.MENU]: { glyph: "Menu" }, [BTN.L3]: { glyph: "LS" },
  [BTN.R3]: { glyph: "RS" },
};
const chip = (button: number, text: string): Prompt => ({ ...(BUTTON_GLYPH[button] ?? { glyph: "?" }), text });

export function promptsFor(context: Context, settings: PadSettings, predict = false, assistance?: RaceState["assistance"]): Prompt[] {
  const b = settings.bindings;
  switch (context) {
    case "sail":
      if (predict) return [chip(BTN.X, "Answer 1"), chip(BTN.Y, "Answer 2"), chip(BTN.B, "Skip")];
      return [
        { glyph: "LS", text: "Steer" },
        ...(assistance === "fun" ? [] : [chip(BTN.RT, "Sheet in (solo)"), chip(BTN.LT, "Ease (solo)")]),
        ...(assistance ? [] : [{ glyph: "RS", text: "Weight" }, chip(b.board, "Board")]),
        chip(b.centre, "Centre helm"), { glyph: "LB RB", text: "Turn view" }, chip(BTN.MENU, "Pause"),
      ];
    case "review":
      return [{ glyph: "D-pad", text: "Move" }, chip(BTN.A, "Choose"), chip(BTN.X, "Play or pause"),
        { glyph: "LB RB", text: "Skip 5 s" }, chip(BTN.Y, "Camera"), chip(BTN.MENU, "Menu")];
    case "dock":
      return [{ glyph: "D-pad", text: "Move" }, chip(BTN.A, "Choose"), chip(BTN.MENU, "Settings")];
    case "dialog":
      return [{ glyph: "D-pad", text: "Move" }, chip(BTN.A, "Choose"), chip(BTN.B, "Back")];
    case "result":
      return [{ glyph: "D-pad", text: "Move" }, chip(BTN.A, "Choose")];
    default:
      return [];
  }
}

// ---------------------------------------------------------------- the controller

export interface Env {
  doc: Document;
  win: Window;
  pads: () => readonly (PadLike | null)[];
  storage: Pick<Storage, "getItem" | "setItem"> | null;
  raf: (callback: (time: number) => void) => unknown;
}

const REPEAT_FIRST = 380, REPEAT_NEXT = 110, RESTART_HOLD = 800, SKIP_TICKS = 300, REBIND_WAIT = 5000, PROMPT_MS = 8000;

/** Dispatches a key to the focused dialog without bubbling, so the app's own arrow handling (the boatyard) can claim it. */
function keyOn(target: Element, key: string) {
  const event = new Event("keydown", { cancelable: true }) as Event & { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean };
  Object.assign(event, { key, altKey: false, ctrlKey: false, metaKey: false, fromGamepad: true });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

export function createGamepad(sink: InputSink, state: () => RaceState, pause: () => void, active: () => boolean, env: Env) {
  const { doc, win } = env;
  let settings = loadSettings();
  const keys = new Keys(sink);
  const steer = new SteerLoop();
  const sheetIn = new Duty(), sheetOut = new Duty();
  const haptics = new Haptics();

  let seat: Seat = NO_SEAT;
  let current: PadLike | null = null;
  let seen: RaceState | null = null;
  let lastContext: Context | null = null;
  let lastTick: number | null = null;
  let centreUntil = -1;
  let restartSince: number | null = null;
  let restartDone = false;
  let rumbleUntil = 0, rumblePower = 0;
  let capture: { action: Action; until: number } | null = null;
  let promptsUntil = 0;
  let running = false, disposed = false;
  /** Time of the latest poll: the page's own clock, so settings clicks and polls agree. */
  let lastNow = 0;
  const lastActive = new Map<number, number>();
  const before = new Map<number, boolean[]>();
  const repeat = new Map<Dir, number>();
  let shownKey = "";

  function loadSettings() {
    try { return sanitiseSettings(JSON.parse(env.storage?.getItem(STORAGE_KEY) ?? "null")); } catch { return sanitiseSettings(null); }
  }
  function save() {
    try { env.storage?.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* Settings last for this visit. */ }
  }
  const body = () => doc.body;
  const byId = (id: string) => doc.getElementById(id);
  const click = (id: string) => (byId(id) as HTMLElement | null)?.click();

  /** Listens for the next button press and gives it to `action`; Menu or five seconds without one cancels. */
  function remap(action: Action) {
    capture = { action, until: lastNow + REBIND_WAIT };
    say(`Press a controller button for ${ACTION_LABELS[action]}. Menu or waiting cancels.`);
    settingsUi.sync?.();
  }

  // ----- UI: status line, prompts, settings
  let promptBox: HTMLElement | null = null;
  let speech: HTMLElement | null = null;
  const settingsUi: { section?: HTMLElement; status?: HTMLElement; layout?: HTMLElement; sync?: () => void } = {};

  function say(text: string) {
    if (speech) speech.textContent = text;
    if (settingsUi.status) settingsUi.status.textContent = text;
  }
  function padName(pad: PadLike) {
    return pad.id.replace(/\s*\(.*\)\s*$/, "").trim() || "Controller";
  }
  function ensurePrompts() {
    if (promptBox || typeof doc.createElement !== "function") return;
    promptBox = doc.createElement("div");
    promptBox.id = "gamepad-prompts";
    promptBox.hidden = true;
    promptBox.setAttribute("aria-hidden", "true");
    promptBox.setAttribute("popover", "manual");
    speech = doc.createElement("div");
    speech.className = "gp-sr";
    speech.setAttribute("role", "status");
    doc.body.append(promptBox, speech);
  }
  function showPrompts(items: Prompt[], stack = false) {
    ensurePrompts();
    const box = promptBox;
    if (!box) return;
    // On the water the prompts stand in a column at the edge, clear of the keyboard hints along the bottom.
    box.classList.toggle("gp-stack", stack);
    const key = items.map((p) => p.glyph + p.text).join("|");
    if (items.length === 0) {
      if (!box.hidden) {
        box.hidden = true;
        try { (box as HTMLElement & { hidePopover?: () => void }).hidePopover?.(); } catch { /* Not open. */ }
      }
      shownKey = "";
      return;
    }
    if (key !== shownKey) {
      shownKey = key;
      box.replaceChildren(...items.map((p) => {
        const item = doc.createElement("span");
        item.className = "gp-chip";
        const glyph = doc.createElement("i");
        glyph.className = "gp-btn" + (p.tone ? " gp-" + p.tone : "");
        glyph.textContent = p.glyph;
        item.append(glyph, p.text);
        return item;
      }));
    }
    if (box.hidden) box.hidden = false;
    const pop = box as HTMLElement & { showPopover?: () => void; matches(s: string): boolean };
    try { if (pop.showPopover && !pop.matches(":popover-open")) pop.showPopover(); } catch { /* Fixed position still shows it. */ }
  }
  function updatePrompts(context: Context, now: number) {
    const visible = !!current && settings.prompts !== "off" && context !== "yield" && context !== "idle";
    if (!visible) return showPrompts([]);
    const predict = context === "sail" && !hiddenEl(byId("predict"));
    const sailing = context === "sail" && !predict;
    // Sailing prompts fade after a few seconds unless asked to stay; menu prompts stay while the menu is up.
    if (sailing && settings.prompts === "brief" && now > promptsUntil) return showPrompts([]);
    showPrompts(promptsFor(context, settings, predict, sailing ? state().assistance : undefined), sailing);
  }

  function buildSettings() {
    const options = doc.getElementById?.("options");
    if (!options || typeof doc.createElement !== "function" || options.querySelector("#gamepad-settings")) return;
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { id?: string } = {}, text = "") => {
      const node = doc.createElement(tag);
      Object.assign(node, props);
      if (text) node.textContent = text;
      return node;
    };
    // Shown once a controller has been seen, so keyboard-only players do not get a longer Settings card.
    const section = el("details", { id: "gamepad-settings", hidden: true });
    settingsUi.section = section;
    section.append(el("summary", {}, "Controller"));
    const status = el("p", { id: "gamepad-status" }, "No controller found. Press any button on it to wake it.");
    status.setAttribute("role", "status");
    settingsUi.status = status;
    section.append(status);
    const slider = (id: string, label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void) => {
      const wrap = el("label", { className: "gp-row" });
      const input = el("input", { id, type: "range", min: String(min), max: String(max), step: String(step) });
      const out = el("output", {});
      const show = () => { input.value = String(Math.round(get() * 100)); out.textContent = input.value + "%"; };
      input.addEventListener("input", () => { set(Number(input.value) / 100); save(); show(); });
      wrap.append(label, out, input);
      show();
      return { wrap, show };
    };
    const sens = slider("gamepad-sensitivity", "Steering sensitivity", 50, 150, 5, () => settings.sensitivity, (v) => { settings.sensitivity = v; });
    const dead = slider("gamepad-deadzone", "Stick dead zone", 5, 40, 5, () => settings.deadzone, (v) => { settings.deadzone = v; });
    const vib = slider("gamepad-vibration", "Vibration (0 is off)", 0, 100, 10, () => settings.vibration, (v) => { settings.vibration = v; });
    const test = el("button", { id: "gamepad-test", type: "button" }, "Test vibration");
    test.addEventListener("click", () => {
      if (!current || !playRumble(current, { kind: "test", strong: 0.8, weak: 0.8, ms: 350 }, settings.vibration))
        say(settings.vibration > 0 ? "No vibration to test. Connect a controller that can rumble." : "Vibration is off.");
    });
    const centre = el("label", { className: "gp-row gp-check" });
    const centreBox = el("input", { id: "gamepad-centre", type: "checkbox" });
    centreBox.addEventListener("change", () => { settings.autoCentre = centreBox.checked; save(); });
    centre.append(centreBox, "Straighten the rudder when the stick is let go");
    const prompts = el("label", { className: "gp-row" });
    const promptSelect = el("select", { id: "gamepad-prompts-mode" });
    for (const [value, text] of [["brief", "Show briefly"], ["always", "Always show"], ["off", "Hide"]] as const)
      promptSelect.append(el("option", { value }, text));
    promptSelect.addEventListener("change", () => { settings.prompts = promptSelect.value as PromptMode; save(); promptsUntil = lastNow + PROMPT_MS; });
    prompts.append("Button prompts", promptSelect);
    const layout = el("div", { id: "gamepad-layout", className: "gp-layout" });
    layout.setAttribute("role", "group");
    layout.setAttribute("aria-label", "Button layout");
    settingsUi.layout = layout;
    const reset = el("button", { id: "gamepad-reset", type: "button" }, "Reset controller settings");
    reset.addEventListener("click", () => { settings = sanitiseSettings(null); save(); capture = null; sync(); say("Controller settings reset."); });
    const help = el("p", { className: "gp-help" }, "Left stick steers. On Easy your crew trims the sail. When sailing solo, RT pulls the sheet in and LT eases it. In balance lessons, the right stick moves your weight. Menu pauses.");
    function renderLayout() {
      layout.replaceChildren(...ACTIONS.map((action) => {
        const row = el("div", { className: "gp-row" });
        const name = el("span", {}, ACTION_LABELS[action]);
        const waiting = capture?.action === action;
        const button = el("button", { type: "button" }, waiting ? "Press a button…" : BUTTON_GLYPH[settings.bindings[action]]?.glyph ?? "?");
        button.dataset.action = action;
        button.setAttribute("aria-label", waiting ? `${ACTION_LABELS[action]}: press a controller button, or wait to cancel` :
          `${ACTION_LABELS[action]}: ${BUTTON_GLYPH[settings.bindings[action]]?.glyph ?? "none"}. Choose to change.`);
        button.addEventListener("click", () => remap(action));
        row.append(name, button);
        return row;
      }));
    }
    function sync() {
      sens.show(); dead.show(); vib.show();
      centreBox.checked = settings.autoCentre;
      promptSelect.value = settings.prompts;
      renderLayout();
    }
    settingsUi.sync = sync;
    section.append(help, sens.wrap, dead.wrap, vib.wrap, test, centre, prompts, layout, reset);
    sync();
    const anchor = options.querySelector("#sailing-settings") ?? options.querySelector("#sound-card");
    if (anchor) anchor.after(section);
    else options.append(section);
  }

  // ----- sailing
  const isDown = (pad: PadLike, button: number) => {
    const b = pad.buttons[button];
    return !!b && (b.pressed || b.value > 0.5);
  };
  /** Buttons already down when the pad woke or the screen changed do nothing until they have been let go. */
  let muted = new Set<number>();
  const mute = (pad: PadLike) => { muted = new Set(pad.buttons.flatMap((_, i) => isDown(pad, i) ? [i] : [])); };
  const pressed = (pad: PadLike, button: number) => !muted.has(button) && isDown(pad, button);
  const pull = (pad: PadLike, button: number) => muted.has(button) ? 0 : trigger(pad.buttons[button]);
  function edge(pad: PadLike, button: number) {
    return pressed(pad, button) && !before.get(pad.index)?.[button];
  }

  function sail(pad: PadLike, st: RaceState, now: number, ticks: number) {
    const b = settings.bindings;
    const tick = sink.tick();
    const playing = st.mode === "sailing" && !st.boat.finished;
    const want = new Set<Key>();
    const centreHeld = pressed(pad, b.centre);
    if (playing) {
      if (centreHeld) want.add("c");
      const target = centreHeld ? null : steerTarget(pad.axes[0] ?? 0, settings);
      const helm = steer.update(target, st.boat.steer, ticks, settings.autoCentre);
      if (helm.dir < 0) want.add("ArrowLeft");
      else if (helm.dir > 0) want.add("ArrowRight");
      if (helm.centre) centreUntil = tick;
      if (tick <= centreUntil) want.add("c");
      // Pulling both triggers cancels: the pull that is harder wins by the difference.
      const net = pull(pad, BTN.RT) - pull(pad, BTN.LT);
      if (sheetIn.update(Math.max(0, net), ticks)) want.add("ArrowUp");
      if (sheetOut.update(Math.max(0, -net), ticks)) want.add("ArrowDown");
      seat = seatFromStick(pad.axes[2] ?? 0, pad.axes[3] ?? 0, settings.deadzone, seat);
      if (seat.lean < 0) want.add("a"); else if (seat.lean > 0) want.add("d");
      if (seat.fore > 0) want.add("w"); else if (seat.fore < 0) want.add("s");
    } else {
      steer.reset(); sheetIn.reset(); sheetOut.reset(); seat = NO_SEAT;
    }
    if (pressed(pad, b.viewLeft)) want.add("q");
    if (pressed(pad, b.viewRight)) want.add("e");
    if (body().classList.contains("wind-lab")) {
      if (pressed(pad, BTN.UP)) want.add("x");
      if (pressed(pad, BTN.DOWN)) want.add("z");
    }
    keys.set(want);

    if (edge(pad, BTN.MENU)) { release(); pause(); return; }
    if (!hiddenEl(byId("predict"))) {
      if (edge(pad, BTN.X)) click("predict-a");
      else if (edge(pad, BTN.Y)) click("predict-b");
      else if (edge(pad, BTN.B)) click("predict-skip");
      return;
    }
    if (playing && edge(pad, b.board)) sink.push({ tick, type: "board" } satisfies InputEvent);
    if (edge(pad, b.feel)) click("feel-toggle");
    if (edge(pad, b.overhead)) click("view-toggle");
    if (pressed(pad, b.restart)) {
      restartSince ??= now;
      if (!restartDone && now - restartSince >= RESTART_HOLD) {
        restartDone = true;
        release();
        say("Restarting.");
        sink.restart();
      }
    } else { restartSince = null; restartDone = false; }
  }

  /** Lets go of every key this pad holds and forgets the rudder loop. */
  function release() {
    keys.releaseAll();
    steer.reset(); sheetIn.reset(); sheetOut.reset(); seat = NO_SEAT;
    restartSince = null; restartDone = false;
  }

  // ----- menus
  function openDialog(): HTMLDialogElement | null {
    const open = doc.querySelectorAll<HTMLDialogElement>("dialog[open]");
    return open.length ? open[open.length - 1] : null;
  }
  function roots(context: Context): Element[] {
    if (context === "dialog") return [openDialog()].filter((d): d is HTMLDialogElement => !!d);
    const ids = context === "result" ? ["result"] : context === "review" ? ["review"] : context === "dock" ? ["dock", "tools"] : [];
    return ids.map(byId).filter((e): e is HTMLElement => !hiddenEl(e));
  }
  function items(context: Context): HTMLElement[] {
    const found: HTMLElement[] = [];
    for (const root of roots(context)) for (const el of root.querySelectorAll<HTMLElement>(FOCUSABLE)) {
      const rect = el.getBoundingClientRect();
      if ((el as HTMLButtonElement).disabled || rect.width <= 0 || rect.height <= 0 || el.closest("[hidden]")) continue;
      if (el.tagName === "INPUT" && (el as HTMLInputElement).type === "hidden") continue;
      found.push(el);
    }
    return found;
  }
  function focus(el: HTMLElement) {
    body().classList.add("pad-nav");
    el.focus({ preventScroll: true });
    el.scrollIntoView?.({ block: "nearest" });
  }
  function adjust(el: HTMLElement, dir: Dir): boolean {
    if (dir !== "left" && dir !== "right") return false;
    const sign = dir === "right" ? 1 : -1;
    if (el.tagName === "INPUT" && (el as HTMLInputElement).type === "range") {
      const input = el as HTMLInputElement;
      const min = Number(input.min || 0), max = Number(input.max || 100);
      // The replay scrubber counts ticks; give it bigger strides than one tick.
      const step = Math.max(Number(input.step) || 1, input.id === "scrub" ? SKIP_TICKS / 5 : (max - min) / 40);
      input.value = String(clamp(Number(input.value) + sign * step, min, max));
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }
    if (el.tagName === "SELECT") {
      const select = el as HTMLSelectElement;
      const next = clamp(select.selectedIndex + sign, 0, select.options.length - 1);
      if (next !== select.selectedIndex) {
        select.selectedIndex = next;
        select.dispatchEvent(new Event("input", { bubbles: true }));
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
      return true;
    }
    return false;
  }
  function move(list: HTMLElement[], context: Context, dir: Dir) {
    if (!list.length) return;
    const focused = doc.activeElement as HTMLElement | null;
    const here = focused ? list.indexOf(focused) : -1;
    if (here < 0) {
      focus(list.find((el) => el.hasAttribute("autofocus")) ?? list[0]);
      return;
    }
    const dialog = context === "dialog" ? openDialog() : null;
    if (dialog && keyOn(dialog, "Arrow" + dir[0].toUpperCase() + dir.slice(1))) {
      body().classList.add("pad-nav");
      return;
    }
    if (adjust(list[here], dir)) { body().classList.add("pad-nav"); return; }
    const next = pickNeighbour(list.map((el) => el.getBoundingClientRect()), here, dir);
    if (next >= 0) focus(list[next]);
  }
  function back(context: Context) {
    const dialog = context === "dialog" ? openDialog() : null;
    if (!dialog) return;
    const event = new Event("cancel", { cancelable: true });
    dialog.dispatchEvent(event);
    if (!event.defaultPrevented && dialog.open) dialog.close();
  }
  function menu(pad: PadLike, context: Context, now: number) {
    const list = items(context);
    // A menu that has just opened puts the focus on its first (or autofocus) control.
    if (list.length && lastContext !== context && !list.includes(doc.activeElement as HTMLElement))
      focus(list.find((el) => el.hasAttribute("autofocus")) ?? list[0]);
    const dirs: [Dir, boolean][] = [
      ["left", pressed(pad, BTN.LEFT) || (pad.axes[0] ?? 0) < -0.6], ["right", pressed(pad, BTN.RIGHT) || (pad.axes[0] ?? 0) > 0.6],
      ["up", pressed(pad, BTN.UP) || (pad.axes[1] ?? 0) < -0.6], ["down", pressed(pad, BTN.DOWN) || (pad.axes[1] ?? 0) > 0.6],
    ];
    for (const [dir, on] of dirs) {
      if (!on) { repeat.delete(dir); continue; }
      const due = repeat.get(dir);
      if (due !== undefined && now < due) continue;
      repeat.set(dir, now + (due === undefined ? REPEAT_FIRST : REPEAT_NEXT));
      move(list, context, dir);
    }
    if (edge(pad, BTN.A)) {
      const el = doc.activeElement as HTMLElement | null;
      if (el && list.includes(el)) { body().classList.add("pad-nav"); el.click(); }
    }
    if (edge(pad, BTN.B)) back(context);
    if (edge(pad, BTN.MENU)) {
      // Menu closes the pause card (it is how it was opened); in the dock and the replay it opens settings or the pause card.
      if (context === "dialog") { if (openDialog()?.id === "options") click("resume"); }
      else if (context === "dock" || context === "review") pause();
    }
    if (context === "review") {
      if (edge(pad, BTN.X)) click("play");
      const scrub = byId("scrub") as HTMLInputElement | null;
      const skip = edge(pad, BTN.RB) ? 1 : edge(pad, BTN.LB) ? -1 : 0;
      if (scrub && skip) {
        scrub.value = String(clamp(Number(scrub.value) + skip * SKIP_TICKS, Number(scrub.min || 0), Number(scrub.max || 0)));
        scrub.dispatchEvent(new Event("input", { bubbles: true }));
      }
      const camera = byId("review-camera") as HTMLSelectElement | null;
      if (camera && edge(pad, BTN.Y)) {
        camera.selectedIndex = (camera.selectedIndex + 1) % camera.options.length;
        camera.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
  }

  // ----- the frame
  function choose(now: number): PadLike | null {
    const pads = env.pads().filter((p): p is PadLike => !!p && p.connected);
    for (const pad of pads) {
      const used = pad.buttons.some((b) => b.pressed) || pad.axes.some((v) => Math.abs(v) > 0.5);
      if (used) lastActive.set(pad.index, now);
    }
    const stuck = current && pads.find((p) => p.index === current!.index);
    let best = stuck ?? pads[0] ?? null;
    for (const pad of pads) if ((lastActive.get(pad.index) ?? -1) > (lastActive.get(best!.index) ?? -1)) best = pad;
    return best;
  }

  /**
   * The pad went away, or another took over: let go of everything and straighten the rudder. If the sailor was using
   * that pad (keys held, rudder over, or any input in the last few seconds), pause so there is time to reconnect.
   */
  function lost(wasSailing: boolean, recent: boolean) {
    const st = state();
    const holding = keys.held.size > 0 || steer.dir !== 0;
    keys.releaseAll();
    if (wasSailing) {
      const tick = sink.tick();
      const over = Math.abs(st.boat.steer) > 0.005;
      if (over && st.mode === "sailing") {
        sink.push({ tick, type: "down", key: "c" });
        sink.push({ tick, type: "up", key: "c" });
      }
      if (holding || over || recent) pause();
    }
    steer.reset(); sheetIn.reset(); sheetOut.reset(); seat = NO_SEAT;
    restartSince = null; restartDone = false;
    capture = null;
  }

  const snapshot = (pad: PadLike) => pad.buttons.map((b) => b.pressed || b.value > 0.5);

  function poll(now: number) {
    if (disposed) return;
    lastNow = now;
    const yielding = body().classList.contains("couch-playing");
    const pad = choose(now);
    if (current && pad?.index !== current.index) {
      // Unplugged, or another pad took over.
      const gone = current;
      const wasSailing = lastContext === "sail" && active();
      const recent = now - (lastActive.get(gone.index) ?? -Infinity) < 5000;
      current = null;
      before.delete(gone.index);
      say(pad ? `${padName(pad)} is now in use.` : "Controller disconnected. Sailing controls released.");
      lost(wasSailing, recent);
    }
    if (!pad) { showPrompts([]); return; }
    if (!current) {
      // First sight of this pad: the press that woke it up must not also act as a click or a helm movement.
      current = pad;
      promptsUntil = now + PROMPT_MS;
      before.set(pad.index, snapshot(pad));
      mute(pad);
      if (settingsUi.section) settingsUi.section.hidden = false;
      say(`Controller connected: ${padName(pad)}.`);
      return;
    }
    for (const button of [...muted]) if (!isDown(pad, button)) muted.delete(button);
    if (yielding) {
      // The couch game owns the controls: hold nothing and say nothing.
      if (lastContext !== "yield") {
        release();
        keys.forget();
        try { pad.vibrationActuator?.reset?.(); } catch { /* Nothing playing. */ }
      }
      lastContext = "yield";
      before.set(pad.index, snapshot(pad));
      showPrompts([]);
      return;
    }
    const where: Context = !hiddenEl(openDialog()) ? "dialog" : !hiddenEl(byId("result")) ? "result" :
      !hiddenEl(byId("review")) ? "review" : body().classList.contains("docked") ? "dock" : active() ? "sail" : "idle";
    const st = state();
    if (st !== seen) {
      // A new race or lesson: the sim holds nothing, whatever this pad was holding.
      seen = st;
      keys.forget();
      steer.reset(); sheetIn.reset(); sheetOut.reset(); seat = NO_SEAT;
      lastTick = null;
    }
    if (lastContext !== null && where !== lastContext) mute(pad);
    if (lastContext === "sail" && where !== "sail") release();
    if (where === "sail" && lastContext !== "sail") promptsUntil = Math.max(promptsUntil, now + PROMPT_MS / 2);
    const tick = sink.tick();
    const ticks = lastTick === null ? 1 : tick - lastTick;
    if (ticks < 0) keys.forget();
    lastTick = tick;
    if (capture) {
      if (now > capture.until || edge(pad, BTN.MENU)) {
        say("Button change cancelled.");
        capture = null;
        settingsUi.sync?.();
      } else {
        const hit = REMAPPABLE.find((button) => edge(pad, button));
        if (hit !== undefined) {
          settings = { ...settings, bindings: rebind(settings.bindings, capture.action, hit) };
          save();
          say(`${ACTION_LABELS[capture.action]} is now ${BUTTON_GLYPH[hit]?.glyph}.`);
          capture = null;
          settingsUi.sync?.();
        }
      }
    } else if (where === "sail") sail(pad, st, now, Math.max(0, ticks));
    else if (where !== "idle") menu(pad, where, now);

    for (const r of haptics.observe(st, now)) {
      const power = r.strong + r.weak;
      if (now < rumbleUntil && power < rumblePower * 0.6) continue;
      if (playRumble(pad, r, settings.vibration)) { rumbleUntil = now + r.ms; rumblePower = power; }
    }
    before.set(pad.index, snapshot(pad));
    lastContext = where;
    updatePrompts(where, now);
  }

  // ----- wiring
  const cleanups: (() => void)[] = [];
  const listen = (target: EventTarget, type: string, fn: (event: Event) => void, options?: AddEventListenerOptions) => {
    target.addEventListener(type, fn, options);
    cleanups.push(() => target.removeEventListener(type, fn, options));
  };
  function loop(time: number) {
    if (disposed) return;
    if (!env.pads().some((p) => p?.connected)) {
      poll(time);
      running = false;
      return;
    }
    poll(time);
    env.raf(loop);
  }
  function wake() {
    if (running || disposed) return;
    running = true;
    env.raf(loop);
  }
  function start() {
    buildSettings();
    listen(win, "gamepadconnected", wake);
    listen(win, "gamepaddisconnected", () => { wake(); });
    // Keyboard or mouse use hands the focus ring back to the browser.
    for (const type of ["pointerdown", "keydown"])
      listen(win, type, (event) => { if (!(event as Event & { fromGamepad?: boolean }).fromGamepad) body().classList.remove("pad-nav"); }, { capture: true });
    listen(win, "blur", () => { release(); });
    listen(doc, "visibilitychange", () => { if (doc.hidden) release(); });
    if (env.pads().some((p) => p?.connected)) wake();
    return api;
  }
  function dispose() {
    disposed = true;
    release();
    for (const fn of cleanups.splice(0)) fn();
  }
  const api = {
    start, poll, dispose, wake, remap, keys,
    get settings() { return settings; },
    get context() { return lastContext; },
    get listening() { return capture?.action ?? null; },
  };
  return api;
}

/** Wires pad support into the game. `active` is true while sailing a race or lesson; `state` is the race being sailed. */
export function bindGamepad(sink: InputSink, state: () => RaceState, pause: () => void, active: () => boolean): void {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return;
  let storage: Storage | null = null;
  try { storage = localStorage; } catch { /* Settings last for this visit. */ }
  createGamepad(sink, state, pause, active, {
    doc: document,
    win: window,
    pads: () => navigator.getGamepads() as unknown as readonly (PadLike | null)[],
    storage,
    raf: (callback) => requestAnimationFrame(callback),
  }).start();
}

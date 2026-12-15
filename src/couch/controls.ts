// Couch controls: two keyboard halves and standard-mapping gamepads → the sim's BoatInput, with each
// player's own assists. Pure: no DOM. src/couch/index.ts reads keys and pads and passes snapshots in.
import { bestSeat, raceSeats, SEATED_HIKE, sheetForWind, windwardSide, type Boat, type BoatInput } from "../sim/boat";
import { clamp, difference } from "../sim/math";

export type KeyLayoutId = "keys-left" | "keys-right";
/** A keyboard half, or a gamepad by its navigator.getGamepads() index. */
export type ControlId = KeyLayoutId | `pad-${number}`;

export interface Assists {
  /** Trim the mainsheet to the wind whenever the player is not pulling or easing it. */
  trim: boolean;
  /** Move the sailor to the seat that keeps the boat flattest, and fore-and-aft to the best trim. */
  hike: boolean;
  /** Let the rudder spring back to the middle when the helm keys are released (keyboard and d-pad). */
  helm: boolean;
}
export const DEFAULT_ASSISTS: Readonly<Assists> = { trim: true, hike: true, helm: true };
export const ASSIST_LABELS: Record<keyof Assists, string> = {
  trim: "Auto sheet",
  hike: "Auto hike",
  helm: "Self-centring helm",
};

/** What a player asks for this tick, before assists. */
export interface Intent {
  /** Rudder rate −1 … 1 from keys or the d-pad. */
  turn: number;
  /** Rudder position −1 … 1 from a stick, or null while the stick is centred. */
  helm: number | null;
  /** −1 pull the sheet in, 1 ease it. */
  sheet: number;
  /** −1 hike to port, 1 to starboard, 0 for the usual seat. */
  lean: number;
  centre: boolean;
}

export const IDLE: Readonly<Intent> = { turn: 0, helm: null, sheet: 0, lean: 0, centre: false };

export interface KeyLayout {
  label: string;
  left: readonly string[];
  right: readonly string[];
  sheetIn: readonly string[];
  ease: readonly string[];
  hikePort: readonly string[];
  hikeStarboard: readonly string[];
  centre: readonly string[];
}

/** KeyboardEvent.code values, so the halves stay put on any keyboard layout. */
export const KEY_LAYOUTS: Record<KeyLayoutId, KeyLayout> = {
  "keys-left": {
    label: "Keyboard left",
    left: ["KeyA"], right: ["KeyD"], sheetIn: ["KeyW"], ease: ["KeyS"],
    hikePort: ["KeyQ"], hikeStarboard: ["KeyE"], centre: ["KeyC", "ShiftLeft"],
  },
  "keys-right": {
    label: "Keyboard right",
    left: ["ArrowLeft", "Numpad4"], right: ["ArrowRight", "Numpad6"], sheetIn: ["ArrowUp", "Numpad8"], ease: ["ArrowDown", "Numpad5"],
    hikePort: ["Comma", "Numpad7"], hikeStarboard: ["Period", "Numpad9"], centre: ["Slash", "ShiftRight", "Numpad0"],
  },
};

/** Every code either half uses, so the page can stop them reaching the rest of the game. */
export const COUCH_CODES: ReadonlySet<string> = new Set(Object.values(KEY_LAYOUTS).flatMap((layout) =>
  [layout.left, layout.right, layout.sheetIn, layout.ease, layout.hikePort, layout.hikeStarboard, layout.centre].flat()));

const any = (held: ReadonlySet<string>, codes: readonly string[]) => Number(codes.some((code) => held.has(code)));

export function keyIntent(layout: KeyLayout, held: ReadonlySet<string>): Intent {
  return {
    turn: any(held, layout.right) - any(held, layout.left),
    helm: null,
    sheet: any(held, layout.ease) - any(held, layout.sheetIn),
    lean: any(held, layout.hikeStarboard) - any(held, layout.hikePort),
    centre: any(held, layout.centre) === 1,
  };
}

/** The parts of a Gamepad the couch reads, copied each frame (button values 0 … 1). */
export interface PadSnapshot { axes: readonly number[]; buttons: readonly number[] }

/** Standard mapping button indices. */
export const PAD = {
  a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, back: 8, start: 9,
  up: 12, down: 13, left: 14, right: 15,
} as const;

const STICK_DEAD = 0.18;
const pressed = (pad: PadSnapshot, index: number) => (pad.buttons[index] ?? 0) > 0.35;
const axis = (pad: PadSnapshot, index: number, dead: number) => {
  const value = pad.axes[index] ?? 0;
  return Math.abs(value) < dead ? 0 : (value - Math.sign(value) * dead) / (1 - dead);
};

export function snapshotPad(pad: Pick<Gamepad, "axes" | "buttons">): PadSnapshot {
  return { axes: [...pad.axes], buttons: pad.buttons.map((button) => Math.max(button.value, button.pressed ? 1 : 0)) };
}

/**
 * Left stick sets the rudder where it points (it centres itself), d-pad turns it like the keys. Right trigger
 * pulls the sheet in, left trigger eases it. Bumpers or the right stick hike. A centres the rudder.
 */
export function padIntent(pad: PadSnapshot): Intent {
  const stick = axis(pad, 0, STICK_DEAD);
  const lean = axis(pad, 2, 0.35);
  const bumpers = Number(pressed(pad, PAD.rb)) - Number(pressed(pad, PAD.lb));
  const trigger = (index: number) => Math.max(0, ((pad.buttons[index] ?? 0) - 0.08) / 0.92);
  const sheet = trigger(PAD.lt) - trigger(PAD.rt);
  return {
    turn: Number(pressed(pad, PAD.right)) - Number(pressed(pad, PAD.left)),
    helm: stick === 0 ? null : clamp(stick, -1, 1),
    sheet: Math.abs(sheet) < 0.05 ? 0 : clamp(sheet, -1, 1),
    lean: bumpers || (lean === 0 ? 0 : Math.sign(lean)),
    centre: pressed(pad, PAD.a),
  };
}

/** Turns a player's intent into the sim's input, filling in whatever their assists look after. */
export function boatInput(boat: Pick<Boat, "steer" | "sheet" | "from" | "heading" | "heel" | "weight" | "speed" | "windHeel" | "tack">,
  intent: Intent, assists: Assists): BoatInput {
  let turn = intent.turn;
  if (intent.helm !== null) turn = clamp((intent.helm * 0.92 - boat.steer) * 8, -1, 1);
  else if (turn === 0 && assists.helm) turn = Math.abs(boat.steer) < 0.01 ? 0 : clamp(-boat.steer * 5, -1, 1);
  let sheet = intent.sheet;
  if (sheet === 0 && assists.trim) {
    const trim = sheetForWind(Math.abs(difference(boat.from, boat.heading))) - boat.sheet;
    sheet = Math.abs(trim) > 0.024 ? Math.sign(trim) : 0;
  }
  let lean = intent.lean;
  let fore = 0;
  if (assists.hike) {
    const seat = bestSeat(boat, raceSeats(boat));
    // A lean of 0 is the race's resting seat to windward, so only ask for the others.
    if (lean === 0) lean = Math.abs(seat.weight - windwardSide(boat) * SEATED_HIKE) < 1e-6 ? 0 : seat.weight;
    fore = seat.fore;
  }
  return { turn, lean, fore, sheet, center: intent.centre && intent.helm === null };
}

export type NavDirection = "up" | "down" | "left" | "right";
export interface NavEvents { move: NavDirection | null; confirm: boolean; back: boolean; start: boolean }

const FIRST_REPEAT = 0.38;
const NEXT_REPEAT = 0.13;

/** Turns one pad's held buttons into menu presses: edges for A, B and Start, and a held direction that repeats. */
export class PadNav {
  private held = new Set<number>();
  private direction: NavDirection | null = null;
  private repeatAt = 0;
  /** A pad that had A held when the menu appeared must let go first, so one press does not count twice. */
  primed = false;

  update(pad: PadSnapshot, now: number): NavEvents {
    const edge = (index: number) => {
      const on = pressed(pad, index);
      const was = this.held.has(index);
      if (on) this.held.add(index);
      else this.held.delete(index);
      return on && !was;
    };
    const confirm = edge(PAD.a);
    const back = edge(PAD.b);
    const start = edge(PAD.start) || edge(PAD.back);
    const x = axis(pad, 0, 0.5), y = axis(pad, 1, 0.5);
    const direction: NavDirection | null = pressed(pad, PAD.up) || y < 0 ? "up"
      : pressed(pad, PAD.down) || y > 0 ? "down"
      : pressed(pad, PAD.left) || x < 0 ? "left"
      : pressed(pad, PAD.right) || x > 0 ? "right" : null;
    let move: NavDirection | null = null;
    if (direction !== this.direction) {
      this.direction = direction;
      move = direction;
      this.repeatAt = now + FIRST_REPEAT;
    } else if (direction && now >= this.repeatAt) {
      move = direction;
      this.repeatAt = now + NEXT_REPEAT;
    }
    return { move, confirm, back, start };
  }
}

/** Short words for a control, shown on the setup cards. */
export function controlLabel(id: ControlId, padName?: string) {
  if (id === "keys-left" || id === "keys-right") return KEY_LAYOUTS[id].label;
  const index = Number(id.slice(4));
  return `Gamepad ${index + 1}` + (padName ? ` (${shortPadName(padName)})` : "");
}

export function shortPadName(id: string) {
  const name = id.replace(/\(.*?\)/g, "").replace(/\s+/g, " ").trim();
  return name.length > 22 ? name.slice(0, 21) + "…" : name || "pad";
}

export const padIndex = (id: ControlId) => id.startsWith("pad-") ? Number(id.slice(4)) : -1;

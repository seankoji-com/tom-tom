// Touch helm: a tiller to drag and a mainsheet to haul, instead of tapping helm and sheet pads.
//
// Tiller: drag the tiller extension left or right from anywhere along the bottom of the screen. It is a real tiller:
// push it to port (left) and the boat turns to starboard. Let go and it springs back to the middle.
// Mainsheet: the rope hangs from a block on the right. Pull it down to sheet in, push it up to ease, and let go to
// leave it cleated where it is. A quick flick up lets the sheet run out. The more sheet is in, the longer the tail.
//
// Both work through closed loops over the sim's ←/→ and ↑/↓ keys, as the gamepad's stick does, so every change is a
// tick-stamped key event and recorded races replay exactly.
import { sheetForWind } from "./sim/boat";
import { clamp, difference } from "./sim/math";
import { TICK, type Key, type RaceState } from "./sim/race";
import { INPUT_MODE_EVENT, type InputSink } from "./input";
import { Keys, STEER_RATE, SteerLoop } from "./gamepad";

/** Degrees the drawn tiller swings at full rudder. */
export const TILLER_SWING = 40;

/** Rudder asked for by a tiller drag `dx` px from where it was grabbed. Tiller left (dx < 0) steers to starboard. */
export function tillerTarget(from: number, dx: number, span: number) {
  return clamp(from - dx / Math.max(1, span), -1, 1);
}

/** Sheet (0 hard in … 1 eased) asked for by a rope drag `dy` px from where it was grabbed. Down hauls in. */
export function ropeTarget(from: number, dy: number, travel: number) {
  return clamp(from - dy / Math.max(1, travel), 0, 1);
}

/** How far a flick that leaves the thumb at `speed` px/ms (negative is up) lets the sheet run, as a sheet fraction. */
export function flickRun(speed: number, travel: number) {
  if (speed > -0.5) return 0;
  return clamp((-speed - 0.3) * 160 / Math.max(1, travel), 0, 1);
}

/** Good-trim band on the sheet scale, matching the keyboard HUD's green band. */
export function trimBand(state: Pick<RaceState, "boat">) {
  const ideal = sheetForWind(Math.abs(difference(state.boat.heading, state.boat.from)));
  return { start: Math.max(0, ideal - 0.08 - 0.24 * 0.33), end: Math.min(1, ideal + 0.035 + 0.28 * 0.34) };
}

/** How far the sheet may sit from the rope's goal before the loop hauls or eases again. */
const SHEET_MARGIN = 0.02;

/**
 * Holds the sheet at a target using only the sim's ↑ (in) and ↓ (ease) keys. Presses toward the target, lets go on
 * reaching or crossing it, and only presses again past a wider margin, so a thumb held still does not chatter.
 * Returns −1 to sheet in, 1 to ease, 0 to leave it.
 */
export class SheetLoop {
  dir: -1 | 0 | 1 = 0;
  /** The last update got to the target it was working towards (or passed it): the sheet can be cleated there. */
  reached = false;
  private target: number | null = null;
  /** Stopped at the target: stay stopped until the thumb moves it, however far one long frame carried the sheet. */
  private settled = false;
  update(target: number | null, sheet: number): -1 | 0 | 1 {
    const moved = target !== this.target;
    this.target = target;
    this.reached = false;
    if (moved) this.settled = false;
    if (target === null) return this.dir = 0;
    if (this.settled) {
      this.reached = true;
      return this.dir = 0;
    }
    // Hard in or right out: keep pulling until the sim's own end stops the sheet.
    if (target <= 0) return this.dir = sheet > 0 ? -1 : 0;
    if (target >= 1) return this.dir = sheet < 1 ? 1 : 0;
    const error = target - sheet;
    const side = Math.sign(error) as -1 | 0 | 1;
    const far = Math.abs(error) > SHEET_MARGIN;
    if (this.dir === 0) {
      if (far) this.dir = side;
    } else if (side !== this.dir || Math.abs(error) < 0.004) {
      // The thumb reversed: turn straight round. Passing a target that stayed put (a long frame) stops there,
      // or a slow frame rate would see-saw across it.
      this.reached = this.settled = !(moved && far);
      this.dir = this.reached ? 0 : side;
    }
    return this.dir;
  }
  reset() { this.dir = 0; this.target = null; this.reached = this.settled = false; }
}

interface Drag { id: number; from: number; at: number; valid: boolean }

/**
 * The tiller and rope without the page: fed finger positions, it says which sim keys to hold each frame.
 * `span` is the drag (px) for full rudder from the middle; `travel` the rope (px) between hard in and fully eased.
 */
export class TouchHelm {
  span = 100;
  travel = 200;
  readonly steer = new SteerLoop();
  readonly sheet = new SheetLoop();
  private tiller: Drag | null = null;
  private rope: Drag | null = null;
  /** Rudder the tiller asks for while held. */
  tillerGoal: number | null = null;
  /** Sheet the rope asks for; it stays set after the thumb lifts until the sheet gets there. */
  ropeGoal: number | null = null;
  /** The tiller was let go: steer back to the middle, then centre exactly. */
  private springing = false;
  /** Side of the middle the spring started from, and the rudder it last pushed (to notice a rudder that won't move). */
  private springSide = 0;
  private springPushed: number | null = null;
  private centreTick = -1;
  private trail: { y: number; t: number }[] = [];

  grabTiller(id: number, x: number, state: RaceState) {
    this.tiller = { id, from: this.tillerGoal ?? state.boat.steer, at: x, valid: true };
    this.springing = false;
  }
  moveTiller(id: number, x: number) {
    const drag = this.tiller;
    if (!drag || drag.id !== id || !drag.valid) return;
    this.tillerGoal = tillerTarget(drag.from, x - drag.at, this.span);
  }
  releaseTiller(id: number) {
    if (!this.tiller || this.tiller.id !== id) return;
    this.tiller = null;
    this.spring();
  }
  private spring() {
    this.tillerGoal = null;
    this.steer.reset();
    this.springing = true;
    this.springSide = 0;
    this.springPushed = null;
  }
  grabRope(id: number, y: number, t: number, state: RaceState) {
    this.rope = { id, from: this.ropeGoal ?? state.boat.sheet, at: y, valid: true };
    this.trail = [{ y, t }];
  }
  moveRope(id: number, y: number, t: number) {
    const drag = this.rope;
    if (!drag || drag.id !== id || !drag.valid) return;
    this.ropeGoal = ropeTarget(drag.from, y - drag.at, this.travel);
    this.trail.push({ y, t });
    while (this.trail.length > 2 && t - this.trail[0].t > 90) this.trail.shift();
  }
  releaseRope(id: number, t: number) {
    const drag = this.rope;
    if (!drag || drag.id !== id) return;
    this.rope = null;
    const first = this.trail[0], last = this.trail.at(-1);
    if (drag.valid && first && last && t - last.t < 60 && last.t > first.t) {
      const run = flickRun((last.y - first.y) / (last.t - first.t), this.travel);
      if (run > 0) this.ropeGoal = Math.min(1, (this.ropeGoal ?? drag.from) + run);
    }
    this.trail = [];
  }
  get holdingTiller() { return this.tiller !== null; }
  get holdingRope() { return this.rope !== null; }

  /** A new race or lesson: the sim holds nothing. Fingers still down have to grab again. */
  restart() {
    if (this.tiller) this.tiller.valid = false;
    if (this.rope) this.rope.valid = false;
    this.tillerGoal = this.ropeGoal = null;
    this.springing = false;
    this.centreTick = -1;
    this.steer.reset();
    this.sheet.reset();
  }

  /**
   * The game stopped listening (pause, menu, another app): fingers have to grab again. The sheet stays where it is,
   * but a tiller that was held or swinging back still springs to the middle once sailing resumes, so the boat
   * never comes back from a pause stuck turning.
   */
  drop() {
    const centre = this.tiller !== null || this.tillerGoal !== null || this.springing;
    this.tiller = this.rope = null;
    this.trail = [];
    this.ropeGoal = null;
    this.sheet.reset();
    this.steer.reset();
    this.tillerGoal = null;
    if (centre) this.spring();
  }

  /**
   * Keys to hold this frame. `ticks` is how many sim ticks passed since the last frame. `coachHolds` is First Sail,
   * whose coach only moves the boat while a steering key is held and waits for a centre press: there the tiller
   * holds its key for as long as it is pushed over, and centres the moment it is let go. `coached` is a coached
   * lesson, whose checkpoints can hold the boat until the sailor steers one way: a tiller let go there centres at
   * once, so its swing back can never count as the turn a checkpoint is (or is about to start) waiting for.
   */
  frame(state: RaceState, tick: number, ticks: number, crewTrims: boolean, coachHolds = false, coached = false): Set<Key> {
    const want = new Set<Key>();
    const { boat } = state;
    if (this.tillerGoal !== null) {
      if (coachHolds) {
        if (Math.abs(this.tillerGoal) > 0.15) want.add(this.tillerGoal < 0 ? "ArrowLeft" : "ArrowRight");
      } else {
        const helm = this.steer.update(this.tillerGoal, boat.steer, ticks, false);
        if (helm.dir) want.add(helm.dir < 0 ? "ArrowLeft" : "ArrowRight");
      }
    } else if (this.springing) {
      // Swing back at the rudder's own rate, then a centre press lands it exactly in the middle: once within a
      // step of it, once past it, or if the rudder stopped answering.
      const step = STEER_RATE * TICK * clamp(ticks, 1, 4);
      const side = Math.sign(boat.steer);
      if (!this.springSide) this.springSide = side;
      const stuck = this.springPushed !== null && ticks > 0 && boat.steer === this.springPushed;
      // From physics 6 the sim eases a let-go rudder back by itself, so one centre press is the whole spring.
      if ((state.physics ?? 0) >= 6 || coachHolds || coached || !side || side !== this.springSide || Math.abs(boat.steer) <= step || stuck) {
        this.springing = false;
        this.springPushed = null;
        this.centreTick = tick;
      } else {
        want.add(side > 0 ? "ArrowLeft" : "ArrowRight");
        this.springPushed = boat.steer;
      }
    }
    if (tick <= this.centreTick && !want.size) want.add("c");
    if (crewTrims) {
      this.ropeGoal = null;
      this.sheet.reset();
    } else {
      const dir = this.sheet.update(this.ropeGoal, boat.sheet);
      if (dir < 0) want.add("ArrowUp");
      else if (dir > 0) want.add("ArrowDown");
      // Reached and let go: the sheet is cleated, and the rope shows the sim's sheet from here on.
      else if (!this.rope && this.ropeGoal !== null && (this.sheet.reached || Math.abs(this.ropeGoal - boat.sheet) <= SHEET_MARGIN ||
        this.ropeGoal <= 0 || this.ropeGoal >= 1)) this.ropeGoal = null;
    }
    return want;
  }
}

// ---------------------------------------------------------------- page

const px = (value: number) => Math.round(value * 10) / 10 + "px";

/**
 * Wires the tiller (#tiller) and rope (#rope) into the game. `active` is true while a race or lesson is being sailed;
 * `coachHolds` while sailing First Sail, `coached` in a coached lesson (see TouchHelm.frame).
 */
export function bindTouchHelm(sink: InputSink, state: () => RaceState, active: () => boolean, coachHolds: () => boolean,
  coached: () => boolean) {
  const tillerEl = document.querySelector<HTMLElement>("#tiller");
  const ropeEl = document.querySelector<HTMLElement>("#rope");
  if (!tillerEl || !ropeEl) return;
  const arm = tillerEl.querySelector<SVGGElement>(".tiller-arm")!;
  const ghost = tillerEl.querySelector<SVGGElement>(".tiller-ghost")!;
  const svg = tillerEl.querySelector<SVGSVGElement>("svg")!;
  const line = ropeEl.querySelector<HTMLElement>(".rope-tail")!;
  const band = ropeEl.querySelector<HTMLElement>(".rope-trim")!;
  const helm = new TouchHelm();
  const keys = new Keys(sink);
  /** Sheave centre and the shortest tail, px from the top of the rope area. */
  const TOP = 27, MIN_TAIL = 22, FOOT = 12;
  let seen: RaceState | null = null;
  let lastTick: number | null = null;
  let buzzAt = 0;
  const drawn = { arm: NaN, ghost: "", tail: -1, band: "-" };

  const measure = () => {
    // Full rudder where the drawn grip reaches (90 × sin 40° in the drawing's units), so the tiller follows the thumb.
    const box = svg.getBoundingClientRect();
    const scale = Math.min(box.width / 184, box.height / 108);
    if (scale > 0) helm.span = clamp(58 * scale, 50, 130);
    helm.travel = Math.max(60, ropeEl.clientHeight - TOP - MIN_TAIL - FOOT);
  };
  new ResizeObserver(measure).observe(ropeEl);
  new ResizeObserver(measure).observe(tillerEl);

  const pointer = (el: HTMLElement, down: (e: PointerEvent) => void, move: (e: PointerEvent) => void, up: (e: PointerEvent) => void) => {
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (!active()) return;
      el.setPointerCapture(e.pointerId);
      el.classList.add("active");
      down(e);
    });
    el.addEventListener("pointermove", (e) => { if (el.hasPointerCapture(e.pointerId)) move(e); });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
      el.addEventListener(type, (e) => {
        up(e);
        el.classList.remove("active");
      });
    }
  };
  pointer(tillerEl, (e) => helm.grabTiller(e.pointerId, e.clientX, state()), (e) => helm.moveTiller(e.pointerId, e.clientX),
    (e) => helm.releaseTiller(e.pointerId));
  pointer(ropeEl, (e) => helm.grabRope(e.pointerId, e.clientY, e.timeStamp, state()), (e) => {
    const before = helm.ropeGoal;
    helm.moveRope(e.pointerId, e.clientY, e.timeStamp);
    // A light buzz as each arm's length of rope comes in, where the device can.
    if (before !== null && helm.ropeGoal !== null && Math.abs(helm.ropeGoal - buzzAt) > 0.1) {
      buzzAt = helm.ropeGoal;
      try { navigator.vibrate?.(8); } catch { /* No vibration here. */ }
    }
  }, (e) => helm.releaseRope(e.pointerId, e.timeStamp));

  const letGo = () => {
    keys.releaseAll();
    helm.drop();
    tillerEl.classList.remove("active");
    ropeEl.classList.remove("active");
  };
  /** The keyboard took over and the tiller and rope are hidden: let go of whatever they held, rudder and all. */
  const standDown = () => {
    if (!keys.held.size && !helm.holdingTiller && !helm.holdingRope && helm.tillerGoal === null && helm.ropeGoal === null) return;
    keys.releaseAll();
    helm.restart();
    tillerEl.classList.remove("active");
    ropeEl.classList.remove("active");
  };
  // Straight away, before the key that switched modes is pressed in the sim, so letting go never cancels it.
  window.addEventListener(INPUT_MODE_EVENT, () => { if (!document.body.classList.contains("touch")) standDown(); });
  window.addEventListener("blur", letGo);
  document.addEventListener("visibilitychange", () => { if (document.hidden) letGo(); });

  function draw(st: RaceState) {
    const angle = Math.round(-st.boat.steer * TILLER_SWING * 10) / 10;
    if (angle !== drawn.arm) {
      drawn.arm = angle;
      arm.setAttribute("transform", `rotate(${angle})`);
    }
    const goal = helm.tillerGoal === null ? "" : `rotate(${Math.round(-helm.tillerGoal * TILLER_SWING * 10) / 10})`;
    if (goal !== drawn.ghost) {
      drawn.ghost = goal;
      if (goal) ghost.setAttribute("transform", goal);
      ghost.style.display = goal ? "" : "none";
    }
    const tail = MIN_TAIL + (1 - st.boat.sheet) * helm.travel;
    if (Math.abs(tail - drawn.tail) > 0.2) {
      drawn.tail = tail;
      line.style.height = px(tail);
    }
    const { start, end } = trimBand(st);
    const trim = st.boat.trimState === "into wind" ? "" : px(TOP + MIN_TAIL + (1 - end) * helm.travel) + " " + px((end - start) * helm.travel);
    if (trim !== drawn.band) {
      drawn.band = trim;
      band.style.display = trim ? "" : "none";
      if (trim) {
        const [top, height] = trim.split(" ");
        band.style.top = top;
        band.style.height = height;
      }
    }
  }

  function frame() {
    requestAnimationFrame(frame);
    if (!document.body.classList.contains("touch")) {
      standDown();
      return;
    }
    const st = state();
    if (st !== seen) {
      seen = st;
      keys.forget();
      helm.restart();
      lastTick = null;
    }
    const tick = sink.tick();
    const ticks = lastTick === null ? 1 : Math.max(0, tick - lastTick);
    if (lastTick !== null && tick < lastTick) keys.forget();
    lastTick = tick;
    const sailing = active() && st.mode === "sailing" && !st.boat.finished;
    if (sailing) keys.set(helm.frame(st, tick, ticks, st.assistance === "fun", coachHolds(), coached()));
    else if (keys.held.size || helm.tillerGoal !== null || helm.ropeGoal !== null) letGo();
    draw(st);
  }
  measure();
  requestAnimationFrame(frame);
}

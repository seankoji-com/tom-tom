// Draws the race between its sim ticks, so boats move evenly at any display rate.
//
// The sim steps 60 times a second and screens refresh at 60, 90, 120 or 144. Drawn as the last tick left them, the
// boats and the camera behind them would stand still for some frames and jump on others while the water ran on: every
// second frame on a 120 Hz screen. So the picture runs up to one tick behind the sim, part way from the tick before
// to the last one.
import type { Boat } from "../sim/boat";
import { difference, wrap } from "../sim/math";
import type { Pass } from "../sim/wash";

/** Numbers kept for each boat, and for a powerboat after them. */
const FIELDS = 5;
/** Further than any boat sails in a tick, metres: one that has moved this far has been put somewhere else. */
const JUMP = 1;
/** Degrees a boat may turn or heel in a tick. More is the sim setting her upright, not a roll to be drawn. */
const SNAP = 6;

type Placed = Pick<Boat, "x" | "z" | "heading" | "heel" | "trimPitch">;

function keep(into: number[], at: number, boat: Placed) {
  into[at] = boat.x;
  into[at + 1] = boat.z;
  into[at + 2] = boat.heading;
  into[at + 3] = boat.heel;
  into[at + 4] = boat.trimPitch ?? 0;
}

/** Whether a boat is no longer where she was taken down: something other than a step has moved, turned or righted her. */
function moved(boat: Placed, now: number[], at: number) {
  return boat.x !== now[at] || boat.z !== now[at + 1] || boat.heading !== now[at + 2] || boat.heel !== now[at + 3]
    || (boat.trimPitch ?? 0) !== now[at + 4];
}

/** Puts a boat `t` of the way from where she was to where she is, unless she jumped. */
function between(boat: Placed, was: number[], now: number[], at: number, t: number) {
  const dx = now[at] - was[at], dz = now[at + 1] - was[at + 1];
  if (Math.abs(dx) + Math.abs(dz) > JUMP) return;
  boat.x = was[at] + dx * t;
  boat.z = was[at + 1] + dz * t;
  const turn = difference(now[at + 2], was[at + 2]);
  if (Math.abs(turn) < SNAP) boat.heading = wrap(was[at + 2] + turn * t);
  const roll = now[at + 3] - was[at + 3];
  if (Math.abs(roll) < SNAP) boat.heel = was[at + 3] + roll * t;
  if (boat.trimPitch !== undefined) boat.trimPitch = was[at + 4] + (now[at + 4] - was[at + 4]) * t;
}

/**
 * The last two ticks of whatever is being sailed. `note` it after every step; around drawing a frame, `place` the
 * boats and then `restore` them. They are moved in place, so everything that knows a boat by its object still does,
 * and put back to the very numbers the sim left, so a race still replays exactly.
 */
export class Glide {
  private state: object | null = null;
  private tick = NaN;
  /** The tick `was` belongs to. The same as `tick` once a race is over: her clock stops, and the boats sail on. */
  private tickWas = NaN;
  private was: number[] = [];
  private now: number[] = [];
  private count = 0;
  private pass: Pass | null = null;
  private passWas = { x: 0, z: 0, age: 0 };
  private passNow = { x: 0, z: 0, age: 0 };
  private placed: readonly Boat[] | null = null;
  private placedPass: Pass | null = null;

  /** Takes down where everything is after a step. Two ticks that do not follow on are not joined up. */
  note(state: { tick: number }, boats: readonly Boat[], pass: Pass | null = null) {
    const follows = state === this.state && boats.length === this.count && state.tick - this.tick <= 1 && state.tick >= this.tick;
    [this.was, this.now] = [this.now, this.was];
    for (let i = 0; i < boats.length; i++) keep(this.now, i * FIELDS, boats[i]);
    if (!follows) for (let i = 0; i < boats.length * FIELDS; i++) this.was[i] = this.now[i];
    [this.passWas, this.passNow] = [this.passNow, this.passWas];
    if (pass) {
      Object.assign(this.passNow, { x: pass.x, z: pass.z, age: pass.age });
      if (!follows || pass !== this.pass) Object.assign(this.passWas, this.passNow);
    }
    this.pass = pass;
    this.state = state;
    this.tickWas = follows ? this.tick : state.tick;
    this.tick = state.tick;
    this.count = boats.length;
  }

  /**
   * Moves the boats to `fraction` of the way from the tick before to the last one, 0 to 1, and returns the tick that
   * is, for whatever else is drawn from the race's time. A race not noted at this tick is drawn as it stands.
   */
  place(state: { tick: number }, boats: readonly Boat[], fraction: number, pass: Pass | null = null): number {
    this.restore();
    if (state !== this.state || state.tick !== this.tick || boats.length !== this.count || !(fraction < 1)) return state.tick;
    const t = Math.max(0, fraction);
    for (let i = 0; i < boats.length; i++) {
      const at = i * FIELDS;
      // Changed between steps: she is drawn as she now stands, and `restore` must not undo it.
      if (moved(boats[i], this.now, at)) {
        keep(this.now, at, boats[i]);
        keep(this.was, at, boats[i]);
      }
      between(boats[i], this.was, this.now, at, t);
    }
    this.placed = boats;
    if (pass && pass === this.pass) {
      const { passWas: a, passNow: b } = this;
      if (pass.x !== b.x || pass.z !== b.z || pass.age !== b.age) {
        Object.assign(b, { x: pass.x, z: pass.z, age: pass.age });
        Object.assign(a, b);
      }
      pass.x = a.x + (b.x - a.x) * t;
      pass.z = a.z + (b.z - a.z) * t;
      pass.age = a.age + (b.age - a.age) * t;
      this.placedPass = pass;
    }
    return this.tickWas + (state.tick - this.tickWas) * t;
  }

  /** Puts everything back where the sim left it. */
  restore() {
    if (this.placed) {
      for (let i = 0; i < this.placed.length; i++) {
        const boat = this.placed[i], at = i * FIELDS;
        boat.x = this.now[at];
        boat.z = this.now[at + 1];
        boat.heading = this.now[at + 2];
        boat.heel = this.now[at + 3];
        if (boat.trimPitch !== undefined) boat.trimPitch = this.now[at + 4];
      }
      this.placed = null;
    }
    if (this.placedPass) Object.assign(this.placedPass, this.passNow);
    this.placedPass = null;
  }
}

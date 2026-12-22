// How a sailor's body carries on when the boat moves under it. Pure numbers: no Three.js.
//
// The trunk is a weight on a springy base. The boat rolls, pitches, lifts and surges; the body follows late, goes
// past, and settles, and the head, which people hold level, moves less than the trunk. The rig lays the result over
// the pose of the sim tick (SailorRig.sway). It is worked out per drawn frame from the boat as drawn, waves and all,
// and nothing in the sim or in the tick's pose reads it.
import { ease } from "./dims";

/** The boat's motion as drawn this frame. */
export interface DeckMotion {
  /** Roll and pitch of the deck, radians, as rotations about the boat's +Z and +X. */
  roll: number;
  pitch: number;
  /** Height of the boat, metres. */
  height: number;
  /** Speed ahead, metres per second. */
  speed: number;
}

/** What the rig adds to the tick's pose. Angles in radians, about the boat's axes as in DeckMotion. */
export interface SwayPose {
  side: number;
  fore: number;
  twist: number;
  headSide: number;
  headFore: number;
  /** Small movements of the sheet hand (or the crew's free hand), metres, and of the elbows, −1 … 1. */
  handUp: number;
  handIn: number;
  elbows: number;
}

/** Most the body leans off its pose, radians: about 14°. */
export const SWAY_LIMIT = 0.24;
const STEP = 1 / 120;

/** A damped spring that follows a moving target late and overshoots it. */
class Follower {
  at = 0;
  private pace = 0;
  private readonly stiff: number;
  private readonly drag: number;
  constructor(hertz: number, damping: number) {
    const w = 2 * Math.PI * hertz;
    this.stiff = w * w;
    this.drag = 2 * damping * w;
  }
  step(target: number, dt: number) {
    this.pace += (this.stiff * (target - this.at) - this.drag * this.pace) * dt;
    this.at += this.pace * dt;
  }
  reset(at: number) {
    this.at = at;
    this.pace = 0;
  }
}

/** Bends a value smoothly to within ±limit. */
const soft = (value: number, limit: number) => limit * Math.tanh(value / limit);
/** Slow wandering between about −1 and 1 that does not visibly repeat. */
const wander = (t: number, phase: number) =>
  0.5 * Math.sin(t * 0.73 + phase) + 0.3 * Math.sin(t * 1.27 + phase * 2.3) + 0.2 * Math.sin(t * 2.11 + phase * 3.7);

export class Sway {
  readonly pose: SwayPose = { side: 0, fore: 0, twist: 0, headSide: 0, headFore: 0, handUp: 0, handIn: 0, elbows: 0 };
  // The body in the world's frame, each following the boat; and the boat's own steady attitude, which the seat pose
  // already allows for, so that only changes sway anyone.
  private readonly roll = new Follower(0.8, 0.3);
  private readonly pitch = new Follower(0.9, 0.34);
  private readonly lift = new Follower(1.3, 0.35);
  private readonly surge = new Follower(0.7, 0.45);
  private readonly headRoll = new Follower(1.7, 0.55);
  private readonly headPitch = new Follower(1.7, 0.55);
  private steadyRoll = 0;
  private steadyPitch = 0;
  private started = false;

  /** @param phase sets this sailor's idle movements apart from the others' */
  constructor(private readonly phase: number) {}

  reset() {
    this.started = false;
  }

  update(deck: DeckMotion, time: number, dt: number): SwayPose {
    if (!this.started) {
      this.started = true;
      this.steadyRoll = deck.roll;
      this.steadyPitch = deck.pitch;
      this.lift.reset(deck.height);
      this.surge.reset(deck.speed);
      for (const f of [this.roll, this.pitch, this.headRoll, this.headPitch]) f.reset(0);
    }
    this.steadyRoll = ease(this.steadyRoll, deck.roll, 0.6, dt);
    this.steadyPitch = ease(this.steadyPitch, deck.pitch, 0.6, dt);
    const roll = deck.roll - this.steadyRoll;
    const pitch = deck.pitch - this.steadyPitch;
    // Small fixed steps, so a slow display feels the same springs as a fast one.
    const steps = Math.ceil(Math.min(dt, 0.25) / STEP - 1e-6);
    const step = steps > 0 ? Math.min(dt, 0.25) / steps : 0;
    for (let i = 0; i < steps; i++) {
      // The body rides only part of the way with the deck: balance keeps it nearer upright.
      this.roll.step(0.35 * roll, step);
      this.pitch.step(0.35 * pitch, step);
      this.lift.step(deck.height, step);
      this.surge.step(deck.speed, step);
      this.headRoll.step(0.4 * (this.roll.at - roll), step);
      this.headPitch.step(0.4 * (this.pitch.at - pitch), step);
    }
    const t = time;
    const p = this.phase;
    // Sinking under the body as she lifts folds it forward a little; dropping away stretches it up.
    const sunk = Math.max(-0.07, Math.min(0.07, deck.height - this.lift.at));
    // Picking up speed leaves the body behind: aft is +Z, and a turn about +X takes the head that way.
    const left = Math.max(-0.5, Math.min(0.5, deck.speed - this.surge.at));
    const pose = this.pose;
    pose.side = soft(2.2 * (this.roll.at - roll) + 0.022 * wander(t, p), SWAY_LIMIT);
    pose.fore = soft(2.2 * (this.pitch.at - pitch) - 0.9 * sunk + 0.16 * left + 0.018 * wander(t * 0.8, p + 2), SWAY_LIMIT);
    pose.twist = 0.06 * wander(t * 0.6, p + 4);
    pose.headSide = soft(2 * this.headRoll.at, SWAY_LIMIT) + 0.02 * wander(t * 0.7, p + 5);
    pose.headFore = soft(2 * this.headPitch.at, SWAY_LIMIT) - 0.5 * sunk + 0.025 * wander(t * 0.9, p + 6);
    // Every so often the free hand shifts its hold.
    const turn = (t + p * 1.9) % 7.3;
    const shift = turn < 1.5 ? Math.sin((Math.PI * turn) / 1.5) ** 2 : 0;
    pose.handUp = 0.012 * wander(t * 1.1, p + 7) + 0.05 * shift;
    pose.handIn = 0.012 * wander(t * 0.9, p + 8) + 0.035 * shift;
    pose.elbows = wander(t * 0.8, p + 9);
    return pose;
  }
}

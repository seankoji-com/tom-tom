/**
 * A critically damped spring: it closes on its goal as fast as it can without swinging past. Each step is solved
 * exactly, taking the goal to have moved evenly since the last one, so it follows the same path at any frame rate.
 */
export class Spring {
  x = 0;
  private v = 0;
  private goal = 0;
  constructor(private readonly rate: number) {}

  /** Put it on its goal, at rest. */
  snap(goal: number) {
    this.x = this.goal = goal;
    this.v = 0;
    return goal;
  }

  step(goal: number, dt: number) {
    if (dt <= 0) return this.x;
    const w = this.rate;
    const slope = (goal - this.goal) / dt;
    // How far it is from the path it would settle into behind a goal moving at `slope`.
    const e = this.x - (this.goal - 2 * slope / w);
    const b = this.v - slope + w * e;
    const decay = Math.exp(-w * dt);
    this.x = goal - 2 * slope / w + (e + b * dt) * decay;
    this.v = slope + (b - w * (e + b * dt)) * decay;
    this.goal = goal;
    return this.x;
  }

  /** Follows an angle in degrees the short way round. `x` is left unwrapped. */
  turn(angle: number, dt: number) {
    return this.step(this.goal + (((angle - this.goal) % 360) + 540) % 360 - 180, dt);
  }
}

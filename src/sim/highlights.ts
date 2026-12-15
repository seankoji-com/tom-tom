import { raceProgress } from "./boat";
import type { RaceState } from "./race";
import { difference } from "./math";

/** Sample at 5 Hz. Crossing tracks swap places briefly, so wait for a clear lead. */
export class Highlights {
  private ahead = new Set<number>();
  private level = new Map<number, number>();
  private tack?: { tick: number; side: string };
  private side = "";
  private flat = 0;
  private nextCall = 0;
  passes = new Set<number>();
  cleanTacks = 0;
  streak = false;
  caughtGust = false;
  cheer = "";
  until = 0;

  observe({ boat, rivals, tick, wind, sailors }: RaceState) {
    if (boat.recover || sailors[0].penalty) {
      this.flat = 0;
      this.tack = undefined;
      this.side = "";
      this.level.clear();
      return;
    }
    if (tick % 12 || !boat.phase || boat.finished) return;
    const drawing = boat.trimState === "drawing" && Math.abs(boat.heel) < 15;
    const angle = Math.abs(difference(boat.heading, boat.from));
    if (this.side && this.side !== boat.tack && angle < 75) this.tack = { side: boat.tack, tick };
    this.side = boat.tack;
    const reward = (text: string) => {
      if (tick < this.nextCall) return;
      this.cheer = text;
      this.until = tick + 120;
      this.nextCall = tick + 360;
    };
    if (this.tack && this.tack.side === boat.tack && tick - this.tack.tick < 360 &&
        angle >= 45 && angle < 80 && drawing && boat.speed > 1.45 && Math.abs(boat.steer) < .1) {
      this.tack = undefined;
      this.cleanTacks++;
      reward("Nice tack! Full sail and moving again.");
    }
    this.flat = drawing ? this.flat + 12 : 0;
    if (!this.streak && this.flat >= 600) {
      this.streak = true;
      reward("Nice balance! Ten seconds flat with a full sail.");
    }
    if (drawing && !this.caughtGust && boat.wind > wind.speed * 1.13) {
      this.caughtGust = true;
      reward("Nice! You caught a gust and kept her flat.");
    }
    const progress = raceProgress(boat);
    rivals.forEach((other, i) => {
      if (!other.phase || other.finished) return;
      const lead = progress - raceProgress(other);
      if (lead < -.008) this.ahead.add(i);
      if (!this.ahead.has(i)) return;
      if (lead < .008) { this.level.delete(i); return; }
      const since = this.level.get(i) ?? tick;
      this.level.set(i, since);
      if (tick - since < 90) return;
      this.ahead.delete(i);
      this.level.delete(i);
      this.passes.add(i);
      reward("Nice pass! You’re ahead of " + other.entry!.name + ".");
    });
  }
}

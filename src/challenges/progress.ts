import { storageKey } from "../clubhouse/profiles";
import { challenges } from "./runner";

export const progressKey = "tom-tom-river-stars-v1";
export class LadderProgress {
  private best = new Map<string, number>();
  constructor() {
    try {
      const parsed = JSON.parse(localStorage.getItem(storageKey(progressKey)) ?? "{}");
      for (const { id } of challenges) {
        const n = parsed?.[id];
        if (Number.isInteger(n) && n >= 1 && n <= 3) this.best.set(id, n);
      }
    } catch { /* Keep sailing when storage is unavailable. */ }
  }
  stars(id: string) { return this.best.get(id) ?? 0; }
  get total() { return [...this.best.values()].reduce((sum, n) => sum + n, 0); }
  unlocked(i: number) { return challenges.slice(0, i).every(c => this.stars(c.id) > 0); }
  get club() { return this.unlocked(challenges.length); }
  award(id: string, stars: number) {
    if (stars <= this.stars(id)) return;
    this.best.set(id, stars);
    try { localStorage.setItem(storageKey(progressKey), JSON.stringify(Object.fromEntries(this.best))); } catch { /* Session best. */ }
  }
}

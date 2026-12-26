import { describe, expect, it } from "vitest";
import { AutoSharp } from "../src/render/auto-sharp";
import { ResolutionScaler } from "../src/render/scaler";

const FRAME = 1000 / 60;

/** Feeds frames until the picture changes, and says what to and after how long; null if it never does. */
function sail(auto: AutoSharp, seconds: number, dtMs: number, { card = null as number | null, eased = false, target = FRAME } = {}) {
  for (let ms = 0; ms < seconds * 1000; ms += dtMs) {
    const turned = auto.sample(dtMs, target, eased, card);
    if (turned !== null) return { sharp: turned, seconds: (ms + dtMs) / 1000 };
  }
  return null;
}

describe("the picture the game picks for itself", () => {
  it("starts Smooth and turns Sharp after a few seconds on time, where the card has time to spare", () => {
    const auto = new AutoSharp(null, true);
    expect(auto.sharp).toBe(false);
    const turned = sail(auto, 10, FRAME, { card: 6 });
    expect(turned?.sharp).toBe(true);
    expect(turned?.seconds).toBeGreaterThan(2);
    expect(turned?.seconds).toBeLessThan(4);
    expect(auto.sharp).toBe(true);
    expect(auto.deciding).toBe(false);
  });

  it("is spared the try where the card is busy already, or has yet to say", () => {
    expect(sail(new AutoSharp(null, true), 30, FRAME, { card: 13.9 })).toBeNull();
    expect(sail(new AutoSharp(null, true), 30, FRAME)).toBeNull();
  });

  it("goes by the frames alone where the card cannot be timed", () => {
    expect(sail(new AutoSharp(null, false), 10, FRAME)?.sharp).toBe(true);
  });

  it("is not tried while frames run late or the Smooth picture has been cut to keep up", () => {
    expect(sail(new AutoSharp(null, false), 30, 20)).toBeNull();
    expect(sail(new AutoSharp(null, false), 30, FRAME, { eased: true })).toBeNull();
    // One late window in three starts the count again.
    const auto = new AutoSharp(null, false);
    for (let i = 0; i < 6; i++) {
      expect(sail(auto, 1.6, FRAME)).toBeNull();
      expect(sail(auto, 0.8, 22)).toBeNull();
    }
  });

  it("goes by the screen's own pace on a faster and a slower one", () => {
    expect(sail(new AutoSharp(null, true), 10, 1000 / 120, { card: 5 })?.sharp).toBe(true);
    const slow = new AutoSharp(null, false);
    expect(sail(slow, 10, 20, { target: 20 })?.sharp).toBe(true);
    expect(sail(slow, 30, 20, { target: 20 })).toBeNull();
  });

  it("stays Sharp from one day to the next on a 50 Hz screen, whose own pace only the Smooth picture finds out", () => {
    let kept: string | null = null;
    for (const day of [1, 2, 3]) {
      const scaler = new ResolutionScaler({ quality: "high", devicePixelRatio: 2 }), auto = new AutoSharp(kept, false);
      for (let i = 0; i < 1500; i++) {
        if (!auto.sharp) scaler.sample(20);
        const turned = auto.sample(20, scaler.frameMs, scaler.pixelRatio < scaler.maxRatio, null);
        if (turned !== null) kept = turned ? "1" : "0";
      }
      expect(kept, "day " + day).toBe("1");
      expect(auto.sharp, "day " + day).toBe(true);
    }
  });

  it("goes back to Smooth where even frames are broken by stall after stall, but not for one now and then", () => {
    // On a 60 Hz screen, on a 50 Hz one whose pace is not yet known, and on one whose pace the Smooth picture found out.
    for (const [even, target] of [[FRAME, FRAME], [20, FRAME], [20, 20]]) {
      /** Even frames with one of `stallMs` in every `every`, until the picture changes; how many that took. */
      const stalling = (every: number, stallMs: number) => {
        const auto = new AutoSharp("1", false);
        for (let i = 1; i <= 3000; i++) if (auto.sample(i % every ? even : stallMs, target, false, null) === false) return i;
        return null;
      };
      const screen = `${even.toFixed(1)} ms frames, ${target.toFixed(1)} ms known`;
      expect(stalling(12, 200), screen).toBeLessThan(80);
      expect(stalling(12, 90), screen).toBeLessThan(110);
      expect(stalling(150, 200), screen).toBeNull();
      expect(stalling(12, 24), screen).toBeNull();
    }
  });

  it("is not put off by two hitches close together, as a race may start with", () => {
    const auto = new AutoSharp("1", false);
    expect(sail(auto, 0.3, FRAME)).toBeNull();
    for (const ms of [240, FRAME, 240]) expect(auto.sample(ms, FRAME, false, null)).toBeNull();
    expect(sail(auto, 10, FRAME)).toBeNull();
  });

  it("goes back to Smooth where every frame takes an age, but not for the page being put aside", () => {
    const auto = new AutoSharp("1", false);
    for (let i = 0; i < 20; i++) {
      expect(auto.sample(4000, FRAME, false, null)).toBeNull();
      expect(sail(auto, 0.3, FRAME)).toBeNull();
    }
    expect(auto.sharp).toBe(true);
    expect(sail(auto, 10, 300)?.seconds).toBeLessThan(1.5);
    expect(auto.sharp).toBe(false);
  });

  it("goes back to Smooth for good within two seconds if frames then run late, sooner if they run very late", () => {
    const auto = new AutoSharp(null, false);
    sail(auto, 10, FRAME);
    const back = sail(auto, 10, 26);
    expect(back?.sharp).toBe(false);
    expect(back?.seconds).toBeLessThan(2.1);
    expect(auto.sharp).toBe(false);
    expect(auto.deciding).toBe(false);
    expect(sail(auto, 60, FRAME)).toBeNull();

    const crawling = new AutoSharp("1", false);
    expect(sail(crawling, 10, 40)?.seconds).toBeLessThan(1.5);
  });

  it("forgives one late spell, a pause and a moment's hitch", () => {
    const auto = new AutoSharp("1", true);
    for (let i = 0; i < 5; i++) {
      expect(sail(auto, 0.9, 22)).toBeNull();
      auto.resetWindow();
      expect(auto.sample(5000, FRAME, false, null)).toBeNull();
      expect(sail(auto, 2, FRAME)).toBeNull();
    }
    expect(auto.sharp).toBe(true);
  });

  it("starts as it ended last time, and tries again after a failure only where the card can be timed first", () => {
    expect(new AutoSharp("1", true).sharp).toBe(true);
    expect(sail(new AutoSharp("0", false), 30, FRAME)).toBeNull();
    expect(new AutoSharp("0", false).deciding).toBe(false);
    expect(sail(new AutoSharp("0", true), 10, FRAME, { card: 6 })?.sharp).toBe(true);
    expect(sail(new AutoSharp("0", true), 30, FRAME, { card: 13 })).toBeNull();
  });
});

// Picks a Sharp picture over a Smooth one for a sailor who has chosen neither. Frames that keep coming on time say little
// about the time to spare, as the screen holds them back, so a Sharp picture is tried on the water and kept while it keeps
// up. A card known to be busy already is spared the try. Pure logic with no DOM dependencies.
import { percentile, screenPaced } from "./scaler";

export const AUTO_SHARP_KEY = "tom-tom-sharp-auto";

/** Frames skipped after a start, a pause or a change of picture, whose hiccups say nothing about the picture. */
const WARMUP_FRAMES = 12;
const WINDOW_MS = 750;
const LEAST_FRAMES = 12;
/** Windows in a row on time before a Sharp picture is tried, and late before it is given up. */
const CLEAN_WINDOWS = 3, LATE_WINDOWS = 2;
/** The most of a frame the card may spend on a Smooth picture and still have time for a Sharp one. */
const SPARE = 0.6;
/** Late, and so late that one window is enough, as shares of the frame there is time for. As the scaler has them. */
const LATE = 1.11, VERY_LATE = 1.68;
const CLEAN_AVERAGE = 1.05, CLEAN_P90 = 1.15;
/** A frame this long, ms, is a page that was put aside for a while, unless several come in a row: then it is the picture. */
const GAP_MS = 250, GAPS = 4;

export class AutoSharp {
  private on: boolean;
  /** Tried, and too slow: not tried again. */
  private settled: boolean;
  private warmup = WARMUP_FRAMES;
  private windowMs = 0;
  private frames: number[] = [];
  private card: number[] = [];
  private streak = 0;
  private gaps = 0;

  /**
   * `saved` is what came of it last time: "1" for Sharp, "0" for tried and too slow. `timed` says the card's own time is
   * known. Then a try that failed, perhaps on a computer busy with something else, can safely be made again another day.
   */
  constructor(saved: string | null, private readonly timed: boolean) {
    this.on = saved === "1";
    this.settled = saved === "0" && !timed;
  }

  get sharp() { return this.on; }
  /** Whether a Sharp picture may yet be tried, and the card's time is wanted. */
  get deciding() { return !this.on && !this.settled; }

  resetWindow() {
    this.warmup = WARMUP_FRAMES;
    this.streak = this.gaps = 0;
    this.clear();
  }

  private clear() {
    this.windowMs = 0;
    this.frames.length = this.card.length = 0;
  }

  private turn(on: boolean) {
    this.on = on;
    if (!on) this.settled = true;
    this.resetWindow();
    return on;
  }

  /**
   * Feeds one frame of a race: the time since the last, the time there is for one, whether the Smooth picture has already
   * been cut to keep up, and how long the card took over a frame, if one has just been timed. True or false when the
   * picture should now turn Sharp or Smooth, else null.
   */
  sample(dtMs: number, targetMs: number, eased: boolean, cardMs: number | null): boolean | null {
    if (this.settled || !Number.isFinite(dtMs) || dtMs <= 0) return null;
    this.gaps = dtMs > GAP_MS ? this.gaps + 1 : 0;
    if (this.gaps) return this.on && this.gaps >= GAPS ? this.turn(false) : null;
    if (this.warmup > 0) {
      this.warmup--;
      return null;
    }
    this.windowMs += dtMs;
    this.frames.push(dtMs);
    if (cardMs !== null) this.card.push(cardMs);
    if (this.windowMs < WINDOW_MS || this.frames.length < LEAST_FRAMES) return null;

    const ascending = (values: number[]) => values.slice().sort((a, b) => a - b);
    const average = this.windowMs / this.frames.length, p50 = percentile(ascending(this.frames), 50), p90 = percentile(ascending(this.frames), 90);
    const card = this.card.length ? percentile(ascending(this.card), 50) : null;
    this.clear();

    if (this.on) {
      // Nothing else finds out the screen's own pace while the picture is Sharp. A slow screen's even frames are not late,
      // but stalls among them are.
      const pace = screenPaced(p50, p90) ? Math.max(targetMs, p50) : targetMs;
      // Going by the average, as a long stall in every dozen frames spoils a race without showing in their ninetieth in a
      // hundred. One window is enough only if most of it dragged: a hitch or two can do that to an average.
      this.streak = average > pace * LATE ? this.streak + 1 : 0;
      return this.streak >= LATE_WINDOWS || average > pace * VERY_LATE && p50 > pace * LATE ? this.turn(false) : null;
    }
    const clean = !eased && average <= targetMs * CLEAN_AVERAGE && p90 <= targetMs * CLEAN_P90;
    const spare = this.timed ? card !== null && card <= targetMs * SPARE : true;
    this.streak = clean && spare ? this.streak + 1 : 0;
    return this.streak >= CLEAN_WINDOWS ? this.turn(true) : null;
  }
}

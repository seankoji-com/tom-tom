// Adaptive pixel-ratio scaler: keeps frame pacing smooth on integrated GPUs and low-power
// devices without forcing players to discover URL flags. Pure logic with no DOM dependencies.
import type { Quality } from "./frame";

export interface ScalerOptions {
  quality: Quality;
  devicePixelRatio: number;
  /** Disable dynamic stepping for fixed art-check views (`?debugCam=`). */
  enabled?: boolean;
}

const MAX_HIGH_DPR = 1.5;
const MAX_LOW_DPR = 1.0;
const MIN_HIGH_DPR = 0.75;
const MIN_LOW_DPR = 0.65;

/** Frames skipped after startup or a resize/scale change so shader/buffer hiccups don't trigger steps. */
const WARMUP_FRAMES = 12;
const WINDOW_MS = 750;
const MIN_WINDOW_SAMPLES = 12;
/** Frame-time ceiling (ms) above which we scale resolution down (~54 FPS). */
const DOWN_AVG_MS = 18.5;
/** Faster downscale step when severely GPU-bound (<36 FPS). */
const SEVERE_AVG_MS = 28.0;
/** Frame-time floor (ms) below which we consider stepping back up. */
const UP_AVG_MS = 13.5;
const UP_MAX_MS = 19.5;
/** Consecutive clean windows needed before stepping up, and cooldown after any downscale. */
const UP_CLEAN_WINDOWS = 3;
const UP_COOLDOWN_MS = 6_000;
const STRUGGLE_AVG_MS = 33.5;

const round2 = (v: number) => Math.round(v * 100) / 100;

export class ResolutionScaler {
  readonly maxRatio: number;
  readonly minRatio: number;
  private readonly enabled: boolean;
  private ratio: number;
  private warmup = WARMUP_FRAMES;
  private windowMs = 0;
  private windowFrames = 0;
  private windowMaxMs = 0;
  private cleanStreak = 0;
  private cooldownMs = 0;
  private struggleStreak = 0;

  constructor(options: ScalerOptions) {
    const dpr = Math.max(0.5, Number.isFinite(options.devicePixelRatio) ? options.devicePixelRatio : 1);
    const cap = options.quality === "high" ? MAX_HIGH_DPR : MAX_LOW_DPR;
    this.maxRatio = round2(Math.min(dpr, cap));
    this.minRatio = round2(Math.min(this.maxRatio, options.quality === "high" ? MIN_HIGH_DPR : MIN_LOW_DPR));
    this.ratio = this.maxRatio;
    this.enabled = options.enabled ?? true;
  }

  /** Current pixel ratio to apply to the WebGLRenderer. */
  get pixelRatio(): number {
    return this.ratio;
  }

  /** True when already at the resolution floor and sustained frame times stay below ~30 FPS. */
  get struggling(): boolean {
    return this.struggleStreak >= 2;
  }

  /** Resets the current sampling window (e.g. after pause, resume, or resize). */
  resetWindow(warmup = WARMUP_FRAMES) {
    this.warmup = warmup;
    this.windowMs = 0;
    this.windowFrames = 0;
    this.windowMaxMs = 0;
    this.cleanStreak = 0;
  }

  /**
   * Feeds one rendered frame's wall delta in milliseconds. Returns a new pixelRatio when a
   * resolution step should be applied, or null to keep the current pixelRatio.
   */
  sample(dtMs: number): number | null {
    if (!this.enabled || !Number.isFinite(dtMs) || dtMs <= 0 || dtMs > 250) return null;
    if (this.warmup > 0) {
      this.warmup--;
      return null;
    }
    if (this.cooldownMs > 0) this.cooldownMs = Math.max(0, this.cooldownMs - dtMs);

    this.windowMs += dtMs;
    this.windowFrames++;
    if (dtMs > this.windowMaxMs) this.windowMaxMs = dtMs;

    if (this.windowMs < WINDOW_MS || this.windowFrames < MIN_WINDOW_SAMPLES) return null;

    const avgMs = this.windowMs / this.windowFrames;
    const maxMs = this.windowMaxMs;
    this.windowMs = 0;
    this.windowFrames = 0;
    this.windowMaxMs = 0;

    if (avgMs > DOWN_AVG_MS) {
      this.cleanStreak = 0;
      if (this.ratio > this.minRatio) {
        const factor = avgMs > SEVERE_AVG_MS ? 0.75 : 0.85;
        const next = round2(Math.max(this.minRatio, Math.min(this.ratio - 0.05, this.ratio * factor)));
        if (next < this.ratio) {
          this.ratio = next;
          this.cooldownMs = UP_COOLDOWN_MS;
          this.warmup = 6;
          this.struggleStreak = 0;
          return this.ratio;
        }
      } else if (avgMs > STRUGGLE_AVG_MS) {
        this.struggleStreak++;
      }
      return null;
    }

    this.struggleStreak = 0;
    if (this.ratio < this.maxRatio && this.cooldownMs === 0 && avgMs < UP_AVG_MS && maxMs < UP_MAX_MS) {
      this.cleanStreak++;
      if (this.cleanStreak >= UP_CLEAN_WINDOWS) {
        this.cleanStreak = 0;
        const next = round2(Math.min(this.maxRatio, this.ratio + 0.1));
        if (next > this.ratio) {
          this.ratio = next;
          this.warmup = 6;
          return this.ratio;
        }
      }
    } else {
      this.cleanStreak = 0;
    }
    return null;
  }
}

export const QUALITY_KEY = "tom-tom-quality";

/** Chooses initial quality: explicit URL override > saved preference > low-power device heuristic. */
export function resolveQuality(search: string, saved: string | null, coarsePointer: boolean, cores?: number): Quality {
  const params = new URLSearchParams(search);
  const explicit = params.get("quality");
  if (explicit === "low" || explicit === "high") return explicit;
  if (saved === "low" || saved === "high") return saved;
  if (coarsePointer) return "low";
  if (typeof cores === "number" && cores > 0 && cores <= 4) return "low";
  return "high";
}

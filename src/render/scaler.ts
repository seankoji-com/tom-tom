// Adaptive pixel-ratio scaler: keeps frame pacing smooth on integrated GPUs and low-power
// devices without forcing players to discover URL flags. Pure logic with no DOM dependencies.
import type { Quality } from "./frame";

export interface ScalerOptions {
  quality: Quality;
  devicePixelRatio: number;
  /** Disable dynamic stepping for fixed art-check views (`?debugCam=`, `?fixedDpr=1`). */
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
/** Default 60 Hz frame interval (ms); adapted if a refresh-limited display (e.g. 50 Hz) is detected. */
const DEFAULT_TARGET_MS = 1000 / 60;
/** Trigger downscale when average frame time exceeds target by >11% (~54 FPS on a 60 Hz panel). */
const DOWN_TOLERANCE = 1.11;
/** Faster downscale step when severely GPU-bound (>1.68× target, ~35 FPS at 60 Hz). */
const SEVERE_TOLERANCE = 1.68;
/** Minimum speedup required after a downscale step to distinguish GPU load from a refresh-locked display. */
const REFRESH_CHECK_GAIN = 0.025;
/** Maximum jitter allowed when classifying a steady display refresh rate (e.g. 50 Hz = 20.0 ms). */
const REFRESH_MAX_JITTER = 1.06;
/** Clean window thresholds for recovery probes (allows normal vsync jitter around targetMs). */
const CLEAN_AVG_FACTOR = 1.04;
const CLEAN_MAX_FACTOR = 1.25;
/** Consecutive clean windows needed before probing a higher pixel ratio. */
const UP_CLEAN_WINDOWS = 3;
const INITIAL_COOLDOWN_MS = 6_000;
const MAX_COOLDOWN_MS = 48_000;
const STRUGGLE_AVG_MS = 33.5;

const round2 = (v: number) => Math.round(v * 100) / 100;

export class ResolutionScaler {
  readonly maxRatio: number;
  readonly minRatio: number;
  private readonly enabled: boolean;
  private ratio: number;
  private targetMs = DEFAULT_TARGET_MS;
  private warmup = WARMUP_FRAMES;
  private windowMs = 0;
  private windowFrames = 0;
  private windowMaxMs = 0;
  private cleanStreak = 0;
  private cooldownMs = 0;
  private backoffMs = INITIAL_COOLDOWN_MS;
  private struggleStreak = 0;
  /** Tracks the window right after a step so we can roll back refresh-limited downscales or failed up-probes. */
  private pendingCheck: { kind: "down" | "up"; prevRatio: number; prevAvgMs: number } | null = null;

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

  /**
   * Resets the current sampling window (e.g. after pause, resume, fleet swap, or resize).
   * Preserves any pending refresh-rate or recovery probe so pausing mid-probe cannot strand
   * a refresh-limited display at reduced resolution.
   */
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

    // Evaluate the outcome of the previous probe/step first.
    if (this.pendingCheck) {
      const check = this.pendingCheck;
      this.pendingCheck = null;
      if (check.kind === "down") {
        // Steady low-jitter frames in the 46–55 Hz band (e.g. 50 Hz = 20 ms, 48 Hz = 20.8 ms)
        // that didn't speed up after dropping from maxRatio indicate a refresh-limited panel,
        // not GPU overload: roll back and adapt targetMs to the display's refresh interval.
        const lowJitter = maxMs <= avgMs * REFRESH_MAX_JITTER;
        const improved = avgMs <= check.prevAvgMs * (1 - REFRESH_CHECK_GAIN);
        if (check.prevRatio === this.maxRatio && lowJitter && !improved && avgMs <= 21.5) {
          this.targetMs = Math.max(this.targetMs, avgMs);
          this.ratio = check.prevRatio;
          this.warmup = 6;
          return this.ratio;
        }
      } else if (check.kind === "up") {
        if (avgMs > this.targetMs * DOWN_TOLERANCE) {
          // Recovery probe pushed us over budget: roll back and back off before probing again.
          this.ratio = check.prevRatio;
          this.backoffMs = Math.min(MAX_COOLDOWN_MS, this.backoffMs * 2);
          this.cooldownMs = this.backoffMs;
          this.cleanStreak = 0;
          this.warmup = 6;
          return this.ratio;
        }
        // Probe held smooth: reset backoff so further recovery can continue after normal cooldown.
        this.backoffMs = INITIAL_COOLDOWN_MS;
      }
    }

    if (avgMs > this.targetMs * DOWN_TOLERANCE) {
      this.cleanStreak = 0;
      if (this.ratio > this.minRatio) {
        const prevRatio = this.ratio;
        const factor = avgMs > this.targetMs * SEVERE_TOLERANCE ? 0.75 : 0.85;
        const next = round2(Math.max(this.minRatio, Math.min(this.ratio - 0.05, this.ratio * factor)));
        if (next < this.ratio) {
          this.ratio = next;
          this.cooldownMs = this.backoffMs;
          this.warmup = 6;
          this.struggleStreak = 0;
          this.pendingCheck = { kind: "down", prevRatio, prevAvgMs: avgMs };
          return this.ratio;
        }
      } else if (avgMs > STRUGGLE_AVG_MS) {
        this.struggleStreak++;
      }
      return null;
    }

    this.struggleStreak = 0;
    if (
      this.ratio < this.maxRatio &&
      this.cooldownMs === 0 &&
      avgMs <= this.targetMs * CLEAN_AVG_FACTOR &&
      maxMs <= this.targetMs * CLEAN_MAX_FACTOR
    ) {
      this.cleanStreak++;
      if (this.cleanStreak >= UP_CLEAN_WINDOWS) {
        this.cleanStreak = 0;
        const prevRatio = this.ratio;
        const next = round2(Math.min(this.maxRatio, this.ratio + 0.12));
        if (next > this.ratio) {
          this.ratio = next;
          this.warmup = 6;
          this.pendingCheck = { kind: "up", prevRatio, prevAvgMs: avgMs };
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

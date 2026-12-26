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
/** Trigger downscale when window median/average exceeds target by >11% (~54 FPS on a 60 Hz panel). */
const DOWN_TOLERANCE = 1.11;
/** Faster downscale step when severely GPU-bound (>1.68× target, ~35 FPS at 60 Hz). */
const SEVERE_TOLERANCE = 1.68;
/** Minimum p50 speedup after a downscale step to distinguish GPU load from a refresh-locked display. */
const REFRESH_CHECK_GAIN = 0.025;
/** Tight p90/p50 spread confirms a steady refresh-locked cadence while ignoring isolated frame spikes. */
const REFRESH_MAX_SPREAD = 1.06;
/** The slowest pace, in ms, still taken for a screen's own: 48 Hz with a little room. */
const SLOWEST_REFRESH_MS = 21.5;
/** Clean window thresholds for recovery probes (allows normal vsync jitter and isolated single spikes). */
const CLEAN_P50_FACTOR = 1.04;
const CLEAN_P90_FACTOR = 1.15;
/** Consecutive clean windows needed before probing a higher pixel ratio. */
const UP_CLEAN_WINDOWS = 3;
const INITIAL_COOLDOWN_MS = 6_000;
const MAX_COOLDOWN_MS = 48_000;
const STRUGGLE_AVG_MS = 33.5;

const round2 = (v: number) => Math.round(v * 100) / 100;

export function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

/** Whether frames come as evenly as a slower screen (50 or 48 Hz) would ask for them. */
export function screenPaced(p50Ms: number, p90Ms: number) {
  return p90Ms <= p50Ms * REFRESH_MAX_SPREAD && p50Ms <= SLOWEST_REFRESH_MS;
}

export class ResolutionScaler {
  readonly maxRatio: number;
  readonly minRatio: number;
  private readonly enabled: boolean;
  private ratio: number;
  private targetMs = DEFAULT_TARGET_MS;
  private warmup = WARMUP_FRAMES;
  private windowMs = 0;
  private samples: number[] = [];
  private cleanStreak = 0;
  private cooldownMs = 0;
  private backoffMs = INITIAL_COOLDOWN_MS;
  private struggleStreak = 0;
  /** Tracks the window right after a step so we can roll back refresh-limited downscales or failed up-probes. */
  private pendingCheck: { kind: "down" | "up"; prevRatio: number; prevP50Ms: number } | null = null;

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

  /** Time there is for a frame, ms: a 60th of a second, or longer where the screen has been found to be slower. */
  get frameMs(): number {
    return this.targetMs;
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
    this.samples.length = 0;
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
    this.samples.push(dtMs);

    if (this.windowMs < WINDOW_MS || this.samples.length < MIN_WINDOW_SAMPLES) return null;

    const avgMs = this.windowMs / this.samples.length;
    const sorted = this.samples.slice().sort((a, b) => a - b);
    const p50Ms = percentile(sorted, 50);
    const p90Ms = percentile(sorted, 90);
    this.windowMs = 0;
    this.samples.length = 0;

    // Evaluate the outcome of the previous probe/step first using robust p50/p90 statistics
    // so an isolated GC or compositor spike cannot discard refresh-rate detection.
    if (this.pendingCheck) {
      const check = this.pendingCheck;
      this.pendingCheck = null;
      if (check.kind === "down") {
        // Steady p50/p90 cadence in the 46–55 Hz band (e.g. 50 Hz = 20 ms, 48 Hz = 20.8 ms)
        // that didn't speed up after dropping resolution indicates a refresh-locked display
        // or a non-pixel-bound plateau: restore the prior ratio (keeping any earlier real gain)
        // and adapt targetMs to the observed steady cadence.
        const improved = p50Ms <= check.prevP50Ms * (1 - REFRESH_CHECK_GAIN);
        if (screenPaced(p50Ms, p90Ms) && !improved) {
          this.targetMs = Math.max(this.targetMs, p50Ms);
          this.ratio = check.prevRatio;
          this.warmup = 6;
          return this.ratio;
        }
      } else if (check.kind === "up") {
        if (p50Ms > this.targetMs * CLEAN_P50_FACTOR || avgMs > this.targetMs * DOWN_TOLERANCE) {
          // Recovery probe pushed us over the clean cadence: roll back and back off before probing again.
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

    if (avgMs > this.targetMs * DOWN_TOLERANCE && p90Ms > this.targetMs * DOWN_TOLERANCE) {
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
          this.pendingCheck = { kind: "down", prevRatio, prevP50Ms: p50Ms };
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
      p50Ms <= this.targetMs * CLEAN_P50_FACTOR &&
      p90Ms <= this.targetMs * CLEAN_P90_FACTOR
    ) {
      this.cleanStreak++;
      if (this.cleanStreak >= UP_CLEAN_WINDOWS) {
        this.cleanStreak = 0;
        const prevRatio = this.ratio;
        const next = round2(Math.min(this.maxRatio, this.ratio + 0.12));
        if (next > this.ratio) {
          this.ratio = next;
          this.warmup = 6;
          this.pendingCheck = { kind: "up", prevRatio, prevP50Ms: p50Ms };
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
export const SHARP_KEY = "tom-tom-sharp";

/**
 * Whether every pixel is drawn, frame rate or no: `?sharp=1` or `0`, else as last chosen in Settings, else null, for the
 * game to pick (./auto-sharp.ts). Never where the scene goes straight to the screen (`developed` false): the choice is
 * hidden there, and she must be free to draw less.
 */
export function resolveSharp(search: string, saved: string | null, developed: boolean): boolean | null {
  if (!developed) return false;
  const chosen = new URLSearchParams(search).get("sharp") ?? saved;
  return chosen === null ? null : chosen === "1";
}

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

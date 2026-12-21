// Live frame-time telemetry, spike diagnostics, and deterministic game capture for benchmarking.
// Loaded lazily when telemetry or benchmark mode is active so production gameplay stays untouched.
import type { WebGLRenderer } from "three";
import type { Quality } from "./render/frame";
import type { InputEvent, RaceOptions, RaceState } from "./sim/race";

export type TelemetryMode = "dock" | "race" | "free" | "replay" | "review" | "lesson" | "paused" | "finished";

export interface FrameSample {
  f: number;
  t: number;
  dt: number;
  cpu: number;
  gap: number;
  sim: number;
  ticks: number;
  cam: number;
  water: number;
  boats: number;
  env: number;
  render: number;
  hud: number;
  gpu: number | null;
  shadow: 0 | 1;
  hudSync: 0 | 1;
  dpr: number;
  dprStep: 0 | 1;
  calls: number;
  tris: number;
  heap: number | null;
  heapDrop: number;
  longTask: number;
  tick: number;
  mode: TelemetryMode;
  boatsN: number;
  pass: string | null;
  wreck: 0 | 1;
  x: number;
  z: number;
  warmup?: 1;
}

export interface SpikeRecord {
  f: number;
  t: number;
  tick: number;
  dt: number;
  cpu: number;
  gap: number;
  sim: number;
  ticks: number;
  water: number;
  boats: number;
  env: number;
  render: number;
  hud: number;
  gpu: number | null;
  shadow: 0 | 1;
  hudSync: 0 | 1;
  dprStep: 0 | 1;
  heapDrop: number;
  longTask: number;
  pass: string | null;
  x: number;
  z: number;
  causes: string[];
}

export interface TelemetrySummary {
  frames: number;
  durationSec: number;
  avgFps: number;
  medianFps: number;
  fps5Low: number;
  fps1Low: number;
  fps01Low: number;
  avgMs: number;
  p50Ms: number;
  p90Ms: number;
  p95Ms: number;
  p99Ms: number;
  p999Ms: number;
  maxMs: number;
  over20ms: number;
  over20Pct: number;
  over33ms: number;
  over33Pct: number;
  over50ms: number;
  over50Pct: number;
  over100ms: number;
  avgCpuMs: number;
  p99CpuMs: number;
  avgRenderMs: number;
  p99RenderMs: number;
  avgBoatsMs: number;
  avgWaterMs: number;
  avgEnvMs: number;
  avgSimMs: number;
  avgHudMs: number;
  avgGapMs: number;
  avgGpuMs: number | null;
  p99GpuMs: number | null;
  avgCalls: number;
  maxCalls: number;
  avgTris: number;
  maxTris: number;
  dprSteps: number;
  shadowFrames: number;
  shadowOver20Pct: number;
  nonShadowOver20Pct: number;
  hudSyncFrames: number;
  hudSyncOver20Pct: number;
  nonHudSyncOver20Pct: number;
  topSpikes: SpikeRecord[];
}

export interface GameCapture {
  version: 1;
  id: string;
  savedAt: string;
  reason?: string;
  label: string;
  sessionId: string;
  durationTicks: number;
  durationSec: number;
  finished: boolean;
  finishTime: number | null;
  environment: {
    quality: Quality;
    timeOfDay: string;
    riverStudy: boolean;
    liveries: boolean;
    viewport: { width: number; height: number };
    devicePixelRatio: number;
    fixedDpr: boolean;
    gpu: string;
  };
  raceOptions: RaceOptions;
  events: InputEvent[];
  telemetrySummary: TelemetrySummary;
}

export interface TelemetryHostConfig {
  renderer: WebGLRenderer;
  quality: Quality;
  timeOfDay: string;
  riverStudy: boolean;
  liveries: boolean;
  fixedDpr: boolean;
  replay: (events: InputEvent[], options?: RaceOptions) => void;
}

export interface FrameInput {
  frameIndex: number;
  now: number;
  rawDtMs: number;
  cpuMs: number;
  simMs: number;
  simTicks: number;
  camMs: number;
  waterMs: number;
  boatsMs: number;
  envMs: number;
  renderMs: number;
  hudMs: number;
  gpuMs: number | null;
  shadowUpdated: boolean;
  hudSynced: boolean;
  dpr: number;
  dprStepped: boolean;
  calls: number;
  tris: number;
  tick: number;
  mode: TelemetryMode;
  boatsN: number;
  pass: string | null;
  wreck: boolean;
  x: number;
  z: number;
}

interface CaptureListItem {
  id: string;
  label: string;
  savedAt: string;
  durationTicks: number;
  durationSec: number;
  finished: boolean;
  eventCount: number;
  path: string;
}

interface PerformanceMemoryLike {
  usedJSHeapSize?: number;
}

const ACTIVE_MODES = new Set<TelemetryMode>(["race", "free", "replay", "lesson"]);
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

function percentile(sorted: readonly number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * (sorted.length - 1))));
  return sorted[idx];
}

function makeStampId(prefix: string): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const bytes = new Uint8Array(3);
  crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 4);
  return `${stamp}-${prefix}-${rand}`;
}

function inferCauses(s: FrameSample): string[] {
  const causes: string[] = [];
  if (s.dprStep) causes.push("dprStep");
  if (s.heapDrop >= 2) causes.push(`GC(-${s.heapDrop.toFixed(1)}MB)`);
  if (s.longTask >= 20) causes.push(`longTask(${s.longTask.toFixed(0)}ms)`);
  if (s.ticks >= 2) causes.push(`sim×${s.ticks}`);
  if (s.shadow) causes.push("shadow");
  if (s.hudSync && s.hud >= 2) causes.push("hudSync");
  if (s.render >= 8) causes.push(`render(${s.render.toFixed(1)}ms)`);
  if (s.boats >= 5) causes.push(`boats(${s.boats.toFixed(1)}ms)`);
  if (s.water >= 4) causes.push(`water(${s.water.toFixed(1)}ms)`);
  if (s.env >= 4) causes.push(`env(${s.env.toFixed(1)}ms)`);
  if (s.sim >= 4) causes.push(`sim(${s.sim.toFixed(1)}ms)`);
  if (s.gpu !== null && s.gpu >= 15) causes.push(`gpu(${s.gpu.toFixed(1)}ms)`);
  if (s.gap >= 14 && s.cpu < 10) causes.push(`gpu/compositor(${s.gap.toFixed(1)}ms)`);
  if (s.pass) causes.push(s.pass);
  if (s.wreck) causes.push("wreck");
  if (!causes.length && s.gap >= s.cpu) causes.push("vsync/compositor");
  return causes;
}

function describeRace(options: RaceOptions, race: RaceState): string {
  if (race.freeSail) return `Free sail ${race.wind.speed}kn · ${options.assistance ?? "club"}`;
  const courseId = options.course?.id ?? (race.startMode === "club" ? "club-river" : "river-laps");
  const fleetCount = race.rivals.length + 1;
  return `${courseId} · ${race.startMode} · ${options.assistance ?? "club"} · ${fleetCount} boats`;
}

function readGpuName(renderer: WebGLRenderer): string {
  try {
    const gl = renderer.getContext();
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    if (info) return String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
  } catch {
    /* ignore */
  }
  return "unknown";
}

function computeSummary(samples: readonly FrameSample[]): TelemetrySummary {
  const active = samples.filter((s) => ACTIVE_MODES.has(s.mode) && !s.warmup);
  const n = active.length;
  if (!n) {
    return {
      frames: 0, durationSec: 0, avgFps: 0, medianFps: 0, fps5Low: 0, fps1Low: 0, fps01Low: 0,
      avgMs: 0, p50Ms: 0, p90Ms: 0, p95Ms: 0, p99Ms: 0, p999Ms: 0, maxMs: 0,
      over20ms: 0, over20Pct: 0, over33ms: 0, over33Pct: 0, over50ms: 0, over50Pct: 0, over100ms: 0,
      avgCpuMs: 0, p99CpuMs: 0, avgRenderMs: 0, p99RenderMs: 0, avgBoatsMs: 0, avgWaterMs: 0,
      avgEnvMs: 0, avgSimMs: 0, avgHudMs: 0, avgGapMs: 0, avgGpuMs: null, p99GpuMs: null,
      avgCalls: 0, maxCalls: 0, avgTris: 0, maxTris: 0, dprSteps: 0,
      shadowFrames: 0, shadowOver20Pct: 0, nonShadowOver20Pct: 0,
      hudSyncFrames: 0, hudSyncOver20Pct: 0, nonHudSyncOver20Pct: 0,
      topSpikes: [],
    };
  }

  const dts = active.map((s) => s.dt).sort((a, b) => a - b);
  const cpus = active.map((s) => s.cpu).sort((a, b) => a - b);
  const renders = active.map((s) => s.render).sort((a, b) => a - b);
  const gpus = active.map((s) => s.gpu).filter((v): v is number => v !== null).sort((a, b) => a - b);

  let totalDt = 0, totalCpu = 0, totalRender = 0, totalBoats = 0, totalWater = 0;
  let totalEnv = 0, totalSim = 0, totalHud = 0, totalGap = 0, totalCalls = 0, totalTris = 0;
  let maxCalls = 0, maxTris = 0, dprSteps = 0;
  let over20ms = 0, over33ms = 0, over50ms = 0, over100ms = 0;
  let shadowFrames = 0, shadowOver20 = 0, nonShadowFrames = 0, nonShadowOver20 = 0;
  let hudSyncFrames = 0, hudSyncOver20 = 0, nonHudSyncFrames = 0, nonHudSyncOver20 = 0;

  for (const s of active) {
    totalDt += s.dt;
    totalCpu += s.cpu;
    totalRender += s.render;
    totalBoats += s.boats;
    totalWater += s.water;
    totalEnv += s.env;
    totalSim += s.sim;
    totalHud += s.hud;
    totalGap += s.gap;
    totalCalls += s.calls;
    totalTris += s.tris;
    if (s.calls > maxCalls) maxCalls = s.calls;
    if (s.tris > maxTris) maxTris = s.tris;
    if (s.dprStep) dprSteps++;
    const isOver20 = s.dt > 20;
    if (isOver20) over20ms++;
    if (s.dt > 33.34) over33ms++;
    if (s.dt > 50) over50ms++;
    if (s.dt > 100) over100ms++;
    if (s.shadow) {
      shadowFrames++;
      if (isOver20) shadowOver20++;
    } else {
      nonShadowFrames++;
      if (isOver20) nonShadowOver20++;
    }
    if (s.hudSync) {
      hudSyncFrames++;
      if (isOver20) hudSyncOver20++;
    } else {
      nonHudSyncFrames++;
      if (isOver20) nonHudSyncOver20++;
    }
  }

  const avgMs = totalDt / n;
  const p50Ms = percentile(dts, 50);
  const p90Ms = percentile(dts, 90);
  const p95Ms = percentile(dts, 95);
  const p99Ms = percentile(dts, 99);
  const p999Ms = percentile(dts, 99.9);
  const maxMs = dts[dts.length - 1];

  const topSpikes: SpikeRecord[] = active
    .filter((s) => s.dt > 20)
    .sort((a, b) => b.dt - a.dt)
    .slice(0, 12)
    .map((s) => ({
      f: s.f, t: s.t, tick: s.tick, dt: s.dt, cpu: s.cpu, gap: s.gap,
      sim: s.sim, ticks: s.ticks, water: s.water, boats: s.boats, env: s.env,
      render: s.render, hud: s.hud, gpu: s.gpu, shadow: s.shadow, hudSync: s.hudSync,
      dprStep: s.dprStep, heapDrop: s.heapDrop, longTask: s.longTask, pass: s.pass,
      x: s.x, z: s.z, causes: inferCauses(s),
    }));

  const toFps = (ms: number) => (ms > 0 ? r1(1000 / ms) : 0);
  return {
    frames: n,
    durationSec: r2(totalDt / 1000),
    avgFps: toFps(avgMs),
    medianFps: toFps(p50Ms),
    fps5Low: toFps(p95Ms),
    fps1Low: toFps(p99Ms),
    fps01Low: toFps(p999Ms),
    avgMs: r2(avgMs),
    p50Ms: r2(p50Ms),
    p90Ms: r2(p90Ms),
    p95Ms: r2(p95Ms),
    p99Ms: r2(p99Ms),
    p999Ms: r2(p999Ms),
    maxMs: r2(maxMs),
    over20ms,
    over20Pct: r2((over20ms / n) * 100),
    over33ms,
    over33Pct: r2((over33ms / n) * 100),
    over50ms,
    over50Pct: r2((over50ms / n) * 100),
    over100ms,
    avgCpuMs: r2(totalCpu / n),
    p99CpuMs: r2(percentile(cpus, 99)),
    avgRenderMs: r2(totalRender / n),
    p99RenderMs: r2(percentile(renders, 99)),
    avgBoatsMs: r2(totalBoats / n),
    avgWaterMs: r2(totalWater / n),
    avgEnvMs: r2(totalEnv / n),
    avgSimMs: r2(totalSim / n),
    avgHudMs: r2(totalHud / n),
    avgGapMs: r2(totalGap / n),
    avgGpuMs: gpus.length ? r2(gpus.reduce((a, b) => a + b, 0) / gpus.length) : null,
    p99GpuMs: gpus.length ? r2(percentile(gpus, 99)) : null,
    avgCalls: Math.round(totalCalls / n),
    maxCalls,
    avgTris: Math.round(totalTris / n),
    maxTris,
    dprSteps,
    shadowFrames,
    shadowOver20Pct: shadowFrames ? r2((shadowOver20 / shadowFrames) * 100) : 0,
    nonShadowOver20Pct: nonShadowFrames ? r2((nonShadowOver20 / nonShadowFrames) * 100) : 0,
    hudSyncFrames,
    hudSyncOver20Pct: hudSyncFrames ? r2((hudSyncOver20 / hudSyncFrames) * 100) : 0,
    nonHudSyncOver20Pct: nonHudSyncFrames ? r2((nonHudSyncOver20 / nonHudSyncFrames) * 100) : 0,
    topSpikes,
  };
}

export interface TelemetryController {
  readonly sessionId: string;
  onRaceStart(options: RaceOptions, race: RaceState, replaying: boolean): void;
  onInputEvent(event: InputEvent): void;
  onRaceTick(race: RaceState): void;
  onRaceFinish(race: RaceState): void;
  recordFrame(input: FrameInput): void;
  saveCapture(reason?: string): Promise<string | null>;
  loadBenchmark(capture: GameCapture): void;
  loadBenchmarkById(id: string): Promise<void>;
  flush(useBeacon?: boolean): void;
}

const STYLE = `
:host {
  position: fixed;
  left: 14px;
  bottom: 14px;
  z-index: 9999;
  font: 600 12px/1.35 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: #e6f2ff;
  pointer-events: none;
  contain: layout style;
}
.panel {
  pointer-events: auto;
  background: rgba(7, 20, 36, 0.88);
  border: 1px solid rgba(130, 195, 255, 0.28);
  border-radius: 10px;
  box-shadow: 0 6px 24px rgba(0, 10, 24, 0.45);
  backdrop-filter: blur(8px);
  min-width: 248px;
  max-width: 390px;
  overflow: hidden;
}
.bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 9px;
  cursor: pointer;
  user-select: none;
}
.fps {
  font-size: 15px;
  font-weight: 800;
  min-width: 58px;
  font-variant-numeric: tabular-nums;
}
.fps.ok { color: #5ef2a8; }
.fps.warn { color: #ffd15c; }
.fps.bad { color: #ff6b6b; }
.meta {
  display: flex;
  gap: 8px;
  font-size: 11px;
  color: #a9c7e4;
  font-variant-numeric: tabular-nums;
}
.rec {
  margin-left: auto;
  font-size: 10px;
  font-weight: 800;
  padding: 2px 6px;
  border-radius: 99px;
  background: rgba(255, 84, 84, 0.2);
  color: #ff8080;
  border: 1px solid rgba(255, 107, 107, 0.45);
}
.rec.bench {
  background: rgba(94, 242, 168, 0.18);
  color: #7affbf;
  border-color: rgba(94, 242, 168, 0.45);
}
.rec.idle {
  background: rgba(169, 199, 228, 0.12);
  color: #8fb0cf;
  border-color: rgba(169, 199, 228, 0.25);
}
.graph-wrap {
  padding: 0 9px 7px;
}
canvas {
  display: block;
  width: 100%;
  height: 44px;
  border-radius: 5px;
  background: rgba(3, 11, 22, 0.85);
}
.body {
  border-top: 1px solid rgba(130, 195, 255, 0.16);
  padding: 8px 9px;
  display: grid;
  gap: 7px;
}
.panel.collapsed .body { display: none; }
.grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px 8px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.kv { display: flex; justify-content: space-between; gap: 4px; }
.kv span { color: #83a7ca; }
.kv strong { color: #eff7ff; }
.section-title {
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #7da6cf;
  margin-top: 2px;
}
.spikes {
  max-height: 92px;
  overflow-y: auto;
  font-size: 10.5px;
  display: grid;
  gap: 2px;
  font-variant-numeric: tabular-nums;
}
.spike-row {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  padding: 2px 5px;
  border-radius: 4px;
  background: rgba(255, 107, 107, 0.1);
}
.spike-row.sev { background: rgba(255, 64, 64, 0.22); }
.spike-ms { color: #ff9494; font-weight: 800; }
.spike-cause { color: #cfe2f5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  align-items: center;
}
button, select {
  font: inherit;
  font-size: 11px;
  color: #e6f2ff;
  background: rgba(34, 72, 114, 0.72);
  border: 1px solid rgba(130, 195, 255, 0.35);
  border-radius: 6px;
  padding: 4px 8px;
  cursor: pointer;
}
button:hover, select:hover { background: rgba(48, 96, 148, 0.85); }
button.primary { background: rgba(27, 133, 94, 0.85); border-color: rgba(94, 242, 168, 0.55); }
select { max-width: 170px; }
label.chk {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10.5px;
  color: #a9c7e4;
  cursor: pointer;
}
.status {
  font-size: 10.5px;
  color: #82d9b0;
  min-height: 14px;
}
`;

export function mountTelemetry(config: TelemetryHostConfig): TelemetryController {
  const sessionId = makeStampId(config.quality);
  const gpuName = readGpuName(config.renderer);
  const samples: FrameSample[] = [];
  const pendingFlush: FrameSample[] = [];
  const graphHistory: number[] = [];
  const GRAPH_LEN = 180;
  const RING_LEN = 240;
  const recentActive: FrameSample[] = [];
  let recentCursor = 0;
  let lastMode: TelemetryMode = "dock";
  let warmupLeft = 0;
  let prevHeapMB: number | null = null;
  let pendingLongTaskMs = 0;
  let flushFailed = false;

  // O(1) live counters for active gameplay frames so the HUD never copies/sorts all session frames.
  let liveFrames = 0;
  let liveDtSum = 0;
  let liveCpuSum = 0;
  let liveRenderSum = 0;
  let liveBoatsSum = 0;
  let liveWaterSum = 0;
  let liveEnvSum = 0;
  let liveSimSum = 0;
  let liveHudSum = 0;
  let liveGapSum = 0;
  let liveGpuSum = 0;
  let liveGpuCount = 0;
  let liveMaxDt = 0;
  let liveOver20 = 0;
  let liveOver33 = 0;
  let liveOver50 = 0;
  const liveTopSpikes: SpikeRecord[] = [];

  function resetLiveCounters() {
    liveFrames = 0;
    liveDtSum = liveCpuSum = liveRenderSum = liveBoatsSum = liveWaterSum = liveEnvSum = liveSimSum = liveHudSum = liveGapSum = 0;
    liveGpuSum = liveGpuCount = liveMaxDt = liveOver20 = liveOver33 = liveOver50 = 0;
    recentActive.length = 0;
    recentCursor = 0;
    liveTopSpikes.length = 0;
  }

  function pushLiveSample(s: FrameSample) {
    if (!ACTIVE_MODES.has(s.mode) || s.warmup) return;
    liveFrames++;
    liveDtSum += s.dt;
    liveCpuSum += s.cpu;
    liveRenderSum += s.render;
    liveBoatsSum += s.boats;
    liveWaterSum += s.water;
    liveEnvSum += s.env;
    liveSimSum += s.sim;
    liveHudSum += s.hud;
    liveGapSum += s.gap;
    if (s.gpu !== null) { liveGpuSum += s.gpu; liveGpuCount++; }
    if (s.dt > liveMaxDt) liveMaxDt = s.dt;
    if (s.dt > 20) {
      liveOver20++;
      if (s.dt > 33.34) liveOver33++;
      if (s.dt > 50) liveOver50++;
      if (liveTopSpikes.length < 12 || s.dt > liveTopSpikes[liveTopSpikes.length - 1].dt) {
        liveTopSpikes.push({
          f: s.f, t: s.t, tick: s.tick, dt: s.dt, cpu: s.cpu, gap: s.gap,
          sim: s.sim, ticks: s.ticks, water: s.water, boats: s.boats, env: s.env,
          render: s.render, hud: s.hud, gpu: s.gpu, shadow: s.shadow, hudSync: s.hudSync,
          dprStep: s.dprStep, heapDrop: s.heapDrop, longTask: s.longTask, pass: s.pass,
          x: s.x, z: s.z, causes: inferCauses(s),
        });
        liveTopSpikes.sort((a, b) => b.dt - a.dt);
        if (liveTopSpikes.length > 12) liveTopSpikes.length = 12;
      }
    }
    if (recentActive.length < RING_LEN) recentActive.push(s);
    else recentActive[recentCursor] = s;
    recentCursor = (recentCursor + 1) % RING_LEN;
  }

  // Track active live race capture
  let activeCapture: {
    id: string;
    label: string;
    raceOptions: RaceOptions;
    events: InputEvent[];
    durationTicks: number;
    finished: boolean;
    finishTime: number | null;
    startSampleIndex: number;
    lastSavedTick: number;
  } | null = null;

  // Track active benchmark replay
  let activeBenchmark: {
    capture: GameCapture;
    startSampleIndex: number;
    done: boolean;
    result: { captureId: string; label: string; summary: TelemetrySummary; sessionId: string } | null;
  } | null = null;

  // Observe browser Long Tasks (>50ms main-thread stalls: GC, layout, shader compile, etc.)
  if (typeof PerformanceObserver !== "undefined") {
    try {
      const obs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          pendingLongTaskMs += entry.duration;
        }
      });
      obs.observe({ entryTypes: ["longtask"] });
    } catch {
      /* longtask observer not supported */
    }
  }

  // Register session with local dev server (best-effort)
  const postJson = async (url: string, payload: unknown, useBeacon = false) => {
    if (flushFailed) return null;
    const body = JSON.stringify(payload);
    if (useBeacon && typeof navigator.sendBeacon === "function") {
      navigator.sendBeacon(url, new Blob([body], { type: "application/json" }));
      return null;
    }
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: useBeacon,
      });
      if (!res.ok) {
        if (res.status === 404) flushFailed = true;
        return null;
      }
      return await res.json();
    } catch {
      return null;
    }
  };

  void postJson("/__telemetry/session", {
    sessionId,
    meta: {
      startedAt: new Date().toISOString(),
      url: location.href,
      quality: config.quality,
      timeOfDay: config.timeOfDay,
      riverStudy: config.riverStudy,
      liveries: config.liveries,
      fixedDpr: config.fixedDpr,
      viewport: { width: innerWidth, height: innerHeight },
      devicePixelRatio: window.devicePixelRatio,
      gpu: gpuName,
      userAgent: navigator.userAgent,
    },
  });

  // Mount Shadow DOM overlay
  const host = document.createElement("aside");
  host.id = "tomtom-telemetry";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${STYLE}</style>
    <div class="panel" id="panel">
      <div class="bar" id="toggle" title="Click or press Alt+T to expand/collapse telemetry">
        <span class="fps ok" id="fps">-- FPS</span>
        <span class="meta">
          <span id="ms">--ms</span>
          <span id="low1">1% --</span>
          <span id="maxms">max --</span>
        </span>
        <span class="rec idle" id="rec">IDLE</span>
      </div>
      <div class="graph-wrap"><canvas id="graph" width="360" height="88"></canvas></div>
      <div class="body">
        <div class="grid" id="stats-grid">
          <div class="kv"><span>p50</span><strong id="v-p50">--</strong></div>
          <div class="kv"><span>p95</span><strong id="v-p95">--</strong></div>
          <div class="kv"><span>p99</span><strong id="v-p99">--</strong></div>
          <div class="kv"><span>CPU</span><strong id="v-cpu">--</strong></div>
          <div class="kv"><span>Render</span><strong id="v-render">--</strong></div>
          <div class="kv"><span>GPU</span><strong id="v-gpu">--</strong></div>
          <div class="kv"><span>Boats</span><strong id="v-boats">--</strong></div>
          <div class="kv"><span>Water</span><strong id="v-water">--</strong></div>
          <div class="kv"><span>Env</span><strong id="v-env">--</strong></div>
          <div class="kv"><span>Sim</span><strong id="v-sim">--</strong></div>
          <div class="kv"><span>HUD</span><strong id="v-hud">--</strong></div>
          <div class="kv"><span>Gap</span><strong id="v-gap">--</strong></div>
          <div class="kv"><span>>20ms</span><strong id="v-o20">0</strong></div>
          <div class="kv"><span>>33ms</span><strong id="v-o33">0</strong></div>
          <div class="kv"><span>>50ms</span><strong id="v-o50">0</strong></div>
          <div class="kv"><span>Calls</span><strong id="v-calls">--</strong></div>
          <div class="kv"><span>DPR</span><strong id="v-dpr">--</strong></div>
          <div class="kv"><span>Heap</span><strong id="v-heap">--</strong></div>
        </div>
        <div class="section-title">Worst Spikes (>20ms)</div>
        <div class="spikes" id="spikes"><div style="color:#6d91b5">No gameplay spikes yet</div></div>
        <div class="actions">
          <button id="btn-save" class="primary" type="button">Save Baseline</button>
          <button id="btn-reset" type="button">Reset Stats</button>
          <button id="btn-dl" type="button">Download</button>
        </div>
        <div class="actions">
          <select id="cap-select" aria-label="Saved game captures"><option value="">Saved captures…</option></select>
          <button id="btn-replay" type="button">Replay</button>
          <label class="chk"><input id="chk-fixed" type="checkbox">Fixed DPR</label>
        </div>
        <div class="status" id="status">Streaming to .artifacts/telemetry/sessions/${sessionId}</div>
      </div>
    </div>`;
  document.body.append(host);

  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const panel = $("#panel");
  if (innerWidth < 700) panel.classList.add("collapsed");
  const fpsEl = $("#fps");
  const msEl = $("#ms");
  const low1El = $("#low1");
  const maxMsEl = $("#maxms");
  const recEl = $("#rec");
  const statusEl = $("#status");
  const spikesEl = $("#spikes");
  const capSelect = $<HTMLSelectElement>("#cap-select");
  const chkFixed = $<HTMLInputElement>("#chk-fixed");
  chkFixed.checked = config.fixedDpr;

  const graphCanvas = $<HTMLCanvasElement>("#graph");
  const ctx = graphCanvas.getContext("2d")!;

  // Keep keyboard shortcuts flowing to the game unless interacting with select
  root.addEventListener("keydown", (e) => {
    const ke = e as KeyboardEvent;
    if (ke.target instanceof HTMLSelectElement) e.stopPropagation();
  });

  $("#toggle").addEventListener("click", () => {
    panel.classList.toggle("collapsed");
  });
  window.addEventListener("keydown", (e) => {
    if (e.altKey && !e.metaKey && !e.ctrlKey && e.key.toLowerCase() === "t") {
      e.preventDefault();
      panel.classList.toggle("collapsed");
    }
  });

  async function refreshCaptures() {
    try {
      const res = await fetch("/__telemetry/list");
      if (!res.ok) return;
      const data = (await res.json()) as { captures?: CaptureListItem[] };
      const list = data.captures ?? [];
      const current = capSelect.value;
      capSelect.innerHTML = `<option value="">Saved captures (${list.length})…</option>`;
      for (const item of list) {
        const opt = document.createElement("option");
        opt.value = item.id;
        const sec = Math.round(item.durationSec);
        opt.textContent = `${item.label} (${sec}s${item.finished ? " ✓" : ""})`;
        capSelect.append(opt);
      }
      if (current && list.some((c) => c.id === current)) capSelect.value = current;
    } catch {
      /* offline or preview server */
    }
  }
  void refreshCaptures();

  function currentCaptureObject(reason: string): GameCapture | null {
    if (!activeCapture) return null;
    const runSamples = samples.slice(activeCapture.startSampleIndex);
    return {
      version: 1,
      id: activeCapture.id,
      savedAt: new Date().toISOString(),
      reason,
      label: activeCapture.label,
      sessionId,
      durationTicks: activeCapture.durationTicks,
      durationSec: r2(activeCapture.durationTicks / 60),
      finished: activeCapture.finished,
      finishTime: activeCapture.finishTime,
      environment: {
        quality: config.quality,
        timeOfDay: config.timeOfDay,
        riverStudy: config.riverStudy,
        liveries: config.liveries,
        viewport: { width: innerWidth, height: innerHeight },
        devicePixelRatio: window.devicePixelRatio,
        fixedDpr: config.fixedDpr,
        gpu: gpuName,
      },
      raceOptions: activeCapture.raceOptions,
      events: [...activeCapture.events],
      telemetrySummary: computeSummary(runSamples),
    };
  }

  async function saveCapture(reason = "manual"): Promise<string | null> {
    const cap = currentCaptureObject(reason);
    if (!cap) {
      statusEl.textContent = "Start a race or free sail first to capture gameplay.";
      return null;
    }
    flush(false);
    const res = (await postJson("/__telemetry/capture", cap)) as { path?: string } | null;
    activeCapture!.lastSavedTick = activeCapture!.durationTicks;
    if (res?.path) {
      statusEl.textContent = `Saved ${cap.durationSec.toFixed(1)}s (${cap.events.length} events) -> ${res.path}`;
      void refreshCaptures();
      return res.path;
    }
    statusEl.textContent = `Captured in memory (${cap.durationSec.toFixed(1)}s). Use Download if server is offline.`;
    return null;
  }

  function flush(useBeacon = false, includeSummary = false) {
    if (!pendingFlush.length && !includeSummary) return;
    const batch = pendingFlush.splice(0, pendingFlush.length);
    const summary = includeSummary ? computeSummary(samples) : undefined;
    void postJson("/__telemetry/frames", { sessionId, frames: batch, summary }, useBeacon);
  }

  $("#btn-save").addEventListener("click", (e) => {
    (e.currentTarget as HTMLButtonElement).blur();
    void saveCapture("manual");
  });

  function resetStats() {
    samples.length = 0;
    graphHistory.length = 0;
    resetLiveCounters();
    if (activeCapture) activeCapture.startSampleIndex = 0;
    if (activeBenchmark) activeBenchmark.startSampleIndex = 0;
  }

  $("#btn-reset").addEventListener("click", (e) => {
    (e.currentTarget as HTMLButtonElement).blur();
    resetStats();
    statusEl.textContent = "Stats reset (new frames still streaming to session log)";
  });

  $("#btn-dl").addEventListener("click", (e) => {
    (e.currentTarget as HTMLButtonElement).blur();
    const payload = currentCaptureObject("download") ?? {
      sessionId,
      summary: computeSummary(samples),
      frames: samples,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${activeCapture?.id ?? sessionId}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  $("#btn-replay").addEventListener("click", (e) => {
    (e.currentTarget as HTMLButtonElement).blur();
    const id = capSelect.value;
    if (!id) {
      statusEl.textContent = "Choose a saved capture from the dropdown first.";
      return;
    }
    if (chkFixed.checked !== config.fixedDpr) {
      const url = new URL(location.href);
      url.searchParams.set("telemetry", "1");
      url.searchParams.set("benchmark", id);
      if (chkFixed.checked) url.searchParams.set("fixedDpr", "1");
      else url.searchParams.delete("fixedDpr");
      location.assign(url.href);
      return;
    }
    void loadBenchmarkById(id);
  });

  function loadBenchmark(capture: GameCapture) {
    activeCapture = null;
    activeBenchmark = {
      capture,
      startSampleIndex: samples.length,
      done: false,
      result: null,
    };
    statusEl.textContent = `Benchmarking "${capture.label}" (${capture.durationSec.toFixed(1)}s)…`;
    config.replay(capture.events, capture.raceOptions);
  }

  async function loadBenchmarkById(id: string) {
    try {
      const res = await fetch(`/__telemetry/capture/${encodeURIComponent(id)}`);
      if (!res.ok) {
        statusEl.textContent = `Failed to load capture "${id}" (${res.status})`;
        return;
      }
      const capture = (await res.json()) as GameCapture;
      loadBenchmark(capture);
    } catch (err) {
      statusEl.textContent = `Error loading capture: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  // Periodic flush (O(1) batch post — no sorting or heavy checkpointing during gameplay)
  const flushTimer = window.setInterval(() => {
    flush(false, false);
  }, 2000);

  window.addEventListener("pagehide", () => {
    window.clearInterval(flushTimer);
    flush(true, true);
    const cap = currentCaptureObject("pagehide");
    if (cap && cap.durationTicks >= 120) {
      void postJson("/__telemetry/capture", cap, true);
    }
  });

  // Render sparkline + stats at ~4Hz using O(1) counters + small 240-frame ring buffer.
  let lastUiUpdate = 0;
  const ringDts = new Float64Array(RING_LEN);
  function updateUi(now: number, latest: FrameSample) {
    if (now - lastUiUpdate < 250) return;
    lastUiUpdate = now;

    // Sparkline graph
    const w = graphCanvas.width;
    const h = graphCanvas.height;
    ctx.clearRect(0, 0, w, h);
    const maxScaleMs = 60;
    const y60 = h - (16.67 / maxScaleMs) * h;
    const y30 = h - (33.33 / maxScaleMs) * h;
    ctx.strokeStyle = "rgba(94, 242, 168, 0.28)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, y60); ctx.lineTo(w, y60);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255, 107, 107, 0.35)";
    ctx.beginPath();
    ctx.moveTo(0, y30); ctx.lineTo(w, y30);
    ctx.stroke();

    const barW = w / GRAPH_LEN;
    for (let i = 0; i < graphHistory.length; i++) {
      const dt = graphHistory[i];
      const bh = Math.min(h, Math.max(2, (dt / maxScaleMs) * h));
      ctx.fillStyle = dt > 33.34 ? "#ff5b5b" : dt > 20 ? "#ffd15c" : "#4ee39c";
      ctx.fillRect(i * barW, h - bh, Math.max(1, barW - 0.4), bh);
    }

    const rn = recentActive.length;
    let recentDt = latest.dt;
    let p50Ms = 0, p95Ms = 0, p99Ms = 0;
    if (rn > 0) {
      let sum = 0;
      for (let i = 0; i < rn; i++) {
        const d = recentActive[i].dt;
        ringDts[i] = d;
        sum += d;
      }
      recentDt = sum / rn;
      const sorted = ringDts.subarray(0, rn).sort();
      p50Ms = sorted[Math.floor(0.5 * (rn - 1))];
      p95Ms = sorted[Math.floor(0.95 * (rn - 1))];
      p99Ms = sorted[Math.floor(0.99 * (rn - 1))];
    }
    const instFps = recentDt > 0 ? 1000 / recentDt : 0;
    fpsEl.textContent = `${instFps.toFixed(0)} FPS`;
    fpsEl.className = "fps " + (instFps >= 54 ? "ok" : instFps >= 35 ? "warn" : "bad");
    msEl.textContent = `${recentDt.toFixed(1)}ms`;

    const fps1Low = p99Ms > 0 ? 1000 / p99Ms : 0;
    low1El.textContent = liveFrames ? `1% ${fps1Low.toFixed(0)}` : "1% --";
    maxMsEl.textContent = liveFrames ? `max ${liveMaxDt.toFixed(0)}ms` : "max --";

    if (activeBenchmark) {
      const targetSec = activeBenchmark.capture.durationSec;
      const curSec = latest.tick / 60;
      recEl.textContent = activeBenchmark.done ? "BENCH DONE" : `BENCH ${curSec.toFixed(0)}/${targetSec.toFixed(0)}s`;
      recEl.className = "rec bench";
    } else if (activeCapture && ACTIVE_MODES.has(latest.mode)) {
      recEl.textContent = `REC ${(activeCapture.durationTicks / 60).toFixed(0)}s · ${activeCapture.events.length}ev`;
      recEl.className = "rec";
    } else {
      recEl.textContent = latest.mode.toUpperCase();
      recEl.className = "rec idle";
    }

    if (panel.classList.contains("collapsed")) return;

    const inv = liveFrames > 0 ? 1 / liveFrames : 0;
    $("#v-p50").textContent = rn ? `${p50Ms.toFixed(1)}ms` : "--";
    $("#v-p95").textContent = rn ? `${p95Ms.toFixed(1)}ms` : "--";
    $("#v-p99").textContent = rn ? `${p99Ms.toFixed(1)}ms` : "--";
    $("#v-cpu").textContent = liveFrames ? `${(liveCpuSum * inv).toFixed(1)}ms` : "--";
    $("#v-render").textContent = liveFrames ? `${(liveRenderSum * inv).toFixed(1)}ms` : "--";
    $("#v-gpu").textContent = liveGpuCount ? `${(liveGpuSum / liveGpuCount).toFixed(1)}ms` : "n/a";
    $("#v-boats").textContent = liveFrames ? `${(liveBoatsSum * inv).toFixed(1)}ms` : "--";
    $("#v-water").textContent = liveFrames ? `${(liveWaterSum * inv).toFixed(1)}ms` : "--";
    $("#v-env").textContent = liveFrames ? `${(liveEnvSum * inv).toFixed(1)}ms` : "--";
    $("#v-sim").textContent = liveFrames ? `${(liveSimSum * inv).toFixed(1)}ms` : "--";
    $("#v-hud").textContent = liveFrames ? `${(liveHudSum * inv).toFixed(1)}ms` : "--";
    $("#v-gap").textContent = liveFrames ? `${(liveGapSum * inv).toFixed(1)}ms` : "--";
    $("#v-o20").textContent = liveFrames ? `${liveOver20} (${((liveOver20 * 100) * inv).toFixed(1)}%)` : "0";
    $("#v-o33").textContent = liveFrames ? `${liveOver33} (${((liveOver33 * 100) * inv).toFixed(1)}%)` : "0";
    $("#v-o50").textContent = String(liveOver50);
    $("#v-calls").textContent = `${latest.calls}`;
    $("#v-dpr").textContent = `${latest.dpr.toFixed(2)}×`;
    $("#v-heap").textContent = latest.heap !== null ? `${latest.heap.toFixed(0)}MB` : "n/a";

    if (liveTopSpikes.length) {
      spikesEl.innerHTML = liveTopSpikes
        .slice(0, 6)
        .map(
          (sp) =>
            `<div class="spike-row${sp.dt >= 33.34 ? " sev" : ""}"><span class="spike-ms">${sp.dt.toFixed(1)}ms</span><span class="spike-cause">t=${(sp.tick / 60).toFixed(1)}s · ${sp.causes.join(", ")}</span></div>`,
        )
        .join("");
    } else {
      spikesEl.innerHTML = `<div style="color:#6d91b5">No gameplay spikes &gt;20ms yet</div>`;
    }
  }

  const controller: TelemetryController = {
    sessionId,
    onRaceStart(options, race, replaying) {
      warmupLeft = 4;
      resetLiveCounters();
      if (replaying) return;
      activeBenchmark = null;
      const slug = (options.course?.id ?? (race.freeSail ? "free-sail" : race.startMode)).replace(/[^a-zA-Z0-9_-]/g, "-");
      activeCapture = {
        id: makeStampId(slug),
        label: describeRace(options, race),
        raceOptions: JSON.parse(JSON.stringify(options)) as RaceOptions,
        events: [],
        durationTicks: 0,
        finished: false,
        finishTime: null,
        startSampleIndex: samples.length,
        lastSavedTick: 0,
      };
      statusEl.textContent = `Recording "${activeCapture.label}"…`;
    },
    onInputEvent(event) {
      if (activeCapture) activeCapture.events.push({ ...event });
    },
    onRaceTick(race) {
      if (activeCapture) {
        activeCapture.durationTicks = race.tick;
      }
      if (activeBenchmark && !activeBenchmark.done) {
        const target = activeBenchmark.capture.durationTicks;
        if ((target > 0 && race.tick >= target) || race.mode === "finished") {
          activeBenchmark.done = true;
          const summary = computeSummary(samples.slice(activeBenchmark.startSampleIndex));
          activeBenchmark.result = {
            captureId: activeBenchmark.capture.id,
            label: activeBenchmark.capture.label,
            summary,
            sessionId,
          };
          flush(false, true);
          statusEl.textContent = `Benchmark complete: ${summary.avgFps} FPS avg · 1% low ${summary.fps1Low} · max ${summary.maxMs}ms`;
        }
      }
    },
    onRaceFinish(race) {
      if (!activeCapture || activeCapture.finished) return;
      activeCapture.finished = true;
      activeCapture.durationTicks = race.tick;
      activeCapture.finishTime = race.boat.finishTime;
      void saveCapture("finish");
    },
    recordFrame(input) {
      if (input.mode !== lastMode) {
        if (ACTIVE_MODES.has(input.mode)) warmupLeft = 4;
        lastMode = input.mode;
      }
      const mem = (performance as unknown as { memory?: PerformanceMemoryLike }).memory;
      const heap = typeof mem?.usedJSHeapSize === "number" ? r1(mem.usedJSHeapSize / 1048576) : null;
      const heapDrop = heap !== null && prevHeapMB !== null && prevHeapMB - heap >= 1 ? r1(prevHeapMB - heap) : 0;
      if (heap !== null) prevHeapMB = heap;

      const longTask = r1(pendingLongTaskMs);
      pendingLongTaskMs = 0;

      const dt = r2(input.rawDtMs);
      const cpu = r2(input.cpuMs);
      const sample: FrameSample = {
        f: input.frameIndex,
        t: r1(input.now),
        dt,
        cpu,
        gap: r2(Math.max(0, dt - cpu)),
        sim: r2(input.simMs),
        ticks: input.simTicks,
        cam: r2(input.camMs),
        water: r2(input.waterMs),
        boats: r2(input.boatsMs),
        env: r2(input.envMs),
        render: r2(input.renderMs),
        hud: r2(input.hudMs),
        gpu: input.gpuMs !== null ? r2(input.gpuMs) : null,
        shadow: input.shadowUpdated ? 1 : 0,
        hudSync: input.hudSynced ? 1 : 0,
        dpr: r2(input.dpr),
        dprStep: input.dprStepped ? 1 : 0,
        calls: input.calls,
        tris: input.tris,
        heap,
        heapDrop,
        longTask,
        tick: input.tick,
        mode: input.mode,
        boatsN: input.boatsN,
        pass: input.pass,
        wreck: input.wreck ? 1 : 0,
        x: Math.round(input.x),
        z: Math.round(input.z),
      };
      if (warmupLeft > 0) {
        sample.warmup = 1;
        warmupLeft--;
      }

      samples.push(sample);
      pendingFlush.push(sample);
      pushLiveSample(sample);
      // Keep memory bounded during very long sessions (full log is streamed to disk)
      if (samples.length > 36_000) {
        samples.splice(0, 6_000);
        if (activeCapture) activeCapture.startSampleIndex = Math.max(0, activeCapture.startSampleIndex - 6_000);
        if (activeBenchmark) activeBenchmark.startSampleIndex = Math.max(0, activeBenchmark.startSampleIndex - 6_000);
      }

      if (ACTIVE_MODES.has(sample.mode)) {
        graphHistory.push(sample.dt);
        if (graphHistory.length > GRAPH_LEN) graphHistory.shift();
      }
      updateUi(input.now, sample);
    },
    saveCapture,
    loadBenchmark,
    loadBenchmarkById,
    flush,
  };

  // Expose scripting API for Playwright CLI benchmarking & DevTools inspection
  (window as unknown as { __tomtomTelemetry?: unknown }).__tomtomTelemetry = {
    sessionId,
    summary: () => computeSummary(
      activeBenchmark ? samples.slice(activeBenchmark.startSampleIndex)
        : activeCapture ? samples.slice(activeCapture.startSampleIndex)
          : samples,
    ),
    samples: () => samples,
    resetStats,
    capture: () => currentCaptureObject("inspect"),
    saveNow: () => saveCapture("manual"),
    flush: () => flush(false),
    loadBenchmark,
    loadBenchmarkById,
    benchmarkStatus: () => activeBenchmark
      ? { done: activeBenchmark.done, result: activeBenchmark.result }
      : null,
  };

  return controller;
}

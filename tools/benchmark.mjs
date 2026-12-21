#!/usr/bin/env node
// Repeatable headless/headed Chrome benchmark runner & latency-spike analyzer for Tom Tom.
//
// Usage:
//   node tools/benchmark.mjs run <capture.json | captureId | tests/fixtures/learn-script.json>
//       [--quality high|low] [--dpr 1|2] [--fixed-dpr] [--seconds 30] [--warmup 3]
//       [--viewport 1280x720] [--url http://127.0.0.1:5173] [--label baseline]
//       [--compare .artifacts/telemetry/benchmarks/...] [--headed]
//
//   node tools/benchmark.mjs report [session-dir | frames.ndjson | benchmark.json | capture.json]
//       [--compare <other>]
//
//   node tools/benchmark.mjs list

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { createServer } from "vite";

const TELEMETRY_DIR = resolve(process.cwd(), ".artifacts/telemetry");
const SESSIONS_DIR = resolve(TELEMETRY_DIR, "sessions");
const CAPTURES_DIR = resolve(TELEMETRY_DIR, "captures");
const BENCHMARKS_DIR = resolve(TELEMETRY_DIR, "benchmarks");
const ACTIVE_MODES = new Set(["race", "free", "replay", "lesson"]);

const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * (sorted.length - 1))));
  return sorted[idx];
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

function analyzeSamples(samples) {
  const active = samples.filter((s) => ACTIVE_MODES.has(s.mode) && !s.warmup);
  const n = active.length;
  if (!n) return { frames: 0 };

  const dts = active.map((s) => s.dt).sort((a, b) => a - b);
  const cpus = active.map((s) => s.cpu).sort((a, b) => a - b);
  const renders = active.map((s) => s.render).sort((a, b) => a - b);
  const gaps = active.map((s) => s.gap).sort((a, b) => a - b);
  const gpus = active.map((s) => s.gpu).filter((v) => typeof v === "number").sort((a, b) => a - b);

  const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
  const bucketStats = (subset) => {
    if (!subset.length) return { count: 0, avgDt: 0, p95Dt: 0, over20Pct: 0, over33Pct: 0 };
    const sd = subset.map((s) => s.dt).sort((a, b) => a - b);
    const o20 = subset.filter((s) => s.dt > 20).length;
    const o33 = subset.filter((s) => s.dt > 33.34).length;
    return {
      count: subset.length,
      avgDt: r2(avg(sd)),
      p95Dt: r2(percentile(sd, 95)),
      over20Pct: r2((o20 / subset.length) * 100),
      over33Pct: r2((o33 / subset.length) * 100),
    };
  };

  const totalDt = dts.reduce((a, b) => a + b, 0);
  const avgMs = totalDt / n;
  const p50Ms = percentile(dts, 50);
  const p90Ms = percentile(dts, 90);
  const p95Ms = percentile(dts, 95);
  const p99Ms = percentile(dts, 99);
  const p999Ms = percentile(dts, 99.9);
  const maxMs = dts[dts.length - 1];
  const toFps = (ms) => (ms > 0 ? r1(1000 / ms) : 0);

  const over20ms = active.filter((s) => s.dt > 20).length;
  const over33ms = active.filter((s) => s.dt > 33.34).length;
  const over50ms = active.filter((s) => s.dt > 50).length;
  const over100ms = active.filter((s) => s.dt > 100).length;

  const normalFrames = active.filter((s) => s.dt <= 20);
  const spikeFrames = active.filter((s) => s.dt > 20);

  const correlations = {
    shadowOn: bucketStats(active.filter((s) => s.shadow === 1)),
    shadowOff: bucketStats(active.filter((s) => s.shadow === 0)),
    hudSyncOn: bucketStats(active.filter((s) => s.hudSync === 1)),
    hudSyncOff: bucketStats(active.filter((s) => s.hudSync === 0)),
    multiTickSim: bucketStats(active.filter((s) => (s.ticks ?? 0) >= 2)),
    dprStep: bucketStats(active.filter((s) => s.dprStep === 1)),
    gcHeapDrop: bucketStats(active.filter((s) => (s.heapDrop ?? 0) >= 2)),
    powerboatPass: bucketStats(active.filter((s) => Boolean(s.pass))),
    clearWater: bucketStats(active.filter((s) => !s.pass)),
  };

  const topSpikes = [...spikeFrames]
    .sort((a, b) => b.dt - a.dt)
    .slice(0, 12);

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
    avgCpuMs: r2(avg(cpus)),
    p99CpuMs: r2(percentile(cpus, 99)),
    avgRenderMs: r2(avg(renders)),
    p99RenderMs: r2(percentile(renders, 99)),
    avgGapMs: r2(avg(gaps)),
    p99GapMs: r2(percentile(gaps, 99)),
    avgBoatsMs: r2(avg(active.map((s) => s.boats ?? 0))),
    avgWaterMs: r2(avg(active.map((s) => s.water ?? 0))),
    avgEnvMs: r2(avg(active.map((s) => s.env ?? 0))),
    avgSimMs: r2(avg(active.map((s) => s.sim ?? 0))),
    avgHudMs: r2(avg(active.map((s) => s.hud ?? 0))),
    avgGpuMs: gpus.length ? r2(avg(gpus)) : null,
    p99GpuMs: gpus.length ? r2(percentile(gpus, 99)) : null,
    spikeAvgCpuMs: r2(avg(spikeFrames.map((s) => s.cpu ?? 0))),
    spikeAvgRenderMs: r2(avg(spikeFrames.map((s) => s.render ?? 0))),
    spikeAvgGapMs: r2(avg(spikeFrames.map((s) => s.gap ?? 0))),
    normalAvgCpuMs: r2(avg(normalFrames.map((s) => s.cpu ?? 0))),
    avgCalls: Math.round(avg(active.map((s) => s.calls ?? 0))),
    maxCalls: Math.max(...active.map((s) => s.calls ?? 0)),
    avgTris: Math.round(avg(active.map((s) => s.tris ?? 0))),
    maxTris: Math.max(...active.map((s) => s.tris ?? 0)),
    dprMin: r2(Math.min(...active.map((s) => s.dpr ?? 1))),
    dprMax: r2(Math.max(...active.map((s) => s.dpr ?? 1))),
    correlations,
    topSpikes,
  };
}

function loadTelemetryArtifact(inputPath) {
  let target = inputPath;
  if (!target) {
    // Default: newest session or benchmark
    const candidates = [];
    if (existsSync(SESSIONS_DIR)) {
      for (const name of readdirSync(SESSIONS_DIR)) {
        const p = resolve(SESSIONS_DIR, name);
        if (statSync(p).isDirectory() && existsSync(resolve(p, "frames.ndjson"))) {
          candidates.push({ path: p, mtime: statSync(resolve(p, "frames.ndjson")).mtimeMs });
        }
      }
    }
    if (existsSync(BENCHMARKS_DIR)) {
      for (const name of readdirSync(BENCHMARKS_DIR)) {
        if (!name.endsWith(".json")) continue;
        const p = resolve(BENCHMARKS_DIR, name);
        candidates.push({ path: p, mtime: statSync(p).mtimeMs });
      }
    }
    candidates.sort((a, b) => b.mtime - a.mtime);
    if (!candidates.length) {
      throw new Error("No telemetry sessions or benchmarks found under .artifacts/telemetry/");
    }
    target = candidates[0].path;
  }

  const resolved = resolve(target);
  if (!existsSync(resolved)) throw new Error(`Not found: ${resolved}`);

  if (statSync(resolved).isDirectory()) {
    const framesPath = resolve(resolved, "frames.ndjson");
    const metaPath = resolve(resolved, "meta.json");
    const lines = readFileSync(framesPath, "utf8").trim().split("\n").filter(Boolean);
    const samples = lines.map((l) => JSON.parse(l));
    const meta = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, "utf8")) : {};
    return { label: basename(resolved), path: resolved, meta, samples, analysis: analyzeSamples(samples) };
  }

  if (resolved.endsWith(".ndjson")) {
    const lines = readFileSync(resolved, "utf8").trim().split("\n").filter(Boolean);
    const samples = lines.map((l) => JSON.parse(l));
    return { label: basename(resolved), path: resolved, meta: {}, samples, analysis: analyzeSamples(samples) };
  }

  const data = JSON.parse(readFileSync(resolved, "utf8"));
  if (Array.isArray(data.samples)) {
    return {
      label: data.label ?? basename(resolved),
      path: resolved,
      meta: data.meta ?? data.environment ?? {},
      samples: data.samples,
      analysis: analyzeSamples(data.samples),
    };
  }
  if (data.telemetrySummary) {
    return {
      label: data.label ?? basename(resolved),
      path: resolved,
      meta: data.environment ?? {},
      samples: [],
      analysis: data.telemetrySummary,
    };
  }
  throw new Error(`Unrecognized telemetry file format: ${resolved}`);
}

function printReport(record) {
  const a = record.analysis;
  console.log(`\n=== Telemetry Report: ${record.label} ===`);
  if (record.meta?.gpu) {
    console.log(
      `Env: quality=${record.meta.quality ?? "?"} · viewport=${record.meta.viewport?.width ?? "?"}x${record.meta.viewport?.height ?? "?"} · dpr=${record.meta.devicePixelRatio ?? "?"} (fixed=${Boolean(record.meta.fixedDpr)}) · GPU=${record.meta.gpu}`,
    );
  }
  if (!a || !a.frames) {
    console.log("No active gameplay frames recorded.");
    return;
  }
  console.log(`Frames: ${a.frames} active gameplay frames (${a.durationSec}s) · DPR range: ${a.dprMin ?? "?"}–${a.dprMax ?? "?"}`);
  console.log(
    `FPS:    avg ${a.avgFps} | median ${a.medianFps} | 5% low ${a.fps5Low} | 1% low ${a.fps1Low} | 0.1% low ${a.fps01Low}`,
  );
  console.log(
    `Frame:  avg ${a.avgMs}ms | p50 ${a.p50Ms}ms | p90 ${a.p90Ms}ms | p95 ${a.p95Ms}ms | p99 ${a.p99Ms}ms | p99.9 ${a.p999Ms}ms | max ${a.maxMs}ms`,
  );
  console.log(
    `Drops:  >20ms: ${a.over20ms} (${a.over20Pct}%) | >33.3ms (<30fps): ${a.over33ms} (${a.over33Pct}%) | >50ms: ${a.over50ms} (${a.over50Pct}%) | >100ms: ${a.over100ms}`,
  );
  console.log(
    `CPU:    total ${a.avgCpuMs}ms (p99 ${a.p99CpuMs}ms) | render ${a.avgRenderMs}ms (p99 ${a.p99RenderMs}ms) | boats ${a.avgBoatsMs}ms | water ${a.avgWaterMs}ms | env ${a.avgEnvMs}ms | sim ${a.avgSimMs}ms | hud ${a.avgHudMs}ms`,
  );
  console.log(
    `Wait:   gap(GPU/VSync/GC) avg ${a.avgGapMs}ms${a.p99GapMs !== undefined ? ` (p99 ${a.p99GapMs}ms)` : ""} | GPU timer: ${a.avgGpuMs !== null ? `${a.avgGpuMs}ms avg / ${a.p99GpuMs}ms p99` : "n/a"} | calls ${a.avgCalls} (max ${a.maxCalls}) | tris ${a.avgTris} (max ${a.maxTris})`,
  );

  if (a.correlations) {
    const c = a.correlations;
    console.log("\n--- Spike Correlations ---");
    const row = (name, b) =>
      console.log(
        `  ${name.padEnd(18)} n=${String(b.count).padStart(5)} | avg ${String(b.avgDt).padStart(6)}ms | p95 ${String(b.p95Dt).padStart(6)}ms | >20ms ${String(b.over20Pct).padStart(5)}% | >33ms ${String(b.over33Pct).padStart(5)}%`,
      );
    row("shadowUpdate=1", c.shadowOn);
    row("shadowUpdate=0", c.shadowOff);
    row("hudSync=1", c.hudSyncOn);
    row("hudSync=0", c.hudSyncOff);
    if (c.multiTickSim.count) row("simTicks>=2", c.multiTickSim);
    if (c.dprStep.count) row("dprStep=1", c.dprStep);
    if (c.gcHeapDrop.count) row("gcHeapDrop>=2MB", c.gcHeapDrop);
    if (c.powerboatPass.count) {
      row("powerboatPass", c.powerboatPass);
      row("clearWater", c.clearWater);
    }
  }

  if (a.topSpikes?.length) {
    console.log("\n--- Top Latency Spikes ---");
    for (const s of a.topSpikes.slice(0, 10)) {
      const tags = [];
      if (s.shadow) tags.push("shadow");
      if (s.hudSync) tags.push("hudSync");
      if (s.dprStep) tags.push("dprStep");
      if ((s.ticks ?? 0) >= 2) tags.push(`sim×${s.ticks}`);
      if ((s.heapDrop ?? 0) >= 2) tags.push(`GC(-${s.heapDrop}MB)`);
      if ((s.longTask ?? 0) >= 20) tags.push(`longTask(${s.longTask}ms)`);
      if (s.pass) tags.push(s.pass);
      console.log(
        `  dt=${String(s.dt.toFixed(1)).padStart(6)}ms | t=${(s.tick / 60).toFixed(1).padStart(5)}s | cpu=${s.cpu.toFixed(1)}ms (ren=${s.render.toFixed(1)} boat=${s.boats.toFixed(1)} wat=${s.water.toFixed(1)} env=${s.env.toFixed(1)} sim=${s.sim.toFixed(1)} hud=${s.hud.toFixed(1)}) gap=${s.gap.toFixed(1)}ms gpu=${s.gpu !== null && s.gpu !== undefined ? s.gpu.toFixed(1) + "ms" : "n/a"} pos=(${s.x},${s.z}) [${tags.join(", ")}]`,
      );
    }
  }
}

function printComparison(base, curr) {
  const a = base.analysis;
  const b = curr.analysis;
  console.log(`\n=== Comparison: ${base.label}  ->  ${curr.label} ===`);
  const metrics = [
    ["Avg FPS", a.avgFps, b.avgFps, true, ""],
    ["1% Low FPS", a.fps1Low, b.fps1Low, true, ""],
    ["0.1% Low FPS", a.fps01Low, b.fps01Low, true, ""],
    ["p50 Frame", a.p50Ms, b.p50Ms, false, "ms"],
    ["p95 Frame", a.p95Ms, b.p95Ms, false, "ms"],
    ["p99 Frame", a.p99Ms, b.p99Ms, false, "ms"],
    ["Max Spike", a.maxMs, b.maxMs, false, "ms"],
    [">20ms Drops", a.over20Pct, b.over20Pct, false, "%"],
    [">33ms Drops", a.over33Pct, b.over33Pct, false, "%"],
    ["Avg CPU", a.avgCpuMs, b.avgCpuMs, false, "ms"],
    ["Avg Render", a.avgRenderMs, b.avgRenderMs, false, "ms"],
    ["Avg GPU", a.avgGpuMs, b.avgGpuMs, false, "ms"],
  ];
  for (const [name, v1, v2, higherBetter, unit] of metrics) {
    if (v1 === null || v1 === undefined || v2 === null || v2 === undefined) continue;
    const diff = r2(v2 - v1);
    const sign = diff > 0 ? "+" : "";
    const improved = higherBetter ? diff > 0.05 : diff < -0.05;
    const regressed = higherBetter ? diff < -0.05 : diff > 0.05;
    const tag = improved ? "BETTER" : regressed ? "WORSE" : "SAME";
    console.log(
      `  ${name.padEnd(14)} ${String(v1 + unit).padStart(10)} -> ${String(v2 + unit).padStart(10)}  (${sign}${diff}${unit})  [${tag}]`,
    );
  }
}

function loadCaptureInput(arg) {
  // Check exact path first, then .artifacts/telemetry/captures/<arg>.json
  let filePath = resolve(arg);
  if (!existsSync(filePath)) {
    const byId = resolve(CAPTURES_DIR, arg.endsWith(".json") ? arg : `${arg}.json`);
    if (existsSync(byId)) filePath = byId;
    else throw new Error(`Capture or fixture not found: ${arg}`);
  }
  const raw = JSON.parse(readFileSync(filePath, "utf8"));
  if (Array.isArray(raw)) {
    // Plain InputEvent[] fixture (e.g. tests/fixtures/learn-script.json)
    const isClub = basename(filePath).includes("club");
    const lastTick = raw.reduce((m, e) => Math.max(m, Number(e.tick) || 0), 0);
    return {
      version: 1,
      id: basename(filePath, ".json"),
      label: `fixture:${basename(filePath, ".json")}`,
      durationTicks: Math.max(lastTick + 120, 60 * 35),
      durationSec: r2(Math.max(lastTick + 120, 60 * 35) / 60),
      raceOptions: { startMode: isClub ? "club" : "learn" },
      events: raw,
      environment: {},
    };
  }
  if (!Array.isArray(raw.events)) {
    throw new Error(`File does not contain a valid events array: ${filePath}`);
  }
  return raw;
}

async function runBenchmark(args) {
  const target = args._[1];
  if (!target) {
    console.error("Usage: node tools/benchmark.mjs run <capture.json | captureId | fixture.json> [options]");
    process.exit(1);
  }
  const capture = loadCaptureInput(target);
  const quality = args.quality ?? capture.environment?.quality ?? "high";
  const dpr = Number(args.dpr ?? Math.min(2, capture.environment?.devicePixelRatio ?? 1));
  const fixedDpr = Boolean(args["fixed-dpr"]);
  const warmupSec = Number(args.warmup ?? 3);
  const maxSec = args.seconds ? Number(args.seconds) : Math.max(10, Math.ceil((capture.durationTicks || 1800) / 60));
  const [vw, vh] = String(args.viewport ?? `${capture.environment?.viewport?.width ?? 1280}x${capture.environment?.viewport?.height ?? 720}`)
    .split("x")
    .map(Number);
  const label = args.label ?? `${capture.id}-${quality}-dpr${dpr}${fixedDpr ? "-fixed" : ""}`;

  let viteServer = null;
  let baseUrl = args.url;
  if (!baseUrl) {
    viteServer = await createServer({
      server: { host: "127.0.0.1", port: 0, strictPort: false },
      logLevel: "error",
    });
    await viteServer.listen();
    baseUrl = viteServer.resolvedUrls.local[0].replace(/\/$/, "");
  }

  let browser;
  try {
    const launchArgs = process.platform === "darwin"
      ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"]
      : ["--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"];
    browser = await chromium.launch({
      channel: "chrome",
      headless: !args.headed,
      args: launchArgs,
    });
    const context = await browser.newContext({
      viewport: { width: vw || 1280, height: vh || 720 },
      deviceScaleFactor: dpr,
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const url = new URL(baseUrl);
    url.searchParams.set("telemetry", "1");
    url.searchParams.set("gpuTimer", "1");
    url.searchParams.set("quality", quality);
    if (fixedDpr) url.searchParams.set("fixedDpr", "1");

    console.log(`Launching benchmark "${label}" (${maxSec}s + ${warmupSec}s warmup, quality=${quality}, viewport=${vw}x${vh}, dpr=${dpr}, fixedDpr=${fixedDpr})…`);
    await page.goto(url.href, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean(window.__tomtom && window.__tomtomTelemetry), null, { timeout: 30_000 });
    // Wait for river scenery to finish loading so startup I/O doesn't pollute gameplay baseline
    await page.waitForFunction(() => Boolean(window.__tomtom.environment().ready), null, { timeout: 30_000 });

    const capForReplay = {
      ...capture,
      durationTicks: Math.min(capture.durationTicks || maxSec * 60, (maxSec + warmupSec) * 60),
      durationSec: r2(Math.min(capture.durationTicks || maxSec * 60, (maxSec + warmupSec) * 60) / 60),
    };
    await page.evaluate((cap) => window.__tomtomTelemetry.loadBenchmark(cap), capForReplay);

    if (warmupSec > 0) {
      await page.waitForTimeout(warmupSec * 1000);
      await page.evaluate(() => {
        window.__tomtomTelemetry.resetStats();
      });
    }

    const deadline = Date.now() + maxSec * 1000;
    while (Date.now() < deadline) {
      const status = await page.evaluate(() => {
        const st = window.__tomtomTelemetry.benchmarkStatus();
        const mode = window.__tomtom.state().mode;
        return { done: Boolean(st?.done) || mode === "finished", tick: window.__tomtom.state().tick };
      });
      if (status.done) break;
      await page.waitForTimeout(500);
    }

    const result = await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      const info = gl?.getExtension("WEBGL_debug_renderer_info");
      return {
        samples: window.__tomtomTelemetry.samples(),
        gpu: info && gl ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "unknown",
        userAgent: navigator.userAgent,
      };
    });

    const analysis = analyzeSamples(result.samples);
    mkdirSync(BENCHMARKS_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const safeLabel = label.replace(/[^a-zA-Z0-9._-]/g, "-");
    const outPath = resolve(BENCHMARKS_DIR, `${stamp}-${safeLabel}.json`);
    const saved = {
      version: 1,
      label,
      ranAt: new Date().toISOString(),
      captureId: capture.id,
      captureLabel: capture.label,
      meta: {
        quality,
        viewport: { width: vw, height: vh },
        devicePixelRatio: dpr,
        fixedDpr,
        warmupSec,
        maxSec,
        gpu: result.gpu,
        userAgent: result.userAgent,
      },
      pageErrors,
      analysis,
      samples: result.samples,
    };
    writeFileSync(outPath, JSON.stringify(saved, null, 2));

    const record = { label, path: outPath, meta: saved.meta, samples: result.samples, analysis };
    printReport(record);
    console.log(`\nSaved benchmark artifact: ${outPath}`);
    if (pageErrors.length) console.warn("Page errors:", pageErrors);

    if (args.compare) {
      const base = loadTelemetryArtifact(args.compare);
      printComparison(base, record);
    }
  } finally {
    await browser?.close();
    await viteServer?.close();
  }
}

function listAll() {
  console.log("=== Saved Captures (.artifacts/telemetry/captures) ===");
  if (existsSync(CAPTURES_DIR)) {
    for (const f of readdirSync(CAPTURES_DIR).filter((n) => n.endsWith(".json")).sort().reverse()) {
      const d = JSON.parse(readFileSync(resolve(CAPTURES_DIR, f), "utf8"));
      console.log(`  ${f}  |  ${d.label}  |  ${d.durationSec}s  |  ${d.events?.length ?? 0} events${d.finished ? "  [finished]" : ""}`);
    }
  } else {
    console.log("  (none)");
  }
  console.log("\n=== Saved Benchmarks (.artifacts/telemetry/benchmarks) ===");
  if (existsSync(BENCHMARKS_DIR)) {
    for (const f of readdirSync(BENCHMARKS_DIR).filter((n) => n.endsWith(".json")).sort().reverse()) {
      const d = JSON.parse(readFileSync(resolve(BENCHMARKS_DIR, f), "utf8"));
      const a = d.analysis ?? {};
      console.log(`  ${f}  |  avg ${a.avgFps ?? "?"} FPS  |  1% low ${a.fps1Low ?? "?"}  |  max ${a.maxMs ?? "?"}ms`);
    }
  } else {
    console.log("  (none)");
  }
  console.log("\n=== Live Sessions (.artifacts/telemetry/sessions) ===");
  if (existsSync(SESSIONS_DIR)) {
    for (const dir of readdirSync(SESSIONS_DIR).sort().reverse()) {
      const sp = resolve(SESSIONS_DIR, dir, "summary.json");
      const s = existsSync(sp) ? JSON.parse(readFileSync(sp, "utf8")) : null;
      console.log(`  ${dir}  |  ${s ? `${s.frames} frames, avg ${s.avgFps} FPS, 1% low ${s.fps1Low}, max ${s.maxMs}ms` : "(no summary yet)"}`);
    }
  } else {
    console.log("  (none)");
  }
}

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0] ?? "report";

if (cmd === "run") {
  await runBenchmark(args);
} else if (cmd === "list") {
  listAll();
} else if (cmd === "report") {
  const rec = loadTelemetryArtifact(args._[1]);
  printReport(rec);
  if (args.compare) {
    const base = loadTelemetryArtifact(args.compare);
    printComparison(base, rec);
  }
} else {
  console.error(`Unknown command: ${cmd}. Use "run", "report", or "list".`);
  process.exit(1);
}

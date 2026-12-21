import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";
import type { Plugin } from "vite";

const SAFE_ID = /^[a-zA-Z0-9._-]{1,96}$/;
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const MAX_BODY_BYTES = 16 * 1024 * 1024;

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        rejectBody(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolveBody(text ? JSON.parse(text) : {});
      } catch (err) {
        rejectBody(err);
      }
    });
    req.on("error", rejectBody);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function validId(id: unknown): id is string {
  return typeof id === "string" && SAFE_ID.test(id) && !id.includes("..");
}

/**
 * Dev-server plugin that persists live framerate/latency telemetry and deterministic game
 * captures under `.artifacts/telemetry/` (gitignored) and serves them back for instant replay.
 * Active only in Vite dev mode; production builds are untouched.
 */
export function telemetryPlugin(): Plugin {
  let rootDir = process.cwd();
  const lastLogAt = new Map<string, number>();

  return {
    name: "tom-tom-telemetry",
    config(userConfig, { command }) {
      rootDir = resolve(userConfig.root ?? ".");
      return {
        define: {
          // Never bake telemetry auto-start into production builds even if TOMTOM_TELEMETRY=1 is exported.
          __TELEMETRY_AUTO__: JSON.stringify(command === "serve" && process.env.TOMTOM_TELEMETRY === "1"),
        },
      };
    },
    configureServer(server) {
      const baseDir = resolve(rootDir, ".artifacts/telemetry");
      const sessionsDir = resolve(baseDir, "sessions");
      const capturesDir = resolve(baseDir, "captures");

      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url ?? "";
        const urlPath = rawUrl.split("?")[0];
        if (!urlPath.startsWith("/__telemetry/")) return next();

        if (req.method === "POST") {
          const origin = req.headers.origin;
          if (origin && !LOCAL_ORIGIN.test(origin)) {
            return sendJson(res, 403, { error: "Cross-origin telemetry write forbidden" });
          }
          const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
          if (!contentType.startsWith("application/json")) {
            return sendJson(res, 415, { error: "Expected application/json" });
          }
        }

        try {
          if (req.method === "POST" && urlPath === "/__telemetry/session") {
            const body = (await readJsonBody(req)) as { sessionId?: string; meta?: Record<string, unknown> };
            if (!validId(body.sessionId)) return sendJson(res, 400, { error: "Invalid sessionId" });
            const dir = resolve(sessionsDir, body.sessionId);
            mkdirSync(dir, { recursive: true });
            const metaPath = resolve(dir, "meta.json");
            writeFileSync(metaPath, JSON.stringify({ sessionId: body.sessionId, ...(body.meta ?? {}) }, null, 2));
            console.log(`[telemetry] Session started: ${body.sessionId} -> .artifacts/telemetry/sessions/${body.sessionId}`);
            return sendJson(res, 200, { ok: true, dir: `.artifacts/telemetry/sessions/${body.sessionId}` });
          }

          if (req.method === "POST" && urlPath === "/__telemetry/frames") {
            const body = (await readJsonBody(req)) as {
              sessionId?: string;
              frames?: Record<string, unknown>[];
              summary?: Record<string, unknown>;
            };
            if (!validId(body.sessionId) || !Array.isArray(body.frames)) {
              return sendJson(res, 400, { error: "Invalid payload" });
            }
            const dir = resolve(sessionsDir, body.sessionId);
            mkdirSync(dir, { recursive: true });
            if (body.frames.length > 0) {
              const lines = body.frames.map((f) => JSON.stringify(f)).join("\n") + "\n";
              appendFileSync(resolve(dir, "frames.ndjson"), lines);
            }
            if (body.summary) {
              writeFileSync(resolve(dir, "summary.json"), JSON.stringify(body.summary, null, 2));
            }
            const worst = body.frames.reduce((m, f) => Math.max(m, Number(f.dt) || 0), 0);
            const now = Date.now();
            if (worst >= 50 && now - (lastLogAt.get(body.sessionId) ?? 0) > 4000) {
              lastLogAt.set(body.sessionId, now);
              const spike = body.frames.find((f) => (Number(f.dt) || 0) === worst);
              console.log(
                `[telemetry] Spike ${worst.toFixed(1)}ms (cpu=${Number(spike?.cpu ?? 0).toFixed(1)}ms render=${Number(spike?.render ?? 0).toFixed(1)}ms tick=${spike?.tick ?? "?"} mode=${spike?.mode ?? "?"})`,
              );
            }
            return sendJson(res, 200, { ok: true, count: body.frames.length });
          }

          if (req.method === "POST" && urlPath === "/__telemetry/capture") {
            const body = (await readJsonBody(req)) as {
              id?: string;
              reason?: string;
              label?: string;
              durationTicks?: number;
              events?: unknown[];
              [k: string]: unknown;
            };
            if (!validId(body.id) || !Array.isArray(body.events)) {
              return sendJson(res, 400, { error: "Invalid capture" });
            }
            mkdirSync(capturesDir, { recursive: true });
            const outPath = resolve(capturesDir, `${body.id}.json`);
            const existed = existsSync(outPath);
            writeFileSync(outPath, JSON.stringify(body, null, 2));
            if (!existed || body.reason === "manual" || body.reason === "finish") {
              const sec = ((Number(body.durationTicks) || 0) / 60).toFixed(1);
              console.log(
                `[telemetry] Capture saved (${body.reason ?? "auto"}): .artifacts/telemetry/captures/${body.id}.json (${sec}s, ${body.events.length} events)`,
              );
            }
            return sendJson(res, 200, {
              ok: true,
              id: body.id,
              path: `.artifacts/telemetry/captures/${body.id}.json`,
            });
          }

          if (req.method === "GET" && urlPath === "/__telemetry/list") {
            const captures: Record<string, unknown>[] = [];
            if (existsSync(capturesDir)) {
              for (const name of readdirSync(capturesDir)) {
                if (!name.endsWith(".json")) continue;
                try {
                  const full = resolve(capturesDir, name);
                  const data = JSON.parse(readFileSync(full, "utf8")) as Record<string, unknown>;
                  captures.push({
                    id: data.id ?? name.replace(/\.json$/, ""),
                    label: data.label ?? name,
                    savedAt: data.savedAt ?? statSync(full).mtime.toISOString(),
                    durationTicks: data.durationTicks ?? 0,
                    durationSec: data.durationSec ?? 0,
                    finished: Boolean(data.finished),
                    eventCount: Array.isArray(data.events) ? data.events.length : 0,
                    telemetrySummary: data.telemetrySummary ?? null,
                    path: `.artifacts/telemetry/captures/${name}`,
                  });
                } catch {
                  /* skip unreadable capture */
                }
              }
            }
            captures.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));

            const sessions: Record<string, unknown>[] = [];
            if (existsSync(sessionsDir)) {
              for (const name of readdirSync(sessionsDir)) {
                const dir = resolve(sessionsDir, name);
                if (!statSync(dir).isDirectory()) continue;
                let summary: unknown = null;
                let meta: unknown = null;
                try {
                  const sp = resolve(dir, "summary.json");
                  if (existsSync(sp)) summary = JSON.parse(readFileSync(sp, "utf8"));
                  const mp = resolve(dir, "meta.json");
                  if (existsSync(mp)) meta = JSON.parse(readFileSync(mp, "utf8"));
                } catch {
                  /* ignore partial writes */
                }
                sessions.push({
                  id: name,
                  meta,
                  summary,
                  path: `.artifacts/telemetry/sessions/${name}`,
                });
              }
            }
            sessions.sort((a, b) => String(b.id).localeCompare(String(a.id)));
            return sendJson(res, 200, { captures, sessions });
          }

          if (req.method === "GET" && urlPath.startsWith("/__telemetry/capture/")) {
            const id = decodeURIComponent(urlPath.slice("/__telemetry/capture/".length)).replace(/\.json$/, "");
            if (!validId(id)) return sendJson(res, 400, { error: "Invalid capture id" });
            const full = resolve(capturesDir, `${id}.json`);
            if (!existsSync(full)) return sendJson(res, 404, { error: "Capture not found" });
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json");
            res.setHeader("Cache-Control", "no-store");
            res.end(readFileSync(full));
            return;
          }

          return sendJson(res, 404, { error: "Not found" });
        } catch (err) {
          return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        }
      });
    },
  };
}

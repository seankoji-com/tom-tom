// RaceState is mutable. Retain scalar values to detect edges between renders.
import type { Boat } from "../sim/boat";
import { radians } from "../sim/math";
import { TICK_RATE, type RaceState } from "../sim/race";

export type CueName = "countdown-pip" | "start-horn" | "finish-horn" | "rival-pip" |
  "warning-horn" | "preparatory-horn" | "one-minute-horn" | "recall-horn" |
  "hull-impact" | "buoy-impact" | "hull-slap" | "cloth-rustle" | "boom-crack" | "block-click" | "board-clunk" |
  "tiller-creak" | "capsize-splash" | "afloat-splash";
export interface Cue { tick: number; name: CueName; strength: number }
export interface RivalPosition { pan: number; distance: number }

export function snapshot(race: RaceState) {
  const b = race.boat;
  return {
    tick: race.tick, countdown: race.countdown, log: race.log.length,
    sheet: b.sheet, boomSide: Math.sign(b.boom), trim: b.trimState,
    board: b.boardRaised, recovering: b.recover > 0, steerAnchor: b.steer,
    rivalFinishes: race.rivals.map(r => r.finished), sheetTravel: 0, ropeRun: 0, slapPhase: 0,
  };
}
type Snapshot = ReturnType<typeof snapshot>;
const unit = (value: number) => Math.max(0, Math.min(1, value));

function flutter(b: Boat) {
  if (b.recover > 0 || b.finished) return 0;
  return b.trimState === "into wind" ? 1 : b.trimState === "flapping" ? 0.62 : 0;
}

/**
 * `windPan` is where the wind comes from relative to the listener, −1 (left ear) … 1 (right ear),
 * so the wind is heard on the side it blows from — the "wind on your neck" cue for feel mode.
 */
export function mixRace(
  race: RaceState, prev: Snapshot, positions: readonly RivalPosition[], sternPan = 0, windPan = 0,
) {
  const b = race.boat;
  const next = snapshot(race);
  const cues: Cue[] = [];
  const cue = (name: CueName, strength = 1, tick = race.tick) => { cues.push({ tick, name, strength }); };
  const dt = Math.max(0, race.tick - prev.tick) / TICK_RATE;
  // The apparent *from* vector is true wind from + boat velocity (both in m/s).
  const trueWind = b.wind * 1852 / 3600;
  const angle = radians(b.heading - b.from);
  const apparent = Math.hypot(trueWind + b.speed * Math.cos(angle), b.speed * Math.sin(angle));
  const wind = unit(apparent / 7.5);
  const sailing = race.mode === "sailing" && !b.finished && b.recover <= 0;
  const speed = sailing ? unit(b.speed / 2.6) : 0;
  const luff = sailing ? flutter(b) : 0;
  const sheetDelta = sailing && !prev.recovering ? b.sheet - prev.sheet : 0;
  next.ropeRun = dt > 0 ? unit(sheetDelta / dt / 0.65) : prev.ropeRun;

  if (b.impact && b.impact.tick > prev.tick && b.impact.tick <= race.tick) {
    cue(b.impact.buoy === undefined ? "hull-impact" : "buoy-impact", b.impact.strength, b.impact.tick);
  }
  if (race.startMode === "learn") {
    for (const seconds of [2, 1]) {
      if (prev.countdown > seconds && race.countdown <= seconds) {
        cue("countdown-pip", 1, prev.tick + Math.ceil((prev.countdown - seconds) * TICK_RATE));
      }
    }
  }
  // Announcements retain the exact tick even when a frame spans several steps.
  let heardGybe = false;
  for (let i = prev.log; i < race.log.length; i++) {
    const entry = race.log[i];
    const { signal, tick } = entry;
    if (signal === "gybe" || signal === "crash-gybe") {
      if (entry.gybeBoat === 0) {
        cue("boom-crack", signal === "crash-gybe" ? 1.45 : 0.6 + 0.4 * b.sheetLoad, tick);
        heardGybe = true;
      }
    } else if (signal && signal !== "start") cue(`${signal}-horn`, 1, tick);
    else if (signal === "start" || entry.text.startsWith("Go!")) cue("start-horn", 1, tick);
    else if (entry.text === "Finished!") cue("finish-horn", 1, tick);
  }
  race.rivals.forEach((rival, i) => {
    if (rival.finished && !prev.rivalFinishes[i]) cue("rival-pip");
  });
  if (next.recovering !== prev.recovering) cue(next.recovering ? "capsize-splash" : "afloat-splash");
  if (b.boardRaised !== prev.board) cue("board-clunk", b.boardRaised ? 0.7 : 1);
  next.boomSide ||= prev.boomSide;
  if (sailing && !prev.recovering) {
    if (b.trimState !== prev.trim) cue("cloth-rustle");
    if (!heardGybe && prev.boomSide && prev.boomSide !== next.boomSide) cue("boom-crack", 0.6 + 0.4 * b.sheetLoad);
    // Accumulate actual sheet travel. Holding the key against the stop is silent.
    next.sheetTravel = sheetDelta > 0 ? 0 : prev.sheetTravel - sheetDelta;
    if (next.sheetTravel >= 0.032) {
      cue("block-click", 0.55 + 0.45 * b.sheetLoad);
      next.sheetTravel %= 0.032;
    }
    if (Math.abs(b.steer - prev.steerAnchor) >= 0.39) cue("tiller-creak", 0.4 + 0.6 * speed);
    else next.steerAnchor = prev.steerAnchor;
  }
  // Integrate a wave encounter rate. A stationary hull still rocks.
  const wave = Math.sin(race.tick * 0.013 + Math.sin(race.tick * 0.027));
  next.slapPhase = prev.slapPhase + dt * (0.46 + speed * 1.65) * (1 + 0.27 * wave);
  if (next.slapPhase >= 1) {
    next.slapPhase %= 1;
    if (!next.recovering) cue("hull-slap", (0.2 + speed * 0.8) * (0.8 + wave * 0.2));
  }
  const levels = {
    wind: 0.045 + 0.38 * wind * wind, wash: 0.48 * speed ** 1.45,
    wake: speed * 0.32 + (next.recovering ? 0.62 : 0), lap: 0.13,
    luff: 0.58 * luff, rope: 0.30 * next.ropeRun,
    creak: sailing ? 0.40 * unit((b.sheetLoad - 0.55) / 0.24) : 0,
  };
  const rivals = race.rivals.map((rival, i) => {
    const { pan, distance } = positions[i];
    const attenuation = race.mode === "sailing" && !rival.finished && !b.finished ? 0.35 / (1 + (distance / 7) ** 2) : 0;
    return { pan, distance, wash: 0.48 * unit(rival.speed / 2.6) * attenuation, luff: 0.58 * flutter(rival) * attenuation };
  });
  return {
    next, cues, levels, rivals, sternPan, windPan: Math.max(-1, Math.min(1, windPan)) * 0.75,
    windHz: 310 + 1850 * wind * wind, washHz: 1250 + speed * 2400,
    flutterHz: 6 + luff * 3 + wind * 3, clothHz: 650 + 1100 * luff,
    creakHz: 195 + 170 * b.sheetLoad, wakeHz: next.recovering ? 370 : 175 + speed * 150,
  };
}
export type Mix = ReturnType<typeof mixRace>;

import { steadyWind, type Wind } from "./boat";

export const SERIES_WINDS = [7, 9, 11] as const;

export type FinishTimes = readonly (number | null)[];
export interface SeriesState {
  results: readonly FinishTimes[];
  /**
   * Chooses which club boats sail this series. The same rivals race all three races (results are
   * indexed by fleet position), and each new series uses the next seed for a fresh line-up.
   */
  seed?: number;
  /** Saved results are indexed by lane. Keep the old draw until the next series. */
  fleetVersion?: 1 | 2;
}
export interface Standing { boat: number; place: number; points: number[]; total: number }

export function createSeries(seed = 1): SeriesState {
  return { results: [], seed };
}

/** The series after a completed one: same scoring, next line-up of rivals. */
export function nextSeries(previous: SeriesState): SeriesState {
  return createSeries((previous.seed ?? 1) + 1);
}

export function seriesWind(series: SeriesState): Wind {
  return { from: steadyWind.from, speed: SERIES_WINDS[Math.min(series.results.length, SERIES_WINDS.length - 1)] };
}

export function scoreRace(times: FinishTimes): number[] {
  const finishers = times.filter((time): time is number => time !== null);
  return times.map((time) => {
    if (time === null) return times.length + 1;
    const ahead = finishers.filter((other) => other < time).length;
    const tied = finishers.filter((other) => other === time).length;
    return ahead + (tied + 1) / 2;
  });
}

export function recordRace(series: SeriesState, times: FinishTimes): SeriesState {
  if (series.results.length >= SERIES_WINDS.length) return series;
  return { ...series, results: [...series.results, [...times]], fleetVersion: series.fleetVersion ?? 2 };
}

export function seriesStandings(series: SeriesState): Standing[] {
  const scores = series.results.map(scoreRace);
  if (!scores.length) return [];
  const boats = scores[0].map((_, boat) => {
    const points = scores.map((race) => race[boat]);
    return { boat, place: 0, points, total: points.reduce((sum, score) => sum + score, 0) };
  });
  function compare(a: Standing, b: Standing) {
    if (a.total !== b.total) return a.total - b.total;
    const bestA = [...a.points].sort((x, y) => x - y);
    const bestB = [...b.points].sort((x, y) => x - y);
    for (let i = 0; i < bestA.length; i++) if (bestA[i] !== bestB[i]) return bestA[i] - bestB[i];
    for (let i = a.points.length - 1; i >= 0; i--) if (a.points[i] !== b.points[i]) return a.points[i] - b.points[i];
    return 0;
  }
  boats.sort(compare);
  boats.forEach((row, index) => {
    const previous = boats[index - 1];
    row.place = previous && compare(row, previous) === 0 ? previous.place : index + 1;
  });
  return boats;
}

export function restoreSeries(saved: unknown, boats: number): SeriesState {
  const results = (saved as Partial<SeriesState> | null)?.results;
  const rawSeed = (saved as Partial<SeriesState> | null)?.seed;
  const seed = Number.isSafeInteger(rawSeed) && (rawSeed as number) > 0 ? (rawSeed as number) : 1;
  if (!Array.isArray(results) || results.length > SERIES_WINDS.length) return createSeries(seed);
  if (!results.every((times) => Array.isArray(times) && times.length === boats &&
    times.every((time) => time === null || typeof time === "number" && Number.isFinite(time) && time >= 0))) {
    return createSeries(seed);
  }
  if (!results.length) return createSeries(seed);
  return { results, seed, fleetVersion: (saved as SeriesState).fleetVersion === 2 ? 2 : 1 };
}

import { liveryKey, type FleetBoat } from "../sim/fleet";
import { raceEntries, type RaceState } from "../sim/race";
import { SERIES_WINDS, seriesStandings, type SeriesState } from "../sim/series";

export const badges = {
  start: "Cross within 3 seconds of the horn",
  gybe: "Gybe without a crash gybe all race",
  wash: "Ride a wake cleanly",
  rules: "Finish a club race without a protest against you",
  tack: "Tack, straighten and regain speed within six seconds",
  gust: "Catch a gust with a full sail and keep the boat flat",
  pass: "Overtake three different boats in one race",
  streak: "Hold a full sail and a flat boat for ten seconds",
  win: "Win a fleet race",
};

export function earned(state: RaceState) {
  if (state.mode !== "finished" || state.boat.finishTime === null) return [];
  const playerGybes = state.log.filter(e => e.gybeBoat === 0);
  const keys: string[] = [];
  if (state.startTime !== null && state.startTime <= 3) keys.push("start");
  if (playerGybes.some(e => e.signal === "gybe") && !playerGybes.some(e => e.signal === "crash-gybe")) keys.push("gybe");
  if (state.cleanCrossings > 0) keys.push("wash");
  if (state.startMode === "club" && !state.log.some(e => e.protest?.boat === 0)) keys.push("rules");
  const stats = state.highlights;
  if (stats?.cleanTacks) keys.push("tack");
  if (stats?.caughtGust) keys.push("gust");
  if (stats && stats.passes.size >= 3) keys.push("pass");
  if (stats?.streak) keys.push("streak");
  const time = state.boat.finishTime;
  if (state.rivals.every(other => other.finishTime === null || other.finishTime > time)) keys.push("win");
  return keys;
}

export const rounds = 3;
export const complete = (series: SeriesState) => series.results.length === SERIES_WINDS.length;

// Each finish carries the full series so a sailor joining mid-series keeps early results.
export function remember(history: SeriesState[], series: SeriesState) {
  if (!series.results.length) return;
  const previous = history.findIndex(s => s.seed === series.seed);
  if (previous < 0) history.push(series);
  else if (history[previous].results.length <= series.results.length) history[previous] = series;
  history.sort((a, b) => (a.seed ?? 1) - (b.seed ?? 1));
}

export function season(series: SeriesState[]) {
  const places = series.filter(complete).map(s => seriesStandings(s).find(row => row.boat === 0)!.place);
  const total = places.reduce((sum, place) => sum + place, 0);
  const finishes = series.flatMap(s => s.results).filter(times => times[0] !== null).length;
  const cup = places.length !== rounds || finishes !== rounds * SERIES_WINDS.length ? ""
    : total <= 6 ? "Gold" : total <= 9 ? "Silver" : "Bronze";
  return { places, total, finishes, cup };
}

export function lineup(player: FleetBoat, series: SeriesState) {
  return [player, ...raceEntries("club", series.seed, player, series.fleetVersion === 1).map(entry => entry.fleet!)];
}

export function rivalries(player: FleetBoat, history: SeriesState[]) {
  const records = new Map<string, { boat: FleetBoat; wins: number; losses: number; ties: number }>();
  for (const series of history) {
    lineup(player, series).forEach((boat, index) => {
      if (!index) return;
      const key = liveryKey(boat);
      const row = records.get(key) ?? { boat, wins: 0, losses: 0, ties: 0 };
      for (const times of series.results) {
        const us = times[0] ?? Infinity, them = times[index] ?? Infinity;
        if (us === them) row.ties++;
        else if (us < them) row.wins++;
        else row.losses++;
      }
      records.set(key, row);
    });
  }
  return [...records.values()].sort((a, b) => Math.abs(a.wins - a.losses) - Math.abs(b.wins - b.losses)
    || b.wins + b.losses - a.wins - a.losses);
}

import { FLEET, liveryKey, TOM_TOM, type FleetBoat } from "../sim/fleet";
import { CLUB_RIVALS, type RaceState } from "../sim/race";
import { restoreSeries, type SeriesState } from "../sim/series";
import { storageKey } from "./profiles";
import { badges, earned, remember, rounds, season } from "./season";

export interface Book {
  history: Record<string, SeriesState[]>;
  badges: string[];
  flag: number;
}

const key = storageKey("tom-tom-clubhouse-v1");
function read(name: string) {
  try { return JSON.parse(localStorage.getItem(name) ?? "null"); }
  catch { return null; }
}

export function load(): Book {
  const saved = read(key);
  const history: Book["history"] = {};
  for (const boat of FLEET) {
    const id = liveryKey(boat);
    const list: SeriesState[] = history[id] = [];
    const entries = saved?.history?.[id];
    if (Array.isArray(entries)) {
      for (const entry of entries) remember(list, restoreSeries(entry, CLUB_RIVALS + 1));
    }
    // Preserve the original standings even if the next race starts a fresh series.
    const original = storageKey("tom-tom-club-series-river" + (boat === TOM_TOM ? "" : ":" + id));
    remember(list, restoreSeries(read(original), CLUB_RIVALS + 1));
  }
  return {
    history,
    badges: Object.keys(badges).filter(id => Array.isArray(saved?.badges) && saved.badges.includes(id)),
    flag: Number.isInteger(saved?.flag) ? saved.flag : 0,
  };
}

export function save(book: Book) {
  try {
    localStorage.setItem(key, JSON.stringify(book));
    return true;
  } catch { return false; }
}

export function update(book: Book, state: RaceState) {
  if (state.mode !== "finished") return;
  const player = FLEET.find(boat => boat.name === state.boat.playerName);
  if (player && state.series) remember(book.history[liveryKey(player)], state.series);
  book.badges = [...new Set([...book.badges, ...earned(state)])];
}

export function trophies(book: Book) {
  const cups: { boat: FleetBoat; number: number; cup: string }[] = [];
  for (const boat of FLEET) {
    const history = book.history[liveryKey(boat)];
    for (let i = 0; i + rounds <= history.length; i += rounds) {
      const { cup } = season(history.slice(i, i + rounds));
      if (cup) cups.push({ boat, number: 1 + i / rounds, cup });
    }
  }
  return cups;
}

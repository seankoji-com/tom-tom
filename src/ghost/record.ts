import { type Assistance, KEYS, type InputEvent, type Physics } from "../sim/race";
import { normaliseTrafficRoll } from "../sim/wash";
import type { Course } from "../sim/boat";
import { Playback, type Follower } from "../replay/playback";

// v2: the race course became laps of two marks; a v1 ghost sailed the one-mark course.
// v3: the course follows the river round four marks, with gusts; a v2 ghost would sail off the course.
// v5: the new pre-start changes the initial pose and input timing. Each course gets its own ghost.
// v6: old inputs follow a different track with the new sail polar.
// v7: 15-second pre-start, 9-spot weight and randomised speedboat traffic change input timing and track.
// v8: Have fun takes weight input and always trims automatically.
// v9: difficulty sets the weather and automatic balance.
const KEY = "tom-tom-ghost-v9";
// A five-minute race is about 2,000 key events, near 100 KiB of JSON; leave room for busier fingers.
const MAX_CHARS = 384 * 1024;
/** `wrecks`: sailed where a powerboat could wreck her; ghosts saved before wrecks replay without them. */
export interface BestRace { assistance?: Assistance; buoyContacts?: boolean; player?: string; trafficRoll?: number; riverCat?: boolean; wrecks?: boolean; physics?: Physics; finishTime: number; events: InputEvent[] }
type Store = Pick<Storage, "getItem" | "setItem">;

export function ghostPlayback(best: BestRace, course?: Course, follower?: Follower) {
  return new Playback(best.events, {
    assistance: best.assistance, player: best.player, course, trafficRoll: best.trafficRoll, riverCat: best.riverCat,
    buoyContacts: best.buoyContacts ?? false, wrecks: best.wrecks, physics: best.physics,
  }, follower);
}

function validEvent(e: InputEvent) {
  return e && Number.isSafeInteger(e.tick) && e.tick >= 0 &&
    (e.type === "board" || (e.type === "assist" && ["fun", "club", "expert"].includes(e.assistance)) || ((e.type === "down" || e.type === "up") && KEYS.includes(e.key)));
}
export function loadBest(storage?: Store, key = KEY): BestRace | null {
  try {
    const raw = (storage ?? localStorage).getItem(key);
    if (!raw || raw.length > MAX_CHARS) return null;
    const r = JSON.parse(raw);
    if (!r || !Number.isFinite(r.finishTime) || r.finishTime <= 0 ||
        !Array.isArray(r.events) || !r.events.every(validEvent)) return null;
    return { assistance: ["fun", "club", "expert"].includes(r.assistance) ? r.assistance : undefined,
      finishTime: r.finishTime, events: r.events, player: typeof r.player === "string" ? r.player : undefined,
      buoyContacts: r.buoyContacts === true || undefined,
      wrecks: r.wrecks === true || undefined, physics: r.physics === 2 || r.physics === 3 || r.physics === 4 || r.physics === 5 || r.physics === 6 ? r.physics : undefined,
      trafficRoll: normaliseTrafficRoll(r.trafficRoll),
      riverCat: typeof r.riverCat === "boolean" ? r.riverCat : undefined };
  } catch { return null; }
}

export function storeBest(previous: BestRace | null, race: BestRace, storage?: Store, key = KEY): BestRace | null {
  if (previous && previous.finishTime <= race.finishTime) return previous;
  if (race.events.length > MAX_CHARS / 20) return previous;
  const raw = JSON.stringify(race);
  if (raw.length > MAX_CHARS) return previous;
  try {
    const saved = loadBest(storage, key);
    if (saved && saved.finishTime <= race.finishTime) return saved;
    (storage ?? localStorage).setItem(key, raw);
  } catch { /* The best run is still usable this session. */ }
  return race;
}

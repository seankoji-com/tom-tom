// Where every boat sailed, from the start gun until she finished or the race closed, for the route map.
import type { RaceState } from "../sim/race";

/** How often a position is kept, in sim ticks: four times a second at 60 Hz. */
export const ROUTE_EVERY = 15;

export interface RouteTrack {
  /** Sim tick of each kept position, rising. */
  ticks: number[];
  xs: number[];
  zs: number[];
  /** True once the track is over: the boat finished, was wrecked, or the race closed. */
  done: boolean;
  /** True when the track ended because the boat crossed her finish line. */
  home?: boolean;
}

/**
 * Keeps each boat's track as the race is sailed. Boat 0 is the sailor, then the rivals in race order. A track
 * starts at the gun and ends where the boat crossed her finish line (or was wrecked), so a boat sailing on
 * afterwards does not draw past the line. Feed it every tick of the race, live or re-sailed.
 */
export class RouteLog {
  tracks: RouteTrack[] = [];
  /** Tick of the gun: the first kept position. Null before the start. */
  startTick: number | null = null;
  /** Tick of the last kept position of any boat. */
  endTick = 0;

  observe(state: RaceState) {
    if (state.freeSail || state.countdown > 0) return;
    const boats = [state.boat, ...state.rivals];
    if (this.startTick === null) {
      this.startTick = state.tick;
      this.tracks = boats.map(() => ({ ticks: [], xs: [], zs: [], done: false }));
    }
    const due = (state.tick - this.startTick) % ROUTE_EVERY === 0;
    const closing = state.mode === "finished";
    boats.forEach((boat, i) => {
      const track = this.tracks[i];
      if (!track || track.done) return;
      const over = boat.finished || closing;
      if (!due && !over) return;
      track.ticks.push(state.tick);
      track.xs.push(boat.x);
      track.zs.push(boat.z);
      this.endTick = Math.max(this.endTick, state.tick);
      if (over) {
        track.done = true;
        track.home = boat.finishTime !== null;
      }
    });
  }
}

/** Where a track's boat was at `tick`, between its kept positions; its last position once the track is over. */
export function trackAt(track: RouteTrack, tick: number) {
  const { ticks, xs, zs } = track;
  if (!ticks.length) return null;
  if (tick <= ticks[0]) return { x: xs[0], z: zs[0], index: 0 };
  const last = ticks.length - 1;
  if (tick >= ticks[last]) return { x: xs[last], z: zs[last], index: last };
  let low = 0, high = last;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (ticks[mid] <= tick) low = mid; else high = mid;
  }
  const t = (tick - ticks[low]) / (ticks[high] - ticks[low]);
  return { x: xs[low] + (xs[high] - xs[low]) * t, z: zs[low] + (zs[high] - zs[low]) * t, index: low };
}

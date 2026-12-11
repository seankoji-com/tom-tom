import { coursePoint, markAcross, markAlong, windwardSide } from "../sim/boat";
import type { GybeSignal } from "../sim/gybe";
import { difference, distance } from "../sim/math";
import { boatName, TICK_RATE, type RaceState } from "../sim/race";

const mark = coursePoint(markAlong, markAcross);
const offWind = ({ boat }: RaceState) => Math.abs(difference(boat.heading, boat.from));
const slowBoardUp = ({ boat }: RaceState) => boat.boardRaised && boat.speed < 1.65;

export class CoachMemory {
  tack: RaceState["boat"]["tack"] | undefined;
  tackedAt = -Infinity;
  lastCall = -Infinity;
  active: CoachCall | null = null;
  gybe?: { tick: number; signal: GybeSignal };
  readonly since = new Map<string, number>();
  readonly lastSpoken = new Map<string, number>();
}

export interface CoachRule {
  id: string;
  when(state: RaceState, memory: CoachMemory): boolean;
  say: string | ((state: RaceState) => string);
  cooldownS: number;
  priority: number;
}
type CoachCall = Omit<CoachRule, "say"> & { say: string };

export function dirtyAirLine({ startMode, boat, rivals }: RaceState) {
  if (startMode !== "club" || boat.recover > 0 || boat.windShadow < 0.25) return "";
  const rival = boat.shadowedBy === null ? undefined : rivals[boat.shadowedBy - 1];
  const source = rival ? boatName(rival) : undefined;
  return source ? `You're in ${source}'s dirty air. Sail out of it to find more wind.` : "";
}

export const coachRules: CoachRule[] = [
  { id: "crash-gybe", priority: 120, cooldownS: 6, when: (s, m) =>
    m.gybe?.signal === "crash-gybe" && s.tick - m.gybe.tick < 4 * TICK_RATE,
    say: "Next time, sheet in before the gybe. Duck and move across as the boom comes over." },
  { id: "gybe", priority: 105, cooldownS: 6, when: (s, m) =>
    m.gybe?.signal === "gybe" && s.tick - m.gybe.tick < 4 * TICK_RATE,
    say: "Nice gybe! You sheeted in and moved your weight across as the boom came over." },
  { id: "hike", priority: 100, cooldownS: 12, when: ({ boat }) => boat.heel * windwardSide(boat) < -23,
    say: "Hike out to windward to bring Tom Tom flat." },
  { id: "move-in", priority: 100, cooldownS: 12, when: ({ boat }) => boat.heel * windwardSide(boat) > 23,
    say: "Move in a little. Tom Tom is heeling towards you." },
  { id: "bear-away", priority: 90, cooldownS: 12, when: ({ boat }) => boat.trimState === "into wind",
    say: "Bear away until the mainsail fills. Your bow is too close to the wind." },
  { id: "round", priority: 80, cooldownS: 30, when: ({ boat }) =>
    boat.phase === 1 && distance(boat.x, boat.z, mark) < 10,
    say: "Round the mark to starboard. Keep it on your right." },
  { id: "dirty-air", priority: 78, cooldownS: 12,
    when: s => !!dirtyAirLine(s),
    say: dirtyAirLine },
  { id: "sheet-in", priority: 70, cooldownS: 12, when: ({ boat }) => boat.trimState === "flapping",
    say: "Sheet in a little. See the front of the mainsail luffing?" },
  { id: "ease", priority: 70, cooldownS: 12, when: ({ boat }) => boat.trimState === "tight",
    say: "Ease the sheet a little. The mainsail is pulled in too tight." },
  { id: "after-tack", priority: 75, cooldownS: 10, when: (s, m) => s.tick - m.tackedAt < 5 * TICK_RATE,
    say: "Across on the new tack! Centre the rudder and settle on the windward side." },
  { id: "board-upwind", priority: 65, cooldownS: 20, when: s => slowBoardUp(s) && offWind(s) < 70,
    say: "Lower the centreboard. It stops you slipping sideways upwind." },
  { id: "board-reach", priority: 65, cooldownS: 20, when: s => slowBoardUp(s) && offWind(s) >= 70 && offWind(s) < 115,
    say: "Wind on the beam. Lower the board for grip across the breeze." },
  { id: "drawing", priority: 10, cooldownS: 25, when: ({ boat }) =>
    boat.trimState === "drawing" && boat.sheetLoad > 0.16 && Math.abs(boat.heel) < 14 && boat.speed > 1.65,
    say: "Nice — sail’s drawing, telltales streaming!" },
];

/** Call once after each sim tick. A condition must settle, clear and recur to earn another call. */
export function updateCoach(state: RaceState, m: CoachMemory, rules = coachRules): CoachCall | null {
  const { boat, tick } = state;
  const last = state.log.at(-1);
  const reset = last?.tick === tick && last.text.startsWith("Back");
  for (let i = state.log.length - 1; i >= 0 && state.log[i].tick === tick; i--) {
    const event = state.log[i];
    if (event.gybeBoat === 0 && (event.signal === "gybe" || event.signal === "crash-gybe")) {
      m.gybe = { tick, signal: event.signal };
      m.since.delete(event.signal);
      break;
    }
  }
  if (m.tack && m.tack !== boat.tack && offWind(state) < 90 && boat.recover <= 0 &&
      !reset && state.countdown === 0) m.tackedAt = tick;
  m.tack = boat.tack;
  if (state.mode !== "sailing" || state.countdown > 0 || boat.recover > 0 || boat.finished) {
    m.active = null;
    m.since.clear();
    return null;
  }
  let best: CoachRule | null = null;
  for (const rule of rules) {
    if (!rule.when(state, m)) {
      m.since.delete(rule.id);
      continue;
    }
    const since = m.since.get(rule.id) ?? tick;
    m.since.set(rule.id, since);
    const dwell = rule.id === "gybe" || rule.id === "crash-gybe" ? 0 : rule.id === "drawing" ? 3 : 0.6;
    if (tick - since >= dwell * TICK_RATE && (!best || rule.priority > best.priority)) best = rule;
  }
  if (m.active && (!m.since.has(m.active.id) || tick - m.lastCall > 4 * TICK_RATE)) m.active = null;
  if (!best || tick - m.lastCall < 4 * TICK_RATE ||
      state.announcementTime > 0 && best.id !== "gybe" && best.id !== "crash-gybe") return null;
  const spoken = m.lastSpoken.get(best.id) ?? -Infinity;
  if (spoken >= m.since.get(best.id)! || tick - spoken < best.cooldownS * TICK_RATE) return null;
  m.active = { ...best, say: typeof best.say === "function" ? best.say(state) : best.say };
  m.lastCall = tick;
  m.lastSpoken.set(best.id, tick);
  return m.active;
}

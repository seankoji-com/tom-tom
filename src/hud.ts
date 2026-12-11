// Heads-up display. Text and coaching tips are ported from the prototype's syncHud().
import { dirtyAirLine } from "./coach/rules";
import { courseMark, coursePosition, raceTarget, startLine, type Boat } from "./sim/boat";
import { bearingTo, bearingText, compassPoint, difference, wrap } from "./sim/math";
import { clubTarget } from "./sim/pilot";
import { boatName, racePlace, type RaceState } from "./sim/race";
import { lineSides } from "./sim/rules";
import { seriesStandings, SERIES_WINDS } from "./sim/series";
import { createWindClock } from "./windclock";
import type { ChallengeRun } from "./challenges/runner";
import { bindWindSector } from "./challenges/wind-sector";

const byId = (id: string) => document.getElementById(id)!;

let windClock: ((boat: RaceState["boat"]) => void) | null = null;
let windSector: ReturnType<typeof bindWindSector> | undefined;
const feelKey = "tom-tom-feel-mode";

/**
 * Feel mode hides the wind instruments (wind clock, wind card, bearing) so the sailor reads the
 * wind from the water, the sail, the telltales and the sound instead. H or the button toggles it.
 */
export function bindFeelMode() {
  const button = byId("feel-toggle");
  const apply = (on: boolean) => {
    document.body.classList.toggle("feel", on);
    button.setAttribute("aria-pressed", String(on));
    button.textContent = on ? "Instruments (H)" : "Feel mode (H)";
    button.title = on ? "Show the wind instruments again (H)" : "Hide instruments and sail by feel (H)";
  };
  let on = false, chosen = false;
  try {
    const saved = localStorage.getItem(feelKey);
    chosen = saved === "true" || saved === "false";
    on = saved === "true";
  } catch {
    /* storage unavailable */
  }
  apply(on);
  const toggle = () => {
    chosen = true;
    for (const id of ["windclock", "bearing"]) byId(id).style.opacity = "1";
    on = !on;
    apply(on);
    try {
      localStorage.setItem(feelKey, String(on));
    } catch {
      /* storage unavailable */
    }
  };
  button.addEventListener("click", () => {
    toggle();
    button.blur();
  });
  window.addEventListener("keydown", (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
    if (event.key.toLowerCase() === "h") toggle();
  });
  return (stars: number) => {
    if (!chosen) { on = stars >= 12; apply(on); }
    for (const id of ["windclock", "bearing"])
      byId(id).style.opacity = !chosen && stars >= 6 ? "0.78" : "1";
  };
}

function setText(element: HTMLElement, value: string) {
  if (element.textContent !== value) element.textContent = value;
}

export function fmtTime(time: number) {
  const value = Math.floor(time);
  return Math.floor(value / 60) + ":" + String(value % 60).padStart(2, "0");
}

export function coachingTip(state: RaceState, coachLine = "") {
  const { boat } = state;
  if (state.mode !== "sailing") return "";
  if (boat.finished) return "You finished! Waiting for the fleet.";
  if (state.announcementTime > 0 && state.announcement.startsWith("Crash gybe!")) return state.announcement;
  if (state.startMode === "club") {
    const { penalty, recalled } = state.sailors[0];
    if (recalled) return "Over early! Get your whole boat behind the line, then cross between the marks.";
    if (state.announcementTime > 0 && state.announcement.startsWith("Protest!")) return state.announcement;
    if (penalty) {
      if (!penalty.cleared) return "Sail clear of the other boats, then make a full penalty turn.";
      const remaining = Math.ceil(360 - Math.abs(penalty.degrees));
      const turn = penalty.direction === 0 ? "Steer either way for a full turn." :
        "Keep turning to " + (penalty.direction < 0 ? "port" : "starboard") + ". " + remaining + "° to go.";
      return "Penalty turn. " + turn;
    }
    if (state.announcementTime > 0) return state.announcement;
    if (state.countdown > 0) return lineSides(boat).mostForward > 0
      ? "You're over the line. Come back before the start horn."
      : dirtyAirLine(state) || "Sail behind the line until the start horn.";
    if (boat.phase === 2 && coursePosition(boat).along <= startLine.along)
      return "Sail back to the mark side of the line, then finish between the marks.";
  }
  if (state.countdown > 0) return "Start in " + Math.ceil(state.countdown);
  if (state.announcementTime > 0) return state.announcement;
  return coachLine || dirtyAirLine(state);
}

export interface HudExtras {
  /** Current coach callout, shown when no race announcement is active. */
  coachLine?: string;
  /** Club-series races already completed, for the Start/Resume button. */
  savedRaces?: number;
  challenge?: ChallengeRun | null;
  clubLocked?: boolean;
}

/** The leg Tom Tom is on: the start line, the next mark and the lap, or the finish. */
export function legText(boat: Boat) {
  if (boat.phase === 0) return "Start line";
  if (boat.phase === 2) return "Finish line";
  const mark = courseMark(boat);
  const name = mark.name[0].toUpperCase() + mark.name.slice(1);
  const { marks, laps } = boat.course;
  return laps > 1 ? `${name} · lap ${Math.floor(boat.leg / marks.length) + 1}/${laps}` : "Round " + mark.name;
}

export function syncHud(
  state: RaceState, cameraHeading: number, best: number | null, { coachLine = "", savedRaces = 0, challenge, clubLocked }: HudExtras = {},
) {
  const { boat } = state;
  const club = state.startMode === "club";
  setText(byId("stage-label"), challenge ? "Skill · R to retry" : "Leg");
  setText(byId("place-label"), challenge ? "Collected" : "Place");
  setText(byId("race-stage"), challenge ? challenge.challenge.skill : boat.finished ? "Finished" : club && state.countdown > 0
    ? "Pre-start" : legText(boat));
  // Four boats in a learn race, six in a club race.
  const fleet = state.rivals.length + 1;
  setText(byId("race-place"), challenge ? challenge.index + "/" + challenge.course.targets.length
    : state.countdown > 0 ? fleet + " boats" : state.mode === "finished" && !boat.finished
      ? "DNF" : racePlace(state) + "/" + fleet);
  setText(byId("clock"), fmtTime(challenge ? Math.ceil(challenge.challenge.seconds - state.tick / 60) :
    club && state.countdown > 0 ? Math.ceil(state.countdown) : boat.finishTime ?? boat.time));
  setText(byId("race-mode"), club ? "Learn start" : clubLocked ? "Club series 🔒" : savedRaces > 0 && savedRaces < SERIES_WINDS.length
    ? "Resume club series" : "Start club series");
  byId("start-flags").hidden = !Object.values(state.flags).some(Boolean);
  byId("class-flag").hidden = !state.flags.class;
  byId("p-flag").hidden = !state.flags.preparatory;
  byId("x-flag").hidden = !state.flags.recall;
  setText(byId("speed"), (boat.speed * 1.944).toFixed(1));
  setText(byId("wind"), compassPoint(boat.from) + " " + bearingText(boat.from) + " · " + Math.round(boat.wind) + " kn");
  setText(byId("tack"), (boat.tack === "port" ? "Port" : "Starboard") + " tack");
  byId("rudder-mark").style.left = (50 + boat.steer * 46).toFixed(1) + "%";
  (byId("sheet-load") as HTMLMeterElement).value = boat.sheetLoad;
  const feel = boat.sheetLoad < 0.14 ? "Slack" : boat.sheetLoad < 0.55 ? "Drawing" : boat.sheetLoad < 0.8 ? "Loaded" : "Heavy";
  setText(byId("sheet-feel"), feel);
  setText(byId("board"), boat.boardRaised ? "Board up" : "Board down");
  const boardPad = document.querySelector<HTMLElement>('[data-action="board"]');
  if (boardPad && boardPad.getAttribute("aria-pressed") !== String(boat.boardRaised)) {
    boardPad.setAttribute("aria-pressed", String(boat.boardRaised));
    boardPad.textContent = boat.boardRaised ? "Board up" : "Board";
  }
  byId("wind-arrow").style.transform = "rotate(" + wrap(boat.from + 180 - cameraHeading) + "deg)";
  windClock ??= createWindClock(byId("windclock"));
  windClock(boat);
  if (challenge?.challenge.id === "points") windSector ??= bindWindSector(byId("windclock"));
  windSector?.(boat, challenge?.challenge.id === "points");
  const bearing = byId("bearing");
  if (boat.finished) setText(bearing, "Race complete");
  else if (challenge && !challenge.target) setText(bearing, "Hold your reach");
  else {
    const point = challenge?.target ?? (club ? clubTarget(boat, state.sailors[0].recalled, state.countdown) : raceTarget(boat));
    const target = bearingTo(boat.x, boat.z, point);
    const delta = difference(target, boat.heading);
    const turn = Math.abs(delta) <= 5 ? "Steer" : delta < 0 ? "← Port to" : "Starboard to →";
    setText(bearing, turn + " " + bearingText(target) + " · Bow " + bearingText(boat.heading));
  }
  const tip = challenge ? (state.tick < challenge.lineUntil || challenge.stars === 0 ? challenge.line :
    challenge.stars ? "" : challenge.course.hint(challenge.index)) : coachingTip(state, coachLine);
  const message = byId("message");
  message.hidden = !tip;
  setText(message, tip);

  const result = byId("result");
  if (state.mode === "finished" && !challenge) {
    const place = racePlace(state);
    setText(byId("result-title"), boat.finished
      ? ["Race won!", "Second place", "Third place", "Fourth place", "Fifth place", "Sixth place"][place - 1] ?? place + "th place"
      : "Did not finish");
    const time = boat.finishTime ?? boat.time;
    if (state.series) {
      const complete = state.raceNumber === SERIES_WINDS.length;
      setText(byId("result-copy"), (complete ? "Club series complete" : "Club race " + state.raceNumber + " of " + SERIES_WINDS.length)
        + " · " + state.wind.speed + " kn" + (boat.finished ? " · " + fmtTime(time) : ""));
      setText(byId("again"), complete ? "New club series (R)" : "Next club race (R)");
    } else {
      setText(byId("result-copy"), fmtTime(time) + (best !== null && time <= best ? " · Personal best" : best ? " · Best " + fmtTime(best) : ""));
      setText(byId("again"), "Race again (R)");
    }
    renderSeries(state);
    result.hidden = false;
  } else result.hidden = true;
}

let renderedResult: RaceState | undefined;
function renderSeries(state: RaceState) {
  if (renderedResult === state) return;
  renderedResult = state;
  const table = byId("series-table") as HTMLTableElement;
  table.replaceChildren();
  table.hidden = !state.series;
  if (!state.series) return;
  table.createCaption().textContent = "Series points · lowest wins";
  const headings = table.createTHead().insertRow();
  for (const label of ["Place", "Boat", ...SERIES_WINDS.map((_, i) => "Race " + (i + 1)), "Total"]) {
    const heading = document.createElement("th");
    heading.scope = "col";
    heading.textContent = label;
    headings.append(heading);
  }
  const body = table.createTBody();
  const fleet = [state.boat, ...state.rivals];
  for (const { boat, place, points, total } of seriesStandings(state.series)) {
    const row = body.insertRow();
    row.insertCell().textContent = String(place);
    const name = document.createElement("th");
    name.scope = "row";
    name.textContent = boatName(fleet[boat]);
    row.append(name);
    SERIES_WINDS.forEach((_, i) => {
      const score = points[i];
      row.insertCell().textContent = score === undefined ? "—" :
        state.series?.results[i][boat] === null ? "DNF (" + score + ")" : String(score);
    });
    row.insertCell().textContent = String(total);
  }
}

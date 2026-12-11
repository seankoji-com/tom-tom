// Heads-up display. Text and coaching tips are ported from the prototype's syncHud().
import { coursePosition, raceTarget, startLine } from "./sim/boat";
import { bearingTo, bearingText, compassPoint, difference, wrap } from "./sim/math";
import { clubTarget } from "./sim/pilot";
import { racePlace, type RaceState } from "./sim/race";
import { lineSides } from "./sim/rules";
import { seriesStandings, SERIES_WINDS } from "./sim/series";

const byId = (id: string) => document.getElementById(id)!;

function setText(element: HTMLElement, value: string) {
  if (element.textContent !== value) element.textContent = value;
}

export function fmtTime(time: number) {
  const value = Math.floor(time);
  return Math.floor(value / 60) + ":" + String(value % 60).padStart(2, "0");
}

export function coachingTip(state: RaceState) {
  const { boat } = state;
  if (state.mode !== "sailing") return "";
  if (boat.finished) return "You finished! Waiting for the fleet.";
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
      : "Sail behind the line until the start horn.";
    if (boat.phase === 2 && coursePosition(boat).along <= startLine.along)
      return "Sail back to the mark side of the line, then finish between the marks.";
  }
  if (state.countdown > 0) return "Start in " + Math.ceil(state.countdown);
  if (state.announcementTime > 0) return state.announcement;
  if (boat.trimState === "into wind") return "Too close to the wind. Bear away until the mainsail fills.";
  if (boat.trimState === "flapping") return "The mainsail is luffing. Sheet in a little.";
  if (boat.trimState === "tight") return "The mainsail is overtrimmed. Ease the sheet.";
  if (Math.abs(boat.heel) > 23)
    return boat.heel > 0
      ? "Heeling to starboard. Shift your weight to port."
      : "Heeling to port. Shift your weight to starboard.";
  return "";
}

export function syncHud(state: RaceState, cameraHeading: number, best: number | null, savedRaces = 0) {
  const { boat } = state;
  const club = state.startMode === "club";
  setText(byId("race-stage"), boat.finished ? "Finished" : club && state.countdown > 0
    ? "Pre-start" : ["Start line", "Round mark", "Finish line"][boat.phase]);
  setText(byId("race-place"), state.countdown > 0 ? "4 boats" : state.mode === "finished" && !boat.finished
    ? "DNF" : racePlace(state) + "/4");
  setText(byId("clock"), fmtTime(club && state.countdown > 0 ? Math.ceil(state.countdown) : boat.finishTime ?? boat.time));
  setText(byId("race-mode"), club ? "Learn start" : savedRaces > 0 && savedRaces < SERIES_WINDS.length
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
  byId("wind-arrow").style.transform = "rotate(" + wrap(boat.from + 180 - cameraHeading) + "deg)";
  const bearing = byId("bearing");
  if (boat.finished) setText(bearing, "Race complete");
  else {
    const point = club ? clubTarget(boat, state.sailors[0].recalled, state.countdown) : raceTarget(boat);
    const target = bearingTo(boat.x, boat.z, point);
    const delta = difference(target, boat.heading);
    const turn = Math.abs(delta) <= 5 ? "Steer" : delta < 0 ? "← Port to" : "Starboard to →";
    setText(bearing, turn + " " + bearingText(target) + " · Bow " + bearingText(boat.heading));
  }
  const tip = coachingTip(state);
  const message = byId("message");
  message.hidden = !tip;
  setText(message, tip);

  const result = byId("result");
  if (state.mode === "finished") {
    const place = racePlace(state);
    setText(byId("result-title"), boat.finished ? ["Race won!", "Second place", "Third place", "Fourth place"][place - 1]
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
    name.textContent = fleet[boat].entry?.number ?? "Tom Tom";
    row.append(name);
    SERIES_WINDS.forEach((_, i) => {
      const score = points[i];
      row.insertCell().textContent = score === undefined ? "—" :
        state.series?.results[i][boat] === null ? "DNF (" + score + ")" : String(score);
    });
    row.insertCell().textContent = String(total);
  }
}

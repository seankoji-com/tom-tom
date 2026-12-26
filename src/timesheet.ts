// The race time sheet pinned up after a race, as the club prints one, and the season's pointscore beside it.
import { storageKey } from "./clubhouse/profiles";
import { isSprint, type Boat, type Course } from "./sim/boat";
import { FLEET, liveryKey } from "./sim/fleet";
import { bearingText, compassPoint } from "./sim/math";
import { boatName, type RaceState } from "./sim/race";
import "./timesheet.css";

/** Points for each place in the club's Handicap Pointscore (sailing instructions 22.4); none after 15th. */
export const POINTSCORE = [30, 24, 19, 15, 12, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1] as const;

export interface SheetRow {
  sail: string;
  boat: string;
  /** The sailor's own boat. */
  mine: boolean;
  /** Seconds from the start, or null for a boat that did not finish. */
  elapsed: number | null;
  /** 1 for the first boat home; null for a DNF. */
  place: number | null;
  /** Why a boat did not finish, when it is worth saying. */
  note?: string;
}

/** The course's name as the sheet gives it. A club race's laps of the four marks are the club course. */
export function courseName(course: Course, club = false) {
  if (isSprint(course)) return course.laps === 1 ? "Sprint" : `Sprint ×${course.laps}`;
  return course.id === "river-long" || course.id === "river-long-2" ? "Full river" : club ? "Club course" : "River laps";
}

const sailOf = (boat: Boat) => boat.entry?.number ?? FLEET.find((entry) => entry.name === boat.playerName)?.sail ?? "7000";

/** Every boat in the race, first home first, then those that did not finish. */
export function sheetRows(state: RaceState): SheetRow[] {
  const rows = [state.boat, ...state.rivals].map((boat, i): SheetRow => ({
    sail: sailOf(boat), boat: boatName(boat), mine: i === 0, elapsed: boat.finishTime, place: null,
    note: boat.wreck ? "Wrecked" : boat.finishTime === null && state.mode === "sailing" ? "Still sailing" : undefined,
  }));
  const home = rows.filter((row) => row.elapsed !== null).sort((a, b) => a.elapsed! - b.elapsed!);
  home.forEach((row, i) => { row.place = i + 1; });
  return [...home, ...rows.filter((row) => row.elapsed === null)];
}

/** Minutes and seconds as the sheet writes a margin: "0m 26s". */
const margin = (seconds: number) => `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
/** An elapsed time as h:mm:ss. */
export const elapsedText = (seconds: number) => {
  // Whole seconds sailed, as the race clock and the finish card show them.
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 3600)}:${String(Math.floor(whole / 60) % 60).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
};

/** "Won by 0m 26s with 0m 29s between 2nd & 3rd", from the finishers in order. */
export function wonBy(rows: readonly SheetRow[]) {
  const [first, second, third] = rows.filter((row) => row.elapsed !== null);
  if (!first || !second) return "";
  return `Won by ${margin(second.elapsed! - first.elapsed!)}` + (third ? ` with ${margin(third.elapsed! - second.elapsed!)} between 2nd & 3rd` : "");
}

export interface SeasonEntry { sail: string; boat: string; mine: boolean; races: number; wins: number; points: number }
export interface Season { races: number; boats: Record<string, SeasonEntry> }

const seasonKey = () => storageKey("tom-tom-season-pointscore");
export function loadSeason(): Season {
  try {
    const saved = JSON.parse(localStorage.getItem(seasonKey()) ?? "null");
    if (saved && Number.isInteger(saved.races) && saved.boats && typeof saved.boats === "object") return saved as Season;
  } catch { /* A fresh season. */ }
  return { races: 0, boats: {} };
}

/** The season with one more race scored: points for each boat's place, nothing for a DNF. */
export function scoreRace(season: Season, rows: readonly SheetRow[]): Season {
  const boats = { ...season.boats };
  for (const row of rows) {
    // The sailor's own boat is kept apart, so the same club boat sailed by a rival another day scores for itself.
    const entry = FLEET.find((boat) => boat.sail === row.sail && boat.name === row.boat);
    const key = row.mine ? "you" : entry ? liveryKey(entry) : row.sail + ":" + row.boat;
    const was = boats[key] ?? { sail: row.sail, boat: row.boat, mine: row.mine, races: 0, wins: 0, points: 0 };
    boats[key] = {
      ...was, sail: row.sail, boat: row.boat, races: was.races + 1, wins: was.wins + Number(row.place === 1),
      points: was.points + (row.place ? POINTSCORE[row.place - 1] ?? 0 : 0),
    };
  }
  return { races: season.races + 1, boats };
}

/** The season's boats, most points first (then most wins, then fewest races). */
export function seasonTable(season: Season) {
  return Object.values(season.boats).sort((a, b) => b.points - a.points || b.wins - a.wins || a.races - b.races);
}

/** Scores a finished race into this sailor's season and keeps it. Returns the season. */
export function recordSeason(state: RaceState): Season {
  const season = scoreRace(loadSeason(), sheetRows(state));
  try { localStorage.setItem(seasonKey(), JSON.stringify(season)); } catch { /* This visit only. */ }
  return season;
}

const byId = (id: string) => document.getElementById(id)!;
const cell = (row: HTMLTableRowElement, text: string, tag: "td" | "th" = "td") => {
  const node = document.createElement(tag);
  node.textContent = text;
  if (tag === "th") (node as HTMLTableCellElement).scope = "row";
  row.append(node);
  return node;
};
const head = (table: HTMLTableElement, labels: string[]) => {
  const row = table.createTHead().insertRow();
  for (const label of labels) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = label;
    row.append(th);
  }
};

/** Fills the time sheet for a finished race and the season's table, and opens it. */
export function showTimeSheet(state: RaceState, season: Season, tab: "race" | "season" = "race") {
  const panel = byId("timesheet") as HTMLDialogElement;
  const rows = sheetRows(state);
  const div = state.assistance === "fun" ? "S-2up" : "S-1up";
  const finished = rows.filter((row) => row.place !== null).length;
  const date = new Date().toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
  byId("sheet-facts").innerHTML = "";
  const facts: [string, string][] = [
    ["Class", "Sabot"], ["Date", date], ["Start type", "Scratch"], ["Course", courseName(state.boat.course, state.startMode === "club")],
    ["Starters", String(rows.length)], ["Finished", String(finished)],
    ["Wind", `${compassPoint(state.wind.from)} ${bearingText(state.wind.from)} · ${state.wind.speed} kn`],
  ];
  for (const [label, value] of facts) {
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = value;
    byId("sheet-facts").append(dt, dd);
  }
  const table = byId("sheet-race") as HTMLTableElement;
  table.replaceChildren();
  head(table, ["Sail #", "Div.", "Boat name", "Elapsed", "Place"]);
  const body = table.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    line.classList.toggle("mine", row.mine);
    cell(line, row.sail);
    cell(line, div);
    cell(line, row.boat + (row.mine ? " (you)" : ""), "th");
    cell(line, row.elapsed === null ? row.note ?? "DNF" : elapsedText(row.elapsed));
    // Only a wreck is out of it: a boat still on her way home has no place yet.
    cell(line, row.place === null ? row.note === "Still sailing" ? "–" : "DNF" : String(row.place));
  }
  const podium = rows.filter((row) => row.place !== null).slice(0, 3);
  byId("sheet-fastest-title").textContent = `Fastest · Sabot ${div === "S-2up" ? "2" : "1"} Up`;
  byId("sheet-fastest").replaceChildren(...podium.map((row) => {
    const item = document.createElement("li");
    item.textContent = row.boat + (row.mine ? " (you)" : "");
    item.classList.toggle("mine", row.mine);
    return item;
  }));
  byId("sheet-won").textContent = wonBy(rows);

  const standings = byId("sheet-season") as HTMLTableElement;
  standings.replaceChildren();
  head(standings, ["Pos.", "Sail #", "Boat name", "Races", "Wins", "Points"]);
  const seasonBody = standings.createTBody();
  seasonTable(season).forEach((entry, i) => {
    const line = seasonBody.insertRow();
    line.classList.toggle("mine", entry.mine);
    cell(line, String(i + 1));
    cell(line, entry.sail);
    cell(line, entry.boat + (entry.mine ? " (you)" : ""), "th");
    cell(line, String(entry.races));
    cell(line, String(entry.wins));
    cell(line, String(entry.points));
  });
  standings.hidden = season.races === 0;
  byId("sheet-season-note").textContent = (season.races === 0 ? "Finish a race to start the season. "
    : `${season.races} ${season.races === 1 ? "race" : "races"} sailed. `) +
    `Points for each place: ${POINTSCORE.slice(0, 5).join(", ")} … down to 1 for 15th.`;

  const show = (which: "race" | "season") => {
    byId("sheet-race-page").hidden = which !== "race";
    byId("sheet-season-page").hidden = which !== "season";
    byId("sheet-tab-race").setAttribute("aria-pressed", String(which === "race"));
    byId("sheet-tab-season").setAttribute("aria-pressed", String(which === "season"));
  };
  byId("sheet-tab-race").onclick = () => show("race");
  byId("sheet-tab-season").onclick = () => show("season");
  byId("sheet-close").onclick = () => panel.close();
  panel.onkeydown = (e) => e.stopPropagation();
  show(tab);
  panel.showModal();
}

import "./style.css";
import { rivalStyle, fleetBoat, liveryKey, TOM_TOM, type FleetBoat } from "../sim/fleet";
import type { RaceState } from "../sim/race";
import { createSeries, seriesStandings, SERIES_WINDS, type SeriesState } from "../sim/series";
import { load, save, trophies, update, type Book } from "./book";
import { sailor, selectSailor, slots, storageKey } from "./profiles";
import { badges, complete, lineup, rivalries, rounds, season } from "./season";

export { storageKey };

let book: Book;
let persisted = true;

export function recordFinish(state: RaceState): void {
  if (state.mode !== "finished") return;
  book ??= load();
  const before = book.badges.length + trophies(book).length;
  update(book, state);
  persisted = save(book);
  if (before < book.badges.length + trophies(book).length && typeof document !== "undefined") {
    document.querySelector("#clubhouse-open")?.setAttribute("data-award", "true");
  }
}

function selectedBoat() {
  try { return fleetBoat(localStorage.getItem(storageKey("tom-tom-boat"))); }
  catch { return TOM_TOM; }
}

const flags = [
  ["Club red", "#e34126", ""],
  ["Sea breeze", "#047877", "Earn a badge"],
  ["Flying fish", "#174893", "Earn three badges"],
  ["Sunburst", "#ffc621", "Win a season cup"],
];

function unlocked() {
  return [true, book.badges.length >= 1, book.badges.length >= 3, trophies(book).length > 0];
}

function pennant(index: number) {
  const mark = ["", "M10 1v18h8V1Z", "M7 10Q16 0 24 10Q16 20 7 10M24 10l7-6v12Z",
    "M16 1l3 6 7 1-5 5 1 6-6-3-6 3 1-6-5-5 7-1Z"][index];
  return `<path d="M0 1H56L44 10l12 9H0Z" fill="${flags[index][1]}" stroke="#072f59"/>
    <path d="${mark}" fill="${index === 3 ? "#072f59" : "white"}"/>`;
}

function decorate() {
  const flag = document.querySelector("#dock-pennant");
  if (!flag) return;
  flag.toggleAttribute("hidden", !book.flag);
  flag.innerHTML = book.flag ? `<g id="club-pennant">${pennant(book.flag)}</g>` : "";
}

function label(boat: FleetBoat) {
  return `${boat.name} <small>${boat.sail}</small>`;
}

function table(player: FleetBoat, series: SeriesState) {
  const fleet = lineup(player, series);
  const result = (boat: number, race: number, points: number) => {
    const time = series.results[race]?.[boat];
    if (time === undefined) return "–";
    if (time === null) return "DNF";
    const seconds = Math.round(time);
    return `${points}<small>${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}</small>`;
  };
  const rows = seriesStandings(series).map(({ boat, place, points, total }) =>
    `<tr ${boat === 0 ? 'class="mine"' : ""}><td>${place}</td><th scope="row">${label(fleet[boat])}</th>
    ${SERIES_WINDS.map((_, i) => `<td>${result(boat, i, points[i])}</td>`).join("")}
    <td>${total}</td></tr>`).join("");
  return `<table><thead><tr><th>#</th><th>Boat</th><th>R1</th><th>R2</th><th>R3</th><th>Pts</th></tr></thead>
    <tbody>${rows}</tbody></table>`;
}

/** What a page with nothing on it yet says: what goes here and how to get it. */
function empty(title: string, text: string) {
  return `<div class="club-empty"><svg viewBox="0 0 58 20" aria-hidden="true">${pennant(book.flag)}</svg>
    <strong>${title}</strong><span>${text}</span></div>`;
}

function scorebook(player: FleetBoat) {
  const history = book.history[liveryKey(player)];
  const number = Math.ceil(history.length / rounds) || 1;
  const current = history.slice((number - 1) * rounds);
  const { places, total, cup } = season(current);
  const races = current.flatMap(s => s.results).length;
  const last = current.at(-1);
  const next = !last || complete(last) ? createSeries((last?.seed ?? 0) + 1) : last;
  const records = rivalries(player, history);
  const fleet = lineup(player, next);
  const rival = records.find(row => fleet.includes(row.boat))?.boat ?? fleet[1];
  return `<h3>Season ${number} · ${label(player)}</h3>
    <div class="club-course" aria-label="${races} of 9 races sailed">${Array.from({ length: rounds }, (_, i) =>
      `<div>Series ${i + 1} <i>${SERIES_WINDS.map((_, j) => j < (current[i]?.results.length ?? 0) ? "<b>●</b>" : "○").join("")}</i></div>`).join("")}</div>
    <p>${cup ? "🏆 " + cup + " cup!" : places.length === rounds ? "Season over. Start a new series to try again." : ""}
    ${places.length ? "Series places " + places.join(" + ") + " = " + total + " points." : ""}</p>
    <p>Finish all nine club races in this boat for bronze. Add your three series places. Score 9 or less for silver, 6 or less for gold.</p>
    <p class="club-target">Next race · Beat ${label(rival)} in ${SERIES_WINDS[next.results.length]} knots. ${rivalStyle(rival).clue}</p>
    ${history.length ? `<h3>Series results</h3><p>Lowest points win. Times appear below points. A boat that didn’t finish (DNF) scores 7.</p>
      ${history.map((s, i) => `<details ${i === history.length - 1 ? "open" : ""}><summary>Season ${Math.floor(i / rounds) + 1} · Series ${i % rounds + 1}</summary>${table(player, s)}</details>`).reverse().join("")}
      <h3>Rivalries</h3><table><thead><tr><th>Rival</th><th>Wins</th><th>Losses</th><th>Ties</th></tr></thead>
      <tbody>${records.map(r => `<tr><th scope="row">${label(r.boat)}</th><td>${r.wins}</td><td>${r.losses}</td><td>${r.ties}</td></tr>`).join("")}</tbody></table>`
    : empty("Your scorebook is waiting", "Start a club series from the dock to fill your scorebook.")}`;
}

function locker() {
  const cups = trophies(book);
  const available = unlocked();
  return `<h3>Season cups</h3>${cups.map(c => `<p>🏆 ${c.cup} · ${label(c.boat)} · Season ${c.number}</p>`).join("") || empty("No cups yet", "Finish all nine races of a season for your first cup.")}
    <h3>Skill badges</h3><p>Finish a race to keep your badges.</p>
    ${Object.entries(badges).map(([key, text]) => `<div class="club-badge"><b aria-label="${book.badges.includes(key) ? "Earned" : "To earn"}">${book.badges.includes(key) ? "★" : "☆"}</b> ${text}</div>`).join("")}
    <h3>Dock pennants</h3><p>Choose a flag for your mast at the dock.</p>
    <div class="club-flags">${flags.map(([name, , goal], i) =>
      `<button data-flag="${i}" aria-pressed="${i === book.flag}" ${available[i] ? "" : "disabled"}>
        <svg viewBox="0 0 58 20" aria-hidden="true">${pennant(i)}</svg>${name}
        <small>${available[i] ? i === book.flag ? "Flying" : "Fly this" : goal}</small></button>`).join("")}</div>`;
}

export function bindClubhouse(): void {
  book = load();
  if (!unlocked()[book.flag]) book.flag = 0;
  decorate();
  const dialog = document.createElement("dialog");
  dialog.id = "clubhouse";
  dialog.setAttribute("aria-labelledby", "club-title");
  dialog.innerHTML = `<header><h2 id="club-title">Clubhouse</h2>
    <nav class="segmented">${["Season", "Awards", "Sailors"].map(name => `<button data-view="${name}">${name}</button>`).join("")}</nav></header>
    <p role="alert"></p><section></section><footer class="dialog-actions"><button id="club-done" class="primary">Done</button></footer>`;
  document.body.append(dialog);
  const content = dialog.querySelector("section")!;
  const alert = dialog.querySelector('[role="alert"]')!;
  const warn = () => alert.textContent = persisted ? "" : "Can’t save on this device. Keep this page open to keep your progress.";
  const show = (view: string) => {
    dialog.querySelectorAll<HTMLButtonElement>("[data-view]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.view === view)));
    content.innerHTML = view === "Season" ? scorebook(selectedBoat()) : view === "Awards" ? locker() :
      `<h3>Sailing as Sailor ${sailor}</h3><p>Each sailor has a separate save on this device. Sailor 1 keeps the original save. Switching reloads the dock.</p>
      <div class="club-flags">${slots.map(s => `<button data-slot="${s}" ${s === sailor ? "disabled" : ""}>Sailor ${s}${s === sailor ? " ✓" : ""}</button>`).join("")}</div>`;
    warn();
    dialog.scrollTop = 0;
  };
  dialog.addEventListener("keydown", event => event.stopPropagation());
  dialog.addEventListener("click", event => {
    const button = (event.target as Element).closest("button");
    if (!button) return;
    const { slot, flag, view } = button.dataset;
    if (view) show(view);
    else if (slot) {
      if (!persisted && !(persisted = save(book))) return warn();
      if (selectSailor(slot)) location.reload();
      else alert.textContent = "Can’t switch sailors. Allow storage on this device first.";
    } else if (flag && unlocked()[Number(flag)]) {
      book.flag = Number(flag);
      persisted = save(book);
      decorate();
      content.innerHTML = locker();
      content.querySelector<HTMLButtonElement>(`[data-flag="${flag}"]`)?.focus();
      warn();
    } else if (button.id === "club-done") dialog.close();
  });
  const open = document.querySelector("#clubhouse-open")!;
  open.addEventListener("click", () => {
    show(open.hasAttribute("data-award") ? "Awards" : "Season");
    open.removeAttribute("data-award");
    dialog.showModal();
  });
}

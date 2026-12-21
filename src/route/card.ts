// The finish card's route map, which sails the race again in thirty seconds, its tabs, and the replay's corner map.
import { boatName, TICK_RATE, type RaceState } from "../sim/race";
import type { RouteLog } from "./log";
import { PLAYER_COLOUR, RouteMap, rivalColour, type RouteScene } from "./map";
import "./route.css";

/** How long the finish card's map takes to sail the whole race again. */
export const ROUTE_REPLAY_SECONDS = 30;
/** Rivals named in the key; any more are counted. */
const NAMED_RIVALS = 3;

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const clock = (seconds: number) => Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
type Tab = "route" | "notes" | "series";

/**
 * Binds the finish card. `show` is called on every HUD refresh while the card is up; it starts the map once
 * for each race and leaves it running. `ground` gives the river's banks once they have loaded.
 */
export function bindRouteCard(ground: () => RouteScene["ground"]) {
  const result = byId("result");
  const canvas = byId<HTMLCanvasElement>("route-map");
  const ribbon = byId("route-ribbon");
  const stars = byId("skill-stars");
  const play = byId<HTMLButtonElement>("route-play");
  const legend = byId("route-legend");
  const tabs = { route: byId("tab-route"), notes: byId("tab-notes"), series: byId("tab-series") };
  const panels = { notes: byId("result-notes"), series: byId("result-series") };
  const map = new RouteMap(canvas);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let scene: RouteScene | null = null;
  let shownFor: RaceState | null = null;
  let started = 0;
  let playing = false;
  let request = 0;

  function select(tab: Tab) {
    result.dataset.tab = tab;
    for (const [name, button] of Object.entries(tabs)) button.setAttribute("aria-selected", String(name === tab));
    panels.notes.hidden = tab !== "notes";
    panels.series.hidden = tab !== "series";
  }
  for (const [name, button] of Object.entries(tabs)) button.addEventListener("click", () => select(name as Tab));

  function insets() {
    const top = Math.max(ribbon.offsetTop + ribbon.offsetHeight, play.offsetTop + play.offsetHeight, 70) + 10;
    const bottom = stars.hidden ? 18 : canvas.clientHeight - stars.offsetTop + 8;
    return { top, right: 18, bottom: Math.max(18, bottom), left: 18 };
  }
  function span(log: RouteLog) {
    return { from: log.startTick ?? 0, to: log.endTick };
  }
  function draw(now: number) {
    if (!scene) return;
    const { from, to } = span(scene.log);
    const progress = playing ? Math.min(1, (now - started) / (ROUTE_REPLAY_SECONDS * 1000)) : 1;
    const tick = from + (to - from) * progress;
    map.draw(scene, tick, insets(), { heads: true, compass: { x: canvas.clientWidth - 34, z: 34 } });
    if (playing && progress >= 1) {
      playing = false;
      syncPlay();
    } else if (playing) play.lastChild!.textContent = " " + clock((tick - from) / TICK_RATE);
  }
  function loop(now: number) {
    request = 0;
    draw(now);
    if (playing) request = requestAnimationFrame(loop);
  }
  function syncPlay() {
    play.firstChild!.textContent = playing ? "Skip ⏭" : "Replay ↻";
    if (!playing) play.lastChild!.textContent = "";
    play.setAttribute("aria-label", playing ? "Skip to the end of the map's replay" : "Sail the race again on the map");
  }
  function start() {
    cancelAnimationFrame(request);
    playing = !reduced.matches;
    started = performance.now();
    syncPlay();
    request = requestAnimationFrame(loop);
  }
  play.addEventListener("click", () => {
    if (playing) {
      playing = false;
      cancelAnimationFrame(request);
      request = 0;
      syncPlay();
      draw(performance.now());
    } else start();
  });
  new ResizeObserver(() => { if (scene && !playing) draw(performance.now()); }).observe(canvas);

  function key(state: RaceState) {
    // The sailor first, then the rivals home first, then those that did not finish.
    const rivals = state.rivals.map((boat, i) => ({ boat, colour: rivalColour(i) }))
      .sort((a, b) => (a.boat.finishTime ?? Infinity) - (b.boat.finishTime ?? Infinity));
    const items = [{ name: "You", colour: PLAYER_COLOUR }, ...rivals.slice(0, NAMED_RIVALS).map(({ boat, colour }) => ({ name: boatName(boat), colour }))];
    legend.replaceChildren(...items.map(({ name, colour }) => {
      const li = document.createElement("li");
      li.style.setProperty("--swatch", colour);
      li.textContent = name;
      return li;
    }));
    if (rivals.length > NAMED_RIVALS) {
      const more = document.createElement("li");
      more.className = "more";
      more.textContent = "+" + (rivals.length - NAMED_RIVALS) + " more";
      legend.append(more);
    }
    canvas.setAttribute("aria-label", `Map of the race from above, north up. Your track is gold; ${state.rivals.length === 1 ? "your rival's is" : "each rival's is"} another colour.`);
  }

  return {
    show(state: RaceState, log: RouteLog) {
      if (shownFor === state) return;
      shownFor = state;
      scene = { course: state.boat.course, wind: { from: state.wind.from, speed: state.wind.speed }, log, ground: ground() };
      tabs.series.hidden = !state.series;
      key(state);
      select("route");
      start();
    },
    hide() {
      if (!shownFor) return;
      shownFor = null;
      scene = null;
      playing = false;
      cancelAnimationFrame(request);
    },
  };
}

/** The corner map during a replay: the course from above, the tracks drawn up to the moment being watched. */
export function bindReviewMap(ground: () => RouteScene["ground"]) {
  const toggle = byId<HTMLButtonElement>("review-map");
  const canvas = byId<HTMLCanvasElement>("review-map-canvas");
  const map = new RouteMap(canvas);
  let scene: RouteScene | null = null;
  toggle.addEventListener("click", () => {
    const big = toggle.classList.toggle("big");
    toggle.setAttribute("aria-pressed", String(big));
  });
  return {
    open(state: RaceState, log: RouteLog) {
      scene = { course: state.boat.course, wind: { from: state.wind.from, speed: state.wind.speed }, log, ground: ground() };
      toggle.hidden = !log.tracks.length;
    },
    draw(tick: number) {
      if (!scene || toggle.hidden) return;
      const big = toggle.classList.contains("big");
      const inset = big ? 20 : 10;
      map.draw(scene, tick, { top: inset + (big ? 30 : 22), right: inset, bottom: inset, left: inset },
        { heads: true, small: !big, compass: { x: canvas.clientWidth - (big ? 34 : 22), z: big ? 34 : 22 } });
    },
    close() {
      if (!scene) return;
      scene = null;
      toggle.hidden = true;
      toggle.classList.remove("big");
      toggle.setAttribute("aria-pressed", "false");
    },
  };
}

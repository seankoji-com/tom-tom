// Heads-up display. Text and coaching tips are ported from the prototype's syncHud().
import { raceTarget } from "./sim/boat";
import { bearingTo, bearingText, compassPoint, difference, wrap } from "./sim/math";
import { racePlace, type RaceState } from "./sim/race";
import { createWindClock } from "./windclock";

const byId = (id: string) => document.getElementById(id)!;

let windClock: ((boat: RaceState["boat"]) => void) | null = null;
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
  let on = false;
  try {
    on = localStorage.getItem(feelKey) === "true";
  } catch {
    /* storage unavailable */
  }
  apply(on);
  const toggle = () => {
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
}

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

export function syncHud(state: RaceState, cameraHeading: number, best: number | null) {
  const { boat } = state;
  setText(byId("race-stage"), boat.finished ? "Finished" : ["Start line", "Round mark", "Finish line"][boat.phase]);
  setText(byId("race-place"), state.countdown > 0 ? "4 boats" : racePlace(state) + "/4");
  setText(byId("clock"), fmtTime(boat.finishTime ?? boat.time));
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
  const bearing = byId("bearing");
  if (boat.finished) setText(bearing, "Race complete");
  else {
    const target = bearingTo(boat.x, boat.z, raceTarget(boat));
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
    setText(byId("result-title"), ["Race won!", "Second place", "Third place", "Fourth place"][place - 1]);
    const time = boat.finishTime ?? boat.time;
    setText(byId("result-copy"), fmtTime(time) + (best !== null && time <= best ? " · Personal best" : best ? " · Best " + fmtTime(best) : ""));
    result.hidden = false;
  } else result.hidden = true;
}

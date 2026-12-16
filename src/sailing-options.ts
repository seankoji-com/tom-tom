import { storageKey } from "./clubhouse/profiles";
import type { Assistance } from "./sim/race";
import "./sailing-options.css";

const notes = {
  fun: "Steer and let go to straighten. Your crewmate handles the sail and centreboard. Shift your weight if you like.",
  club: "Let go to straighten. You trim the sail and move your weight.",
  expert: "The rudder stays turned. Centre it yourself, trim and balance the boat.",
};
export function sailingOptions(change: (level: Assistance) => void, free: (wind: number) => void) {
  const level = document.querySelector<HTMLSelectElement>("#assist")!;
  const settings = document.querySelector("#sailing-settings")!;
  const copy = level.parentElement!.cloneNode(true) as HTMLElement;
  const paused = copy.querySelector("select")!;
  paused.id = "paused-assist";
  settings.prepend(copy);
  const key = storageKey("tom-tom-help");
  function sync(value: string | null): Assistance {
    const next = value === "fun" || value === "expert" ? value : "club";
    level.value = paused.value = next;
    document.querySelector("#assist-note")!.textContent = notes[next];
    return next;
  }
  let assistance = sync(null);
  try { assistance = sync(localStorage.getItem(key)); } catch { /* Session only. */ }
  for (const control of [level, paused]) control.onchange = () => {
    assistance = sync(control.value);
    try { localStorage.setItem(key, assistance); } catch { /* Session only. */ }
    change(assistance);
  };
  const outing = document.querySelector<HTMLDialogElement>("#outing")!;
  document.querySelector("#free-open")!.addEventListener("click", () => outing.showModal());
  document.querySelector("#outing-back")!.addEventListener("click", () => outing.close());
  for (const button of outing.querySelectorAll<HTMLButtonElement>("button[data-wind]")) {
    button.onclick = () => { outing.close(); free(Number(button.dataset.wind)); };
  }
  const camera = document.querySelector<HTMLButtonElement>("#camera-choice")!;
  let close = false;
  camera.onclick = () => {
    close = !close;
    camera.textContent = close ? "Camera · Close" : "Camera · Chase";
  };
  const hud = document.querySelector<HTMLButtonElement>("#hud-choice")!;
  document.body.classList.add("simple");
  hud.onclick = () => {
    hud.textContent = document.body.classList.toggle("simple") ? "Display · Simple" : "Display · Full";
  };
  return { get assistance() { return assistance; }, get close() { return close; },
    pause(enabled: boolean) { copy.hidden = !enabled; } };
}

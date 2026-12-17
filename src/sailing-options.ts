import { storageKey } from "./clubhouse/profiles";
import type { Assistance } from "./sim/race";
import "./sailing-options.css";

const notes = {
  fun: "2-up · Tiller only. Your crew trims the sail.",
  club: "1-up · Tiller & mainsheet. Steady wind.",
  expert: "1-up · Tiller & mainsheet. Gusts, lulls and small wind shifts.",
};
export function sailingOptions(change: (level: Assistance) => void, free: (wind: number) => void) {
  const level = document.querySelector<HTMLSelectElement>("#assist")!;
  const settings = document.querySelector("#sailing-settings")!;
  const copy = level.parentElement!.cloneNode(true) as HTMLElement;
  const paused = copy.querySelector("select")!;
  paused.id = "paused-assist";
  settings.prepend(copy);
  const key = storageKey("tom-tom-help");
  const buttons = document.querySelectorAll<HTMLButtonElement>("#difficulty [data-level]");
  function sync(value: string | null): Assistance {
    const next = value === "fun" || value === "expert" ? value : "club";
    level.value = paused.value = next;
    document.querySelector("#assist-note")!.textContent = notes[next];
    document.querySelector("#difficulty-note")!.textContent = notes[next];
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.level === next));
    return next;
  }
  let assistance = sync(null);
  try { assistance = sync(localStorage.getItem(key)); } catch { /* Session only. */ }
  function choose(value: string) {
    assistance = sync(value);
    try { localStorage.setItem(key, assistance); } catch { /* Session only. */ }
    change(assistance);
  }
  for (const control of [level, paused]) control.onchange = () => choose(control.value);
  for (const button of buttons) button.onclick = () => choose(button.dataset.level!);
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

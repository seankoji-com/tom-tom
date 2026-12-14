// Keyboard input → tick-stamped sim events.
// WASD = body weight (9 spots); ←/→ = helm (holds angle); ↑/↓ = sheet in / ease;
// Space / C = centre helm; B = raise/lower centreboard; R = restart. Controls never swap with the tack.
import { KEYS, type InputEvent, type Key } from "./sim/race";

export interface InputSink {
  /** Tick the next event should be stamped with. */
  tick(): number;
  push(event: InputEvent): void;
  restart(): void;
}

const keySet = new Set<string>(KEYS);

function normalise(key: string) {
  if (key === " ") return "c";
  return key.length === 1 ? key.toLowerCase() : key;
}

/** Use the same control names in on-water prompts, briefings and spoken instructions. */
export function controlNames(line: string) {
  if (!document.body.classList.contains("touch")) return line;
  return line.replace("Hold →", "Hold ▶ Helm").replace("Tap Space to", "Tap Centre to").replace("Tap C to", "Tap Centre to")
    .replace("Tap A ", "Tap Port ").replace("Press R for another go.", "Tap Retry.")
    .replace("Hold ↓ to ease the sheet.", "Hold Ease to let the sail out.")
    .replace("with ↑", "with Sheet in").replace(/ \([RHO]\)$/, "")
    // The coach lessons name keys too: say the pad instead.
    .replace(/Hold ← /g, "Hold ◀ Helm ").replace(/Hold → /g, "Hold ▶ Helm ").replace("Hold ↑", "Hold Sheet in")
    .replace(/\b([Tt]ap|[Hh]old|[Rr]elease) A\b/g, "$1 Port").replace(/\b([Tt]ap|[Hh]old|[Rr]elease) D\b/g, "$1 Stbd")
    .replace(/\b([Tt]ap|[Hh]old|[Rr]elease) W\b/g, "$1 Fwd").replace(/\b([Tt]ap|[Hh]old|[Rr]elease) S\b/g, "$1 Aft")
    .replace(/Q (or|and) E/g, "the Wind ⟲ ⟳ buttons").replace("Z and X", "Lighter and Stronger")
    .replace("Hold X", "Hold Stronger").replace("Hold Z", "Hold Lighter").replace(/← (and )?→/g, "the Helm pads");
}

export function bindKeyboard(sink: InputSink) {
  const held = new Set<Key>();
  const release = () => {
    for (const key of held) sink.push({ tick: sink.tick(), type: "up", key });
    held.clear();
  };
  window.addEventListener("keydown", (event) => {
    if (event.target instanceof Element && event.target.closest("dialog") && event.key.toLowerCase() !== "r" ||
        (event.key === " " && event.target instanceof HTMLButtonElement)) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = normalise(event.key);
    if (key === "b") {
      event.preventDefault();
      if (!event.repeat) sink.push({ tick: sink.tick(), type: "board" });
      return;
    }
    if (key === "r") {
      event.preventDefault();
      if (!event.repeat) {
        held.clear();
        sink.restart();
      }
      return;
    }
    if (!keySet.has(key)) return;
    event.preventDefault();
    if (event.repeat || held.has(key as Key)) return;
    held.add(key as Key);
    sink.push({ tick: sink.tick(), type: "down", key: key as Key });
  });
  window.addEventListener("keyup", (event) => {
    const key = normalise(event.key) as Key;
    if (!held.delete(key)) return;
    sink.push({ tick: sink.tick(), type: "up", key });
  });
  window.addEventListener("blur", release);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) release();
  });
}

/**
 * Touch pads (elements with data-key or data-action="board") → the same sim events as the keyboard.
 * Several fingers can hold different pads at once; a key is released when its last finger lifts.
 * Returns whether touch controls are active.
 */
export function bindTouch(sink: InputSink, force = false) {
  const active = force || matchMedia("(pointer: coarse)").matches;
  if (!active) return false;
  document.body.classList.add("touch");
  const fingers = new Map<number, { key: Key; pad: HTMLElement }>();
  const holding = (key: Key) => [...fingers.values()].some((finger) => finger.key === key);
  const lift = (pointerId: number) => {
    const finger = fingers.get(pointerId);
    if (!finger) return;
    fingers.delete(pointerId);
    if (!holding(finger.key)) {
      finger.pad.classList.remove("active");
      sink.push({ tick: sink.tick(), type: "up", key: finger.key });
    }
  };
  for (const pad of document.querySelectorAll<HTMLElement>(".pad")) {
    pad.addEventListener("contextmenu", (event) => event.preventDefault());
    pad.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      if (pad.dataset.action === "board") {
        sink.push({ tick: sink.tick(), type: "board" });
        return;
      }
      const key = pad.dataset.key;
      if (!key || !keySet.has(key)) return;
      pad.setPointerCapture(event.pointerId);
      const wasHeld = holding(key as Key);
      fingers.set(event.pointerId, { key: key as Key, pad });
      pad.classList.add("active");
      if (!wasHeld) sink.push({ tick: sink.tick(), type: "down", key: key as Key });
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
      pad.addEventListener(type, (event) => lift(event.pointerId));
    }
  }
  const releaseAll = () => {
    for (const id of [...fingers.keys()]) lift(id);
  };
  window.addEventListener("blur", releaseAll);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) releaseAll();
  });
  return true;
}

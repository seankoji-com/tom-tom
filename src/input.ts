// Keyboard input → tick-stamped sim events.
// WASD = body weight (9 spots); ←/→ = helm (holds angle); ↑/↓ = sheet in / ease;
// Space / C = centre helm; B = raise/lower centreboard; R = restart. Controls never swap with the tack.
// On touch screens the weight and wind pads come here; the tiller and mainsheet are in touch-helm.ts.
import { KEYS, type InputEvent, type Key } from "./sim/race";

export interface InputSink {
  /** Tick the next event should be stamped with. */
  tick(): number;
  push(event: InputEvent): void;
  restart(): void;
}

const keySet = new Set<string>(KEYS);

function normalise(key: string) {
  return key.length === 1 ? key.toLowerCase() : key;
}

function toSimKey(raw: string): Key | null {
  if (raw === " ") return "c";
  return keySet.has(raw) ? (raw as Key) : null;
}

/** Use the same control names in on-water prompts, briefings and spoken instructions. */
export function controlNames(line: string) {
  if (!document.body.classList.contains("touch")) return line;
  // A real tiller: pushed to the left, it turns the boat right. Letting go springs it back to the middle.
  return line.replace(/Hold →/g, "Push the tiller left").replace(/Hold ←/g, "Push the tiller right")
    .replace(/Tap (Space|C) to/g, "Let go of the tiller to")
    .replace("Hold W, A, S or D (or two together)", "Hold Fwd, Port, Aft or Stbd (or two together)")
    .replace("Tap A ", "Tap Port ").replace("Press R for another go.", "Tap Retry.").replace(/Press R to /g, "Tap Retry to ")
    .replace("Hold ↓ to ease the sheet.", "Push the rope up to ease the sheet.")
    .replace("with ↑", "by pulling the rope down").replace(/ \([RHO]\)$/, "")
    // The coach lessons name keys too: say the tiller and rope instead.
    .replace("Hold ↑", "Pull the rope down").replace(/ [↑↓](?= |$)/g, "")
    .replace(/\b([Tt]ap|[Hh]old|[Rr]elease) A\b/g, "$1 Port").replace(/\b([Tt]ap|[Hh]old|[Rr]elease) D\b/g, "$1 Stbd")
    .replace(/\b([Tt]ap|[Hh]old|[Rr]elease) W\b/g, "$1 Fwd").replace(/\b([Tt]ap|[Hh]old|[Rr]elease) S\b/g, "$1 Aft")
    .replace(/Q (or|and) E/g, "the Wind ⟲ ⟳ buttons").replace("Z and X", "Lighter and Stronger")
    .replace("Hold X", "Hold Stronger").replace("Hold Z", "Hold Lighter").replace(/← (and )?→/g, "the tiller");
}

export function bindKeyboard(sink: InputSink) {
  // Track physical keys so releasing Space does not cancel a held C (or vice versa).
  const held = new Map<string, Key>();
  const holding = (simKey: Key) => {
    for (const mapped of held.values()) if (mapped === simKey) return true;
    return false;
  };
  const release = () => {
    const keys = new Set(held.values());
    held.clear();
    for (const key of keys) sink.push({ tick: sink.tick(), type: "up", key });
  };
  window.addEventListener("keydown", (event) => {
    if (event.target instanceof Element && event.target.closest("dialog") && event.key.toLowerCase() !== "r" ||
        (event.key === " " && event.target instanceof HTMLButtonElement)) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const raw = normalise(event.key);
    if (raw === "b") {
      event.preventDefault();
      if (!event.repeat) sink.push({ tick: sink.tick(), type: "board" });
      return;
    }
    if (raw === "r") {
      event.preventDefault();
      if (!event.repeat) {
        held.clear();
        sink.restart();
      }
      return;
    }
    const simKey = toSimKey(raw);
    if (!simKey) return;
    event.preventDefault();
    if (event.repeat || held.has(raw)) return;
    const wasHeld = holding(simKey);
    held.set(raw, simKey);
    if (!wasHeld) sink.push({ tick: sink.tick(), type: "down", key: simKey });
  });
  window.addEventListener("keyup", (event) => {
    const raw = normalise(event.key);
    const simKey = held.get(raw);
    if (!simKey) return;
    held.delete(raw);
    if (!holding(simKey)) sink.push({ tick: sink.tick(), type: "up", key: simKey });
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

// Keyboard input → tick-stamped sim events.
// WASD = body weight; ←/→ = helm (holds angle); ↑/↓ = sheet in / ease; C = centre helm;
// Space = raise/lower centreboard; R = restart. Controls never swap with the tack.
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

export function bindKeyboard(sink: InputSink) {
  const held = new Set<Key>();
  const release = () => {
    for (const key of held) sink.push({ tick: sink.tick(), type: "up", key });
    held.clear();
  };
  window.addEventListener("keydown", (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = normalise(event.key);
    if (key === " ") {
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

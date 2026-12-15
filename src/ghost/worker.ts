import { ghostPlayback, type BestRace } from "./record";
import type { Course } from "../sim/boat";

// Sail the saved race a few seconds ahead. The renderer only needs Tom Tom's
// pose, never the other crews or the trailing wake history.
let run: ReturnType<typeof ghostPlayback>;
self.onmessage = ({ data }: MessageEvent<{ best?: BestRace; course?: Course; until: number }>) => {
  if (data.best) run = ghostPlayback(data.best, data.course);
  const start = run.state.tick;
  const frames = [];
  while (run.state.tick < data.until && run.state.mode === "sailing") {
    run.step();
    frames.push({ ...run.state.boat, wake: [] });
  }
  self.postMessage({ start, frames, done: run.state.mode === "finished" });
};

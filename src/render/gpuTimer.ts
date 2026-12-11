// Measures GPU time per rendered frame with a timer query, for the performance budgets.
// Opt-in (`?gpuTimer=1`) because the query itself costs a little. Returns null where the
// browser does not expose EXT_disjoint_timer_query_webgl2.
import type { WebGLRenderer } from "three";

const TIME_ELAPSED = 0x88bf;
const GPU_DISJOINT = 0x8fbb;

export interface GpuTimer {
  /** Wraps one frame's draw calls. */
  measure(render: () => void): void;
  /** Rolling average in milliseconds, or null before the first result. */
  average(): number | null;
  /** Forgets earlier samples, e.g. after switching scenery on or off. */
  reset(): void;
}

export function createGpuTimer(renderer: WebGLRenderer): GpuTimer | null {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  if (typeof gl.createQuery !== "function" || !gl.getExtension("EXT_disjoint_timer_query_webgl2")) return null;
  let pending: WebGLQuery | null = null;
  let total = 0;
  let samples = 0;
  return {
    measure(render) {
      if (pending) {
        // Still waiting on the last query: draw without timing this frame.
        if (gl.getQueryParameter(pending, gl.QUERY_RESULT_AVAILABLE)) {
          if (!gl.getParameter(GPU_DISJOINT)) {
            total += gl.getQueryParameter(pending, gl.QUERY_RESULT) / 1e6;
            samples++;
          }
          gl.deleteQuery(pending);
          pending = null;
        }
        render();
        return;
      }
      pending = gl.createQuery();
      gl.beginQuery(TIME_ELAPSED, pending!);
      render();
      gl.endQuery(TIME_ELAPSED);
    },
    average: () => (samples ? total / samples : null),
    reset() {
      total = 0;
      samples = 0;
    },
  };
}

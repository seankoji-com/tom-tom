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
  /** Most recent completed GPU frame time in ms since the last call, or null if no new sample finished. */
  takeLast(): number | null;
  /**
   * Forgets earlier samples, e.g. after switching scenery on or off. A frame still being timed is
   * dropped too, so the next average holds only frames drawn after the reset.
   */
  reset(): void;
}

export function createGpuTimer(renderer: WebGLRenderer): GpuTimer | null {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const extension = "EXT_disjoint_timer_query_webgl2";
  if (typeof gl.createQuery !== "function" || !gl.getExtension(extension)) return null;
  let pending: WebGLQuery | null = null;
  let total = 0;
  let samples = 0;
  let last: number | null = null;
  // A lost context takes its queries with it: forget the one in flight and the samples so far.
  // The extension has to be asked for again once the context is back.
  renderer.domElement.addEventListener("webglcontextlost", () => {
    pending = null;
    total = 0;
    samples = 0;
    last = null;
  });
  renderer.domElement.addEventListener("webglcontextrestored", () => {
    gl.getExtension(extension);
  });
  return {
    measure(render) {
      if (gl.isContextLost()) {
        render();
        return;
      }
      if (pending) {
        // Still waiting on the last query: draw without timing this frame.
        if (gl.getQueryParameter(pending, gl.QUERY_RESULT_AVAILABLE)) {
          if (!gl.getParameter(GPU_DISJOINT)) {
            const ms = gl.getQueryParameter(pending, gl.QUERY_RESULT) / 1e6;
            total += ms;
            samples++;
            last = ms;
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
    takeLast() {
      const value = last;
      last = null;
      return value;
    },
    reset() {
      // The query in flight timed a frame from before the reset; its result must not be counted.
      if (pending) {
        if (!gl.isContextLost()) gl.deleteQuery(pending);
        pending = null;
      }
      total = 0;
      samples = 0;
      last = null;
    },
  };
}

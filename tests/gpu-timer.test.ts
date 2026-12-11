// The GPU timer behind the scenery's performance budget: a reset must start a clean window, and a
// lost WebGL context must not leave a dead query waiting.
import type { WebGLRenderer } from "three";
import { describe, expect, it } from "vitest";
import { createGpuTimer } from "../src/render/gpuTimer";

const QUERY_RESULT = 0x8866;
const QUERY_RESULT_AVAILABLE = 0x8867;
const GPU_DISJOINT = 0x8fbb;

/** A stand-in for the WebGL2 timer-query calls. Each query reports the time set when it began. */
function fakeRenderer(supported = true) {
  const state = {
    /** Nanoseconds the next query will report. */
    nextNs: 2e6,
    /** Whether finished queries have their results yet. */
    available: true,
    disjoint: false,
    lost: false,
    created: 0,
    deleted: [] as number[],
    active: null as { id: number; ns: number } | null,
    extensionRequests: 0,
  };
  const gl = {
    QUERY_RESULT,
    QUERY_RESULT_AVAILABLE,
    createQuery: () => ({ id: ++state.created, ns: 0 }),
    beginQuery(_target: number, query: { id: number; ns: number }) {
      if (state.active) throw new Error("a query is already active");
      query.ns = state.nextNs;
      state.active = query;
    },
    endQuery() {
      state.active = null;
    },
    getQueryParameter: (query: { ns: number }, name: number) => (name === QUERY_RESULT_AVAILABLE ? state.available : query.ns),
    getParameter: (name: number) => (name === GPU_DISJOINT ? state.disjoint : null),
    deleteQuery: (query: { id: number }) => void state.deleted.push(query.id),
    getExtension() {
      state.extensionRequests++;
      return supported ? {} : null;
    },
    isContextLost: () => state.lost,
  };
  const canvas = new EventTarget();
  const renderer = { getContext: () => gl, domElement: canvas } as unknown as WebGLRenderer;
  return { renderer, state, canvas };
}

describe("GPU timer", () => {
  it("is unavailable where the browser has no timer queries", () => {
    expect(createGpuTimer(fakeRenderer(false).renderer)).toBeNull();
  });

  it("averages the frames it times and draws every frame", () => {
    const { renderer, state } = fakeRenderer();
    const timer = createGpuTimer(renderer)!;
    let drawn = 0;
    const frame = () => timer.measure(() => drawn++);
    expect(timer.average()).toBeNull();
    state.nextNs = 2e6;
    frame(); // times a 2 ms frame
    frame(); // collects it
    state.nextNs = 4e6;
    frame(); // times a 4 ms frame
    frame(); // collects it
    expect(timer.average()).toBe(3);
    expect(drawn).toBe(4);
    expect(state.deleted).toEqual([1, 2]);
  });

  it("drops a result the GPU marks as disjoint", () => {
    const { renderer, state } = fakeRenderer();
    const timer = createGpuTimer(renderer)!;
    timer.measure(() => {});
    state.disjoint = true;
    timer.measure(() => {});
    expect(timer.average()).toBeNull();
  });

  it("does not count a frame that was being timed when it was reset", () => {
    const { renderer, state } = fakeRenderer();
    const timer = createGpuTimer(renderer)!;
    // A slow frame from before the reset is still waiting for its result.
    state.nextNs = 50e6;
    state.available = false;
    timer.measure(() => {});
    timer.reset();
    expect(state.deleted).toEqual([1]);
    expect(timer.average()).toBeNull();
    // Its result arrives after the reset. Only frames drawn since then may be in the average.
    state.available = true;
    state.nextNs = 2e6;
    timer.measure(() => {});
    timer.measure(() => {});
    expect(timer.average()).toBe(2);
  });

  it("forgets its query and samples when the context is lost, and times again once it is back", () => {
    const { renderer, state, canvas } = fakeRenderer();
    const timer = createGpuTimer(renderer)!;
    let drawn = 0;
    const frame = () => timer.measure(() => drawn++);
    state.nextNs = 8e6;
    frame();
    frame();
    expect(timer.average()).toBe(8);
    state.available = false;
    frame(); // a query is in flight when the context goes
    state.lost = true;
    canvas.dispatchEvent(new Event("webglcontextlost"));
    expect(timer.average()).toBeNull();
    const created = state.created;
    const deleted = state.deleted.length;
    frame(); // still draws, but asks nothing of the dead context
    timer.reset();
    expect(drawn).toBe(4);
    expect(state.created).toBe(created);
    expect(state.deleted.length).toBe(deleted);

    state.lost = false;
    state.available = true;
    const requests = state.extensionRequests;
    canvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(state.extensionRequests).toBe(requests + 1);
    state.nextNs = 3e6;
    frame();
    frame();
    expect(timer.average()).toBe(3);
  });
});

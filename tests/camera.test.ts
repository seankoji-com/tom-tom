// The chase camera lifts to see over a rival sitting between it and Tom Tom.
import { describe, expect, it } from "vitest";
import { ChaseCamera, nearLift, sightLineLift } from "../src/render/camera";
import { Spring } from "../src/render/spring";
import { courseHeading, makeBoat, waitingHeading, type Boat } from "../src/sim/boat";
import { unit } from "../src/sim/math";

// Tom Tom at the origin; camera 8 m behind along Three +Z (sim south).
const BACK_X = 0;
const BACK_Z = 8;

function rivalAt(x: number, simZ: number): Boat {
  return { ...makeBoat(), x, z: simZ };
}

/** Whether the rival's sail stands across the line from the lens to Tom Tom's sailor. */
function hides(eye: { x: number; y: number; z: number }, boat: Boat, rival: Boat) {
  const way = unit(rival.heading);
  const mastX = rival.x + way.x * 0.75, mastZ = -(rival.z + way.z * 0.75);
  const boom = (rival.heading + 180) * Math.PI / 180 - rival.boom;
  const lx = boat.x - eye.x, lz = -boat.z - eye.z, length2 = lx * lx + lz * lz;
  for (let part = 0; part <= 6; part++) {
    const f = part / 6, x = mastX + Math.sin(boom) * 2.1 * f, z = mastZ - Math.cos(boom) * 2.1 * f;
    const u = ((x - eye.x) * lx + (z - eye.z) * lz) / length2;
    if (u > 0.05 && u < 0.85 && Math.hypot(eye.x + lx * u - x, eye.z + lz * u - z) < 0.35 &&
        eye.y + (0.7 - eye.y) * u < 0.6 + 4 * (1 - f)) return true;
  }
  return false;
}

describe("chase camera sight line", () => {
  it("turns from the line to a late starter at the same pace on fast and slow screens", () => {
    const boat = { ...makeBoat(), heading: waitingHeading };
    function halfway(fps: number) {
      const view = new ChaseCamera(1);
      view.reset(boat);
      view.update(boat, 0, [], 6);
      expect(view.heading).toBeCloseTo(courseHeading);
      for (let i = 1; i <= fps * 3; i++) view.update(boat, 1 / fps, [], 6 - i / fps);
      return view.heading;
    }
    expect(halfway(30)).toBeCloseTo(halfway(120));
    expect(halfway(60)).toBeLessThan(50);
  });

  it("lifts when a rival sits on the line between camera and Tom Tom", () => {
    // Sim z = −4 is 4 m south, i.e. Three z = +4: halfway to the camera.
    expect(sightLineLift(0, 0, BACK_X, BACK_Z, [rivalAt(0, -4)])).toBeGreaterThan(2);
  });

  it("does not lift for rivals beside, ahead of or behind the camera", () => {
    expect(sightLineLift(0, 0, BACK_X, BACK_Z, [rivalAt(3, -4)])).toBe(0); // well to one side
    expect(sightLineLift(0, 0, BACK_X, BACK_Z, [rivalAt(0, 4)])).toBe(0); // ahead of Tom Tom
    expect(sightLineLift(0, 0, BACK_X, BACK_Z, [rivalAt(0, -10)])).toBe(0); // behind the camera
  });

  it("goes up before a tack swings a close rival in front of her, and keeps her sailor in sight", () => {
    // She tacks to port past a rival lying just astern, which swings between the camera and her as she turns.
    // With no lift her sailor would be hidden for more than a second.
    let boat: Boat = { ...makeBoat(), x: 0, z: 0, heading: 85, speed: 1.6, steer: 0 };
    const rival: Boat = { ...makeBoat(), x: -2, z: 1, heading: 40, speed: 0, boom: 0.3 };
    const view = new ChaseCamera(16 / 9);
    view.reset(boat);
    let hidden = 0, most = 0;
    for (let i = 0; i < 360; i++) {
      const steer = i > 60 && i < 210 ? -0.8 : 0;
      const heading = (boat.heading + steer * 40 / 60 + 360) % 360;
      const way = unit(heading);
      boat = { ...boat, steer, heading, x: boat.x + way.x * boat.speed / 60, z: boat.z + way.z * boat.speed / 60 };
      view.update(boat, 1 / 60, [rival], 0, { side: 1.1 });
      most = Math.max(most, view.lift);
      if (hides(view.camera.position, boat, rival)) hidden++;
    }
    expect(most).toBeGreaterThan(1);
    expect(hidden).toBe(0);
  });

  it("lifts less as the rival moves off the line", () => {
    const onLine = sightLineLift(0, 0, BACK_X, BACK_Z, [rivalAt(0, -4)]);
    const nearLine = sightLineLift(0, 0, BACK_X, BACK_Z, [rivalAt(1, -4)]);
    expect(nearLine).toBeGreaterThan(0);
    expect(nearLine).toBeLessThan(onLine);
  });
});

describe("glancing round with Q and E", () => {
  const settle = (view: ChaseCamera, boat: Boat) => {
    for (let i = 0; i < 120; i++) view.update(boat, 1 / 60);
    return view.viewOffset;
  };
  const off = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

  it("looks over the side only while a key is held, and astern with both", () => {
    const boat = makeBoat();
    const view = new ChaseCamera(1);
    view.reset(boat);
    view.glance("q", true);
    expect(off(settle(view, boat), -90)).toBeLessThan(1);
    view.glance("e", true);
    expect(off(settle(view, boat), 180)).toBeLessThan(1);
    view.glance("q", false);
    expect(off(settle(view, boat), 90)).toBeLessThan(1);
    view.glance("e", false);
    expect(off(settle(view, boat), 0)).toBeLessThan(1);
  });

  it("turns the head smoothly rather than jumping", () => {
    const boat = makeBoat();
    const view = new ChaseCamera(1);
    view.reset(boat);
    view.glance("e", true);
    view.update(boat, 1 / 60);
    expect(view.viewOffset).toBeGreaterThan(0);
    expect(view.viewOffset).toBeLessThan(20);
  });

  it("forgets a held glance when the race restarts", () => {
    const boat = makeBoat();
    const view = new ChaseCamera(1);
    view.glance("q", true);
    view.reset(boat);
    expect(settle(view, boat)).toBe(0);
  });

  it("flies the same path at 30, 60 and 144 frames a second", () => {
    // A boat turning, speeding up, heeling and rocking, known at every instant.
    const at = (t: number): Boat => ({
      ...makeBoat(), x: 8 * Math.sin(t / 4), z: 8 - 8 * Math.cos(t / 4), heading: (90 - t * 14.3 + 720) % 360,
      speed: 1 + Math.min(1.2, t / 3), steer: 0.5 * Math.sin(t), heel: 12 * Math.sin(t * 1.3), boom: Math.sin(t / 2), trimPitch: 0,
    });
    function fly(fps: number) {
      const view = new ChaseCamera(16 / 9);
      view.reset(at(0));
      const seen: number[] = [];
      for (let i = 1; i <= fps * 6; i++) {
        const t = i / fps;
        view.update(at(t), 1 / fps, [], 0, { heave: 0.08 * Math.sin(t * 2), gust: 1 + 0.2 * Math.sin(t / 2), side: 1.1 });
        if (i % fps === 0) seen.push(...view.camera.position.toArray(), ...view.camera.quaternion.toArray(), view.camera.fov);
      }
      return seen;
    }
    const smooth = fly(144);
    for (const fps of [30, 60]) fly(fps).forEach((value, i) => expect(Math.abs(value - smooth[i])).toBeLessThan(0.02));
  });

  it("closes on a goal without swinging past it", () => {
    const spring = new Spring(4);
    spring.snap(0);
    let last = 0;
    for (let i = 0; i < 240; i++) {
      const x = spring.step(1, 1 / 60);
      expect(x).toBeGreaterThanOrEqual(last - 1e-9);
      expect(x).toBeLessThanOrEqual(1.001);
      last = x;
    }
    expect(last).toBeGreaterThan(0.99);
    spring.snap(350);
    for (let i = 0; i < 300; i++) spring.turn(10, 1 / 60);
    expect(spring.x).toBeCloseTo(370, 2);
  });

  it("draws in and widens as she powers up, leans with her, and holds still for reduced motion", () => {
    const boat = { ...makeBoat(), heading: 85 };
    function framed(speed: number, heel: number, calm: boolean) {
      const view = new ChaseCamera(16 / 9);
      view.reset(boat);
      for (let i = 0; i < 600; i++) view.update({ ...boat, speed, heel }, 1 / 60, [], 0, { calm });
      const p = view.camera.position;
      return { fov: view.camera.fov, back: Math.hypot(p.x, p.z), up: p.y, q: view.camera.quaternion.toArray() };
    }
    const slow = framed(0.5, 0, false), fast = framed(2.4, 0, false);
    expect(fast.fov).toBeGreaterThan(slow.fov + 4);
    expect(fast.back).toBeLessThan(slow.back - 0.8);
    expect(fast.up).toBeLessThan(slow.up - 0.3);
    expect(framed(2.4, 20, false).q).not.toEqual(fast.q);
    expect(framed(2.4, 20, true)).toEqual(framed(0.5, 0, true));
  });

  it("goes up over a rival that is where the camera wants to be", () => {
    expect(nearLift(0, 8, [rivalAt(0, -8)])).toBeGreaterThan(3);
    expect(nearLift(0, 8, [rivalAt(6, -8)])).toBe(0);
  });
});

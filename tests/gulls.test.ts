import { expect, it } from "vitest";
import { gullPose } from "../src/render/gulls";

const centre = { x: 40, z: -25 };

it("keeps every gull circling near the boat, above the masts and below the hilltops", () => {
  for (let bird = 0; bird < 6; bird++) {
    for (let time = 0; time < 600; time += 0.5) {
      const pose = gullPose(bird, time, centre);
      const away = Math.hypot(pose.x - centre.x, pose.z - centre.z);
      // A Sabot's mast stands about 3.4 m above the water, so a gull may pass straight over the boat.
      expect(pose.y).toBeGreaterThan(4.3);
      expect(pose.y).toBeLessThan(8.5);
      expect(away).toBeLessThan(45);
    }
  }
});

it("points each gull the way it is flying and moves it at a gull's pace", () => {
  for (let bird = 0; bird < 6; bird++) {
    for (const time of [3, 47.5, 212]) {
      const a = gullPose(bird, time, centre), b = gullPose(bird, time + 0.1, centre);
      const track = (Math.atan2(b.x - a.x, b.z - a.z) * 180 / Math.PI + 360) % 360;
      const off = Math.abs(((track - a.heading + 540) % 360) - 180);
      // The circle's own drift pulls the track a little off the tangent.
      expect(off).toBeLessThan(25);
      const speed = Math.hypot(b.x - a.x, b.z - a.z) / 0.1;
      expect(speed).toBeGreaterThan(2.5);
      expect(speed).toBeLessThan(12);
    }
  }
});

it("flaps for part of each cycle and glides for the rest, and no two birds fly as one", () => {
  const flaps = Array.from({ length: 600 }, (_, i) => gullPose(0, i / 60, centre).flap);
  // Gliding holds the wings a little above level; beating swings them both ways.
  expect(Math.min(...flaps)).toBeLessThan(-0.3);
  expect(flaps.filter(flap => Math.abs(flap - 0.16) < 0.01).length).toBeGreaterThan(120);
  const first = gullPose(0, 10, centre), second = gullPose(1, 10, centre);
  expect(Math.hypot(first.x - second.x, first.z - second.z)).toBeGreaterThan(3);
  // Neighbours circle opposite ways.
  expect(Math.sign(first.bank)).toBe(-Math.sign(second.bank));
});

it("is the same bird at the same time, so a replay sees what the race saw", () => {
  expect(gullPose(3, 123.4, centre)).toEqual(gullPose(3, 123.4, centre));
});

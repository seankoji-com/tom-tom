// How fast the rigged sailor moves from one 60 Hz tick to the next, on the shipped skeleton: no joint may
// snap and neither elbow may jump, whatever the sailing state does in a tick.
//
// Review finding: replaying a capsize, tick 821 (the tick the boat is righted and reset) swung a forearm
// 136° and moved an elbow 35 cm; hiking held through a tack, the capsize's start and fast weight shifts
// turned a forearm 33° to 81° in a frame.
import { describe, expect, it } from "vitest";
import { EXTENSION_LEN, extensionDrawn } from "../src/render/sabot/dims";
import { PROTOTYPE_COURSE } from "../src/sim/boat";
import type { InputEvent } from "../src/sim/race";
import { GO, hold, motionWatch, sail, type Sailed } from "./helpers/sailor-harness";

/** Most any joint may turn in one tick, degrees, and most either elbow may travel, metres. */
const TURN = 25;
const ELBOW = 0.08;

const T0 = GO + 470;
// As tests/e2e/sailor.spec.ts: luff up at the start so the rivals sail clear, then a close reach on port tack.
const opening: InputEvent[] = [
  ...hold("ArrowLeft", GO + 10, GO + 50), ...hold("c", GO + 50, GO + 52),
  ...hold("ArrowRight", GO + 330, GO + 342), ...hold("c", GO + 342, GO + 344),
];
/** Weight thrown from side to side, changing every `period` ticks. */
const alternate = (period: number, from: number, until: number) =>
  Array.from({ length: Math.floor((until - from) / period) }, (_, i) => hold(i % 2 ? "d" : "a", from + i * period, from + (i + 1) * period)).flat();

const scenarios: { name: string; script: InputEvent[]; ticks: number; capsizes: boolean }[] = [
  {
    // The capsize tests/e2e/sailor.spec.ts replays: bear away, sheet hard in, weight to leeward and held there,
    // so she goes over, is righted (tick 821) and goes over again.
    name: "a scripted capsize, righting and second capsize",
    script: [...opening, ...hold("ArrowRight", T0, T0 + 14), ...hold("ArrowUp", T0, T0 + 900), ...hold("d", T0 + 30, T0 + 900)],
    ticks: T0 + 520, capsizes: true,
  },
  {
    name: "a capsize let go of, then sailing on",
    script: [...opening, ...hold("ArrowRight", T0, T0 + 14), ...hold("ArrowUp", T0, T0 + 230), ...hold("d", T0 + 30, T0 + 230)],
    ticks: T0 + 520, capsizes: true,
  },
  {
    name: "a tack with the hiking held (A down throughout)",
    script: [...opening, ...hold("a", T0 - 90, T0 + 500), ...hold("ArrowLeft", T0, T0 + 200)],
    ticks: T0 + 600, capsizes: false,
  },
  { name: "A and D alternating every 0.1 s", script: [...opening, ...alternate(6, T0, T0 + 360)], ticks: T0 + 480, capsizes: false },
  { name: "A and D alternating every 0.2 s", script: [...opening, ...alternate(12, T0, T0 + 360)], ticks: T0 + 480, capsizes: false },
  { name: "A and D alternating every 0.5 s", script: [...opening, ...alternate(30, T0, T0 + 360)], ticks: T0 + 480, capsizes: false },
  {
    // The helm centred in one tick (C) and thrown hard over again, while the weight goes from side to side.
    name: "A and D alternating with the helm thrown over and centred",
    script: [
      ...opening, ...alternate(20, T0, T0 + 360),
      ...[0, 90, 180, 270].flatMap((at) => [...hold("ArrowRight", T0 + at, T0 + at + 40), ...hold("c", T0 + at + 40, T0 + at + 42)]),
    ],
    ticks: T0 + 480, capsizes: false,
  },
];

/** How far a grip point is from the tiller extension as src/render/boat.ts draws it toward the steering hand. */
function offExtension(seen: Sailed) {
  const steering = seen.rig.state.rightSteers > 0.5 ? "r" : "l";
  const grip = seen.grip(steering);
  const aim = seen.rig.tillerHand.clone().sub(seen.tillerTip);
  const drawn = extensionDrawn(aim.length());
  aim.normalize();
  const along = Math.min(drawn, Math.max(0, grip.clone().sub(seen.tillerTip).dot(aim)));
  return grip.distanceTo(seen.tillerTip.clone().addScaledVector(aim, along));
}

describe("sailor motion from tick to tick", () => {
  for (const { name, script, ticks, capsizes } of scenarios) {
    it(`${name}: no joint turns more than ${TURN}° and no elbow moves more than ${ELBOW * 100} cm in a tick`, () => {
      const { motion, see } = motionWatch();
      let capsized = 0;
      let swam = 0;
      let last: Sailed["rig"]["state"] | null = null;
      let endOff = 0;
      let endSheet = 0;
      let endReach = 0;
      sail({ script, ticks, race: { course: PROTOTYPE_COURSE } }, (seen) => {
        const { boat, rig } = seen;
        if (boat.recover > 0) capsized++;
        swam = Math.max(swam, rig.state.swim);
        see(seen, `recover ${boat.recover.toFixed(2)}, swim ${rig.state.swim.toFixed(2)}, duck ${rig.state.duck.toFixed(2)}, seat ${rig.state.seat.toFixed(2)}, hips x ${rig.state.x.toFixed(2)}`);
        last = { ...rig.state };
        // Where the hands are once the scenario has played out.
        if (seen.tick > ticks - 30) {
          const steering = rig.state.rightSteers > 0.5 ? "r" : "l";
          endOff = Math.max(endOff, offExtension(seen));
          endReach = Math.max(endReach, seen.grip(steering).distanceTo(seen.tillerTip));
          endSheet = Math.max(endSheet, seen.grip(steering === "r" ? "l" : "r").distanceTo(rig.sheetHand));
        }
      });
      const joints = Object.entries(motion.byJoint).sort((a, b) => b[1] - a[1]).slice(0, 4)
        .map(([joint, turn]) => `${joint} ${turn.toFixed(1)}°`).join(", ");
      console.log(`${name}: most a joint turned in a tick ${motion.turn.toFixed(1)}° (${motion.turnAt}); most an elbow moved ${(motion.elbow * 100).toFixed(1)} cm (${motion.elbowAt}); largest: ${joints}`);
      // The scenario did what it says.
      expect(capsized > 0).toBe(capsizes);
      if (capsizes) expect(swam).toBeGreaterThan(0.9);
      expect(motion.ticks).toBeGreaterThan(ticks - 5);
      expect(motion.turn).toBeLessThanOrEqual(TURN);
      expect(motion.elbow).toBeLessThanOrEqual(ELBOW);
      // Unless she is still over at the end, the hands are back on the tiller extension and the sheet.
      if (last!.swim < 0.01) {
        expect(endOff).toBeLessThan(0.01);
        expect(endReach).toBeLessThanOrEqual(EXTENSION_LEN);
        expect(endSheet).toBeLessThan(0.01);
      }
    });
  }
});

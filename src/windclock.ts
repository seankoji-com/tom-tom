import type { Assistance } from "./sim/race";
// Wind clock: the points-of-sail diagram sailors learn on, drawn live in the HUD.
// The bow stays up; the orange wedge is the no-go zone; the boat sits at its
// real angle to the wind, with the actual and ideal boom angles.
// Pure geometry lives in pointOfSail()/windClockPose() so it can be unit-tested.
import {
  bestSeat,
  boomAngle,
  HEEL_PER_WEIGHT,
  heelEfficiency,
  raceSeats,
  sheetForWind,
  steadyWind,
  trimDrag,
  windwardSide,
  type Boat,
  type Seats,
} from "./sim/boat";
import { degrees, difference } from "./sim/math";
import { fastestReach, polarDrive } from "./sim/polar";

/** The sail gives no drive inside this angle. */
export const NO_GO_DEG = 43;

const NAMES: readonly [number, string][] = [
  [NO_GO_DEG, "No-go zone"],
  [55, "Close hauled"],
  [80, "Close reach"],
  [110, "Beam reach"],
  [150, "Broad reach"],
  [170, "Training run"],
  [181, "Running"],
];

/** Name of the point of sail for an angle off the wind (0 = head to wind, 180 = dead downwind). */
export function pointOfSail(offWind: number) {
  const angle = Math.abs(offWind);
  for (const [limit, name] of NAMES) if (angle < limit) return name;
  return "Running";
}

export interface WindClockPose {
  /** Boat angle on the dial, degrees clockwise from the top (wind source). Port tack is positive. */
  boatDeg: number;
  /** Boom angle on the boat icon, degrees; positive = to starboard. */
  boomDeg: number;
  /** Where the boom should be for this point of sail, same convention. */
  idealBoomDeg: number;
  name: string;
  inNoGo: boolean;
  trimmed: boolean;
  /** Whether the ideal boom angle is worth aiming for now. */
  aim: boolean;
}

/** `gybe`: she is being gybed, and the sheet is held in for the boom, however far from its best for speed that is. */
export function windClockPose(boat: Pick<Boat, "heading" | "from" | "boom">, gybe = false): WindClockPose {
  const boatDeg = difference(boat.heading, boat.from);
  const offWind = Math.abs(boatDeg);
  // Same leeward side rule as the sim: wind over port → boom to starboard.
  const leeward = difference(boat.from, boat.heading) < 0 ? 1 : -1;
  const boomDeg = degrees(boat.boom);
  const idealBoomDeg = leeward * degrees(boomAngle(sheetForWind(offWind)));
  const trimmed = !gybe && offWind > NO_GO_DEG && Math.abs(boomDeg - idealBoomDeg) <= 2;
  return {
    boatDeg,
    boomDeg,
    idealBoomDeg,
    trimmed,
    aim: !gybe && !trimmed && offWind >= NO_GO_DEG,
    name: pointOfSail(offWind),
    inNoGo: offWind < NO_GO_DEG,
  };
}

/** How close to a seat the sailor must be to count as sitting there (the weight slides between seats). */
const SEATED = 0.1;
/** Fore-and-aft offset from the ideal trim that costs no speed (see trimDrag). */
const TRIM_FREE = 0.25;

/**
 * Whether the sailor sits in the best of the seats the keys reach, and if not, which way to move. The goal is
 * always one of those seats: the boat counts as flat at the side seat that leaves the least heel, even when no
 * seat cancels the heel exactly, so holding the right keys always earns it.
 */
export function seatBalance(boat: Pick<Boat, "heel" | "weight" | "fore" | "speed" | "windHeel" | "tack">, seats: Seats) {
  const best = bestSeat(boat, seats);
  const windHeel = best.heel - best.weight * HEEL_PER_WEIGHT;
  const nearest = (values: readonly number[], value: number) =>
    values.reduce((a, b) => (Math.abs(b - value) < Math.abs(a - value) ? b : a));
  // A seat within a degree of the best is as good: no flicker where two seats tie as the breeze changes.
  const side = nearest(seats.side, boat.weight);
  // With a single side seat (the coach holds the weight) there is nowhere to move, even while she slides across after a tack.
  const seated = seats.side.length === 1 || Math.abs(boat.weight - side) <= SEATED &&
    Math.abs(windHeel + side * HEEL_PER_WEIGHT) <= Math.abs(best.heel) + 1;
  const pitch = boat.fore - best.idealFore;
  const trimmed = Math.abs(pitch) <= Math.max(TRIM_FREE, Math.abs(best.fore - best.idealFore) + 0.02);
  const hint = !trimmed
    ? (best.fore < boat.fore ? "Move aft" : "Move forward")
    : !seated
      ? ((best.weight - boat.weight) * windwardSide(boat) > 0 ? "Hike out" : "Move in")
      : "";
  // Measured from the seat the sailor is in when it is as good as the best, so a tie shows no side-to-side error.
  const goalHeel = seated ? windHeel + side * HEEL_PER_WEIGHT : best.heel;
  return { best, seated, trimmed, pitch, heelOff: boat.heel - goalHeel, hint };
}

const SVG = "http://www.w3.org/2000/svg";

// Board lift reduces drag only when running off the breeze.
function relativeDrive(angle: number, knots: number, board: number) {
  const bonus = 0.25 * board * Math.max(0, Math.min(1, (Math.abs(angle) - 110) / 50));
  return (polarDrive(angle, knots) * (2.35 + bonus)) / 2.35;
}

export function speedFraction(speed: number, strength: number, pace: number) {
  const ratio = speed / (0.16 + 2.35 * Math.sqrt(strength) * pace);
  // The simulation approaches its target asymptotically.
  return ratio >= 0.9999 ? 1 : Math.max(0, ratio);
}

// Compare headings with the sail drawing and the same amount of hike
// to windward on each tack. The outer rim always represents a flat boat.
export function crewProfile(knots: number, hike: number, fore: number, responsive: boolean, board = 0, pace = 1) {
  const strength = responsive ? Math.min(1.8, Math.max(0.3, knots / steadyWind.speed)) : 1;
  return (angle: number) => {
    const drive = polarDrive(angle, knots);
    const heel = drive * 15 * strength ** 1.5 - hike * 33;
    const available = relativeDrive(angle, knots, board) * heelEfficiency(heel);
    // Fore-and-aft drag depends on speed. Iterate to the settled trim.
    let fraction = available;
    for (let i = 0; i < 5; i++) {
      fraction = available * trimDrag(fore, 0.16 + 2.35 * fraction * Math.sqrt(strength) * pace);
    }
    return fraction;
  };
}

// Sample each tack from the no-go boundary to the stern. Include the
// exact peak even when the wind puts it between whole degrees.
export function profilePath(knots: number, fraction = (a: number) => polarDrive(a, knots)) {
  const peak = fastestReach(knots);
  const half = [];
  for (let angle = NO_GO_DEG; angle <= 180; angle++) {
    half.push(angle);
    if (angle < peak && peak < angle + 1) half.push(peak);
  }
  const angles = half.concat(
    half
      .slice(0, -1)
      .reverse()
      .map((a) => -a),
  );
  const points = angles.map((a) => {
    const r = 22 + 28 * fraction(a);
    const rad = (a * Math.PI) / 180;
    return (r * Math.sin(rad)).toFixed(3) + " " + (-r * Math.cos(rad)).toFixed(3);
  });
  return "M0 0 L" + points.join(" L") + " Z";
}

let clockSerial = 0;
/** The face's size inside the dial: its edge, and the no-go wedge, stop short of the ring of compass letters. */
const FACE = 0.92;
/** The compass letters' distance from the middle. */
const LETTERS = 55.2;

/** Builds the dial inside `host` and returns an updater. */
export function createWindClock(host: HTMLElement) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "-65 -65 130 130");
  svg.setAttribute("aria-hidden", "true");
  const make = (tag: string, attrs: Record<string, string>, parent: Element = svg) => {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    parent.appendChild(node);
    return node;
  };
  // SVG paint and clipping references resolve against the whole document.
  const prefix = `windclock-${++clockSerial}-`;
  const paint = (name: string) => `url(#${prefix}${name})`;
  svg.style.setProperty("--bearing-gold", paint("gold"));
  const defs = make("defs", {});
  defs.innerHTML = `
    <clipPath id="${prefix}sail-profile"><path/></clipPath>
    <clipPath id="${prefix}wind-disc"><circle r="50"/></clipPath>
    <radialGradient id="${prefix}sea"><stop offset=".35" stop-color="#6fb6ff" stop-opacity=".22"/><stop offset="1" stop-color="#8ccaff" stop-opacity=".55"/></radialGradient>
    <radialGradient id="${prefix}mist"><stop stop-color="#0a1c33"/><stop offset=".55" stop-color="#0c2139" stop-opacity=".92"/><stop offset="1" stop-color="#0c2139" stop-opacity="0"/></radialGradient>
    <linearGradient id="${prefix}gold" x2=".4" y2="1"><stop stop-color="#ff9000"/><stop offset=".23" stop-color="#ffdb00"/><stop offset=".36" stop-color="#fffed9"/><stop offset=".5" stop-color="#ffdf00"/><stop offset="1" stop-color="#ff9b00"/></linearGradient>
    <linearGradient id="${prefix}lift"><stop stop-color="#ef3121"/><stop offset="1" stop-color="#ef3121" stop-opacity="0"/></linearGradient>
    <pattern id="${prefix}wisps" width="14" height="18" patternUnits="userSpaceOnUse"><path fill="none" stroke="#ffffff" stroke-width=".45" opacity=".22"/></pattern>`;
  const profile = defs.querySelector(`#${prefix}sail-profile path`)!;
  const wisp = defs.querySelector(`#${prefix}wisps path`)!;
  make("circle", { r: "64", fill: "#0a1c33", "fill-opacity": ".94", stroke: "#cfe4ff", "stroke-opacity": ".35", "stroke-width": ".8" });
  // The face is drawn a little inside the rim, leaving the compass letters a ring of their own.
  const face = make("g", {});
  const draw = (tag: string, attrs: Record<string, string>) => make(tag, attrs, face);
  draw("circle", { r: "50", fill: "#14304f", class: "wind-disc" });
  const flow = draw("g", { "clip-path": paint("wind-disc") });
  make("rect", { x: "-50", y: "-70", width: "100", height: "140", fill: paint("wisps"), class: "wisps" }, flow);
  const optimum = draw("path", { fill: "#cfe6ff", "fill-opacity": ".13" });
  // The wind comes from the top of the face: inside this wedge the sail can't drive.
  const edge = ((NO_GO_DEG * Math.PI) / 180);
  const [ex, ey] = [50 * Math.sin(edge), -50 * Math.cos(edge)].map((v) => v.toFixed(2));
  draw("path", { class: "no-go-wedge", d: `M0 0L-${ex} ${ey}A50 50 0 0 1 ${ex} ${ey}Z`, fill: "#ff8266", "fill-opacity": ".55" });
  draw("path", { class: "polar", d: "M-50 -50H50V50H-50Z", fill: paint("sea"), "clip-path": paint("sail-profile") });
  draw("circle", { r: "32", fill: paint("mist") });
  const font = { fill: "#eaf3fd", "text-anchor": "middle", "font-weight": "900", y: "1.6", "font-size": "4.8" };
  const slices: { a: number; b: number; mid: number; label: Element }[] = [];
  for (const [a, b] of [
    [43, 55],
    [55, 80],
    [80, 110],
    [110, 150],
    [150, 170],
    [170, 190],
  ]) {
    for (const sign of [1, -1]) {
      const transform = "rotate(" + a * sign + ")";
      draw("path", { d: "M0 -22V-50", transform, stroke: "#fff", "stroke-opacity": ".22", "stroke-width": ".5" });
      draw("path", {
        d: "M0 0V-22",
        transform,
        stroke: "#cfe4ff",
        "stroke-opacity": ".2",
        "stroke-width": ".45",
        "stroke-dasharray": "1.5 1.5",
      });
      if (a === 170 && sign < 0) continue;
      const mid = ((a + b) * sign) / 2;
      const label = draw("text", { ...font, class: "sector-speed" });
      slices.push({ a, b, mid, label });
    }
  }
  const breeze = draw("text", { ...font, class: "breeze", "font-size": "7", fill: "#ffffff", y: "2.5" });
  const rim = make("g", { class: "compass-rim" });
  for (let i = 0; i < 360; i += 5)
    make(
      "path",
      {
        d: "M0 -63v" + (i % 15 ? 1.2 : 2),
        stroke: "#cfe4ff",
        "stroke-opacity": ".55",
        "stroke-width": i % 15 ? ".3" : ".65",
        transform: "rotate(" + i + ")",
      },
      rim,
    );
  const letters = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"].map((name, i) => {
    const tick = make(
      "text",
      {
        ...font,
        class: "compass" + (i ? "" : " north") + (i % 2 ? " between" : ""),
        fill: i ? "#cddff2" : "#ff7a66",
        y: "0",
        dy: ".36em",
      },
      rim,
    );
    tick.textContent = name;
    return tick;
  });
  const bearing = make("circle", { r: "1.8", fill: "#ffffff", stroke: "#0a1c33", "stroke-width": ".7" });
  const hullShape = "M0 -16 Q8 -9 5 13H-5Q-8 -9 0 -16Z";
  const hull = make("path", { d: hullShape, fill: "#e5eff288", stroke: "#9dbac8", "stroke-width": ".9" });
  const liftGradient = defs.querySelector(`#${prefix}lift`)!;
  const lift = make("path", { d: hullShape, fill: "none", stroke: paint("lift"), "stroke-width": "1.4" });
  const blade = make("path", {
    d: "M-1.5 13H1.5L.4 20H-.4Z",
    fill: "#ed8540",
    stroke: "#a65420",
    "stroke-width": ".5",
  });
  const ideal = make("path", {
    d: "M0 0V20",
    stroke: "#ffc94a",
    "stroke-width": "1.5",
    "stroke-dasharray": "3 2",
    "stroke-linecap": "round",
  });
  const force = make("path", { class: "sail-force", d: "M-.8 0V-12H-2L0 -16L2 -12H.8V0Z" });
  const boom = make("g", { class: "dial-boom" });
  make("path", { d: "M0 0V19", "stroke-width": "2.2", "stroke-linecap": "round" }, boom);
  const tip = make("circle", { cy: "19", r: "1.6", fill: "white", "stroke-width": "1" }, boom);
  make("circle", { r: "1.7", fill: "#eef6ff" });
  const cap = make("g", { class: "sailor-cap", stroke: "#fff", "stroke-width": ".65" });
  cap.innerHTML =
    '<path d="M-4 1Q-4 -4 0 -4Q4 -4 4 1L7 2Q7 3 4 3L-4 2Z"/><path d="M-3 1Q1 0 4 1M0 -4Q2 -2 1 0" fill="none" stroke-width=".44"/>';
  const glint = make("path", { class: "glint", d: "M0 -3Q0 0 2.5 0Q0 0 0 3Q0 0 -2.5 0Q0 0 0 -3", fill: "white" });
  host.appendChild(svg);
  const panel = document.createElement("div");
  panel.className = "instruments";
  panel.innerHTML = `<div class="windclock-name"></div>
    <div class="goal balance-goal"><b>Boat flat</b><small></small></div>
    <div class="goal trim-goal"><b>Trim ideal</b><small></small></div>
    <div class="escape"><i></i><b></b><small>to get going</small></div>
    <div class="speedo"><svg viewBox="0 0 100 66">
    <text x="50" y="40" font-size="44"></text><text x="50" y="54" font-size="14"></text>
    <path d="M10 62H90" stroke="#ffffff29" stroke-width="3" stroke-linecap="round"/>
    <path class="sweep" d="M10 62H90" stroke="#eaf3fd" stroke-width="3" pathLength="100" fill="none" stroke-linecap="round"/></svg></div>`;
  host.appendChild(panel);
  const name = panel.querySelector(".windclock-name")!;
  const balanceGoal = panel.querySelector(".balance-goal")!;
  const trim = panel.querySelector(".trim-goal")!;
  const gauge = panel.querySelector(".speedo")!;
  const sweep = gauge.querySelector(".sweep")!;
  const escapeArrow = panel.querySelector(".escape i")!;
  const escapeWay = panel.querySelector(".escape b")!;
  const balanceHint = balanceGoal.querySelector("small")!;
  const trimHint = trim.querySelector("small")!;
  const [reading, unit] = Array.from(gauge.querySelectorAll("text"));
  unit.textContent = "kn";
  const set = (el: Element, value: string) => {
    if (el.textContent !== value) el.textContent = value;
  };
  const glow = (el: Element, on: boolean) => el.classList.toggle("gleam", on);
  let lastProfile = "",
    lastWind = "",
    lastSpin = "";
  let fraction: ((angle: number) => number) | null = null;
  /**
   * Turns the dial's moving parts: the face and its labels, the compass rim, the rudder, the boom and the
   * speed potential bead. Cheap enough to run every frame, so the rim turns as smoothly as the boat.
   */
  const spin = (boat: Boat) => {
    const pose = windClockPose(boat);
    const off = pose.boatDeg;
    const bead = fraction ? (FACE * (-22 - 28 * fraction(off))).toFixed(2) : "";
    const key = [off.toFixed(2), boat.heading.toFixed(2), boat.steer.toFixed(3), pose.boomDeg.toFixed(2),
      pose.idealBoomDeg.toFixed(2), bead].join("/");
    if (key === lastSpin) return pose;
    lastSpin = key;
    face.setAttribute("transform", `rotate(${(-off).toFixed(2)}) scale(${FACE})`);
    for (const { label, mid } of slices) {
      label.setAttribute("transform", `rotate(${mid}) translate(0 -38) rotate(${(off - mid).toFixed(2)})`);
    }
    breeze.setAttribute("transform", `translate(0 -36) rotate(${off.toFixed(2)})`);
    rim.setAttribute("transform", `rotate(${(-boat.heading).toFixed(2)})`);
    // Each letter turns back about its own centre, so it stays upright wherever the rim puts it.
    letters.forEach((letter, i) => letter.setAttribute("transform",
      `rotate(${i * 45}) translate(0 ${-LETTERS}) rotate(${(boat.heading - i * 45).toFixed(2)})`));
    blade.setAttribute("transform", `rotate(${(-35 * boat.steer).toFixed(2)} 0 13)`);
    boom.setAttribute("transform", `rotate(${(-pose.boomDeg).toFixed(2)})`);
    ideal.setAttribute("transform", `rotate(${(-pose.idealBoomDeg).toFixed(2)})`);
    if (bead) {
      bearing.setAttribute("cy", bead);
      glint.setAttribute("transform", `translate(0 ${bead})`);
    }
    return pose;
  };
  const update = (boat: Boat, responsive = false, scale = 1, description = "", seats: Seats = raceSeats(boat), assistance?: Assistance, wanted?: number, lively = false, gybe: "sheet in" | "hold" | null = null) => {
    const knots = Math.round(boat.wind * 10) / 10;
    const hike = Math.round(boat.weight * windwardSide(boat) * 50) / 50;
    const fore = Math.round(boat.fore * 50) / 50;
    const pace = boat.entry?.pace ?? 1;
    const board = Math.round(boat.board * 50) / 50;
    const key = [knots, hike, fore, responsive, board, pace].join("/");
    if (key !== lastProfile || !fraction) {
      fraction = crewProfile(knots, hike, fore, responsive, board, pace);
      profile.setAttribute("d", profilePath(knots, fraction));
      lastProfile = key;
      lastSpin = "";
    }
    spin(boat);
    const pose = windClockPose(boat, !!gybe);
    const off = pose.boatDeg;
    const strength = responsive ? Math.min(1.8, Math.max(0.3, boat.wind / steadyWind.speed)) : 1;

    const windKey = [knots, responsive, pace, board, scale.toFixed(3)].join("/");
    if (lastWind !== windKey) {
      optimum.setAttribute(
        "d",
        profilePath(knots, (a) => relativeDrive(a, knots, board)),
      );
      const length = Math.min(14, knots * 0.7 + 2);
      wisp.setAttribute("d", `M7 1q-1 ${length / 4} 0 ${length / 2}T7 ${1 + length}m-1 -1.4l1 1.4 1 -1.4`);
      for (const { a, b, label } of slices) {
        let sum = 0;
        for (let i = a + 0.5; i < b; i++) {
          const angle = Math.min(i, 360 - i);
          sum += 0.16 + relativeDrive(angle, knots, board) * 2.35 * Math.sqrt(strength) * pace * scale;
        }
        set(label, ((1.944 * sum) / (b - a)).toFixed(1));
      }
      lastWind = windKey;
    }
    // To the nearest tenth where the breeze comes and goes, so it can be seen to.
    set(breeze, (lively ? boat.wind.toFixed(1) : Math.round(boat.wind)) + " kn");
    const balance = seatBalance(boat, seats);
    const flat = Math.abs(off) > 43 && balance.seated && balance.trimmed;
    const ratio = speedFraction(boat.speed, strength, pace * scale);
    const full = ratio === 1;
    const gold = "#ffbe00", white = "#eef6ff";
    const perfect = full && flat && pose.trimmed;
    host.classList.toggle("perfect", perfect);
    for (const el of [cap, hull, bearing, balanceGoal]) glow(el, flat);
    for (const el of [boom, force, trim]) glow(el, pose.trimmed);
    glow(gauge, full);
    glint.style.display = perfect ? "" : "none";
    hull.setAttribute("stroke", flat ? gold : "#9dbac8");
    bearing.setAttribute("fill", flat ? gold : "#ffffff");
    cap.setAttribute("fill", flat ? paint("gold") : "#1768d3");
    cap.setAttribute(
      "transform",
      `translate(${boat.weight * 10} ${6 - boat.fore * 5}) scale(${boat.weight > 0 ? -0.8 : 0.8} .8)`,
    );
    const { pitch, heelOff } = balance;
    liftGradient.setAttribute(
      "gradientTransform",
      `rotate(${(Math.atan2(-pitch * 22, heelOff) * 180) / Math.PI} .5 .5)`,
    );
    lift.setAttribute(
      "opacity",
      String(flat ? 0 : Math.min(1, Math.max(Math.abs(heelOff) / 18, Math.abs(pitch) - 0.25))),
    );
    force.setAttribute("fill", pose.trimmed ? gold : "#63b3ff");
    force.setAttribute(
      "transform",
      `rotate(${pose.boomDeg - Math.sign(pose.boomDeg) * 90}) scale(1 ${Math.sqrt(Math.max(0, boat.drive))})`,
    );
    boom.setAttribute("stroke", pose.trimmed ? gold : white);
    tip.setAttribute("visibility", pose.trimmed ? "visible" : "hidden");
    ideal.setAttribute("visibility", pose.aim ? "visible" : "hidden");
    set(name, pose.name);
    host.classList.toggle("no-go", pose.inNoGo);
    // The short way out of the no-go zone, turning away from where the wind comes from; or, with a heading wanted, as
    // before the start, the way round to that, so this never argues with the coach.
    if (pose.inNoGo) {
      const left = (wanted === undefined ? off : difference(wanted, boat.heading)) < 0;
      set(escapeArrow, left ? "←" : "→");
      set(escapeWay, left ? "Turn left" : "Turn right");
    }
    set(
      balanceHint,
      flat
        ? ""
        : Math.abs(off) <= 43
          ? "Bear away"
          : assistance ? "Auto balance" : balance.hint,
    );
    set(
      trimHint,
      pose.trimmed
        ? ""
        : Math.abs(off) <= 43
          ? "Bear away"
          : gybe ? (gybe === "hold" ? "Hold the sheet" : "↑ Sheet in")
          : assistance === "fun" ? "Crew trimming" : Math.abs(pose.boomDeg) > Math.abs(pose.idealBoomDeg)
            ? "↑ Sheet in"
            : "↓ Ease",
    );
    sweep.setAttribute("stroke-dasharray", (full ? 100 : ratio * 100) + " 100");
    set(reading, (boat.speed * 1.944).toFixed(1));
    host.setAttribute("aria-label", [
      description, reading.textContent + " kn · " + (full ? 100 : Math.floor(ratio * 100)) + "% of top speed",
      flat ? "Boat flat" : balanceHint.textContent,
      pose.trimmed ? "Trim ideal" : trimHint.textContent,
    ].join(" · "));
    return ratio;
  };
  return Object.assign(update, { spin });
}

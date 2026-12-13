// Wind clock: the points-of-sail diagram sailors learn on, drawn live in the HUD.
// The bow stays up; the orange wedge is the no-go zone; the boat sits at its
// real angle to the wind, with its boom and a dashed "where the boom should be" line.
// Pure geometry lives in pointOfSail()/windClockPose() so it can be unit-tested.
import { boomAngle, sheetForWind, type Boat } from "./sim/boat";
import { degrees, difference } from "./sim/math";

/** Matches the sim: the sail gives no drive below 40° and reports "into wind" below 43°. */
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
}

export function windClockPose(boat: Pick<Boat, "heading" | "from" | "boom">): WindClockPose {
  const boatDeg = difference(boat.heading, boat.from);
  const offWind = Math.abs(boatDeg);
  // Same leeward side rule as the sim: wind over port → boom to starboard.
  const leeward = difference(boat.from, boat.heading) < 0 ? 1 : -1;
  return {
    boatDeg,
    boomDeg: degrees(boat.boom),
    idealBoomDeg: leeward * degrees(boomAngle(sheetForWind(offWind))),
    name: pointOfSail(offWind),
    inNoGo: offWind < NO_GO_DEG,
  };
}

const SVG = "http://www.w3.org/2000/svg";

function arcPath(radius: number, fromDeg: number, toDeg: number) {
  const point = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    return `${(Math.sin(rad) * radius).toFixed(2)} ${(-Math.cos(rad) * radius).toFixed(2)}`;
  };
  return `M0 0 L${point(fromDeg)} A${radius} ${radius} 0 0 1 ${point(toDeg)} Z`;
}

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
  const face = make("g", {});
  const draw = (tag: string, attrs: Record<string,string>) => make(tag, attrs, face);
  draw("circle", { r: "50", fill: "rgba(255,255,255,.55)", stroke: "#0f2430", "stroke-opacity": ".25" });
  draw("path", { d: arcPath(50, -NO_GO_DEG, NO_GO_DEG), fill: "#f08a24", "fill-opacity": ".55" });
  // Spokes at the points-of-sail boundaries, both tacks.
  for (const deg of [55, 80, 110, 150, 170]) {
    for (const side of [-1, 1]) {
      const rad = (side * deg * Math.PI) / 180;
      draw("line", {
        x1: (Math.sin(rad) * 40).toFixed(2), y1: (-Math.cos(rad) * 40).toFixed(2),
        x2: (Math.sin(rad) * 50).toFixed(2), y2: (-Math.cos(rad) * 50).toFixed(2),
        stroke: "#0f2430", "stroke-opacity": ".3", "stroke-width": "1",
      });
    }
  }
  // The wind arrow turns with the no-go sector.
  draw("path", { d: "M0 -28 V-22 M-3 -25 L0 -22 L3 -25", stroke: "#052f54", "stroke-width": "2", fill: "none" });
  const font = { fill: "#052f54", "text-anchor": "middle", "font-weight": "950", "font-size": "10", y: "3" };
  const breeze = draw("text", { ...font, class: "breeze", "font-size": "9" });
  const compass = ["N","NE","E","SE","S","SW","W","NW"].map((name, i) => {
    const tick = make("text", { ...font, class: "compass", "font-size": i % 2 ? "8" : "10" });
    tick.textContent = name;
    return tick;
  });
  const boatGroup = make("g", {});
  make("path", { d: "M0 -22 C7 -16 8 6 6 18 L-6 18 C-8 6 -7 -16 0 -22 Z", fill: "#fff", stroke: "#0f2430", "stroke-width": "1.5" }, boatGroup);
  const ideal = make("line", { x1: "0", y1: "-8", x2: "0", y2: "18", stroke: "#2f8f5b", "stroke-width": "2.5", "stroke-dasharray": "3 3" }, boatGroup);
  const boom = make("line", { x1: "0", y1: "-8", x2: "0", y2: "18", stroke: "#0f2430", "stroke-width": "3", "stroke-linecap": "round" }, boatGroup);
  host.appendChild(svg);
  const label = document.createElement("div");
  label.className = "windclock-name";
  host.appendChild(label);

  return (boat: Boat) => {
    const pose = windClockPose(boat);
    face.setAttribute("transform", `rotate(${-pose.boatDeg})`);
    breeze.setAttribute("transform", `translate(0 -37) rotate(${pose.boatDeg})`);
    const speed = Math.round(boat.wind) + " kn";
    if (breeze.textContent !== speed) breeze.textContent = speed;
    compass.forEach((tick, i) => {
      const angle = i * 45 - boat.heading;
      tick.setAttribute("transform", `rotate(${angle}) translate(0 -57) rotate(${-angle})`);
    });
    // Boom pivots at the mast (y = −8) and points aft; SVG rotate is clockwise, so starboard (+x) is −θ.
    boom.setAttribute("transform", `rotate(${(-pose.boomDeg).toFixed(1)} 0 -8)`);
    ideal.setAttribute("transform", `rotate(${(-pose.idealBoomDeg).toFixed(1)} 0 -8)`);
    if (label.textContent !== pose.name) label.textContent = pose.name;
    host.classList.toggle("no-go", pose.inNoGo);
  };
}

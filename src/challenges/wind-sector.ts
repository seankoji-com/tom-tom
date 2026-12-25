import { difference, radians } from "../sim/math";
import type { Boat } from "../sim/boat";
import { pointOfSail } from "../windclock";

const sectors = new Map<string, { from: number; to: number }>();
for (let deg = 0; deg <= 180; deg++) {
  const name = pointOfSail(deg);
  const bounds = sectors.get(name);
  if (bounds) bounds.to = Math.min(180, deg + 1);
  else sectors.set(name, { from: deg, to: deg + 1 });
}

/** Colour the sector the bow actually occupies, leaving the boat and boom on top. */
export function bindWindSector(host: HTMLElement) {
  const dial = host.querySelector("svg")!, face = dial.querySelector(".wind-disc")!;
  const sector = document.createElementNS(dial.namespaceURI, "path");
  sector.setAttribute("class", "active-bearing");
  const polar = dial.querySelector(".polar")!;
  const clip = polar.getAttribute("clip-path")!;
  polar.after(sector);
  const radius = Number(face.getAttribute("r"));
  const point = (deg: number) => [radius * Math.sin(radians(deg)), -radius * Math.cos(radians(deg))].join(" ");
  let last = "";
  return (boat: Boat, active: boolean) => {
    const off = difference(boat.heading, boat.from);
    const name = pointOfSail(off), side = off < 0 ? -1 : 1;
    const key = active ? name + side : "off";
    if (key === last) return;
    last = key;
    const bounds = sectors.get(name)!;
    // Head to wind and dead downwind each form a single sector across both tacks.
    const from = bounds.from === 0 ? -bounds.to : bounds.from;
    const to = bounds.to === 180 ? 360 - bounds.from : bounds.to;
    sector.setAttribute("fill", name === "No-go zone" ? "#ffab52" : "#4a86e8");
    sector.setAttribute("clip-path", name === "No-go zone" ? "none" : clip);
    sector.setAttribute("d", active ? "M0 0 L" + point(side * from) + " A" + radius + " " + radius +
      " 0 0 " + (side > 0 ? 1 : 0) + " " + point(side * to) + " Z" : "");
  };
}

import {
  capitalised, coursePoint, DEFAULT_SPRINT_LAPS, finishLine, isSprint, lapCourse, lineCentre, lineEnds, markPoint, RIVER_COURSE, roundings,
  sprintCourse, SPRINT_LAPS, startLine, type Course, type Wind,
} from "./sim/boat";
import { storageKey } from "./clubhouse/profiles";
import { bearingText, compassPoint, type Point } from "./sim/math";
import { START_HEADING, startPosition } from "./sim/helm";
import { CLUB_LAPS, LEARN_LAPS, type RaceState } from "./sim/race";
import { bestStars, RACE_STARS, starLine } from "./stars";
import "./briefing.css";

const byId = (id: string) => document.getElementById(id)!;
const panel = byId("briefing") as HTMLDialogElement;
const sprint = byId("sprint"), river = byId("river"), riverLapsButton = byId("laps");
/**
 * Two laps of the club course's four marks: the boatshed's Full river before the long course replaced it. It keeps
 * its own saved best, ghost and stars.
 */
export const RIVER_LAPS = lapCourse(LEARN_LAPS);

// The arrows point down for a northerly. Rotate their whole track by the
// wind's source bearing so their tips and motion always agree on a north-up map.
function chartWind(wind: Wind) {
  if (wind.speed <= 0) return "";
  return `<defs>
    <linearGradient id="wind-trail" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="#d7fffa" stop-opacity="0"/>
      <stop offset="1" stop-color="#d7fffa"/>
    </linearGradient>
    <path id="wisp" d="M0 -12V8 M-3.5 3.5L0 8 3.5 3.5" stroke="url(#wind-trail)"
      fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <pattern id="breeze" width="210" height="180" patternUnits="userSpaceOnUse">
      <use href="#wisp" x="19" y="20" opacity=".35"/>
      <use href="#wisp" x="93" y="40" opacity=".5"/>
      <use href="#wisp" x="157" y="16" opacity=".4"/>
      <use href="#wisp" x="52" y="74" opacity=".46"/>
      <use href="#wisp" x="127" y="93" opacity=".32"/>
      <use href="#wisp" x="188" y="70" opacity=".5"/>
      <use href="#wisp" x="24" y="146" opacity=".42"/>
      <use href="#wisp" x="83" y="126" opacity=".34"/>
      <use href="#wisp" x="169" y="153" opacity=".46"/>
    </pattern>
    <clipPath id="wind-area"><rect y="52" width="500" height="366"/></clipPath>
  </defs>
  <g clip-path="url(#wind-area)" aria-hidden="true">
    <g transform="translate(250 209) rotate(${wind.from})">
      <rect class="chart-wind" x="-330" y="-510" width="660" height="840"
        fill="url(#breeze)" style="animation-duration:${90 / wind.speed}s"/>
    </g>
  </g>`;
}

/** The sprint laps last chosen, kept in this browser. */
const lapsKey = () => storageKey("tom-tom-sprint-laps");
function savedLaps() {
  try {
    const laps = Number(localStorage.getItem(lapsKey()));
    return (SPRINT_LAPS as readonly number[]).includes(laps) ? laps : DEFAULT_SPRINT_LAPS;
  } catch { return DEFAULT_SPRINT_LAPS; }
}

/** The mark's short name for the chart: "Top" for the top mark. */
const markLabel = (name: string) => capitalised(name.split(" ")[0]);

// North up. Keep the same scale on both axes, including the angle of the start line. The chart is fitted to the
// course: the line, its marks and the boat waiting to start.
function chart(course: Course, wind: Wind, race?: RaceState) {
  const linePins = [-1, 1].map(side => coursePoint(startLine.along, side * startLine.halfWidth));
  const ownFinish = course.finish ? lineEnds(course.finish) : [];
  const fitted = [...linePins, ...ownFinish, startPosition(), ...course.marks.map(markPoint)];
  const west = Math.min(...fitted.map(p => p.x)), east = Math.max(...fitted.map(p => p.x));
  const south = Math.min(...fitted.map(p => p.z)), north = Math.max(...fitted.map(p => p.z));
  // Room above for the wind and the north arrow, and round the sides for the buoys and their names.
  const box = { left: 52, right: 448, top: 96, bottom: 368 };
  const scale = Math.min(4.8, (box.right - box.left) / (east - west), (box.bottom - box.top) / (north - south));
  const cx = (box.left + box.right) / 2 - scale * (west + east) / 2;
  const cy = (box.top + box.bottom) / 2 + scale * (south + north) / 2;
  const project = ({ x, z }: Point) => [cx + scale * x, cy - scale * z];
  // Buoys are drawn smaller on a chart of a long course, so the ones close together stay apart.
  const radius = scale >= 2.5 ? 21 : 15;
  const gate = project(lineCentre());
  const pins = linePins.map(project);
  // A course with a finish line of its own (the sprint) draws it apart from the start line.
  const finishPins = course.finish ? ownFinish.map(project) : null;
  const home = project(finishLine(course).centre);
  const marks = course.marks.map(m => project(markPoint(m)));
  const visits = Array.from({ length: roundings(course) }, (_, i) => i % marks.length);
  const order = visits.map(i => i + 1).join(" → ");
  const windLabel = `Wind from ${compassPoint(wind.from)} ${bearingText(wind.from)} · ${wind.speed} kn`;
  byId("route-order").textContent = race ? race.boat.phase === 2 ? "Next up, the finish!" :
    race.boat.phase === 0 ? "First, cross the start line." : `Next up, buoy ${visits[race.boat.leg] + 1}.`
    : `Start → ${order} → Finish`;
  const route = [gate, ...visits.map(i => marks[i]), home];
  const same = (p: number[], q: number[]) => Math.abs(p[0] - q[0]) < 1 && Math.abs(p[1] - q[1]) < 1;
  // Points along every leg, so no name is written over a dashed line or its arrow.
  const track: number[][] = [];
  const legs = route.slice(1).map(([x, y], i) => {
    const [a, b] = route[i];
    const last = i === route.length - 2;
    // A leg sailed the other way too (out to the top mark and home from it) bows out to its own right, so the
    // two tracks show apart.
    const back = route.slice(1).some(([p, q], j) => same([p, q], [a, b]) && same(route[j], [x, y]));
    const length = Math.hypot(x - a, y - b) || 1;
    const bend = back ? Math.min(40, length * 0.35) : 0;
    // Right of the direction of travel, on a chart whose y grows downward.
    const nx = -(y - b) / length, ny = (x - a) / length;
    const qx = (a + x) / 2 + nx * bend * 2, qy = (b + y) / 2 + ny * bend * 2;
    const mx = (a + x) / 2 + nx * bend, my = (b + y) / 2 + ny * bend;
    const angle = Math.atan2(y - b, x - a) * 180 / Math.PI;
    for (let t = 0; t <= 1; t += 6 / Math.max(6, length)) {
      const u = 1 - t;
      track.push([u * u * a + 2 * u * t * qx + t * t * x, u * u * b + 2 * u * t * qy + t * t * y]);
    }
    track.push([mx - 6, my], [mx + 6, my], [mx, my - 6], [mx, my + 6]);
    return `<g stroke="${last ? "#7af2c4" : "#ffc94a"}" stroke-width="3.5" fill="none" stroke-linecap="round">
      <path d="M${a} ${b} Q${qx} ${qy} ${x} ${y}" stroke-dasharray="8 9"/>
      <path transform="translate(${mx} ${my}) rotate(${angle})" d="M-6 -7 L4 0 -6 7"/>
    </g>`;
  });
  const boat = project(race?.boat ?? startPosition());
  // Each name goes beside what it names, pushed outward from the middle of the course: clear of the legs, the
  // buoys, the boat, the other names and the chart's edge.
  const middle = [0, 1].map(axis => route.reduce((sum, p) => sum + p[axis], 0) / route.length);
  const solids = [...marks.map(at => [...at, radius + 3]), ...[...pins, ...finishPins ?? []].map(at => [...at, 10]), [...boat, 20]];
  // Left, top, right, bottom of everything already written: the wind's description and the north arrow first.
  const taken: number[][] = [[14, 20, 300, 48], [438, 10, 476, 72]];
  const name = (text: string, [x, y]: number[], gap: number) => {
    const width = text.length * 11 + 6, height = 24;
    const away = Math.atan2(y - middle[1], x - middle[0]);
    let best = [x, y + gap], score = -Infinity;
    for (let k = 0; k < 48; k++) {
      const angle = (k % 16) * Math.PI / 8;
      const reach = gap - 12 + Math.floor(k / 16) * 12;
      const cx = x + Math.cos(angle) * (reach + width / 2 - 8), cy = y + Math.sin(angle) * reach;
      const l = cx - width / 2, t = cy - height / 2, r = cx + width / 2, b = cy + height / 2;
      const near = ([px, py]: number[], by: number) => px > l - by && px < r + by && py > t - by && py < b + by;
      const lines = track.filter(p => near(p, 3)).length;
      const buoys = solids.filter(s => near(s, s[2])).length;
      const words = taken.filter(o => o[0] < r && o[2] > l && o[1] < b && o[3] > t).length;
      const outside = Math.max(0, 6 - l, r - 494, 6 - t, b - 412);
      const value = Math.cos(angle - away) * 6 - reach * 0.4 - lines * 9 - buoys * 60 - words * 80 - outside * 10;
      if (value > score) { score = value; best = [cx, cy]; }
    }
    taken.push([best[0] - width / 2, best[1] - height / 2, best[0] + width / 2, best[1] + height / 2]);
    return `<text x="${best[0]}" y="${best[1] + 8}">${text}</text>`;
  };
  const names = [
    ...marks.map((at, i) => name(markLabel(course.marks[i].name), at, radius + 16)),
    name(finishPins ? "Start" : "Start / Finish", gate, 30),
    finishPins ? name("Finish", home, 30) : "",
  ];
  const offChart = boat[0] < 16 || boat[0] > 484 || boat[1] < 16 || boat[1] > 402;
  if (offChart) byId("route-order").textContent += " You’re off the map.";
  byId("chart").innerHTML = `<svg viewBox="0 0 500 418" role="img" aria-label="North up. ${windLabel}. Start, ${order}, finish.">
    <defs>
      <pattern id="grid" width="28" height="28" patternUnits="userSpaceOnUse">
        <path d="M0 28V0H28" fill="none" stroke="#9cc4ee" opacity=".1"/>
      </pattern>
    </defs>
    <rect width="500" height="418" fill="url(#grid)"/>
    ${chartWind(wind)}
    <g fill="#fffef7" text-anchor="middle">
      <text x="21" y="41" text-anchor="start" fill="#b9d3ea">${windLabel}</text>
      <path d="M456 13L447 40 456 35 465 40Z" fill="#fffef7"/><text x="456" y="68">N</text>
      ${legs.join("")}
      <path d="M${pins[0]} L${pins[1]}" stroke="#ffc94a" stroke-width="3" stroke-dasharray="6 4"/>
      ${finishPins ? `<path d="M${finishPins[0]} L${finishPins[1]}" stroke="#fffef7" stroke-width="3" stroke-dasharray="6 4"/>` : ""}
      ${[...pins, ...finishPins ?? []].map(([x,y]) => `<circle cx="${x}" cy="${y}" r="7" fill="#ffc94a" stroke="#fff" stroke-width="2.5"/>`).join("")}
      ${marks.map(([x,y], i) => `<g transform="translate(${x} ${y})">
        <circle r="${radius}" fill="#d9561f" stroke="#fff" stroke-width="3"/>
        <text y="${radius * 0.43}" font-size="${radius * 1.33}">${i+1}</text>
      </g>`).join("")}
      ${names.join("")}
      <g visibility="${offChart ? "hidden" : "visible"}" transform="translate(${boat}) rotate(${race?.boat.heading ?? START_HEADING})" stroke="#06192c" stroke-width="2">
        <path d="M0 -23Q16 -4 9 16H-9Q-16 -4 0 -23Z"/><path d="M0 -11L6 11H-4Z" fill="#32a7d3"/>
      </g>
    </g>
  </svg>`;
}

export function brief(wind: Wind, club: boolean, start?: (course: Course) => void, race?: RaceState) {
  // A club race sails the club course; the boatshed offers the sprint, sailed one to three times round, and the
  // long course up the river and back.
  const full = club ? lapCourse(CLUB_LAPS) : RIVER_COURSE;
  let laps = savedLaps();
  let course = race?.boat.course ?? (club ? full : sprintCourse(laps));
  const lapButtons = [...byId("lap-choice").querySelectorAll<HTMLButtonElement>("button")];
  // The most skill stars earned on each course so far: a reason to sail it again.
  function label(button: HTMLElement, name: string, route: Course) {
    const earned = bestStars(route, club);
    const stars = document.createElement("small");
    stars.textContent = starLine(earned);
    stars.setAttribute("aria-hidden", "true");
    button.replaceChildren(name, stars);
    button.setAttribute("aria-label", `${name}, best ${earned} of ${RACE_STARS} skill stars`);
  }
  function choose(next: Course) {
    course = next;
    const short = isSprint(next);
    sprint.setAttribute("aria-pressed", String(short));
    river.setAttribute("aria-pressed", String(next === full));
    riverLapsButton.setAttribute("aria-pressed", String(!short && next !== full));
    byId("lap-choice").hidden = !!race || club || !short;
    for (const button of lapButtons) button.setAttribute("aria-pressed", String(Number(button.dataset.laps) === laps));
    label(sprint, "Sprint", sprintCourse(laps));
    chart(next, wind, race);
  }
  byId("brief-title").textContent = race ? "Course map" : club ? "Club briefing" : "Boatshed briefing";
  byId("start-tip").hidden = !!race;
  byId("assist").parentElement!.hidden = !!race;
  byId("assist-note").hidden = !!race;
  byId("course-choice").hidden = !!race || club;
  label(river, "Full river", full);
  label(riverLapsButton, "River laps", RIVER_LAPS);
  sprint.onclick = () => choose(sprintCourse(laps));
  river.onclick = () => choose(full);
  riverLapsButton.onclick = () => choose(RIVER_LAPS);
  for (const button of lapButtons) {
    button.onclick = () => {
      laps = Number(button.dataset.laps);
      try { localStorage.setItem(lapsKey(), String(laps)); } catch { /* This visit only. */ }
      choose(sprintCourse(laps));
    };
  }
  choose(course);
  const go = byId("brief-start");
  go.textContent = race ? "Back to pause" : "Start race";
  go.onclick = () => { panel.close(); start?.(course); };
  byId("brief-back").hidden = !!race;
  byId("brief-back").onclick = () => panel.close();
  panel.onkeydown = e => e.stopPropagation();
  panel.showModal();
}

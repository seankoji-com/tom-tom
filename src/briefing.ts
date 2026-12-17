import { coursePoint, finishLine, lapCourse, lineCentre, lineEnds, markPoint, roundings, SPRINT, startLine, waitingHeading, waitingPosition, type Course, type Wind } from "./sim/boat";
import { bearingText, compassPoint, type Point } from "./sim/math";
import { CLUB_LAPS, LEARN_LAPS, type RaceState } from "./sim/race";
import { bestStars, RACE_STARS, starLine } from "./stars";
import "./briefing.css";

const byId = (id: string) => document.getElementById(id)!;
const panel = byId("briefing") as HTMLDialogElement;
const sprint = byId("sprint"), river = byId("river");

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

// North up. Keep the same scale on both axes, including the angle of the start line.
function chart(course: Course, wind: Wind, race?: RaceState) {
  const short = course === SPRINT;
  const project = ({ x, z }: Point) => short ? [48 + 4.8 * x, 132 - 4.8 * z] : [140 + 3.03 * x, 151 - 3.03 * z];
  const gate = project(lineCentre());
  const pins = [-1, 1].map(side => project(coursePoint(startLine.along, side * startLine.halfWidth)));
  // A course with a finish line of its own (the sprint) draws it apart from the start line.
  const finishPins = course.finish ? lineEnds(course.finish).map(project) : null;
  const home = project(finishLine(course).centre);
  const marks = course.marks.map(m => project(markPoint(m)));
  const visits = Array.from({ length: roundings(course) }, (_, i) => i % marks.length);
  const order = visits.map(i => i + 1).join(" → ");
  const windLabel = `Wind from ${compassPoint(wind.from)} ${bearingText(wind.from)} · ${wind.speed} kn`;
  byId("route-order").textContent = race ? race.boat.phase === 2 ? "Next up, the finish!" :
    race.boat.phase === 0 ? "First, cross the start line." : `Next up, buoy ${visits[race.boat.leg] + 1}.`
    : `Start → ${order} → Finish`;
  const route = [gate, ...visits.map(i => marks[i]), home];
  const legs = route.slice(1).map(([x, y], i) => {
    const [a, b] = route[i];
    // Separate the outward and homeward tracks on the full course.
    const last = i === route.length - 2;
    const bend = !short && last ? 39 : 0;
    const beat = !short && i === 4;
    const mx = beat ? 86 : (a + x) / 2, my = beat ? 78 : (b + y) / 2 + bend;
    const angle = beat ? 5 : Math.atan2(y - b, x - a) * 180 / Math.PI;
    return `<g stroke="${last ? "#89f5cd" : "#ffdf55"}" stroke-width="5" fill="none" stroke-linecap="round">
      <path d="M${a} ${b} ${beat ? "L86 78 L" : `Q${mx} ${my + bend}`} ${x} ${y}" stroke-dasharray="9 10"/>
      <path transform="translate(${mx} ${my}) rotate(${angle})" d="M-7 -9 L5 0 -7 9"/>
    </g>`;
  });
  const boat = project(race?.boat ?? waitingPosition());
  const offChart = boat[0] < 16 || boat[0] > 484 || boat[1] < 16 || boat[1] > 402;
  if (offChart) byId("route-order").textContent += " You’re off the map.";
  byId("chart").innerHTML = `<svg viewBox="0 0 500 418" role="img" aria-label="North up. ${windLabel}. Start, ${order}, finish.">
    <defs>
      <pattern id="grid" width="28" height="28" patternUnits="userSpaceOnUse">
        <path d="M0 28V0H28" fill="none" stroke="#a2eddf" opacity=".14"/>
      </pattern>
    </defs>
    <rect width="500" height="418" fill="url(#grid)"/>
    ${chartWind(wind)}
    <g fill="#fffef7" text-anchor="middle">
      <text x="21" y="41" text-anchor="start" fill="#89f5cd">${windLabel}</text>
      <path d="M456 13L445 45 456 39 467 45Z" fill="#fffef7"/><text x="456" y="68">N</text>
      ${legs.join("")}
      <path d="M${pins[0]} L${pins[1]}" stroke="#ffdf55" stroke-width="4" stroke-dasharray="6 4"/>
      ${finishPins ? `<path d="M${finishPins[0]} L${finishPins[1]}" stroke="#fffef7" stroke-width="4" stroke-dasharray="6 4"/>` : ""}
      ${[...pins, ...finishPins ?? []].map(([x,y]) => `<circle cx="${x}" cy="${y}" r="8" fill="#ffdf55" stroke="#fff" stroke-width="3"/>`).join("")}
      <text x="${gate[0]}" y="${gate[1]+(short ? -50 : 65)}">${finishPins ? "Start" : "Start / Finish"}</text>
      ${finishPins ? `<text x="${home[0] - 28}" y="${home[1] + 50}">Finish</text>` : ""}
      ${marks.map(([x,y], i) => `<g transform="translate(${x} ${y})">
        <circle r="21" fill="#e54d15" stroke="#fff" stroke-width="4"/>
        <text y="9" font-size="28">${i+1}</text>
        <text x="${i === 1 ? 36 : 0}" y="${i === 0 ? -32 : i === 2 ? 46 : i === 3 ? 49 : -31}">${["Top", "Reach", "Bottom", "Wing"][i]}</text>
      </g>`).join("")}
      <g visibility="${offChart ? "hidden" : "visible"}" transform="translate(${boat}) rotate(${race?.boat.heading ?? waitingHeading})" stroke="#063b48" stroke-width="2">
        <path d="M0 -23Q16 -4 9 16H-9Q-16 -4 0 -23Z"/><path d="M0 -11L6 11H-4Z" fill="#32a7d3"/>
      </g>
    </g>
  </svg>`;
}

export function brief(wind: Wind, club: boolean, start?: (course: Course) => void, race?: RaceState) {
  const full = lapCourse(club ? CLUB_LAPS : LEARN_LAPS);
  let course = race?.boat.course ?? (club ? full : SPRINT);
  function choose(next: Course) {
    course = next;
    sprint.setAttribute("aria-pressed", String(next === SPRINT));
    river.setAttribute("aria-pressed", String(next !== SPRINT));
    chart(next, wind, race);
  }
  byId("brief-title").textContent = race ? "Course map" : club ? "Club briefing" : "Boatshed briefing";
  byId("start-tip").hidden = !!race;
  byId("assist").parentElement!.hidden = !!race;
  byId("assist-note").hidden = !!race;
  byId("course-choice").hidden = !!race || club;
  // The most skill stars earned on each course so far: a reason to sail it again.
  for (const [button, name, route] of [[sprint, "Sprint", SPRINT], [river, "Full river", full]] as const) {
    const earned = bestStars(route, club);
    const stars = document.createElement("small");
    stars.textContent = starLine(earned);
    stars.setAttribute("aria-hidden", "true");
    button.replaceChildren(name, stars);
    button.setAttribute("aria-label", `${name}, best ${earned} of ${RACE_STARS} skill stars`);
  }
  sprint.onclick = () => choose(SPRINT);
  river.onclick = () => choose(full);
  choose(course);
  const go = byId("brief-start");
  go.textContent = race ? "Back to pause" : "Start race";
  go.onclick = () => { panel.close(); start?.(course); };
  byId("brief-back").hidden = !!race;
  byId("brief-back").onclick = () => panel.close();
  panel.onkeydown = e => e.stopPropagation();
  panel.showModal();
}

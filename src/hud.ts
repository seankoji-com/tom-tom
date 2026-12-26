import { drawMinimap } from "./minimap";
// Heads-up display. Text and coaching tips are ported from the prototype's syncHud().
import { controlNames } from "./input";
import { gybing, tacking, trimBand, wayOut } from "./coach/manoeuvre";
import { dirtyAirLine } from "./coach/rules";
import { courseHeading, courseMark, coursePosition, fromLine, markReminder, roundings, startLine, type Boat } from "./sim/boat";
import { bearingTo, bearingText, compassPoint, difference } from "./sim/math";
import { raceGuide, sailingHeading } from "./sim/pilot";
import { CLEAN_ANGLE, washTurn, wreckDuration } from "./sim/wash";
import { boatName, localSpeedScale, playerSeats, racePlace, type RaceState } from "./sim/race";
import { lineSides, velocity } from "./sim/rules";
import { gybeRuleFor, gybeSheetLimit, onRun } from "./sim/gybe";
import { seriesStandings, SERIES_WINDS } from "./sim/series";
import type { SkillStar } from "./replay/moments";
import { starLine } from "./stars";
import { createWindClock, pointOfSail } from "./windclock";
import type { ChallengeRun } from "./challenges/runner";
import { lessonPrompt, lessonSteps } from "./challenges/first";
import { bindWindSector } from "./challenges/wind-sector";
import { WIND_RANGE } from "./challenges/wind-lab";
import { dragShare } from "./challenges/balance";

const byId = (id: string) => document.getElementById(id)!;

let windClock: ReturnType<typeof createWindClock> | null = null;
let windSector: ReturnType<typeof bindWindSector> | undefined;
const feelKey = "tom-tom-feel-mode";
const keysKey = "tom-tom-keys-known";
/** The sailor has sailed with the key hints before, so they stay out of the way until asked for. */
let keysKnown = false;
try { keysKnown = localStorage.getItem(keysKey) === "1"; } catch { /* storage unavailable */ }

/** Twenty seconds of racing is enough to have met the helm. */
function learnKeys(state: RaceState, racing: boolean) {
  if (!keysKnown && racing && state.countdown <= 0 && state.boat.time > 20) {
    keysKnown = true;
    try { localStorage.setItem(keysKey, "1"); } catch { /* This visit only. */ }
  }
  document.body.classList.toggle("keys-known", keysKnown && racing);
}

/**
 * Feel mode hides the wind instruments (wind clock and bearing) so the sailor reads the
 * wind from the water, the sail, the telltales and the sound instead. H or the button toggles it.
 */
export function bindFeelMode() {
  const button = byId("feel-toggle");
  const apply = (on: boolean) => {
    document.body.classList.toggle("feel", on);
    button.setAttribute("aria-pressed", String(on));
    button.textContent = controlNames(on ? "Instruments (H)" : "Feel mode (H)");
    button.title = on ? "Show the wind instruments again (H)" : "Hide instruments and sail by feel (H)";
  };
  let on = false, chosen = false;
  try {
    const saved = localStorage.getItem(feelKey);
    chosen = saved === "true" || saved === "false";
    on = saved === "true";
  } catch {
    /* storage unavailable */
  }
  apply(on);
  const toggle = () => {
    chosen = true;
    for (const id of ["windclock", "bearing"]) byId(id).style.opacity = "1";
    on = !on;
    apply(on);
    try {
      localStorage.setItem(feelKey, String(on));
    } catch {
      /* storage unavailable */
    }
  };
  button.addEventListener("click", () => {
    toggle();
    button.blur();
  });
  window.addEventListener("keydown", (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
    if (event.key.toLowerCase() === "h") toggle();
  });
  return (stars: number) => {
    if (!chosen) { on = stars >= 12; apply(on); }
    for (const id of ["windclock", "bearing"])
      byId(id).style.opacity = !chosen && stars >= 6 ? "0.78" : "1";
  };
}

function setText(element: HTMLElement, value: string) {
  if (element.textContent !== value) element.textContent = value;
}

export function fmtTime(time: number) {
  const value = Math.floor(time);
  return Math.floor(value / 60) + ":" + String(value % 60).padStart(2, "0");
}

/** Degrees she swings in about half a second at full rudder. */
const TURN_AHEAD = 16;

function startTip({ boat, countdown, assistance, physics }: RaceState) {
  const gap = -lineSides(boat).mostForward;
  const { along, across } = coursePosition(velocity(boat));
  const turn = difference(courseHeading, boat.heading);
  if (gap < 0) return "Over the line! Come back before the horn.";
  if (countdown > 14 && turn > 75) return "Stay beside the line. Get ready to turn right at 14 seconds.";
  // Allow about half a second to react: by hand, ask for a turn only while the bow will still be short of the
  // course then.
  // A little past it, toward the wind, is left alone, or the sailor would zigzag chasing it.
  // A settling turn stops itself on the course, so it needs no warning.
  const soon = boat.settling ? turn : turn - boat.steer * TURN_AHEAD;
  // Nor is one asked for once she is on her way between the buoys and will be there for the horn. Further out she wants
  // some time in hand, as she slows on the way, and a straighter course gains it: but a little of it, not a held key.
  const arrival = along > .2 ? gap / along : Infinity;
  const crossing = along > .2 ? coursePosition(boat).across + across * arrival : Infinity;
  const between = Math.abs(crossing) < startLine.halfWidth - 1 && Math.abs(turn) < 35;
  const lined = between && arrival < (countdown < 6 ? countdown + 1.5 : countdown - 1);
  if (turn > 11 && soon > 7 && !lined) return between && turn < 18 ? "Steer right a little to reach the line sooner." : "Hold → to turn towards the yellow line.";
  if (turn < -10 && soon < -10 && !lined) return between && turn > -18 ? "Steer left a little to reach the line sooner." : "Hold ← to turn towards the yellow line.";
  if (Math.abs(boat.steer) > .08) return assistance ? "Let go to straighten. Aim between the yellow buoys." : "Tap Space to centre the rudder. Aim between the yellow buoys.";
  if (along > .2) {
    if (Math.abs(crossing) > startLine.halfWidth) return crossing > 0
      ? "Steer left to get between the buoys." : "Steer right to get between the buoys.";
    if (arrival < countdown - .6) return assistance === "fun" || gybing({ boat, assistance, physics }) ? "Too soon! Turn along the line." : "Too soon! Ease the sail to slow down.";
    if (arrival <= countdown + 1) return "Good timing! Hold your course for the horn.";
  }
  return assistance !== "fun" && boat.trimState === "flapping" ? "Sheet in to build speed for the start." : "Build speed. Cross as the horn sounds!";
}

/**
 * Downwind (on a run, src/sim/gybe.ts onRun) with the sheet out, any gybe would slam the boom across. Said for as long as that
 * lasts, so there is time to sheet in before turning. Easy's crew has the sheet, so it is never said there.
 */
export function gybeWarning({ mode, assistance, physics, boat }: RaceState) {
  return mode === "sailing" && !boat.finished && !boat.wreck && boat.recover <= 0 &&
    onRun(boat.heading, boat.from) && boat.sheet > gybeSheetLimit(gybeRuleFor(physics, assistance, false))
    // Easy's crew has the sheet (rule `never`); before physics 4 they let it out, so there is nothing to say.
    && assistance !== "fun"
    ? "Sailing downwind with the sheet out. If you gybe, sheet in first so the boom can't slam across." : "";
}

export function coachingTip(state: RaceState, coachLine = "") {
  const { boat } = state;
  if (state.mode !== "sailing") return "";
  if (boat.wreck?.kind === "RiverCat") {
    const age = (state.tick - boat.wreck.tick) / 60;
    if (age >= 8) return "Everyone’s safely aboard the club RIB!";
    if (age >= 5.5) return "Climbing aboard the club RIB…";
    if (age >= 2.2) return "The club RIB is on its way!";
  }
  if (boat.wreck) return state.announcementTime > 0 && state.announcement.startsWith("CRASH!") ? state.announcement
    : "Wrecked! The rest of the fleet sails on.";
  if (boat.finished) {
    const left = state.rivals.filter(r => !r.finished).length;
    return `Finished in ${fmtTime(boat.finishTime!)}! ${left} ${left === 1 ? "boat" : "boats"} still racing.`;
  }
  if (state.announcementTime > 0 && state.announcement.startsWith("Crash gybe!")) return state.announcement;
  if (state.sailors[0].recalled) return "Over early! Get your whole boat behind the line, then cross between the marks.";
  if (state.countdown > 0 && lineSides(boat).mostForward > 0) return startTip(state);
  if (state.announcementTime > 0 && state.announcement.startsWith("Started!") && state.startTime !== null) {
    const score = state.startTime <= 1 ? "Nice start!" : "Started!";
    return `${score} ${state.startTime.toFixed(1)} s after the horn. Aim for buoy 1.`;
  }
  if (state.startMode === "club") {
    const { penalty } = state.sailors[0];
    if (state.announcementTime > 0 && state.announcement.startsWith("Protest!")) return state.announcement;
    if (penalty) {
      if (!penalty.cleared) return "Sail clear of the other boats, then make a full penalty turn.";
      const remaining = Math.ceil(360 - Math.abs(penalty.degrees));
      const turn = penalty.direction === 0 ? "Steer either way for a full turn." :
        "Keep turning to " + (penalty.direction < 0 ? "port" : "starboard") + ". " + remaining + "° to go.";
      return "Penalty turn. " + turn;
    }
    if (state.announcementTime > 0) return state.announcement;
  }
  if (state.countdown > 0) return startTip(state);
  if (boat.phase === 2 && !boat.recover) {
    if (boat.course.finish ? fromLine(boat.course.finish, boat).past >= 0 : coursePosition(boat).along <= startLine.along)
      return "Go back across the line. Turn round and finish between the yellow buoys.";
    if (raceGuide(state).line === "Return") return "Keep going until you have room to turn round.";
  }
  if (state.announcementTime > 0) return state.announcement;
  if (boat.phase === 0 && raceGuide(state).line === "Return")
    return "Come back behind the yellow buoys, then cross the start line.";
  if (boat.phase === 1 && !boat.recover) {
    const mark = courseMark(boat);
    const first = boat.course.marks[0];
    const { along, across } = coursePosition(boat);
    if (mark !== first && Math.abs(along - startLine.along) < 6 && Math.abs(across) < startLine.halfWidth + 4)
      return `Keep going! Round the ${mark.name} before finishing.`;
    if (mark === first && along < startLine.along && boat.leg === 0)
      return `Round the ${first.name} first. Keep the orange buoy on your right.`;
  }
  const { pass, washFeedback } = state;
  // Half way through a tack or a gybe that comes first: how the last wave was crossed can wait, or be let go.
  const gybe = gybing(state);
  if (gybe) return gybe === "hold" ? "Gybing! Hold the sheet in until the boom is across." : gybeWarning(state);
  if (!boat.recover && tacking(boat)) return "Keep turning until the sail fills.";
  if (!boat.recover && washFeedback && boat.time < washFeedback.until)
    return washFeedback.clean ? "Nice crossing! Bow first, less wobble." : "Next time, point your bow straight into the waves.";
  if (pass && !pass.seen && !boat.recover && pass.age > 2.5 && pass.age < (pass.kind === "RiverCat" ? 14 : 12)) {
    if (pass.kind === "RiverCat" && pass.age < 6) return "RiverCat ferry! Can you spot its two hulls?";
    const turn = washTurn(pass, boat);
    if (Math.abs(turn) <= CLEAN_ANGLE) return "Bow lined up! Centre the rudder and ride the waves.";
    if (Math.abs(turn) < 60) return `${pass.kind} wash! Steer a little ${turn < 0 ? "left" : "right"} into the waves.`;
    if (pass.age < 8) return `${pass.kind} ahead! Cross the white waves bow first.`;
  }
  return markReminder(boat) || gybeWarning(state) || coachLine || dirtyAirLine(state);
}

/** Share of the breeze a sail upwind has to take before the sailor is told. */
const DIRTY_AIR = 0.12;
/** And how far from the steady breeze a patch has to be. */
const GUSTY = 0.12;
/**
 * What the breeze at the boat is doing, for the note under the wind clock: another boat's lee before a gust or a lull,
 * as that is the one the sailor can sail out of. Null in a steady breeze and where there is nothing to be done.
 */
export function windNote({ mode, boat, rivals, countdown }: RaceState, gust: number): { kind: "dirty" | "gust" | "lull"; text: string } | null {
  if (mode !== "sailing" || countdown > 0 || boat.finished || boat.recover > 0 || boat.wreck) return null;
  const taken = 0.55 * boat.windShadow;
  if (taken >= DIRTY_AIR) {
    const rival = boat.shadowedBy === null ? undefined : rivals[boat.shadowedBy - 1];
    return { kind: "dirty", text: `Dirty air · ${rival ? boatName(rival) + " · " : ""}−${Math.round(100 * taken)}%` };
  }
  if (gust >= 1 + GUSTY) return { kind: "gust", text: "Gust · more wind" };
  if (gust <= 1 - GUSTY) return { kind: "lull", text: "Lull · less wind" };
  return null;
}

/** What a sailor racing on her own is told on rounding a mark, for the race's own words; any other tip as it is. */
export function roundedTip(state: RaceState, tip: string) {
  const { boat } = state;
  // Nobody is told to ease while she gybes: the sheet is wanted in until the boom is across.
  const steerOnly = state.assistance === "fun" || !!gybing(state);
  const rounded = /^(Top|Reach|Bottom|Wing|South|Upriver|North) mark rounded\. (Lap (\d))?/.exec(tip);
  if (rounded?.[1] === "South") return "South mark rounded! Reach up the river to buoy 5.";
  if (rounded?.[1] === "Upriver") return "Upriver mark rounded! Beat back across to buoy 6.";
  if (rounded?.[1] === "North") return "North mark rounded! Fast reach down the river to buoy 1.";
  if (rounded?.[1] === "Bottom" && courseMark(boat).name === "south mark") return "Bottom mark rounded! Head up the river to buoy 4.";
  if (rounded?.[2]) return roundings(boat.course) - boat.leg === 1 ? "One turn left! Tack back up to buoy 1."
    : `Lap ${rounded[3]}! Tack back up to buoy 1.`;
  if (rounded?.[1] === "Top") return steerOnly ? "Top mark rounded! Turn towards 2." : "Top mark rounded! Ease the sail as you turn towards 2.";
  if (rounded?.[1] === "Reach") return steerOnly ? "Reach mark rounded! Steer towards 3." : "Reach mark rounded! Ease the sheet on the way to 3.";
  if (rounded?.[1] === "Bottom") return "Bottom mark rounded! Reach across to 4.";
  if (tip.startsWith("Mark rounded")) return "Last turn! Finish between the yellow buoys.";
  return tip;
}

export interface HudExtras {
  /** Current coach callout, shown when no race announcement is active. */
  coachLine?: string;
  /** Club-series races already completed, for the Start/Resume button. */
  savedRaces?: number;
  challenge?: ChallengeRun | null;
  practice?: boolean;
  /** The finish card's skill stars, top speed and one tip, once the race is over. */
  debrief?: Debrief;
}

export interface Debrief {
  stars: SkillStar[];
  topSpeed?: number;
  tip?: string;
  /** The most stars earned on this course in this browser, this race included. */
  bestStars?: number;
}

/**
 * Says the capsize as a coach would: how a dinghy is righted, then how to stay up next time. The boat rights
 * herself here, so the first line describes what the sailor is doing and never asks for a key that does nothing.
 */
function capsizeTip(tip: string) {
  if (tip.includes(" capsized.")) return "Capsized! Hang on. Your sailor is pulling on the centreboard to right her.";
  if (tip.startsWith("Back afloat.")) return "Back up! Steer a steady course as you pick up speed.";
  return tip;
}

/** The last seconds before the horn as big numerals, then GO! as the fleet starts. Empty the rest of the time. */
export function countdownText(state: RaceState) {
  if (state.mode !== "sailing") return "";
  // Run down by a powerboat: said as big as the start.
  if (state.boat.wreck) return (state.tick - state.boat.wreck.tick) / 60 < 2.2 ? "CRASH!" : "";
  if (state.boat.markHitTime !== undefined && state.boat.time - state.boat.markHitTime < 2 &&
      markReminder(state.boat)) return "MARK HIT!";
  if (state.countdown > 0) return state.countdown <= 5 ? String(Math.ceil(state.countdown)) : "";
  // The race clock restarts at the horn. A boat called back for starting early is told that instead.
  return state.boat.time < 1.2 && !state.boat.finished && !state.sailors[0].recalled ? "GO!" : "";
}

/** The leg Tom Tom is on: the start line, the next mark and the lap, or the finish. */
export function legText(boat: Boat) {
  if (boat.phase === 0) return "Start line";
  if (boat.phase === 2) return "Finish line";
  const mark = courseMark(boat);
  const name = mark.name[0].toUpperCase() + mark.name.slice(1);
  if (boat.course.marks.length === 1) return "Round " + mark.name;
  const number = boat.leg % boat.course.marks.length + 1;
  return `${number} · ${name}`;
}

/**
 * Turns the wind clock's dial and compass rim with the boat every frame. The rest of the HUD refreshes a few
 * times a second (syncHud), which looks fine for numbers but makes a turning dial step.
 */
export function spinHud(state: RaceState) {
  windClock?.spin(state.boat);
}

export function syncHud(
  state: RaceState, best: number | null, { coachLine = "", savedRaces = 0, challenge, practice, debrief }: HudExtras = {},
) {
  const { boat } = state;
  // The sheet gauge already says which way to move the sheet, so the coach's telltale version of it stays off screen.
  if (/Ease the sheet|Sheet on a touch/.test(coachLine)) coachLine = "";
  const club = state.startMode === "club";
  const lesson = challenge?.lesson;
  const coached = challenge?.coached ? challenge : undefined;
  const steps = coached?.course.steps ?? [];
  drawMinimap(byId("minimap") as HTMLCanvasElement, state, !challenge);
  learnKeys(state, !challenge && state.mode === "sailing");
  const prestart = !challenge && state.countdown > 0;
  byId("top").toggleAttribute("data-prestart", prestart);
  setText(byId("clock-label"), prestart ? "Starts in" : "Time");
  setText(byId("stage-label"), lesson ? "First sail" : coached ? coached.challenge.title : challenge ? "Skill" : boat.phase === 1 ? `Turn ${boat.leg + 1} of ${roundings(boat.course)}` : "Leg");
  setText(byId("place-label"), lesson || coached ? "Step" : challenge ? "Collected" : "Place");
  setText(byId("race-stage"), lesson ? lessonSteps[challenge.index] ?? "Ready!" : coached ? coached.stepInfo?.name ?? "Done!"
    : challenge ? challenge.challenge.skill : boat.wreck ? "Wrecked" : boat.finished ? "Finished" : prestart ? "Pre-start" : legText(boat));
  // Four boats in a learn race, six in a club race.
  const fleet = state.rivals.length + 1;
  setText(byId("race-place"), lesson ? Math.min(3, challenge.index + 1) + "/3" : coached ? Math.min(steps.length, coached.index + 1) + "/" + steps.length
    : challenge ? challenge.index + "/" + challenge.course.targets.length
      : state.countdown > 0 ? fleet + " boats" : (state.mode === "finished" && !boat.finished) || boat.wreck
        ? "DNF" : racePlace(state) + "/" + fleet);
  setText(byId("clock"), lesson || coached ? "" : fmtTime(challenge ? Math.ceil(challenge.challenge.seconds - state.tick / 60) :
    prestart ? Math.ceil(state.countdown) : boat.finishTime ?? boat.time));
  setText(byId("race-mode"), savedRaces > 0 && savedRaces < SERIES_WINDS.length
    ? "Resume club series" : "Start club series");
  byId("start-flags").hidden = !Object.values(state.flags).some(Boolean);
  byId("class-flag").hidden = !state.flags.class;
  // Easy sails two-up, under the 2-up Sabot class flag.
  const twoUp = state.assistance === "fun";
  byId("class-flag").classList.toggle("two-up", twoUp);
  setText(byId("class-flag-name"), twoUp ? "Sabot 2-up flag" : "Sabot 1-up flag");
  byId("p-flag").hidden = !state.flags.preparatory;
  byId("x-flag").hidden = !state.flags.recall;
  setText(byId("speed"), (boat.speed * 1.944).toFixed(1));
  const windDescription = "Wind from " + compassPoint(boat.from) + " " + bearingText(boat.from)
    + " · " + Math.round(boat.wind) + " kn · " + pointOfSail(difference(boat.heading, boat.from));
  setText(byId("tack"), (boat.tack === "port" ? "Port" : "Starboard") + " tack");
  byId("rudder-mark").style.left = (50 + boat.steer * 46).toFixed(1) + "%";
  document.body.classList.toggle("auto-balance", !!state.assistance);
  document.body.classList.toggle("crew-trim", state.assistance === "fun");
  // Through a gybe the sheet is held in for the boom, not trimmed for speed: the gold band and the words say so.
  const gybe = gybing(state);
  const { start, end } = trimBand(state);
  const band = byId("good-trim");
  band.style.top = start * 100 + "%";
  band.style.height = (end - start) * 100 + "%";
  band.parentElement!.classList.toggle("into-wind", boat.trimState === "into wind");
  byId("sheet-mark").style.top = boat.sheet * 100 + "%";
  // Coached steps give their own instructions (a tack sails into the wind on purpose), so say only what the sail is doing.
  const feel = gybe ? (gybe === "hold" ? "Gybing · Hold it in" : "Gybing · Sheet in ↑") : (coached || prestart || state.assistance === "fun"
    ? { drawing: "Drawing", tight: "Sail too tight", flapping: "Sail flapping", "into wind": "Sail luffing · no drive" }
    : { drawing: "Drawing", tight: "Too tight · Ease ↓", flapping: "Luffing · Sheet in ↑", "into wind": "No drive" })[boat.trimState];
  setText(byId("sheet-feel"), feel);
  setText(byId("board"), boat.boardRaised ? "Board up" : "Board down");
  const boardPad = document.querySelector<HTMLElement>('#pads-weight [data-action="board"]');
  if (boardPad && boardPad.getAttribute("aria-pressed") !== String(boat.boardRaised)) {
    boardPad.setAttribute("aria-pressed", String(boat.boardRaised));
    boardPad.textContent = boat.boardRaised ? "Board up" : "Board";
  }
  windClock ??= createWindClock(byId("windclock"));
  // Recover the gust at the last physics step from the displayed local breeze.
  const gust = state.gusts && state.wind.speed > 0 ? boat.wind / (state.wind.speed * (1 - .55 * boat.windShadow)) : 1;
  const scale = state.wind.responsive ? 1 : localSpeedScale(gust, boat.windShadow);
  const ratio = windClock(boat, state.wind.responsive, scale, windDescription, challenge?.seats() ?? playerSeats(state), state.assistance,
    state.mode === "sailing" && state.countdown > 0 && !challenge ? courseHeading : wayOut(boat) ?? undefined,
    !!state.gusts || boat.windShadow > 0.05, gybe);
  const air = windNote(state, gust);
  const note = byId("wind-note");
  if (note.dataset.air !== (air?.kind ?? "")) note.dataset.air = air?.kind ?? "";
  if (air) setText(note, air.text);
  byId("needle").setAttribute("transform", `rotate(${ratio*160-80} 32 31)`);
  byId("speed-card").classList.toggle("full-speed", ratio === 1);
  windSector ??= bindWindSector(byId("windclock"));
  windSector(boat, true);
  const bearing = byId("bearing");
  document.body.classList.toggle("prestart", prestart);
  if (lesson || (coached && !coached.goal)) setText(bearing, "");
  else if (boat.wreck && state.mode === "sailing" && (state.tick - boat.wreck.tick) / 60 < wreckDuration(boat)) setText(bearing, "Race over");
  else if (boat.finished) setText(bearing, state.mode === "sailing" ? "Fast-forwarding the fleet" : "Race complete");
  else if (challenge && !challenge.goal) setText(bearing, "Hold your reach");
  else if (prestart) {
    const gap = -lineSides(boat).mostForward;
    const closing = coursePosition(velocity(boat)).along;
    const eta = closing > .25 && gap >= 0 ? ` · ~${(gap / closing).toFixed(1)} s` : "";
    setText(bearing, gap < 0 ? "Over line" : `${gap.toFixed(1)} m to line${eta}`);
  }
  else {
    const point = challenge?.goal ?? raceGuide(state).target;
    const target = bearingTo(boat.x, boat.z, point);
    // Head to wind the way out comes first, the same way the wind clock says; the course again once the sail fills.
    const out = challenge ? null : wayOut(boat);
    const aim = out ?? (challenge || club || boat.phase === 0 ? target : sailingHeading(boat, point));
    const delta = difference(aim, boat.heading);
    const turn = Math.abs(delta) <= 5 ? Math.abs(boat.steer) > 0.08 ? "Centre the rudder" : "Straight ahead"
      : delta < 0 ? "← Left · port" : "Right · starboard →";
    const metres = Math.ceil(Math.hypot(boat.x - point.x, boat.z - point.z));
    const marked = !challenge && boat.phase !== 0 && document.getElementById("target-tag")?.hidden === false;
    if (gybe && !challenge && Math.abs(boat.steer) > 0.15) setText(bearing, boat.steer < 0 ? "← Keep turning · port" : "Keep turning · starboard →");
    else setText(bearing, [out !== null && Math.abs(delta) > 5 && Math.abs(boat.steer) > 0.15 ? turn.replace("Left", "Keep turning").replace("Right", "Keep turning") : turn,
      out !== null ? "Fill the sail" : aim !== target ? "Sail upwind" : marked ? "" : metres + " m", club ? bearingText(target) : ""]
      .filter(Boolean).join(" · "));
  }
  const prompt = lesson ? lessonPrompt(challenge.index, boat) : undefined;
  // Coached lessons: a recent checkpoint line, else a warning, else the coach's instruction (guided) or the step name.
  const coachTip = () => {
    const c = coached!, guided = c.options.guided;
    // A waiting checkpoint freezes the tick, so show its instruction after the line that led to it.
    if (c.waiting && c.stars === null) {
      // Always name the action being waited for; a warning or the line that led here goes in front of it.
      const before = c.course.hint(c.index) || (state.tick < c.lineUntil ? c.line : "");
      const instruction = c.stepInfo?.line ?? "";
      return before && before !== instruction ? before + " " + instruction : instruction;
    }
    // An open question has the screen to itself. The clock is held while it's open, so the last line comes back
    // once it's answered or skipped.
    if (c.question && c.stars === null) return "";
    if (state.tick < c.lineUntil || c.stars !== null) return c.line;
    return c.course.hint(c.index) || (guided ? c.stepInfo?.line ?? "" : "Next: " + (c.stepInfo?.name ?? ""));
  };
  let tip = prompt?.line ?? (coached ? coachTip() : challenge ? (state.tick < challenge.lineUntil || challenge.stars === 0 ? challenge.line :
    challenge.stars ? "" : challenge.course.hint(challenge.index)) : coachingTip(state, coachLine));
  const startKey = prestart && tip.startsWith("Hold →") ? "ArrowRight" : prestart && tip.startsWith("Hold ←") ? "ArrowLeft" : prestart && (tip.startsWith("Tap Space") || tip.startsWith("Tap C")) ? "c" : "";
  const key = prompt?.key ?? (coached?.options.guided && coached.stars === null ? coached.stepInfo?.key ?? "" : startKey);
  if (byId("controls").dataset.lit !== key) {
    byId("controls").dataset.lit = key;
    const symbol = ({ ArrowRight: "→", ArrowLeft: "←", ArrowDown: "↓", ArrowUp: "↑", c: "Space" } as Record<string,string>)[key] ?? key.toUpperCase();
    // The touch tiller and rope each stand for several keys.
    for (const node of document.querySelectorAll<HTMLElement>("kbd,.pad,[data-keys]"))
      node.classList.toggle("lit", !!key && (node.dataset.key === key || node.textContent === symbol || !!node.dataset.keys?.split(" ").includes(key)));
  }
  const message = byId("message");
  if (!challenge) tip = capsizeTip(tip);
  // Each numeral is a new element, so its pop plays once a second and never restarts between HUD updates.
  const count = challenge ? "" : countdownText(state);
  const countdown = byId("countdown");
  if (countdown.dataset.count !== count) {
    countdown.dataset.count = count;
    countdown.hidden = !count;
    const numeral = document.createElement("span");
    numeral.textContent = count;
    countdown.replaceChildren(numeral);
  }
  if (!challenge && !club && state.mode === "sailing") {
    if (tip.startsWith("Go!")) tip = "Go! Sail between the yellow buoys.";
    tip = roundedTip(state, tip);
    if (!tip && !boat.recover) {
      if (boat.trimState === "into wind" && !document.body.classList.contains("touch")) tip = "Turn out of the red zone to catch the wind.";
      else if (boat.phase === 1 && boat.roundStep === 1) tip = "Keep the buoy on your right as you pass.";
    }
  }
  if (!challenge && state.highlights && state.tick < state.highlights.until &&
      !boat.recover && state.announcementTime <= 0 && !state.sailors[0].penalty && !state.pass && boat.trimState === "drawing") {
    tip = state.highlights.cheer;
  }
  if (state.freeSail) {
    setText(byId("stage-label"), "Free sail");
    setText(byId("race-stage"), pointOfSail(difference(boat.heading, boat.from)));
    setText(byId("place-label"), "Best speed");
    setText(byId("race-place"), ((state.outing?.peak ?? 0) * 1.944).toFixed(1) + " kn");
    setText(byId("clock-label"), "Wash stars");
    setText(byId("clock"), "★ " + state.cleanCrossings);
    setText(bearing, "Buoys found · " + state.outing!.visited.length + "/" + boat.course.marks.length);
    tip = boat.wreck?.kind === "RiverCat" ? coachingTip(state)
      : state.announcementTime > 0 ? state.announcement : state.washFeedback && boat.time < state.washFeedback.until
      ? state.washFeedback.clean ? "Nice! Bow first through the wash." : "Turn into the white waves next time."
      : state.pass && !state.pass.seen ? state.pass.kind + " coming! Look for white waves." : gybeWarning(state);
  } else if (practice) setText(byId("stage-label"), "Practice");
  const reminder = !challenge && !state.sailors[0].penalty && state.mode === "sailing" ? markReminder(boat) : "";
  if (reminder) {
    setText(byId("stage-label"), "Round again");
    // Keep the instruction in the stage card while traffic or recovery needs the message.
    const washing = state.pass || (state.washFeedback && boat.time < state.washFeedback.until);
    if (!tip || tip.includes("round it again") || (!washing && state.announcementTime <= 0)) tip = reminder;
  }
  message.classList.toggle("mark-hit", !!reminder && tip === reminder);
  if (coached) syncLessonPanels(state, coached);
  message.classList.toggle("cheer", /^(Finished in |Good start!|\w+ mark rounded!|Lap \d!|Last turn!|Nice |Nice!)/.test(tip));
  message.hidden = !tip;
  setText(message, controlNames(tip));

  const result = byId("result");
  if (state.mode === "finished" && !challenge) {
    const place = racePlace(state);
    setText(byId("result-title"), boat.wreck ? "Wrecked!" : boat.finished
      ? ["Race won!", "Second place", "Third place", "Fourth place", "Fifth place", "Sixth place"][place - 1] ?? place + "th place"
      : "Did not finish");
    const time = boat.finishTime ?? boat.time;
    if (state.series) {
      const complete = state.raceNumber === SERIES_WINDS.length;
      setText(byId("result-copy"), (complete ? "Club series complete" : "Club race " + state.raceNumber + " of " + SERIES_WINDS.length)
        + " · " + state.wind.speed + " kn" + (boat.finished ? " · " + fmtTime(time) : ""));
      setText(byId("again"), controlNames(complete ? "New club series (R)" : "Next club race (R)"));
    } else {
      setText(byId("result-copy"), fmtTime(time) + (best !== null && time <= best ? " · Personal best" : best ? " · Best " + fmtTime(best) : ""));
      setText(byId("again"), controlNames("Race again (R)"));
    }
    if (practice) setText(byId("result-copy"), "Practice · " + fmtTime(time) + " · No scores saved");
    if (boat.wreck) {
      const by = boat.wreck.kind === "RiverCat" ? "the RiverCat" : "a " + boat.wreck.kind.toLowerCase();
      setText(byId("result-copy"), `Run down by ${by} at ${fmtTime(time)}. Your Sabot is totalled. Keep clear of the big boats!`);
    }
    // A win is gold, then silver and bronze; anything else keeps the club's blue.
    result.dataset.place = boat.finished && !boat.wreck ? String(place) : "dnf";
    // A Club result also carries the points table, so its star tiles take the compact layout.
    result.classList.toggle("series", !!state.series);
    // A menu drawn over the finish card updates the HUD without the debrief; what the card says stays as it was.
    if (debrief) {
      // The start and the sail's fill are on the stars; the logbook keeps what they don't say.
      const facts = [
        state.highlights?.passes.size ? "Boats passed " + state.highlights.passes.size : "",
        state.highlights?.cleanTacks ? "Clean tacks " + state.highlights.cleanTacks : "",
        debrief.topSpeed !== undefined ? `Top speed ${debrief.topSpeed.toFixed(1)} kn` : "",
        // The briefing promises a star for crossing a wash bow first. It is its own reward, apart from the three skills.
        state.cleanCrossings ? `★ ${state.cleanCrossings} wash ${state.cleanCrossings === 1 ? "star" : "stars"}` : "",
      ].filter(Boolean).join(" · ");
      setText(byId("logbook"), facts + (debrief.tip ? (facts ? "\n" : "") + "Coach’s tip: " + debrief.tip : ""));
      renderStars(state, debrief.stars, debrief.bestStars);
    }
    renderSeries(state);
    result.hidden = false;
  } else result.hidden = true;
}

let starredResult: RaceState | undefined;
/** The three skill stars under the placing. Drawn once per result, so each star's pop plays once. */
function renderStars(state: RaceState, stars: SkillStar[], best?: number) {
  if (starredResult === state) return;
  starredResult = state;
  const list = byId("skill-stars");
  list.replaceChildren();
  // A boat that didn't finish earned none; the placing already says so.
  list.hidden = !stars.length || !state.boat.finished || !!state.boat.wreck;
  byId("stars-best").hidden = true;
  if (list.hidden) return;
  const earned = stars.filter(star => star.earned).length;
  list.setAttribute("aria-label", `Skill stars: ${earned} of ${stars.length}`);
  stars.forEach((star, i) => {
    const item = document.createElement("li");
    item.classList.toggle("earned", star.earned);
    item.style.setProperty("--order", String(i));
    const badge = document.createElement("span");
    badge.className = "skill-badge";
    badge.setAttribute("aria-hidden", "true");
    badge.textContent = star.earned ? "★" : "☆";
    const name = document.createElement("strong");
    name.textContent = star.name;
    const note = document.createElement("small");
    note.textContent = star.note;
    const spoken = document.createElement("span");
    spoken.className = "sr-only";
    spoken.textContent = star.earned ? "Star earned. " : "No star yet. ";
    item.append(badge, spoken, name, note);
    list.append(item);
  });
  const caption = byId("stars-best");
  caption.hidden = best === undefined;
  setText(caption, earned === stars.length ? "All three stars! A perfect race." :
    best !== undefined && best > earned ? `Your best here is ${starLine(best)}. Race again for more.` :
      "Race again to earn the missing " + (stars.length - earned === 1 ? "star." : "stars."));
}

/**
 * The wind lab's two separate numbers (the wind's and the boat's), and the balance lessons' hull pictures:
 * the hull from the side (bow-down trim, with the waterline) and from behind (heel), with the sailor's seat.
 */
function syncLessonPanels(state: RaceState, run: ChallengeRun) {
  const { boat } = state;
  if (run.challenge.id === "wind-lab") {
    setText(byId("lab-wind"), "From " + compassPoint(state.wind.from) + " " + bearingText(state.wind.from) + " · " + state.wind.speed.toFixed(0) + " kn");
    setText(byId("lab-boat"), (boat.speed * 1.944).toFixed(1) + " kn · heading " + bearingText(boat.heading));
    byId("lab-wind-bar").style.width = (state.wind.speed / WIND_RANGE[1] * 100).toFixed(1) + "%";
    byId("lab-boat-bar").style.width = Math.min(100, boat.speed * 1.944 / 8 * 100).toFixed(1) + "%";
  }
  if (run.challenge.coached?.weight !== "spots") return;
  // The same trim the boat model draws (render/boat.ts), plus any wave, in degrees bow down.
  const bowDown = (0.045 * boat.fore - 0.025 * Math.min(1, boat.speed / 2.6)) * 180 / Math.PI + (boat.trimPitch ?? 0);
  byId("balance-side").setAttribute("transform", `rotate(${(bowDown * 1.6).toFixed(1)} 55 44)`);
  byId("balance-side-sailor").setAttribute("cx", (55 + boat.fore * 30).toFixed(1));
  // Seen from behind, starboard is on the right and a starboard heel turns the picture clockwise.
  byId("balance-back").setAttribute("transform", `rotate(${boat.heel.toFixed(1)} 170 44)`);
  byId("balance-back-sailor").setAttribute("cx", (170 + boat.weight * 22).toFixed(1));
  byId("balance-wave").toggleAttribute("hidden", !(boat.trimPitch && boat.trimPitch > 0.3));
  const drag = Math.round(dragShare(boat.fore, boat.speed) * 100);
  setText(byId("balance-text"), "Heel " + Math.abs(boat.heel).toFixed(0) + "°" + (Math.abs(boat.heel) >= 1 ? boat.heel > 0 ? " to starboard" : " to port" : "") +
    " · bow " + Math.abs(bowDown).toFixed(1) + "° " + (bowDown >= 0 ? "down" : "up") + " · trim drag " + drag + "% · " + (boat.speed * 1.944).toFixed(1) + " kn");
}

let renderedResult: RaceState | undefined;
function renderSeries(state: RaceState) {
  if (renderedResult === state) return;
  renderedResult = state;
  const podium = byId("podium");
  podium.replaceChildren();
  const finishers = [state.boat, ...state.rivals].filter(b => b.finishTime !== null)
    .sort((a, b) => a.finishTime! - b.finishTime!).slice(0, 3);
  podium.hidden = !state.series || !finishers.length;
  if (!podium.hidden) {
    for (const b of finishers) {
      const place = 1 + finishers.filter(other => other.finishTime! < b.finishTime!).length;
      const step = document.createElement("div");
      step.dataset.rank = String(place);
      step.textContent = place + " · " + boatName(b);
      if (b === state.boat) step.className = "mine";
      podium.append(step);
    }
  }
  const table = byId("series-table") as HTMLTableElement;
  table.replaceChildren();
  table.hidden = !state.series;
  if (!state.series) return;
  table.createCaption().textContent = "Series points · lowest wins";
  const headings = table.createTHead().insertRow();
  for (const label of ["Place", "Boat", ...SERIES_WINDS.map((_, i) => "Race " + (i + 1)), "Total"]) {
    const heading = document.createElement("th");
    heading.scope = "col";
    heading.textContent = label;
    headings.append(heading);
  }
  const body = table.createTBody();
  const fleet = [state.boat, ...state.rivals];
  for (const { boat, place, points, total } of seriesStandings(state.series)) {
    const row = body.insertRow();
    row.insertCell().textContent = String(place);
    const name = document.createElement("th");
    name.scope = "row";
    name.textContent = boatName(fleet[boat]);
    row.append(name);
    SERIES_WINDS.forEach((_, i) => {
      const score = points[i];
      row.insertCell().textContent = score === undefined ? "—" :
        state.series?.results[i][boat] === null ? "DNF (" + score + ")" : String(score);
    });
    row.insertCell().textContent = String(total);
  }
}

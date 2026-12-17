// The most skill stars earned on each course, kept in this browser so a sailor can come back for the third one.
import { storageKey } from "./clubhouse/profiles";
import { courseSave, type Course } from "./sim/boat";

/** Skill stars on offer in a race (see MomentLog.stars). */
export const RACE_STARS = 3;
const key = (course: Course, club: boolean) =>
  storageKey("tom-tom-skill-stars-" + (club ? "club" : courseSave(course, "sprint", "river", "")));

export function bestStars(course: Course, club: boolean) {
  try {
    const saved = Number(localStorage.getItem(key(course, club)));
    return Number.isInteger(saved) ? Math.max(0, Math.min(RACE_STARS, saved)) : 0;
  } catch { return 0; }
}

/** Keeps the count when it beats the saved one. Returns the best after saving. */
export function saveStars(course: Course, club: boolean, earned: number) {
  const best = Math.max(bestStars(course, club), Math.min(RACE_STARS, earned));
  try {
    localStorage.setItem(key(course, club), String(best));
  } catch { /* The stars still show for this race. */ }
  return best;
}

export const starLine = (earned: number) => "★".repeat(earned) + "☆".repeat(RACE_STARS - earned);

// The real Sabot fleet Toby races with (owner's club list, 2026-12-11), plus livery ideas for
// the renderer. Pure data: no DOM or Three.js. Sail numbers and names are exactly as listed,
// including two boats named "Need for Speed". The list gave Tom Tom and SwordFish both 7000; SwordFish races as
// 7007 so that every sail on the water reads differently.
//
// Livery fields are art direction for the boat model: sail colour, life jacket colour, hull
// colour, and how the name is painted on the hull. Name art is lettering and simple motifs only:
// no logos or characters from the films, shows or games some names refer to.

export type Division = "S-1up" | "S-2up";

export type NameArt =
  | "flames" | "script-swirls" | "shield" | "koru-waves" | "music-notes" | "cartoon-face"
  | "lightning" | "splash-burst" | "comic-burst" | "paw-prints" | "manta-silhouette"
  | "swordfish-silhouette" | "retro-surf" | "snake-scales" | "stencil" | "jungle-stripes"
  | "handwriting" | "racing-green" | "italic-green" | "laser-beam";

/** Details seen on the club boats. Unphotographed boats keep their original artwork. */
export interface ClubRig {
  cloth: "film" | "smoke" | "woven" | "black";
  ink: string;
  battens: string;
  cockpit: string;
  foot?: string;
  stripes?: string;
  luffTabs?: boolean;
  emblem?: "viper" | "sun";
  corners?: string;
  fullBattens?: boolean;
  darkSeams?: boolean;
  whitePanel?: boolean;
}

export interface FleetBoat {
  sail: string;
  /** The number this boat's saved choice, scores and history are filed under, where that is not `sail`. */
  filed?: string;
  division: Division;
  name: string;
  /** Crew on board: 1 for S-1up, 2 for S-2up. */
  crew: 1 | 2;
  /** Relative boat speed for the rival pilot (Tom Tom's own speed comes from Toby). */
  pace: number;
  livery: {
    sail: string;
    lifeJacket: string;
    hull: string;
    nameColour: string;
    nameArt: NameArt;
    rig?: ClubRig;
  };
}

const boat = (
  sail: string, name: string, pace: number, sailColour: string, lifeJacket: string, hull: string,
  nameColour: string, nameArt: NameArt, rig?: ClubRig, division: Division = "S-1up",
): FleetBoat => ({
  sail, division, name, crew: division === "S-2up" ? 2 : 1, pace,
  livery: { sail: sailColour, lifeJacket, hull, nameColour, nameArt, rig },
});

/** Club tactics stay with the boat when the next series shuffles lanes. */
export function rivalStyle(boat: FleetBoat) {
  if (boat.pace >= 1) return { coverTicks: 180, shadow: .2, clue: "Likes to cover you. Keep clear of its wind shadow." };
  if (boat.pace <= .93) return { coverTicks: 60, shadow: .12, clue: "Looks for clear air early. Watch for a change of course." };
  return { coverTicks: 120, shadow: .2, clue: "Holds a steady course. Look for a gust to get past." };
}

/** The whole club list, in the owner's order. */
export const FLEET: readonly FleetBoat[] = [
  boat("7081", "Need for Speed", 1.02, "#475a72", "#1d3f8f", "#ffffff", "#174923", "racing-green",
    { cloth: "smoke", ink: "#ffeb77", battens: "#171c29", cockpit: "#087547", fullBattens: true }),
  boat("7017", "Need For Speed", 0.98, "#f4c430", "#111111", "#ffffff", "#c81d25", "flames"),
  boat("1531", "Whisper", 0.9, "#c9b6e4", "#e85d9e", "#f6f1fb", "#6b4fa0", "script-swirls"),
  boat("7070", "CB Valiant", 0.97, "#1f4e9c", "#f4c430", "#ffffff", "#1f4e9c", "shield"),
  boat("7043", "Kekipi", 0.95, "#f2f4f6", "#ff7a1a", "#ffffff", "#0d6e66", "koru-waves",
    { cloth: "film", ink: "#950329", battens: "#fffcf6", cockpit: "#ecece9", foot: "#c00937", corners: "#ad0b36", emblem: "sun" }),
  boat("1490", "Upbeat", 0.92, "#a5adb6", "#0087c7", "#ffffff", "#006580", "music-notes",
    { cloth: "smoke", ink: "#080911", battens: "#161922", cockpit: "#168b9f", corners: "#181d25", whitePanel: true }),
  boat("7123", "Chimpanspeed", 1.0, "#e0e8f0", "#f8fafc", "#ffffff", "#113673", "cartoon-face",
    { cloth: "film", ink: "#0c346d", battens: "#10121e", cockpit: "#e3e8eb", corners: "#10121e", darkSeams: true }),
  boat("7045", "Firebolter", 1.01, "#ff6a13", "#1d3f8f", "#ffffff", "#c81d25", "lightning"),
  boat("7000", "Tom Tom", 1, "#eef1f4", "#d7262f", "#ffffff", "#f4c430", "splash-burst"),
  boat("1585", "Adventure Time", 0.93, "#586474", "#f4c430", "#ffffff", "#9c1930", "comic-burst",
    { cloth: "smoke", ink: "#ffffff", battens: "#1a1b22", cockpit: "#ffba0f", stripes: "#ff5719", corners: "#fc5117" }),
  boat("2611", "On the Loose", 0.94, "#7cc242", "#ff7a1a", "#ffffff", "#2f6b1f", "paw-prints"),
  boat("7116", "Manta Ray", 0.99, "#171722", "#3fb4e8", "#ffffff", "#161621", "manta-silhouette",
    { cloth: "black", ink: "#ffffff", battens: "#e2dfda", cockpit: "#fd6a14" }),
  { ...boat("7007", "SwordFish", 0.99, "#5b7f99", "#f4c430", "#ffffff", "#1d3f8f", "swordfish-silhouette"), filed: "7000" },
  boat("1243", "Just Cruisin", 0.86, "#f4c430", "#e85d9e", "#fff8e1", "#ff7a1a", "retro-surf", undefined, "S-2up"),
  boat("7014", "Viper", 1.03, "#d5dada", "#7cc242", "#ffffff", "#154922", "snake-scales",
    { cloth: "film", ink: "#094607", battens: "#121719", cockpit: "#d6dde1", foot: "#6df542", emblem: "viper" }),
  boat("1477", "Missing in Action", 0.91, "#f9f9f7", "#ff7a1a", "#ffffff", "#075ba1", "stencil",
    { cloth: "film", ink: "#034586", battens: "#191b22", cockpit: "#9265bb", corners: "#154fa1" }),
  boat("2560", "Wild Side", 0.96, "#8e44ad", "#f4c430", "#ffffff", "#e8421b", "jungle-stripes"),
  boat("7115", "Usual Suspect", 0.97, "#f3f4f1", "#d7262f", "#ffffff", "#11121b", "handwriting",
    { cloth: "film", ink: "#101117", battens: "#fffdf5", cockpit: "#fc7017", foot: "#ff7024", luffTabs: true }),
  boat("7021", "Luigi", 0.95, "#fffcf3", "#1d3f8f", "#ffffff", "#114278", "italic-green",
    { cloth: "woven", ink: "#0d3d76", battens: "#ece3d1", cockpit: "#1166b5" }),
  boat("7066", "CB Like a Laser", 1.0, "#e8421b", "#111111", "#ffffff", "#d7262f", "laser-beam"),
  boat("7117", "Flash", 0.98, "#f4f7fb", "#d20e25", "#ffffff", "#830d29", "handwriting",
    { cloth: "film", ink: "#950329", battens: "#ffffff", cockpit: "#f4f6fa" }),
];

/** Tom Tom's own entry. */
export const TOM_TOM = FLEET.find((entry) => entry.name === "Tom Tom")!;

/** Both number and name matter: two boats share a name. */
export const liveryKey = (boat: FleetBoat) => `${boat.filed ?? boat.sail}:${boat.name}`;
export const fleetBoat = (key?: string | null) => FLEET.find(b => liveryKey(b) === key) ?? TOM_TOM;

/** The default draw, before the player chooses a boat. */
export const RIVALS: readonly FleetBoat[] = FLEET.filter((entry) => entry !== TOM_TOM);

/**
 * Picks `count` rivals for a race, deterministically from `seed`, so a recorded race always
 * replays against the same boats. Different races in a series pass different seeds.
 */
export function pickRivals(seed: number, count: number, player = TOM_TOM, legacy = false): FleetBoat[] {
  // Swap only the chosen boat's slot. Other draws and the saved seed stay stable.
  const pool = RIVALS.map(b => b === player ? TOM_TOM : b);
  let state = (seed * 2654435761) >>> 0 || 1;
  const random = () => {
    // xorshift32: small, deterministic, good enough for shuffling a club list.
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0x100000000;
  };
  // Shuffle the original roster first so adding Flash only changes one seeded lane.
  const extra = pool.pop()!;
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  if (legacy) return pool.slice(0, count);
  const slot = pool.length - Math.floor(random() * (pool.length + 1));
  pool.push(extra);
  [pool[slot], pool[pool.length - 1]] = [extra, pool[slot]];
  return pool.slice(0, Math.max(0, Math.min(count, pool.length)));
}

// The real Sabot fleet Toby races with (owner's club list, 2026-12-11), plus livery ideas for
// the renderer. Pure data: no DOM or Three.js. Sail numbers and names are exactly as listed,
// including two boats numbered 7000 (Tom Tom and SwordFish) and two named "Need for Speed".
//
// Livery fields are art direction for the boat model: sail colour, life jacket colour, hull
// colour, and how the name is painted on the hull. Name art is lettering and simple motifs only:
// no logos or characters from the films, shows or games some names refer to.

export type Division = "S-1up" | "S-2up";

export type NameArt =
  | "flames" | "script-swirls" | "shield" | "koru-waves" | "music-notes" | "cartoon-face"
  | "lightning" | "splash-burst" | "comic-burst" | "paw-prints" | "manta-silhouette"
  | "swordfish-silhouette" | "retro-surf" | "snake-scales" | "stencil" | "jungle-stripes"
  | "fingerprint" | "italic-green" | "laser-beam";

export interface FleetBoat {
  sail: string;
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
  };
}

const boat = (
  sail: string, name: string, pace: number, sailColour: string, lifeJacket: string, hull: string,
  nameColour: string, nameArt: NameArt, division: Division = "S-1up",
): FleetBoat => ({
  sail, division, name, crew: division === "S-2up" ? 2 : 1, pace,
  livery: { sail: sailColour, lifeJacket, hull, nameColour, nameArt },
});

/** The whole club list, in the owner's order. */
export const FLEET: readonly FleetBoat[] = [
  boat("7081", "Need for Speed", 1.02, "#d7262f", "#1d3f8f", "#ffffff", "#e8421b", "flames"),
  boat("7017", "Need For Speed", 0.98, "#f4c430", "#111111", "#ffffff", "#c81d25", "flames"),
  boat("1531", "Whisper", 0.9, "#c9b6e4", "#e85d9e", "#f6f1fb", "#6b4fa0", "script-swirls"),
  boat("7070", "CB Valiant", 0.97, "#1f4e9c", "#f4c430", "#ffffff", "#1f4e9c", "shield"),
  boat("7043", "Kekipi", 0.95, "#1aa39a", "#ff7a1a", "#ffffff", "#0d6e66", "koru-waves"),
  boat("1490", "Upbeat", 0.92, "#ff8ac2", "#7cc242", "#ffffff", "#d6338a", "music-notes"),
  boat("7123", "Chimpanspeed", 1.0, "#8a5a2b", "#e8421b", "#fff4dd", "#5a3517", "cartoon-face"),
  boat("7045", "Firebolter", 1.01, "#ff6a13", "#1d3f8f", "#ffffff", "#c81d25", "lightning"),
  boat("7000", "Tom Tom", 1, "#eef1f4", "#d7262f", "#ffffff", "#f4c430", "splash-burst"),
  boat("1585", "Adventure Time", 0.93, "#3fb4e8", "#f4c430", "#ffffff", "#e8421b", "comic-burst"),
  boat("2611", "On the Loose", 0.94, "#7cc242", "#ff7a1a", "#ffffff", "#2f6b1f", "paw-prints"),
  boat("7116", "Manta Ray", 0.99, "#123a6b", "#3fb4e8", "#e8f3fb", "#123a6b", "manta-silhouette"),
  boat("7000", "SwordFish", 0.99, "#5b7f99", "#f4c430", "#ffffff", "#1d3f8f", "swordfish-silhouette"),
  boat("1243", "Just Cruisin", 0.86, "#f4c430", "#e85d9e", "#fff8e1", "#ff7a1a", "retro-surf", "S-2up"),
  boat("7014", "Viper", 1.03, "#1b1b1b", "#7cc242", "#ffffff", "#2f9e44", "snake-scales"),
  boat("1477", "Missing in Action", 0.91, "#5b6b3a", "#ff7a1a", "#e9e6d4", "#3d4a26", "stencil"),
  boat("2560", "Wild Side", 0.96, "#8e44ad", "#f4c430", "#ffffff", "#e8421b", "jungle-stripes"),
  boat("7115", "Usual Suspect", 0.97, "#4a4a4a", "#d7262f", "#ffffff", "#1b1b1b", "fingerprint"),
  boat("7021", "Luigi", 0.95, "#2f9e44", "#1d3f8f", "#ffffff", "#2f9e44", "italic-green"),
  boat("7066", "CB Like a Laser", 1.0, "#e8421b", "#111111", "#ffffff", "#d7262f", "laser-beam"),
];

/** Tom Tom's own entry. Matched by name because two boats carry sail 7000. */
export const TOM_TOM = FLEET.find((entry) => entry.name === "Tom Tom")!;

/** Everyone Toby can race against. */
export const RIVALS: readonly FleetBoat[] = FLEET.filter((entry) => entry !== TOM_TOM);

/**
 * Picks `count` rivals for a race, deterministically from `seed`, so a recorded race always
 * replays against the same boats. Different races in a series pass different seeds.
 */
export function pickRivals(seed: number, count: number): FleetBoat[] {
  const pool = [...RIVALS];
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
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.max(0, Math.min(count, pool.length)));
}

// Loads the verbatim 2D prototype sailing model (prototype-body.js, copied from
// Tom-Tom-Harbour.html lines 256-483 on 2026-12-11) as the parity reference.
// prototype-body.js must stay byte-for-byte unchanged.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const names = [
  "approach", "steadyWind", "courseHeading", "startLine", "markAlong", "markAcross", "rivalEntries",
  "makeBoat", "raceTarget", "checkRaceProgress", "raceProgress", "sheetForWind", "boomAngle",
  "moveSheet", "resetToCourse", "updateBoat", "rivalInput", "coursePosition",
] as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Reference = Record<(typeof names)[number], any>;

export function loadReference(): Reference {
  const body = readFileSync(fileURLToPath(new URL("./prototype-body.js", import.meta.url)), "utf8");
  const factory = new Function(body + "\nreturn { " + names.join(", ") + " };");
  return factory() as Reference;
}

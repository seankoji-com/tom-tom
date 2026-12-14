// Estimated Sabot polar for the game. The fastest reach moves aft as
// the breeze builds from 4 to 16 knots.
export function fastestReach(knots: number) {
  return 90 + 1.5 * (Math.min(16, Math.max(4, knots)) - 4);
}

// A steeper rise out of irons keeps close-hauled sailing practical.
// Both branches have zero slope at the peak and a run retains 62% drive.
export function polarDrive(angle: number, knots: number) {
  const a = Math.abs(angle);
  if (a <= 43) return 0;
  const peak = fastestReach(knots);
  if (a < peak) {
    const t = (a - 43) / (peak - 43);
    return 1 - (1 - t) ** 2 * (1 - 0.65 * t);
  }
  const t = (a - peak) / (180 - peak);
  // Keep the training run quick, then lose the final 9% on the dead run.
  const run = Math.max(0, (a - 167) / 13);
  return 1 - 0.29 * t * t * (3 - 2 * t) - 0.09 * run * run * (3 - 2 * run);
}

/** Lay out a row of arrowheads by distance, so they don't bunch up in a
 * tight bend. Build one SVG path per trail without querying browser layout. */
export function chevrons(spacing: number, tail = 12) {
  let x = 0, y = 0, next = 0, path = "";
  function start(px: number, py: number, phase: number, skip = 0) {
    x = px;
    y = py;
    next = phase % spacing;
    if (next < skip) next += Math.ceil((skip - next) / spacing) * spacing;
    path = "";
  }
  function line(px: number, py: number, tangent?: (t: number) => number) {
    const dx = px - x, dy = py - y, length = Math.hypot(dx, dy);
    if (length < 0.001) return;
    const angle = Math.atan2(dy, dx);
    for (; next < length; next += spacing) {
      const fraction = next / length;
      const cx = x + dx * fraction, cy = y + dy * fraction;
      const direction = tangent ? tangent(fraction) : angle;
      const ux = Math.cos(direction), uy = Math.sin(direction);
      // Open tip with a hairline tail tapering away behind it.
      const point = (along: number, across: number) =>
        `${(cx + along * ux - across * uy).toFixed(1)} ${(cy + along * uy + across * ux).toFixed(1)}`;
      path += `M${point(-tail, 0)}L${point(-1, .85)} ${point(-4, 3.6)} ${point(3, 0)}
        ${point(-4, -3.6)} ${point(-1, -.85)}Z`;
    }
    next -= length;
    x = px;
    y = py;
  }
  function curve(ax: number, ay: number, bx: number, by: number, px: number, py: number) {
    const x0 = x, y0 = y;
    for (let i = 1; i <= 12; i++) {
      const t = i / 12, s = 1 - t;
      line(s ** 3 * x0 + 3 * s * t * (s * ax + t * bx) + t ** 3 * px,
        s ** 3 * y0 + 3 * s * t * (s * ay + t * by) + t ** 3 * py, fraction => {
          // Use the curve's tangent so the tips turn smoothly between samples.
          const u = (i - 1 + fraction) / 12, v = 1 - u;
          return Math.atan2(v * v * (ay - y0) + 2 * u * v * (by - ay) + u * u * (py - by),
            v * v * (ax - x0) + 2 * u * v * (bx - ax) + u * u * (px - bx));
        });
    }
  }
  return { start, line, curve, path: () => path };
}

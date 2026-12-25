// Finish-line confetti: paper pennants in signal-flag colours, fired from both lower corners of the screen.
// Drawn on its own 2D canvas over the game, so it costs the 3D scene no draw calls and stops when it lands.

/** Red, yellow, blue, white and mint: the colours of the code flags and the HUD. */
const COLOURS = ["#e2462b", "#ffdb40", "#087ab9", "#fffef7", "#97f8d1", "#ff8a3c"];
const GRAVITY = 520;
/** Paper slows quickly in air; this is the share of speed kept each second. */
const DRAG = 0.32;

interface Piece {
  x: number; y: number; vx: number; vy: number;
  size: number; spin: number; turn: number; flutter: number; phase: number;
  colour: string; pennant: boolean; life: number;
}

/**
 * The pieces a burst throws, as plain data: `amount` from each lower corner, aimed up and inward. `random` is
 * passed in so a test can check the throw without a canvas.
 */
export function confettiBurst(width: number, height: number, amount: number, random: () => number = Math.random): Piece[] {
  const pieces: Piece[] = [];
  // A phone screen is narrower than the throw; scale the launch speed so pieces cross it without flying off.
  const reach = Math.min(1, Math.max(0.55, width / 1100));
  for (const side of [-1, 1]) {
    for (let i = 0; i < amount; i++) {
      const angle = (52 + random() * 34) * Math.PI / 180;
      const speed = (620 + random() * 520) * reach * Math.min(1.25, Math.max(0.8, height / 720));
      pieces.push({
        x: side < 0 ? -10 : width + 10, y: height * (0.72 + random() * 0.2),
        vx: -side * Math.cos(angle) * speed, vy: -Math.sin(angle) * speed,
        size: 7 + random() * 7, spin: random() * Math.PI * 2, turn: (random() - 0.5) * 9,
        flutter: 3 + random() * 5, phase: random() * Math.PI * 2,
        colour: COLOURS[Math.floor(random() * COLOURS.length)], pennant: random() < 0.35, life: 0,
      });
    }
  }
  return pieces;
}

/** Moves one piece by `dt` seconds. Returns false once it has fallen off the bottom of the screen. */
export function stepPiece(piece: Piece, dt: number, height: number) {
  const keep = Math.pow(DRAG, dt);
  piece.vx *= keep;
  piece.vy = piece.vy * keep + GRAVITY * dt;
  piece.x += (piece.vx + Math.sin(piece.phase + piece.life * piece.flutter) * 46) * dt;
  piece.y += piece.vy * dt;
  piece.spin += piece.turn * dt;
  piece.life += dt;
  return piece.y < height + 30 && piece.life < 7;
}

export function createConfetti(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d");
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let pieces: Piece[] = [];
  let frame = 0, previous = 0, fired = 0;
  // An empty layer the size of the screen still costs the browser a pass over it every frame.
  const show = (shown: boolean) => { canvas.style.visibility = shown ? "" : "hidden"; };
  show(false);

  function draw(now: number) {
    frame = 0;
    if (!context) return;
    const dt = Math.min(0.05, (now - previous) / 1000);
    previous = now;
    const { width, height } = canvas;
    const scale = width / canvas.clientWidth || 1;
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, width, height);
    pieces = pieces.filter(piece => stepPiece(piece, dt, canvas.clientHeight));
    for (const piece of pieces) {
      // A piece seen edge-on is a sliver: scaling one axis by the cosine of its tumble makes the paper flip.
      const flip = Math.cos(piece.life * piece.flutter + piece.phase);
      context.save();
      context.translate(piece.x, piece.y);
      context.rotate(piece.spin);
      context.scale(1, 0.25 + 0.75 * Math.abs(flip));
      context.globalAlpha = Math.min(1, Math.max(0, 6.5 - piece.life));
      context.fillStyle = piece.colour;
      context.beginPath();
      if (piece.pennant) {
        context.moveTo(-piece.size, -piece.size * 0.6);
        context.lineTo(piece.size, 0);
        context.lineTo(-piece.size, piece.size * 0.6);
      } else context.rect(-piece.size / 2, -piece.size * 0.35, piece.size, piece.size * 0.7);
      context.closePath();
      context.fill();
      context.restore();
    }
    if (pieces.length) frame = requestAnimationFrame(draw);
    else {
      context.clearRect(0, 0, width, height);
      show(false);
    }
  }

  return {
    /** Fires a burst: `amount` pieces from each lower corner. Does nothing when the player asked for less motion. */
    burst(amount: number) {
      if (!context || still.matches || amount <= 0) return;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(canvas.clientWidth * ratio);
      canvas.height = Math.round(canvas.clientHeight * ratio);
      pieces.push(...confettiBurst(canvas.clientWidth, canvas.clientHeight, amount));
      fired++;
      show(true);
      if (!frame) {
        previous = performance.now();
        frame = requestAnimationFrame(draw);
      }
    },
    /** Clears the screen at once: a restart or a trip home shouldn't carry the last race's confetti. */
    clear() {
      pieces = [];
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      context?.clearRect(0, 0, canvas.width, canvas.height);
      show(false);
    },
    /** For the browser checks: pieces in the air now, and bursts fired since the page loaded. */
    status: () => ({ pieces: pieces.length, bursts: fired }),
  };
}

# Tom Tom

A 3D dinghy race in the browser. You sail Tom Tom, an Australian Sabot (sail 7000, hull 9), on the Lane Cove River in Sydney against three other Sabots. Start between the two yellow buoys and sail laps round the two orange marks, keeping each to starboard: the top mark out past the line, then the bottom mark behind it. After the last lap's top mark, finish back through the start line. A learn race is 2 laps and a club race 3.

The game is built for a 10-year-old who is learning to sail. The wind is a steady 9-knot north-easterly, the controls never swap hands, and coaching tips use Australian sailing terms.

## Play

```sh
npm ci
npm run dev
```

Open the address Vite prints (usually http://localhost:5173). Press any key to start the sound.

| Control | Keyboard | Touch |
| --- | --- | --- |
| Steer (the rudder holds its angle) | ← → | Helm pads |
| Centre the rudder | C | Centre |
| Sheet in / ease | ↑ / ↓ | Sheet in / Ease |
| Move your weight | W A S D | Fwd / Port / Stbd / Aft |
| Raise or lower the centreboard | Space | Board |
| Mute | M | Speaker button |
| Restart | R | Race again |

Add `?quality=low` to the address for tablets and older laptops. Touch pads appear on touch screens; `?touch=1` forces them on.

## How it is built

- `src/sim/`: the sailing model and race rules. Plain TypeScript with no browser code, stepped at a fixed 60 ticks per second, so a recorded race always replays the same way.
- `src/render/`: Three.js scene: water, boats, sailor, camera, course marks and the river.
- `src/audio/`: sound synthesised with the Web Audio API. `mix.ts` decides what should sound from the race state; `engine.ts` plays it.
- `src/input.ts`, `src/hud.ts`, `src/main.ts`: keyboard and touch input, the on-screen display, and the game loop.

The sailing model began as a 2D prototype. `tests/reference/prototype-body.js` is a verbatim copy of its model, and the parity tests check that the TypeScript port behaves identically.

The plan, milestones and decisions are in [docs/PLAN.md](docs/PLAN.md).

## Test

```sh
npm run build          # type check and production build
npx vitest run         # sim parity, rules, sound mixer, camera, boat parts
npx playwright test    # replays a recorded race in Chrome at high and low quality
FPS=1 npx playwright test tests/e2e/fps.spec.ts   # frame-rate sample (add DPR=2 for Retina)
```

The browser tests use the installed Google Chrome and start their own preview server on port 4317.

## Assets and credits

Everything is free to use. Sounds are synthesised in code. The boat, sail and course marks are modelled in code from photos of the real boat. `public/lane-cove-river-view.jpg` is a generated image of the river based on the owner's photos. Players reach the full list of sources and licences from the "Credits" link in the game, which opens `public/credits.html`.

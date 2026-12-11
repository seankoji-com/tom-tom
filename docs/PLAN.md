# Tom Tom 3D sailing race — plan

Status: READY for M1. Two readiness rounds by Sol 6.2, 2026-12-11 AEDT: round 1 found 3 blocking gaps, and the round 2 re-check found them closed.

## Goal

Turn the 2D canvas prototype (`.tom-tom-sim-94ed8d92.log/Tom-Tom-Harbour.html`, ignored, ~63 KB code) into a 3D browser sailing race that feels authentic and satisfying for Toby, age 10, a keen but learning sailor in an Australian Sabot (sail 7000, hull 9, "TOM TOM" livery) on the Lane Cove River outside the Lane Cove 12ft Sailing Skiff Club.

## Settled decisions

| Area | Decision | Source |
|---|---|---|
| Engine | Three.js (MIT) + Vite + TypeScript, committed in this repo on `t3/c52fb5fe`; old HTML kept as reference | Agent (2D canvas cannot do wave tips, spray, rope or lighting) |
| Assets | Free only: CC0 (Poly Haven HDRIs/textures, CC0 audio) plus procedural geometry and synthesised WebAudio | User |
| Device | Laptop browser first; a Low quality toggle for tablets | Agent |
| Look | Realistic water, light, sail cloth and rope; Toby detailed but slightly stylised (avoids uncanny valley) | Agent |
| Wind | Steady breeze, no gusts | User (earlier) |
| Controls | WASD = body weight; ←/→ = rudder (holds angle, C centres); ↑/↓ = sheet in/ease; Space = centreboard; no hand-swapping | User (earlier) |
| Terms | Australian sailing terminology (port, starboard, sheet in, ease, luff, bear away) | User (earlier) |
| Course | Start line → round one buoy → finish through the same line, with rival dinghies | User (earlier) |
| Models | Opus 5.5 lead/integrator and physics/race; Sol 6.2 water shader, spray, performance and cross-family code review; Fable 5.2 art, character, sail, rope, environment, coach lines, visual judging; Astra 6.2 to be enabled by user (sound or rival AI once available) | User + agent |

Rejected: keeping 2D canvas (can't meet the water/rope/lighting goals); photoreal human Toby (uncanny, costly); paid model/sound packs (user chose free only).

## Milestones

Each milestone is playable before the next starts.

### M1 — 3D water and boat, same handling (built 2026-12-11; awaiting owner play check)

Status: water (Sol 6.2, reviewed by Opus 5.5) and Sabot model (Fable 5.2, reviewed by Sol 6.2) merged with review fixes at `4143500`. Criteria 1–4 and 6 verified by automated checks; criterion 5 measured at 60 fps (high and low, DPR 1 and 2) in headless Chrome on the owner's M3 Pro with Metal, so a 30 s look in a normal Chrome window is the remaining acceptance step. Carried to later milestones: chase camera can let a rival's sail hide Tom Tom (with M2), sky band edge visible at low camera angles (M4), placeholder sailor gaps (M3).

- Three.js scene: animated Gerstner-style waves, wind-driven ripples and whitecap streaks aligned with the wind, bow spray particles scaled with speed, sky/HDRI lighting.
- Sabot hull, mast, boom, sail (deformable mesh that fills and luffs), centreboard, rudder and tiller, using the Tom Tom livery.
- Chase camera that turns with the boat; the far-bank backdrop stays as a placeholder.
- Port the 2D sailing model with constants unchanged: heading, heel, sheet tension, stall in the no-go zone, centreboard leeway, capsize and reset.
- Port the race loop: start line, one buoy, finish line, three rivals.

#### M1 contract

- **Units and axes:** metres; +X east, +Z north, +Y up; headings are compass degrees clockwise from north.
- **Sim/render split:** `src/sim/` is pure TypeScript with no Three.js or DOM imports, stepped at a fixed 60 ticks/s by an accumulator. `src/render/` reads sim state after each step and never writes to it.
- **Versions:** Three.js pinned to an exact version; `package-lock.json` committed.
- **Physics parity:** port these from the prototype (`Tom-Tom-Harbour.html` lines 265–474) with coefficients unchanged: `approach`, `windwardSide`, `makeBoat`, `tackForWind`, `sheetForWind`, `boomAngle`, `moveSheet`, `sailForWind`, `resetToCourse`, `updateBoat`, plus `steadyWind` (9 kn from 030°). Keep the prototype's behaviour: wind angle comes from heading alone; drive falls to zero at 40° off the wind, but the boat keeps steerage and creeps; raising the centreboard increases leeway; capsize spill starts past 48° heel, triggers after 0.68 s, and recovery takes 1.85 s.
- **Race parity:** port `courseHeading`, `startLine`, `markAlong`, `markAcross`, `rivalEntries`, `raceTarget`, `checkRaceProgress`, `raceProgress` and `rivalInput`. M1 keeps the prototype's short countdown, and the timer still starts at go. M5 replaces it with the full start sequence.
- **Replay harness:** controls are recorded as tick-indexed input events, including centreboard toggles. `window.__tomtom` exposes sim state, the tick count and a `replay(events)` hook for Playwright.
- **Reference run:** take the math and course block from prototype lines 256–483. Stub `isDown` and `finishRace`, and set `boat.boardRaised` directly instead of calling `toggleBoard` (DOM). Tick 0 is the first countdown tick, and input for a tick applies before that tick's step. The prototype's countdown is 2.7 s: Go is tick 163 and timing starts at tick 164. Reference fixture: a keyboard replay with two centreboard toggles finishes in 42.314803 s (Sol re-check, 2026-12-11).

Acceptance:
1. `npm run build` passes; `npm run dev` serves the game.
2. **Parity:** the reference model, run headlessly at fixed 60 ticks/s with a recorded input script, and the ported sim under the same script both log start → legal rounding → finish in that order, with raw `finishTime` within ±10% of each other. A single-tick unit test also matches the reference boat state to 1e-6.
3. Wave tips and spray visibly stream downwind; rotating the wind rotates them.
4. Sheet slack vs load, sail luffing and heel are all visible from the chase camera.
5. **Frame rate:** on the owner's laptop in GPU-accelerated Chrome, the same replay runs at ≥55 fps at 1280×720 High and ≥30 fps at 1024×768 Low. Method: 5 s warm-up, then rendered frames over 30 s divided by elapsed time; record browser, GPU and device pixel ratio. Headless runs report throughput only and are not acceptance.
6. No console errors during a full replayed race.

Verification: Vitest for sim parity; a Playwright replay with screenshots at start, rounding and finish plus a console-error check; an fps sample (agent machine now, owner's laptop for acceptance); cross-family review of the diff (Sol reviews Claude code, Opus reviews Sol code).

### M2 — Sound (built 2026-12-11; awaiting owner listening check)
Wind rising with apparent wind speed, hull slap and wake, luffing flap, sheet creak under load, start horn sequence, finish gun. Synthesised or CC0.

Status: all synthesised in WebAudio (GPT-6.2 Astra, `80892d1`; reviewed by Opus 5.5, no correctness findings; mute label fix). Pure mixer (`src/audio/mix.ts`) is unit-tested; the browser audio test checks that horns fire on the Go and finish ticks, that wind is louder upwind than downwind (0.269 vs 0.114), and that luffing has flutter and drawing doesn't. Audio update costs 0.04 ms per frame. M mutes; volume is remembered. Also in this milestone: chase camera lifts over rivals on the sight line (`34feee6`).

### M3 — Sailor and rigging
Toby rigged and animated: hiking, moving in, ducking under the boom through a tack, hands on tiller and sheet; the mainsheet runs through its block.

Character source (user, 2026-12-11): **MakeHuman** CC0 base mesh, joint locations, skin weights and body-shape presets ([base.obj @ a8bc2d5](https://github.com/makehumancommunity/makehuman/blob/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data/3dobjs/base.obj)). Reuse the web-blitz pipeline (`~/repos/web-blitz/docs/original-rig.md` on the user's Linux host, not this Mac): Blender scripts shape a 10-year-old body, build Toby's gear (grey cap, red life jacket with black straps, navy sleeves, orange cuffs), add a custom rig and sailing animations, and export `.glb` for Three.js.

### M4 — Lane Cove River in 3D (built 2026-12-11; awaiting owner look)
Club, wharf, moorings, the far bank with jacarandas and terracotta roofs; wind shadow near the banks; time-of-day light.

Status: the photo plate is gone. The river around the course is modelled from OpenStreetMap and open elevation tiles, baked by `tools/environment/` into `public/environment/` (1.2 MB) and drawn by `src/render/environment/`. Sources, licences and what is real or made up are in `docs/CREDITS-environment.md`.

- **Place:** the course start is on the river about 150 m south-south-east of the club, with 126 m of clear water to the nearest bank. True north is kept, so the 085° course runs down-river and the 030° breeze comes over Longueville. The bank in the owner's photos (Hunters Hill) is abeam to starboard at the start and ahead on the leg back.
- **Scenery:** both banks and their hills, a waterline of rock shelves, seawalls, beaches and mud, 16,080 instanced trees in three levels of detail, 2,714 houses (823 from mapped footprints, the rest placed along mapped streets and flagged synthetic), 314 jetties, the clubhouse with its deck and pontoon, Longueville Wharf, and 360 yachts swinging to the breeze in the mapped mooring fields.
- **Light:** `?time=morning|afternoon|evening` (default afternoon) puts the sun where it is over the river on 15 December at 9:00, 15:30 and 19:15 AEDT. Haze makes the far hills recede. Windows glow in the evening.
- **Water:** the shader takes a shore mask. Water within about 40 m of the windward (north-east) bank looks calmer and the banks reflect at their feet. The sim's breeze is unchanged.
- **Measured** (headless Chrome, Apple M3 Pro, Metal, 2026-12-11): scenery costs 1.0 to 1.3 ms of GPU time at 1280×720 High and 0.4 ms at 1024×768 Low when nothing else is using the GPU, against a 2 ms budget. Another browser test running at the same time roughly doubles every reading, and one such sample read 2.15 ms. Scenery is 18 draw calls and 1.35 M triangles (0.47 M on Low). The whole frame peaks at 194 draw calls at the start, 172 to 177 of them the boats and water, so the 200 budget has little room for more boat parts. The reference race holds 60 fps on High and Low at DPR 1 and 2.
- **Debug views:** `?debugCam=club`, `aerial` and `across`. `tests/e2e/scenery.spec.ts` saves screenshots of each, and `PERF=1` adds the GPU sample.

Known gaps: houses are boxes with hipped roofs, not their real shapes; the far-bank houses are placed, not mapped; trees do not sway; nothing in the scenery casts shadows; no city skyline beyond Greenwich; ground between the trees is plain.

### M5 — Race craft and coaching
Countdown start sequence, rivals that keep port/starboard right of way, coach callouts, a replay after each race, a ghost of the best race, a club series with building wind.

## Open items

- Which free library the user used in "web blitz" (blitz2000 is an N64 WebGPU recompilation, not a reusable library). Doesn't block M1.
- Astra 6.2 enablement; not needed until M2.
- The old prototype's last start-line change never got a test lap; superseded by the M1 port.

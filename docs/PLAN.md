# Tom Tom 3D sailing race — plan

## Boat selection at the start

- [x] Check the photos for Upbeat 1490 and Chimpanspeed 7123. Keep faces out of the game assets.
- [x] Preview all 20 Sabots from the start screen. Remember the chosen boat, keep the same handling and avoid duplicate entries in races.
- [x] Check the selector on phone and desktop, including keyboard controls, cancelling, reloading, lessons and racing. Run the build, unit tests and launch checks.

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
| Wind | One race wind direction and strength, with seeded gust and lull patches (±30%) drifting downwind, shown as darker and lighter water. Lessons stay steady | User (2026-12-13; before that a steady breeze, no gusts) |
| Controls | WASD = body weight; ←/→ = rudder (holds angle, C centres); ↑/↓ = sheet in/ease; Space = centreboard; no hand-swapping | User (earlier) |
| Terms | Australian sailing terminology (port, starboard, sheet in, ease, luff, bear away) | User (earlier) |
| Learn courses | Sprint: 1–3 laps of its triangle, 2 by default. Full river: top, reach and bottom marks, then about 400 m up the river to an upriver mark at (−340, 90) and back to the top mark, home through the start line; every powerboat kind crosses it and all 20 club rivals race it, waiting in three rows behind the line. A powerboat that hits the player's Sabot wrecks it and ends the race (rivals are never hit) | User (2026-12-17) |
| Course | Laps round four orange buoys along the river's bend, all kept to starboard: top, reach, bottom and wing marks. No leg lies within 15° of dead upwind or downwind. Finish back through the line after the last lap's top mark. 2 laps in both learn and club races. The prototype's one-buoy course is kept for the parity tests | User (2026-12-13; 2026-12-12 two marks; before that one buoy, out and back) |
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

### M3 — Sailor and rigging (built 2026-12-11; awaiting owner look and play check)
Toby rigged and animated: hiking, moving in, ducking under the boom through a tack, hands on tiller and sheet; the mainsheet runs through its block.

Status: rigged MakeHuman-based sailor (Fable 5.2) replaces the capsule stand-in, which remains the fallback while the model loads or if it fails. `public/sailor.glb` is 542 KB, 14,064 triangles, 27 joints, one 1024² texture; four boats cost 0.22–0.29 ms CPU per frame. The pose is solved from the sim state every frame (no baked clips): sitting to windward, hiking under a new hiking strap, ducking under the boom, crossing facing forward, changing hands on the new side, capsize and climb back. Pipeline, checks and limits: `docs/sailor-pipeline.md`; sources and licence: `art/sailor/CREDITS.md`. Owner direction during the build: model the real child, in the baseball-cap kit; this pass matches build, colouring and kit, and leaves a closer face likeness open. Reviewed by GPT-6.2 Sol (fix first); the five findings are fixed with regression tests: the steering hand now stays on the 70 cm extension (the back leans toward the tiller when needed), the arms are solved afresh each frame with only the elbow direction and wrist turn eased between frames, the ghost styles its sailor when the model attaches and gives it an opaque-alpha texture, and a download is hash-checked before it is cached.

Character source (user, 2026-12-11): **MakeHuman** CC0 base mesh, joint locations, skin weights and body-shape presets ([base.obj @ a8bc2d5](https://github.com/makehumancommunity/makehuman/blob/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data/3dobjs/base.obj)). Reuse the web-blitz pipeline (`~/repos/web-blitz/docs/original-rig.md` on the user's Linux host, not this Mac): Blender scripts shape a 10-year-old body, build Toby's gear (grey cap, red life jacket with black straps, navy sleeves, orange cuffs), add a custom rig and sailing animations, and export `.glb` for Three.js.

Review (2026-12-12): Sol 6.2 cross-family review, FIX-FIRST (hand beyond the tiller extension, forearm flips, ghost sailor not translucent, two weak tests, download cached before its hash check). Merged into the integration branch; fixes in progress with Fable 5.2 together with M7 liveries.

Second review (2026-12-12): Sol 6.2, FIX-FIRST, on the fixes and the M7 crew. Fixed by Fable 5.2 on `t3/sailor-rig-review-fixes`, with regression tests:

- **Snapping joints.** A capsize replay swung a forearm 136° and moved an elbow 35 cm in one tick. The sailor now moves about the boat at a body's pace however fast the sim's weight moves, and the drawn pose follows the solved one by at most 23° a joint and 7.5 cm an elbow per 60 Hz tick. `tests/sailor-motion.test.ts` holds a capsize with its righting, a tack with the hiking held and the weight thrown from side to side to 25° and 8 cm.
- **Crew in the centreboard case.** See M7.
- **Stand-in crew.** The capsule sailor has a crew pose (`tests/sailor-standin.test.ts`).
- **Liveries cost test.** Painted and plain runs alternate, and the renderer's submission is timed on its own (`window.__tomtom.renderMs`).

Re-check (2026-12-12): Sol 6.2 found two follow-ups in those fixes. Fixed by Fable 5.2 on `t3/fix-replay-pose-drift`:

- **Replay pose drift.** The pose kept its history by rendered frames, so the sailor at a tick depended on the display rate and on how a replay got there. Going back to tick 673 of a paused capsize replay drew the cap 33 cm from live play in the test harness (56 cm in the review), and across 30, 60 and 144 Hz the cap moved up to 20 cm. The pose now steps once per sim tick. Live play keeps how each sailor stood every 120 ticks, and a replay that jumps picks up from the mark before. `tests/sailor-replay.test.ts` holds all of these to 1 mm, and `tests/e2e/sailor.spec.ts` takes the game's own replay to five ticks of a capsize. Details: `docs/sailor-pipeline.md`, "Posed by sim tick".
- **Allocations.** Pacing the weight made up to eleven seat poses and a cockpit per sailor per frame. The rig now reuses three seat poses, hands the pacing the cockpit already worked out, and works the cockpit out again only when the weight moves fore or aft.

### M4 — Lane Cove River in 3D (built 2026-12-11; merged 2026-12-12; review fixes in progress)
Club, wharf, moorings, the far bank with jacarandas and terracotta roofs; time-of-day light. Built from OpenStreetMap (ODbL, credited) and free elevation data, baked into the repo. Decided: no wind shadow in the sim near the banks (the owner removed gusts as too hard); calmer-looking water near the windward bank is a visual only.

Review (2026-12-12): Sol 6.2 cross-family review, FIX-FIRST: far-water sheet ignores the cockpit stencil at large heel; ODbL attribution lacks a route to the licence and full credits in the shipped game; a seam at the shore-mask edge; the binary loader accepts invalid files; GPU-timer reset keeps a stale query; four map extracts are not archived for an exact rebuild.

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

Status (2026-12-11): built and merged. M5a rules (Sol 6.2, `c30c27d`, reviewed by Opus 5.5) and M5b coaching (Astra 6.2, `d55a357`, reviewed by Opus 5.5 with fixes in `e0d9984`). Merge decisions: replays re-simulate with the race's own options (start mode, series); the ghost and personal best are learn-mode only; club-mode finish handling acts on the moment Tom Tom finishes, not every tick while the fleet comes in.

Already added alongside (`90e2357`): a wind clock with the no-go zone and points of sail, feel mode (H) that hides the instruments, and wind panned to the side it blows from. Touch pads restored (`089bdf5`).

#### M5a race rules

- **Learn.** The opening race uses the 2.7-second held start. Contact slows and separates boats. A protest explains the rule and gives a warning.
- **Club.** Sail during the 60-second sequence. The Sabot flag goes up at 1:00, the P flag goes up at 0:45 and down at 0:15, and the Sabot flag goes down at the start. At the gun, any hull over the line or its extension earns a recall. The whole hull must return behind that line before starting between the buoys.
- **Contact.** The game umpire uses 2.4 × 1.2 m hulls and gives one ruling per incident. Rules 10–13 cover tack, overlap and clear astern. Rule 16 compares the right-of-way boat's change of course with its recent straight track. Rule 18 locks inside room for same-tack overlapped boats at the three-length zone. Contact adds no heel.
- **Penalty.** In Club, the boat at fault gets clear and makes one 360° turn, including a tack and a gybe, before any further start, rounding or finish counts. The game uses one turn as a junior sailing instruction. Standard Part 2 penalties under RRS 44 are two turns unless the event specifies another penalty.
- **Series.** The three races use steady 7, 9 and 11 kn winds from 030°. A race ends when the fleet finishes, 50 seconds after Tom Tom finishes, or three minutes after the gun, whichever comes first. Every race counts. DNF scores five in the four-boat fleet. Race ties share points. Series ties compare best scores first, then the most recent scores.
- **Replays.** The existing Learn key script still finishes in 39.462902 s. The separate Club fixture includes the full sequence, an early-start recall and a legal finish. Regenerate it with `GEN_CLUB_SCRIPT=1 npx vitest run tests/fixtures/make-club-script.gen.test.ts`.

Reference rules are in the [World Sailing Racing Rules of Sailing](https://www.sailing.org/inside-world-sailing/rules-regulations/racingrules/).

## Design research (owner, 2026-12-11)

The owner shared research on how beginner sailing games teach. How it shapes the plan:

| Finding | Response |
| --- | --- |
| The wind clock is the core teaching geometry (no-go zone, port/starboard symmetry, sail easing as you bear away) | Wind clock in the HUD (done) |
| Blind spot: games ignore 3D balance (hiking, heel, weight, centreboard) | Already central to Tom Tom's sim; keep it a headline skill in the coach and the ladder |
| Blind spot: HUD dependency | Feel mode and directional wind sound (done); the M6 ladder fades instruments as stars are earned |
| Blind spot: no consequence for a bad gybe | M5c: crash gybe when the boom crosses on a run with the sheet eased, a heel impulse to the new side, a "Duck!" call, capsize unless weight moves. Learn mode softens it. |
| Concrete targets beat abstract drills | M6 ladder: short challenges in the same 3D river, not chart drills (the owner rejected drill-style designs on 2026-12-11) |
| Escalating constraints | Ladder order: steady wind → traffic and rules → stronger steady wind → optional wind shifts last |
| Kids love stealing a rival's wind | M5c: dirty air behind rival sails, club mode only |

### M5c — Gybes and dirty air

Sheet in and move across before the boom comes over on a run. A crash gybe heels the boat to leeward and costs speed. In Club, move across quickly to stop the roll before you capsize. Learn gives the same warning with a smaller heel and speed penalty.

In Club, boats within about 4.5 hull lengths downwind of another sail lose wind and speed. Rivals steer out of dirty air and sometimes try to cover a boat behind.

The original Learn replay crashed at tick 1759 with its sheet 94% eased. The regenerated replay finishes in 39.496660 s, up from 39.462902 s. The Club replay clears recall and Tom Tom finishes in 61.012886 s, up from 58.988219 s. The boat-state and 90-step physics parity tests still use the original prototype.

### M6 — Skills ladder (after M5 lands)
Short challenges with stars, each in the 3D river:
1. **Points of sail:** collect floating tennis balls around a buoy. Each ball sits on a different point of sail, and the sail must be trimmed (telltales streaming) to pick it up.
2. **Brakes:** luff up and stop beside a buoy (a bottle-top relay feel).
3. **Out of irons:** start head to wind and get going again.
4. **Tack gates:** tack through a line of gates upwind, flattening the boat after each tack.
5. **Controlled gybe:** gybe through gates on a run with weight and sheet control (after M5c).
6. **Hiking:** keep it flat in 11 kn on a reach.
7. **Rules:** port/starboard crossings with one rival (after M5a).

Stars unlock the next challenge and then the club series. Instruments fade as stars are earned, so feel mode becomes the default for experienced sailors. Acceptance: each challenge completes in under 90 s for a competent player, can't be won by ignoring the skill (a test proves it), and reuses the sim and renderer.

### M7 — The real club fleet (after M3 and M5c land)
The owner supplied the club's Sabot list on 2026-12-11 (20 boats; attachment `94ed8d92-…-86c01c69-9a3e-4fe9-9226-80f6d6db8926.png`). The roster is data in `src/sim/fleet.ts`, kept verbatim, including two boats numbered 7000 (Tom Tom and SwordFish) and two named Need for Speed. Just Cruisin is S-2up and sails with two kids aboard.

- **Sim:** rivals come from the roster. Learn races keep three rivals; club races draw five (six boats fit the 15 m line), a different set each series race, chosen deterministically from the race seed so replays and the ghost line up. The made-up 7102/7128/7164 entries go.
- **Art (Fable):** each boat gets its own sail colour, life jacket colour and hull name painted in its own style (flames, lightning, koru waves, a manta silhouette, a comic burst and so on, from the roster's `nameArt`). Lettering and simple motifs only: no logos or characters from the films, shows or games some names refer to.
- **HUD:** places, protests and the series table use boat names ("Viper owes a full turn").

Waits for M3 (boat model and sailor are being edited) and M5c (rival pilots and race loop) so edits don't collide.

Status (2026-12-12): sim, HUD and art built. Art (Fable 5.2, not yet reviewed by another model family):

- **What is painted.** Each rival model takes its look from the roster's `livery`: tinted sailcloth, as see-through as the plain laminate, with the sail number in whichever of black and white reads better on it; the hull colour; the name on both sides of the hull in its `nameArt` style and `nameColour`; and the life jacket on its sailor. Tom Tom keeps its photographed livery.
- **Lettering and simple motifs only.** The 19 styles are in `src/render/sabot/livery.ts`: words in a system typeface plus a generic shape (flames, a shield, a koru, notes, a monkey face, bolts, a comic burst, paw prints, a manta, a swordfish, a setting sun, a snake, stencil bridges, stripes, a fingerprint, a swash, a beam). No logos or characters; a test checks that the only text drawn is the boat's own name.
- **Two-up.** Just Cruisin carries two sailors. The second child sits close behind the thwart, at the forward end of the cockpit, with the helm 18 cm aft of a single-hander's seat. It moves across and ducks with the boat, and hikes when the helm does, hands on knees. In a tack the crew crosses first and the helm 0.45 s after. Rival helms sit out to windward but never ask for full hiking, so the pair is only seen hiked right out through the art-check hook.
- **Why not forward of the thwart.** The first build sat the crew there, and the review found its hips inside the centreboard case as it crossed (club series 4, tick 4438). The case fills the middle of the boat from under the thwart to within 12 cm of the foredeck's bulkhead. Crossing over it, or over the thwart, leaves at most 42 cm under the boom, and a back folded that flat ends in the bulkhead or the mast. `tests/crew-clearance.test.ts` checks every skinned vertex of the crew against the case, the thwart, the foredeck and the mast on every tick of five club races.
- **Textures.** A rival's hull atlas is 1024 × 512 (Tom Tom's layout at half size) and its sail 512 × 1024. Hull, sail and sailor-kit textures are cached per roster boat and counted by use: `syncRivalViews` builds the new models before letting go of the old, boats in both fleets keep theirs, and textures nobody uses are kept for the next race up to a cap, then disposed.
- **Measured** on 12 December 2026 AEDT, headless Chrome with Metal on an M3 Pro: the six-boat club fleet with the two-up boat, four painted and four plain runs alternating, three times over. The boats' update cost between 0.04 ms less and 0.04 ms more per frame painted than plain (budget 0.3 ms), and the renderer's submission between 0.17 ms less and 0.05 ms more (budget 0.5 ms), so neither difference is larger than the spread between runs. Over eight different club line-ups 48 hull and sail textures were painted and 22 freed, and the GPU held at most 60 textures against 44 with the first fleet.
- **Checks.** `tests/livery.test.ts` and `tests/e2e/liveries.spec.ts`, which also saves close-ups of every boat under `.artifacts/screens/liveries/`. Art checks: `?debugCam=portlivery&debugBoat=2`, `window.__tomtom.dress([...names])` and `?liveries=off`.
- **Limits.** Typefaces are whatever the device has (Impact, Snell Roundhand, Marker Felt and the like on Apple devices, with fallbacks), so lettering differs between platforms. The two-up helm follows the sim's weight 0.45 s late at all times, so that the crew crosses ahead of it. While the capsule stand-ins are shown the pair still cross together.

### M8 — A longer course with laps (2026-12-12)
The owner asked for a longer course and a few laps round the buoys.

- **Course.** The course is data (`Course` in `src/sim/boat.ts`): marks in order, each kept to starboard, and a lap count. The top mark is 36 m past the start line (the prototype's buoy was 24 m), 6.5 m to starboard. The bottom mark is 22 m behind the line, 1.5 m to port. Each lap goes round the top mark (a gybe) and the bottom mark (a tack). The last lap ends at its top mark, and boats finish back through the line. Learn races are 2 laps and club races 3.
- **Rounding.** A mark is rounded exactly as the prototype rounded its buoy, measured from the mark in the direction boats sail when they reach it (`fromMark`). The top mark's numbers are the prototype's, so `tests/parity.test.ts` still replays the prototype race to 1e-6 on `PROTOTYPE_COURSE`.
- **Who follows the next mark.** Rival pilots, mark-room, penalty clearance, the coach, the HUD ("Top mark · lap 1/3"), the camera, replay moments (one per rounding) and the 3D buoys.
- **Times.** On the autopilot a learn race takes about 138 s and a club race about 250 s for Tom Tom, with the fleet home by 300 s. A club race is called off 500 s after the start (was 180 s), and closes 90 s after Tom Tom finishes (was 50 s).
- **Stored data.** The best-time, ghost and club-series storage keys are new, so results from the one-buoy course do not carry over.
- **Fixtures.** `tests/fixtures/learn-script.json` is a new keyboard-only learn race round the laps. `club-script.json` was re-recorded. `reference-script.json` stays the prototype's race.
- **Pilot fixes found on the way.** A boat that misses the line and sails back out now keeps going until it has room to turn, instead of circling outside the line's end. Rivals start bearing away from a buoy 1.9 m abeam (was 1.65 m), after an inside boat dodging the outside boat at the top mark came within 1.05 m of it.
- **Acceptance.** Every boat gets round every mark of every lap in 30 club line-ups and the learn race (`tests/race-rules.test.ts`). The bottom mark is rounded the mirrored way and calls the next lap (`tests/course.test.ts`). The browser replays a learn race lap by lap with the HUD showing each leg (`tests/e2e/race.spec.ts`).
- **Review (GPT-6.2 Sol, `c5f577f`), all fixed.** A capsize now rights the boat where it went over, 3 m clear of any buoy, on the same leg: the prototype's reset put it 12 m before its next mark, which after the bottom mark cut a learn race from 133 s to 104 s. Mark-room is decided again when either boat of a pair rounds, so a boat sailing to the other mark no longer owes rule-18 room at the one it left. Progress through a rounding only goes up, so following the arc round a buoy no longer loses a place. Replay notes describe the rounding and leave the tack or gybe to its own moment. The prototype-script generator now records on the prototype's course.
- **Not checked by a person.** Whether 3 laps (about 4 minutes) is the right length for Toby, and how the bottom mark's tack feels to sail.

## Junior sailing update, 12 December 2026 AEDT

- The launch screen offers an untimed First sail, a two-lap race and the six River ladder challenges. First sail waits for the player to steer to starboard, centre the rudder and ease the sheet. It awards no ladder stars.
- The race shows where to steer, the sheet range that fills the sail on keyboard, and a tip after each rounding. The finish shows peak speed and the share of the race sailed with a full sail.
- Sail panels fill at different times after a tack. The mast and foot stay pinned. A replay seek resets hull roll and pitch. Returning from a challenge restores the sailor’s pose. Long races retain up to 256 pose checkpoints.
- Check the lesson, pause and return controls with `tests/e2e/launch.spec.ts`. Use `tests/e2e/ladder.spec.ts` for the club unlock and `tests/e2e/race.spec.ts` for the two laps. Check the sail and replay in `tests/render.test.ts` and `tests/sailor-replay.test.ts`. Keep the prototype parity test unchanged.

## Lane Cove fleet photos

- Match the ten rigs to the owner’s photos by sail number. Preserve the race roster, including Kekipi for 7043, where the partly obscured hull lettering looks different. The two boats named Need for Speed have different sails. Only 7081 has the photographed yellow numbers.
- Keep the numbered sail photos out of the public game assets. Retain the river banner for Coach lessons.
- Keep the existing rival texture sizes. Check the coloured numbers against the sailcloth in `tests/livery.test.ts`, inspect 7116 from both sides and check the walkway from the water with `?debugCam=club`.

### M9 — River course, gusts and wind arrows (2026-12-13)
The owner asked for marks that are not straight up or down wind, a much longer course that follows the river's curve, windier and lighter patches shown as darker water, and no arrows on the sail: only faint wind arrows moving over the water.

- **Course.** `RACE_MARKS` in `src/sim/boat.ts`: the top mark upwind of the line, the reach mark across the river, the bottom mark down the bend and the wing mark back towards the start. Each mark has an `approach` bearing, and rounding is measured in that frame. Leg bearings in the 030° race wind: beat 075° (45° off), reach 150° (120°), run 228° (162°), reach 317° (73°), beat 075°, and home on a broad reach at 255° (135°). Every mark and leg stays at least 80 m from the bank (`tests/environment.test.ts`), and every leg is at least 15° off the wind for each race wind (`tests/river-course.test.ts`). Two laps round five marks from start to finish is about 400 m of rhumb lines, 2.1 times the old learn course.
- **Laps.** 2 in both races. On the autopilot a learn race takes about 330 s and club races 380 to 460 s, against 138 s and 250 to 340 s before. Three club laps took about 600 s, and rivals ran out of time. The club race is called off 900 s after the start and closes 150 s after Tom Tom finishes.
- **Gusts.** `src/sim/gusts.ts`: 12 Gaussian patches on a 170 m repeating tile, seeded per race, each a gust or a lull of up to ±30%, drifting downwind at 0.08 m/s per knot and breathing slowly. `stepSailor` multiplies the local wind by it, as it does the wind shadow, and adds the speed change on top of the prototype's speed model. `updateBoat` is unchanged. The prototype course and the lessons sail without gusts. The water shader evaluates the same patches from uniforms: gusts are darker cat's-paws and lulls are lighter, glassier water.
- **Arrows.** The airflow, drive, boom-target and chevron arrows round the rig are gone. `src/render/wind-arrows.ts` draws 240 small arrows just above the water round where the camera looks, in one instanced draw call. They point downwind, and drift, grow and brighten with the local wind, gusts included. Reduced motion holds them still. Lessons show them too. The speed under the boat and the coach's sheet words beside the boom stay.
- **Pilot and rules.** The upwind-entrance rule only applies within 15 m of a mark, so rivals no longer zigzag up a long beat. A boat doing a penalty turn just upwind of a mark gets clear of it first.
- **Stored data.** New best-time, ghost and club-series keys, so results from the two-mark course do not carry over.
- **Tests.** `?timeScale=` (1 to 8) runs more fixed ticks per frame, so the browser tests replay whole races faster with the same result.
- **Not checked by a person.** Whether a 5 to 6 minute race is right for Toby, and whether the gust patches are easy to read on a laptop screen.

### M10 — Finish, reward sounds and river life (2026-12-13)
The owner asked for a pass over the core race loop for a 10-year-old learner: UX, visuals, sound, realism. A full race played in headless Chrome showed four flat spots. The finish was a plain card that ranked the sailor and gave one criticism. No sound rewarded anything. Powerboats passed in silence. Nothing on the river was alive except the sailors.

- **Skill stars.** `MomentLog.stars()` in `src/replay/moments.ts` gives three stars for how the race was sailed, whatever the place: a start within 3 s of the horn, a full sail for 75% of the race, and boat handling (no capsize, no buoy struck after the start, flatter than 20° for 85% of the race). Only a finisher earns any. With nobody at the helm for two minutes the boat keeps a full sail 94% of the time and does not finish, so it scores nothing. The recorded learn race earns all three. That race never heels past about 20° in 9 knots, so in a learn race the handling star turns on staying dry and clear of the buoys. The heel share is there for the stronger breeze of the club series, and has not been measured there.
- **Finish card.** The trophy is gold, silver or bronze by place. The three stars pop in one after another with what was done or what to try. The logbook keeps top speed, a wash star for each wash crossed bow first, and one line that starts "Coach's tip:". Wash stars are the reward the briefing promises for crossing a wash well; they are counted apart from the three skill stars. `src/stars.ts` saves the best count for each course in this browser, and the briefing shows it on the Sprint and Full river buttons. Scripted replays save nothing.
- **Confetti.** `src/celebrate.ts` fires paper in signal-flag colours from both lower corners when Tom Tom crosses the finish: 70 pieces a side for a win, 44 for second or third, 26 otherwise, and 60% of that on low quality. It draws on its own 2D canvas, costs the 3D scene no draw calls, stops within seven seconds and does nothing under reduced motion.
- **Countdown.** The last five seconds show as big numerals, then "GO!" for 1.2 s. A learn start pips at 10 s and at each of the last five seconds (it used to pip at 2 and 1). Club starts keep their flag horns and no pips.
- **Capsize coaching.** The HUD says "Capsized! Hang on. Your sailor is pulling on the centreboard to right her." and then "Back up! Next time, ease the sheet as she tips." The boat rights herself, so the first line describes the righting and asks for no key. The sim's own log lines are unchanged, so replays and tests still match.
- **Sounds.** A rising two-note chime for each mark Tom Tom rounds. A three-note sparkle for a start within a second of the horn and for a bow-first wash crossing. A fanfare after the finish horn, longer for a win. A powerboat engine for the speedboat, cruiser and RiverCat, each at its own pitch, panned to its side and louder as it nears, so a sailor hears traffic before the wash arrives. A gull call in about three of every ten nine-second windows, chosen from the tick so a replay hears the same birds.
- **Gulls.** `src/render/gulls.ts` flies six silver gulls in circles that follow the boat, 4.4 to 8.4 m up, flapping a few beats and then gliding. All six are one mesh moved on the CPU: one draw call and 60 triangles. Reduced motion and the art-check views go without them.
- **Tests.** `tests/stars.test.ts` (stars, countdown text, confetti), `tests/gulls.test.ts`, and new cases in `tests/audio.test.ts`. `tests/e2e/race.spec.ts` checks the countdown, the one burst of confetti and the finish card. `tests/e2e/audio.spec.ts` counts the pips, chimes and fanfare and samples the engine level during a pass.
- **Review (GPT-6.2 Sol, on the uncommitted tree over `1e4b379`), all fixed.** The handling star now reads the hull's own buoy contact on every racing tick, the finishing one included, so a capsize or a clipped pin on the tick a push carries the boat home is counted, and a rival's knock on the same tick cannot hide a buoy. A boat that sails over the line is flagged home before the sim checks the buoys, so the log checks the pins itself on that one tick. The step that ends with the horn counts as waiting, so a capsize or bump in it is forgiven like any other before the start. The capsize line no longer tells the player to pull a centreboard they have no key for. Watch replay clears the finish confetti. Countdown pips land on their exact tick at any frame rate. The briefing's wash reward is named a wash star. A Club result, which also carries the points table, lays each star tile out as one row: the card fits a 1280×720 window again (682 px, was 735). On a phone on its side the table tightens and the trophy goes, which takes the card from 535 px to 393 px and puts the buttons on an 844×390 screen; a 568×320 screen still scrolls to reach them. The reviewer could not start a browser, so its visual review is incomplete.
- **Mark roundings (owner's report, same day).** The owner reported marks not picking up a sailor going round them. The rounding was the prototype's three gates, all within 10 m of the buoy: 5 m before it with the buoy 1.45 m to starboard, 2.5 m past it, then across to the far side still 1.6 m past it. A 2 m turn, a 14 m turn and a boat that tacked in from beyond the buoy all left it to starboard and scored nothing (`tests/rounding.test.ts` failed on those before the change). `checkRaceProgress` in `src/sim/boat.ts` now also follows the boat's bearing round the mark (`Boat.markAngle`) and scores a rounding once she has gone round the right way and is 1.7 m clear to the far side, at any distance. The wrong way round counts backwards and has to be unwound. A scrape still means once more round. The gates are unchanged and still score first, and a boat through the first two that swings wide but is coming back in is left to the third, so the recorded learn and club races replay to the same tick. Review of this change (GPT 6.2 Sol) found four faults, all fixed: the gates could score a boat still a turn the wrong way round (they now need the turn unwound); the bearing froze during a Club penalty turn or righting (`followMark` now runs on those ticks too); a hull touch on the mark did not void a winding rounding (`Boat.markScraped`, set by touching the buoy or passing within 1.15 m of it, blocks the winding route until she is back behind the mark); and a retry after a scrape inherited an extra turn (the scrape no longer adds one: the bearing starts afresh once she is back on the approach side). A second look found three more: a touch on a tick the race skips left the gates standing (the touch now sets the gates back to the start inside `followMark`), and the fleet's pilots, who steer the gates, could be stuck circling with a wrong-way turn on the books and had two rivals' roundings shift in the learn fixture. Rivals (`boat.entry` set) are therefore not followed and are scored by the gates alone, exactly as before; the winding rule is for the sailor. Accepted as is: righting after a capsize can move the boat clear of the buoy (she did pass it), and the winding route has no distance limit, so a boat that circles the mark at 40 m counts. The owner's exact case has not been confirmed. The steering guide still sends a boat that overshoots back to the entrance; it does not yet know she can carry on round.
- **Not checked by a person.** Nobody has listened to the new sounds. The chimes and fanfare are plain bell tones at known pitches. The engine and the gull are the ones most likely to need tuning by ear, in `MOTORS` in `src/audio/mix.ts` and `gull()` in `src/audio/engine.ts`. Whether the star thresholds are fair for Toby also needs a playtest.

## Coach lessons, 12 December 2026 AEDT (issues #1 to #4)

- **Where.** Six lessons in `src/challenges/` (`tack-lesson.ts`, `wind-lab.ts`, `gybe-lesson.ts`, `balance.ts`), opened from the River ladder menu and the end of First sail. They sit outside the star ladder, so adding them locks nobody out of the club series. No clock, no stars.
- **Guided or on your own.** A lesson is a list of steps. In a guided run a step can hold the boat still (`wait`) until the player uses the control it names; on your own nothing waits and only warnings show. R restarts with the same conditions, side and mode.
- **Both tacks.** The tack, gybe, breezy and wave lessons build from a `side`, so the starboard-tack run is the exact mirror of the port-tack one.
- **Seats.** The tack and gybe lessons latch the sailor's side: A or D moves them across and they stay there, so the player has to move after the boom crosses. The balance lessons move one seat per tap along five positions across and four along.
- **Views.** O or the view button switches between the chase camera and a view from straight above. Above, the wind's source is at the top for the tack and gybe, and the bow for the wind lab and balance lessons. The HUD's wind arrow follows the view.
- **Sim changes, lesson-only.** A wind with `responsive: true` scales heel by (speed / 9 kn)^1.5 and boat speed by its square root. Race winds don't set it and multiply by exactly 1, so the parity and fixture replays are unchanged. The downwind wave is lesson code: it lifts the stern every 5 s, and where the sailor sits at the crest decides whether the bow buries (`trimPitch`, drawn by the boat model) or the boat surfs. Trim drag is now `trimDrag()` in `src/sim/boat.ts`, with the same arithmetic.
- **Keys.** Q, E, Z and X are new input keys for the wind lab; races ignore them. V already toggles the spoken coach, so the view uses O.
- **Checks.** `tests/lessons.test.ts` sails every lesson on both tacks, guided and on your own, with a keyboard-only sailor, and shows that leaving out the skill never finishes. `tests/e2e/lessons.spec.ts` sails all six in Chrome and checks the checkpoint pause, the view switch, the mirrored attempt, the wind lab's prediction and touch pads, and the balance pictures.
- **Not checked by a person.** A Sabot coach still has to check the cues against the rig (issues #1 to #4 each ask for this), and #1 asks for a first-time playtest. Tracked in a follow-up issue.

## Open items

Status 2026-12-12: M1–M7 built, merged on `t3/c52fb5fe` and cross-family reviewed; every review's important findings closed. Not pushed.

**Waiting on the owner**
- Play, listen and feel check with Toby (handling, sound, sailor, river, ladder, club series). Nothing has been judged by a person yet.
- Whether SwordFish's sail number really is 7000 (same as Tom Tom on the club list).

**Deferred (from the last GPT-6.2 Sol re-check of `58b8054`; edge cases, not crashes)**
1. Changing fore/aft trim still allocates cockpit data per frame.
2. Hull bob and capsize roll still ease per rendered frame rather than per sim tick.
3. Sailor hands briefly leave the gear during a capsize and very fast A/D switching (motion limiter); rival sailors never hike fully.
4. Club races close 90 s after Tom Tom finishes (50 s before the lap course). A slow rival can still be on the run to the line then and score DNF. Revisit if Toby sees many DNFs.
5. Boat names such as Need for Speed and Luigi are trade marks as words; fine for a family game, check before publishing.

# Tom Tom

Sail one of 20 Australian Sabots on the Lane Cove River in Sydney. Sprint takes you round three orange marks and home through a finish line of its own. Pick one, two or three laps in the briefing; two is the default. Full river goes round the top, reach and bottom marks, then sails a clockwise upriver loop round the south, upriver and north marks back to the top mark, before the leg home. It takes about six to seven minutes. The whole club fleet races it, 20 rival Sabots starting in three rows, and a speedboat, a cruiser and the RiverCat ferry all cross it. River laps sails two laps of the top, reach, bottom and wing marks, as Full river did before, and keeps its saved best time, ghost and stars. Club races sail the same laps. Keep each orange buoy to starboard (your right) and finish between the two yellow buoys. A green chevron with its distance hangs over the line or buoy you are sailing for.

Keep clear of the powerboats. A powerboat sounds its horn when a Sabot is in its path ahead: the speedboat beeps twice, the cruiser gives a blast on its air horn and the RiverCat a long, deep one. The rowing crews just shout "Hey!". A collision throws the crew into the water and ends the race for any Sabot it hits, including your rivals. The crew swim back and sit on the upturned hull, and the wreck stays in the way, so steer around it. In free sailing the boatshed lends you a new boat.

If you see **MARK HIT!**, go back and round the numbered buoy again. Keep it on your right. The reminder clears when the turn counts.

A tap on a steering key nudges the bow; holding it builds up to a full turn, and letting go brings the rudder back to the middle. Build up speed before you tack. Hold the helm over as the bow crosses the wind, then centre it on the new course. If you start too slowly, the rudder has less grip and the turn takes longer.

The game is built for a 10-year-old who is learning to sail. The breeze is a north-easterly, 9 knots in a learn race. Watch the faint arrows on the boatshed map to see which way it blows. On the water, look for dark ripples in gusts and lighter, glassy patches in lulls.

## Production

GitHub Actions deploys [Tom Tom](https://tomtom.seankoji.com) after the build and tests pass on `main`. The deploy job uploads the checkout directly to Vercel. Pull requests skip deployment.

Set the GitHub Actions secret `VERCEL_TOKEN` to a token with access to the `tom-tom` project on the `seankoji` team. To retry, open **Actions → Game checks** for the latest push to `main` and rerun the failed job. Older runs skip deployment once `main` advances.

## Analytics

[tomtom.seankoji.com](https://tomtom.seankoji.com) counts page views of the game with Google Analytics 4, measurement ID `G-MB898FFD6J`. [`src/analytics.ts`](src/analytics.ts) loads the tag after the page has loaded, and only when the hostname is `tomtom.seankoji.com`, so previews, local builds, tests and the iPad app send nothing. The credits, privacy and support pages are not counted.

The game sends no custom events, race data or names. The page address and referrer are sent without their query strings. Google also receives browser and device details and the IP address (from which it estimates an approximate location), and sets `_ga` cookies. Google signals and ad personalisation are off. Enhanced measurement is a setting on the GA4 property, not in this code. It was turned off on 23 December 2026, and must stay off to keep to page views only. The tag sends the page view as soon as it reads `js`, so `src/analytics.ts` queues its settings before that. [The privacy page](public/privacy.html) tells players this.

## iPad app

The same game also ships as an iPad app through TestFlight. Push a tag such as `ipad-v1.0.0` on a commit in `main` to build and upload it. [docs/ipad.md](docs/ipad.md) covers the one-time Apple setup, releases and local builds.

## Tom Tom Studio

Open [Tom Tom Studio](https://tomtom.seankoji.com/?studio) or try the [side view](https://tomtom.seankoji.com/?studio&debugCam=abeam). Anyone with the URL can use the controls. Changes stay in your browser. Press backquote to hide or reopen Studio. In development the shortcut also works without `?studio`.

Choose **Freeze** to hold the scene while you adjust the river, sky, lighting, boat or camera. **Show original** switches to the starting settings. **Show edits** restores your changes. Hiding Studio resumes play and keeps your edits active.

Name a preset and choose **Save preset** to keep it in this browser on this origin. **Export JSON** downloads the settings for sharing. Reloading starts with the game's defaults. Handling controls affect only your boat in free sailing. Resetting them leaves the boat where you sailed it.

Run `npm run build` and then `node tools/check-studio.mjs` or `node tools/check-studio.mjs high` to check the production build in Chrome.

## Play

```sh
npm ci
npm run dev
```

Open the address Vite prints (usually http://localhost:5173).

Select **Change boat** on the start screen to try the club’s Sabots. Pick one from the list or use the arrows, then press **Pick this boat**. The game remembers your choice in this browser. Each boat handles the same way. Your stars and best time carry over, and each boat keeps its own club series. The default is Tom Tom (sail 7000, hull 9).

Choose a difficulty on the home screen. You can change it in the race briefing or while paused.

- **Easy** (2-up) lets you steer with the tiller while your crew trims the sail.
- **Normal** (1-up) gives you the tiller and mainsheet in steady wind.
- **Hard** (1-up) adds small wind shifts and moving patches of stronger and lighter wind. Watch the white trails to spot gusts and lulls.

In races and free sailing, the boat balances automatically and adjusts the centreboard. Release the steering keys to straighten the rudder. On Normal and Hard, sheet in before you gybe. If the sheet is still out when the boom swings across, it is a crash gybe and knocks the boat. The coach warns you when you are running dead downwind with the sheet out. On Easy your crew handles the sheet, so you can't crash-gybe.

Choose **First sail** to practise turning to starboard, centring the rudder and easing the sheet. The boat waits while you find each control.

**Race now** opens the boatshed briefing. Choose a course and check the wind and buoy order. You start behind the line with 15 seconds to go, already sailing across toward it. Hold ← to turn up toward the wind until the bow points between the yellow buoys, then let go. On Easy and Medium she stops turning there by herself before the start, so holding too long cannot stall her (press again to turn further). Turn any time in the first few seconds and you cross just after the horn. A boat left alone sails past the end of the line. If you're over early, get the whole boat back behind the line and cross again.

The last five seconds count down in big numbers, with a pip for each. When you finish, the card shows up to three skill stars, wherever you placed:

| Star | How to earn it |
| --- | --- |
| Start | Cross the line within 3 seconds of the horn. |
| Sail trim | Keep the sail full for 75% of the race. |
| Boat handling | No capsize, no bumped buoy, and the boat flatter than 20° for 85% of the race. |

Only a boat that finishes earns stars. The boatshed briefing shows your best for each course. Under the stars, the card gives your top speed and one tip from the coach for next time.

After you finish, the rest of the fleet sails home at speed. Press **Time sheet** on the finish card for a simplified copy of the club's race time sheet: every boat's sail number, division, elapsed time and place, with the margins between the first three. The **Season** tab totals points for every race this sailor has finished, on the club's pointscore scale: 30 for first, 24, 19, 15 and so on down to 1 for 15th.

On the north-up minimap, the white arrow shows your boat and the mint line points to the next mark. Keep orange buoys on your right. Any turn that leaves a buoy on your right counts, tight or wide; if you scrape it, go round once more. White wisps drift downwind just above the river. Longer, faster trails mean stronger wind.

Keep the sheet marker in the gold band to fill the sail. The red part of the wind clock shows where the bow is too close to the wind. When a speedboat, cruiser or RiverCat goes by, point your bow into the white waves to earn a wash star, listed under your skill stars on the finish card. You hear its engine, on the side it comes from, before the wash reaches you. A chime marks each buoy you round, and gulls circle and call over the river. Pause and choose **Course map** to check your position.

**River ladder** has six short games. Read the goal before you press **Set sail**. You can also start a club series straight from the dock. Each sailor has a separate scorebook in this browser. Choose a sailor in the clubhouse before racing. Finish three series in the same boat for a season cup.

**Free sail** lets you choose a breeze and explore without a clock. Find four buoys in any order, cross the wash and catch gusts on Hard. For a local race with a friend, choose the two-player game. Share a keyboard, use controllers or take turns against a ghost.

With an Xbox controller, steer with the left stick, pull RT to sheet in or LT to ease, and use the right stick in balance lessons. Press Menu for button assignments, stick sensitivity and vibration.

After a race, choose **Watch replay**, pick a moment and press **Try this bit**. You take over up to five seconds earlier. Practice leaves your scorebook, best times and ghost alone.

**Coach lessons** open from the River ladder menu and from the end of First sail. Each lesson has steps and no clock, and earns no ladder stars. **Guided** stops the boat at each checkpoint until you use the control the coach names. **On your own** gives no hints and doesn't stop. R starts the lesson again in the same conditions.

| Lesson | What you practise |
| --- | --- |
| Tack to the buoy | Point into the wind and watch the sail flap. Then sail to an upwind buoy with one tack: steer through the wind, duck the boom and move across. Try it from either tack. |
| Wind lab | Turn the wind with Q and E and change its strength with Z and X, while the boat holds her heading. Then hold the wind steady and turn the boat. Guided runs ask you to predict what will happen first. |
| Gybe round the buoy | Sheet in, turn your stern through the wind, stay low as the boom crosses and sail to the yellow mark. A gybe with the sheet out, or with your weight on the old side, is a crash gybe. |
| Balance: light air, breezy upwind, downwind wave | Hold W, A, S or D (or two together) to choose any of the nine spots; release to sit in the middle. Pictures of the hull from the side and from behind show the trim, the heel and the drag. |

Press O, or the view button, to watch a lesson from above (heading and wind) or close behind (boom and sailor). Each step starts in the view that suits it until you choose one.

| Control | Keyboard | Touch |
| --- | --- | --- |
| Steer | ← → | Helm pads |
| Centre the rudder | Space or C | Centre |
| Sheet in / ease | ↑ / ↓ | Sheet in / Ease |
| Move your weight (balance drills) | W A S D | Fwd / Port / Stbd / Aft |
| Raise or lower the centreboard (drills) | B | Board |
| Turn the wind / change its strength (wind lab) | Q E / Z X | Wind ⟲ ⟳ / Lighter, Stronger |
| View from above or close (lessons) | O | View button |
| Mute | M | Speaker button |
| Pause and see controls | Escape | Pause button |
| Restart | R | Pause, then Restart |

Touch devices and low-core laptops default to low quality, and rendering resolution scales automatically to hold smooth frame pacing. Switch any time from **Settings → Graphics**, or add `?quality=low` / `?quality=high` to override. On high quality **Settings → Picture** chooses between Smooth, which keeps the frame rate up by drawing the river a little smaller than the window, and Sharp, which draws every pixel and suits a faster computer (`?sharp=1`, or `?sharp=0` for Smooth). Until you choose, the game starts Smooth, turns Sharp during a race where the graphics card has time to spare, and goes back if frames then run late. The on-screen tiller, rope and pads appear on touch screens, then follow what you use: a tap on the screen shows them and a sailing key on a keyboard hides them. `?touch=1` or `?touch=0` pins them on or off.

## How it is built

- `src/sim/`: the sailing model and race rules. Plain TypeScript with no browser code, stepped at a fixed 60 ticks per second, so a recorded race always replays the same way.
- `src/render/`: Three.js scene: water, boats, sailor, camera, course marks and the river.
- `src/audio/`: sound synthesised with the Web Audio API. `mix.ts` decides what should sound from the race state; `engine.ts` plays it.
- `src/input.ts`, `src/hud.ts`, `src/main.ts`: keyboard and touch input, the on-screen display, and the game loop.
- `src/replay/moments.ts` scores the skill stars from the race as it is sailed, and `src/stars.ts` keeps the best for each course. `src/celebrate.ts` draws the finish confetti on its own 2D canvas.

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

The owner supplied the view from the boat shed in `public/fleet/river.jpg`. Sounds are synthesised in code. The boat, sail and course marks are modelled in code from photos of the real boat. `public/lane-cove-river-view.jpg` is a generated image of the river based on the owner's photos. Players reach the full list of sources and licences from the "Credits" link in the game, which opens `public/credits.html`.

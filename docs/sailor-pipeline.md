# Sailor model and motion

Written 11 December 2026 AEDT (Claude Fable 5.2). Covers `art/sailor/`, `public/sailor.glb` and
`src/render/sabot/sailor*.ts`.

Status: first authored pass for M3. The automated checks below pass. Nobody has yet accepted the look or
the motion in play.

## What ships

`public/sailor.glb` (542 KB) holds one skinned mesh of 14,064 triangles, a 27-joint rig and one embedded
1024 × 1024 PNG. It has no animations and uses no glTF extension. The game poses the rig from the sailing
state on every sim tick, so nothing is baked.

Toby and the three rivals are copies of this one model. Copies share the geometry; each has its own
skeleton and its own kit texture.

## Rebuild

```sh
python3 art/sailor/run.py            # writes public/sailor.glb and art/sailor/receipt.json
python3 art/sailor/run.py --sheet    # also renders inspection images to .artifacts/sailor/sheet/
```

Needs `python3` with numpy and Pillow, and Blender (found at `/Applications/Blender.app`, on `PATH`, or
through the `BLENDER` variable). Built with Blender 5.4.0 Alpha on an M3 Pro; no GPU is needed. A run takes
about 15 seconds. The first run downloads the inputs (about 4 MB) from the pinned MakeHuman commit into
`art/sailor/inputs/`, which Git ignores.

| Step | File | What it does |
| --- | --- | --- |
| Inputs | `mh_source.py` | Fetches the ten MakeHuman files and checks each against its pinned SHA-256. A changed file stops the build. Hashes and licence: `art/sailor/CREDITS.md` |
| Body | `body.py` `source()` | Shapes a child from three macro targets in equal thirds plus half the slim target, scales it to 1.40 m, places 27 joints from MakeHuman's joint markers, regroups its skin weights onto them, and pushes the surface out for the life jacket, shorts and hair |
| Decimate | `decimate_blender.py` | Blender's Decimate modifier takes the body from 22,112 to about 12,600 triangles. The face and hands keep most of their detail. Skin weights ride through as vertex groups |
| Dress | `body.py` `dress()` | Maps each triangle to the atlas and adds the authored parts: eyes, booties, cap |
| Paint | `atlas.py`, `layout.py` | Paints the texture with numpy. `layout.py` holds every outline (hem, cuff, hairline, jacket edge) as a function, and the shaping and the painting both call it, so a painted edge sits on the shaped one |
| Export | `export_glb.py` | The project's own GLB writer. Blender's glTF add-on is not used |

`receipt.json` records the output's size, hash and triangle count, the joint positions and the input hashes
the build read.

The rig's bind pose is MakeHuman's own A-pose and every joint has an identity rest rotation, so the runtime
can give each joint a rotation in the boat's frame directly.

## The character

A ten-year-old boy, 1.40 m, slim, with dark hair showing under a grey baseball cap. The kit follows the
owner's photo of Toby in a baseball cap: red life jacket with black webbing, navy long sleeves with orange
forearms, dark shorts, neoprene booties. The head is 5% larger than MakeHuman's child, which reads as
slightly stylised.

The face is MakeHuman's own child face. Skin tone, hair colour, eyebrows and build were chosen by looking
at the photos; the face geometry was not fitted to them (see Limits).

### Kit colours

The texture's RGB holds Toby's kit. Its alpha channel is not transparency: it names the kit region of each
texel (jacket, straps, cap, sleeves, cuffs, shorts), and the material is opaque. For a rival, the game
repaints those texels in the rival's colours and keeps the painted shading (`kitTexture` in
`sailor-asset.ts`). Toby's colours are `TOBY_KIT` in `sailor.ts` and `KIT` in `atlas.py`; a test compares
the two.

## Motion

`sailor-pose.ts` decides the pose from the sailing state and is pure numbers. `sailor-rig.ts` places the
trunk and head and solves the limbs. `sailor-ik.ts` is the two-bone reach.

| Sailing state | What the sailor does |
| --- | --- |
| `weight` at the default 0.42 | Sits side-on on the windward gunwale, angled a little toward the bow, feet on the cockpit floor |
| `weight` toward ±1 | Slides out and leans back: hips at the gunwale, shoulders outboard, legs nearly straight, insteps hooked under the hiking strap on the centreline |
| `fore` | Moves up to 24 cm forward or aft |
| Boom over the head, or about to sweep across it | Drops off the gunwale into the cockpit and folds forward until the cap is below the boom. The duck starts before the boom moves: nearly head to wind with the helm still over (or nearly by the lee in a gybe), the sailor already treats the boom as crossing. A second check each tick sinks the hips further if the boom is over the head anyway |
| `weight` crossing zero (a tack or gybe) | Crosses low, facing forward, ahead of the tiller's end. The old steering hand keeps the extension, which passes behind the back |
| Seated on the new side | Changes hands over 0.75 s: the new aft hand comes to the extension, then the other takes the sheet |
| `recover > 0` (capsize) | Lets go, ends up in the water beside the cockpit, upright in the world, holding the thwart, legs kicking. Rolls back in low while she is still well over, then sits up to windward |
| All the time | Glances at the telltales, the next mark and ahead on a 9 s cycle; breathes |

The steering hand holds the tiller extension where `boat.ts` draws it, and the forward hand holds the
mainsheet where the rope runs. Hauling in the sheet pulls that hand back toward the chest. Each hand turns
so its knuckles lie along what it holds.

The hold on the extension has to be within the arm's reach of the shoulder and within the extension's
70 cm of the tiller's end. Usually that is by the hip. When the arm cannot reach there, the hold slides
toward the reachable end of the extension's travel. When even that is out of reach (hiked out or sitting
forward with the helm hard over), the back leans toward the tiller until the hand is on the extension;
the lean is found from the solved arm's own shortfall, so it is exact. Halfway through a change of hands
both hands go to one shared hold.

Each arm is solved afresh every tick, starting from the hold: nothing solved last tick is fed back in.
Two things are carried between ticks, each eased toward where the new tick wants it: which way the
elbow points and how the hand is turned on the wrist. That keeps the elbow from jumping when its
preferred direction swings past the arm's own line. A hold passing through the shoulder is kept a
forearm's length off it.

The boom brings a ceiling down over the head as it closes in, and the hips sink and the back folds under
that ceiling at a limited pace, so a late duck is a quick movement. Only with the boom already over the
head do they go all the way in one frame.

The boat model gained a hiking strap (`hull.ts`) for the feet to hook under.

### Pace

The sim moves the weight across the boat in a quarter of a second, centres the helm in one tick and resets
the whole boat when it rights her. The sailor follows at a body's pace, in two stages.

The solver paces what it asks for. The sailor's place in the boat follows the sim's weight at up to 1.9 m/s
for the hips and 5.5 rad/s for the trunk, along the same path, so crossing takes about 0.6 s. The elbow's
swing, the wrist's turn and the head's turn to look each have a top speed. A hold is kept a forearm's
length off the shoulder by a push that is continuous in the hold's position; the earlier one jumped the
hold from one side of the shoulder to the other. The chest's facing comes from the fold of the back, so
folding past the horizontal no longer rolls the trunk over. A look further round than the neck turns stops
at the edge of its reach. The boom is not looked for beyond the angle the sheet stops it at.

The drawn pose then follows the solved one (`follow` in `sailor-rig.ts`). In one sim tick (1/60 s) no joint turns
more than 23° in the boat's frame, the hips travel at most 5.5 cm and each elbow at most 7.5 cm. A pose
solved within those limits is drawn exactly as solved, which is the case all through an ordinary tack.
When the sim jumps, the drawn pose takes a few ticks to catch up: the hands leave the extension and the
sheet and come back to them. The lines are drawn to where the hands are. `state.behind` is above zero on
those ticks.

### Posed by sim tick

A pose carries on from the pose before it: the eased weight, the duck, the change of hands, the elbows and
the limits above. That history advances once per sim tick at the sim's fixed 1/60 s, never per rendered
frame. `BoatView.step(boat, tick)` poses the sailors and `BoatView.update` only draws them, so a frame that
covers two ticks poses twice and a frame that covers none poses nothing. The sailor at a tick is therefore
the same at 30, 60 and 144 Hz. A step for any tick but the next one starts afresh, in the pose that tick's
state asks for on its own.

A replay has to show the sailor live play showed at each tick, and a run-up of a few seconds does not get
there. The solver has states that last. A sailor who ducked to leeward stays folded under the boom for as
long as the boom is over the head, and with the weight thrown from side to side the steering hand is
whichever it last was. So `PoseTrack` (`src/render/pose-track.ts`) keeps how every sailor stood at every
120th tick of the race being sailed (`SailorRig.remember`). A replay that jumps puts the sailors back as
they stood at the mark before the tick asked for (`recall`) and poses at most 120 ticks from there. Playing
forward, it poses every tick. If the marks belong to sailors that are gone, because a model loaded or was
rebuilt since, the replay poses from its start instead. The ghost poses every tick of its own race.

A sailor is still while the sim is: on the result screen, in a paused replay and behind the challenge menu
the breathing and glances stop with the boat.

### Seats and kit

A sailor has a seat (`cockpitFor` in `sailor.ts`). `helm` sails alone. The two-up boat (Just Cruisin) has a
`crew` at the forward end of the cockpit, close behind the thwart, and a `helm-two-up` 18 cm aft of where a
single-hander sits. The crew is the same rig with `crew` set: it sits, hikes, ducks and swims from the same
sim state, holds neither the extension nor the sheet, and rests its hands on its knees.

Nobody sits forward of the thwart. The centreboard case fills the middle of the boat from under the thwart
to within 12 cm of the foredeck's bulkhead, so the only way across there is over the case, and from on top
of the case or the thwart a back folded flat enough to pass under the boom ends in the bulkhead or the
mast. Behind the thwart the floor is clear. The crew crosses it crouched, hips level with the thwart's top,
back folded forward over the thwart and head over the case, with its knees out to the sides and its elbows
level or above. Its feet stay aft of the thwart. Where its head passes, the boom carries no blocks, so its
ceiling is the bare spar.

The helm and the crew cross the same floor, so the helm follows the sim's weight 0.45 s late and draws
back 10 cm as it ducks. The crew is across before the helm reaches the middle. The crew makes 10% of the
sim's fore-and-aft movement and the helm 30%.

`hull.ts` exports the thwart, the centreboard case, its capping and the lowered board's head as the boxes
they are built from (`COCKPIT_SOLIDS`), with the bulkhead and the mast, for the seats and for the checks.

A roster boat's sailors wear its life jacket colour (`kitFor` in `livery.ts`), with a cap and sleeves that
are the same for that boat every time. Their repainted textures are cached by boat and seat
(`kitTextures` in `sailor-asset.ts`), so a boat that races again is not repainted.

### Loading and the stand-in

`Sailor` (`sailor.ts`) keeps the interface the boat model already used: `group`, `update`, `tillerHand`,
`sheetHand`, `dispose`. It shows the capsule-built `ProceduralSailor` until `sailor.glb` has loaded, and
keeps it if loading fails. `?sailor=standin` forces the stand-in. The stand-in takes its seat from the same
`cockpitFor`. As the crew it sits close behind the thwart with a hand on each knee and its feet aft of the
thwart, and reaches for neither the extension nor the sheet.

## Checks

- `tests/sailor.test.ts` (Vitest, no browser): the reach puts a limb's end on a reachable target; pose
  selection for sitting, hiking, crossing, fore and aft, boom threat, change of hands and capsize; the
  model's size, triangle, texture and joint budgets; and the full rig on the real skeleton read from
  `sailor.glb`. On that skeleton the steering grip, read from the posed bones, lies on the extension as
  `boat.ts` draws it (`extensionDrawn`), and the other grip within 1 cm of the sheet. Three checks sail
  the real sim tick by tick: A, W and Left held (the palm stays within 70 cm of the tiller's end), a tack
  and a gybe through the change of hands, and A and Right for 5 s then the helm centred (the steering
  forearm never turns more than 30° in a frame).
- `tests/e2e/sailor.spec.ts` (Playwright, real GPU): screenshots from the `abeam`, `cockpit` and `quarter`
  cameras of sitting, hiking, the duck, the crossing, starboard tack settled, in the water and climbing
  back, saved under `.artifacts/screens/sailor/`. It samples every frame of a tack and a gybe and requires
  the cap to be below the boom whenever the boom is over it or crosses it between two frames, with at
  least one such sample in each. It checks the drawn skeleton's grip against the drawn extension, that the
  ghost's sailor is see-through with an opaque-alpha texture, and the cost of four boats.
- `tests/sailor-motion.test.ts`: every joint and both elbows from tick to tick on the shipped skeleton,
  through a capsize with its righting and a second capsize, a capsize let go of, a tack with the hiking
  held, the weight thrown from side to side every 0.1, 0.2 and 0.5 s, and the same with the helm thrown over
  and centred. No joint may turn more than 25° nor an elbow travel more than 8 cm in a tick, and the hands
  must be back on the extension and the sheet at the end.
- `tests/sailor-replay.test.ts`: the cap and the steering grip at a tick are within 1 mm whether the race
  is drawn at 30, 60 or 144 Hz, for Tom Tom and for the ghost, and within 1 mm of live play after a replay is
  jumped to a tick, played to it at four times the speed, or taken back to it from the end. The races are a
  tack, a capsize that goes over twice and the weight thrown about. It also checks that a replay taken back
  poses from the mark before and not from the start.
- `tests/crew-clearance*.test.ts`: the crew's skin, worked out on the CPU from the model's own weights, on
  every tick of five club races with the two-up boat (series 4, 15, 27, 30 and 35), across a sweep of every
  seat, and through a capsize. No vertex may be inside the thwart, the centreboard case, the foredeck or
  the mast. In the water the hands may be on the thwart. The cap stays under the spar, and the helm's head
  stays more than 22 cm from the crew's hips and chest.
- `tests/sailor-standin.test.ts`: the stand-in helm reaches for the extension and the sheet; the stand-in
  crew has a hand on each knee and sits where the rigged crew does.
- `tests/helpers/sailor-harness.ts` holds what those share: the skeleton, the skin, a race sailed tick by
  tick, and the solids a vertex can be inside.
- `art/sailor/test_mh_source.py`: a download reaches the input cache only after its pinned hash is verified.
- `window.__tomtom.sailor(i)` reports a boat's sailor as last drawn, including `boomClear` and
  `extensionOff`; `window.__tomtom.ghostSailor()` reports how the ghost's sailor is drawn.

Measured on 11 December 2026 AEDT in headless Chrome with Metal on an M3 Pro: four boats with rigged
sailors cost 0.22 to 0.29 ms of CPU per frame (budget 1.0 ms); the least clearance under the boom was 8 cm
through a tack and 8 cm through a gybe; and the held tiller extension and sheet moved at most 5 cm per
60 Hz frame through the tack.

## Limits

- **Likeness.** The owner asked for the real child rather than a generic face. This pass matches what the
  photos show at their resolution: build, skin tone, dark hair, cap and kit. The face itself is MakeHuman's
  child face from an even blend of its three macro targets, not a likeness. A closer face needs closer
  photos and a decision on the blend, which is `SHAPE` in `body.py`.
- **Second photo.** The close-up photo shows a different day's kit: a black cap and a teal rash vest with
  lime shoulders. The model follows the agreed kit, which matches the other baseball-cap photo. Changing
  `TOBY_KIT` and `KIT` covers the cap and sleeve colours; the lime shoulder panels would need painting.
- The life jacket and shorts are shaping on the body surface, not separate shells. The arm holes have a
  slightly ragged painted edge at the side of the chest.
- There are no normal or roughness maps, no eyelashes and no facial animation. The mouth does not open.
- One joint curls the four fingers at the knuckles and one at the middle joints; the hands stay closed.
- The forearm has no twist joint, so a sharply turned wrist shows as a twist at the wrist.
- The sailor is behind the sim when the sim moves faster than a body. With the weight thrown from side to
  side every 0.2 s for 6 s the sailor never reaches either side, and on 12 of those 360 ticks the drawn pose
  was behind the solved one, so a hand was off what it holds. Through a capsize, the righting and a second
  capsize it was behind on 30 ticks. Measured on 12 December 2026 AEDT.
- The solver alone still asks for up to 51° of a joint in one tick going into a capsize and up to 33° in a
  fast change of side. The drawn pose caps both at 23°. An ordinary tack is drawn as solved, and a gybe is
  behind on one tick.
- The two-up helm moves 0.45 s after the sim's weight at all times, so it also hikes that much late.
- The stand-in helm and crew cross together and overlap in the middle of the boat. Only the rigged pair
  take turns.
- The crew's cap passes 3.5 cm under the spar in the five club races checked. The clearance check is on
  vertices against boxes, so it does not see the helm and crew touching each other except by the one joint
  distance above, and it does not check the hull's own shell, the boom or the sail.
- Climbing back in after a capsize, the sailor's back briefly overlaps the foot of the sail while the boat
  is still well over.
- In a capsize the sailor does not go round to the centreboard. The sim rights the boat in 1.85 s, which
  is too short for that.
- The sim moves the boat when it resets after a capsize; the sailor eases to the new seat over about a
  third of a second.
- The checks measure positions. Whether the timing feels right at speed is the owner's call.

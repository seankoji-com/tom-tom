// Australian Sabot model: Tom Tom in its own livery, and each rival painted as its club boat.
// Contract (keep stable for main.ts):
//   createBoatModel(livery, quality) → BoatView, whose group is added to the scene by main.ts.
//   BoatView.step(boat, tick): called once for every sim tick the boat is shown through, with that tick's state.
//     It poses the sailors, whose poses carry on from tick to tick.
//   BoatView.update(boat, frame): called once per rendered frame with the latest sim state. It draws.
// Orientation rules are in ./frame.ts. The parts live in ./sabot/.
import {
  AlwaysStencilFunc, Color, CylinderGeometry, DoubleSide, EqualStencilFunc, Euler, Group, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  MeshPhysicalMaterial, Object3D, Quaternion, ReplaceStencilOp, Vector3,
  type BufferGeometry, type Material, type Texture,
} from "three";
import { HULL_FLIGHT, hullPose, placeThrow, WreckDebris, wreckOrigin, type Throw } from "./wreck";
import { Rescue } from "./rescue";
import type { Boat } from "../sim/boat";
import { unit } from "../sim/math";
import { TICK } from "../sim/race";
import { climbing, splashdown, spunAngle, thrownDistance } from "../sim/wash";
import { TOM_TOM, type FleetBoat } from "../sim/fleet";
import { COCKPIT_STENCIL, heelFor, toWorld, yawFor, type Quality } from "./frame";
import {
  BOARD_TRAVEL, BOOM_LEN, BOOM_Y, boomBlockAt, ease, EXTENSION_LEN, extensionDrawn, MAST_Z, RUDDER_MAX, RUDDER_Z, smoothstep,
  TILLER_LEN, TILLER_Y,
} from "./sabot/dims";
import {
  buildBoom, buildCentreboard, buildExtension, buildHull, buildRudder, buildWaterMask, CENTRE_SHEET, GRP, keel, SHEET_TAIL, STERN_TAIL,
  stationAt, STERN_SHEET, STRAP_ENDS,
} from "./sabot/hull";
import { mixHex, shadeHex } from "./sabot/colour";
import { hullLiveryTexture, kitFor, liveryKey, liveryTextures } from "./sabot/livery";
import { Ropes } from "./sabot/rope";
import { Sail } from "./sabot/sail";
import { mastRibbon } from "./sabot/ribbon";
import { Sailor, TOBY_KIT, type SailorKit, type SailorLook, type SailorMemory } from "./sabot/sailor";
import { capsizeRoll } from "./sabot/sailor-pose";
import { dimSkyLight } from "./sabot/skylight";
import { contactPoints, gelcoat } from "./sabot/hull-material";
import { Strap } from "./sabot/strap";
import { hideInside, lensFade, playerAt, rivalShare } from "./sabot/lens-fade";
import { underwater } from "./sabot/underwater";
import { hullAtlas, ropeTexture, sailTexture } from "./sabot/textures";

export type Livery =
  | { kind: "tomtom" }
  /**
   * A rival. With its roster entry (`fleet`) it is painted as that club boat: sail cloth, hull colour, its
   * name in its own style on both sides, and its sailors' life jackets. Without one it is a plain hull in
   * `colour` under a white sail.
   */
  | { kind: "rival"; number: string; colour: string; fleet?: FleetBoat };

export interface BoatFrame {
  tick?: number;
  /** Jumping in a replay or changing course invalidates the previous wave and roll. */
  jump?: boolean;
  time: number;
  dt: number;
  /** Water height under the boat, metres, if the water module provides one. */
  waterHeight?: number;
  /** Slope of the water under the hull, up toward the bow and up toward starboard, for boats near enough to see it. */
  waterSlope?: { fore: number; side: number };
  /** Distance from camera in metres, used for rival detail LOD (omitted in art-check views). */
  cameraDistance?: number;
  /** Where the camera is in the scene, for thinning out a rival it is all but touching. */
  lens?: Vector3;
}

export interface BoatView {
  group: Group;
  rig: Group;
  /** The boat's sailor, for checks: whether the rigged model has loaded and what it is doing. */
  sailor: Sailor;
  /** The second child in a two-up boat, sitting forward; null in a single-hander. */
  crew: Sailor | null;
  /** The painted hull atlas and sail cloth this model draws with, for checks. */
  hullMap: Texture;
  sailMap: Texture;
  sail: Sail;
  /**
   * Applies `apply` to every mesh of the model, now and whenever another is attached. The rigged sailor
   * loads after the boat is built, so a look given only to the meshes present at the time would miss it.
   */
  style(apply: (mesh: Mesh) => void): void;
  /** The two ends of the tiller extension as it is drawn, in the boat's frame, for checks. */
  extensionRod(from: Vector3, to: Vector3): void;
  /**
   * Poses the sailors for a sim tick, from that tick's state. Their poses carry on from the tick before, so
   * this is called for every tick in turn, however many of them a rendered frame covers; then what is drawn at
   * a tick is the same at any display rate. After a jump to another tick the sailors start afresh from it.
   */
  step(boat: Boat, tick: number, stride?: number): void;
  /** Forgets the sailors' poses so far: for when the model is given another race to show. */
  restart(): void;
  /** Dresses the helm and the crew: a girl with a ponytail, or a boy. Null leaves that sailor as they are. */
  setLooks(helm: SailorLook | null, crew: SailorLook | null): void;
  /**
   * What the sailors' next poses carry on from, to be put back with `recall`: the model then goes on from the
   * tick it was remembered at as it did then. `recalls` says whether it can be put back, which it cannot once
   * a sailor is another model than the one that remembered (the rigged one having loaded since).
   */
  remember(): BoatMemory;
  recalls(memory: BoatMemory): boolean;
  recall(memory: BoatMemory): void;
  /** Draws the boat for a rendered frame. The sailors are drawn as last posed by `step`. */
  update(boat: Boat, frame: BoatFrame): void;
  /** Objects that only matter in the main pass (hidden during water reflection pass for speed). */
  readonly noReflect: readonly Object3D[];
  dispose(): void;
}

/** A boat model's pose memory: its helm's and, in a two-up boat, its crew's. */
export interface BoatMemory {
  helm: SailorMemory;
  crew: SailorMemory | null;
}

export function fleetLivery(boat: FleetBoat): Livery {
  return boat === TOM_TOM ? { kind: "tomtom" }
    : { kind: "rival", number: boat.sail, colour: boat.livery.sail, fleet: boat };
}

export interface BoatOptions {
  twoUp?: boolean;
  player?: boolean;
  riverStudy?: boolean;
  /** The model will be drawn see-through, as the personal-best ghost is. */
  seeThrough?: boolean;
}

// Textures shared by every boat are made once and kept for the life of the page.
let plainAtlas: Texture | null = null;
let tomtomAtlas: Texture | null = null;
let studyAtlas: Texture | null = null;
let sheetRope: Texture | null = null;
let built = 0;
/** Metres from the camera past which a rival's sailor is drawn in fewer triangles. */
const FAR_SAILOR = 6.5;

/** Coloured sailcloth is toned down a little: lit from both sides it otherwise reads paler than the roster's colour. */
const CLOTH_IN_SUN = 0.8;

const RIVAL_KITS: Omit<SailorKit, "straps" | "shorts">[] = [
  { jacket: 0xc79408, cap: 0x162c52, sleeves: 0x202329, cuffs: 0x202329 },
  { jacket: 0x12408f, cap: 0xa9a9a3, sleeves: 0x58131c, cuffs: 0x58131c },
  { jacket: 0xbe4d08, cap: 0x141d1a, sleeves: 0x143735, cuffs: 0x143735 },
];

const UP = new Vector3(0, 1, 0);
const tillerTip = new Vector3();
const boomAft = new Vector3();
const boomFore = new Vector3();
const tail = new Vector3();
const fall = new Vector3();
const wreckInverse = new Matrix4();
const wreckTurn = new Quaternion();
const aim = new Vector3();
/** Seconds after the hit at which a wreck is drawn when it is shown still: long after everything has settled. */
const STILL_WRECK_SECONDS = 60;
let wrecksStill = false;
/**
 * Show wrecks still, as they end, rather than played out (for reduced motion): the crew are then posed sitting on
 * the hull as well as drawn there.
 */
export function showWrecksStill(still: boolean) {
  wrecksStill = still;
}

const probe = new Object3D();
const probeAt = new Vector3();
const beside = new Vector3();
const seat = new Vector3();
const tilt = new Euler();
const turn = new Quaternion();
const held = new Quaternion();
const groupTurn = new Quaternion();

/** Signed shortest turn from angle a to angle b, radians. */
const turnTo = (a: number, b: number) => ((b - a + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;

/**
 * Places a sailor thrown clear of a wreck as they swim back to the upturned hull, climb on and sit on it, legs over
 * the side, until rescued (src/sim/wash.ts climbing). Works in the scene's frame, where `object` already sits at the
 * point placeThrow gave it: the boat's group tilts with the waves, so heights in its frame would lift or sink a
 * swimmer a few metres off. `hull` is the hull's pose (./wreck.ts hullPose) and `spun` the sign of its roll.
 */
function perch(object: Object3D, plan: Throw, boat: Boat, age: number, time: number, crew: boolean, group: Object3D,
  rig: Object3D, hull: { lift: number; roll: number; pitch: number }, spun: number) {
  const w = boat.wreck!;
  const { swim, climb, stroke } = climbing(age, crew);
  // Swim to the side of the hull nearer where they came up, judged once, as the swim starts.
  const from = splashdown(crew) + 0.3;
  const origin = wreckOrigin(boat, age);
  const thrown = thrownDistance(from);
  const then = { ...boat, x: origin.x + w.push.x * thrown, z: origin.z + w.push.z * thrown,
    heading: origin.heading + spunAngle(from, w.spin) };
  placeThrow(probe, plan, then, from, time, probeAt);
  const at = toWorld(then.x, then.z, 0, beside);
  const yaw = yawFor(then.heading);
  const side = (probe.position.x - at.x) * Math.cos(yaw) - (probe.position.z - at.z) * Math.sin(yaw) >= 0 ? 1 : -1;
  // Helm aft and crew forward, so two on one side sit apart. The hull is upside down: below her keel in her own
  // frame is on top of her bottom here.
  const z = crew ? -0.3 : 0.32;
  // Chest-deep: the life jacket holds head and shoulders out, and a swimmer leaning into her
  // stroke rides a little higher. The group stands at the water's height plus the wreck's lift.
  const water = group.position.y - hull.lift - 0.12 + 0.08 * stroke + 0.04 * Math.sin(time * 1.8 + (crew ? 2 : 0));
  beside.set(side * 0.85, 0, z).applyMatrix4(group.matrixWorld).setY(water);
  seat.set(-side * 0.36, keel(stationAt(z)) - 0.12, z).applyMatrix4(rig.matrixWorld);
  group.getWorldQuaternion(groupTurn);
  const forward = probeAt.set(0, 0, 1).applyQuaternion(groupTurn);
  const groupYaw = Math.atan2(forward.x, forward.z);
  // A sailor faces along their own +Z.
  const inward = groupYaw - side * Math.PI / 2;
  let facing: number;
  if (climb > 0) {
    // Hauling up onto her bottom and across it together, then turning round to sit facing out.
    object.position.lerpVectors(beside, seat, smoothstep(0.15, 0.85, climb));
    object.position.y = beside.y + (seat.y - beside.y) * smoothstep(0, 0.7, climb);
    facing = inward + side * Math.PI * smoothstep(0.4, 1, climb);
  } else {
    const dx = beside.x - object.position.x, dz = beside.z - object.position.z;
    const heading = Math.hypot(dx, dz) > 0.3 ? Math.atan2(dx, dz) : inward;
    facing = heading + turnTo(heading, inward) * smoothstep(0.6, 1, swim);
    object.position.lerp(beside, swim);
    object.position.y = water;
  }
  // Upright in the water; once aboard, rocking with the hull.
  object.quaternion.setFromAxisAngle(UP, facing);
  held.copy(groupTurn).multiply(turn.setFromEuler(tilt.set(hull.pitch, 0, hull.roll - spun * Math.PI)))
    .multiply(turn.setFromAxisAngle(UP, facing - groupYaw));
  object.quaternion.slerp(held, climb);
}

export function createBoatModel(livery: Livery, quality: Quality, options: BoatOptions = {}): BoatView {
  const tomtom = livery.kind === "tomtom";
  const study = tomtom && !!options.riverStudy;
  const detailed = tomtom || options.player;
  const high = quality === "high";
  const serial = built++;
  const group = new Group();
  group.rotation.order = "YXZ";
  // Small pitch and roll (wave bob, capsize) go on an inner group so the outer one keeps the frame.ts contract.
  const rig = new Group();
  rig.rotation.order = "YXZ";
  group.add(rig);

  // A roster boat's painted textures are shared by key: made once, kept while any model of that boat is
  // alive and for a while after, so the next race with the same boat finds them ready.
  const fleet = livery.kind === "rival" ? livery.fleet : undefined;
  const key = fleet ? liveryKey(fleet) : "";
  const twoUp = options.twoUp ?? false;
  // Single-handers carry the centre mainsheet; the two-up boat sheets from the stern, clear of its crew.
  const sheet = twoUp ? STERN_SHEET : CENTRE_SHEET;
  const sheetBlock = new Vector3(...sheet.block);
  /** The ratchet block the sheet's tail comes out of to the hand: the sailors pull toward it. */
  const ratchet = new Vector3(...sheet.ratchet);
  const owned: { dispose(): void }[] = [];
  const shared = (part: string, make: () => Texture) => {
    const texture = liveryTextures.acquire(key + part, make);
    owned.push({ dispose: () => liveryTextures.release(key + part) });
    return texture;
  };

  // Materials.
  const atlas = study ? (studyAtlas ??= hullAtlas(true, true))
    : tomtom ? (tomtomAtlas ??= hullAtlas(true))
    : fleet ? shared(":hull", () => hullLiveryTexture(fleet))
    : (plainAtlas ??= hullAtlas(false));
  const paint = { map: atlas, vertexColors: true, side: DoubleSide };
  const painted = options.riverStudy
    ? new MeshPhysicalMaterial({ ...paint, roughness: .42, clearcoat: .65, clearcoatRoughness: .19 })
    : new MeshStandardMaterial({ ...paint, roughness: .5 });
  const lightTime = { value: 0 };
  // The hull's own copy of the paint carries the cockpit's shadows and the non-skid; rudder and board do not.
  const contacts = contactPoints();
  let hullPaint = painted;
  if (options.riverStudy) {
    // A rival far off is drawn in this plain copy: only the player's carries wear there (its rudder and board).
    gelcoat(painted as MeshPhysicalMaterial, { time: lightTime, detail: high && !!options.player });
    if (high) {
      hullPaint = painted.clone();
      gelcoat(hullPaint as MeshPhysicalMaterial, { time: lightTime, detail: true, contacts, rival: !options.player });
      owned.push(hullPaint);
      // A rival goes without the gelcoat's second layer of gloss, which is worked out for every pixel of a fleet.
      if (!options.player) for (const material of [painted, hullPaint]) Object.assign(material, { clearcoat: 0, roughness: .3 });
    }
  }
  const soft = new MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
  const metal = new MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.85 });
  owned.push(painted, soft, metal);
  const add = (parent: Group, geometry: BufferGeometry, material: MeshStandardMaterial, shadows = true) => {
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    parent.add(mesh);
    owned.push(geometry);
    return mesh;
  };

  // Hull and fixed fittings.
  // Rival colours are darkened a little so that, lit by sun and sky, they read as the entry colours.
  // A roster hull is gelcoat in its own colour, held below full brightness as Tom Tom's white is.
  const hullColour = tomtom ? new Color(GRP)
    : fleet ? new Color(fleet.livery.hull).multiply(new Color(GRP))
    : new Color(livery.colour).multiplyScalar(0.7);
  // A rival is seen from a few metres at the nearest, and twenty of them at once: a third of the triangles do for her.
  const stations = high ? (detailed ? 32 : 20) : 14;
  const hull = buildHull(hullColour, stations, sheet, fleet?.livery.rig, tomtom, study, !!options.riverStudy);
  const hullShell = add(rig, hull.painted, hullPaint);
  const hullSoft = add(rig, hull.soft, soft);
  const strap = new Strap(hull.soft, STRAP_ENDS, hull.strap.start, hull.strap.count);
  const hullMetal = add(rig, hull.metal, metal);

  // Rudder and tiller turn about the pintles on the transom.
  const rudder = new Group();
  rudder.position.set(0, 0, RUDDER_Z);
  rig.add(rudder);
  const helmParts = buildRudder(tomtom);
  add(rudder, helmParts.painted, painted);
  // The player sees the blade carry on under the water; added after the draw order below is set.
  const sunk = high && options.player && !options.seeThrough
    ? underwater(helmParts.painted, atlas, rig, RUDDER_Z - 0.03, () => group.position.y) : null;
  if (sunk) owned.push(sunk.material);
  const rudderHardware = helmParts.hardware ? add(rudder, helmParts.hardware, metal) : null;
  const extension = tomtom ? add(rig, buildExtension(), soft, false)
    : add(rig, new CylinderGeometry(.009,.011,EXTENSION_LEN,6).translate(0,EXTENSION_LEN/2,0),metal,false);
  const centreboard = add(rig, buildCentreboard(tomtom), painted);

  // Boom, sail and telltales swing together about the mast.
  const boomPivot = new Group();
  boomPivot.position.set(0, BOOM_Y, MAST_Z);
  rig.add(boomPivot);
  const cloth = fleet ? shadeHex(fleet.livery.sail, CLOTH_IN_SUN) : undefined;
  const boom = buildBoom(cloth ? mixHex(cloth, "#ffffff", 0.16) : undefined, sheet, study);
  add(boomPivot, boom.metal, metal);
  const boomSoft = add(boomPivot, boom.soft, soft, false);
  let sailArt: Texture;
  if (fleet) sailArt = shared(":sail", () => sailTexture({ number: fleet.sail, full: false, cloth, rig: fleet.livery.rig }));
  else {
    sailArt = sailTexture({ number: tomtom ? "7000" : livery.number, full: tomtom, study });
    owned.push(sailArt);
  }
  const sail = new Sail({
    study: options.riverStudy,
    texture: sailArt,
    opaqueNumbers: fleet?.livery.rig?.cloth === "black",
    columns: high ? (detailed ? 14 : 10) : 6,
    rows: high ? (detailed ? 26 : 18) : 10,
    telltales: detailed ? "sim" : "none",
    creases: high,
  });
  // The helm needs a clear sightline through the laminate, even in a borrowed Sabot.
  if (options.player && !options.seeThrough) sail.mesh.material.opacity = options.riverStudy ? .93 : .9;
  boomPivot.add(sail.mesh);
  if (sail.telltaleMesh) boomPivot.add(sail.telltaleMesh);
  const ribbon = options.player && !options.seeThrough ? mastRibbon() : null;
  if (ribbon) {
    rig.add(ribbon.mesh);
    owned.push(ribbon.mesh.geometry, ribbon.mesh.material, ribbon.mesh.material.map!);
  }

  // Mainsheet through four blocks, two under the boom and two on the boat (layout above): tied to the after boom
  // block → down under the plain boat block → up over the forward boom block → down through the ratchet block →
  // the hand → the tail lying on the floor.
  sheetRope ??= ropeTexture("#eceef0", "#3566c8");
  const cut = high ? (detailed ? 1 : 0.7) : 0.5;
  const ropes = new Ropes(
    [
      { segments: Math.round(6 * cut), radius: 0.006 },
      { segments: Math.round(6 * cut), radius: 0.006 },
      { segments: Math.round(6 * cut), radius: 0.006 },
      { segments: Math.round(10 * cut), radius: 0.007 },
      { segments: Math.round(18 * cut), radius: 0.0065 },
    ],
    high ? (detailed ? 6 : 4) : 3,
    sheetRope,
  );
  rig.add(ropes.mesh);

  const kit: SailorKit = study ? { ...TOBY_KIT, cap: 0x244f86, cuffs: 0x2a3f66, jacket: 0xa9141c }
    : tomtom ? TOBY_KIT
    : fleet ? kitFor(fleet)
    : { ...RIVAL_KITS[serial % RIVAL_KITS.length], straps: 0x16171a, shorts: 0x20232b };
  // The rigged sailor loads after the boat is built, so it is given the boat's draw settings, and any look
  // asked for through style(), when it arrives.
  const styles: ((mesh: Mesh) => void)[] = [];
  // A rival near the lens thins out, so it never hides Tom Tom (./sabot/lens-fade.ts). Not on low quality,
  // whose tablets draw dearer when a shader may throw pixels away.
  const fading = high && !options.player && !options.seeThrough;
  const lensShare = { value: 1 };
  const solids: Material[] = [];
  const fade = (material: Material) => lensFade(material, lensShare, (solid) => { solids.push(solid); solid.transparent = lensShare.value < 1; });
  const dress = (mesh: Mesh) => {
    mesh.renderOrder = -2;
    dimSkyLight(mesh);
    if (fading) fade(mesh.material as Material);
    for (const apply of styles) apply(mesh);
  };
  const sailor = new Sailor(kit, {
    phase: serial * 2.3, seeThrough: options.seeThrough, dress, detail: high,
    seat: twoUp ? "helm-two-up" : "helm", kitKey: fleet ? key + ":helm" : undefined,
  });
  rig.add(sailor.group);
  // A two-up boat carries a second child forward, who hikes and ducks with the helm.
  const crew = twoUp
    ? new Sailor(fleet ? kitFor(fleet, 1) : { ...kit, jacket: 0xe63239 }, { phase: serial * 2.3 + 4.1, seeThrough: options.seeThrough, dress, detail: high, seat: "crew", kitKey: fleet ? key + ":crew" : undefined })
    : null;
  if (crew) rig.add(crew.group);

  // Draw order: boat first, then an invisible lid over the cockpit that marks the stencil
  // buffer (see COCKPIT_STENCIL in ./frame.ts). The water skips marked pixels, so the sea
  // never shows inside the hull, while spray and other boats still depth-test normally.
  group.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    if (child !== sail.mesh) child.renderOrder = -2;
    if (child.material instanceof MeshStandardMaterial) dimSkyLight(child);
  });
  // Mark visible player cloth in a separate stencil bit. Both yarns can
  // show through the laminate, but never through a hull or a nearer sail.
  if (ribbon && sail.telltaleMesh) {
    const clothBit = 2;
    sail.mesh.renderOrder = 5.5;
    Object.assign(sail.mesh.material, {
      stencilWrite: true, stencilRef: clothBit, stencilWriteMask: clothBit, stencilZPass: ReplaceStencilOp,
    });
    sail.telltaleMesh.renderOrder = 6;
    Object.assign(sail.telltaleMesh.material, {
      transparent: true, depthWrite: false, depthTest: false, stencilWrite: true,
      stencilRef: clothBit, stencilFunc: EqualStencilFunc, stencilFuncMask: clothBit, stencilWriteMask: 0,
    });
  }
  const lidMaterial = new MeshBasicMaterial({
    colorWrite: false, depthWrite: false, side: DoubleSide,
    stencilWrite: true, stencilRef: COCKPIT_STENCIL, stencilFunc: AlwaysStencilFunc, stencilZPass: ReplaceStencilOp,
  });
  const lid = new Mesh(buildWaterMask(stations), lidMaterial);
  lid.renderOrder = -1;
  rig.add(lid);
  owned.push(lid.geometry, lidMaterial);
  if (sunk) rudder.add(sunk);
  if (fading) {
    group.traverse((child) => {
      if (child instanceof Mesh && child !== lid) fade(child.material as Material);
    });
    fade(hullPaint);
  }

  // Sub-pixel/skinned details skipped during the planar water reflection pass (keeps hull + sail + boom reflections crisp).
  const noReflect: Object3D[] = [
    hullSoft, hullMetal, extension, centreboard, boomSoft, ropes.mesh, lid, sailor.group,
    ...(crew ? [crew.group] : []),
    ...(rudderHardware ? [rudderHardware] : []),
    ...(sail.telltaleMesh ? [sail.telltaleMesh] : []),
    ...(ribbon ? [ribbon.mesh] : []),
  ];
  for (const obj of noReflect) obj.userData.noReflect = true;
  if (!options.player) group.userData.rivalReflectDist = 38;

  // Run down by a powerboat (./wreck.ts): what is thrown off, from where it belongs, and the splinters and splashes.
  const plans: { object: Object3D; plan: Throw }[] = [
    // The helm is thrown high over the side the powerboat hit, the crew higher still over the other. Down, they swim
    // back and climb onto the upturned hull (perch), or wait in their life jackets for the RIB after the RiverCat.
    { object: sailor.group, plan: { from: [0, 0, 0], push: 2.4, side: 1.5, up: 8.5, turns: 2, float: 0.22 } },
    ...crew ? [{ object: crew.group, plan: { from: [0, 0, 0], push: 1.7, side: -2, up: 10, turns: 2.5, float: 0.22 } satisfies Throw }] : [],
    // The rig is torn off and ends lying flat on the water; the rudder spins away astern.
    { object: boomPivot, plan: { from: [0, BOOM_Y, MAST_Z], push: 1.6, side: -1.4, up: 5, turns: 1, float: 0.06, flat: true } },
    { object: rudder, plan: { from: [0, 0.1, RUDDER_Z], push: -1.2, side: 2.6, up: 6.5, turns: 3, float: 0.02, flat: true } },
  ];
  const throws: { object: Object3D; plan: Throw; home: Object3D; position: Vector3; quaternion: Quaternion }[] = plans.map(({ object, plan }) => ({
    object, plan, home: object.parent!, position: object.position.clone(), quaternion: object.quaternion.clone(),
  }));
  const splashes = Array.from({ length: throws.length + 1 }, () => ({ at: new Vector3(), since: -1 }));
  let debris: WreckDebris | null = null;
  let rescue: Rescue | undefined;
  let wrecked = false;
  const restore = () => {
    if (!wrecked) return;
    wrecked = false;
    rescue?.group.removeFromParent();
    for (const thrown of throws) {
      thrown.object.visible = true;
      thrown.home.add(thrown.object);
      thrown.object.position.copy(thrown.position);
      thrown.object.quaternion.copy(thrown.quaternion);
    }
    lid.visible = ropes.mesh.visible = extension.visible = true;
    if (sunk) sunk.visible = true;
    debris?.group.removeFromParent();
  };
  /**
   * Draws the wreck `age` seconds after the hit, over the pose update() has just set. The thrown parts and the
   * debris are placed where they are in the scene, but stay inside the boat's group, undoing its own move and
   * turn: hidden or disposed with the boat, they go with it.
   */
  const drawWreck = (boat: Boat, age: number, time: number) => {
    const w = boat.wreck!;
    if (!wrecked) {
      wrecked = true;
      for (const thrown of throws) group.add(thrown.object);
      lid.visible = ropes.mesh.visible = extension.visible = false;
      if (sunk) sunk.visible = false;
    }
    const hull = hullPose(age, Math.sign(w.spin) || 1, time);
    group.position.y += hull.lift;
    rig.rotation.set(hull.pitch, 0, hull.roll);
    group.updateMatrixWorld();
    const toBoat = wreckInverse.copy(group.matrixWorld).invert();
    const unturn = group.getWorldQuaternion(wreckTurn).invert();
    splashes[0].since = age - HULL_FLIGHT;
    splashes[0].at.copy(group.position);
    const ferry = w.kind === "RiverCat";
    if (ferry) {
      rescue ??= new Rescue();
      rescue.update(boat, age);
      if (!rescue.group.parent) group.add(rescue.group);
    } else rescue?.group.removeFromParent();
    throws.forEach((thrown, i) => {
      const swimmer = ferry && (thrown.object === sailor.group || thrown.object === crew?.group);
      const flight = 2 * thrown.plan.up / 9.8;
      const plan = swimmer ? { ...thrown.plan, push: 6.14 / flight, side: (i ? -1 : 1.1) / flight } : thrown.plan;
      const splash = splashes[i + 1];
      splash.since = placeThrow(thrown.object, plan, boat, age, time, splash.at);
      thrown.object.visible = true;
      if (swimmer && splash.since >= 0) {
        rescue!.passenger(thrown.object, age, i === 1);
        splash.at.copy(thrown.object.position).y = 0;
      }
      if (!ferry && splash.since >= 0 && (thrown.object === sailor.group || thrown.object === crew?.group))
        perch(thrown.object, plan, boat, age, time, thrown.object === crew?.group, group, rig, hull, Math.sign(w.spin) || 1);
      thrown.object.position.applyMatrix4(toBoat);
      thrown.object.quaternion.premultiply(unturn);
    });
    if (ferry && rescue) {
      rescue.group.position.applyMatrix4(toBoat);
      rescue.group.quaternion.premultiply(unturn);
    }
    debris ??= new WreckDebris(hullColour);
    if (debris.group.parent !== group) {
      group.add(debris.group);
      debris.group.matrixAutoUpdate = false;
    }
    debris.group.matrix.copy(toBoat);
    debris.group.matrixWorldNeedsUpdate = true;
    debris.update(wreckOrigin(boat, age), w.push, age, time, splashes);
  };

  // Smoothed motion that is purely visual.
  let pitch = 0;
  let roll = 0;
  /** How fast she is rolling and pitching on the waves, radians per second. */
  let rollPace = 0;
  let pitchPace = 0;
  const deck = { roll: 0, pitch: 0, height: 0, speed: 0 };
  let lastWater: number | null = null;
  let heave = 0;
  let wasRecovering = false;
  let lastHeel = 0;
  let sailParity = serial & 1;
  const phase = serial * 1.9;

  /** Key points of the gear in the hull frame for a sailing state: the boom's two blocks, the tiller's end. */
  const gear = (boat: Boat) => {
    const helm = boat.steer * RUDDER_MAX;
    boomBlockAt(boat.boom, sheet.boom[1], sheet.drop, boomAft);
    boomBlockAt(boat.boom, sheet.boom[0], sheet.drop, boomFore);
    tillerTip.set(-Math.sin(helm) * TILLER_LEN, TILLER_Y, RUDDER_Z - Math.cos(helm) * TILLER_LEN);
  };

  return {
    group,
    rig,
    sailor,
    crew,
    hullMap: atlas,
    sailMap: sailArt,
    sail,
    noReflect,
    style(apply) {
      styles.push(apply);
      group.traverse((child) => {
        if (child instanceof Mesh) apply(child);
      });
    },
    extensionRod(from, to) {
      from.copy(extension.position);
      to.set(0, extension.scale.y * EXTENSION_LEN, 0).applyQuaternion(extension.quaternion).add(from);
    },
    step(boat, tick, stride = 1) {
      gear(boat);
      // A wreck drawn still is drawn as it ends (see update), so its crew are posed as they are by then.
      const posed = wrecksStill && boat.wreck ? boat.wreck.tick + Math.round(STILL_WRECK_SECONDS / TICK) : tick;
      sailor.step(boat, posed, tillerTip, ratchet, stride);
      crew?.step(boat, posed, tillerTip, ratchet, stride);
    },
    restart() {
      sailor.restart();
      crew?.restart();
    },
    setLooks(helm, second) {
      if (helm) sailor.setLook(helm);
      if (second) crew?.setLook(second);
    },
    remember: () => ({ helm: sailor.remember(), crew: crew?.remember() ?? null }),
    recalls: (memory) => sailor.recalls(memory.helm) && (crew === null ? memory.crew === null : memory.crew !== null && crew.recalls(memory.crew)),
    recall(memory) {
      sailor.recall(memory.helm);
      if (memory.crew) crew?.recall(memory.crew);
    },
    update(boat, frame) {
      const { time, dt } = frame;
      lightTime.value = time;
      if (frame.jump) {
        lastWater = null;
        heave = 0;
        wasRecovering = false;
      }
      toWorld(boat.x, boat.z, frame.waterHeight ?? 0, group.position);
      group.rotation.y = yawFor(boat.heading);
      group.rotation.z = heelFor(boat.heel);

      // Trim: bow down with the weight forward, bow lifting as she gets going, plus a bob on the waves.
      const going = Math.min(1, boat.speed / 2.6);
      // A lesson's passing wave can push the bow down further (balance lessons only).
      let pitchTarget = -0.045 * boat.fore + 0.025 * going - ((boat.trimPitch ?? 0) * Math.PI) / 180;
      let rollTarget = 0;
      if (frame.waterHeight === undefined) {
        pitchTarget += 0.007 * (0.4 + going) * Math.sin(time * 2.3 + phase);
        rollTarget += 0.008 * Math.sin(time * 1.4 + phase * 1.7);
      } else {
        // Rising water lifts the bow first; the rate of change stands in for the wave slope.
        if (lastWater !== null && dt > 0) heave = ease(heave, (frame.waterHeight - lastWater) / dt, 6, dt);
        lastWater = frame.waterHeight;
        if (frame.waterSlope) {
          pitchTarget += Math.max(-0.08, Math.min(0.08, frame.waterSlope.fore * 0.6));
          rollTarget += Math.max(-0.07, Math.min(0.07, frame.waterSlope.side * 0.6));
        } else {
          pitchTarget += Math.max(-0.07, Math.min(0.07, heave * 0.12));
          rollTarget += Math.max(-0.05, Math.min(0.05, heave * 0.05 * Math.sin(time * 0.9 + phase)));
        }
      }
      // Capsize: the sim holds the heel just past the spill angle; lay her right over, then bring her back up.
      const recovering = boat.recover > 0;
      if (wasRecovering && !recovering) {
        // The sim resets heel when she is righted; carry the visible roll across so she doesn't snap.
        roll += lastHeel - heelFor(boat.heel);
      }
      wasRecovering = recovering;
      lastHeel = heelFor(boat.heel);
      if (recovering) {
        // The sailor reads the same roll to stay upright in the water (./sabot/sailor-pose.ts).
        rollTarget += heelFor(capsizeRoll(boat.heel, boat.recover) - boat.heel);
        roll = ease(roll, rollTarget, 14, dt);
        rollPace = 0;
      } else if (frame.waterSlope) {
        // A hull has weight: she rolls late to a wave, a little past it, and back.
        const steps = Math.ceil(dt * 60 - 1e-6), step = steps ? dt / steps : 0;
        for (let i = 0; i < steps; i++) {
          rollPace += (22 * (rollTarget - roll) - 4.2 * rollPace) * step;
          roll += rollPace * step;
        }
      } else {
        roll = ease(roll, rollTarget, 5, dt);
        rollPace = 0;
      }
      if (frame.waterSlope) {
        const steps = Math.ceil(dt * 60 - 1e-6), step = steps ? dt / steps : 0;
        for (let i = 0; i < steps; i++) {
          pitchPace += (34 * (pitchTarget - pitch) - 6.5 * pitchPace) * step;
          pitch += pitchPace * step;
        }
      } else {
        pitch = ease(pitch, pitchTarget, 4, dt);
        pitchPace = 0;
      }
      if (frame.jump) {
        rollPace = pitchPace = 0;
        sailor.still();
        crew?.still();
        roll = rollTarget;
        pitch = pitchTarget;
      }
      rig.rotation.x = pitch;
      rig.rotation.z = roll;
      if (boat.impact && frame.tick !== undefined && boat.recover <= 0) {
        const age = (frame.tick - boat.impact.tick) * TICK;
        if (age >= 0 && age < 1) {
          const kick = boat.impact.strength * Math.sin(age * 18) * Math.exp(-age * 4.5);
          const bow = unit(boat.heading), n = boat.impact.normal;
          rig.rotation.x += kick * 0.14 * (bow.x * n.x + bow.z * n.z);
          rig.rotation.z += kick * 0.23 * (bow.z * n.x - bow.x * n.z);
        }
      }
      ribbon?.update(boat, time);

      boomPivot.rotation.y = boat.boom;
      const helm = boat.steer * RUDDER_MAX;
      rudder.rotation.y = helm;
      centreboard.position.y = boat.board * BOARD_TRAVEL;

      // The sailors were posed by step(), tick by tick; one with no pose yet is given this state's.
      gear(boat);
      sailor.ready(boat, tillerTip, ratchet);
      crew?.ready(boat, tillerTip, ratchet);
      // Bodies sway where they can be seen to; not with reduced motion, which draws without a tick.
      if (frame.waterSlope && frame.tick !== undefined && !boat.wreck && !recovering) {
        deck.roll = group.rotation.z + rig.rotation.z;
        deck.pitch = rig.rotation.x;
        deck.height = group.position.y;
        deck.speed = boat.speed;
        sailor.sway(deck, time, dt, tillerTip);
        crew?.sway(deck, time, dt, tillerTip);
      }

      // Where the sailors sit and stand, for the shadow they leave on the hull.
      if (hullPaint !== painted) {
        sailor.contacts(contacts, 0, !boat.wreck);
        crew?.contacts(contacts, 3, !boat.wreck);
        contacts[6].set(Math.sin(boat.boom) * BOOM_LEN, MAST_Z + Math.cos(boat.boom) * BOOM_LEN, 0, boat.wreck ? 0 : 1);
      }

      // Rival distance LOD: hide sub-pixel ropes/fittings/cockpit-mask on distant boats to save draw calls and GPU uploads.
      const dist = !options.player && frame.cameraDistance !== undefined ? frame.cameraDistance : 0;
      const showFine = !wrecked && dist <= 20;
      const showMid = dist <= 75;
      if (options.player && !options.seeThrough) {
        playerAt.place.copy(group.position);
        playerAt.known = true;
      }
      if (fading) {
        const was = lensShare.value;
        const want = frame.lens ? rivalShare(frame.lens, group.position, playerAt.known ? playerAt.place : null) : 1;
        lensShare.value = frame.jump ? want : ease(was, want, 9, dt);
        if (lensShare.value > .995) lensShare.value = 1;
        if (was < 1 !== lensShare.value < 1) for (const solid of solids) solid.transparent = lensShare.value < 1;
        if (was < 1 || lensShare.value < 1) hideInside(group, lensShare.value < 1 ? frame.lens!.distanceTo(group.position) : null, lid);
      }
      if (!wrecked) {
        ropes.mesh.visible = showFine;
        extension.visible = showFine;
        centreboard.visible = showFine;
        boomSoft.visible = showFine;
        // With the hull going, the water has to be let back in under it.
        lid.visible = showMid && lensShare.value === 1;
      }
      // Straps, bags and coils, and the small metal: a few pixels between them from here on.
      hullSoft.visible = dist <= 26;
      // The hiking strap goes over the boots, near enough to see that it does.
      if (showFine && (options.player || dist <= FAR_SAILOR)) {
        strap.clear();
        if (!boat.wreck) {
          sailor.pressStrap(strap);
          crew?.pressStrap(strap);
        }
        strap.lay();
      }
      // A rival far off goes without the cockpit's shadows and non-skid: none of that shows at a few dozen pixels.
      hullShell.material = dist > 6.5 ? painted : hullPaint;
      sailor.setFar(dist > FAR_SAILOR);
      crew?.setFar(dist > FAR_SAILOR);
      // The mast is part of this, so it stays as far as the sail does.
      hullMetal.visible = showMid;

      if (showFine) {
        // Telescopic tiller extension from the tiller to the steering hand, with a short grip past the hand.
        aim.copy(sailor.tillerHand).sub(tillerTip);
        const reach = aim.length();
        if (reach > 1e-4) aim.divideScalar(reach);
        else aim.copy(UP);
        extension.position.copy(tillerTip);
        extension.quaternion.setFromUnitVectors(UP, aim);
        extension.scale.y = extensionDrawn(reach) / EXTENSION_LEN;

        // Mainsheet. Slack below the HUD's "Slack" load, bar taut above "Loaded".
        const taut = smoothstep(0.14, 0.55, boat.sheetLoad);
        const slack = 1 - taut;
        const swing = slack * 0.02 * Math.sin(time * 2.6 + phase);
        // The parts between boom and boat pull straight under load and bow out a little when slack.
        ropes.hang(0, boomAft, sheetBlock, slack * 0.06 * boomAft.distanceTo(sheetBlock), swing);
        ropes.hang(1, sheetBlock, boomFore, slack * 0.06 * sheetBlock.distanceTo(boomFore), -swing);
        ropes.hang(2, boomFore, ratchet, slack * 0.06 * boomFore.distanceTo(ratchet), swing * 0.7);
        const sheetHand = (crew ?? sailor).sheetHand;
        ropes.hang(3, ratchet, sheetHand, slack * 0.15 * ratchet.distanceTo(sheetHand), swing, swing * 0.6);
        // From the hand the loose tail falls straight down, forward of the knees, and runs along to its coil (the
        // two-up boat's lies aft).
        const coiled = tail.set(...(twoUp ? STERN_TAIL : SHEET_TAIL));
        coiled.y += .025;
        fall.set(sheetHand.x * .8, coiled.y - .03, sheetHand.z + (twoUp ? .08 : -.14));
        ropes.drape(4, sheetHand, fall, coiled);
        ropes.commit();
      }

      sailParity ^= 1;
      if (frame.jump || dist <= 85 || sailParity === 0) {
        sail.update(boat, time, frame.jump ? 10 : dist > 85 ? dt * 2 : dt);
      }

      // A tick tells how long ago she was hit; without one (a still picture) she is drawn as the wreck ends.
      if (boat.wreck) drawWreck(boat, frame.tick === undefined ? STILL_WRECK_SECONDS : Math.max(0, frame.tick - boat.wreck.tick) * TICK, time);
      else restore();
    },
    dispose() {
      restore();
      debris?.dispose();
      rescue?.dispose();
      for (const item of owned) item.dispose();
      sail.dispose();
      ropes.dispose();
      sailor.dispose();
      crew?.dispose();
    },
  };
}

// Now and then a fish (a mullet, as the river has plenty) leaps clear of the water ahead of the boat and
// splashes back in. Looks only: the sim never knows.
import {
  ConeGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, RingGeometry, SphereGeometry, type Scene,
} from "three";
import { toWorld } from "./frame";

/** Seconds between leaps, at least and at most: a rare thing to spot. */
const GAP = [45, 120] as const;
/** Seconds a leap lasts, and its height and length in metres. */
const LEAP = 0.95;
const HEIGHT = 1.05;
const LENGTH = 1.8;

export function createFish(scene: Scene) {
  const fish = new Group();
  fish.name = "fish";
  // Bright silver, catching the light, so it shows against the water.
  const scales = new MeshStandardMaterial({ color: 0xdfe9ee, emissive: 0x47585f, metalness: 0.3, roughness: 0.28 });
  const back = new MeshStandardMaterial({ color: 0x3e5560, metalness: 0.3, roughness: 0.5 });
  // Body along +Z (the way it swims), a darker back, and a forked tail.
  const body = new Mesh(new SphereGeometry(0.1, 14, 10).scale(0.62, 0.72, 2.3), scales);
  const ridge = new Mesh(new SphereGeometry(0.1, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.42).scale(0.5, 0.6, 2.1), back);
  ridge.position.y = 0.012;
  // The cone's point joins the body; its broad base is the tail's fork.
  const tail = new Mesh(new ConeGeometry(0.09, 0.16, 3).scale(0.25, 1, 1).rotateX(Math.PI / 2), back);
  tail.position.z = -0.27;
  for (const part of [body, ridge, tail]) {
    part.castShadow = true;
    fish.add(part);
  }
  // A big one: easier to spot, and worth telling about.
  fish.scale.setScalar(2);
  fish.visible = false;
  fish.userData.noReflect = true;
  scene.add(fish);
  const rings = [0, 1].map(() => {
    const ring = new Mesh(new RingGeometry(0.5, 1, 24).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, side: DoubleSide }));
    ring.visible = false;
    ring.userData.noReflect = true;
    scene.add(ring);
    return ring;
  });

  let next = GAP[0] * (0.5 + Math.random());
  let started = -Infinity;
  let jumps = 0;
  const from = { x: 0, z: 0 }, way = { x: 0, z: 1 };
  const splash = (ring: Mesh, since: number, x: number, z: number) => {
    ring.visible = since >= 0 && since < 1.2;
    if (!ring.visible) return;
    toWorld(x, z, 0.03, ring.position);
    ring.scale.setScalar(0.12 + since * 0.9);
    (ring.material as MeshBasicMaterial).opacity = 0.8 * (1 - since / 1.2);
  };

  return {
    /** How many leaps so far and whether one is in the air, for checks. */
    status: () => ({ jumps, leaping: fish.visible }),
    /** Makes the next leap come at once (for checks and art). */
    soon(time: number) { next = time; },
    /**
     * Advances the leap at `time` seconds. A new one starts ahead of `boat` (sim metres, heading in degrees) where
     * `onWater` says there is water. Hidden when not `enabled`.
     */
    update(time: number, boat: { x: number; z: number; heading: number }, enabled: boolean,
      onWater: (x: number, z: number) => boolean) {
      if (!enabled) {
        fish.visible = rings[0].visible = rings[1].visible = false;
        return;
      }
      if (time >= next && time - started > LEAP + 1.2) {
        // Somewhere the sailor will see it: ahead of the bow and off to one side.
        const ahead = 5 + Math.random() * 4, aside = (Math.random() < 0.5 ? -1 : 1) * (1.8 + Math.random() * 2);
        const h = boat.heading * Math.PI / 180;
        const x = boat.x + Math.sin(h) * ahead + Math.cos(h) * aside;
        const z = boat.z + Math.cos(h) * ahead - Math.sin(h) * aside;
        next = time + GAP[0] + Math.random() * (GAP[1] - GAP[0]);
        if (onWater(x, z)) {
          started = time;
          jumps++;
          from.x = x;
          from.z = z;
          const swim = Math.random() * Math.PI * 2;
          way.x = Math.sin(swim);
          way.z = Math.cos(swim);
        }
      }
      const t = (time - started) / LEAP;
      fish.visible = t >= 0 && t <= 1;
      if (fish.visible) {
        const x = from.x + way.x * LENGTH * t, z = from.z + way.z * LENGTH * t;
        toWorld(x, z, -0.12 + HEIGHT * 4 * t * (1 - t), fish.position);
        // Nose up leaving the water, nose down going back in, with a flick of the tail.
        // Local +Z is the nose: turned to the sim's direction of travel (sim north is Three −Z).
        fish.rotation.set(-Math.atan2(HEIGHT * 4 * (1 - 2 * t), LENGTH), Math.atan2(way.x, -way.z), 0.25 * Math.sin(t * 18), "YXZ");
      }
      const since = time - started;
      splash(rings[0], since, from.x, from.z);
      splash(rings[1], since - LEAP, from.x + way.x * LENGTH, from.z + way.z * LENGTH);
    },
  };
}

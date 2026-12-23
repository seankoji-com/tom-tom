import type { Group } from "three";
import { cockpitAt, sailorModel, TOBY_KIT } from "../sabot/sailor";
import { loadSailorAsset, RiggedSailor } from "../sabot/sailor-asset";
import { dimSkyLight } from "../sabot/skylight";
import type { Point } from "./kit";

/**
 * Sits someone at a boat's wheel once the sailor model has loaded: `seat` is where the hips go, with the wheel a
 * quarter of a metre above that and 0.45 m ahead (../club-rib.ts). The boat goes without if the model fails.
 */
export function helmsman(boat: Group, seat: Point, kit: { cap: number; jacket: number; cuffs: number }) {
  if (!sailorModel.url) return;
  loadSailorAsset(sailorModel.url).then((asset) => {
    const driver = new RiggedSailor(asset, { ...TOBY_KIT, ...kit }, cockpitAt, 0);
    dimSkyLight(driver.mesh);
    driver.mesh.userData.noReflect = true;
    driver.group.scale.setScalar(1.26);
    driver.group.rotation.y = Math.PI;
    driver.group.position.set(...seat);
    driver.rig.driveRib(0);
    boat.add(driver.group);
  }).catch((error) => console.warn("Powerboat driver unavailable", error));
}

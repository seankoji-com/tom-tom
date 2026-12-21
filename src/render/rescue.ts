import { Group, InstancedMesh, MeshBasicMaterial, Object3D, SphereGeometry } from "three";
import type { Boat } from "../sim/boat";
import { boarding, RESCUE_SECONDS } from "../sim/wash";
import { ClubRib } from "./club-rib";
import { smoothstep } from "./sabot/dims";
import { wreckOrigin } from "./wreck";

export class Rescue {
  readonly group = new Group();
  private approach = 0;
  private readonly rib = new ClubRib();
  private readonly spray = new Object3D();
  private readonly foam = new InstancedMesh(new SphereGeometry(1, 7, 4),
    new MeshBasicMaterial({ color: 0xe2faff, transparent: true, opacity: .48, depthWrite: false }), 150);

  constructor() {
    this.group.add(this.rib, this.foam);
  }

  update(boat: Boat, age: number) {
    const { push } = boat.wreck!;
    const origin = wreckOrigin(boat,age);
    const approach = Math.max(0,5.5-age), away = Math.max(0,age-8);
    this.approach = 1.7 * approach ** 2;
    const travel = this.approach - 2.7 * away ** 2;
    const speed = Math.min(1,Math.abs(travel)*.45);
    this.group.visible = age >= 1 && age < RESCUE_SECONDS;
    this.group.position.set(origin.x + push.x*7.6 + push.z*travel, .032*Math.sin(age*4), -origin.z - push.z*7.6 + push.x*travel);
    this.group.rotation.set(0, Math.atan2(push.z,push.x), 0);
    this.rib.steer(age);
    this.rib.rotation.x = speed*.055;
    this.foam.visible = speed > .01;
    if (this.foam.visible) this.wake(age, speed);
  }

  private wake(age: number, speed: number) {
    // A broken trail of prop wash between two thinner lines of spray off the chines.
    const p = this.spray;
    for (let i = 0; i < this.foam.count; i++) {
      const side = i % 3 - 1;
      const t = (age * 1.26 + i * .618034) % 1;
      const scatter = Math.sin(i * 37.1);
      const size = speed * (1 - t) * (.18 + .08 * Math.cos(i * 3.8));
      p.position.set(side * (1 + 1.35 * t * speed) + scatter * (.12 + .5 * t),
        .015 + size * Math.abs(scatter) * (side ? .8 : .35), (side ? .28 : 2.32) + 6 * t * speed);
      p.rotation.y = side * .24;
      p.scale.set(size, size * .42, size * 2);
      p.updateMatrix();
      this.foam.setMatrixAt(i, p.matrix);
    }
    this.foam.instanceMatrix.needsUpdate = true;
    this.foam.boundingSphere = null;
  }

  passenger(object: Object3D, age: number, crew: boolean) {
    const t = boarding(age,crew);
    const lift = Math.sin(Math.PI*t);
    // Lift clear before swinging the knees over the collar. Cancel the approach
    // so swimmers stay at their splash points until the RIB is stationary.
    const across = smoothstep(.44, .94, t);
    object.position.set(-1.46 + .22*t + .59*across, -.21 + .78*t + .58*lift + .04*(1-t)*Math.sin(age*6),
      (crew ? -1 : 1.1) - this.approach);
    object.position.applyQuaternion(this.rib.quaternion).applyQuaternion(this.group.quaternion).add(this.group.position);
    object.quaternion.setFromEuler(this.group.rotation);
    object.quaternion.multiply(this.rib.quaternion);
    object.rotateY(Math.PI/2 + .62*t);
    object.rotateX(.45*lift);
    object.visible = age < RESCUE_SECONDS;
  }

  dispose() {
    this.rib.dispose();
    this.foam.dispose();
    this.foam.geometry.dispose();
    this.foam.material.dispose();
  }
}

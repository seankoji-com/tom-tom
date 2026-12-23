import { InstancedMesh, MeshBasicMaterial, Object3D, SphereGeometry, Vector3, type Camera, type Group, type Scene } from "three";
import { ROWING_LANES, rowingPose } from "../sim/rowers";
import { type Pass } from "../sim/wash";
import { cruiser } from "./craft/cruiser";
import { riverCat } from "./craft/rivercat";
import { createSculls } from "./craft/sculls";
import { speedboat } from "./craft/speedboat";
import { MeshBuilder, sceneryMaterial } from "./environment/build";
import { toWorld, yawFor } from "./frame";

export { ROWING_LANES, rowingPose };

// Translucent bells with four pale rings, seen through the top of the water.
function jellyfish(scene: Scene) {
  const bells = new InstancedMesh(new SphereGeometry(1,12,6), new MeshBasicMaterial({
    color: 0x64807c, transparent: true, opacity: .22, depthWrite: false,
  }), 96);
  const rings = new MeshBuilder();
  for (let lobe = 0; lobe < 4; lobe++) {
    const a = lobe * Math.PI / 2;
    const point = (i: number, r: number) => new Vector3(.32*Math.cos(a)+r*Math.cos(i*Math.PI/5),.93,.32*Math.sin(a)+r*Math.sin(i*Math.PI/5));
    for (let i = 0; i < 10; i++) rings.quad(point(i,.15),point(i,.25),point(i+1,.25),point(i+1,.15),0x9db8ae);
  }
  const rim = sceneryMaterial({ doubleSided: true });
  rim.transparent = true;
  rim.opacity = .2;
  rim.depthWrite = false;
  rim.forceSinglePass = true;
  const petals = new InstancedMesh(rings.build(), rim, bells.count);
  bells.userData.noReflect = true;
  petals.userData.noReflect = true;
  scene.add(bells, petals);
  const pose = new Object3D();
  return (time: number, height: (x:number,z:number,t:number)=>number, visible: boolean, boat: { x: number; z: number }) => {
    bells.visible = petals.visible = visible;
    if (!visible) return;
    let count = 0;
    for (let i=0; i<96; i++) {
      const x = (i*47 % 138)-35 + 1.3*Math.sin(time*.16+i);
      const z = (i*71 % 103)-74 + Math.cos(time*.19+i);
      if ((x-boat.x)**2 + (z-boat.z)**2 > 32**2) continue;
      const r = .19 + .055*Math.sin(i*13) + .022*Math.sin(time*3+i);
      toWorld(x,z,height(x,z,time)-.024,pose.position);
      pose.scale.set(r,.1,r);
      pose.updateMatrix();
      bells.setMatrixAt(count,pose.matrix);
      petals.setMatrixAt(count++,pose.matrix);
    }
    bells.count = petals.count = count;
    bells.frustumCulled = petals.frustumCulled = false;
    bells.instanceMatrix.needsUpdate = petals.instanceMatrix.needsUpdate = true;
  };
}

const YARD = { Speedboat: speedboat, Cruiser: cruiser, RiverCat: riverCat };
const KINDS = Object.keys(YARD) as Pass["kind"][];

/** @param added told of each powerboat as it joins the scene */
export function createTraffic(scene: Scene, added: (boat: Group) => void = () => {}) {
  const boats: Partial<Record<Pass["kind"], Group>> = {};
  const launch = (kind: Pass["kind"]) => {
    const boat = YARD[kind]();
    boat.name = kind;
    boat.visible = false;
    scene.add(boat);
    added(boat);
    return boats[kind] = boat;
  };
  const row = createSculls(scene), drift = jellyfish(scene);
  return {
    /** Builds the powerboats one at a time, letting frames be drawn between them. One that is needed sooner is built then. */
    async prepare() {
      for (const kind of KINDS) {
        await new Promise((resolve) => setTimeout(resolve, 60));
        if (!boats[kind]) launch(kind);
      }
    },
    update(pass: Pass | null, time: number, height: (x:number,z:number,t:number)=>number, visible: boolean, boat: { x: number; z: number }, rowerTime = time, camera?: Camera) {
      row(rowerTime, visible, camera);
      drift(time,height,visible,boat);
      const hull = pass && (boats[pass.kind] ?? launch(pass.kind));
      for (const kind of KINDS) {
        const mesh = boats[kind];
        if (mesh) mesh.visible = mesh === hull;
      }
      if (!pass || !hull) return;
      const pitch = pass.kind === "RiverCat" ? .004 : .035;
      toWorld(pass.x, pass.z, 0.05 * Math.sin(pass.age * 4), hull.position);
      hull.rotation.set(pitch * (1 + .34 * Math.sin(pass.age * 3.5)), yawFor(pass.heading), 0, "YXZ");
    },
  };
}

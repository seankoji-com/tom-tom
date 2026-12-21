import { Group, InstancedMesh, MeshBasicMaterial, Object3D, SphereGeometry, Mesh, Vector3, type Scene } from "three";
import { type Pass } from "../sim/wash";
import { MeshBuilder, sceneryMaterial } from "./environment/build";
import { toWorld, yawFor } from "./frame";

function powerboat(cruiser: boolean) {
  const b = new MeshBuilder();
  const white = 0xfff9e7, trim = cruiser ? 0x144582 : 0xee390e, glass = 0x214457;
  const box = (x: number, y: number, z: number, w: number, h: number, l: number, paint: number) =>
    b.box(new Vector3(x,y,z), new Vector3(w,h,l), 0, paint);
  const length = cruiser ? 4.5 : 3.5;
  const width = cruiser ? 1.48 : 1.12;
  const deck = cruiser ? 1.12 : 0.8;
  // V-bottom, hard chine and a swept stripe up to the stem. Local bow points down -Z.
  const stations = [[1, .85, 0], [.45, 1, 0], [-.3, .98, .06], [-.74, .67, .19], [-1, .02, .34]];
  for (const side of [-1, 1]) {
    const sections = stations.map(([z, beam, rise]) => {
      const p = (w: number, y: number) => new Vector3(side * beam * width * w, y + rise, z * length);
      return [p(0,-.55), p(.88,.03), p(.96,deck*.5), p(1,deck*.86), p(1,deck), p(0,deck)];
    });
    for (let i = 1; i < sections.length; i++) {
      const a = sections[i-1], c = sections[i];
      [glass, white, trim, white, white].forEach((colour, j) =>
        b.quad(a[j], c[j], c[j+1], a[j+1], colour, new Vector3(side, j === 4 ? 1 : 0, 0)));
    }
    b.fan(sections[0], white, new Vector3(0,0,1));
  }
  if (cruiser) {
    box(0,1.34,.06,2.53,.55,5,white);
    box(0,2,.16,2.28,.82,4.4,glass);
    for (const x of [-1.14,1.14]) for (const z of [-2,-.6,.9,2.3]) box(x,2,z,.1,.88,.12,white);
    box(0,2.48,.25,2.65,.18,4.95,white);
    box(0,2.6,.25,2.68,.1,5,trim);
    b.cylinder(new Vector3(0,2.64,0),.045,1.08,white);
    box(0,3.25,0,.85,.18,.27,white);
    for (const x of [-1.4,1.4]) for (const z of [-1,1,2.9])
      b.cylinder(new Vector3(x,.4,z),.12,.63,white);
  } else {
    // Wraparound screen, open cockpit, driver in a life jacket and twin outboards.
    box(0,.86,.92,1.74,.16,3.2,glass);
    box(0,1.07,1.69,1.65,.35,.45,white);
    for (const x of [-.44,.44]) box(x,.54,3.59,.54,.93,.65,glass);
    for (const x of [-.9,.9]) {
      b.quad(new Vector3(x,.89,-.8),new Vector3(x,1.41,-.32),
        new Vector3(x,1.05,1),new Vector3(x,.89,1.2),0x457b8e);
    }
    b.quad(new Vector3(-.9,.89,-.8),new Vector3(.9,.89,-.8),
      new Vector3(.9,1.41,-.32),new Vector3(-.9,1.41,-.32),glass);
    b.cylinder(new Vector3(.35,.94,.48),.25,.56,0xff9d00);
    b.cylinder(new Vector3(.35,1.5,.48),.15,.28,0xb66a44);
    b.cylinder(new Vector3(.35,1.75,.48),.19,.11,white);
  }
  const mesh = new Mesh(b.build(), sceneryMaterial({ doubleSided: true }));
  mesh.visible = false;
  return mesh;
}

/** Low passenger saloon on two fine hulls, with a raised forward wheelhouse. */
function riverCat() {
  const b = new MeshBuilder();
  const green = 0x007958, cream = 0xfff7db, gold = 0xffbf1c, glass = 0x32617a, rubber = 0x172328;
  const box = (x: number, y: number, z: number, w: number, h: number, l: number, paint: number) =>
    b.box(new Vector3(x, y, z), new Vector3(w, h, l), 0, paint);
  for (const side of [-1, 1]) {
    const x = side * 2.18;
    box(x, .3, 1.65, 1.18, 1.65, 15.7, green);
    for (const edge of [-1, 1]) {
      const at = x + edge * .59;
      b.quad(new Vector3(at, -.53, -6.2), new Vector3(at, 1.13, -6.2),
        new Vector3(x, 1.28, -9.5), new Vector3(x, -.35, -8.9), green);
    }
    b.tri(new Vector3(x - .59, 1.13, -6.2), new Vector3(x + .59, 1.13, -6.2),
      new Vector3(x, 1.28, -9.5), cream);
    for (const z of [-7.9, -6.5, 6.2, 7.6, 9]) box(x, 1.82, z, .06, .88, .06, cream);
    for (const y of [1.85, 2.23]) {
      box(x, y, -7.2, .07, .07, 1.55, cream);
      box(x, y, 7.6, .07, .07, 2.9, cream);
    }
    for (const z of [-5.4, 5.75]) box(side * 2.85, 1.21, z, .2, 1.66, .35, rubber);
    // Sky reflection, gold hull stripe and two orange lifebuoys with white bands.
    box(side * 2.66, 2.9, -.2, .015, .22, 13.33, 0x5993b1);
    box(side * 2.78, .96, 1.56, .035, .08, 15.45, gold);
    for (const z of [-4.82, 4.42]) {
      const ring = (i: number, radius: number) =>
        new Vector3(side * 2.79, 1.96 + radius * Math.sin(i * Math.PI / 8), z + radius * Math.cos(i * Math.PI / 8));
      for (let i = 0; i < 16; i++) b.quad(ring(i, .2), ring(i, .34), ring(i + 1, .34), ring(i + 1, .2),
        i % 4 === 0 ? cream : 0xff5e22);
    }
  }
  box(0, 1.18, .59, 5.6, .47, 17.1, green);
  box(0, 1.32, .59, 5.72, .12, 17.2, rubber);
  box(0, 1.63, -.2, 5.45, .48, 13.5, cream);
  box(0, 2.47, -.2, 5.3, 1.22, 13.35, glass);
  for (let i = -5; i <= 5; i++) box(0, 2.47, i * 1.32 - .2, 5.36, 1.26, .11, cream);
  box(0, 3.13, -.2, 5.6, .21, 13.85, gold);
  box(0, 3.32, -.2, 5.44, .19, 13.65, cream);
  box(0, 3.8, -4.8, 4.38, .9, 3.4, glass);
  for (const z of [-6.47, -4.86, -3.15]) box(0, 3.8, z, 4.44, .9, .12, gold);
  box(0, 4.31, -4.86, 4.75, .2, 3.83, gold);
  b.cylinder(new Vector3(0, 4.41, -4.2), .07, 1.34, cream);
  box(0, 5.4, -4.2, 1.25, .17, .28, cream);
  for (const z of [-1.3, 1.2, 3.7]) box(0, 3.59, z, 2.6, .37, 1.35, cream);
  return new Mesh(b.build(), sceneryMaterial({ doubleSided: true }));
}

/** The two rowing quads' lanes: opposite halves of the same circuit. */
export const ROWING_LANES = [1, -1] as const;

// Follow opposite halves of one continuous circuit outside the race marks.
export function rowingPose(time: number, lane: number) {
  const angle = time * .04 + lane * Math.PI / 2;
  const sin = Math.sin(angle), cos = Math.cos(angle);
  return { x: 30 + 105 * cos, z: -25 + 78 * sin, heading: Math.atan2(-105 * sin, 78 * cos) * 180 / Math.PI };
}

// A quad scull. All four seats share one hull mesh and eight instanced sculls.
function quad(scene: Scene, strip: number) {
  const shell = new MeshBuilder(), oar = new MeshBuilder();
  const v = (x: number,y: number,z: number) => new Vector3(x,y,z);
  for (let i = 0; i < 24; i++) {
    const edge = (n: number, side: number, y: number) =>
      v(side * .36 * Math.sin(n * Math.PI / 24), y, n * .5 - 6);
    const j = i + 1;
    shell.quad(edge(i,-1,.2), edge(i,1,.2), edge(j,1,.2), edge(j,-1,.2), 0xfffaf1);
    for (const side of [-1,1]) {
      shell.quad(edge(i,side,.2), edge(j,side,.2), edge(j,0,-.16), edge(i,0,-.16), strip);
    }
  }
  for (let seat = 0; seat < 4; seat++) {
    const z = (seat - 1.5) * 1.36;
    shell.box(v(0,.3,z+.23),v(.34,.18,.65),0,0x122c46);
    shell.cylinder(v(0,.35,z),.16,.46,strip,10,.22);
    shell.cylinder(v(0,.81,z),.115,.22,0xc78960,10);
    shell.cylinder(v(0,1.01,z),.14,.065,0xffffff,10);
    shell.box(v(0,.36,z+.4),v(1.62,.045,.056),0,0xaabacc);
    for (const side of [-1,1]) shell.box(v(side*.2,.7,z+.2),v(.085,.09,.5),0,0xd2966b);
  }
  oar.box(v(.5,0,0),v(2.9,.042,.042),0,0x122c46);
  oar.box(v(1.82,0,0),v(.49,.06,.18),0,0xffec89);
  const material = sceneryMaterial({ doubleSided: true });
  const blades = new InstancedMesh(oar.build(), material, 8);
  const crew = new Group(), pivot = new Object3D();
  crew.add(new Mesh(shell.build(),material), blades);
  scene.add(crew);
  return (time: number, lane: number, visible: boolean) => {
    crew.visible = visible;
    if (!visible) return;
    const phase = time * 2.9 + lane;
    const pose = rowingPose(time, lane);
    toWorld(pose.x, pose.z, .025 * Math.sin(phase), crew.position);
    crew.rotation.y = yawFor(pose.heading);
    for (let i = 0; i < 8; i++) {
      const side = i % 2 ? 1 : -1;
      pivot.position.set(side * .79,.36,(Math.floor(i/2)-1.5)*1.36+.4);
      pivot.rotation.set(0,(side < 0 ? Math.PI : 0) + side*.63*Math.sin(phase),-.13-.09*Math.cos(phase),"YXZ");
      pivot.updateMatrix();
      blades.setMatrixAt(i,pivot.matrix);
    }
    blades.instanceMatrix.needsUpdate = true;
  };
}

// Translucent bells with four pale rings just breaking the surface.
function jellyfish(scene: Scene) {
  const bells = new InstancedMesh(new SphereGeometry(1,12,6), new MeshBasicMaterial({
    color: 0xb5edff, transparent: true, opacity: .53, depthWrite: false,
  }), 96);
  const rings = new MeshBuilder();
  for (let lobe = 0; lobe < 4; lobe++) {
    const a = lobe * Math.PI / 2;
    const point = (i: number, r: number) => new Vector3(.32*Math.cos(a)+r*Math.cos(i*Math.PI/5),.93,.32*Math.sin(a)+r*Math.sin(i*Math.PI/5));
    for (let i = 0; i < 10; i++) rings.quad(point(i,.15),point(i,.25),point(i+1,.25),point(i+1,.15),0xffebfc);
  }
  const petals = new InstancedMesh(rings.build(), sceneryMaterial({ doubleSided:true }), bells.count);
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

export function createTraffic(scene: Scene) {
  const boats = { Speedboat: powerboat(false), Cruiser: powerboat(true), RiverCat: riverCat() };
  const fleet = Object.values(boats);
  scene.add(...fleet);
  const first = quad(scene,0x117cb8), second = quad(scene,0xe44228), drift = jellyfish(scene);
  return (pass: Pass | null, time: number, height: (x:number,z:number,t:number)=>number, visible: boolean, boat: { x: number; z: number }) => {
    first(time,ROWING_LANES[0],visible);
    second(time,ROWING_LANES[1],visible);
    drift(time,height,visible,boat);
    const hull = pass && boats[pass.kind];
    for (const mesh of fleet) mesh.visible = mesh === hull;
    if (!pass || !hull) return;
    const pitch = pass.kind === "RiverCat" ? .004 : .035;
    toWorld(pass.x, pass.z, 0.05 * Math.sin(pass.age * 4), hull.position);
    hull.rotation.set(pitch * (1 + .34 * Math.sin(pass.age * 3.5)), yawFor(pass.heading), 0, "YXZ");
  };
}

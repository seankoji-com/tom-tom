import {
  CanvasTexture, CatmullRomCurve3, CylinderGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial, SphereGeometry, SRGBColorSpace,
  TorusGeometry, Vector3,
} from "three";
import { ParametricGeometry } from "three/examples/jsm/geometries/ParametricGeometry.js";
import { mould, pipe } from "./craft/kit";
import { Bucket } from "./sabot/hull";
import { dimSkyLight } from "./sabot/skylight";
import { loadSailorAsset, RiggedSailor } from "./sabot/sailor-asset";
import { cockpitAt, sailorModel, TOBY_KIT } from "./sabot/sailor";
import { smoothstep } from "./sabot/dims";

const grey = 0x56626b, orange = 0xd65512, graphite = 0x111820, ivory = 0xe4e6dc, steel = 0xb3bfc4;

// One continuous collar from port cone, through the raised stem, to starboard cone.
// Sweep the rubbing strake along the same stations so it stays flush at the bow.
function collar(fabric: Bucket, fittings: Bucket) {
  const path = new CatmullRomCurve3([
    [-.85,.31,2.46], [-.85,.28,1.97], [-.85,.28,.2], [-.84,.32,-1.14],
    [-.72,.41,-1.66], [-.37,.51,-2.04], [0,.55,-2.16],
    [.37,.51,-2.04], [.72,.41,-1.66], [.84,.32,-1.14], [.85,.28,.2],
    [.85,.28,1.97], [.85,.31,2.46],
  ].map(p => new Vector3(...p)));
  function skin(bucket: Bucket, colour: number, start: number, end: number, height: number, arc = Math.PI) {
    const geo = new ParametricGeometry((u, v, out) => {
      const t = start + (end - start) * u;
      const p = path.getPointAt(t);
      const tangent = path.getTangentAt(t);
      const angle = (2*v - 1) * arc;
      const radius = .29 - .04 * smoothstep(.9, 2.2, -p.z)
        - .235 * smoothstep(1.94, 2.48, p.z) + height;
      out.copy(p).addScaledVector(new Vector3(tangent.z, 0, -tangent.x).normalize(), radius * Math.cos(angle));
      out.y += radius * Math.sin(angle);
    }, Math.max(2, Math.ceil(144 * (end-start))), arc === Math.PI ? 32 : 6);
    bucket.add(geo, colour);
  }
  // Grey tubes with orange cones aft and an orange bow.
  for (const [start, end, colour] of [[0, .07, orange], [.07, .37, grey], [.37, .63, orange], [.63, .93, grey], [.93, 1, orange]])
    skin(fabric, colour, start, end, 0);
  skin(fittings, graphite, .037, .963, .012, .17);
  skin(fittings, 0x45515a, .04, .96, .016, .036);
  for (const t of [.048,.205,.332,.398,.465]) {
    for (const s of [t, 1-t]) skin(fabric, 0x262f36, s-.002, s+.002, .004);
  }
  // Inflation valves along the tops of the tubes.
  for (const t of [.11, .26, .43, .57, .74, .89]) {
    const p = path.getPointAt(t);
    const radius = .29 - .04 * smoothstep(.9, 2.2, -p.z) - .235 * smoothstep(1.94, 2.48, p.z);
    fittings.add(new CylinderGeometry(.038, .042, .024, 10).translate(p.x, p.y + radius + .006, p.z), graphite);
  }
  for (const side of [-1, 1]) {
    const x = side * .85;
    mould(fittings, graphite, [x,.31,2.46], [.12,.12,.06], .03);
    // Grab ropes and welded attachment patches clear of the boarding stations.
    for (const z of [-1.42, -.42, .38, 1.64]) {
      const y = z < -1 ? .61 : .53;
      fittings.add(new SphereGeometry(1,16,8).scale(.085,.028,.102)
        .rotateZ(-side*.48).translate(side*.99,y,z), graphite);
      pipe(fittings, graphite, .018, [side*.98,y,z-.06], [side*1.02,y+.046,z], [side*.98,y,z+.06]);
    }
    pipe(fittings, 0x969da1, .012, [side*1.02,.55,-.42], [side*1.09,.46,0], [side*1.02,.55,.38]);
  }
}

function hull(b: Bucket) {
  // V sections flatten towards the transom. The foredeck climbs with the collar.
  for (const side of [-1, 1]) {
    for (const deck of [false, true]) {
      b.add(new ParametricGeometry((u,v,p) => {
        const bow = smoothstep(.66,1,u);
        const chine = Math.min(1,v*1.3);
        p.set(side * (.84-.74*bow) * chine,
          (deck ? .21 : -.33 + .3*chine + .24*Math.max(0,v*1.3-1)/.3) + .24*bow,
          1.91 - 4.08*u);
      }, 36, 12), deck ? 0xadb4ae : ivory);
    }
  }
  mould(b, ivory, [0,.23,1.84], [1.48,.51,.14], .045);
  mould(b, ivory, [0,.34,-1.62], [1.24,.28,.63], .09);
  mould(b, 0x58666a, [0,.489,-1.61], [.88,.025,.43], .012);
  mould(b, graphite, [0,.227,.17], [1.13,.025,2.79], .012);
  for (let i=-5; i<=5; i++) mould(b, 0x505c60, [i*.098,.243,.17], [.092,.012,2.72], .005);
}

function motor(b: Bucket, metal: Bucket) {
  mould(b, graphite, [0,.21,2.09], [.25,.89,.32], .08, -.1);
  mould(b, 0x101822, [0,.679,2.17], [.45,.59,.68], .119, -.12);
  mould(b, 0x28303a, [0,.89,2.16], [.46,.205,.66], .094, -.12);
  mould(b, graphite, [0,.31,1.97], [.42,.39,.17], .035);
  for (const s of [-1,1]) {
    mould(b, 0xb52816, [s*.226,.668,2.16], [.012,.035,.5], .005, .13);
    for (let i=0; i<4; i++)
      mould(b, graphite, [s*.228,.85,2.22+i*.037], [.012,.09,.017], .005, .27);
    pipe(metal, steel, .022, [s*.16,.52,1.76], [s*.16,.54,1.94], [s*.16,.25,2.02]);
  }
  pipe(b, graphite, .037, [.17,.45,2.12], [.4,.56,1.84], [.34,.26,1.49]);
}

function cockpit(b: Bucket, metal: Bucket, glass: Bucket) {
  mould(b, ivory, [0,.56,-.39], [.69,.7,.63], .075);
  mould(b, ivory, [0,.85,-.26], [.72,.28,.57], .052, -.28);
  mould(b, graphite, [0,.917,.022], [.53,.19,.042], .019, -.28);
  mould(b, 0x182531, [0,1.005,-.245], [.36,.17,.1], .022, -.26);
  mould(glass, 0x548091, [0,1.193,-.568], [.69,.435,.026], .012, .3);
  for (const s of [-1,1]) {
    const x = s*.37;
    pipe(metal, steel, .019, [x,.74,-.65], [x,1.35,-.49], [x*.9,1.44,-.46], [0,1.44,-.46]);
    pipe(metal, steel, .015, [x,.81,-.08], [x,1.06,-.16], [x,1.14,-.54]);
    mould(b, graphite, [s*.358,.8,-.305], [.044,.21,.28], .021);
    for (let i=0; i<4; i++) mould(b, 0x626667, [s*.382,.74+i*.036,-.305], [.012,.01,.23], .004);
  }
  // Wheel, spokes and throttle.
  b.add(new TorusGeometry(.151,.016,8,32).rotateX(-.47).translate(0,1.067,.137), graphite);
  for (let i=0; i<3; i++) {
    const a = i*2*Math.PI/3;
    pipe(metal, steel, .012, [0,1.067,.137], [.15*Math.cos(a),1.067+.133*Math.sin(a),.137-.068*Math.sin(a)]);
  }
  pipe(b, graphite, .042, [0,.91,-.03], [0,1.067,.137]);
  pipe(metal, steel, .016, [.28,.87,.04], [.28,1.04,.11]);
  mould(b, graphite, [.28,1.04,.11], [.07,.058,.093], .025);
  mould(b, ivory, [0,.475,.68], [.32,.46,.75], .07);
  mould(b, graphite, [0,.704,.68], [.365,.115,.81], .057);
  pipe(metal, steel, .022, [-.15,.48,1.08], [-.15,.96,1.08], [0,.99,1.08], [.15,.96,1.08], [.15,.48,1.08]);
  mould(b, graphite, [0,.92,1.044], [.34,.18,.08], .038);
}

// Vinyl lettering conforms to the tube between the grab line and rubbing strake.
function lettering() {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 96;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fffdf3";
  ctx.font = "italic 900 84px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("RESCUE", 512, 79, 1000);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  const geometry = new ParametricGeometry((u, v, p) => {
    const a = .203 + .29 * v;
    p.set(-.85 - .309 * Math.cos(a), .28 + .309 * Math.sin(a), -.46 + u * .92);
  }, 8, 8);
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ map, alphaTest: .32, side: DoubleSide }));
  dimSkyLight(mesh);
  return mesh;
}

export class ClubRib extends Group {
  private readonly parts: Mesh<ReturnType<Bucket["build"]>, MeshStandardMaterial>[] = [];
  private driver?: RiggedSailor;
  private disposed = false;

  constructor() {
    super();
    const fabric = new Bucket(), body = new Bucket(), metal = new Bucket(), glass = new Bucket();
    collar(fabric, body);
    hull(body);
    motor(body, metal);
    cockpit(body, metal, glass);
    const finish = (bucket: Bucket, roughness: number, metalness: number, opacity = 1) => {
      const material = new MeshStandardMaterial({
        vertexColors: true, roughness, metalness, side: DoubleSide,
        opacity, transparent: opacity < 1, depthWrite: opacity === 1,
      });
      const mesh = new Mesh(bucket.build(), material);
      dimSkyLight(mesh);
      this.parts.push(mesh);
      this.add(mesh);
    };
    finish(fabric, .72, 0);
    finish(body, .42, .08);
    finish(metal, .24, .82);
    finish(glass, .12, .23, .58);
    if (typeof document !== "undefined") {
      const decal = lettering();
      this.parts.push(decal);
      this.add(decal);
    }

    if (sailorModel.url) loadSailorAsset(sailorModel.url).then(asset => {
      if (this.disposed) return;
      const driver = this.driver = new RiggedSailor(asset, {
        ...TOBY_KIT, cap: 0x16325c, jacket: 0xf9510c, cuffs: 0x182735,
      }, cockpitAt, 0);
      dimSkyLight(driver.mesh);
      driver.group.scale.setScalar(1.26);
      driver.group.rotation.y = Math.PI;
      driver.group.position.set(0,.815,.59);
      driver.rig.driveRib(0);
      this.add(driver.group);
    }).catch(error => console.warn("RIB driver unavailable", error));
  }

  steer(age: number) {
    const watch = smoothstep(4,5.5,age) - smoothstep(7.2,8.1,age);
    this.driver?.rig.driveRib(watch * 1.12);
  }

  dispose() {
    this.disposed = true;
    this.driver?.dispose();
    for (const mesh of this.parts) {
      mesh.geometry.dispose();
      mesh.material.map?.dispose();
      mesh.material.dispose();
    }
  }
}

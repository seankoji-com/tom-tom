import { CanvasTexture, CircleGeometry, Color, CylinderGeometry, DoubleSide, Group, InstancedMesh,
  MeshStandardMaterial, Object3D, Shape, ShapeGeometry, SphereGeometry, SRGBColorSpace, TorusGeometry,
  type BufferGeometry, type Scene } from "three";
import type { ChallengeRun } from "../challenges/runner";
import { offset } from "../challenges/course";
import { toWorld } from "./frame";
import type { Point } from "../sim/math";

function tennisCover() {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#e2ff30";
  ctx.fillRect(0, 0, 256, 128);
  ctx.beginPath();
  for (let x = 0; x <= 256; x++) {
    const y = 64 + 40 * Math.cos(x / 256 * Math.PI * 4);
    if (!x) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.lineWidth = 8; ctx.strokeStyle = "#fffde0"; ctx.stroke();
  const map = new CanvasTexture(c);
  map.colorSpace = SRGBColorSpace;
  return map;
}
export function createChallengeProps(scene: Scene, heightAt: (x: number, z: number, t: number) => number) {
  const group = new Group();
  scene.add(group);
  function batch(geometry: BufferGeometry, colour: number, tennis = false) {
    const material = new MeshStandardMaterial({ color: colour, roughness: 0.82, side: DoubleSide,
      map: tennis ? tennisCover() : null, envMap: scene.environment, envMapIntensity: 0.32 });
    const mesh = new InstancedMesh(geometry, material, 20);
    mesh.count = 0;
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  }
  const balls = batch(new SphereGeometry(0.36, 18, 12), 0xffffff, true);
  const buoys = batch(new CylinderGeometry(0.19, 0.46, 0.86, 16), 0xffffff);
  const caps = batch(new CylinderGeometry(0.55, 0.58, 0.27, 16), 0xffffff);
  const bands = batch(new CylinderGeometry(0.30, 0.34, 0.12, 16), 0xffffff);
  const lids = batch(new CircleGeometry(0.41, 16), 0xffefbc);
  const rings = batch(new TorusGeometry(0.85, 0.055, 6, 32), 0xffdc38);
  const star = new Shape();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 0.12 : 0.27;
    if (!i) star.moveTo(r * Math.cos(a), r * Math.sin(a)); else star.lineTo(r * Math.cos(a), r * Math.sin(a));
  }
  star.closePath();
  const stars = batch(new ShapeGeometry(star), 0xffdb42);
  const batches = [balls, buoys, caps, bands, lids, rings, stars];
  const stamp = new Object3D(), tint = new Color();
  let last: ChallengeRun | null = null, collected = 0, burstAt = -Infinity, burst: Point | undefined;
  return (run: ChallengeRun | null, time: number) => {
    group.visible = !!run;
    if (!run) { last = null; return; }
    for (const mesh of batches) mesh.count = 0;
    if (run !== last) { last = run; collected = 0; burst = undefined; }
    if (collected < run.index) {
      collected = run.index;
      burst = run.course.targets[collected - 1];
      burstAt = time;
    }
    function put(mesh: InstancedMesh, p: Point, y: number, color = 0xffffff, rx = 0, ry = 0, size = 1) {
      toWorld(p.x, p.z, heightAt(p.x, p.z, time) + y, stamp.position);
      stamp.rotation.set(rx, ry, 0);
      stamp.scale.setScalar(size);
      stamp.updateMatrix();
      mesh.setMatrixAt(mesh.count, stamp.matrix);
      mesh.setColorAt(mesh.count++, tint.setHex(color));
    }
    if (run.course.buoy) put(buoys, run.course.buoy, 0.37, 0xff632b, 0, 0, 1.6);
    // A lesson's next mark is yellow, so it reads apart from the orange turning buoy.
    for (const mark of run.course.buoys ?? []) put(buoys, mark, 0.37, 0xffcb27, 0, 0, 1.6);
    for (let i = run.index; i < run.course.targets.length; i++) {
      const t = run.course.targets[i], active = i === run.index;
      const color = active ? 0xffcb27 : 0x46a6ae;
      if (active && t.kind !== "gate") put(rings, t, 0.09, 0xffffff, Math.PI / 2, 0, 1 + 0.12 * Math.sin(time * 4));
      if (t.kind === "ball") put(balls, t, 0.18, active ? 0xffffff : 0x80ada5, 0, i + time * 0.25, active ? 1.18 : 0.86);
      else if (t.kind === "cap") {
        put(caps, t, 0.13, color);
        put(lids, t, 0.275, color, -Math.PI / 2);
      } else {
        for (const sign of [-1, 1]) {
          const p = offset(t, t.heading + 90, sign * t.halfWidth!);
          put(buoys, p, 0.39, color);
          put(bands, p, 0.47);
        }
      }
    }
    const age = time - burstAt;
    if (burst && age < 0.85) for (let i = 0; i < 8; i++) {
      put(stars, offset(burst, i * 45, age * 2.8), 0.4 + 4 * age - 3.5 * age * age, 0xffffff,
        0, time * 3 + i, 1 - age / 0.85);
    }
    for (const mesh of batches) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  };
}

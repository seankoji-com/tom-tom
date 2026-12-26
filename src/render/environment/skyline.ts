import { Color, DoubleSide, Mesh, MeshBasicMaterial, Vector3 } from "three";
import { MeshBuilder } from "./build";
import type { Lighting } from "./sun";
import { asShown } from "../picture";

// Distant silhouettes in metres east and south of the course. Compress the far
// CBD into the camera's 5 km range, retaining the bearings from the start line.
export function harbourSkyline(lighting: Lighting) {
  const b = new MeshBuilder();
  const haze = new Color(lighting.haze);
  const paint = (hex: number, mist = .45) => new Color(hex).lerp(haze, mist);
  const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
  const pale = paint(0xe1d6ba), steel = paint(0x203453, .32);
  function tower(x: number, z: number, height: number, width: number, index: number) {
    const glass = paint([0x294569, 0x60738a, 0x1a3859, 0x999890][index % 4], .32);
    const shade = glass.clone().multiplyScalar(.76);
    const wall = (y: number, h: number, w: number, colour: Color) =>
      b.box(v(x,y+h/2,z), v(w,h,w*.87), 0, colour, pale);
    wall(0, height, width, glass);
    wall(height, 7 + index%4*3, width*.64, shade);
    const left = x-width*.5-1;
    b.quad(v(left,0,z),v(left,height,z),v(left,height,z+width*.43),v(left,0,z+width*.43),shade);
    if (index%3 === 0) {
      for (let y = 55; y < height; y += 13) wall(y, 2, width+3, pale);
    } else {
      for (const dz of [-.4,.24,.41])
        b.box(v(left,height/2,z+width*dz),v(3,height,4),0,pale);
    }
    if (index%5 === 0) b.cylinder(v(x,height,z), 2, 36, steel, 5);
  }
  // North Sydney sits high on its ridge. The CBD's taller western edge
  // steps up beyond the headland at the right of the downriver view.
  const clusters = [
    { x: 3370, z: -305, heights: [104,128,163,142,211,243,183,217,167,135,188,149,107] },
    { x: 2770, z: 2660, heights: [102,122,163,196,217,160,194,136,174,185,145,211,239,274,213,172,146,118] },
  ];
  for (const {x,z,heights} of clusters) {
    const distance = Math.hypot(x,z);
    heights.forEach((h,i) => {
      const offset = (i-heights.length/2)*57;
      const depth = 130*Math.sin(i*4);
      tower(x+(depth*x-offset*z)/distance, z+(depth*z+offset*x)/distance, h, 45+(i*13)%40, i);
    });
  }

  // Through arch, paired masonry pylons, deck, hangers and diagonal bracing.
  const bridge = (s: number, y: number, offset = 0) => v(3830 - .32*s + offset, y, 1660 + .95*s);
  // Low wooded headlands fill the gap between the baked banks and the deck.
  // Keep the crest below the arch so the inner truss stays visible.
  const ridge = (s: number) => bridge(s, 58 + 7*Math.sin(s*.021) + 3*Math.cos(s*.1), 64);
  for (let s=-1080; s<1080; s+=20) {
    b.quad(bridge(s,0,64), ridge(s), ridge(s+20), bridge(s+20,0,64), paint(0x536973,.62));
  }
  const girder = (a: Vector3, c: Vector3, width: number) => {
    const n = c.clone().sub(a).cross(v(1,0,0)).normalize().multiplyScalar(width/2);
    b.quad(a.clone().sub(n), a.clone().add(n), c.clone().add(n), c.clone().sub(n), steel);
  };
  girder(bridge(-430,56),bridge(430,56),11);
  for (const sign of [-1,1]) {
    for (const side of [-22,22]) {
      b.box(bridge(264*sign,44,side), v(21,88,25), .32, paint(0x938270));
      b.box(bridge(264*sign,87,side), v(24,5,28), .32, pale);
    }
  }
  for (const offset of [-20,20]) {
    const arch = (i: number, upper: boolean) => {
      const t = i/14 - 1;
      return bridge(249*t, upper ? 137-90*t*t : 119-108*t*t, offset);
    };
    for (let i=0; i<28; i++) {
      for (const top of [false,true]) girder(arch(i,top), arch(i+1,top), 4);
      girder(arch(i,true), arch(i,false), 2);
      girder(arch(i,i%2===0), arch(i+1,i%2!==0), 2);
      if (i>=4 && i<=24) girder(arch(i,false), bridge(249*(i/14-1),56,offset), 1.7);
    }
  }
  const mesh = new Mesh(b.build(), asShown(new MeshBasicMaterial({
    vertexColors: true, side: DoubleSide, fog: false,
  })));
  mesh.name = "harbour-skyline";
  return mesh;
}

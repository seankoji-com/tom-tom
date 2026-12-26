// Moored yachts and cruisers in the mapped mooring fields. Each lies head to wind on its
// mooring and swings slowly from side to side, as boats do in a steady breeze.
import { CatmullRomCurve3, Color, Frustum, Group, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Sphere, Vector3, type Camera } from "three";
import { radians } from "../../sim/math";
import type { Quality } from "../frame";
import { MeshBuilder, sceneryMaterial, tintPatch } from "./build";
import type { EnvironmentData, Mooring } from "./data";

const HULLS = [0xf4f4ee, 0xf4f4ee, 0xe9e2cc, 0x27405f, 0xdfe9ee];
const DECK = 0xe6e2d6;
const CABIN = 0xf2f0e8;
const GLASS = 0x2a3238;
const SPAR = 0x8a99a5;
const SMOKED = 0x244458;
const COVER = 0x243e65;

/**
 * Unit-length hull: bow toward −Z, waterline at y = 0. `beam` and heights are shares of length.
 * The topsides take the instance colour; everything above keeps its own.
 */
function hull(builder: MeshBuilder, beam: number, freeboard: number, transom: number, study: boolean) {
  // Deck outline stations from bow to stern: z position and half-breadth.
  const outline: [number, number][] = [[-0.5, 0.004], [-0.36, 0.3 * beam], [-0.16, 0.46 * beam], [0.1, 0.5 * beam], [0.36, 0.45 * beam], [0.5, transom * beam]];
  const stations = study ? new CatmullRomCurve3(outline.map(([z,x]) => new Vector3(x,0,z)))
    .getPoints(20).map(({z,x}): [number,number] => [z,x]) : outline;
  const sheer = (z: number) => study
    ? freeboard * (1 + .75 * (z - .14) ** 2)
    : freeboard * (1 + 0.35 * Math.max(0, -z - 0.1));
  const deck = (k: number, side: number) => new Vector3(side * stations[k][1], sheer(stations[k][0]), stations[k][0]);
  const chine = (k: number, side: number) => new Vector3(side * stations[k][1] * 0.86, -0.02, stations[k][0] * 0.96);
  if (study) {
    // Three panels across the belly, then a narrow inset stripe and toe rail.
    const colours = [0x182934, 0xe8e6dc, 0xffffff, 0xffffff, 0xffffff, 0x384b61, 0xffffff, 0xab9678];
    const ends: Vector3[][] = [];
    for (const side of [-1, 1]) {
      const rows = stations.map(([, width], k) => {
        const top = deck(k, side), low = chine(k, side);
        return [-.02, .006, .013, top.y * .33, top.y * .59, top.y - .019, top.y - .015, top.y - .004, top.y]
          .map(y => {
            const f = (y - low.y) / (top.y - low.y);
            const point = low.clone().lerp(top, f);
            point.x += side * width * .075 * 4 * f * (1 - f);
            return point;
          });
      });
      rows.forEach((row, k) => row.forEach((point, i) => {
        const along = (rows[k + 1] ?? row)[i].clone().sub((rows[k - 1] ?? row)[i]);
        const up = (row[i + 1] ?? point).clone().sub(row[i - 1] ?? point);
        builder.cornerNormals.set(point, up.cross(along).normalize().multiplyScalar(side));
      }));
      // Duplicate edge vertices for a crisp crease at the stem and transom.
      for (const k of [0, rows.length - 1]) {
        const edge = rows[k].map(p => p.clone());
        if (side < 0) ends[k] = edge;
        else {
          const left = ends[k], outward = new Vector3(0, 0, k ? 1 : -1);
          colours.forEach((colour, i) => {
            builder.tint = (i >= 2 && i <= 4) || i === 6 ? 1 : 0;
            builder.quad(left[i], edge[i], edge[i+1], left[i+1], colour, outward);
          });
        }
      }
      const out = new Vector3(side, 0, 0);
      for (let k = 1; k < rows.length; k++) {
        const a = rows[k - 1], b = rows[k];
        colours.forEach((colour, i) => {
          builder.tint = (i >= 2 && i <= 4) || i === 6 ? 1 : 0;
          builder.quad(a[i], b[i], b[i+1], a[i+1], colour, out);
        });
      }
    }
  }
  for (let k = 0; k + 1 < stations.length; k++) {
    if (!study) {
      for (const side of [-1, 1]) {
        builder.tint = 1;
        const out = new Vector3(side, 0.2, 0);
        builder.quad(chine(k, side), chine(k + 1, side), deck(k + 1, side), deck(k, side), 0xffffff, out);
      }
    }
    builder.tint = 0;
    builder.quad(deck(k, -1), deck(k + 1, -1), deck(k + 1, 1), deck(k, 1), DECK, new Vector3(0, 1, 0));
  }
  const last = stations.length - 1;
  builder.tint = 1;
  if (!study) builder.quad(chine(last, -1), chine(last, 1), deck(last, 1), deck(last, -1), 0xffffff, new Vector3(0, 0, 1));
  builder.tint = 0;
  // The buoy is fixed at the mooring centre as the hull swings around it.
  builder.cylinder(new Vector3(0, -0.008, -0.9), 0.026, 0.033, 0xfff5de, 6, 0.018);
  return sheer;
}

// Each chine of the cabin is a closed loop. Moving the front edge aft as
// it rises gives the windscreen its rake. Dimensions are fractions of LOA.
function deckhouse(b: MeshBuilder, motor: boolean, sheer: (z: number) => number) {
  const steel = 0xb7c4cc, rubber = 0x17252e, teak = 0xa6774d;
  const box = (x: number, y: number, z: number, w: number, h: number, l: number, colour: number) =>
    b.box(new Vector3(x,y,z), new Vector3(w,h,l), 0, colour);
  const loop = (y: number, w: number, bow: number, aft: number) => {
    const edge = (s: number) => [
      new Vector3(s*w*.53,y,bow), new Vector3(s*w*.76,y,bow+.014),
      new Vector3(s*w*.96,y,bow+.073), new Vector3(s*w,y,aft-.021),
      new Vector3(s*w*.94,y,aft-.004), new Vector3(s*w*.83,y,aft),
    ];
    return [...edge(1), ...edge(-1).reverse()];
  };
  const wrap = (a: Vector3[], c: Vector3[], colour: number) => {
    a.forEach((p,i) => {
      const j = (i+1) % a.length;
      const across = a[j].clone().sub(p);
      const out = new Vector3(across.z,0,-across.x);
      b.quad(p,a[j],c[j],c[i],colour,out);
    });
  };
  const base = motor ? .128 : .103;
  const sill = motor ? .178 : .128;
  const roof = motor ? .239 : .158;
  const w = motor ? .129 : .098;
  const front = motor ? -.247 : -.236;
  const aft = motor ? .211 : .14;
  const rake = motor ? .087 : .049;
  const bottom = loop(base,w+.009,front-.021,aft);
  const lower = loop(sill,w,front,aft);
  const upper = loop(roof,w-.014,front+rake,aft-.006);
  wrap(bottom,lower,0xdeddd4);
  wrap(lower,upper,rubber);
  // Inset panes with a continuous dark gasket and swept mullions.
  lower.forEach((p,i) => {
    const j = (i+1) % lower.length;
    const spans = i === 2 || i === 8 ? 3 : i === 5 || i === 11 ? 2 : 1;
    const across = lower[j].clone().sub(p);
    const out = new Vector3(across.z,0,-across.x).normalize();
    const pane = (u: number, v: number) => p.clone().lerp(lower[j],u)
      .lerp(upper[i].clone().lerp(upper[j],u),v).addScaledVector(out,.0008);
    for (let k = 0; k < spans; k++) {
      const a = (k+.035)/spans, d = (k+.965)/spans;
      b.quad(pane(a,.11),pane(d,.11),pane(d,.91),pane(a,.91),SMOKED,out);
      if (k > 0) b.quad(pane(a-.056/spans,0),pane(a,0),pane(a,1),pane(a-.056/spans,1),CABIN,out);
    }
  });
  const round = (ring: Vector3[], lift: number) => {
    // Each corner looks out from the middle of the cabin and up by `lift`, so the brow shades as one soft curve.
    const middle = (front + rake + aft) / 2;
    for (const p of ring) b.cornerNormals.set(p, new Vector3(p.x / w, lift, (p.z - middle) / (aft - front) * 1.2).normalize());
    return ring;
  };
  const lip = round(loop(roof+.003,w-.003,front+rake-.015,aft+.009), -.25);
  const rim = round(loop(roof+.009,w-.004,front+rake-.014,aft+.008), .55);
  const crown = round(loop(roof+.015,w-.017,front+rake-.002,aft-.008), 2.4);
  wrap(upper,lip,0x838b8a);
  wrap(lip,rim,CABIN);
  wrap(rim,crown,0xe4e5df);
  b.fan(crown,CABIN,new Vector3(0,1,0));

  // Bow roller and two rails following the rising foredeck.
  box(0,sheer(-.48)+.005,-.477,.02,.012,.078,steel);
  for (const side of [-1,1]) {
    const out = new Vector3(side,0,0);
    const rail = (p: Vector3,q: Vector3,colour: number) => {
      const drop = new Vector3(0,-.0035,0);
      b.quad(p,q,q.clone().add(drop),p.clone().add(drop),colour,out);
    };
    let tip = new Vector3(0,sheer(-.495)+.072,-.505);
    for (const [z,x] of [[-.457,.029],[-.374,.076],[-.28,.114],[-.16,.141]]) {
      const top = new Vector3(side*x,sheer(z)+.068,z);
      b.cylinder(new Vector3(side*x,sheer(z),z),.0019,.068,steel,5);
      rail(tip,top,steel);
      tip = top;
    }
    // The mooring line sags from the roller to the ring on its buoy, just clear of the water in the breeze she lies to.
    const roller = sheer(-.48);
    let slack = new Vector3(0,roller,-.5);
    for (let i = 1; i <= 12; i++) {
      const t = i / 12, next = new Vector3(0,roller+(.026-roller)*t-.2*roller*4*t*(1-t),-.5-.385*t);
      next.y = Math.max(next.y,.011);
      rail(slack,next,0xa8946f);
      slack = next;
    }
  }

  // Raised hatch, teak runners and handholds along the cabin roof.
  const y = roof+.015;
  box(0,y+.003,.018,.091,.006,.079,rubber);
  box(0,y+.007,.018,.081,.003,.069,SMOKED);
  for (const side of [-1,1]) {
    const x = side*(w-.034);
    if (!motor) {
      box(x,y+.008,.018,.005,.005,.165,teak);
      for (const z of [-.057,.018,.093]) box(x,y+.003,z,.006,.008,.009,steel);
    }
    // Two mooring cleats and a self-tailing winch on its plinth.
    for (const z of [-.337,.425]) {
      const cx = side*(z < 0 ? .079 : .103);
      box(cx,sheer(z)+.005,z,.009,.011,.017,steel);
      box(cx,sheer(z)+.011,z,.009,.004,.043,steel);
    }
    const wx = side*.114, wz = aft+.043, wy = sheer(wz);
    b.cylinder(new Vector3(wx,wy,wz),.015,.007,rubber,8,.012);
    b.cylinder(new Vector3(wx,wy+.007,wz),.01,.016,steel,8,.008);
    b.cylinder(new Vector3(wx,wy+.023,wz),.012,.005,rubber,8);
    // Stern pushpit and return across the transom, leaving a boarding gap.
    for (const z of [.37,.47]) b.cylinder(new Vector3(side*.095,sheer(z),z),.002,.063,steel,5);
    box(side*.095,sheer(.42)+.063,.42,.004,.004,.105,steel);
    box(side*.067,sheer(.47)+.063,.47,.06,.004,.004,steel);
    b.cylinder(new Vector3(side*.039,sheer(.47),.47),.002,.064,steel,5);
  }
  // Aft cockpit with teak sole, caulk lines and padded coamings.
  const mid = (aft+.437)/2, length = .437-aft;
  box(0,base+.01,mid,.17,.02,length,teak);
  for (let i=-5;i<=5;i++) box(.014*i,base+.0205,mid,.0015,.001,length,0x5c4838);
  for (const side of [-1,1]) {
    box(side*.08,base+.02,mid,.037,.04,length,0xced1cc);
    box(side*.08,base+.043,mid,.04,.008,length,0xf4f0de);
  }
  box(0,base+.032,.434,.19,.029,.035,CABIN);
  if (motor) {
    const bridge = loop(.287,.091,-.039,.155);
    wrap(loop(y,.103,-.084,.164),bridge,CABIN);
    wrap(bridge,loop(.311,.087,-.02,.155),SMOKED);
    b.fan(bridge,DECK,new Vector3(0,1,0));
  } else {
    box(0,.145,aft+.003,.072,.049,.009,teak);
    for (const h of [.132,.145,.158]) box(0,h,aft+.008,.067,.002,.002,rubber);
    box(0,.179,.107,.087,.009,.081,CABIN);
  }
}

/** A moulding with sloped ends and sides: its foot from `front` to `aft`, its top drawn in from both. */
function raked(b: MeshBuilder, low: number, high: number, width: number, front: number, aft: number, rake: number, colour: number) {
  const ring = (y: number, w: number, z0: number, z1: number) =>
    [new Vector3(-w, y, z0), new Vector3(w, y, z0), new Vector3(w, y, z1), new Vector3(-w, y, z1)];
  const foot = ring(low, width, front, aft), head = ring(high, width * 0.86, front + rake, aft - rake * 0.2);
  const outward = [new Vector3(0, .4, -1), new Vector3(1, .2, 0), new Vector3(0, .2, 1), new Vector3(-1, .2, 0)];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    b.quad(foot[i], foot[j], head[j], head[i], colour, outward[i]);
  }
  b.quad(head[0], head[1], head[2], head[3], colour, new Vector3(0, 1, 0));
}

/** A round bar from one place to another, shaded as round. */
function tube(b: MeshBuilder, from: Vector3, to: Vector3, radius: number, colour: number, sides = 6) {
  const along = to.clone().sub(from).normalize();
  const across = new Vector3(0, 1, 0).cross(along);
  if (across.lengthSq() < 1e-6) across.set(1, 0, 0);
  across.normalize();
  const up = along.clone().cross(across);
  const ring = (at: Vector3) => Array.from({ length: sides }, (_, i) => {
    const angle = (i / sides) * Math.PI * 2, out = across.clone().multiplyScalar(Math.cos(angle)).addScaledVector(up, Math.sin(angle));
    const p = at.clone().addScaledVector(out, radius);
    b.cornerNormals.set(p, out);
    return p;
  });
  const a = ring(from), c = ring(to);
  a.forEach((p, i) => {
    const j = (i + 1) % sides;
    b.quad(p, a[j], c[j], c[i], colour, b.cornerNormals.get(p)!.clone().add(b.cornerNormals.get(a[j])!));
  });
}

/**
 * What breaks up a motor cruiser's high white sides: a boot top, a sheer stripe and a rubbing strake, portlights, fenders
 * and cleats, a railed swim platform, and the struts and arched canvas over the flybridge.
 */
function cruiserDetail(b: MeshBuilder, sheer: (z: number) => number) {
  const outline: [number, number][] = [[-.5, .004], [-.36, .102], [-.16, .156], [.1, .17], [.36, .153], [.5, .143]];
  const curve = new CatmullRomCurve3(outline.map(([z, x]) => new Vector3(x, 0, z))).getPoints(20);
  // A point on the hull's skin at a station, `f` of the way from the chine to the deck, standing `proud` of it.
  const on = (side: number, k: number, f: number, proud = .0025) => {
    const { x, z } = curve[k], top = sheer(z);
    return new Vector3(side * (x * (.86 + .14 * f) + x * .075 * 4 * f * Math.max(0, 1 - f) + proud), -.02 + (top + .02) * f, z * (.96 + .04 * f));
  };
  const stripes: [number, number, number, number][] = [
    [.14, .2, COVER, .003], [.73, .81, COVER, .003], [.93, 1.01, 0x39434b, .007],
  ];
  for (const side of [-1, 1]) {
    const out = new Vector3(side, 0, 0);
    for (const [from, to, colour, proud] of stripes) {
      for (let k = 1; k < curve.length; k++) b.quad(on(side, k - 1, from, proud), on(side, k, from, proud), on(side, k, to, proud), on(side, k - 1, to, proud), colour, out);
    }
    for (const k of [5, 7, 9]) {
      const c = on(side, k, .55, .006);
      // An oval light in a bright metal frame.
      const oval = (size: number, proud: number) => Array.from({ length: 16 }, (_, i) =>
        new Vector3(c.x + side * proud, c.y + (.008 + size) * Math.sin(i * Math.PI / 8), c.z + (.02 + size) * Math.cos(i * Math.PI / 8)));
      b.fan(oval(.004, 0), 0xc6ced3, out);
      b.fan(oval(0, .0015), SMOKED, out);
    }
    for (const k of [10, 15]) {
      const head = on(side, k, .96, .016);
      // A fender: round, with tapered ends.
      b.cylinder(new Vector3(head.x, head.y - .092, head.z), .005, .012, COVER, 10, .012);
      b.cylinder(new Vector3(head.x, head.y - .08, head.z), .012, .048, 0xe9e9e2, 10);
      b.cylinder(new Vector3(head.x, head.y - .032, head.z), .012, .012, COVER, 10, .004);
      b.box(new Vector3(head.x, head.y - .012, head.z), new Vector3(.003, .03, .003), 0, 0x8c9499);
    }
    // Bright tubes raked up to the canopy, and the rail round the swim platform.
    for (const [from, to] of [[.17, .085], [-.02, .03], [.17, .125]]) {
      tube(b, new Vector3(side * .094, .298, from), new Vector3(side * .092, .386, to), .0026, 0xd3dadf);
    }
    // The coaming of the cockpit is rolled over its edge, and a rubbing strake runs aft along the topsides.
    tube(b, new Vector3(side * .104, .177, .205), new Vector3(side * .104, .177, .437), .0085, 0xf6f3e6, 8);
    for (let k = 1; k < curve.length; k++) tube(b, on(side, k - 1, .97, .006), on(side, k, .97, .006), .0042, 0x2f3840, 6);
    b.box(new Vector3(side * .137, .095, .555), new Vector3(.005, .065, .005), 0, SPAR);
  }
  b.box(new Vector3(0, .127, .562), new Vector3(.28, .005, .005), 0, SPAR);
  tube(b, new Vector3(-.104, .177, .437), new Vector3(.104, .177, .437), .0085, 0xf6f3e6, 8);
  // On the flybridge: the helm seat's back, the console and its wheel behind the screen, and a radar dome on the arch.
  b.box(new Vector3(-.036, .318, .098), new Vector3(.046, .05, .012), 0, 0xf1efe4);
  b.box(new Vector3(-.036, .3, .082), new Vector3(.046, .012, .04), 0, 0xdedbce);
  b.box(new Vector3(-.036, .306, .012), new Vector3(.062, .038, .022), 0, 0xe6e4da);
  b.cylinder(new Vector3(-.036, .316, .027), .015, .003, 0x20262a, 12);
  b.cylinder(new Vector3(0, .397, .05), .026, .012, 0xf7f7f3, 14, .022);
  b.cylinder(new Vector3(0, .409, .05), .022, .006, 0xffffff, 14, .008);
  // The anchor in its roller, and its chain down to the locker.
  tube(b, new Vector3(0, sheer(-.48) + .012, -.468), new Vector3(0, sheer(-.48) + .004, -.53), .0032, 0xaab4ba, 6);
  for (const side of [-1, 1]) tube(b, new Vector3(0, sheer(-.48) + .003, -.53), new Vector3(side * .016, sheer(-.48) - .014, -.512), .003, 0xaab4ba, 5);
  tube(b, new Vector3(0, sheer(-.44) + .004, -.44), new Vector3(0, sheer(-.48) + .012, -.47), .0018, 0x8a959b, 5);
  const arch = (x: number, z: number) => new Vector3(x, .398 - 1.5 * x * x, z);
  for (let i = -3; i < 3; i++) {
    const x = i * .034, next = x + .034;
    b.quad(arch(x, -.03), arch(x, .13), arch(next, .13), arch(next, -.03), COVER, new Vector3(3 * (x + .017), 1, 0).normalize());
  }
}

function sloop(study: boolean) {
  const builder = new MeshBuilder();
  const sheer = hull(builder, 0.31, 0.105, 0.34, study);
  if (!study) {
    builder.box(new Vector3(0, sheer(0) + 0.03, -0.02), new Vector3(0.2, 0.06, 0.34), 0, CABIN);
    builder.box(new Vector3(0, sheer(0) + 0.035, -0.02), new Vector3(0.205, 0.022, 0.26), 0, GLASS);
  } else {
    deckhouse(builder, false, sheer);
    for (const side of [-1, 1]) {
      const out = new Vector3(side, 0, 0);
      // Shrouds from the chainplates, over the spreaders to the masthead.
      const tip = new Vector3(.166 * side, .76, -.12);
      const foot = new Vector3(.143 * side, .106, -.061);
      const head = new Vector3(0, 1.31, -.12);
      const wire = new Vector3(0, 0, .003);
      for (const [a,b] of [[foot,tip],[tip,head]]) {
        builder.quad(a, b, b.clone().add(wire), a.clone().add(wire), 0x707981, out);
      }
      // Paired fenders hanging outside the lifelines.
      for (const z of [.035, .19]) {
        const x = side * .161;
        builder.cylinder(new Vector3(x,.043,z), .013, .068, 0xe6e6e0, 7);
        builder.cylinder(new Vector3(x,.111,z), .013, .012, COVER, 7, .005);
        builder.cylinder(new Vector3(x,.123,z), .0018, .038, SPAR, 4);
      }
      let last = new Vector3(side * .012, .177, -.47);
      for (const [z, half] of [[-.35,.09],[-.16,.14],[.1,.154],[.35,.14],[.48,.11]]) {
        const top = new Vector3(side * half, sheer(z) + .057, z);
        const down = new Vector3(0, -.003, 0);
        builder.quad(last, top, top.clone().add(down), last.clone().add(down), SPAR, out);
        builder.cylinder(new Vector3(side * half, sheer(z), z), .0022, .057, SPAR, 4);
        last = top;
      }
    }
  }
  builder.cylinder(new Vector3(0, sheer(0), -0.12), 0.014, 1.22, SPAR, 5, 0.010);
  if (study) {
    // Taper the furled sail, pinching the canvas beneath each webbing strap.
    const section = (z: number, pinch: number) => {
      const height = (.054 - .058 * (z + .1)) * pinch;
      return Array.from({length: 10}, (_,i) => {
        const angle = i * Math.PI / 5;
        const n = new Vector3(Math.cos(angle),Math.sin(angle),.03).normalize();
        const p = new Vector3(.022 * pinch * n.x,.25 + height * (.5 + .5*n.y),z);
        builder.cornerNormals.set(p,n);
        return p;
      });
    };
    let prev = section(-.116,1);
    builder.fan(prev,COVER,new Vector3(0,0,-1));
    const join = (z: number, pinch: number, colour: number) => {
      const next = section(z,pinch);
      prev.forEach((p,i) => {
        const j = (i+1)%prev.length;
        builder.quad(p,prev[j],next[j],next[i],colour);
      });
      prev = next;
    };
    for (let i=0;i<5;i++) {
      const z = -.081 + i*.083;
      join(z,.91,COVER);
      join(z+.004,.91,0x8c9eb1);
      join(z+.036,1,COVER);
    }
    builder.fan(prev,COVER,new Vector3(0,0,1));
  } else builder.box(new Vector3(0, sheer(0) + 0.17, 0.09), new Vector3(0.03, 0.035, 0.42), 0, COVER);
  // The spreaders and the dark sail cover break up the line of the mast against the trees.
  builder.box(new Vector3(0, 0.76, -0.12), new Vector3(0.34, 0.012, 0.015), 0, SPAR);
  for (const side of [-1, 1]) {
    const out = new Vector3(side, 0, 0);
    for (const end of [-0.48, 0.48]) {
      const base = new Vector3(0, sheer(end), end);
      const top = new Vector3(0, 1.3, -0.12);
      const offset = new Vector3(0, 0, 0.007);
      builder.quad(base, top, top.clone().add(offset), base.clone().add(offset), 0x687681, out);
    }
  }
  // A navy canvas canopy over the cockpit.
  if (study) {
    // Cambered canvas with a hanging edge and two folding stainless bows.
    const arch = (x: number, z: number) => new Vector3(x, .231 - 1.45 * x * x, z);
    for (let i = -3; i < 3; i++) {
      const x = i * .036, next = x + .036;
      builder.quad(arch(x,.14), arch(x,.36), arch(next,.36), arch(next,.14),
        COVER, new Vector3(2.9 * (x + .018), 1, 0).normalize());
    }
    for (const side of [-1, 1]) {
      const x = side * .108, out = new Vector3(side, 0, 0);
      builder.quad(arch(x,.14), arch(x,.36), new Vector3(x,.202,.36), new Vector3(x,.202,.14), COVER, out);
      for (const z of [.15, .35]) {
        const foot = new Vector3(x, .105, .25), top = arch(x, z);
        const width = new Vector3(0, 0, .005);
        builder.quad(foot, top, top.clone().add(width), foot.clone().add(width), SPAR, out);
      }
    }
  } else {
    builder.box(new Vector3(0, 0.215, 0.25), new Vector3(0.215, 0.022, 0.22), 0, COVER);
    for (const x of [-0.094, 0.094])
      builder.box(new Vector3(x, 0.16, 0.24), new Vector3(0.01, 0.11, 0.01), 0, SPAR);
  }
  return builder.build();
}

function cruiser(study: boolean, fine: boolean) {
  const builder = new MeshBuilder();
  const sheer = hull(builder, 0.34, 0.13, study ? .42 : .7, study);
  if (!study) {
    // Seen from far off: a saloon with its screen raked back, a band of windows, and the flybridge under its canopy.
    const y = sheer(0);
    raked(builder, y, y + .04, .128, -.25, .2, .025, CABIN);
    raked(builder, y + .04, y + .088, .122, -.222, .19, .06, GLASS);
    raked(builder, y + .088, y + .112, .112, -.175, .215, .012, CABIN);
    raked(builder, y + .112, y + .165, .082, -.075, .15, .04, CABIN);
    raked(builder, y + .235, y + .248, .1, -.05, .17, .012, COVER);
  } else {
    deckhouse(builder, true, sheer);
    builder.cylinder(new Vector3(0,.374,.06), .028,.027, CABIN,10,.024);
    builder.cylinder(new Vector3(.072,.374,.12), .003,.144, SPAR,5,.001);
    builder.box(new Vector3(0,.055,.532), new Vector3(.29,.018,.07), 0, DECK);
    if (fine) cruiserDetail(builder, sheer);
    else {
      builder.box(new Vector3(0, .37, .05), new Vector3(.213, .011, .237), 0, COVER);
      for (const [x, z] of [[-.09, -.05], [.09, -.05], [-.09, .15], [.09, .15]]) {
        builder.box(new Vector3(x, sheer(0) + .2, z), new Vector3(.008, .08, .008), 0, SPAR);
      }
    }
  }
  return builder.build();
}

/** A moored boat near the camera, for the water to meet: middle in sim metres, compass heading, half length and half beam. */
export interface MooredHull {
  x: number;
  z: number;
  heading: number;
  length: number;
  beam: number;
}

/** Moored hulls further off than this meet the water in less than a pixel. */
const MEET_DISTANCE = 95;

export interface Yachts {
  group: Group;
  /** Those near enough to see where they meet the water, as last updated. */
  near: MooredHull[];
  /** Swings every boat to the breeze and culls/switches LOD against `camera` when provided. */
  update(time: number, from: number, camera?: Camera): void;
}

const NEAR_YACHT_DISTANCE_SQ = 140 * 140;

export function createYachts(data: EnvironmentData, quality: Quality, study = false): Yachts {
  const group = new Group();
  group.name = "yachts";
  const reach = quality === "high" ? 1500 : 800;
  const all = data.manifest.yachts.filter((yacht) => Math.hypot(yacht.x, yacht.z) <= reach);
  const material = study
    ? new MeshStandardMaterial({ vertexColors: true, roughness: .34 })
    : sceneryMaterial({ tinted: true });
  const farMaterial = study ? sceneryMaterial({ tinted: true }) : material;
  const waveTime = { value: 0 };
  if (study) {
    material.customProgramCacheKey = () => "river-yacht";
    material.onBeforeCompile = shader => {
      tintPatch(shader);
      shader.uniforms.waveTime = waveTime;
      shader.vertexShader = "varying vec3 topside; varying vec3 deckPoint;\n" + shader.vertexShader.replace(
        "#include <begin_vertex>", "#include <begin_vertex>\ntopside = vec3(position.zy, tint); deckPoint = position;");
      shader.fragmentShader = "varying vec3 topside; varying vec3 deckPoint; uniform float waveTime;\n" + shader.fragmentShader;
      // Distinguish smoked glass from fibreglass within the instanced mesh.
      shader.uniforms.glassColour = { value: new Color(SMOKED) };
      shader.fragmentShader = "uniform vec3 glassColour;\n" + shader.fragmentShader;
      // The sky probe includes the sun. Limit its contribution below the
      // horizon, where the curved topsides would actually reflect the river.
      shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", `
        #include <color_fragment>
        float glass = 1. - step(.001, distance(vColor.rgb, glassColour));
        // Soft contact shading under the coamings and cabin overhangs.
        float x = abs(deckPoint.x);
        float z = deckPoint.z;
        float floorShade = (1. - smoothstep(.15,.18,deckPoint.y))
          * smoothstep(.104,.135,z) * (1. - smoothstep(.41,.46,z))
          * (1. - smoothstep(.066,.116,x));
        float sillShade = (1. - smoothstep(.012,.055,abs(x-.103)))
          * smoothstep(-.26,-.16,z) * (1. - smoothstep(.14,.22,z))
          * (1. - smoothstep(.107,.15,deckPoint.y));
        diffuseColor.rgb *= 1. - .48 * floorShade - .32 * sillShade;
        float nearWater = topside.z * (1. - smoothstep(.012,.096,topside.y));
        diffuseColor.rgb *= mix(vec3(1.),vec3(.47,.65,.73),nearWater);
      `).replace("#include <roughnessmap_fragment>", `
        #include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, .115, glass);
      `).replace("#include <lights_fragment_maps>", `
        #include <lights_fragment_maps>
        #ifdef USE_ENVMAP
          vec3 ray = transformDirectionByInverseViewMatrix(reflect(-geometryViewDir, geometryNormal), viewMatrix);
          float skyWeight = smoothstep(-.35, .15, ray.y);
          // Smoked glass mirrors what is about her: the bank as a dark band with a ragged top, and the sky and its clouds
          // over it, stronger the more edge-on the pane is seen.
          // No two panes stand quite alike, and each is bowed a little, so what they mirror lies across them at a slant.
          float tilt = 4.6 * (deckPoint.y - .2) + .05 * sin(floor(deckPoint.z * 13.) * 2.7) + .5 * deckPoint.z * sign(deckPoint.x);
          vec3 seenIn = normalize(vec3(ray.x, ray.y + tilt * .8, ray.z));
          float square = clamp(dot(geometryNormal, geometryViewDir), 0., 1.);
          float mirrored = .34 + .66 * pow(1. - square, 3.);
          float bankTop = .13 + .035 * sin(seenIn.x * 23. + seenIn.z * 17. + deckPoint.z * 60.) + .02 * sin(deckPoint.z * 190.);
          vec3 sky = mix(vec3(.50,.62,.72), vec3(.10,.24,.46), smoothstep(.1,.85,seenIn.y));
          sky = mix(sky, vec3(.86,.88,.90), .75 * smoothstep(.35,.8,sin(deckPoint.z * 31. + 9. * seenIn.y) * sin(seenIn.x * 4.3 - 7. * seenIn.y) + .25 * sin(deckPoint.z * 77.)));
          vec3 about = mix(vec3(.028,.045,.026), sky * directionalLights[0].color / max(directionalLights[0].color.r, .001), smoothstep(bankTop - .02, bankTop + .03, seenIn.y));
          about = mix(mix(vec3(.16,.23,.27), vec3(.03,.07,.08), smoothstep(.02,.3,-seenIn.y)), about, smoothstep(-.015,.01,seenIn.y));
          totalEmissiveRadiance += glass * mirrored * about * .8;
          radiance *= 1. + 2.1 * glass;
          iblIrradiance *= .046;
          radiance *= mix(.009, .074, skyWeight);
          vec2 p = topside.xy * vec2(227., 103.);
          p += 1.8 * sin(p.yx * vec2(.42,.19) + waveTime);
          float ripple = sin(p.x + sin(p.y + waveTime)) + cos(.68*p.x - p.y + 1.4*waveTime)
            + .67 * sin(1.73*p.x + .41*p.y - waveTime);
          float glint = exp(-8. * ripple * ripple);
          radiance += vec3(.12,.33,.47) * (1. - skyWeight) * (1. + 1.15 * nearWater * glint);
        #endif
      `);
    };
  }
  const fleets: { near: InstancedMesh; far: InstancedMesh | null; boats: Mooring[]; colours: Color[] }[] = [];
  for (const motor of [false, true]) {
    const boats = all.filter((yacht) => yacht.motor === motor);
    if (!boats.length) continue;
    const colours = boats.map((boat) => new Color(HULLS[boat.hull % HULLS.length]));
    const near = new InstancedMesh(motor ? cruiser(study, quality === "high") : sloop(study), material, boats.length);
    near.name = motor ? "yachts-cruisers" : "yachts-sloops";
    colours.forEach((c, k) => near.setColorAt(k, c));
    near.frustumCulled = false;
    near.matrixAutoUpdate = false;
    group.add(near);
    let far: InstancedMesh | null = null;
    if (study) {
      far = new InstancedMesh(motor ? cruiser(false, false) : sloop(false), farMaterial, boats.length);
      far.name = motor ? "yachts-cruisers-far" : "yachts-sloops-far";
      colours.forEach((c, k) => far!.setColorAt(k, c));
      far.count = 0;
      far.visible = false;
      far.frustumCulled = false;
      far.matrixAutoUpdate = false;
      group.add(far);
    }
    fleets.push({ near, far, boats, colours });
  }

  const matrix = new Matrix4();
  const projScreen = new Matrix4();
  const frustum = new Frustum();
  const sphere = new Sphere();
  const position = new Vector3();
  const scale = new Vector3();
  const turn = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const lastCamPos = new Vector3(Infinity, Infinity, Infinity);
  const lastCamQuat = new Quaternion();
  let lastTime = -Infinity;
  let lastFrom = NaN;
  const close: MooredHull[] = [];
  return {
    group,
    near: close,
    update(time, from, camera) {
      const swayDue = from !== lastFrom || time < lastTime || time - lastTime >= 0.1;
      const camJumped = !!camera && (
        camera.position.distanceToSquared(lastCamPos) > 25 ||
        camera.quaternion.angleTo(lastCamQuat) > 0.25
      );
      if (!swayDue && !camJumped) return;
      if (swayDue) {
        lastTime = time;
        waveTime.value = time;
        lastFrom = from;
      }
      if (camera) {
        camera.updateMatrixWorld();
        projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        frustum.setFromProjectionMatrix(projScreen);
        lastCamPos.copy(camera.position);
        lastCamQuat.copy(camera.quaternion);
      }
      close.length = 0;
      for (const { near, far, boats, colours } of fleets) {
        let nearCount = 0;
        let farCount = 0;
        for (let k = 0; k < boats.length; k++) {
          const boat = boats[k];
          // Sheering about on the mooring: a slow swing of a dozen degrees either side of the wind.
          const swing = 13 * Math.sin(time * 0.11 + boat.phase) + 4 * Math.sin(time * 0.31 + boat.phase * 2.3);
          const heading = radians(from + swing);
          // The bow points into the wind and the boat lies downwind of its buoy.
          const scope = boat.length * 0.9;
          const wx = boat.x - Math.sin(heading) * scope;
          const wy = 0.02 * Math.sin(time * 0.9 + boat.phase);
          const wz = -(boat.z - Math.cos(heading) * scope);
          if (camera) {
            // Generous radius keeps masts, buoys, and water reflections from popping at screen edges.
            sphere.center.set(wx, wy + boat.length * 0.35, wz);
            sphere.radius = boat.length * 1.45;
            if (!frustum.intersectsSphere(sphere)) continue;
          }
          position.set(wx, wy, wz);
          if (camera && position.distanceTo(camera.position) < MEET_DISTANCE) {
            close.push({ x: wx, z: -wz, heading: heading * 180 / Math.PI, length: 0.45 * boat.length, beam: (boat.motor ? 0.16 : 0.14) * boat.length });
          }
          turn.setFromAxisAngle(up, -heading);
          matrix.compose(position, turn, scale.setScalar(boat.length));
          const useFar = far !== null && camera !== undefined &&
            position.distanceToSquared(camera.position) > NEAR_YACHT_DISTANCE_SQ;
          if (useFar) {
            far.setMatrixAt(farCount, matrix);
            far.setColorAt(farCount, colours[k]);
            farCount++;
          } else {
            near.setMatrixAt(nearCount, matrix);
            near.setColorAt(nearCount, colours[k]);
            nearCount++;
          }
        }
        near.count = nearCount;
        near.visible = nearCount > 0;
        if (nearCount > 0) {
          near.instanceMatrix.needsUpdate = true;
          if (near.instanceColor) near.instanceColor.needsUpdate = true;
        }
        if (far) {
          far.count = farCount;
          far.visible = farCount > 0;
          if (farCount > 0) {
            far.instanceMatrix.needsUpdate = true;
            if (far.instanceColor) far.instanceColor.needsUpdate = true;
          }
        }
      }
    },
  };
}

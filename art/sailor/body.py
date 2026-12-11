"""Toby the Sabot sailor: body surface, gear shaping, 27-joint rig and skin.

The body surface comes from the CC0 MakeHuman base mesh and its child shape
targets. Joint centres come from that mesh's own joint markers, and skin
weights are the CC0 weights regrouped onto this rig's joints. Everything else
(life jacket and shorts shaping, cap, booties, UVs, regions) is authored here.

Axes are glTF's, in metres: +Y up, +Z the way the figure faces, +X its left.
The bind pose is MakeHuman's own A-pose and every joint has an identity rest
rotation, so the runtime can pose the figure with world-space rotations.

Two stages, with Blender's decimation between them (see run.py):
  source()        the shaped, displaced body as quads, ready to decimate
  dress(mesh)     regions, UVs and authored gear on the decimated triangles
"""
import math

import numpy as np

import layout
import mh_source as mh

BODY_HEIGHT_M = 1.40  # bare sole to crown: a ten-year-old
SOLE_M = 0.008  # bootie sole under the bare foot
HEAD_SCALE = 1.05  # slightly stylised: a touch more head
# Equal thirds of MakeHuman's three child macro targets, then half of its slim-child target.
SHAPE = [
    ('caucasian-male-child.target', 1 / 3), ('african-male-child.target', 1 / 3), ('asian-male-child.target', 1 / 3),
    ('universal-male-child-averagemuscle-averageweight.target', 0.5),
    ('universal-male-child-averagemuscle-minweight.target', 0.5),
]

# (name, parent) in skin order.
JOINT_TREE = [('root', None), ('pelvis', 'root'), ('spine_01', 'pelvis'), ('spine_02', 'spine_01'), ('chest', 'spine_02'),
              ('neck', 'chest'), ('head', 'neck')]
for _s in ('_l', '_r'):
    JOINT_TREE += [('clavicle' + _s, 'chest'), ('upper_arm' + _s, 'clavicle' + _s), ('forearm' + _s, 'upper_arm' + _s),
                   ('hand' + _s, 'forearm' + _s), ('fingers' + _s, 'hand' + _s), ('fingers2' + _s, 'fingers' + _s),
                   ('thumb' + _s, 'hand' + _s)]
for _s in ('_l', '_r'):
    JOINT_TREE += [('thigh' + _s, 'pelvis'), ('shin' + _s, 'thigh' + _s), ('foot' + _s, 'shin' + _s)]
JOINTS = [name for name, _ in JOINT_TREE]
PARENTS = dict(JOINT_TREE)
JI = {name: index for index, name in enumerate(JOINTS)}
MAX_INFLUENCES = 4
PROJECTION_LIMIT = 0.12  # largest share of a vertex's weight the four-influence cut may drop

TORSO = ('pelvis', 'spine_01', 'spine_02', 'chest', 'clavicle_l', 'clavicle_r', 'neck')


def rig_joint_for(bone):
    """Maps a MakeHuman weight group onto one of this rig's deforming joints."""
    side = '_l' if bone.endswith('.L') else '_r' if bone.endswith('.R') else ''
    base = bone[:-2] if side else bone
    if base in ('root', 'pelvis', 'spine05'):
        return 'pelvis'
    if base in ('spine04', 'spine03'):
        return 'spine_01'
    if base == 'spine02':
        return 'spine_02'
    if base in ('spine01', 'breast'):
        return 'chest'
    if base in ('neck01', 'neck02', 'neck03'):
        return 'neck'
    if base in ('clavicle', 'shoulder01'):
        return 'clavicle' + side
    if base.startswith('upperarm'):
        return 'upper_arm' + side
    if base.startswith('lowerarm'):
        return 'forearm' + side
    if base == 'wrist' or base.startswith('metacarpal') or base == 'finger1-1':
        return 'hand' + side
    if base.startswith('finger1-'):
        return 'thumb' + side
    if base.startswith('finger'):
        return ('fingers' if base.endswith('-1') else 'fingers2') + side
    if base.startswith('upperleg'):
        return 'thigh' + side
    if base.startswith('lowerleg'):
        return 'shin' + side
    if base == 'foot' or base.startswith('toe'):
        return 'foot' + side
    return 'head'  # skull, jaw, face, eyes and tongue groups


def smoothstep(a, b, x):
    t = np.clip((np.asarray(x, dtype=np.float64) - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def unit(v):
    v = np.asarray(v, dtype=np.float64)
    return v / np.linalg.norm(v)


def vertex_normals(points, polys):
    normals = np.zeros_like(points)
    for poly in polys:
        p = points[list(poly)]
        n = np.zeros(3)
        for k in range(1, len(poly) - 1):
            n += np.cross(p[k] - p[0], p[k + 1] - p[0])
        for index in poly:
            normals[index] += n
    lengths = np.linalg.norm(normals, axis=1)
    lengths[lengths < 1e-12] = 1.0
    return normals / lengths[:, None]


def polyline_param(point, nodes):
    """Arc length of the closest point on a polyline."""
    best = (0.0, 1e9)
    travelled = 0.0
    for a, b in zip(nodes[:-1], nodes[1:]):
        ab = b - a
        length = np.linalg.norm(ab)
        t = float(np.clip(np.dot(point - a, ab) / (length * length), 0.0, 1.0))
        distance = float(np.linalg.norm(point - (a + t * ab)))
        if distance < best[1]:
            best = (travelled + t * length, distance)
        travelled += length
    return best[0]


def source():
    """The shaped body with gear shaping, as quads with full-rig weights, ready to decimate."""
    verts, groups = mh.load_obj()
    count = len(verts)
    shaped = verts.copy()
    for name, weight in SHAPE:
        shaped += weight * mh.load_target(name, count)
    body_polys = [tuple(f) for f in groups['body']]
    body_index = np.array(sorted({i for f in body_polys for i in f}))
    low, high = shaped[body_index, 1].min(), shaped[body_index, 1].max()
    scale = BODY_HEIGHT_M / (high - low)
    points = (shaped - np.array([0.0, low, 0.0])) * scale + np.array([0.0, SOLE_M, 0.0])
    skeleton = mh.load_skeleton()

    def marker(bone, end='head'):
        return points[skeleton[bone][end]].mean(axis=0)

    weights = np.zeros((count, len(JOINTS)))
    lips = np.zeros(count)
    for bone, (index, value) in mh.load_weights(count).items():
        np.add.at(weights[:, JI[rig_joint_for(bone)]], index, value)
        if bone.startswith('oris'):
            np.add.at(lips, index, value)
    totals = weights[body_index].sum(axis=1)
    if totals.min() < 0.9 or totals.max() > 1.1:
        raise RuntimeError('source weights do not cover the body')
    weights = weights / np.maximum(weights.sum(axis=1), 1e-9)[:, None]

    heads = {'root': np.zeros(3), 'pelvis': marker('spine05'), 'spine_01': marker('spine04'), 'spine_02': marker('spine02'),
             'chest': marker('spine01'), 'neck': marker('neck01'), 'head': marker('head')}
    for name in list(heads):
        heads[name][0] = 0.0
    for side, tag in (('_l', '.L'), ('_r', '.R')):
        heads['clavicle' + side] = marker('clavicle' + tag)
        heads['upper_arm' + side] = marker('upperarm01' + tag)
        heads['forearm' + side] = marker('lowerarm01' + tag)
        heads['hand' + side] = marker('wrist' + tag)
        heads['fingers' + side] = np.mean([marker('finger%d-1%s' % (k, tag)) for k in (2, 3, 4, 5)], axis=0)
        heads['fingers2' + side] = np.mean([marker('finger%d-2%s' % (k, tag)) for k in (2, 3, 4, 5)], axis=0)
        heads['thumb' + side] = marker('finger1-2' + tag)
        heads['thigh' + side] = marker('upperleg01' + tag)
        heads['shin' + side] = marker('lowerleg01' + tag)
        heads['foot' + side] = marker('foot' + tag)
    # The rig is exactly symmetric: average each pair across the centre plane.
    mirror = np.array([-1.0, 1.0, 1.0])
    for name in JOINTS:
        if name.endswith('_l'):
            other = name[:-2] + '_r'
            mean = (heads[name] + heads[other] * mirror) / 2
            heads[name], heads[other] = mean, mean * mirror

    # Hand measures used by the runtime grip: fingertip and palm directions in the bind pose.
    hands = {}
    for side, tag in (('_l', '.L'), ('_r', '.R')):
        finger = unit(heads['fingers' + side] - heads['hand' + side])
        tip = marker('finger3-3' + tag, 'tail')
        across = unit(marker('finger2-1' + tag) - marker('finger5-1' + tag))  # little finger -> index finger
        palm = unit(np.cross(finger, across)) * (1.0 if side == '_l' else -1.0)  # out of the palm, not the back of the hand
        hands[side] = {'finger': finger, 'across': across, 'palm': palm, 'tip': tip}
    # Make the right hand's frame the exact mirror of the left's.
    for key in ('finger', 'across', 'palm', 'tip'):
        hands['_r'][key] = hands['_l'][key] * mirror
    hands['_r']['across'] = hands['_l']['across'] * mirror

    # Landmarks measured on the mesh.
    dominant = weights.argmax(axis=1)
    head_index = body_index[dominant[body_index] == JI['head']]
    skull = points[head_index]
    eyes = {side: points[sorted({i for f in groups['helper-%s-eye' % side] for i in f})] for side in ('l', 'r')}
    eye_y = float(np.mean([eyes[s][:, 1].mean() for s in eyes]))
    lip_index = body_index[lips[body_index] > 0.5]
    ear_index = head_index[np.abs(skull[:, 0]) > 0.9 * np.abs(skull[:, 0]).max()]
    marks = {
        'crown': float(skull[:, 1].max()), 'eye_y': eye_y,
        'eye_x': float(np.mean([abs(eyes[s][:, 0].mean()) for s in eyes])),
        'eye_z': float(np.mean([eyes[s][:, 2].max() for s in eyes])),
        'eye_r': float(np.mean([np.ptp(eyes[s][:, 1]) for s in eyes]) / 2),
        'ear_top': float(points[ear_index, 1].max()), 'ear_bottom': float(points[ear_index, 1].min()),
        'ear_z': float(points[ear_index, 2].mean()),
        'lip_y': float(points[lip_index, 1].mean()), 'lip_z': float(points[lip_index, 2].max()),
        'lip_half': float(np.abs(points[lip_index, 0]).max()), 'lip_h': float(np.ptp(points[lip_index, 1])),
        'head_half': float(np.abs(skull[:, 0]).max()), 'head_back': float(skull[:, 2].min()),
        'head_front': float(skull[skull[:, 1] > eye_y + 0.02][:, 2].max()),
        'chin': float(skull[:, 1].min()),
    }

    # Slight stylisation: scale the head about the top of the neck.
    pivot = heads['head'].copy()
    share = weights[:, JI['head']]
    points = points + share[:, None] * (HEAD_SCALE - 1.0) * (points - pivot)
    for key in ('crown', 'eye_y', 'ear_top', 'ear_bottom', 'lip_y', 'chin'):
        marks[key] = pivot[1] + (marks[key] - pivot[1]) * HEAD_SCALE
    for key in ('eye_z', 'ear_z', 'lip_z', 'head_back', 'head_front'):
        marks[key] = pivot[2] + (marks[key] - pivot[2]) * HEAD_SCALE
    for key in ('eye_x', 'eye_r', 'lip_half', 'lip_h', 'head_half'):
        marks[key] *= HEAD_SCALE

    lay = layout.measure(heads, marks)

    # Gear shaping on the body surface: the life jacket's foam, the shorts and a little hair volume.
    # The unshaped surface is kept as `paint`: UVs are taken from it, so painted edges sit exactly on shaped ones.
    paint = points.copy()
    normals = vertex_normals(points, body_polys)
    torso = weights[:, [JI[n] for n in TORSO]].sum(axis=1)
    legs = weights[:, [JI[n] for n in ('pelvis', 'spine_01', 'thigh_l', 'thigh_r')]].sum(axis=1)
    head = weights[:, JI['head']] + weights[:, JI['neck']]
    for index in body_index:
        p, n = points[index], normals[index]
        push = 0.0
        if torso[index] > 0.3:
            vest = float(layout.vest_mask(p[0], p[1], n[2] >= 0, lay)) * float(smoothstep(0.45, 0.8, torso[index]))
            push = max(push, layout.VEST_THICK * vest)
        if legs[index] > 0.5:
            push = max(push, layout.SHORTS_THICK * float(layout.shorts_mask(p[1], lay)) * float(smoothstep(0.5, 0.8, legs[index])))
        if head[index] > 0.5:
            az = math.degrees(math.atan2(p[0], p[2] - lay['head_cz']))
            push = max(push, layout.HAIR_THICK * float(layout.hair_mask(az, p[1], lay)))
        if push:
            points[index] = p + n * push

    # Faces hidden by authored gear: the feet inside the booties and the scalp inside the cap.
    foot = weights[:, [JI['foot_l'], JI['foot_r']]].sum(axis=1)
    kept, dropped = [], {'foot': 0, 'scalp': 0}
    for poly in body_polys:
        corner = points[list(poly)]
        if corner[:, 1].max() < lay['boot_hide'] and foot[list(poly)].min() > 0.3:
            dropped['foot'] += 1
        elif min(layout.cap_inside(q, lay) for q in corner) > 0.012 and dominant[list(poly)].tolist().count(JI['head']) == len(poly):
            dropped['scalp'] += 1
        else:
            kept.append(poly)

    used = np.array(sorted({i for poly in kept for i in poly}))
    remap = -np.ones(count, dtype=np.int64)
    remap[used] = np.arange(len(used))
    # How much detail each vertex keeps through decimation: face and hands most, covered torso least.
    keep = np.full(count, 0.3)
    face = smoothstep(lay['head_cz'] - 0.02, lay['head_cz'] + 0.03, points[:, 2])
    keep = np.maximum(keep, (0.45 + 0.3 * face) * smoothstep(0.3, 0.8, weights[:, JI['head']]))
    hand = weights[:, [JI[n + s] for n in ('hand', 'fingers', 'fingers2', 'thumb') for s in ('_l', '_r')]].sum(axis=1)
    keep = np.maximum(keep, 0.85 * smoothstep(0.3, 0.8, hand))
    eye_polys = {side: [tuple(f) for f in groups['helper-%s-eye' % side]] for side in ('l', 'r')}
    eye_used = np.array(sorted({i for side in eye_polys for f in eye_polys[side] for i in f}))
    eye_remap = -np.ones(count, dtype=np.int64)
    eye_remap[eye_used] = np.arange(len(eye_used))
    return {
        'positions': points[used], 'paint': paint[used], 'weights': weights[used], 'keep': keep[used],
        'polys': [tuple(int(remap[i]) for i in poly) for poly in kept],
        'eye_positions': points[eye_used],
        'eye_polys': {side: [tuple(int(eye_remap[i]) for i in f) for f in eye_polys[side]] for side in eye_polys},
        'foot_points': {side: points[body_index[(weights[body_index, JI['foot' + side]] > 0.5)]] for side in ('_l', '_r')},
        'ankle_points': {side: points[body_index[(weights[body_index, JI['shin' + side]] + weights[body_index, JI['foot' + side]] > 0.9)
                                                  & (points[body_index, 1] < lay['boot_collar'] + 0.02)]] for side in ('_l', '_r')},
        'heads': heads, 'hands': hands, 'layout': lay, 'scale': scale,
        'report': {'sourceVertices': int(len(used)), 'sourcePolygons': len(kept),
                   'sourceTriangles': int(sum(len(p) - 2 for p in kept)), 'dropped': dropped,
                   'statureM': float(points[body_index, 1].max() - SOLE_M), 'shape': SHAPE},
    }


class Builder:
    """Accumulates the final triangle mesh: vertices with weights, and triangles with per-corner UVs."""

    def __init__(self):
        self.points, self.weights, self.tris, self.uvs, self.regions, self.smooth = [], [], [], [], [], []

    def vertex(self, point, weights):
        self.points.append(np.asarray(point, dtype=np.float64))
        if isinstance(weights, dict):
            row = np.zeros(len(JOINTS))
            for name, value in weights.items():
                row[JI[name]] = value
            weights = row
        self.weights.append(np.asarray(weights, dtype=np.float64))
        return len(self.points) - 1

    def poly(self, indices, uvs, region, smooth=True):
        for k in range(1, len(indices) - 1):
            self.tris.append((indices[0], indices[k], indices[k + 1]))
            self.uvs.append((uvs[0], uvs[k], uvs[k + 1]))
            self.regions.append(region)
            self.smooth.append(smooth)


def dress(src, mesh):
    """Regions, UVs and authored gear on the decimated body. `mesh` holds positions, weights and tris."""
    lay, heads = src['layout'], src['heads']
    points, paint, weights, tris = mesh['positions'], mesh['paint'], mesh['weights'], mesh['tris']
    weights = weights / weights.sum(axis=1)[:, None]
    dominant = weights.argmax(axis=1)
    out = Builder()
    for p, w in zip(points, weights):
        out.vertex(p, w)

    arm_nodes = {s: [heads['upper_arm' + s], heads['forearm' + s], heads['hand' + s], heads['fingers' + s],
                     heads['fingers' + s] + 0.09 * src['hands'][s]['finger']] for s in ('_l', '_r')}
    leg_nodes = {s: [heads['thigh' + s], heads['shin' + s], heads['foot' + s]] for s in ('_l', '_r')}
    counts = {}
    for tri in tris:
        shaped = points[list(tri)]
        normal = np.cross(shaped[1] - shaped[0], shaped[2] - shaped[0])
        corner = paint[list(tri)]
        centre = corner.mean(axis=0)
        tally = np.bincount(dominant[list(tri)], weights=weights[list(tri), dominant[list(tri)]], minlength=len(JOINTS))
        joint = JOINTS[int(tally.argmax())]
        side = joint[-2:] if joint[-2:] in ('_l', '_r') else ''
        base = joint[:-2] if side else joint
        if base == 'head' or (base == 'neck' and centre[1] > lay['collar_y']):
            region = 'head'
            az = [math.degrees(math.atan2(q[0], q[2] - lay['head_cz'])) for q in corner]
            if max(az) - min(az) > 180:  # the seam runs down the back of the head
                az = [a + 360 if a < 0 else a for a in az]
            uvs = [layout.head_uv(a, q[1], lay) for a, q in zip(az, corner)]
        elif base in ('upper_arm', 'forearm', 'hand', 'fingers', 'fingers2', 'thumb'):
            region = 'arm'
            key = side or ('_l' if centre[0] >= 0 else '_r')
            uvs = [layout.arm_uv(polyline_param(q, arm_nodes[key]), lay) for q in corner]
        elif base in ('thigh', 'shin', 'foot') or (base in ('pelvis', 'spine_01') and centre[1] < lay['belt_y'] - 0.03):
            region = 'leg'
            sign = 1.0 if centre[0] >= 0 else -1.0
            hip, knee, ankle = leg_nodes['_l' if sign > 0 else '_r']
            angles = []
            for q in corner:
                if q[1] >= hip[1]:
                    axis = np.array([hip[0] * 0.55, q[1], hip[2]])
                elif q[1] >= knee[1]:
                    axis = hip + (knee - hip) * ((hip[1] - q[1]) / (hip[1] - knee[1]))
                else:
                    axis = knee + (ankle - knee) * min(1.0, (knee[1] - q[1]) / (knee[1] - ankle[1]))
                angles.append(math.degrees(math.atan2(q[2] - axis[2], (q[0] - axis[0]) * sign)) + 180.0)
            if max(angles) - min(angles) > 180:
                angles = [angle + 360 if angle < 180 else angle for angle in angles]
            uvs = [layout.leg_uv(angle, q[1], lay) for angle, q in zip(angles, corner)]
        else:
            region = 'torso'
            front = normal[2] >= 0
            uvs = [layout.torso_uv(q[0], q[1], front, lay) for q in corner]
        counts[region] = counts.get(region, 0) + 1
        out.poly(list(tri), uvs, region)

    # Eyes: MakeHuman's own eyeballs, mapped from the front onto the painted iris.
    eye_offset = len(out.points)
    for p in src['eye_positions']:
        out.vertex(p, {'head': 1.0})
    for side, polys in src['eye_polys'].items():
        ball = src['eye_positions'][sorted({i for f in polys for i in f})]
        centre, radius = ball.mean(axis=0), np.ptp(ball[:, 1]) / 2
        for poly in polys:
            corner = src['eye_positions'][list(poly)]
            uvs = [layout.eye_uv((q[0] - centre[0]) / radius, (q[1] - centre[1]) / radius, q[2] > centre[2]) for q in corner]
            out.poly([eye_offset + i for i in poly], uvs, 'eye')

    add_booties(out, src, lay)
    add_cap(out, lay)

    positions = np.array(out.points)
    full = np.array(out.weights)
    full[:, JI['root']] = 0.0
    full = full / full.sum(axis=1)[:, None]
    order = np.argsort(-full, axis=1)
    kept = order[:, :MAX_INFLUENCES]
    lost = 1.0 - np.take_along_axis(full, kept, axis=1).sum(axis=1)
    if lost.max() > PROJECTION_LIMIT:
        raise RuntimeError('projection guard: vertex %d drops %.4f of its weight' % (int(lost.argmax()), float(lost.max())))
    projected = np.zeros_like(full)
    np.put_along_axis(projected, kept, np.take_along_axis(full, kept, axis=1), axis=1)
    projected = projected / projected.sum(axis=1)[:, None]
    counts.update({name: out.regions.count(name) for name in ('eye', 'boot', 'cap')})
    return {'positions': positions, 'weights': projected, 'tris': out.tris, 'uvs': out.uvs, 'smooth': out.smooth,
            'report': {'triangles': len(out.tris), 'vertices': int(len(positions)), 'regions': counts,
                       'maxDroppedWeight': float(lost.max()),
                       'statureWithCapM': float(positions[:, 1].max()), 'minYM': float(positions[:, 1].min())}}


def add_booties(out, src, lay):
    """Neoprene booties: a loft around each foot and a cuff up to the collar above the ankle."""
    for side in ('_l', '_r'):
        foot = src['foot_points'][side]
        foot = foot[foot[:, 1] < lay['boot_collar']]
        z0, z1 = foot[:, 2].min() - 0.007, foot[:, 2].max() + 0.008
        stations, ring_size = 10, 12
        top_limit = heads_y = src['heads']['foot' + side][1] + 0.012
        rings = []
        for k in range(stations):
            z = z0 + (z1 - z0) * k / (stations - 1)
            slab = foot[np.abs(foot[:, 2] - np.clip(z, foot[:, 2].min() + 0.008, foot[:, 2].max() - 0.008)) < 0.016]
            if len(slab) == 0:
                slab = foot
            x_low, x_high = slab[:, 0].min() - 0.006, slab[:, 0].max() + 0.006
            top = min(slab[:, 1].max() + 0.007, top_limit)
            end = min(k, stations - 1 - k)
            shrink = (0.55, 0.86)[end] if end < 2 else 1.0
            cx, cy = (x_low + x_high) / 2, top / 2
            rx, ry = (x_high - x_low) / 2 * shrink, top / 2 * (shrink if end == 0 else 1.0)
            if end == 0:
                cy = ry
            ring = []
            for m in range(ring_size):
                theta = 2 * math.pi * (m + 0.5) / ring_size
                c, s = math.cos(theta), math.sin(theta)
                px = cx + rx * math.copysign(abs(c) ** 0.55, c)
                py = max(0.0, cy + ry * math.copysign(abs(s) ** (0.40 if s < 0 else 0.60), s))
                ring.append(out.vertex([px, py, z], {'foot' + side: 1.0}))
            rings.append(ring)

        def boot_poly(indices):
            ys = [out.points[i][1] for i in indices]
            name = 'sole' if max(ys) < 0.014 else 'boot'
            out.poly(indices, [layout.swatch_uv(name)] * len(indices), 'boot')

        for a, b in zip(rings[:-1], rings[1:]):
            for m in range(ring_size):
                n = (m + 1) % ring_size
                boot_poly([a[m], a[n], b[n], b[m]])
        for ring, flip in ((rings[0], False), (rings[-1], True)):
            centre = np.mean([out.points[i] for i in ring], axis=0)
            hub = out.vertex(centre + np.array([0, 0, 0.003 if flip else -0.003]), {'foot' + side: 1.0})
            for m in range(ring_size):
                n = (m + 1) % ring_size
                boot_poly([hub, ring[n], ring[m]] if not flip else [hub, ring[m], ring[n]])

        # Cuff: a short tube round the ankle, closed in toward the leg at the collar.
        ankle = src['ankle_points'][side]
        segments = 12
        levels = [(heads_y - 0.03, 0.0), ((heads_y + lay['boot_collar']) / 2, 0.5), (lay['boot_collar'], 1.0)]
        tube = []
        for y, shin in levels:
            slab = ankle[np.abs(ankle[:, 1] - y) < 0.014]
            if len(slab) < 6:
                slab = ankle[np.abs(ankle[:, 1] - y) < 0.03]
            cx, cz = (slab[:, 0].min() + slab[:, 0].max()) / 2, (slab[:, 2].min() + slab[:, 2].max()) / 2
            rx, rz = np.ptp(slab[:, 0]) / 2 + 0.006, np.ptp(slab[:, 2]) / 2 + 0.006
            ring = [out.vertex([cx + rx * math.cos(2 * math.pi * m / segments), y, cz + rz * math.sin(2 * math.pi * m / segments)],
                               {'foot' + side: 1.0 - shin, 'shin' + side: shin} if shin < 1 else {'shin' + side: 1.0})
                    for m in range(segments)]
            tube.append((ring, cx, cz, rx, rz, y))
        for (a, *_), (b, *_) in zip(tube[:-1], tube[1:]):
            for m in range(segments):
                n = (m + 1) % segments
                out.poly([a[m], b[m], b[n], a[n]], [layout.swatch_uv('boot')] * 4, 'boot')
        ring, cx, cz, rx, rz, y = tube[-1]
        lip = [out.vertex([cx + (rx - 0.011) * math.cos(2 * math.pi * m / segments), y - 0.002,
                           cz + (rz - 0.011) * math.sin(2 * math.pi * m / segments)], {'shin' + side: 1.0}) for m in range(segments)]
        for m in range(segments):
            n = (m + 1) % segments
            out.poly([ring[m], lip[m], lip[n], ring[n]], [layout.swatch_uv('sole')] * 4, 'boot')


def add_cap(out, lay):
    """Baseball cap, rigid to the head: a six-panel crown, a curved peak and a button."""
    head = {'head': 1.0}
    n_az = 24
    step = 360.0 / n_az
    rows = 7
    grid = {}

    def crown_vertex(i, row):
        key = (i % n_az, row)
        if key not in grid:
            az = key[0] * step
            el_rim = layout.cap_rim_el(az, lay)
            el = 90.0 - (90.0 - el_rim) * (row / rows) ** 0.9
            grid[key] = out.vertex(layout.cap_point(az, el, lay), head)
        return grid[key]

    pole = out.vertex(layout.cap_point(0, 90, lay), head)
    for i in range(n_az):
        a0, a1 = i * step, (i + 1) * step
        out.poly([pole, crown_vertex(i, 1), crown_vertex(i + 1, 1)],
                 [layout.cap_uv((a0 + a1) / 2, 0.0), layout.cap_uv(a0, 1 / rows), layout.cap_uv(a1, 1 / rows)], 'cap')
        for row in range(1, rows):
            out.poly([crown_vertex(i, row), crown_vertex(i, row + 1), crown_vertex(i + 1, row + 1), crown_vertex(i + 1, row)],
                     [layout.cap_uv(a0, row / rows), layout.cap_uv(a0, (row + 1) / rows),
                      layout.cap_uv(a1, (row + 1) / rows), layout.cap_uv(a1, row / rows)], 'cap')
    # Rim: turn the edge in toward the head so the crown has thickness.
    inner = {}
    for i in range(n_az):
        p = out.points[crown_vertex(i, rows)]
        centre = np.array([0.0, p[1], lay['cap_c'][2]])
        inner[i] = out.vertex(centre + (p - centre) * 0.9, head)
    for i in range(n_az):
        j = (i + 1) % n_az
        out.poly([crown_vertex(i, rows), inner[i], inner[j], crown_vertex(j, rows)], [layout.swatch_uv('cap_under')] * 4, 'cap')

    # Peak: a curved sheet from the front rim, with a top and an underside.
    span, columns, depth_rows = 62.0, 10, 4
    top, under = [], []
    for r in range(depth_rows + 1):
        t = r / depth_rows
        row_top, row_under = [], []
        for c in range(columns + 1):
            az = -span + 2 * span * c / columns
            base = layout.cap_point(az, layout.cap_rim_el(az, lay), lay)
            shape = math.cos(math.radians(az) * 90 / span) ** 0.75
            reach = lay['cap_peak'] * shape * t
            point = base + np.array([math.sin(math.radians(az)) * reach * 0.55, -0.004 - 0.018 * t * t * shape
                                     - 0.012 * (1 - shape) * t, math.cos(math.radians(az)) * reach + 0.004 * t])
            row_top.append(out.vertex(point + np.array([0, 0.0025, 0]), head))
            row_under.append(out.vertex(point - np.array([0, 0.0025, 0]), head))
        top.append(row_top)
        under.append(row_under)
    for r in range(depth_rows):
        for c in range(columns):
            uv = [layout.peak_uv(c / columns, r / depth_rows), layout.peak_uv(c / columns, (r + 1) / depth_rows),
                  layout.peak_uv((c + 1) / columns, (r + 1) / depth_rows), layout.peak_uv((c + 1) / columns, r / depth_rows)]
            out.poly([top[r][c], top[r + 1][c], top[r + 1][c + 1], top[r][c + 1]], uv, 'cap')
            out.poly([under[r][c], under[r][c + 1], under[r + 1][c + 1], under[r + 1][c]], [layout.swatch_uv('cap_under')] * 4, 'cap')
    edge = [(top[depth_rows][c], under[depth_rows][c]) for c in range(columns + 1)]
    edge = [(top[r][0], under[r][0]) for r in range(depth_rows)] + edge + [(top[r][columns], under[r][columns]) for r in range(depth_rows - 1, -1, -1)]
    for (a_top, a_under), (b_top, b_under) in zip(edge[:-1], edge[1:]):
        out.poly([a_top, a_under, b_under, b_top], [layout.swatch_uv('cap_under')] * 4, 'cap')

    # Button on top.
    c = layout.cap_point(0, 90, lay)
    ring = [out.vertex(c + np.array([0.009 * math.cos(2 * math.pi * m / 8), 0.002, 0.009 * math.sin(2 * math.pi * m / 8)]), head) for m in range(8)]
    hub = out.vertex(c + np.array([0, 0.007, 0]), head)
    for m in range(8):
        out.poly([hub, ring[(m + 1) % 8], ring[m]], [layout.cap_uv(0, 0.0)] * 3, 'cap')

"""Reduces the shaped body to the triangle budget with Blender's collapse decimation.

  Blender --background --factory-startup --python-exit-code 1 \
    --python art/sailor/decimate_blender.py -- <source.npz> <out.npz> <ratio>

Only the Decimate modifier is used. Skin weights (and two extra columns the caller
packs after them) ride through as vertex groups, so Blender interpolates them onto
the surviving vertices. The `keep` group steers the
reduction: the face and hands keep most of their detail, the covered torso least.
"""
import sys

import bpy
import numpy as np


def main():
    argv = sys.argv[sys.argv.index('--') + 1:]
    src = np.load(argv[0])
    ratio = float(argv[2])
    positions, polys, weights, keep = src['positions'], src['polys'], src['weights'], src['keep']
    for item in list(bpy.data.objects):
        bpy.data.objects.remove(item)
    mesh = bpy.data.meshes.new('body')
    mesh.from_pydata(positions.tolist(), [], [[int(i) for i in poly if i >= 0] for poly in polys])
    mesh.update()
    obj = bpy.data.objects.new('body', mesh)
    bpy.context.collection.objects.link(obj)
    joints = weights.shape[1]
    for j in range(joints):
        group = obj.vertex_groups.new(name='joint%02d' % j)
        for i in np.nonzero(weights[:, j] > 0)[0]:
            group.add([int(i)], float(weights[i, j]), 'REPLACE')
    group = obj.vertex_groups.new(name='keep')
    for i, value in enumerate(keep):
        group.add([i], float(value), 'REPLACE')

    modifier = obj.modifiers.new('decimate', 'DECIMATE')
    modifier.decimate_type = 'COLLAPSE'
    modifier.ratio = ratio
    modifier.vertex_group = 'keep'
    # Weighted vertices are the ones the modifier prefers to remove, so the group is inverted to protect them.
    modifier.invert_vertex_group = True
    modifier.vertex_group_factor = float(argv[3]) if len(argv) > 3 else 4.0
    modifier.use_symmetry = True
    modifier.symmetry_axis = 'X'
    modifier.use_collapse_triangulate = True

    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    result = evaluated.to_mesh()
    result.calc_loop_triangles()
    count = len(result.vertices)
    out_positions = np.empty(count * 3, dtype=np.float32)
    result.vertices.foreach_get('co', out_positions)
    tris = np.empty(len(result.loop_triangles) * 3, dtype=np.int32)
    result.loop_triangles.foreach_get('vertices', tris)
    names = [g.name for g in evaluated.vertex_groups]
    out_weights = np.zeros((count, joints), dtype=np.float64)
    for vertex in result.vertices:
        for g in vertex.groups:
            name = names[g.group]
            if name.startswith('joint'):
                out_weights[vertex.index, int(name[5:])] = g.weight
    if out_weights[:, :-2].sum(axis=1).min() < 0.5:  # the last two groups carry the unshaped surface, not weights
        raise RuntimeError('a decimated vertex lost its skin weights')
    np.savez(argv[1], positions=out_positions.reshape(-1, 3).astype(np.float64), tris=tris.reshape(-1, 3), weights=out_weights)
    print('DECIMATED vertices=%d triangles=%d blender=%s' % (count, len(tris) // 3, bpy.app.version_string))


main()

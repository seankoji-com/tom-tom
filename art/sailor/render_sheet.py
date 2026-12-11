"""Inspection renders of the built GLB in its bind pose. Cycles on the CPU; no GPU needed.

  Blender --background --factory-startup --python art/sailor/render_sheet.py -- public/sailor.glb <out-dir>

Evidence for a person to look at, not an acceptance check. Blender's glTF importer is used
here only to view the finished file; nothing from this step goes back into the asset.
"""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

VIEWS = {  # name: (camera position, look-at, orthographic scale), in glTF axes (+Y up, +Z front)
    'front': ((0, 0.72, 4), (0, 0.72, 0), 1.55), 'back': ((0, 0.72, -4), (0, 0.72, 0), 1.55),
    'side': ((4, 0.72, 0), (0, 0.72, 0), 1.55), 'three-quarter': ((2.6, 1.1, 3), (0, 0.72, 0), 1.6),
    'face': ((0.25, 1.24, 3), (0, 1.22, 0), 0.42), 'face-side': ((3, 1.24, 1.2), (0, 1.22, 0), 0.42),
    'hand': ((2.5, 0.9, 2.5), (0.36, 0.72, 0.02), 0.34), 'feet': ((2, 0.5, 3), (0, 0.08, 0.03), 0.5),
}


def main():
    argv = sys.argv[sys.argv.index('--') + 1:]
    out = Path(argv[1])
    out.mkdir(parents=True, exist_ok=True)
    for item in list(bpy.data.objects):
        bpy.data.objects.remove(item)
    bpy.ops.import_scene.gltf(filepath=argv[0])
    scene = bpy.context.scene
    # Cycles on the CPU: it needs no GPU context, so it also runs headless inside a sandbox.
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 2
    scene.render.resolution_x, scene.render.resolution_y = 720, 900
    scene.view_settings.view_transform = 'Standard'
    world = bpy.data.worlds.new('sky')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (0.62, 0.68, 0.76, 1.0)
    world.node_tree.nodes['Background'].inputs[1].default_value = 0.9
    scene.world = world
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 2.6
    sun.rotation_euler = (math.radians(52), 0.0, math.radians(35))
    scene.collection.objects.link(sun)
    camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
    camera.data.type = 'ORTHO'
    scene.collection.objects.link(camera)
    scene.camera = camera
    for name, (position, target, scale) in VIEWS.items():
        # glTF (x, y, z) is Blender (x, -z, y).
        eye = Vector((position[0], -position[2], position[1]))
        aim = Vector((target[0], -target[2], target[1]))
        camera.location = eye
        camera.rotation_euler = (aim - eye).to_track_quat('-Z', 'Y').to_euler()
        camera.data.ortho_scale = scale
        scene.render.filepath = str(out / (name + '.png'))
        bpy.ops.render.render(write_still=True)
    print('SHEET', out, len(VIEWS))


main()

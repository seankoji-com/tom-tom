"""Writes public/sailor.glb: one skinned mesh, the 27-joint rig and the embedded texture.

This is the project's own writer (plain Python and numpy); Blender's glTF add-on is not used.
The file has no animations: the game poses the rig from the sailing state every frame.
Runtime measures the game needs (grip points, kit regions) travel in the asset's `extras`.
"""
import hashlib
import json
import struct

import numpy as np

import body

FLOAT, USHORT, UBYTE = 5126, 5123, 5121


class Buffer:
    def __init__(self):
        self.data = bytearray()
        self.views, self.accessors = [], []

    def view(self, payload, target=None):
        while len(self.data) % 4:
            self.data.append(0)
        entry = {'buffer': 0, 'byteOffset': len(self.data), 'byteLength': len(payload)}
        if target:
            entry['target'] = target
        self.data.extend(payload)
        self.views.append(entry)
        return len(self.views) - 1

    def accessor(self, array, kind, component, target=None, bounds=False):
        array = np.ascontiguousarray(array)
        entry = {'bufferView': self.view(array.tobytes(), target), 'componentType': component, 'count': int(array.shape[0]), 'type': kind}
        if bounds:
            flat = array.reshape(array.shape[0], -1)
            entry['min'] = [float(x) for x in flat.min(axis=0)]
            entry['max'] = [float(x) for x in flat.max(axis=0)]
        self.accessors.append(entry)
        return len(self.accessors) - 1


def write(character, src, png, kit, path):
    positions, weights = character['positions'], character['weights']
    tris, tri_uvs = character['tris'], character['uvs']

    # Smooth normals from the source vertices, so UV seams do not show as creases.
    normals = np.zeros_like(positions)
    corners = positions[np.array(tris)]
    face = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    for k in range(3):
        np.add.at(normals, np.array(tris)[:, k], face)
    normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-12)

    # Runtime vertices are unique (source vertex, uv) pairs.
    lookup, source, uvs, indices = {}, [], [], []
    for tri, uv3 in zip(tris, tri_uvs):
        for vertex, uv in zip(tri, uv3):
            key = (int(vertex), round(uv[0], 6), round(uv[1], 6))
            if key not in lookup:
                lookup[key] = len(source)
                source.append(int(vertex))
                uvs.append(uv)
            indices.append(lookup[key])
    source = np.array(source, dtype=np.int64)
    if len(source) > 65535:
        raise RuntimeError('mesh too large for 16-bit indices')
    order = np.argsort(-weights[source], axis=1)[:, :4]
    joint_weight = np.take_along_axis(weights[source], order, axis=1).astype(np.float32)
    joint_index = np.where(joint_weight > 0, order, 0).astype(np.uint8)
    joint_weight /= joint_weight.sum(axis=1, keepdims=True)

    buffer = Buffer()
    attributes = {
        'POSITION': buffer.accessor(positions[source].astype(np.float32), 'VEC3', FLOAT, 34962, bounds=True),
        'NORMAL': buffer.accessor(normals[source].astype(np.float32), 'VEC3', FLOAT, 34962),
        'TEXCOORD_0': buffer.accessor(np.array(uvs, dtype=np.float32), 'VEC2', FLOAT, 34962),
        'JOINTS_0': buffer.accessor(joint_index, 'VEC4', UBYTE, 34962),
        'WEIGHTS_0': buffer.accessor(joint_weight, 'VEC4', FLOAT, 34962),
    }
    primitive = {'attributes': attributes, 'indices': buffer.accessor(np.array(indices, dtype=np.uint16), 'SCALAR', USHORT, 34963),
                 'material': 0, 'mode': 4}

    # Skeleton: translation-only rest, identity rest rotations.
    names = body.JOINTS
    heads = src['heads']
    nodes = []
    for name in names:
        parent = body.PARENTS[name]
        local = heads[name] - (heads[parent] if parent else 0.0)
        node = {'name': name, 'translation': [float(np.float32(x)) for x in local]}
        children = [names.index(child) for child in names if body.PARENTS[child] == name]
        if children:
            node['children'] = children
        nodes.append(node)
    inverse_bind = np.zeros((len(names), 4, 4), dtype=np.float32)
    for index, name in enumerate(names):
        matrix = np.eye(4)
        matrix[:3, 3] = -heads[name]
        inverse_bind[index] = matrix.T  # column-major
    skin = {'joints': list(range(len(names))), 'skeleton': 0,
            'inverseBindMatrices': buffer.accessor(inverse_bind.reshape(-1, 16), 'MAT4', FLOAT)}
    nodes.append({'name': 'sailor', 'mesh': 0, 'skin': 0})

    def vec(value):
        return [round(float(x), 6) for x in value]

    # Grip: where a held rope or tiller extension sits in the hand, as an offset from the wrist joint in bind axes,
    # with the hand's own directions so the game can wrap the fingers round it.
    hands = {}
    for side in ('_l', '_r'):
        frame = src['hands'][side]
        knuckle = heads['fingers' + side] - heads['hand' + side]
        hands[side[1]] = {'grip': vec(0.92 * knuckle + 0.024 * frame['palm']), 'finger': vec(frame['finger']),
                          'across': vec(frame['across']), 'palm': vec(frame['palm'])}
    lay = src['layout']
    extras = {
        'kit': kit,
        'hands': hands,
        'measures': {'statureM': round(float(positions[:, 1].max()), 4), 'crownM': round(float(lay['crown']), 4),
                     'eyeM': vec([lay['eye_x'], lay['eye_y'], lay['eye_z']]), 'soleM': body.SOLE_M,
                     'capTopM': vec(character['positions'][np.argmax(positions[:, 1])])},
    }
    image_view = buffer.view(png)
    document = {
        'asset': {'version': '2.0', 'generator': 'tom-tom sailor pipeline (art/sailor/export_glb.py)', 'extras': extras},
        'scene': 0, 'scenes': [{'name': 'sailor', 'nodes': [0, len(names)]}],
        'nodes': nodes, 'meshes': [{'name': 'sailor', 'primitives': [primitive]}], 'skins': [skin],
        'materials': [{'name': 'sailor', 'doubleSided': False,
                       'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicFactor': 0.0, 'roughnessFactor': 0.86}}],
        'textures': [{'sampler': 0, 'source': 0}],
        'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 33071, 'wrapT': 33071}],
        'images': [{'name': 'sailor_kit', 'mimeType': 'image/png', 'bufferView': image_view}],
        'accessors': buffer.accessors, 'bufferViews': buffer.views, 'buffers': [{'byteLength': 0}],
    }
    binary = bytes(buffer.data) + b'\x00' * (-len(buffer.data) % 4)
    document['buffers'][0]['byteLength'] = len(binary)
    text = json.dumps(document, separators=(',', ':')).encode('utf8')
    text += b' ' * (-len(text) % 4)
    glb = (struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(text) + 8 + len(binary)) + struct.pack('<II', len(text), 0x4E4F534A) + text +
           struct.pack('<II', len(binary), 0x004E4942) + binary)
    path.write_bytes(glb)
    return {'file': str(path.name), 'bytes': len(glb), 'sha256': hashlib.sha256(glb).hexdigest(),
            'triangles': len(indices) // 3, 'runtimeVertices': int(len(source)), 'sourceVertices': int(len(positions)),
            'joints': len(names), 'textureBytes': len(png), 'textureSha256': hashlib.sha256(png).hexdigest()}

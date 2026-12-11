"""Readers for the CC0 MakeHuman data files used as anatomical inputs.

Only the files listed in INPUT_FILES are opened. Each is fetched once from the
pinned upstream commit into art/sailor/inputs/ (ignored by Git), and every read
checks the pinned SHA-256, so a changed file stops the build.

  python3 art/sailor/mh_source.py        # fetch what is missing and verify all hashes
"""
import hashlib
import http.client
import json
import os
import sys
import tempfile
import urllib.request
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
INPUT_DIR = HERE / 'inputs'
UPSTREAM = {
    'repository': 'makehumancommunity/makehuman',
    'commit': 'a8bc2d54ff0ac92e78ff71431b1023eda42bf482',
    'licence': 'CC0 1.0 for the graphical assets; no upstream program code is executed',
}
RAW = 'https://raw.githubusercontent.com/%s/%s/' % (UPSTREAM['repository'], UPSTREAM['commit'])
MACRO = 'makehuman/data/targets/macrodetails/'
# Local name -> (upstream path, role, sha256).
INPUT_FILES = {
    'base.obj': ('makehuman/data/3dobjs/base.obj', 'base mesh: body surface, eye helpers, joint markers',
                 '8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c'),
    'default.mhskel': ('makehuman/data/rigs/default.mhskel', 'skeleton: joint marker lookup for joint centres',
                       '99f179bce0aa850b45d4191a1d0d234c5851f881c057439470ded3bddf729a24'),
    'default_weights.mhw': ('makehuman/data/rigs/default_weights.mhw', 'skin weights, regrouped onto the sailor rig',
                            '0f3641d651ae3d00ad6b4ccee43142edb109d3bd909d27d9e4139ef1beed8625'),
    'caucasian-male-child.target': (MACRO + 'caucasian-male-child.target', 'shape target',
                                    '401b9b0349c88dc7aacb81e71f67daf747fecde0f7fd7f3f6e10fb2ce5586d1e'),
    'african-male-child.target': (MACRO + 'african-male-child.target', 'shape target',
                                  '5b89c85ed7ba9984b5e57a5844b10eb74ab7fcfa79f77a5a3ec697dd860969ed'),
    'asian-male-child.target': (MACRO + 'asian-male-child.target', 'shape target',
                                'c1b56e9cc549cd7c463f407557d7adceaa217b528c600d34c19df98bc3d6472e'),
    'universal-male-child-averagemuscle-averageweight.target': (
        MACRO + 'universal-male-child-averagemuscle-averageweight.target', 'shape target',
        '4ba5396ddabda448ece15650a566fbebfbb10239256ccb201e8f883429e12249'),
    'universal-male-child-averagemuscle-minweight.target': (
        MACRO + 'universal-male-child-averagemuscle-minweight.target', 'shape target',
        '03a9c12855ea7bea9b07191f1d02b6f1e887f118864854e61b8c14bcc110db3c'),
    'LICENSE.md': ('LICENSE.md', 'upstream licence text',
                   'edd99571ca62698f78c943fd4fffb159a413c315fa0d4819d3cec5cadaf8b4f1'),
    'LICENSE.ASSETS.md': ('LICENSE.ASSETS.md', 'upstream asset licence text (CC0)',
                          'f6089cba01cb570a24712b41ab8a586ccd3cc5ef53dc266ca50b95c288956d2c'),
}

_read = {}


def _publish(path, data):
    """Puts a verified download in the cache by an atomic rename, so no reader sees part of a file."""
    handle, partial = tempfile.mkstemp(dir=str(path.parent), prefix=path.name + '.', suffix='.part')
    try:
        with os.fdopen(handle, 'wb') as out:
            out.write(data)
            out.flush()
            os.fsync(out.fileno())
        os.replace(partial, path)
    except BaseException:
        try:
            os.unlink(partial)
        except OSError:
            pass
        raise


def fetch(name):
    """Downloads one input from the pinned commit if it is not in the cache.

    A download is checked against the pinned SHA-256 before it goes into the cache. A response a
    proxy ended early without an error, or any other altered body, is thrown away and fetched
    again; it never becomes the cached file.
    """
    path = INPUT_DIR / name
    if not path.exists():
        INPUT_DIR.mkdir(parents=True, exist_ok=True)
        data, error = b'', None
        for _attempt in range(6):  # a proxy may cut a large file short; resume from where it stopped
            headers = {'User-Agent': 'sailor-pipeline'}
            if data:
                headers['Range'] = 'bytes=%d-' % len(data)
            request = urllib.request.Request(RAW + INPUT_FILES[name][0], headers=headers)
            try:
                with urllib.request.urlopen(request, timeout=120) as response:
                    if data and response.status != 206:
                        data = b''
                    data += response.read()
            except http.client.IncompleteRead as caught:
                data += caught.partial
                error = caught
                continue
            except OSError as caught:
                error = caught
                continue
            digest = hashlib.sha256(data).hexdigest()
            if digest != INPUT_FILES[name][2]:
                error = RuntimeError('download differs from its pinned hash (%s, %d bytes)' % (digest, len(data)))
                data = b''
                continue
            _publish(path, data)
            return path
        raise RuntimeError('could not fetch %s: %s' % (name, error))
    return path


def read_bytes(name):
    """Reads one allowed input, checks its pinned hash and records it."""
    if name not in INPUT_FILES:
        raise RuntimeError('not an allowed input: ' + name)
    data = fetch(name).read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if digest != INPUT_FILES[name][2]:
        raise RuntimeError('input differs from its pinned hash: %s (%s)' % (name, digest))
    _read[name] = digest
    return data


def inputs_read():
    """Name -> sha256 for every data file opened through this module."""
    return dict(sorted(_read.items()))


def load_obj():
    """Returns vertices (decimetres, MakeHuman axes: +Y up, +Z forward, +X the figure's left) and faces by group."""
    verts, groups = [], {}
    current = None
    for line in read_bytes('base.obj').decode('utf8').splitlines():
        if line.startswith('v '):
            verts.append([float(t) for t in line.split()[1:4]])
        elif line.startswith('g '):
            current = line.split()[1]
            groups.setdefault(current, [])
        elif line.startswith('f '):
            groups[current].append([int(token.split('/')[0]) - 1 for token in line.split()[1:]])
    return np.array(verts, dtype=np.float64), groups


def load_target(name, count):
    """Returns a (count, 3) offset array for one shape target."""
    offsets = np.zeros((count, 3), dtype=np.float64)
    for line in read_bytes(name).decode('utf8').splitlines():
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        parts = line.split()
        offsets[int(parts[0])] = [float(parts[1]), float(parts[2]), float(parts[3])]
    return offsets


def load_skeleton():
    """Returns bone -> {head, tail, parent} as marker vertex index lists."""
    data = json.loads(read_bytes('default.mhskel'))
    joints = data['joints']
    return {name: {'head': joints[bone['head']], 'tail': joints[bone['tail']], 'parent': bone['parent']}
            for name, bone in data['bones'].items()}


def load_weights(count):
    """Returns bone -> (indices, weights) arrays."""
    data = json.loads(read_bytes('default_weights.mhw'))['weights']
    out = {}
    for bone, pairs in data.items():
        if not pairs:
            continue
        index = np.array([p[0] for p in pairs], dtype=np.int64)
        weight = np.array([p[1] for p in pairs], dtype=np.float64)
        if index.max() >= count:
            raise RuntimeError('weight index outside mesh: ' + bone)
        out[bone] = (index, weight)
    return out


if __name__ == '__main__':
    failed = False
    for name, (_path, _role, pinned) in INPUT_FILES.items():
        digest = hashlib.sha256(fetch(name).read_bytes()).hexdigest()
        ok = digest == pinned
        failed |= not ok
        print('%s  %s  %s' % ('ok ' if ok else 'BAD', digest, name))
    sys.exit(1 if failed else 0)

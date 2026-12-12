#!/usr/bin/env python3
"""Builds public/sailor.glb from the pinned CC0 MakeHuman inputs.

  python3 art/sailor/run.py              # fetch inputs if missing, build, write the GLB and its receipt
  python3 art/sailor/run.py --sheet      # also render an inspection sheet with Blender (Workbench, CPU)

Steps: verify inputs -> shape the body (body.source) -> decimate in Blender -> dress it
(body.dress) -> paint the atlas -> write the GLB. Scratch files go to .artifacts/sailor/,
which Git ignores. Needs python3 with numpy and Pillow, and Blender for the decimation.
"""
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(HERE))

import numpy as np  # noqa: E402

import atlas  # noqa: E402
import body  # noqa: E402
import export_glb  # noqa: E402
import mh_source as mh  # noqa: E402

WORK = REPO / '.artifacts' / 'sailor'
OUT = REPO / 'public' / 'sailor.glb'
RECEIPT = HERE / 'receipt.json'
BODY_TRIANGLES = 12600  # decimation target for the body; authored gear and eyes are added after
BLENDER_CANDIDATES = [os.environ.get('BLENDER', ''), '/Applications/Blender.app/Contents/MacOS/Blender', 'blender']


def blender():
    for candidate in BLENDER_CANDIDATES:
        if candidate and (Path(candidate).exists() or shutil.which(candidate)):
            return candidate
    raise SystemExit('Blender not found: set BLENDER to its executable')


def run_blender(script, *args, blend=None):
    command = [blender(), '--background', '--factory-startup']
    if blend:
        command.append(str(blend))
    command += ['--python-exit-code', '1', '--python', str(script), '--', *[str(a) for a in args]]
    result = subprocess.run(command, capture_output=True, text=True, env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1'})
    if result.returncode != 0:
        sys.stderr.write(result.stdout[-4000:] + result.stderr[-4000:])
        raise SystemExit('Blender step failed: ' + script.name)
    return result.stdout


def main():
    WORK.mkdir(parents=True, exist_ok=True)
    src = body.source()
    polys = np.full((len(src['polys']), 4), -1, dtype=np.int64)
    for row, poly in enumerate(src['polys']):
        polys[row, :len(poly)] = poly
    # The unshaped surface rides through the decimation as two extra vertex groups (x and y scaled into 0..1),
    # so Blender interpolates it onto the surviving vertices exactly as it does the skin weights.
    carried = np.column_stack([src['weights'], (src['paint'][:, 0] + 1.0) / 2.0, src['paint'][:, 1] / 2.0])
    np.savez(WORK / 'source.npz', positions=src['positions'], polys=polys, weights=carried, keep=src['keep'])
    ratio = BODY_TRIANGLES / src['report']['sourceTriangles']
    log = run_blender(HERE / 'decimate_blender.py', WORK / 'source.npz', WORK / 'decimated.npz', '%.6f' % ratio)
    decimated = [line for line in log.splitlines() if line.startswith('DECIMATED')][0]
    mesh = dict(np.load(WORK / 'decimated.npz'))
    joints = len(body.JOINTS)
    mesh['paint'] = mesh['positions'].copy()
    mesh['paint'][:, 0] = mesh['weights'][:, joints] * 2.0 - 1.0
    mesh['paint'][:, 1] = mesh['weights'][:, joints + 1] * 2.0
    mesh['weights'] = mesh['weights'][:, :joints]
    character = body.dress(src, mesh)
    png, kit = atlas.paint(src['layout'])
    (WORK / 'sailor-atlas.png').write_bytes(png)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    summary = export_glb.write(character, src, png, kit, OUT)
    receipt = {
        'output': summary,
        'body': {**src['report'], **character['report'], 'decimation': decimated},
        'joints': {name: [round(float(c), 5) for c in src['heads'][name]] for name in body.JOINTS},
        'inputs': mh.inputs_read(),
        'upstream': mh.UPSTREAM,
    }
    RECEIPT.write_text(json.dumps(receipt, indent=1) + '\n')
    print(json.dumps({'glb': summary, 'body': receipt['body']}, indent=1))
    if summary['bytes'] > 3_000_000 or summary['triangles'] > 15_000:
        raise SystemExit('over budget: %d bytes, %d triangles' % (summary['bytes'], summary['triangles']))
    if '--sheet' in sys.argv:
        run_blender(HERE / 'render_sheet.py', OUT, WORK / 'sheet')
        print('inspection renders in', WORK / 'sheet')


if __name__ == '__main__':
    main()

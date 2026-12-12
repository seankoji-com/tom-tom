"""Shared measures for the sailor's gear: where each piece sits on the body and in the atlas.

body.py shapes and maps the mesh with these functions and atlas.py paints with the
same ones, so every crisp edge (hem, cuff, hairline, jacket outline) is a property
of the texture and not of the triangle layout. The masks accept numpy arrays.

UVs are returned in glTF convention: (0, 0) is the top-left of the image.
"""
import math

import numpy as np

SIZE = 1024
VEST_THICK = 0.021
SHORTS_THICK = 0.009
HAIR_THICK = 0.005
EDGE = 0.005  # half-width of a shaped edge, metres

# Atlas rectangles in pixels: x, y, width, height.
RECT = {
    'torso_front': (8, 8, 300, 380), 'torso_back': (316, 8, 300, 380),
    'leg': (624, 8, 180, 380), 'arm': (812, 8, 204, 56),
    'eye_front': (812, 72, 96, 96), 'peak': (916, 72, 100, 96), 'cap': (812, 176, 204, 100),
    'head': (8, 396, 760, 330),
    'skin': (776, 396, 40, 40), 'boot': (824, 396, 40, 40), 'sole': (872, 396, 40, 40),
    'cap_under': (920, 396, 40, 40), 'eye_back': (968, 396, 40, 40),
}
HEAD_AZ = (-180.0, 220.0)  # the strip repeats its first 40 degrees so triangles can cross the seam
LEG_ANGLE = (0.0, 540.0)
# Kit regions a rival's colours replace. The id is stored in the texture's alpha channel.
KIT_IDS = {'jacket': 249, 'straps': 243, 'cap': 237, 'sleeves': 231, 'cuffs': 225, 'shorts': 219}


def smoothstep(a, b, x):
    t = np.clip((np.asarray(x, dtype=np.float64) - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def lerp(a, b, t):
    return a + (b - a) * t


def measure(heads, marks):
    """Bind-pose measures, in metres, that place the gear."""
    shoulder = heads['upper_arm_l']
    upper = float(np.linalg.norm(heads['forearm_l'] - heads['upper_arm_l']))
    fore = float(np.linalg.norm(heads['hand_l'] - heads['forearm_l']))
    hand = float(np.linalg.norm(heads['fingers_l'] - heads['hand_l'])) + 0.09
    belt = float(heads['pelvis'][1] + 0.05)
    lay = dict(marks)
    lay.update({
        'shoulder_x': float(shoulder[0]), 'shoulder_y': float(shoulder[1]),
        'belt_y': belt, 'collar_y': float(heads['neck'][1] + 0.012),
        'vest_hem': belt + 0.02, 'armpit_y': float(shoulder[1] - 0.075),
        'shorts_hem': float(heads['shin_l'][1] + 0.05),
        'boot_collar': float(heads['foot_l'][1] + 0.05), 'boot_hide': float(heads['foot_l'][1] + 0.036),
        'arm_total': upper + fore + hand, 'cuff_start': upper + 0.1 * fore, 'cuff_end': upper + fore - 0.004,
        'torso_y': (belt - 0.16, float(shoulder[1] + 0.12)), 'torso_half': float(shoulder[0] + 0.11),
        'leg_y': (0.02, belt + 0.02),
        'head_cz': (marks['head_front'] + marks['head_back']) / 2,
    })
    lay['head_y'] = (lay['collar_y'] - 0.035, marks['crown'] + 0.01)
    lay['strap_y'] = [lerp(lay['vest_hem'], lay['armpit_y'], 0.16), lerp(lay['vest_hem'], lay['armpit_y'], 0.72)]
    # Cap: a dome centred above the eyes; the rim clears the ears.
    lay['cap_c'] = (0.0, marks['eye_y'] + 0.03, lay['head_cz'])
    lay['cap_rim_y'] = (marks['eye_y'] + 0.046, marks['ear_top'] + 0.007, marks['ear_top'] - 0.004)  # front, side, back
    lay['cap_peak'] = 0.068
    lay['ear_az'] = math.degrees(math.atan2(marks['head_half'], marks['ear_z'] - lay['head_cz']))
    lay['eye_az'] = math.degrees(math.atan2(marks['eye_x'], marks['eye_z'] - lay['head_cz']))
    return lay


# ── Life jacket, shorts and hair on the body surface ──────────────────────────

def vest_mask(x, y, front, lay):
    """1 inside the life jacket's outline, 0 outside, with a short ramp at its edges."""
    x, y = np.abs(np.asarray(x, dtype=np.float64)), np.asarray(y, dtype=np.float64)
    hem = smoothstep(lay['vest_hem'] - EDGE, lay['vest_hem'] + EDGE, y)
    # Arm holes: a full wrap below the armpit, shoulder straps above it. The hole's lower edge is a level
    # line, because the side of the chest is edge-on to these front and back maps.
    strap = lay['shoulder_x'] - 0.032
    arm_hole = np.maximum(1.0 - smoothstep(lay['armpit_y'] - EDGE, lay['armpit_y'] + EDGE, y), 1.0 - smoothstep(strap - EDGE, strap + EDGE, x))
    if front:
        neck = 0.05 * smoothstep(lay['shoulder_y'] - 0.085, lay['shoulder_y'] + 0.02, y)
    else:
        neck = 0.05 * smoothstep(lay['shoulder_y'] - 0.03, lay['shoulder_y'] + 0.015, y)
    neck_hole = np.where(neck > 0.004, smoothstep(neck - EDGE, neck + EDGE, x), 1.0)
    return hem * arm_hole * neck_hole


def shorts_mask(y, lay):
    return smoothstep(lay['shorts_hem'] - 0.004, lay['shorts_hem'] + 0.004, y)


def fold(az):
    """Unsigned angle from the front, 0..180."""
    return np.abs((np.asarray(az, dtype=np.float64) + 180.0) % 360.0 - 180.0)


def cap_rim_y(az, lay):
    """Height of the cap's rim at an azimuth (0 = front, 180 = back)."""
    front, side, back = lay['cap_rim_y']
    a = fold(az)
    return np.where(a <= 90, lerp(front, side, smoothstep(0.0, 90.0, a)), lerp(side, back, smoothstep(90.0, 180.0, a)))


def cap_inside(point, lay):
    """Height of a head point above the cap's rim; positive means the cap covers it."""
    az = math.degrees(math.atan2(point[0], point[2] - lay['head_cz']))
    return float(point[1] - cap_rim_y(az, lay))


def hair_mask(az, y, lay):
    """1 where hair grows below the cap: round the back and sides, and a fringe under the rim."""
    a = fold(az)
    y = np.asarray(y, dtype=np.float64)
    ear = lay['ear_az']
    before = lerp(lay['ear_top'] - 0.03, lay['ear_top'] - 0.002, smoothstep(ear - 34, ear - 10, a))
    behind = lerp(lay['ear_top'] - 0.002, lay['ear_bottom'] - 0.014, smoothstep(ear + 14, ear + 40, a))
    edge = np.where(a < ear + 14, before, behind)
    sides = smoothstep(ear - 38, ear - 31, a) * smoothstep(edge - 0.003, edge + 0.003, y)
    # Fringe: uneven strands showing under the front of the cap.
    turn = np.radians(np.asarray(az, dtype=np.float64))
    depth = 0.011 + 0.005 * np.sin(turn * 9.0) + 0.003 * np.sin(turn * 23.0 + 1.0)
    fringe = smoothstep(-0.002, 0.002, y - (cap_rim_y(az, lay) - depth))
    return np.maximum(sides, fringe)


# ── Cap surface ───────────────────────────────────────────────────────────────

def cap_radii(lay):
    return (lay['head_half'] * 0.93 + 0.008, lay['crown'] - lay['cap_c'][1] + 0.011,
            (lay['head_front'] - lay['head_back']) / 2 + 0.009)


def cap_point(az, el, lay):
    """A point on the cap's crown: azimuth from the front, elevation from the cap centre."""
    a, e = math.radians(az), math.radians(el)
    rx, ry, rz = cap_radii(lay)
    # A structured front: the two front panels stand a little taller.
    lift = 0.008 * float(smoothstep(15.0, 55.0, el)) * (0.5 + 0.5 * math.cos(a)) * float(1 - smoothstep(70.0, 90.0, el))
    c = lay['cap_c']
    return np.array([c[0] + rx * math.sin(a) * math.cos(e), c[1] + (ry + lift) * math.sin(e), c[2] + (rz + lift) * math.cos(a) * math.cos(e)])


def cap_rim_el(az, lay):
    ry = cap_radii(lay)[1]
    return math.degrees(math.asin(max(-0.6, min(0.9, (float(cap_rim_y(az, lay)) - lay['cap_c'][1]) / ry))))


# ── UV maps ───────────────────────────────────────────────────────────────────

def _uv(rect, s, t):
    """Point at fractions (s, t) of a rectangle."""
    x, y, w, h = RECT[rect]
    s = min(1.0, max(0.0, s))
    t = min(1.0, max(0.0, t))
    return ((x + 0.5 + s * (w - 1)) / SIZE, (y + 0.5 + t * (h - 1)) / SIZE)


def swatch_uv(name):
    return _uv(name, 0.5, 0.5)


def torso_uv(x, y, front, lay):
    low, high = lay['torso_y']
    return _uv('torso_front' if front else 'torso_back', 0.5 + 0.5 * x / lay['torso_half'], (high - y) / (high - low))


def arm_uv(arc, lay):
    return _uv('arm', arc / lay['arm_total'], 0.5)


def leg_uv(angle, y, lay):
    low, high = lay['leg_y']
    return _uv('leg', (angle - LEG_ANGLE[0]) / (LEG_ANGLE[1] - LEG_ANGLE[0]), (high - y) / (high - low))


def head_uv(az, y, lay):
    low, high = lay['head_y']
    return _uv('head', (az - HEAD_AZ[0]) / (HEAD_AZ[1] - HEAD_AZ[0]), (high - y) / (high - low))


def eye_uv(x, y, front):
    """x, y are offsets from the eye centre in eye radii."""
    if not front:
        return swatch_uv('eye_back')
    return _uv('eye_front', 0.5 + 0.5 * x, 0.5 - 0.5 * y)


def cap_uv(az, row):
    """az runs 0..360 round the crown from the front; row runs 0 at the button to 1 at the rim."""
    return _uv('cap', az / 360.0, row)


def peak_uv(across, out):
    return _uv('peak', across, out)

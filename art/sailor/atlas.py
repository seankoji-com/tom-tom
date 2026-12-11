"""Paints the sailor's one texture with numpy: skin, face, hair, life jacket, sleeves, shorts, cap, booties.

RGB holds Toby's kit. Alpha is not transparency: it carries a kit-region id (layout.KIT_IDS)
so the game can repaint a region in a rival's colours, keeping the painted shading. The
material is opaque, so viewers ignore it. No font, logo or brand mark is drawn.
"""
import io

import numpy as np
from PIL import Image

import layout
from layout import RECT, SIZE, KIT_IDS, lerp, smoothstep

# Toby's kit, sRGB. These match TOBY_KIT in src/render/sabot/sailor.ts; a test compares them.
KIT = {'jacket': 0xb00d16, 'straps': 0x0c0c0e, 'cap': 0x6a7078, 'sleeves': 0x14213f, 'cuffs': 0xd95a08, 'shorts': 0x151b29}
SKIN = 0xc48f6d
HAIR = 0x1c1512
BOOT = 0x23262b
SOLE = 0x121316
MARGIN = 6  # pixels painted beyond each rectangle so mip levels do not bleed


def rgb(value):
    return np.array([(value >> 16) & 255, (value >> 8) & 255, value & 255], dtype=np.float64) / 255.0


class Canvas:
    def __init__(self):
        self.colour = np.zeros((SIZE, SIZE, 3))
        self.colour[:] = rgb(SKIN)
        self.kit = np.full((SIZE, SIZE), 255, dtype=np.uint8)

    def grid(self, name):
        """Fractions (s, t) for every texel of a rectangle plus its margin, clamped at the edges."""
        x, y, w, h = RECT[name]
        cols = np.arange(max(0, x - MARGIN), min(SIZE, x + w + MARGIN))
        rows = np.arange(max(0, y - MARGIN), min(SIZE, y + h + MARGIN))
        s = np.clip((cols - x) / (w - 1), 0.0, 1.0)[None, :].repeat(len(rows), axis=0)
        t = np.clip((rows - y) / (h - 1), 0.0, 1.0)[:, None].repeat(len(cols), axis=1)
        return (slice(rows[0], rows[-1] + 1), slice(cols[0], cols[-1] + 1)), s, t

    def put(self, where, colour, kit):
        self.colour[where] = colour
        self.kit[where] = kit


class Layer:
    """A patch being painted: base colours with kit ids, then shade multipliers on top."""

    def __init__(self, shape):
        self.colour = np.zeros(shape + (3,))
        self.kit = np.full(shape, 255, dtype=np.uint8)
        self.shade = np.ones(shape)

    def fill(self, mask, colour, kit=None):
        self.colour[mask] = rgb(colour) if isinstance(colour, int) else colour
        self.kit[mask] = KIT_IDS[kit] if kit else 255
        self.shade[mask] = 1.0

    def kit_fill(self, mask, kit):
        self.fill(mask, KIT[kit], kit)

    def darken(self, amount):
        """amount is 0..1 per texel: how far toward 0.62 of the base colour."""
        self.shade *= 1.0 - 0.38 * np.clip(amount, 0.0, 1.0)

    def result(self):
        return self.colour * self.shade[..., None]


def band(value, centre, half, soft=0.0012):
    return 1.0 - smoothstep(half - soft, half + soft, np.abs(value - centre))


def paint_torso(canvas, lay, front):
    where, s, t = canvas.grid('torso_front' if front else 'torso_back')
    low, high = lay['torso_y']
    x = (s - 0.5) * 2 * lay['torso_half']
    y = high - t * (high - low)
    layer = Layer(s.shape)
    layer.kit_fill(np.ones(s.shape, dtype=bool), 'sleeves')
    # Rash vest collar, then bare neck above it.
    layer.darken(band(y, lay['collar_y'] - 0.006, 0.004))
    layer.fill(y > lay['collar_y'], SKIN)
    # Shorts below the belt, with a waistband.
    layer.kit_fill(y < lay['belt_y'], 'shorts')
    layer.darken(band(y, lay['belt_y'] - 0.012, 0.0016) * 0.7)
    # Life jacket: foam panels inside a black binding, two webbing straps, a front zip.
    vest = layout.vest_mask(x, y, front, lay)
    inside = vest > 0.5
    layer.kit_fill(inside, 'jacket')
    panel = band(y, lerp(lay['vest_hem'], lay['armpit_y'], 0.44), 0.0018)
    if front:
        panel = np.maximum(panel, band(np.abs(x), 0.058, 0.0016) * (y < lay['armpit_y'] + 0.03))
    else:
        panel = np.maximum(panel, band(np.abs(x), 0.0, 0.0016))
    layer.darken(panel * inside * 0.75)
    # Soft shading: the foam rounds over at the hem and under the arms.
    layer.darken(0.35 * (1 - smoothstep(0.0, 0.03, y - lay['vest_hem'])) * inside)
    layer.kit_fill(inside & (vest < 0.86), 'straps')
    for strap in lay['strap_y']:
        layer.kit_fill(inside & (np.abs(y - strap) < 0.0105), 'straps')
        if front:  # a plain grey side-release buckle
            layer.fill(inside & (np.abs(y - strap) < 0.013) & (np.abs(x - 0.03) < 0.017), 0x4a4d52)
            layer.fill(inside & (np.abs(y - strap) < 0.006) & (np.abs(x - 0.03) < 0.006), 0x2b2d31)
    if front:
        layer.kit_fill(inside & (np.abs(x) < 0.0032) & (y < lay['shoulder_y'] - 0.07), 'straps')
        # A blank white label on the chest.
        layer.fill(inside & (np.abs(x + 0.05) < 0.02) & (np.abs(y - (lay['armpit_y'] - 0.012)) < 0.006), 0xe6e3dc)
    canvas.put(where, layer.result(), layer.kit)


def paint_leg(canvas, lay):
    where, s, t = canvas.grid('leg')
    low, high = lay['leg_y']
    y = high - t * (high - low)
    layer = Layer(s.shape)
    layer.fill(np.ones(s.shape, dtype=bool), SKIN)
    layer.kit_fill(y > lay['shorts_hem'], 'shorts')
    layer.darken(band(y, lay['shorts_hem'] + 0.012, 0.0014) * 0.6)
    layer.darken(0.3 * (1 - smoothstep(0.0, 0.012, np.abs(y - lay['shorts_hem']))) * (y < lay['shorts_hem']))
    canvas.put(where, layer.result(), layer.kit)


def paint_arm(canvas, lay):
    where, s, _t = canvas.grid('arm')
    arc = s * lay['arm_total']
    layer = Layer(s.shape)
    layer.fill(np.ones(s.shape, dtype=bool), SKIN)
    layer.kit_fill(arc < lay['cuff_end'], 'cuffs')
    layer.kit_fill(arc < lay['cuff_start'], 'sleeves')
    layer.darken(band(arc, lay['cuff_start'], 0.002) * 0.6)
    layer.darken(band(arc, lay['cuff_end'] - 0.006, 0.0015) * 0.5)
    canvas.put(where, layer.result(), layer.kit)


def paint_head(canvas, lay):
    where, s, t = canvas.grid('head')
    low, high = lay['head_y']
    az = layout.HEAD_AZ[0] + s * (layout.HEAD_AZ[1] - layout.HEAD_AZ[0])
    az = (az + 180.0) % 360.0 - 180.0
    y = high - t * (high - low)
    skin = np.broadcast_to(rgb(SKIN), s.shape + (3,)).copy()
    # Warm cheeks and soft lips, as tints rather than shapes.
    lip_az = np.degrees(np.arctan2(lay['lip_half'], lay['lip_z'] - lay['head_cz']))
    cheek = np.exp(-(((np.abs(az) - 34.0) / 15.0) ** 2 + ((y - (lay['lip_y'] + 0.028)) / 0.02) ** 2))
    skin += cheek[..., None] * np.array([0.03, -0.015, -0.018])
    lips = np.exp(-((az / (lip_az * 0.8)) ** 4 + ((y - lay['lip_y']) / (lay['lip_h'] * 0.42)) ** 4))
    skin = lerp(skin, np.array([0.70, 0.40, 0.36]), 0.5 * lips[..., None])
    # Under the chin and jaw a little darker.
    skin *= (1.0 - 0.1 * (1 - smoothstep(lay['chin'] - 0.01, lay['chin'] + 0.012, y)))[..., None]
    hair = rgb(HAIR)
    strands = 0.82 + 0.18 * (0.5 + 0.5 * np.sin(np.radians(az) * 61.0 + 3.0 * np.sin(y * 240.0)))
    hair_colour = hair[None, None, :] * strands[..., None] * 1.15
    # Eyebrows: short, slightly arched, thinner toward the temples.
    brow_y = lay['eye_y'] + lay['eye_r'] * 1.75
    side = np.abs(az) - lay['eye_az']
    arch = brow_y + 0.0035 * (1 - (side / 13.0) ** 2) - 0.0012 * np.clip(side, 0, 13) / 13.0
    thick = 0.0031 * (1.0 - 0.45 * smoothstep(0.0, 13.0, side))
    brow = band(y, arch, thick, 0.0011) * (1 - smoothstep(11.0, 14.0, np.abs(side + 1.0)))
    # A thin lash line gives the eyes an edge without drawing lashes.
    lash = band(y, lay['eye_y'] + lay['eye_r'] * 0.62 - 0.0016 * (side / 9.0) ** 2, 0.0011, 0.0008) * (1 - smoothstep(7.5, 10.0, np.abs(side)))
    colour = lerp(skin, hair[None, None, :] * 1.2, np.clip(0.9 * brow + 0.55 * lash, 0, 1)[..., None])
    hair_here = layout.hair_mask(az, y, lay)
    colour = lerp(colour, hair_colour, smoothstep(0.35, 0.65, hair_here)[..., None])
    # The rash vest's collar: the same line the torso panels draw, so the join between the maps cannot show.
    kit = np.full(s.shape, 255, dtype=np.uint8)
    collar = y <= lay['collar_y']
    shade = 1.0 - 0.38 * band(y, lay['collar_y'] - 0.006, 0.004)
    colour[collar] = (rgb(KIT['sleeves'])[None, :] * shade[collar][:, None])
    kit[collar] = KIT_IDS['sleeves']
    canvas.put(where, np.clip(colour, 0, 1), kit)


def paint_eye(canvas):
    where, s, t = canvas.grid('eye_front')
    x, y = (s - 0.5) * 2, (0.5 - t) * 2
    r = np.hypot(x, y)
    colour = np.broadcast_to(np.array([0.93, 0.92, 0.90]), s.shape + (3,)).copy()
    colour *= (1.0 - 0.18 * smoothstep(0.6, 1.0, r))[..., None]
    iris = 1 - smoothstep(0.47, 0.52, r)
    iris_colour = lerp(np.array([0.36, 0.21, 0.11]), np.array([0.16, 0.09, 0.05]), smoothstep(0.2, 0.5, r)[..., None])
    colour = lerp(colour, iris_colour, iris[..., None])
    colour = lerp(colour, np.array([0.02, 0.02, 0.025]), (1 - smoothstep(0.19, 0.24, r))[..., None])
    glint = 1 - smoothstep(0.07, 0.11, np.hypot(x + 0.16, y - 0.2))
    colour = lerp(colour, np.array([1.0, 1.0, 1.0]), glint[..., None])
    canvas.put(where, colour, 255)


def paint_cap(canvas):
    where, s, t = canvas.grid('cap')
    layer = Layer(s.shape)
    layer.kit_fill(np.ones(s.shape, dtype=bool), 'cap')
    az = s * 360.0
    seam = np.zeros(s.shape)
    for panel in (30.0, 90.0, 150.0, 210.0, 270.0, 330.0):
        seam = np.maximum(seam, band(az, panel, 0.9, 0.6))
    layer.darken(0.6 * seam)
    layer.darken(0.5 * smoothstep(0.9, 0.97, t))  # sweatband edge
    layer.darken(0.25 * (1 - smoothstep(0.0, 0.5, t)) * 0.0 + 0.12 * smoothstep(0.3, 1.0, t))
    canvas.put(where, layer.result(), layer.kit)
    where, s, t = canvas.grid('peak')
    layer = Layer(s.shape)
    layer.kit_fill(np.ones(s.shape, dtype=bool), 'cap')
    for row in (0.3, 0.55, 0.8):
        layer.darken(0.35 * band(t, row, 0.012, 0.01))
    layer.darken(0.1)
    canvas.put(where, layer.result(), layer.kit)
    where, s, _t = canvas.grid('cap_under')
    layer = Layer(s.shape)
    layer.kit_fill(np.ones(s.shape, dtype=bool), 'cap')
    layer.darken(1.0)
    canvas.put(where, layer.result(), layer.kit)


def paint(lay):
    """Returns the atlas as PNG bytes (RGBA: colour plus the kit-region id) and the kit table for the GLB."""
    canvas = Canvas()
    paint_torso(canvas, lay, True)
    paint_torso(canvas, lay, False)
    paint_leg(canvas, lay)
    paint_arm(canvas, lay)
    paint_head(canvas, lay)
    paint_eye(canvas)
    paint_cap(canvas)
    for name, colour in (('skin', SKIN), ('boot', BOOT), ('sole', SOLE)):
        where, s, _t = canvas.grid(name)
        canvas.put(where, np.broadcast_to(rgb(colour), s.shape + (3,)), 255)
    where, s, _t = canvas.grid('eye_back')
    canvas.put(where, np.broadcast_to(np.array([0.8, 0.79, 0.77]), s.shape + (3,)), 255)
    pixels = np.dstack([np.round(np.clip(canvas.colour, 0, 1) * 255).astype(np.uint8), canvas.kit])
    data = io.BytesIO()
    Image.fromarray(pixels, 'RGBA').save(data, format='PNG', optimize=True)
    kit = {name: {'id': KIT_IDS[name], 'base': [(KIT[name] >> 16) & 255, (KIT[name] >> 8) & 255, KIT[name] & 255]} for name in KIT_IDS}
    return data.getvalue(), kit

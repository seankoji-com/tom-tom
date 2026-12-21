"""Draws the iPad app icon and launch image from the favicon's Sabot motif.

Run from the repository root: python3 tools/ios-art.py
Writes into ios/App/App/Assets.xcassets. Both images are opaque RGB, as App Store
Connect rejects icons with an alpha channel.
"""

from pathlib import Path

from PIL import Image, ImageDraw

ASSETS = Path("ios/App/App/Assets.xcassets")
SKY_TOP = (19, 150, 205)
SKY_BOTTOM = (8, 126, 175)  # #087eaf, the game's page background
WATER = (5, 83, 128)
SAIL = (238, 241, 244)  # #eef1f4
SAIL_EDGE = (36, 105, 134)  # #246986
HULL = (226, 86, 43)  # #e2562b


def gradient(size: int) -> Image.Image:
    img = Image.new("RGB", (size, size))
    draw = ImageDraw.Draw(img)
    for y in range(size):
        t = y / (size - 1)
        colour = tuple(round(a + (b - a) * t) for a, b in zip(SKY_TOP, SKY_BOTTOM))
        draw.line([(0, y), (size, y)], fill=colour)
    return img


def sabot(draw: ImageDraw.ImageDraw, cx: float, cy: float, scale: float) -> None:
    """The favicon's 32-unit boat: mast and sail M15 3v20H5z, hull M3 25h26l-3 4H7z."""

    def p(x: float, y: float) -> tuple[float, float]:
        return (cx + (x - 16) * scale, cy + (y - 16) * scale)

    draw.polygon([p(15, 3), p(15, 23), p(5, 23)], fill=SAIL, outline=SAIL_EDGE, width=round(scale * 0.9))
    draw.line([p(15.6, 2), p(15.6, 25)], fill=SAIL_EDGE, width=round(scale * 0.9))
    draw.polygon([p(3, 25), p(29, 25), p(26, 29), p(7, 29)], fill=HULL)


def icon(size: int = 1024) -> Image.Image:
    img = gradient(size)
    draw = ImageDraw.Draw(img)
    draw.rectangle([0, round(size * 0.74), size, size], fill=WATER)
    for i, y in enumerate((0.8, 0.87, 0.94)):
        x0 = size * (0.12 + 0.18 * (i % 2))
        draw.rounded_rectangle(
            [x0, size * y, x0 + size * 0.34, size * y + size * 0.018], radius=size * 0.01, fill=SKY_TOP
        )
    sabot(draw, size * 0.5, size * 0.47, size / 38)
    return img


def splash(size: int = 2732) -> Image.Image:
    img = Image.new("RGB", (size, size), SKY_BOTTOM)
    sabot(ImageDraw.Draw(img), size / 2, size / 2, size / 160)
    return img


def main() -> None:
    icon().save(ASSETS / "AppIcon.appiconset" / "AppIcon-512@2x.png", optimize=True)
    art = splash()
    for name in ("splash-2732x2732.png", "splash-2732x2732-1.png", "splash-2732x2732-2.png"):
        art.save(ASSETS / "Splash.imageset" / name, optimize=True)


if __name__ == "__main__":
    main()

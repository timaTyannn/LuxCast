"""Draws LuxCast's icon: the four corners that frame what is recorded (as the picker's corners while a
recording goes) around Lux's four-point spark, on nothing (no plate under it, as LuxMorph's).
At 16 and 24 px (and in the tray) the corners get thicker and the spark bigger, so it still reads.

Writes into src-tauri/icons: icon-source.png (1024 px), icon.png (512), 128x128@2x.png, 128x128.png,
32x32.png, icon.ico and tray.png (64 px, the small drawing).
Needs Pillow: `pip install pillow`.
"""
from pathlib import Path

from PIL import Image, ImageDraw

PAPER = (237, 232, 225, 255)
APRICOT = (224, 157, 105, 255)
OUT = Path(__file__).resolve().parent.parent / "src-tauri" / "icons"


def spark(d: ImageDraw.ImageDraw, cx: float, cy: float, r: float) -> None:
    """A four-point star: tips at r, the waist pulled in by quadratic curves through the centre."""
    pts = []
    steps = 24
    tips = [(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)]
    for i in range(4):
        a, b = tips[i], tips[(i + 1) % 4]
        for s in range(steps):
            t = s / steps
            x = (1 - t) ** 2 * a[0] + 2 * (1 - t) * t * cx + t**2 * b[0]
            y = (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * cy + t**2 * b[1]
            pts.append((x, y))
    d.polygon(pts, fill=APRICOT)


def corners(d: ImageDraw.ImageDraw, s: float, inset: float, arm: float, thick: float, radius: float) -> None:
    """Four L-shaped corners with rounded outer bends around a 16:12.5 frame."""
    w = s - 2 * inset
    h = w * 0.78
    x0, y0 = inset, (s - h) / 2
    x1, y1 = x0 + w, y0 + h
    r = radius
    for (cx, cy, sx, sy) in ((x0, y0, 1, 1), (x1, y0, -1, 1), (x0, y1, 1, -1), (x1, y1, -1, -1)):
        # the bend: a quarter ring of the stroke's width, centred r in from the corner
        ox, oy = cx + sx * r, cy + sy * r
        start = {(1, 1): 180, (-1, 1): 270, (1, -1): 90, (-1, -1): 0}[(sx, sy)]
        d.arc((ox - r, oy - r, ox + r, oy + r), start, start + 90, fill=PAPER, width=int(thick))
        # the two arms, from where the bend ends
        hx0, hx1 = sorted((ox, cx + sx * arm))
        hy0, hy1 = sorted((cy, cy + sy * thick))
        d.rectangle((hx0, hy0, hx1, hy1), fill=PAPER)
        vx0, vx1 = sorted((cx, cx + sx * thick))
        vy0, vy1 = sorted((oy, cy + sy * arm))
        d.rectangle((vx0, vy0, vx1, vy1), fill=PAPER)


def draw(size: int, small: bool) -> Image.Image:
    k = 8 if small else 4
    s = size * k
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if small:
        corners(d, s, inset=0.03 * s, arm=0.33 * s, thick=0.13 * s, radius=0.15 * s)
        spark(d, s / 2, s / 2, 0.27 * s)
    else:
        corners(d, s, inset=0.06 * s, arm=0.25 * s, thick=0.07 * s, radius=0.11 * s)
        spark(d, s / 2, s / 2, 0.2 * s)
    return img.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    big = draw(1024, small=False)
    big.save(OUT / "icon-source.png")
    for name, n in (("icon.png", 512), ("128x128@2x.png", 256), ("128x128.png", 128), ("32x32.png", 32)):
        big.resize((n, n), Image.LANCZOS).save(OUT / name)
    draw(64, small=True).save(OUT / "tray.png")
    frames = [draw(16, small=True), draw(24, small=True)] + [big.resize((n, n), Image.LANCZOS) for n in (32, 48, 64, 256)]
    frames[-1].save(OUT / "icon.ico", format="ICO", sizes=[(f.width, f.height) for f in frames], append_images=frames[:-1])
    print("written to", OUT)

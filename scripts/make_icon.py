"""Draws LuxCast's icon, in LuxShot's family: the ink plate, two of the selection's square corners
(top left and bottom right, across: a frame caught moving), Lux's four-point spark and, in the free top
right corner, a red dot: recording. At 16 and 24 px (and in the tray) the lines get thicker, the spark
and the dot bigger.

Writes into src-tauri/icons: icon-source.png (1024 px), icon.png (512), 128x128@2x.png, 128x128.png,
32x32.png, icon.ico and tray.png (64 px, the small drawing).
Needs Pillow: `pip install pillow`.
"""
from pathlib import Path

from PIL import Image, ImageDraw

INK = (17, 17, 17, 255)
PAPER = (237, 232, 225, 255)
APRICOT = (224, 157, 105, 255)
RED = (226, 87, 76, 255)
OUT = Path(__file__).resolve().parent.parent / "src-tauri" / "icons"


def spark(d: ImageDraw.ImageDraw, cx: float, cy: float, r: float) -> None:
    """A four-point star: tips at r, the waist pulled in by quadratic curves through the centre."""
    pts = []
    steps = 32
    tips = [(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)]
    for i in range(4):
        a, b = tips[i], tips[(i + 1) % 4]
        for s in range(steps):
            t = s / steps
            x = (1 - t) ** 2 * a[0] + 2 * (1 - t) * t * cx + t**2 * b[0]
            y = (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * cy + t**2 * b[1]
            pts.append((x, y))
    d.polygon(pts, fill=APRICOT)


def box(x0: float, y0: float, x1: float, y1: float) -> tuple[float, float, float, float]:
    """ImageDraw.rectangle wants x0 <= x1 and y0 <= y1."""
    return (min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1))


def corner(d: ImageDraw.ImageDraw, cx: float, cy: float, dx: int, dy: int, w: float, a: float) -> None:
    """A square L corner at (cx, cy), its arms going dx, dy."""
    d.rectangle(box(cx, cy, cx + dx * a, cy + dy * w), fill=PAPER)
    d.rectangle(box(cx, cy, cx + dx * w, cy + dy * a), fill=PAPER)


def draw(size: int, small: bool) -> Image.Image:
    k = 8 if small else 4
    s = size * k
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, s - 1, s - 1), radius=(0.2 if small else 0.22) * s, fill=INK)
    if small:
        i, w, a, star, dot, dx, dy = 0.12, 0.12, 0.34, 0.25, 0.13, 0.76, 0.24
    else:
        i, w, a, star, dot, dx, dy = 0.17, 0.07, 0.28, 0.2, 0.075, 0.75, 0.25
    corner(d, i * s, i * s, 1, 1, w * s, a * s)
    corner(d, (1 - i) * s, (1 - i) * s, -1, -1, w * s, a * s)
    spark(d, 0.5 * s, 0.5 * s, star * s)
    d.ellipse(((dx - dot) * s, (dy - dot) * s, (dx + dot) * s, (dy + dot) * s), fill=RED)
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

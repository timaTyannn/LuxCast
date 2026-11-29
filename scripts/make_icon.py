"""Draws LuxCast's icon, in LuxShot's family: the ink plate, the selection's square corners and Lux's
four-point spark; under the frame, a timeline: the part played in ash, the rest darker, the playhead in
paper. The frame is wider than tall (a screen), so next to LuxShot's square frame it is told apart, the
timeline too at 16 px. At 16 and 24 px (and in the tray) the lines get thicker and the spark bigger.

Writes into src-tauri/icons: icon-source.png (1024 px), icon.png (512), 128x128@2x.png, 128x128.png,
32x32.png, icon.ico and tray.png (64 px, the small drawing).
Needs Pillow: `pip install pillow`.
"""
from pathlib import Path

from PIL import Image, ImageDraw

INK = (17, 17, 17, 255)
PAPER = (237, 232, 225, 255)
ASH = (140, 134, 126, 255)
LINE = (74, 71, 67, 255)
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


def box(x0: float, y0: float, x1: float, y1: float) -> tuple[float, float, float, float]:
    """ImageDraw.rectangle wants x0 <= x1 and y0 <= y1."""
    return (min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1))


def corners(d: ImageDraw.ImageDraw, x0: float, y0: float, x1: float, y1: float, w: float, a: float) -> None:
    """Four square L corners (as LuxShot's) on the frame x0..x1, y0..y1."""
    for cx, cy, dx, dy in ((x0, y0, 1, 1), (x1, y0, -1, 1), (x0, y1, 1, -1), (x1, y1, -1, -1)):
        d.rectangle(box(cx, cy, cx + dx * a, cy + dy * w), fill=PAPER)
        d.rectangle(box(cx, cy, cx + dx * w, cy + dy * a), fill=PAPER)


def draw(size: int, small: bool) -> Image.Image:
    k = 8 if small else 4
    s = size * k
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, s - 1, s - 1), radius=(0.2 if small else 0.22) * s, fill=INK)
    if small:
        x0, x1, y0, y1 = 0.13 * s, 0.87 * s, 0.13 * s, 0.62 * s
        w, a, star = 0.1 * s, 0.22 * s, 0.2 * s
        ty, th, pw, ph = 0.8 * s, 0.07 * s, 0.07 * s, 0.09 * s
    else:
        x0, x1, y0, y1 = 0.17 * s, 0.83 * s, 0.17 * s, 0.64 * s
        w, a, star = 0.065 * s, 0.17 * s, 0.15 * s
        ty, th, pw, ph = 0.78 * s, 0.035 * s, 0.03 * s, 0.07 * s
    corners(d, x0, y0, x1, y1, w, a)
    spark(d, s / 2, (y0 + y1) / 2, star)
    # the timeline: played (ash) up to the playhead, the rest in the line colour
    px = x0 + (x1 - x0) * 0.62
    d.rectangle((x0, ty - th / 2, x1, ty + th / 2), fill=LINE)
    d.rectangle((x0, ty - th / 2, px, ty + th / 2), fill=ASH)
    d.rectangle((px - pw / 2, ty - ph, px + pw / 2, ty + ph), fill=PAPER)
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

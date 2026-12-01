"""Generate app icons (run once: python scripts/make-icons.py)."""
from PIL import Image, ImageDraw

BG = (15, 23, 42)
BLUE = (59, 130, 246)
WHITE = (255, 255, 255)
LINE = (148, 163, 184)


def draw_icon(size, maskable=False):
    S = size * 4  # supersample
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if maskable:
        d.rectangle([0, 0, S, S], fill=BG)
        k = 0.72  # keep content inside the maskable safe zone
    else:
        d.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.22), fill=BG)
        k = 0.86
    c = S / 2
    u = S * k / 100  # 100-unit design grid
    X = lambda v: c + (v - 50) * u
    # paper
    d.rounded_rectangle([X(29), X(20), X(71), X(80)], radius=int(4 * u), fill=WHITE)
    for y, x2 in ((34, 63), (44, 63), (54, 63), (64, 52)):
        d.rounded_rectangle([X(37), X(y) - 1.6 * u, X(x2), X(y) + 1.6 * u], radius=int(1.6 * u), fill=LINE)
    # scan corner brackets
    w = int(5 * u)
    L = 13
    for (x, y, dx, dy) in ((17, 12, 1, 1), (83, 12, -1, 1), (17, 88, 1, -1), (83, 88, -1, -1)):
        d.line([X(x), X(y), X(x + dx * L), X(y)], fill=BLUE, width=w)
        d.line([X(x), X(y), X(x), X(y + dy * L)], fill=BLUE, width=w)
        r = w / 2
        d.ellipse([X(x) - r, X(y) - r, X(x) + r, X(y) + r], fill=BLUE)
        d.ellipse([X(x + dx * L) - r, X(y) - r, X(x + dx * L) + r, X(y) + r], fill=BLUE)
        d.ellipse([X(x) - r, X(y + dy * L) - r, X(x) + r, X(y + dy * L) + r], fill=BLUE)
    # scan line
    d.rounded_rectangle([X(14), X(49) - 1.5 * u, X(86), X(49) + 1.5 * u], radius=int(1.5 * u), fill=BLUE + (230,))
    return img.resize((size, size), Image.LANCZOS)


draw_icon(192).save("icons/icon-192.png")
draw_icon(512).save("icons/icon-512.png")
draw_icon(512, maskable=True).save("icons/icon-maskable-512.png")
print("icons written")

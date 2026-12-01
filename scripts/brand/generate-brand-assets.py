"""Single source of truth for the HablaYa brand mark (Ink & Lime system).

Regenerates every checked-in brand asset from one geometry + palette
definition so icon SVGs, tile PNGs, and wordmark bitmaps can never drift:

  icons/icon-192.svg, icon-512.svg, icon-maskable.svg   app-icon tiles
  icons/apple-touch-icon.png                            iOS home-screen tile
  icons/hablaya-logo-{light,dark}.png                   1600x512 wordmarks
  icons/responsive/hablaya-logo-*-{256,512}.webp        via the shared
      variant pipeline (scripts/generate-image-variants.py)
  icons/brand/preview-*.png                             review lockups

Run: python scripts/brand/generate-brand-assets.py
"""

from __future__ import annotations


from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent.parent
BRAND_DIR = Path(__file__).resolve().parent
ICONS = ROOT / "icons"
FONT_PATH = BRAND_DIR / "bricolage-grotesque-var.ttf"

# --- Ink & Lime palette (mirrors #landing-home tokens in design-tokens.css) ---
INK = "#101f19"          # --lp-ink: editorial near-black green
INK_DARK_BG = "#0e1714"  # --lp-paper dark: wordmark preview backdrop only
PAPER = "#f3f1e7"        # --lp-paper light
LIME = "#dcf07f"         # --lp-lime
BLUE = "#1f43c9"         # --lp-blue
LIGHT_TEXT = "#f2f4e8"   # --lp-ink dark theme

# Legacy brand hexes that must never re-enter an asset.
LEGACY_HEXES = {"#4361ee", "#4895ef", "#f72585", "#667eea", "#764ba2", "#4cc9f0"}

FONT_AXES = (96, 100, 800)  # opsz=display, wdth=100, wght=ExtraBold


def hex_to_rgb(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


# --- Shared bubble geometry ---------------------------------------------------
# The mark: a rounded speech bubble with a bottom-left tail and a punched
# exclamation mark ("¡HablaYa!"). All consumers derive from bubble_box().
class Bubble:
    def __init__(self, cx: float, cy: float, size: float):
        self.cx, self.cy, self.s = cx, cy, size

    @property
    def half(self) -> float:
        return self.s / 2

    @property
    def radius(self) -> float:
        return self.s * 0.20

    @property
    def box(self) -> tuple[float, float, float, float]:
        return (self.cx - self.half, self.cy - self.half, self.cx + self.half, self.cy + self.half)

    @property
    def tail(self) -> list[tuple[float, float]]:
        bottom = self.cy + self.half
        return [
            (self.cx - 0.30 * self.s, bottom),
            (self.cx - 0.44 * self.s, bottom + 0.27 * self.s),
            (self.cx - 0.02 * self.s, bottom),
        ]

    @property
    def bang_bar(self) -> tuple[float, float, float, float]:
        w = self.s * 0.125
        h = self.s * 0.42
        top = self.cy - 0.33 * self.s
        return (self.cx - w / 2, top, self.cx + w / 2, top + h)

    @property
    def bang_dot_r(self) -> float:
        return self.s * 0.072

    @property
    def bang_dot_cy(self) -> float:
        return self.cy + 0.30 * self.s


def draw_bubble(draw: ImageDraw.ImageDraw, b: Bubble, fill: str, bang_fill: str) -> None:
    draw.rounded_rectangle(b.box, radius=b.radius, fill=fill)
    draw.polygon(b.tail, fill=fill)
    bar = b.bang_bar
    bar_w = bar[2] - bar[0]
    draw.rounded_rectangle(bar, radius=bar_w / 2, fill=bang_fill)
    draw.ellipse(
        (b.cx - b.bang_dot_r, b.bang_dot_cy - b.bang_dot_r, b.cx + b.bang_dot_r, b.bang_dot_cy + b.bang_dot_r),
        fill=bang_fill,
    )


def bubble_svg_shapes(b: Bubble, fill: str, bang_fill: str) -> str:
    x0, y0, x1, y1 = b.box
    tail = " ".join(f"{x:.1f},{y:.1f}" for x, y in b.tail)
    bar = b.bang_bar
    bar_w = bar[2] - bar[0]
    return (
        f'  <rect x="{x0:.1f}" y="{y0:.1f}" width="{x1 - x0:.1f}" height="{y1 - y0:.1f}" rx="{b.radius:.1f}" fill="{fill}"/>\n'
        f'  <polygon points="{tail}" fill="{fill}"/>\n'
        f'  <rect x="{bar[0]:.1f}" y="{bar[1]:.1f}" width="{bar_w:.1f}" height="{bar[3] - bar[1]:.1f}" rx="{bar_w / 2:.1f}" fill="{bang_fill}"/>\n'
        f'  <circle cx="{b.cx:.1f}" cy="{b.bang_dot_cy:.1f}" r="{b.bang_dot_r:.1f}" fill="{bang_fill}"/>\n'
    )


# --- App icon tiles ------------------------------------------------------------
def icon_tile_svg(size: int, tile_rx: int, glyph_scale: float, full_bleed: bool) -> str:
    b = Bubble(size / 2, size / 2 * 0.97, size * glyph_scale)
    tile = f'<rect width="{size}" height="{size}" fill="{LIME}"/>'
    if not full_bleed:
        tile = f'<rect width="{size}" height="{size}" rx="{tile_rx}" fill="{LIME}"/>'
    shapes = bubble_svg_shapes(b, INK, LIME)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" width="{size}" height="{size}">\n'
        f"  {tile}\n{shapes}</svg>\n"
    )


def icon_tile_png(size: int, glyph_scale: float, opaque: bool) -> Image.Image:
    ss = 4
    canvas = Image.new("RGBA", (size * ss, size * ss), (0, 0, 0, 0) if not opaque else hex_to_rgb(LIME) + (255,))
    draw = ImageDraw.Draw(canvas)
    if opaque:
        draw.rectangle((0, 0, size * ss, size * ss), fill=hex_to_rgb(LIME))
    b = Bubble(size * ss / 2, size * ss / 2 * 0.97, size * ss * glyph_scale)
    draw_bubble(draw, b, INK, LIME)
    return canvas.resize((size, size), Image.Resampling.LANCZOS)


# --- Wordmark -------------------------------------------------------------------
def load_font(px: int) -> ImageFont.FreeTypeFont:
    font = ImageFont.truetype(str(FONT_PATH), px)
    font.set_variation_by_axes(list(FONT_AXES))
    return font


def render_wordmark(theme: str, canvas: tuple[int, int] = (1600, 512)) -> Image.Image:
    """theme 'light': ink text on transparency. theme 'dark': off-white text,
    lime bubble with ink bang. Trailing '!' uses the per-theme accent."""
    ss = 2
    w, h = canvas[0] * ss, canvas[1] * ss
    image = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    if theme == "light":
        bubble_fill, bang_fill, text_fill, accent = INK, LIME, INK, BLUE
    else:
        bubble_fill, bang_fill, text_fill, accent = LIME, INK, LIGHT_TEXT, LIME

    # Glyph: 320 CSS-px bubble (tail extends below), vertically centered on canvas.
    glyph_s = 320 * ss
    glyph_cx = 40 * ss + glyph_s / 2
    tail_depth = 0.27 * glyph_s
    glyph_cy = h / 2 - tail_depth / 2
    draw_bubble(draw, Bubble(glyph_cx, glyph_cy, glyph_s), bubble_fill, bang_fill)

    # Text sized so glyph + "HablaYa" + accent "!" fits the 40..1440 content band.
    name = "HablaYa"
    size_px = 300 * ss
    font = load_font(size_px)
    text_w = draw.textlength(name, font=font)
    bang_w = draw.textlength("!", font=font)
    gap = int(0.06 * size_px)
    text_x = glyph_cx + glyph_s / 2 + 45 * ss
    max_w = 1440 * ss - text_x
    if text_w + gap + bang_w > max_w:
        size_px = int(size_px * max_w / (text_w + gap + bang_w))
        font = load_font(size_px)
        text_w = draw.textlength(name, font=font)
        bang_w = draw.textlength("!", font=font)

    ascent, descent = font.getmetrics()
    # Anchor "ls" takes the baseline as y. Center the cap-height band on the
    # bubble box; the tail already pulled the glyph center up by half its depth.
    cap = ascent * 0.72
    baseline = glyph_cy + cap / 2
    draw.text((text_x, baseline), name, font=font, fill=text_fill, anchor="ls")
    draw.text((text_x + text_w + gap, baseline), "!", font=font, fill=accent, anchor="ls")

    out = image.resize(canvas, Image.Resampling.LANCZOS)

    bbox = out.getbbox()
    assert bbox is not None, f"wordmark {theme} rendered empty"
    assert bbox[0] >= 30 and bbox[1] >= 20 and bbox[3] <= canvas[1] - 20, f"wordmark {theme} content out of bounds: {bbox}"
    assert bbox[2] <= 1450, f"wordmark {theme} exceeds content band: {bbox}"
    return out


# --- Review previews -------------------------------------------------------------
def compose_preview(bg: str, blocks: list[tuple[Image.Image, tuple[int, int]]], size: tuple[int, int]) -> Image.Image:
    canvas = Image.new("RGB", size, hex_to_rgb(bg))
    for im, pos in blocks:
        canvas.paste(im, pos, im if im.mode == "RGBA" else None)
    return canvas


def main() -> int:
    for value in (INK, LIME, BLUE, LIGHT_TEXT, PAPER, INK_DARK_BG):
        assert value.lower() not in LEGACY_HEXES

    ICONS.mkdir(exist_ok=True)
    (ICONS / "brand").mkdir(exist_ok=True)
    (ICONS / "responsive").mkdir(exist_ok=True)

    # App icon tiles: same art three ways — free, large, maskable full-bleed.
    (ICONS / "icon-192.svg").write_text(icon_tile_svg(192, 36, 0.60, full_bleed=False), encoding="utf-8")
    (ICONS / "icon-512.svg").write_text(icon_tile_svg(512, 96, 0.60, full_bleed=False), encoding="utf-8")
    (ICONS / "icon-maskable.svg").write_text(icon_tile_svg(512, 0, 0.52, full_bleed=True), encoding="utf-8")
    icon_tile_png(180, 0.56, opaque=True).save(ICONS / "apple-touch-icon.png")

    # Wordmarks (same filenames the site already references).
    light = render_wordmark("light")
    dark = render_wordmark("dark")
    light.save(ICONS / "hablaya-logo-light.png")
    dark.save(ICONS / "hablaya-logo-dark.png")

    # Review previews the user can open by hand.
    icon = icon_tile_png(192, 0.60, opaque=True)
    icon_b = Image.new("RGB", (192, 192), hex_to_rgb(INK))
    draw = ImageDraw.Draw(icon_b)
    draw_bubble(draw, Bubble(96, 93, 192 * 0.60), LIME, INK)
    preview_light = compose_preview(PAPER, [(light, (64, 60)), (icon, (700, 212))], (1000, 620))
    preview_dark = compose_preview(INK_DARK_BG, [(dark, (64, 60)), (icon, (700, 212))], (1000, 620))
    preview_b = compose_preview(PAPER, [(icon_b, (404, 214))], (1000, 620))

    # Concept C: "¡!" monogram on lime.
    mono = Image.new("RGB", (1000, 620), hex_to_rgb(PAPER))
    md = ImageDraw.Draw(mono)
    md.rounded_rectangle((404, 214, 596, 406), radius=36, fill=hex_to_rgb(LIME))
    mfont = load_font(110)
    mw = md.textlength("\u00a1!", font=mfont)
    ascent, descent = mfont.getmetrics()
    md.text((500 - mw / 2, 310 + (descent - ascent) / 2, ), "\u00a1!", font=mfont, fill=hex_to_rgb(INK), anchor="ls")
    preview_light.save(ICONS / "brand" / "preview-a-light.png")
    preview_dark.save(ICONS / "brand" / "preview-a-dark.png")
    preview_b.save(ICONS / "brand" / "preview-b-ink-tile.png")
    mono.save(ICONS / "brand" / "preview-c-monogram.png")

    # Palette self-verification: every rendered asset must contain its two
    # signature colors in quantity, and nothing from the legacy brand set.
    def count_near(im: Image.Image, target: str, tol: int = 28) -> int:
        rgb = im.convert("RGBA")
        rgb.thumbnail((220, 220))
        t = hex_to_rgb(target)
        px = list(rgb.getdata())
        return sum(1 for r, g, b, a in px if a > 200 and abs(r - t[0]) <= tol and abs(g - t[1]) <= tol and abs(b - t[2]) <= tol)

    checks = [
        (ICONS / "apple-touch-icon.png", LIME, 400),
        (ICONS / "apple-touch-icon.png", INK, 150),
        (ICONS / "hablaya-logo-light.png", INK, 1200),
        (ICONS / "hablaya-logo-light.png", LIME, 30),
        (ICONS / "hablaya-logo-dark.png", LIGHT_TEXT, 250),
        (ICONS / "hablaya-logo-dark.png", LIME, 800),
    ]
    for path, color, minimum in checks:
        found = count_near(Image.open(path), color)
        assert found >= minimum, f"{path.name}: expected >= {minimum} px near {color}, found {found}"
        print(f"[brand] {path.name} contains {color}: {found} px (min {minimum})")

    for svg in ("icon-192.svg", "icon-512.svg", "icon-maskable.svg"):
        text = (ICONS / svg).read_text(encoding="utf-8").lower()
        for legacy in LEGACY_HEXES:
            assert legacy not in text, f"{svg} contains legacy hex {legacy}"
        assert LIME in text and INK in text, f"{svg} missing brand colors"

    # Responsive webp variants through the shared pipeline (same encoder
    # settings as every other checked-in responsive asset).
    import importlib.util

    spec = importlib.util.spec_from_file_location("generate_image_variants", ROOT / "scripts" / "generate-image-variants.py")
    assert spec.loader is not None
    variants_module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(variants_module)

    for logo in (ICONS / "hablaya-logo-light.png", ICONS / "hablaya-logo-dark.png"):
        variants_module.save_variants(logo, ICONS / "responsive", (256, 512), quality=90)

    print("[brand] all assets regenerated and verified")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

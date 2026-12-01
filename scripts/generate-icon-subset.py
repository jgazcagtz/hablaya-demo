"""Create a small Font Awesome-compatible subset for the current UI classes.

This keeps the existing semantic <i> markup working while avoiding the full
Font Awesome CSS and three large webfonts on every app visit.
"""

from pathlib import Path
import re

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
SOURCE_CSS = ROOT / "vendor" / "fontawesome" / "css" / "all.min.css"
SOURCE_FONTS = ROOT / "vendor" / "fontawesome" / "webfonts"

SCAN_FILES = [
    ROOT / "index.html",
    ROOT / "app.html",
    ROOT / "admin.html",
    ROOT / "script.js",
    ROOT / "admin-dashboard.js",
    ROOT / "scripts" / "generate-seo-content.mjs",
]
SCAN_FILES.extend((ROOT / "app").rglob("*.js"))

CLASS_RE = re.compile(r"\bfa-[a-z0-9-]+\b")
CONTENT_RULE_RE = re.compile(r"(?P<selectors>[^{}]+)\{content:\"\\(?P<code>[0-9a-fA-F]+)\"\}")
ICON_STYLE_CLASSES = {"fa", "fa-solid", "fa-regular", "fa-brands", "fas", "far", "fab"}
MODIFIERS = {"fa-fw", "fa-spin", "fa-spin-pulse", "fa-pulse", "fa-beat", "fa-bounce"}


def used_classes() -> set[str]:
    found: set[str] = set()
    for path in SCAN_FILES:
        if not path.exists():
            continue
        found.update(CLASS_RE.findall(path.read_text("utf-8")))
    return found


def subset_font(source: Path, target: Path, unicodes: set[int]) -> None:
    options = subset.Options()
    options.flavor = "woff2"
    options.desubroutinize = True
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6]
    font = TTFont(source)
    worker = subset.Subsetter(options=options)
    worker.populate(unicodes=sorted(unicodes))
    worker.subset(font)
    target.parent.mkdir(parents=True, exist_ok=True)
    font.flavor = "woff2"
    font.save(target)
    print(f"[icons] {target.relative_to(ROOT)} {target.stat().st_size} bytes")


def main() -> None:
    used = used_classes()
    css = SOURCE_CSS.read_text("utf-8")
    rules: list[str] = []
    unicodes: set[int] = set()

    for match in CONTENT_RULE_RE.finditer(css):
        selectors = match.group("selectors")
        selector_classes = set(CLASS_RE.findall(selectors))
        if not selector_classes.intersection(used):
            continue
        rules.append(f"{selectors}{{content:\"\\{match.group('code')}\"}}")
        unicodes.add(int(match.group("code"), 16))

    base = """@font-face{font-family:\"HablaYa Icons\";font-style:normal;font-weight:900;font-display:block;src:url(\"/fonts/hablaya-icons-solid.woff2\") format(\"woff2\")}@font-face{font-family:\"HablaYa Icons\";font-style:normal;font-weight:400;font-display:block;src:url(\"/fonts/hablaya-icons-regular.woff2\") format(\"woff2\")}.fa,.fa-solid,.fa-regular,.fas,.far{-moz-osx-font-smoothing:grayscale;-webkit-font-smoothing:antialiased;display:inline-block;font-family:\"HablaYa Icons\";font-style:normal;font-variant:normal;line-height:1;text-rendering:auto}.fa-solid,.fas{font-weight:900}.fa-regular,.far{font-weight:400}.fa-fw{text-align:center;width:1.25em}.fa-spin,.fa-spin-pulse,.fa-pulse{animation:hablaya-icon-spin 2s linear infinite}.fa-spin-pulse,.fa-pulse{animation-duration:1s;animation-timing-function:steps(8)}@keyframes hablaya-icon-spin{to{transform:rotate(1turn)}}@media (prefers-reduced-motion:reduce){.fa-spin,.fa-spin-pulse,.fa-pulse{animation-duration:1ms;animation-iteration-count:1}}"""
    output = base + "".join(rules)
    (ROOT / "icons.css").write_text(output, "utf-8")

    if not unicodes:
        raise RuntimeError("no_icon_glyphs_discovered")
    subset_font(SOURCE_FONTS / "fa-solid-900.woff2", ROOT / "fonts" / "hablaya-icons-solid.woff2", unicodes)
    subset_font(SOURCE_FONTS / "fa-regular-400.woff2", ROOT / "fonts" / "hablaya-icons-regular.woff2", unicodes)
    print(f"[icons] icons.css {(ROOT / 'icons.css').stat().st_size} bytes; {len(unicodes)} glyphs")


if __name__ == "__main__":
    main()

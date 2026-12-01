"""Build the checked-in Bricolage Grotesque UI subset used by production."""

from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "scripts" / "assets" / "bricolage-grotesque-latin-var.source.woff2"
OUTPUT = ROOT / "fonts" / "bricolage-grotesque-latin-var.woff2"
CORPUS_PATHS = [
    ROOT / "index.html",
    ROOT / "app.html",
    ROOT / "admin.html",
    ROOT / "privacy.html",
    ROOT / "terms.html",
    ROOT / "i18n",
    ROOT / "blog",
    ROOT / "learn",
]


def corpus_text() -> str:
    chunks: list[str] = []
    for path in CORPUS_PATHS:
        files = path.rglob("*") if path.is_dir() else [path]
        for file in files:
            if file.is_file() and file.suffix.lower() in {".html", ".json", ".txt"}:
                chunks.append(file.read_text(encoding="utf-8", errors="ignore"))
    # Always retain common UI punctuation and symbols even if a generated page
    # happens not to contain them during a local build.
    chunks.append("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789")
    chunks.append("¡!¿?.,:;…—–-_'\"()[]{}%+×÷/\\@#&€£¥₽₩₹₺₫₴°")
    return "".join(chunks)


def main() -> None:
    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = ["*"]
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 16, 17]
    options.name_languages = [0x409]
    options.notdef_glyph = True
    options.recommended_glyphs = True
    options.recalc_average_width = True

    font = TTFont(SOURCE)
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(text=corpus_text())
    subsetter.subset(font)
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    font.flavor = "woff2"
    font.save(OUTPUT)
    print(f"wrote {OUTPUT.relative_to(ROOT)} ({OUTPUT.stat().st_size} bytes)")


if __name__ == "__main__":
    main()

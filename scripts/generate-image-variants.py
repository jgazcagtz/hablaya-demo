"""Generate checked-in responsive WebP/AVIF assets used by the frontend."""

from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent

LOGOS = [
    ROOT / "icons" / "hablaya-logo-light.png",
    ROOT / "icons" / "hablaya-logo-dark.png",
]

LANDING_IMAGES = [
    ROOT / "images" / "landing-learner-desktop.jpg",
    ROOT / "images" / "landing-learner-mobile.jpg",
    ROOT / "images" / "landing-voice-session.webp",
    ROOT / "images" / "landing-chat-practice.webp",
    ROOT / "images" / "landing-games-tablet.webp",
    ROOT / "images" / "landing-snapshot-voice.webp",
    ROOT / "images" / "landing-snapshot-chat.webp",
    ROOT / "images" / "landing-snapshot-games.webp",
    ROOT / "images" / "landing-snapshot-practice.webp",
    ROOT / "images" / "generated" / "landing-human-moment.webp",
    ROOT / "images" / "generated" / "song-builder-lab.webp",
    ROOT / "images" / "generated" / "today-study-plan.webp",
    ROOT / "images" / "generated" / "progress-celebration.webp",
    ROOT / "images" / "generated" / "game-cafe-quest.webp",
    ROOT / "images" / "generated" / "game-travel-quest.webp",
    ROOT / "images" / "generated" / "game-work-roleplay.webp",
    ROOT / "images" / "generated" / "voice-lab-private.webp",
]

PERSONAS = [ROOT / "characters" / f"{name}.webp" for name in ["sophia", "marco", "yuki", "lucas", "nina"]]


def resized(image: Image.Image, width: int) -> Image.Image:
    height = max(1, round(image.height * width / image.width))
    return image.resize((width, height), Image.Resampling.LANCZOS)


def save_variants(
    source: Path,
    output_dir: Path,
    widths: tuple[int, ...],
    quality: int = 82,
    include_avif: bool = False,
) -> None:
    output_dir.mkdir(parents=True, exist_ok=True)
    with Image.open(source) as image:
        image.load()
        for width in widths:
            if width > image.width:
                continue
            variant = resized(image, width)
            webp_output = output_dir / f"{source.stem}-{width}.webp"
            variant.save(webp_output, "WEBP", quality=quality, method=6)
            print(f"[image] {webp_output.relative_to(ROOT)} {webp_output.stat().st_size} bytes")
            if include_avif:
                avif_output = output_dir / f"{source.stem}-{width}.avif"
                variant.save(avif_output, "AVIF", quality=58)
                print(f"[image] {avif_output.relative_to(ROOT)} {avif_output.stat().st_size} bytes")


def main() -> None:
    for logo in LOGOS:
        save_variants(logo, ROOT / "icons" / "responsive", (256, 512), quality=90)
    for image in LANDING_IMAGES:
        save_variants(image, ROOT / "images" / "responsive", (320, 640, 960), include_avif=True)
    for persona in PERSONAS:
        save_variants(persona, ROOT / "characters" / "responsive", (320, 640, 960), quality=84, include_avif=True)


if __name__ == "__main__":
    main()

"""Generates the app icons in public/ from design/icon/source.jpg (the approved icon draft).

Run from the repo root after changing the source image:
    python -m pip install Pillow      (in a virtualenv; Pillow is not a project dependency)
    python design/icon/generate.py

The draft is a rounded "A" tile on a dark background. Measured on the 1024 px source, the tile
spans x 180-845, y 192-857 with a corner radius of about 16% of its width.
"""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "design" / "icon" / "source.jpg"
ICONS = ROOT / "public" / "icons"
PUBLIC = ROOT / "public"

TILE_LEFT, TILE_TOP, TILE_SIZE = 180, 192, 665
TILE_RADIUS = 0.16  # of tile width
SUPERSAMPLE = 4  # anti-aliasing for the rounded-corner mask


def rounded_mask(size: int, radius_fraction: float) -> Image.Image:
    """Anti-aliased rounded-square alpha mask."""
    big = size * SUPERSAMPLE
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, big - 1, big - 1), radius=round(big * radius_fraction), fill=255
    )
    return mask.resize((size, size), Image.LANCZOS)


def main() -> None:
    source = Image.open(SOURCE).convert("RGB")
    tile = source.crop(
        (TILE_LEFT, TILE_TOP, TILE_LEFT + TILE_SIZE, TILE_TOP + TILE_SIZE)
    )
    ICONS.mkdir(parents=True, exist_ok=True)

    # "any" icons: the tile alone, with transparent rounded corners.
    def any_icon(size: int) -> Image.Image:
        icon = tile.resize((size, size), Image.LANCZOS).convert("RGBA")
        icon.putalpha(rounded_mask(size, TILE_RADIUS))
        return icon

    for size in (192, 512):
        any_icon(size).save(ICONS / f"icon-{size}.png", optimize=True)

    # Maskable: the whole draft. Launchers crop to a circle or squircle; only the full image
    # keeps the corners of the "A" inside the safe zone (a circle of 40% radius).
    source.resize((512, 512), Image.LANCZOS).save(
        ICONS / "icon-maskable-512.png", optimize=True
    )

    # Apple touch icon: opaque (iOS fills transparency with black) and square (iOS rounds it).
    tile.resize((180, 180), Image.LANCZOS).save(
        ICONS / "apple-touch-icon-180.png", optimize=True
    )

    # Browser tab icon.
    any_icon(64).save(
        PUBLIC / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48), (64, 64)]
    )


if __name__ == "__main__":
    main()

"""Generate the PWA icon set from the app's petrol/green visual language."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
ICONS = ROOT / "icons"
PETROL = (23, 78, 91, 255)
PETROL_DARK = (15, 56, 66, 255)
GREEN = (77, 158, 106, 255)
GREEN_LIGHT = (151, 205, 169, 255)
CREAM = (234, 246, 238, 255)
TRANSPARENT = (0, 0, 0, 0)


def rounded_background(size: int, radius: int, fill=PETROL) -> Image.Image:
    image = Image.new("RGBA", (size, size), TRANSPARENT)
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=fill)
    return image


def draw_sprout(image: Image.Image) -> None:
    size = image.size[0]
    scale = size / 512
    draw = ImageDraw.Draw(image)

    def p(value: float) -> int:
        return round(value * scale)

    # Journal lines, kept clear of the sprout.
    for y, width in ((318, 132), (356, 104), (394, 76)):
        draw.rounded_rectangle(
            (p(248), p(y), p(248 + width), p(y + 12)),
            radius=p(6),
            fill=CREAM,
        )

    # Stem.
    draw.line(
        [(p(212), p(392)), (p(212), p(228)), (p(236), p(180))],
        fill=GREEN_LIGHT,
        width=p(22),
        joint="curve",
    )

    # Two leaves, drawn on a separate layer so they can be rotated.
    def leaf(cx: float, cy: float, rx: float, ry: float, angle: float) -> None:
        layer = Image.new("RGBA", (size, size), TRANSPARENT)
        ld = ImageDraw.Draw(layer)
        ld.ellipse(
            (p(cx - rx), p(cy - ry), p(cx + rx), p(cy + ry)),
            fill=GREEN,
        )
        layer = layer.rotate(angle, resample=Image.Resampling.BICUBIC, center=(p(cx), p(cy)))
        image.alpha_composite(layer)

    leaf(166, 232, 54, 26, 28)
    leaf(282, 204, 58, 27, -24)

    # Small highlight on the upper leaf.
    highlight = Image.new("RGBA", (size, size), TRANSPARENT)
    hd = ImageDraw.Draw(highlight)
    hd.ellipse((p(254), p(188), p(306), p(204)), fill=(190, 228, 201, 210))
    highlight = highlight.rotate(-24, resample=Image.Resampling.BICUBIC, center=(p(280), p(196)))
    image.alpha_composite(highlight)


def make_icon(size: int, rounded: bool) -> Image.Image:
    radius = round(size * 0.22) if rounded else 0
    image = rounded_background(size, radius)
    if size > 512:
        # Draw at 1024 for clean downscaling; proportions are 512-based.
        image = image.resize((size, size), Image.Resampling.LANCZOS)
    draw_sprout(image)
    return image


def main() -> None:
    ICONS.mkdir(exist_ok=True)
    make_icon(1024, rounded=True).resize((512, 512), Image.Resampling.LANCZOS).save(
        ICONS / "icon-512.png"
    )
    make_icon(1024, rounded=True).resize((192, 192), Image.Resampling.LANCZOS).save(
        ICONS / "icon-192.png"
    )
    make_icon(1024, rounded=True).resize((180, 180), Image.Resampling.LANCZOS).save(
        ICONS / "apple-touch-icon.png"
    )
    # Maskable icons need full-bleed background; keep the artwork inside the safe zone.
    maskable = make_icon(1024, rounded=False).resize((512, 512), Image.Resampling.LANCZOS)
    maskable.save(ICONS / "icon-maskable-512.png")


if __name__ == "__main__":
    main()

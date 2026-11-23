"""Create controlled image only fixtures and preserve the untouched references."""
from dataclasses import dataclass, field
from io import BytesIO
import math
from pathlib import Path
from random import Random

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

from sources import atomic_write


@dataclass
class Variant:
    image: Path
    face_box: tuple[int, int, int, int]
    masks: dict[str, Path] = field(default_factory=dict)
    reference: Path | None = None


def save(image, destination, **options):
    buffer = BytesIO()
    image.save(buffer, "JPEG" if destination.suffix == ".jpg" else "PNG", **options)
    return atomic_write(destination, buffer.getvalue())


def frame_image(image, box, width, height, framing):
    x1, y1, x2, y2 = box
    ratio = 0.72 if framing == "close" else 0.24
    scale = min(height * ratio / (y2 - y1), width / image.width, height / image.height)
    size = tuple(round(dimension * scale) for dimension in image.size)
    picture = image.resize(size, Image.Resampling.LANCZOS)
    background = ImageOps.fit(image, (320, 180)).filter(ImageFilter.GaussianBlur(18))
    frame = background.resize((width, height), Image.Resampling.BILINEAR)
    left, top = (width - size[0]) // 2, (height - size[1]) // 2
    frame.paste(picture, (left, top))
    scale_x, scale_y = size[0] / image.width, size[1] / image.height
    return frame, (
        left + round(x1 * scale_x), top + round(y1 * scale_y),
        left + round(x2 * scale_x), top + round(y2 * scale_y),
    )


def relight(image, profile):
    if profile == "low-light":
        return image.point([round(value * gain) for gain in (0.58, 0.43, 0.33) for value in range(256)])
    if profile == "side-light":
        shadow = image.point([round(value * gain) for gain in (0.45, 0.52, 0.68) for value in range(256)])
        gradient = Image.linear_gradient("L").transpose(Image.Transpose.ROTATE_90).resize(image.size)
        return Image.composite(shadow, image, gradient)
    raise ValueError(f"Unknown lighting profile: {profile}")


def interior_skin(parent, size, root):
    def binary_mask(record):
        with Image.open(root / record["path"]) as mask:
            return mask.convert("L").point(lambda value: 255 if value >= 128 else 0).resize(
                size, Image.Resampling.NEAREST
            )

    skin = binary_mask(parent["masks"]["skin"])
    for label, record in parent["masks"].items():
        if label != "skin":
            skin = ImageChops.subtract(skin, binary_mask(record))
    return skin.filter(ImageFilter.MinFilter(33))


def detail_pair(image, parent, root, kind, seed):
    skin = interior_skin(parent, image.size, root)
    rng = Random(seed)
    x1, y1, x2, y2 = skin.getbbox()
    count = 5 if kind == "spots" else 160
    radius = 8 if kind == "spots" else 2
    points = []
    for _ in range(12000):
        if len(points) == count:
            break
        x, y = rng.randrange(x1, x2), rng.randrange(y1, y2)
        if skin.getpixel((x, y)) and all((x - a) ** 2 + (y - b) ** 2 >= (radius * 3) ** 2 for a, b in points):
            points.append((x, y))
    if len(points) != count:
        raise ValueError(f"Insufficient inset skin for {parent['id']}")
    result = image.copy()
    for x, y in points:
        size = rng.uniform(2.8, 5.0) if kind == "spots" else rng.uniform(0.7, 1.25)
        for dy in range(-radius, radius + 1):
            for dx in range(-radius, radius + 1):
                distance = (dx * dx + dy * dy) / (size * size)
                if distance > 3:
                    continue
                px, py = x + dx, y + dy
                darken = math.exp(-distance * 1.4)
                r, g, b = image.getpixel((px, py))
                if kind == "spots":
                    rgb = (round(r * (1 - 0.12 * darken) + 13 * darken),
                           round(g * (1 - 0.28 * darken)), round(b * (1 - 0.25 * darken)))
                else:
                    gain = 1 - 0.20 * darken + 0.034 * math.exp(-((math.sqrt(distance) - 1.25) ** 2) * 12)
                    rgb = (round(r * gain), round(g * gain), round(b * gain))
                result.putpixel((px, py), tuple(min(255, channel) for channel in rgb))

    channels = ImageChops.difference(image, result).split()
    changed = ImageChops.lighter(ImageChops.lighter(channels[0], channels[1]), channels[2])
    return result, changed.point(lambda value: 255 if value else 0)


def occlude(image, box, side):
    x1, y1, x2, y2 = box
    width, height = x2 - x1, y2 - y1
    x = x1 + round(width * (0.28 if side == "left" else 0.72))
    stripe = round(width * 0.18)
    mask = Image.new("L", image.size)
    ImageDraw.Draw(mask).polygon(
        [(x, y1), (x + stripe, y1), (x - stripe, y2), (x - 2 * stripe, y2)], fill=255,
    )
    color = (36, 28, 28) if side == "left" else (82, 100, 113)
    return Image.composite(Image.new("RGB", image.size, color), image, mask), mask


def make_variant(recipe, parent, root):
    directory = root / "samples" / recipe["id"]
    with Image.open(root / parent["image"]["path"]) as source:
        image = source.convert("RGB")
    box = parent["face_box"]
    kind = recipe["kind"]
    masks = {}
    reference = None
    image_path = directory / "image.png"
    options = {}
    if kind == "frame":
        image, box = frame_image(image, box, *recipe["size"], recipe["framing"])
        if recipe["quality"] == "compressed":
            image_path = image_path.with_suffix(".jpg")
            options = {"quality": 18, "subsampling": 2}
    elif kind == "lighting":
        image = relight(image, recipe["profile"])
    elif kind in {"spots", "pores", "occlusion"}:
        reference = save(image, directory / "reference.png")
        if kind == "occlusion":
            image, mask = occlude(image, box, recipe["side"])
            masks["occlusion"] = save(mask, directory / "occlusion.png")
        else:
            image, mask = detail_pair(image, parent, root, kind, recipe["seed"])
            masks["injected_detail"] = save(mask, directory / "injected-detail.png")
    else:
        raise ValueError(f"Unknown variant: {kind}")
    save(image, image_path, **options)
    return Variant(image_path, box, masks, reference)

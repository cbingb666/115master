"""Write local contact sheets and a separate editable visual review CSV."""
import csv
from io import StringIO
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

from sources import atomic_write
from variants import save

DATA = Path(__file__).resolve().parent / "data.local"
COLUMNS = (
    "id", "scene", "framing", "lighting", "apparent_skin_tone", "texture", "pose", "occlusion",
    "spot_regions_xyxy", "preserve_regions_xyxy", "pore_regions_xyxy", "notes",
)


def sheet(samples, destination):
    columns, cell_width, cell_height = 6, 190, 166
    rows = (len(samples) + columns - 1) // columns
    canvas = Image.new("RGB", (columns * cell_width, rows * cell_height), "#222222")
    draw = ImageDraw.Draw(canvas)
    for index, sample in enumerate(samples):
        x = index % columns * cell_width
        y = index // columns * cell_height
        with Image.open(DATA / sample["image"]["path"]) as image:
            tile = ImageOps.contain(ImageOps.exif_transpose(image).convert("RGB"), (cell_width - 8, cell_height - 38))
        canvas.paste(tile, (x + (cell_width - tile.width) // 2, y))
        draw.text((x + 4, y + cell_height - 32), sample["id"], fill="white")
        draw.text((x + 4, y + cell_height - 17), f"{sample['width']} x {sample['height']}", fill="white")
    save(canvas, destination, quality=92)


def main():
    catalog = json.loads((DATA / "catalog.json").read_bytes())
    samples = catalog["samples"]
    review = DATA / "review"
    annotations = review / "observations.csv"
    if not annotations.exists():
        output = StringIO()
        writer = csv.DictWriter(output, fieldnames=COLUMNS)
        writer.writeheader()
        writer.writerows({"id": sample["id"]} for sample in samples if sample["source"] != "derived")
        atomic_write(annotations, output.getvalue().encode())
    for source in sorted({sample["source"] for sample in samples}):
        group = [sample for sample in samples if sample["source"] == source]
        for start in range(0, len(group), 36):
            sheet(group[start:start + 36], review / f"{source}-{start // 36 + 1:02d}.jpg")
    print(review)


if __name__ == "__main__":
    main()

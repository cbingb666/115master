#!/usr/bin/env python3
"""Build and verify the local beauty regression samples from their Git index."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import csv
import json
from pathlib import Path
import sys
from zipfile import BadZipFile

from PIL import Image, ImageFilter, ImageOps, ImageStat

from sources import (
    CELEBA_ZIP,
    FAIRFACE_LABELS,
    FAIRFACE_LABELS_SHA256,
    FAIRFACE_ZIP,
    atomic_write,
    cached_download,
    digest,
    download_ffhq_image,
    download_ffhq_wild,
    extract_member,
    mask_members,
    open_zip,
    prefetch_members,
    read_ffhq_metadata,
)
from variants import make_variant

ROOT = Path(__file__).resolve().parent
INDEX = ROOT / "index.json"
DATA = ROOT / "data.local"
CELEBA_PARTS = (
    "skin", "nose", "eye_g", "l_eye", "r_eye", "l_brow", "r_brow", "l_ear", "r_ear",
    "mouth", "u_lip", "l_lip", "hair", "hat", "ear_r", "neck_l", "neck", "cloth",
)


def encode_json(data):
    return (json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode()


def load_index():
    index = json.loads(INDEX.read_bytes())
    ids = [
        *(f"ffhq-aligned-{sample:05d}" for sample in index["ffhq"]["aligned"]),
        *(f"ffhq-wild-{sample['id']:05d}" for sample in index["ffhq"]["wild"]),
        *(f"celeba-{sample:05d}" for sample in index["celeba"]),
        *(f"fairface-{sample:05d}" for sample in index["fairface"]),
        *(entry["id"] for entry in index["variants"]),
    ]
    case_ids = set(ids)
    if index["version"] != 1 or len(ids) != 300 or len(case_ids) != len(ids):
        raise ValueError("Expected 300 unique v1 sample IDs")
    for name, members in index["review_slices"].items():
        unknown = set(members) - case_ids
        if unknown:
            raise ValueError(f"Unknown sample IDs in {name}: {sorted(unknown)}")
    return index, case_ids


def file_record(path):
    return {"path": path.relative_to(DATA).as_posix(), "sha256": digest(path)}


def review_proxies(image, face_box):
    crop = image.crop(face_box) if face_box else image
    crop = crop.convert("L").resize((128, 128), Image.Resampling.LANCZOS)
    luma = ImageStat.Stat(crop)
    edges = ImageStat.Stat(crop.filter(ImageFilter.FIND_EDGES).crop((1, 1, 127, 127)))
    return {
        "mean_luma": round(luma.mean[0], 2),
        "luma_stddev": round(luma.stddev[0], 2),
        "edge_mean": round(edges.mean[0], 2),
    }


def sample_record(case_id, source, image_path, face_box=None, **metadata):
    with Image.open(image_path) as image:
        image = ImageOps.exif_transpose(image)
        width, height = image.size
        box = None
        if face_box:
            x1, y1, x2, y2 = face_box
            box = [max(0, x1), max(0, y1), min(width, x2), min(height, y2)]
            if box[0] >= box[2] or box[1] >= box[3]:
                raise ValueError(f"Face box outside image: {case_id}")
        return {
            "id": case_id,
            "source": source,
            "image": file_record(image_path),
            "width": width,
            "height": height,
            "face_box": box,
            "face_width_ratio": round((box[2] - box[0]) / width, 4) if box else None,
            "review_proxies": review_proxies(image, box),
            **metadata,
        }


def load_ffhq(selection, options):
    metadata = read_ffhq_metadata(DATA / "cache", options.ffhq_metadata)

    def fetch(item):
        kind, sample_id, sha256 = item
        case_id = f"ffhq-{kind}-{sample_id:05d}"
        entry = metadata[str(sample_id)]
        original = entry["metadata"]
        spec = entry["image" if kind == "aligned" else "in_the_wild"]
        directory = DATA / "samples" / case_id
        try:
            if kind == "wild":
                path = download_ffhq_wild(directory / "image.jpg", original, sha256, options.flickr_root)
                with Image.open(path) as image:
                    if list(ImageOps.exif_transpose(image).size) != spec["pixel_size"]:
                        raise ValueError("Flickr JPEG dimensions differ from FFHQ metadata")
            else:
                path = download_ffhq_image(directory / "image.png", spec, options.ffhq_root)
        except (ValueError, RuntimeError, OSError) as error:
            raise ValueError(f"{case_id}: {error}") from error
        points = spec["face_landmarks"]
        x_values, y_values = zip(*points)
        box = (int(min(x_values)), int(min(y_values)), int(max(x_values)) + 1, int(max(y_values)) + 1)
        if kind == "wild":
            box = spec["face_rect"]
        eye_min, eye_max = points[36][0], points[45][0]
        yaw_proxy = abs((points[30][0] - eye_min) / (eye_max - eye_min) - 0.5) if eye_max != eye_min else None
        return sample_record(
            case_id, "ffhq", path, box, source_id=sample_id, split=entry["category"],
            upstream="flickr_original" if kind == "wild" else "ffhq_png",
            framing=kind, yaw_proxy=round(yaw_proxy, 4) if yaw_proxy is not None else None,
            attribution={key: original[key] for key in ("author", "photo_url", "license", "license_url")},
        )

    items = [
        *(("aligned", sample, None) for sample in selection["aligned"]),
        *(("wild", sample["id"], sample["sha256"]) for sample in selection["wild"]),
    ]
    with ThreadPoolExecutor(max_workers=options.workers) as pool:
        return list(pool.map(fetch, items))


def load_fairface(selection, options):
    labels_path = options.fairface_labels or cached_download(
        DATA / "cache" / "fairface_label_val.csv", FAIRFACE_LABELS, 447631
    )
    if digest(labels_path) != FAIRFACE_LABELS_SHA256:
        raise ValueError("FairFace validation labels checksum mismatch")
    with labels_path.open(encoding="utf-8", newline="") as file:
        labels = {row["file"]: row for row in csv.DictReader(file)}
    samples = []
    with open_zip(FAIRFACE_ZIP, options.fairface_zip) as archive:
        destinations = {
            f"val/{sample_id}.jpg": DATA / "samples" / f"fairface-{sample_id:05d}" / "image.jpg"
            for sample_id in selection
        }
        prefetch_members(archive, destinations, options.workers)
        for member, path in destinations.items():
            extract_member(archive, member, path)
            row = labels[member]
            samples.append(sample_record(
                path.parent.name, "fairface", path, source_id=int(Path(member).stem),
                split="validation", source_group={key: row[key] for key in ("age", "gender", "race")},
            ))
    return samples


def load_celeba(selection, options):
    samples = []
    with open_zip(CELEBA_ZIP, options.celeba_zip) as archive:
        parts_by_id = mask_members(archive)
        parts_by_case = {}
        images = {}
        destinations = {}
        for sample_id in selection:
            case_id = f"celeba-{sample_id:05d}"
            directory = DATA / "samples" / case_id
            image = f"CelebAMask-HQ/CelebA-HQ-img/{sample_id}.jpg"
            images[case_id] = image
            destinations[image] = directory / "image.jpg"
            labels = parts_by_id[sample_id]
            if "skin" not in labels:
                raise ValueError(f"Missing core annotations for {case_id}")
            parts_by_case[case_id] = {label: labels[label] for label in CELEBA_PARTS if label in labels}
            for label, member in parts_by_case[case_id].items():
                destinations[member] = directory / "masks" / f"{label}.png"
        prefetch_members(archive, destinations, options.workers)
        for member, path in destinations.items():
            extract_member(archive, member, path)
        for case_id, image in images.items():
            paths = {label: destinations[member] for label, member in parts_by_case[case_id].items()}
            image_path = destinations[image]
            with Image.open(paths["skin"]) as skin, Image.open(image_path) as face:
                box = skin.convert("L").resize(face.size, Image.Resampling.NEAREST).getbbox()
            if not box:
                raise ValueError(f"Empty skin annotation for {case_id}")
            samples.append(sample_record(
                case_id, "celeba", image_path, box, source_id=int(Path(image).stem),
                masks={label: file_record(path) for label, path in paths.items()},
            ))
    return samples


def verify_catalog(case_ids):
    catalog_path = DATA / "catalog.json"
    if not catalog_path.is_file():
        raise ValueError("No local catalog. Run init.py first.")
    catalog = json.loads(catalog_path.read_bytes())
    entries = catalog["samples"]
    if catalog["index_sha256"] != digest(INDEX) or len(entries) != len(case_ids) or {row["id"] for row in entries} != case_ids:
        raise ValueError("The local catalog does not match index.json. Run init.py again.")
    for entry in entries:
        files = [entry["image"], *entry.get("masks", {}).values()]
        if entry.get("reference"):
            files.append(entry["reference"])
        for record in files:
            path = DATA / record["path"]
            if not path.is_file() or digest(path) != record["sha256"]:
                raise ValueError(f"Missing or changed local file: {path}")
    return catalog


def build(index, options):
    loaders = (("ffhq", load_ffhq), ("fairface", load_fairface), ("celeba", load_celeba))
    with ThreadPoolExecutor(max_workers=len(loaders)) as pool:
        pending = {source: pool.submit(load, index[source], options) for source, load in loaders}
        originals = {}
        errors = []
        for source, task in pending.items():
            try:
                rows = task.result()
                originals.update((row["id"], row) for row in rows)
                print(f"{source}: {len(rows)} source samples ready", flush=True)
            except (BadZipFile, KeyError, ValueError, RuntimeError, OSError) as error:
                hint = {
                    "celeba": " Use --celeba-zip with the official local archive when Drive is unavailable.",
                    "fairface": " Use --fairface-zip with the official local archive when Drive is unavailable.",
                    "ffhq": " Use --ffhq-root for aligned FFHQ images or --flickr-root for the indexed original JPEGs.",
                }[source]
                errors.append(f"{source}: {error}.{hint}")
        if errors:
            raise ValueError("\n".join(errors))
    variants = []
    for recipe in index["variants"]:
        variant = make_variant(recipe, originals[recipe["parent"]], DATA)
        variants.append(sample_record(
            recipe["id"], "derived", variant.image, variant.face_box, recipe=recipe,
            masks={name: file_record(path) for name, path in variant.masks.items()},
            reference=file_record(variant.reference) if variant.reference else None,
        ))
    catalog = {
        "index_sha256": digest(INDEX),
        "review_slices": index["review_slices"],
        "samples": sorted([*originals.values(), *variants], key=lambda row: row["id"]),
    }
    atomic_write(DATA / "catalog.json", encode_json(catalog))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify local files without network access")
    parser.add_argument("--ffhq-metadata", type=Path, help="local official ffhq-dataset-v2.json")
    parser.add_argument("--ffhq-root", type=Path, help="local FFHQ directory with aligned source paths")
    parser.add_argument("--flickr-root", type=Path, help="local directory with ffhq-wild-<id>/image.jpg files")
    parser.add_argument("--fairface-zip", type=Path, help="local official FairFace padding 0.25 ZIP")
    parser.add_argument("--fairface-labels", type=Path, help="local official FairFace validation CSV")
    parser.add_argument("--celeba-zip", type=Path, help="local official CelebAMask-HQ ZIP")
    parser.add_argument("--workers", type=int, default=8, choices=range(1, 13), metavar="1-12")
    options = parser.parse_args()
    try:
        index, case_ids = load_index()
        if not options.check:
            try:
                verify_catalog(case_ids)
            except ValueError:
                build(index, options)
        catalog = verify_catalog(case_ids)
        counts = Counter(row["source"] for row in catalog["samples"])
        print(f"Verified {len(case_ids)} local samples: {dict(sorted(counts.items()))}")
        print(DATA / "catalog.json")
    except (KeyError, ValueError, RuntimeError, OSError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

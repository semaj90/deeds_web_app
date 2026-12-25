"""Score YOLOX nano on rendered synthetic frames whose object boxes are known (RND-03, RND-05).

Usage: py -3.13 python/score_synthetic_detections_v1.py <render-cutscene-frames or render-multi-view-scene folder> <new result.json>
CPU only and offline. Results describe synthetic renders, never evidence. YOLOX has no class for the
placeholder props, so class-aware recall covers actors ("person") and any-class recall covers both.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image


def iou(a, b) -> float:
    width = min(a[2], b[2]) - max(a[0], b[0])
    height = min(a[3], b[3]) - max(a[1], b[1])
    if width <= 0 or height <= 0:
        return 0.0
    shared = width * height
    return shared / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - shared)


def match(truth: list, found: list, threshold: float = 0.5) -> list[tuple[int, int, float]]:
    """Best overlaps first; each known box and each detection is used once."""
    pairs = sorted(((iou(t, f), i, j) for i, t in enumerate(truth) for j, f in enumerate(found)), key=lambda p: (-p[0], p[1], p[2]))
    used_truth, used_found, out = set(), set(), []
    for overlap, i, j in pairs:
        if overlap >= threshold and i not in used_truth and j not in used_found:
            used_truth.add(i)
            used_found.add(j)
            out.append((i, j, overlap))
    return out


def summarize(frames: list[tuple[list, list]]) -> dict:
    """frames: (known boxes, detected boxes) per frame. A ratio with nothing to divide by is null."""
    known = sum(len(t) for t, _ in frames)
    detected = sum(len(f) for _, f in frames)
    overlaps, offsets = [], []
    for truth, found in frames:
        for i, j, overlap in match(truth, found):
            overlaps.append(overlap)
            a, b = np.array(truth[i], float), np.array(found[j], float)
            offsets.append(float(np.hypot(*((a[:2] + a[2:]) / 2 - (b[:2] + b[2:]) / 2))))
    return {
        "known": known, "detected": detected, "matched": len(overlaps),
        "precision": len(overlaps) / detected if detected else None,
        "recall": len(overlaps) / known if known else None,
        "meanIou": float(np.mean(overlaps)) if overlaps else None,
        "centreOffsetPx": {"mean": float(np.mean(offsets)), "max": max(offsets)} if offsets else None,
    }


def main() -> None:
    from atlas_yolox_nano_v1 import MODEL_SHA256, YoloxNano

    folder, output = Path(sys.argv[1]), Path(sys.argv[2])
    many_view = (folder / "transforms.json").is_file()
    sidecar = json.loads((folder / ("transforms.json" if many_view else "frames.json")).read_text(encoding="utf-8"))
    model, person, anything, rows = YoloxNano(), [], [], []
    for frame in sidecar["frames"]:
        name = frame["file_path"] if many_view else f"frame-{frame['frame']:04d}.png"
        rgb = np.asarray(Image.open(folder / name).convert("RGB"))
        found = model.detect(rgb)
        if many_view:
            boxes = {role: [frame["boxes"][role]] if frame["boxes"].get(role) else [] for role in ("actor", "prop")}
        else:
            boxes = {role: [o["box"] for o in frame["objects"] if o["role"] == role and o["box"]] for role in ("actor", "prop")}
        person.append((boxes["actor"], [d["bboxXYXY"] for d in found if d["classLabel"] == "person"]))
        anything.append((boxes["actor"] + boxes["prop"], [d["bboxXYXY"] for d in found]))
        rows.append({"file": name, "detections": found})
    result = {
        "schema": "atlas.synthetic-detection-score.v1", "label": "SYNTHETIC_FIXTURE", "device": "cpu",
        "modelSha256": MODEL_SHA256, "csvSha256": sidecar["csvSha256"], "iouThreshold": 0.5, "frames": len(rows),
        "actorAsPerson": summarize(person), "anyObjectAnyClass": summarize(anything), "perFrame": rows,
    }
    with output.open("x", encoding="utf-8") as handle:
        json.dump(result, handle, indent=2)
    print(json.dumps({k: v for k, v in result.items() if k != "perFrame"}, indent=2))


if __name__ == "__main__":
    main()

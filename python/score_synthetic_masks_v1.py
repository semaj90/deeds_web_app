"""Score SAM 2.1 tiny outlines on rendered views whose true outlines follow from known depth (RND-03).

Usage: <sam2 python> python/score_synthetic_masks_v1.py <render-multi-view-scene folder> <new result.json>
CPU only and offline. SAM 2 gets the known box as its prompt, so this scores the outline, not finding the object.
Results describe synthetic renders, never evidence.
"""
import base64
import hashlib
import io
import json
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

CONFIG = "configs/sam2.1/sam2.1_hiera_t.yaml"
CHECKPOINT = Path(__file__).resolve().parents[1] / "models/sam2/sam2.1_hiera_tiny.pt"
ABOVE_FLOOR_MM = 15  # Depth is good to about 4 mm; a thin strip where an object touches the floor is not counted.


def floor_mm(sidecar: dict, view: dict) -> np.ndarray:
    """Distance to the endless floor plane (y = 0) for every pixel; infinite above the horizon."""
    matrix = np.array(view["transform_matrix"])
    rows, columns = np.mgrid[0 : sidecar["h"], 0 : sidecar["w"]]
    x, y = (columns + 0.5 - sidecar["cx"]) / sidecar["fl_x"], -(rows + 0.5 - sidecar["cy"]) / sidecar["fl_y"]
    down = matrix[1, 0] * x + matrix[1, 1] * y - matrix[1, 2]
    with np.errstate(divide="ignore"):
        distance = -matrix[1, 3] / down
    return np.where(distance > 0, distance * 1000, np.inf)


def true_mask(depth_mm: np.ndarray, floor: np.ndarray, box: list) -> np.ndarray:
    """Pixels in the box where something stands in front of the floor."""
    left, top, right, bottom = int(np.floor(box[0])), int(np.floor(box[1])), int(np.ceil(box[2])), int(np.ceil(box[3]))
    mask = np.zeros(depth_mm.shape, bool)
    area = np.s_[top:bottom, left:right]
    mask[area] = (depth_mm[area] > 0) & (depth_mm[area] < floor[area] - ABOVE_FLOOR_MM)
    return mask


def overlap(a: list, b: list) -> bool:
    return min(a[2], b[2]) > max(a[0], b[0]) and min(a[3], b[3]) > max(a[1], b[1])


def mask_iou(a: np.ndarray, b: np.ndarray) -> float | None:
    union = np.count_nonzero(a | b)
    return np.count_nonzero(a & b) / union if union else None


def predict(image: Path, box: list, width: int, height: int) -> tuple[np.ndarray, float]:
    request = {"imagePath": str(image), "bboxNormalized": [box[0] / width, box[1] / height, box[2] / width, box[3] / height], "config": CONFIG, "checkpoint": str(CHECKPOINT)}
    runner = Path(__file__).with_name("atlas_sam2_silhouette_runner_v1.py")
    done = subprocess.run([sys.executable, str(runner)], input=json.dumps(request), capture_output=True, text=True, check=False, env={**os.environ, "SAM2_DEVICE": "cpu", "CUDA_VISIBLE_DEVICES": "-1"})
    if done.returncode:
        raise SystemExit(f"SAM2_FAILED:{image.name}:{done.stderr[-300:]}")
    answer = json.loads(done.stdout)
    if answer["device"] != "cpu":
        raise SystemExit("SAM2_NOT_ON_CPU")
    return np.asarray(Image.open(io.BytesIO(base64.b64decode(answer["maskPngBase64"])))) > 0, answer["iouScore"]


def main() -> None:
    folder, output = Path(sys.argv[1]), Path(sys.argv[2])
    if output.exists():
        raise SystemExit("RESULT_EXISTS")
    sidecar = json.loads((folder / "transforms.json").read_text(encoding="utf-8"))
    rows, skipped = [], []
    for view in sidecar["frames"]:
        boxes = view["boxes"]
        if overlap(boxes["actor"], boxes["prop"]):
            skipped.append(view["file_path"])
            continue
        depth = np.asarray(Image.open(folder / view["depth_file_path"])).astype(float)
        floor = floor_mm(sidecar, view)
        for role in ("actor", "prop"):
            found, claimed = predict(folder / view["file_path"], boxes[role], sidecar["w"], sidecar["h"])
            rows.append({"file": view["file_path"], "role": role, "iou": mask_iou(true_mask(depth, floor, boxes[role]), found), "modelsOwnScore": claimed})
    result = {
        "schema": "atlas.synthetic-mask-score.v1", "label": "SYNTHETIC_FIXTURE", "device": "cpu", "prompt": "known box",
        "modelSha256": hashlib.sha256(CHECKPOINT.read_bytes()).hexdigest(), "csvSha256": sidecar["csvSha256"],
        "views": len(sidecar["frames"]), "skippedOverlappingBoxes": skipped,
        **{role: {"masks": len(v), "meanIou": float(np.mean(v)), "medianIou": float(np.median(v)), "minIou": min(v)}
           for role in ("actor", "prop") if (v := [r["iou"] for r in rows if r["role"] == role])},
        "perMask": rows,
    }
    with output.open("x", encoding="utf-8") as handle:
        json.dump(result, handle, indent=2)
    print(json.dumps({k: v for k, v in result.items() if k != "perMask"}, indent=2))


if __name__ == "__main__":
    main()

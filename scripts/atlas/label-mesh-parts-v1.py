"""Propose body-part concept labels for a relief mesh built from one keyframe.

SAM 2 makes one mask per part from click points; each triangle takes the part under its
centroid pixel. Output is a label file beside the model: PROPOSED only, model unchanged.
Relief vertex mapping (masked_relief_glb_v1): px = (x - w/2)*2/w, py = -(y - h/2)*2/w.

Run with the SAM 2 venv:
  python label-mesh-parts-v1.py KEYFRAME.png MODEL.glb PROMPTS.json OUT.labels.json OVERLAY.png
"""
import hashlib
import json
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
CATALOG = ROOT / "sveltekit-frontend/src/lib/splat/scene-ontology/scene-ontology-catalog-v1.json"


def read_primitives(glb: bytes):
    """Yield (positions [N,3], indices [T,3]) per primitive, in file order."""
    n = struct.unpack_from("<I", glb, 12)[0]
    doc = json.loads(glb[20 : 20 + n])
    start = 20 + n + 8

    def read(i, dtype, width):
        acc = doc["accessors"][i]
        view = doc["bufferViews"][acc["bufferView"]]
        offset = start + view.get("byteOffset", 0) + acc.get("byteOffset", 0)
        return np.frombuffer(glb, dtype, acc["count"] * width, offset).reshape(-1, width)

    for mesh in doc["meshes"]:
        for p in mesh["primitives"]:
            yield (
                read(p["attributes"]["POSITION"], "<f4", 3),
                read(p["indices"], "<u4", 1).reshape(-1, 3),
            )


def ranges(ids: np.ndarray) -> list[list[int]]:
    """Sorted triangle ids -> [start, count] runs."""
    out: list[list[int]] = []
    for i in ids.tolist():
        if out and out[-1][0] + out[-1][1] == i:
            out[-1][1] += 1
        else:
            out.append([i, 1])
    return out


def main(image_path, glb_path, prompts_path, out_path, overlay_path):
    from sam2.build_sam import build_sam2
    from sam2.sam2_image_predictor import SAM2ImagePredictor

    image = np.asarray(Image.open(image_path).convert("RGB"))
    h, w = image.shape[:2]
    prompts = json.loads(Path(prompts_path).read_text(encoding="utf-8"))
    known = {c["id"] for c in json.loads(CATALOG.read_text(encoding="utf-8"))["concepts"]}
    for concept in [prompts["wholeConceptId"], *[p["conceptId"] for p in prompts["parts"]]]:
        if concept not in known:
            raise SystemExit(f"UNKNOWN_CONCEPT {concept}")

    predictor = SAM2ImagePredictor(
        build_sam2("configs/sam2.1/sam2.1_hiera_t.yaml", str(ROOT / "models/sam2/sam2.1_hiera_tiny.pt"), device="cpu")
    )
    predictor.set_image(image)
    # Parts are listed in priority order: an earlier part keeps a contested pixel.
    owner = np.full((h, w), -1)
    scores = []
    for n, part in enumerate(prompts["parts"]):
        points = np.array(part["points"] + part.get("exclude", []))
        labels = np.array([1] * len(part["points"]) + [0] * len(part.get("exclude", [])))
        masks, iou, _ = predictor.predict(point_coords=points, point_labels=labels, multimask_output=True)
        best = int(np.argmax(iou))
        scores.append(round(float(iou[best]), 3))
        owner[(masks[best] > 0) & (owner < 0)] = n

    glb = Path(glb_path).read_bytes()
    labels = [
        {
            "scope": "mesh",
            "conceptId": prompts["wholeConceptId"],
            "status": "PROPOSED",
            "producer": "operator-request",
        }
    ]
    total = labelled = 0
    seen = np.zeros(len(prompts["parts"]), int)
    for primitive, (positions, triangles) in enumerate(read_primitives(glb)):
        centre = positions[triangles].mean(axis=1)
        x = np.clip(np.rint(centre[:, 0] * w / 2 + w / 2), 0, w - 1).astype(int)
        y = np.clip(np.rint(-centre[:, 1] * w / 2 + h / 2), 0, h - 1).astype(int)
        part_of = owner[y, x]
        total += len(triangles)
        labelled += int((part_of >= 0).sum())
        for n, part in enumerate(prompts["parts"]):
            ids = np.flatnonzero(part_of == n)
            seen[n] += len(ids)
            if len(ids):
                labels.append(
                    {
                        "scope": "triangles",
                        "conceptId": part["conceptId"],
                        "status": "PROPOSED",
                        "producer": "sam2.1-hiera-tiny+points",
                        "primitive": primitive,
                        "triangleRanges": ranges(ids),
                    }
                )

    out = {
        "schema": "atlas.mesh-concept-labels.v1",
        "canonicalAuthority": False,
        "modelSha256": "sha256:" + hashlib.sha256(glb).hexdigest(),
        "note": "Left and right are inferred from one view and are not verified. Only camera-facing surfaces exist.",
        "labels": labels,
    }
    Path(out_path).write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")

    colours = np.array([[255, 0, 0], [0, 255, 0], [0, 128, 255], [255, 255, 0], [255, 0, 255], [0, 255, 255], [255, 128, 0], [128, 0, 255]])
    overlay = image.copy()
    hit = owner >= 0
    overlay[hit] = (0.4 * overlay[hit] + 0.6 * colours[owner[hit] % len(colours)]).astype(np.uint8)
    Image.fromarray(overlay).save(overlay_path)
    for part, score, count in zip(prompts["parts"], scores, seen):
        print(f"{part['conceptId']}: score {score}, triangles {count}")
    print(f"labelled {labelled} of {total} triangles")


if __name__ == "__main__":
    main(*sys.argv[1:])

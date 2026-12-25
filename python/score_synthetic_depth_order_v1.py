"""Score Depth-Anything-V2 depth ORDER on rendered views whose depth is known (RND-04).

Usage: py -3.13 python/score_synthetic_depth_order_v1.py <render-multi-view-scene folder> <new depth folder> <new result.json>
CPU only and offline. The model gives relative depth (larger = nearer), so only the order of two pixels is
compared, never metres. Results describe synthetic renders, never evidence.
"""
import json
import os
import sys
from pathlib import Path

import numpy as np
from PIL import Image

PAIRS = 20_000
MIN_GAP = 0.05  # Pairs whose known distances differ by less than 5% are ties and are not scored.


def ordering(known: np.ndarray, nearness: np.ndarray, seed: int, same_row: bool) -> tuple[int, int, int]:
    """Return (scored pairs, pairs the model orders correctly, pairs "lower in the picture is nearer" orders correctly)."""
    rows, columns = np.nonzero(known)
    rng = np.random.default_rng(seed)
    first = rng.integers(0, len(rows), PAIRS)
    r1, c1 = rows[first], columns[first]
    if same_row:
        r2, c2 = r1, rng.integers(0, known.shape[1], PAIRS)
    else:
        second = rng.integers(0, len(rows), PAIRS)
        r2, c2 = rows[second], columns[second]
    a, b = known[r1, c1].astype(float), known[r2, c2].astype(float)
    keep = (b > 0) & (np.abs(a - b) > MIN_GAP * np.minimum(a, b))
    first_nearer = (a < b)[keep]
    model = nearness[r1, c1][keep] - nearness[r2, c2][keep]
    height = (r1 - r2)[keep]
    correct = lambda signal: int(np.sum(np.where(first_nearer, signal > 0, signal < 0)))  # noqa: E731 - an equal value is wrong
    return int(keep.sum()), correct(model), correct(height)


def main() -> None:
    os.environ["CUDA_VISIBLE_DEVICES"] = "-1"
    from atlas_depth_anything_v1 import DEFAULT_SNAPSHOT, run

    folder, depth_folder, output = (Path(arg) for arg in sys.argv[1:4])
    depth_folder.mkdir()  # Fails if it exists, so earlier depth is never overwritten.
    sidecar = json.loads((folder / "transforms.json").read_text(encoding="utf-8"))
    rows, totals, model = [], {"anyPair": np.zeros(3, int), "sameRow": np.zeros(3, int)}, None
    for index, frame in enumerate(sidecar["frames"]):
        out = depth_folder / Path(frame["file_path"]).stem
        receipt = run(folder / frame["file_path"], out, DEFAULT_SNAPSHOT)
        if receipt["runtime"]["device"] != "cpu" or receipt["input"]["sha256"] != f"sha256:{frame['sha256']}":
            raise SystemExit(f"DEPTH_INPUT_OR_DEVICE_MISMATCH:{frame['file_path']}")
        model = receipt["model"]
        known = np.asarray(Image.open(folder / frame["depth_file_path"]))
        nearness = np.load(out / "depth.npy")
        if known.shape != nearness.shape:
            raise SystemExit(f"DEPTH_SIZE_MISMATCH:{frame['file_path']}")
        row = {"file": frame["file_path"]}
        for name, same_row in (("anyPair", False), ("sameRow", True)):
            counts = ordering(known, nearness, index, same_row)
            totals[name] += counts
            row[name] = {"pairs": counts[0], "agreement": counts[1] / counts[0] if counts[0] else None}
        rows.append(row)
    result = {
        "schema": "atlas.synthetic-depth-order-score.v1", "label": "SYNTHETIC_FIXTURE", "device": "cpu",
        "model": {key: model[key] for key in ("id", "revision", "weightsSha256")}, "csvSha256": sidecar["csvSha256"],
        "minRelativeGap": MIN_GAP, "views": len(rows),
        **{name: {"pairs": int(n), "agreement": ok / n if n else None, "lowerIsNearerBaseline": low / n if n and name == "anyPair" else None,
                  "worstView": min((r for r in rows if r[name]["pairs"]), key=lambda r: r[name]["agreement"], default={"file": None})["file"]}
           for name, (n, ok, low) in totals.items()},
        "perView": rows,
    }
    with output.open("x", encoding="utf-8") as handle:
        json.dump(result, handle, indent=2)
    print(json.dumps({k: v for k, v in result.items() if k != "perView"}, indent=2))


if __name__ == "__main__":
    main()

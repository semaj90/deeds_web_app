"""Keyframe -> inputs for the masked relief builder. Offline; writes only into the given directory.

  detect  <image>                      prints {"width","height","detections":[...]} (YOLOX-Nano, CPU)
  segment <image> <x0,y0,x1,y1> <dir>  writes mask.png (SAM 2) and depth.npy (Depth Anything V2 Small)

Boxes are normalized to [0, 1]. SAM 2 runs in its own venv (SAM2_PYTHON overrides the default).
Results are derivative artifacts, not evidence.
"""
import base64
import json
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
MAX_SIDE = 2048


def load(path: str) -> np.ndarray:
    with Image.open(path) as im:
        if max(im.size) > MAX_SIDE:
            raise SystemExit("KEYFRAME_TOO_LARGE")
        return np.array(im.convert("RGB"))


def detect(image: str) -> None:
    from atlas_yolox_nano_v1 import YoloxNano

    rgb = load(image)
    found = YoloxNano().detect(rgb)
    print(json.dumps({"width": rgb.shape[1], "height": rgb.shape[0], "detections": found}))


def segment(image: str, box: str, out: str) -> None:
    load(image)
    venv = os.environ.get("SAM2_PYTHON") or str(Path.home() / ".venvs" / "sam2-tiny" / "Scripts" / "python.exe")
    request = {
        "imagePath": str(Path(image).resolve()),
        "bboxNormalized": [float(v) for v in box.split(",")],
        "config": "configs/sam2.1/sam2.1_hiera_t.yaml",
        "checkpoint": str(ROOT / "models" / "sam2" / "sam2.1_hiera_tiny.pt"),
    }
    sam = subprocess.run(
        [venv, str(ROOT / "python" / "atlas_sam2_silhouette_runner_v1.py")],
        input=json.dumps(request), capture_output=True, text=True, timeout=150,
    )
    if sam.returncode:
        raise SystemExit("SAM2_FAILED " + sam.stderr[-400:])
    result = json.loads(sam.stdout)
    Path(out, "mask.png").write_bytes(base64.b64decode(result["maskPngBase64"]))
    depth = subprocess.run(
        [sys.executable, str(ROOT / "python" / "atlas_depth_anything_v1.py"), "--image", image, "--out-dir", str(Path(out, "depth"))],
        capture_output=True, text=True, timeout=150,
    )
    if depth.returncode:
        raise SystemExit("DEPTH_FAILED " + depth.stderr[-400:])
    os.replace(Path(out, "depth", "depth.npy"), Path(out, "depth.npy"))
    print(json.dumps({"iouScore": result["iouScore"], "device": result["device"]}))


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "detect":
        detect(sys.argv[2])
    elif len(sys.argv) == 5 and sys.argv[1] == "segment":
        segment(*sys.argv[2:])
    else:
        raise SystemExit(__doc__)

"""Stage pre-redacted image and occlusion layers for the local Gemini demo."""

import hashlib
import json
import sys
from pathlib import Path

import av
import cv2
import numpy as np

WORK = Path(__file__).resolve().parents[2] / ".tmp/toon-keyframes/08ae3f97/privacy-avatar-v1"
SOURCE_SHA256 = "8b3ec68b9958082dffe44d88df31a7d695cc054684cdd0938265a3ac78229bad"
COVER_BGR = np.array([44, 34, 27], np.uint8)
LABEL = "SYNTHETIC CLIP  |  AVATAR PRIVACY PREVIEW"


def read_image(path, mode):
    image = cv2.imread(str(path), mode)
    if image is None:
        raise OSError(f"Could not read {path}")
    return image


def save_image(path, image, options=()):
    if not cv2.imwrite(str(path), image, list(options)):
        raise OSError(f"Could not write {path}")


def stage(source_path):
    with source_path.open("rb") as file:
        if hashlib.file_digest(file, "sha256").hexdigest() != SOURCE_SHA256:
            raise ValueError("The source must match the frozen Gemini clip and its masks")

    data = json.loads((WORK / "avatar-track.json").read_text())
    if len(data["frames"]) != 192:
        raise ValueError("Expected all 192 tracked frames")
    output = WORK / "viewer"
    output.mkdir(exist_ok=True)
    count = 0

    with av.open(str(source_path)) as source:
        for i, frame in enumerate(source.decode(video=0)):
            row = data["frames"][i]
            if frame.pts != row["pts"]:
                raise ValueError(f"Source timestamp changed at frame {i}")
            canvas = frame.to_ndarray(format="bgr24")
            filename = f"{i:03}.png"
            cover = read_image(WORK / "covers" / filename, cv2.IMREAD_GRAYSCALE) > 0
            original_mask = read_image(WORK.parent / "relief-v1/masks" / filename, cv2.IMREAD_GRAYSCALE) > 0
            depth = read_image(WORK / "occluders" / filename, cv2.IMREAD_GRAYSCALE)
            if not np.all(cover[original_mask]) or np.any(depth[cover]):
                raise ValueError(f"Incomplete cover or conflicting depth at frame {i}")
            for color, thickness in [((23, 26, 33), 4), ((245, 245, 245), 1)]:
                cv2.putText(canvas, LABEL, (20, 32), cv2.FONT_HERSHEY_SIMPLEX, 0.63, color, thickness, cv2.LINE_AA)
            canvas[cover] = COVER_BGR
            avatar = read_image(WORK / "avatar-frames" / filename, cv2.IMREAD_UNCHANGED)
            interior = cv2.distanceTransform((cover & (avatar[:, :, 3] == 0)).astype(np.uint8), cv2.DIST_L2, 5)
            y, x = np.unravel_index(np.argmax(interior), interior.shape)
            if interior[y, x] < 5:
                raise ValueError(f"No interior cover sample available at frame {i}")

            plate = output / f"plate-{i:03}.jpg"
            save_image(plate, canvas, (cv2.IMWRITE_JPEG_QUALITY, 93))
            occluder = np.zeros((*depth.shape, 4), np.uint8)
            occluder[:, :, 3] = depth
            save_image(output / f"depth-{i:03}.png", occluder)
            pixel = read_image(plate, cv2.IMREAD_COLOR)[y, x].astype(np.int16)
            if np.max(np.abs(pixel - COVER_BGR)) > 6:
                raise ValueError(f"Compressed cover sample differs at frame {i}")
            row["coverCheck"] = [int(x), int(y)]
            count += 1
    if count != len(data["frames"]):
        raise ValueError(f"Expected 192 source frames, staged {count}")
    (output / "manifest.json").write_text(json.dumps(data, separators=(",", ":")))
    print(f"Verified {count} covered plates and depth layers")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: stage-gemini-privacy-viewer-v1.py <Gemini source MP4>")
    stage(Path(sys.argv[1]))

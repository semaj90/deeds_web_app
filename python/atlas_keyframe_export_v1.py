"""Keyframe export and background extraction. Local files only; no database.

- export_frame: writes PNG (lossless) and/or JPEG (lossy) with SHA-256 and dimensions in a sidecar.
- background_plate: removes object masks (SAM 2) and inpaints them (OpenCV Telea) to give a
  background image, and cut_out: RGBA crops of each object from its mask. Masks are derivative.
- fill_from_frames: the same background taken from other frames of a still camera, with the source
  frame of every pixel. Derivative: a borrowed or guessed pixel was not seen in the target frame.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image


def _sha(path: Path) -> str:
    return "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest()


def export_frame(rgb: np.ndarray, out_base: Path, formats=("png", "jpeg"), jpeg_quality: int = 92) -> dict:
    if rgb.ndim != 3 or rgb.shape[2] != 3 or rgb.dtype != np.uint8:
        raise ValueError("RGB_U8_HWC_REQUIRED")
    out_base.parent.mkdir(parents=True, exist_ok=True)
    img = Image.fromarray(rgb)
    files = {}
    for fmt in formats:
        if fmt == "png":
            p = out_base.with_suffix(".png")
            img.save(p, format="PNG", optimize=True)
        elif fmt == "jpeg":
            p = out_base.with_suffix(".jpg")
            img.save(p, format="JPEG", quality=jpeg_quality, optimize=True)
        else:
            raise ValueError("FORMAT_UNKNOWN")
        files[fmt] = {"path": str(p), "sha256": _sha(p), "bytes": p.stat().st_size}
    sidecar = {"width": int(rgb.shape[1]), "height": int(rgb.shape[0]), "files": files,
               "note": "derivative export; original evidence bytes are unchanged"}
    out_base.with_suffix(".export.json").write_text(json.dumps(sidecar, indent=2), encoding="utf-8")
    return sidecar


def background_plate(rgb: np.ndarray, masks: list[np.ndarray], dilate_px: int = 5, radius: int = 5) -> np.ndarray:
    """Inpaint the union of all object masks (dilated) to produce a background-only image."""
    import cv2

    if rgb.ndim != 3 or rgb.dtype != np.uint8:
        raise ValueError("RGB_U8_HWC_REQUIRED")
    union = np.zeros(rgb.shape[:2], np.uint8)
    for m in masks:
        if m.shape != rgb.shape[:2]:
            raise ValueError("MASK_SIZE_MISMATCH")
        union |= (m > 0).astype(np.uint8)
    if union.sum() == 0:
        return rgb.copy()
    if dilate_px > 0:
        union = cv2.dilate(union, np.ones((2 * dilate_px + 1, 2 * dilate_px + 1), np.uint8))
    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    out = cv2.inpaint(bgr, union * 255, radius, cv2.INPAINT_TELEA)
    return cv2.cvtColor(out, cv2.COLOR_BGR2RGB)


GUESSED = -1  # source value: no accepted frame showed this pixel, so it was inpainted
MOVED_DIFFERENCE = 25  # a pixel differs when any channel is further than this from the target frame
MOVED_SHARE = 0.02  # reject a frame when more than this share of the pixels both frames show differ


def fill_from_frames(frames: list[np.ndarray], masks: list[np.ndarray], target: int,
                     dilate_px: int = 3, radius: int = 5) -> tuple[np.ndarray, np.ndarray, list[int]]:
    """Background behind the objects in frames[target], borrowed from other frames of a still camera.

    masks[i] must cover every moving object in frames[i]; an unmasked one can be borrowed as background.
    Returns (plate, source, rejected). source[y, x] is the index of the frame the pixel came from
    (target where it was visible there), or GUESSED. A borrowed pixel is one real frame's value, the one
    nearest the median, never a blend. rejected lists frames where the camera or lighting seemed to change;
    nothing is borrowed from them. The test measures how much changed, not why, and a shift over a
    featureless area cannot be detected.
    """
    import cv2

    if len(frames) != len(masks) or not 0 <= target < len(frames):
        raise ValueError("FRAMES_MASKS_TARGET_MISMATCH")
    size = frames[target].shape[:2]
    for rgb, mask in zip(frames, masks):
        if rgb.shape != (*size, 3) or rgb.dtype != np.uint8:
            raise ValueError("RGB_U8_HWC_REQUIRED")
        if mask.shape != size:
            raise ValueError("MASK_SIZE_MISMATCH")
    covered = [(m > 0).astype(np.uint8) for m in masks]
    if dilate_px > 0:
        kernel = np.ones((2 * dilate_px + 1, 2 * dilate_px + 1), np.uint8)
        covered = [cv2.dilate(m, kernel) for m in covered]
    covered = [m > 0 for m in covered]

    base = frames[target]
    hidden = covered[target]
    accepted, rejected = [], []
    for i, rgb in enumerate(frames):
        if i == target:
            continue
        both = ~(hidden | covered[i])
        changed = cv2.absdiff(rgb, base).max(axis=2) > MOVED_DIFFERENCE
        (accepted if both.any() and changed[both].mean() <= MOVED_SHARE else rejected).append(i)

    plate = base.copy()
    source = np.full(size, target, np.int16)
    source[hidden] = GUESSED
    ys, xs = np.nonzero(hidden)
    if accepted and ys.size:
        values = np.stack([frames[i][ys, xs] for i in accepted]).astype(np.float32)
        visible = np.stack([~covered[i][ys, xs] for i in accepted])
        seen = visible.any(axis=0)
        values, visible, ys, xs = values[:, seen], visible[:, seen], ys[seen], xs[seen]
        median = np.ma.median(np.ma.array(values, mask=np.repeat(~visible[:, :, None], 3, axis=2)), axis=0)
        distance = np.abs(values - median.filled(0)).sum(axis=2)
        distance[~visible] = np.inf
        best = distance.argmin(axis=0)
        plate[ys, xs] = values[best, np.arange(ys.size)].astype(np.uint8)
        source[ys, xs] = np.asarray(accepted, np.int16)[best]
    guessed = source == GUESSED
    if guessed.any():
        plate = background_plate(plate, [guessed.astype(np.uint8)], dilate_px=0, radius=radius)
    return plate, source, rejected


def cut_out(rgb: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """RGBA crop of one object, tightly bounded by its mask, with the mask as alpha."""
    ys, xs = np.nonzero(mask)
    if xs.size == 0:
        raise ValueError("EMPTY_MASK")
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    crop = rgb[y0:y1, x0:x1]
    alpha = (mask[y0:y1, x0:x1] > 0).astype(np.uint8) * 255
    return np.dstack([crop, alpha])

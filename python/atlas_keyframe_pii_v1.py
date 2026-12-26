"""Modular PII redaction for keyframes and aligned transcript rows. Pure logic plus numpy; no model
or service calls, no database.

Runs after atlas_keyframe_analysis_v1 / atlas_transcript_keyframe_align_v1. Two parts:
- pixels: region providers propose boxes to black out. Add a provider to extend it.
- text:   regex PII in OCR words and transcript text is replaced before anything is shared.

Limits (read before relying on it):
- The YOLOX model is COCO. It has no face or licence plate class, so whole person and vehicle boxes
  are filled. A person or vehicle the detector misses stays visible.
- OCR misses text. Regexes do not find names or street addresses.
So every result is NEEDS_HUMAN_REVIEW. The original frame is evidence and is never modified.
"""
from __future__ import annotations

import copy
import re

import numpy as np

SCHEMA = "atlas-keyframe-pii.v1"
OCR_UPSCALE = 3  # must equal atlas_keyframe_analysis_v1.OCR_UPSCALE (checked by the test)

VEHICLE_CLASSES = {"car", "truck", "bus", "motorcycle", "train", "boat"}
SCREEN_CLASSES = {"tv", "laptop", "cell_phone", "book"}

PATTERNS = (
    ("ssn", re.compile(r"\b\d{3}-\d{2}-\d{4}\b")),
    ("card", re.compile(r"\b(?:\d{4}[-\s]?){3}\d{4}\b")),
    ("email", re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")),
    ("phone", re.compile(r"(?:\(\d{3}\)\s?|\b\d{3}[-.])\d{3}[-.]?\d{4}\b")),
    ("account", re.compile(r"\b(?:account|acct|a/c)\s*#?\s*\d{8,17}\b", re.IGNORECASE)),
)


def find_text_pii(text: str) -> list[tuple[int, int, str]]:
    return sorted((m.start(), m.end(), kind) for kind, rx in PATTERNS for m in rx.finditer(text))


def scrub_text(text: str) -> str:
    out, pos = [], 0
    for start, end, kind in find_text_pii(text):
        if start >= pos:
            out.append(text[pos:start] + f"[{kind.upper()}]")
        pos = max(pos, end)
    return "".join(out) + text[pos:]


def pii_word_indexes(words: list[dict]) -> dict[int, str]:
    """Match over the joined line so a value split across words (for example a phone) is found."""
    spans, cursor = [], 0
    for w in words:
        spans.append((cursor, cursor + len(w["text"])))
        cursor += len(w["text"]) + 1
    hits = find_text_pii(" ".join(w["text"] for w in words))
    return {i: kind for start, end, kind in hits for i, (a, b) in enumerate(spans) if a < end and b > start}


def _word_region(word: dict, kind: str, origin=(0, 0)) -> dict:
    x, y, w, h = (v / OCR_UPSCALE for v in word["bboxXYWH"])
    ox, oy = origin
    return {"kind": f"text_{kind}", "bboxXYXY": [ox + x, oy + y, ox + x + w, oy + y + h], "source": "ocr"}


def _ocr_sets(frame: dict):
    """Yield (ocr dict, crop origin). Box OCR coordinates are relative to the crop."""
    yield frame.get("fullFrameOcr", {}), (0, 0)
    for box in frame.get("boxes", []):
        yield box.get("ocr", {}), (max(0, int(box["bboxXYXY"][0])), max(0, int(box["bboxXYXY"][1])))


def person_regions(frame: dict) -> list[dict]:
    return [{"kind": "person", "bboxXYXY": list(b["bboxXYXY"]), "source": "yolox"}
            for b in frame.get("detections", frame.get("boxes", [])) if b["classLabel"] == "person"]


def vehicle_regions(frame: dict) -> list[dict]:
    return [{"kind": "vehicle", "bboxXYXY": list(b["bboxXYXY"]), "source": "yolox"}
            for b in frame.get("detections", frame.get("boxes", [])) if b["classLabel"] in VEHICLE_CLASSES]


def screen_regions(frame: dict) -> list[dict]:
    return [{"kind": "screen_or_document", "bboxXYXY": list(b["bboxXYXY"]), "source": "yolox"}
            for b in frame.get("detections", frame.get("boxes", [])) if b["classLabel"] in SCREEN_CLASSES]


def ocr_text_regions(frame: dict) -> list[dict]:
    regions = []
    for ocr, origin in _ocr_sets(frame):
        for reading in ("raw", "enhanced"):
            words = ocr.get(reading) or []
            regions += [_word_region(words[i], kind, origin) for i, kind in pii_word_indexes(words).items()]
    return regions


PROVIDERS = {
    "person": person_regions,
    "vehicle": vehicle_regions,
    "screen": screen_regions,
    "ocr_text": ocr_text_regions,
}


def find_regions(frame: dict, providers=tuple(PROVIDERS), extra_regions=()) -> list[dict]:
    """extra_regions: boxes from a reviewer or another detector (for example a future face model).

    Pass the full YOLOX list as frame['detections']: analysis keeps only the top `max_boxes` boxes.
    """
    unknown = [p for p in providers if p not in PROVIDERS]
    if unknown:
        raise ValueError(f"UNKNOWN_PII_PROVIDER:{unknown}")
    return [r for p in providers for r in PROVIDERS[p](frame)] + [dict(r) for r in extra_regions]


def redact(rgb: np.ndarray, regions: list[dict], pad_fraction: float = 0.05) -> np.ndarray:
    """Return a copy with each region filled solid black (not blur, which can be reversed)."""
    if rgb.ndim != 3 or rgb.shape[2] != 3 or rgb.dtype != np.uint8:
        raise ValueError("RGB_U8_HWC_REQUIRED")
    out = rgb.copy()
    h, w = rgb.shape[:2]
    for r in regions:
        x0, y0, x1, y1 = r["bboxXYXY"]
        px, py = (x1 - x0) * pad_fraction, (y1 - y0) * pad_fraction
        ix0, iy0 = max(0, int(np.floor(x0 - px))), max(0, int(np.floor(y0 - py)))
        ix1, iy1 = min(w, int(np.ceil(x1 + px))), min(h, int(np.ceil(y1 + py)))
        out[iy0:iy1, ix0:ix1] = 0
    return out


def scrub_frame(frame: dict) -> dict:
    """Copy of an analysis frame with PII OCR words replaced."""
    out = copy.deepcopy(frame)
    for ocr, _ in _ocr_sets(out):
        for reading in ("raw", "enhanced"):
            words = ocr.get(reading) or []
            for i, kind in pii_word_indexes(words).items():
                words[i]["text"] = f"[{kind.upper()}]"
    return out


def scrub_aligned(rows: list[dict]) -> list[dict]:
    """Copy of atlas_transcript_keyframe_align_v1.align() output with text scrubbed."""
    out = copy.deepcopy(rows)
    for row in out:
        row["transcriptText"] = scrub_text(row["transcriptText"])
        for kf in row["keyframes"]:
            kf["onScreenText"] = scrub_text(kf["onScreenText"])
    return out


def redact_frame(rgb: np.ndarray, frame: dict, **kwargs) -> tuple[np.ndarray, dict]:
    providers = kwargs.pop("providers", tuple(PROVIDERS))
    regions = find_regions(frame, providers, kwargs.pop("extra_regions", ()))
    receipt = {
        "schema": SCHEMA,
        "framePtsMs": frame.get("framePtsMs"),
        "providers": list(providers),
        "detectionList": "FULL" if "detections" in frame else "TOP_BOXES_ONLY",
        "regions": regions,  # boxes and kinds only; matched values are never recorded
        "status": "NEEDS_HUMAN_REVIEW",
        "derivative": True,
    }
    return redact(rgb, regions, **kwargs), receipt

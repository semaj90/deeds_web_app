"""Optional keyframes and on-screen text for one video. Off unless run; files only.

Only the video's own keyframes are decoded, and near-duplicates are dropped with the
selector in python/atlas_keyframe_select_v1.py. Text is read from the original frame.
Unsure boxes shorter than 20 px are cropped, enlarged in memory and read again; the
enlarged crop is never saved. Output is PROPOSAL_ONLY.

Usage: py -3.13 -X utf8 scripts/atlas/video_keyframe_ocr_v1.py --video <file> --out <folder> \
         [--engine rapidocr|tesseract] [--save-frames] [--max-keyframes 200] [--second-pass]
"""
import argparse
import importlib.metadata
import importlib.util
import json
import sys
import time
from pathlib import Path

import av
import numpy as np

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "python"))
from atlas_keyframe_select_v1 import Sample, dhash, select_keyframes, sha256_file, sharpness_proxy  # noqa: E402

SMALL_TEXT_PX = 20
ENLARGE = 3
REREAD_BELOW = 0.85  # confident small boxes are not read a second time
LOW_CONFIDENCE = 0.9  # second pass: only frames with text whose middle line score is below this
ADD_MIN_SCORE = 0.8
TESSERACT_EXE = Path(r"C:\Program Files\Tesseract-OCR\tesseract.exe")


def decode_keyframes(path: Path):
    """Yield (pts_ms, frame) for the stream's keyframes only."""
    with av.open(str(path)) as container:
        stream = container.streams.video[0]
        # Skip at the packet level: the VP9 decoder ignores skip_frame="NONKEY".
        for packet in container.demux(stream):
            if packet.size and not packet.is_keyframe:
                continue
            for frame in packet.decode():
                if frame.time is not None:
                    yield int(round(frame.time * 1000)), frame


def sample_keyframes(path: Path) -> list:
    samples = []
    for pts_ms, frame in decode_keyframes(path):
        small = {size: frame.reformat(width=size[0], height=size[1], format="gray").to_ndarray()
                 for size in ((64, 64), (9, 8), (256, 256))}
        samples.append(Sample(index=len(samples), pts_ms=pts_ms, gray64=small[(64, 64)],
                              sharp=sharpness_proxy(small[(256, 256)]), dhash=dhash(small[(9, 8)])))
    return samples


def box_height(box) -> float:
    ys = [point[1] for point in box]
    return float(max(ys) - min(ys))


def reread_small_text(image: np.ndarray, lines: list, recognise) -> int:
    """Enlarge each small unsure box, read it again, keep the better reading. Returns how many changed."""
    from PIL import Image

    changed = 0
    for line in lines:
        if box_height(line["box"]) >= SMALL_TEXT_PX or line["score"] >= REREAD_BELOW:
            continue
        xs, ys = [p[0] for p in line["box"]], [p[1] for p in line["box"]]
        left, top = max(0, int(min(xs)) - 2), max(0, int(min(ys)) - 2)
        right, bottom = min(image.shape[1], int(max(xs)) + 3), min(image.shape[0], int(max(ys)) + 3)
        if right - left < 2 or bottom - top < 2:
            continue
        crop = Image.fromarray(image[top:bottom, left:right])
        crop = crop.resize((crop.width * ENLARGE, crop.height * ENLARGE), Image.Resampling.LANCZOS)
        text, score = recognise(np.asarray(crop))
        if text and score > line["score"]:
            line.update(text=text, score=round(score, 4), reread=True)
            changed += 1
    return changed


def invert_stretch(image: np.ndarray) -> np.ndarray:
    """A dark-theme frame as dark text on light, through one 256-entry table. The frame is not changed."""
    table = 255.0 - np.arange(256)
    low, high = np.percentile(255 - image, (2, 98))
    if high - low >= 1:
        table = np.clip((table - low) * 255.0 / (high - low), 0, 255)
    return table.astype(np.uint8)[image]


def needs_second_pass(lines: list) -> bool:
    return bool(lines) and float(np.median([line["score"] for line in lines])) < LOW_CONFIDENCE


def overlap(a: list, b: list) -> float:
    """Intersection over union of the upright rectangles around two boxes."""
    (ax0, ay0), (ax1, ay1) = np.min(a, axis=0), np.max(a, axis=0)
    (bx0, by0), (bx1, by1) = np.min(b, axis=0), np.max(b, axis=0)
    inter = max(0, min(ax1, bx1) - max(ax0, bx0)) * max(0, min(ay1, by1) - max(ay0, by0))
    union = (ax1 - ax0) * (ay1 - ay0) + (bx1 - bx0) * (by1 - by0) - inter
    return float(inter / union) if union else 0.0


def merge_passes(first: list, second: list) -> list:
    """Same place: keep the higher score. New place: add it only if the engine is fairly sure."""
    merged = [dict(line, ocrPass=1) for line in first]
    for line in second:
        overlaps = [overlap(kept["box"], line["box"]) for kept in merged]
        best = int(np.argmax(overlaps)) if overlaps else -1
        if best >= 0 and overlaps[best] >= 0.5:
            if line["score"] > merged[best]["score"]:
                merged[best] = dict(line, ocrPass=2)
        elif line["score"] >= ADD_MIN_SCORE:
            merged.append(dict(line, ocrPass=2))
    return merged


class RapidEngine:
    name = "rapidocr"

    def __init__(self):
        from rapidocr import RapidOCR

        self.version = importlib.metadata.version("rapidocr")
        if importlib.util.find_spec("openvino"):  # same text, faster on this CPU
            from rapidocr import EngineType

            self.ocr = RapidOCR(params={f"{part}.engine_type": EngineType.OPENVINO
                                        for part in ("Det", "Cls", "Rec")})
            self.version += "+openvino"
        else:
            self.ocr = RapidOCR()

    def read(self, image: np.ndarray) -> list:
        # RapidOCR remembers these switches between calls, so set them every time.
        # No 180-degree check: screen recordings are upright, and it garbled long upright lines.
        result = self.ocr(image, use_det=True, use_cls=False, use_rec=True)
        if getattr(result, "boxes", None) is None:  # no text found
            return []
        return [{"text": text, "score": round(float(score), 4), "box": [[int(x), int(y)] for x, y in box]}
                for box, text, score in zip(result.boxes, result.txts, result.scores)]

    def recognise(self, crop: np.ndarray) -> tuple:
        result = self.ocr(crop, use_det=False, use_cls=False, use_rec=True)
        if not result.txts:
            return "", 0.0
        return result.txts[0], float(result.scores[0])


class TesseractEngine:
    name = "tesseract"

    def __init__(self):
        import pytesseract

        if TESSERACT_EXE.is_file():
            pytesseract.pytesseract.tesseract_cmd = str(TESSERACT_EXE)
        self.tesseract = pytesseract
        self.version = str(pytesseract.get_tesseract_version())

    def read(self, image: np.ndarray, config: str = "") -> list:
        data = self.tesseract.image_to_data(image[:, :, ::-1], config=config,
                                            output_type=self.tesseract.Output.DICT)
        rows: dict = {}
        for i, word in enumerate(data["text"]):
            if word.strip() and float(data["conf"][i]) >= 0:
                key = (data["block_num"][i], data["par_num"][i], data["line_num"][i])
                rows.setdefault(key, []).append(i)
        lines = []
        for indexes in rows.values():
            left = min(data["left"][i] for i in indexes)
            top = min(data["top"][i] for i in indexes)
            right = max(data["left"][i] + data["width"][i] for i in indexes)
            bottom = max(data["top"][i] + data["height"][i] for i in indexes)
            lines.append({
                "text": " ".join(data["text"][i] for i in indexes),
                "score": round(sum(float(data["conf"][i]) for i in indexes) / len(indexes) / 100, 4),
                "box": [[left, top], [right, top], [right, bottom], [left, bottom]],
            })
        return lines

    def recognise(self, crop: np.ndarray) -> tuple:
        lines = self.read(crop, config="--psm 7")
        return (lines[0]["text"], lines[0]["score"]) if lines else ("", 0.0)


class NoText:
    """For keeping keyframe images without reading them."""

    name = "none"
    version = "0"

    def read(self, image: np.ndarray) -> list:
        return []

    def recognise(self, crop: np.ndarray) -> tuple:
        return "", 0.0


ENGINES = {"rapidocr": RapidEngine, "tesseract": TesseractEngine, "none": NoText}


def update_index(out: Path, sha: str, video: Path) -> None:
    """out/index.jsonl: which title and file each checksum-named output belongs to."""
    target = out / "index.jsonl"
    rows = {}
    if target.exists():
        rows = {r["videoSha256"]: r for r in map(json.loads, target.read_text("utf-8").splitlines())}
    rows[sha] = {"name": sha[7:19], "title": video.stem, "video": video.as_posix(), "videoSha256": sha}
    partial = target.with_suffix(".partial")
    partial.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows.values()),
                       "utf-8", newline="\n")
    partial.replace(target)


def run(video: Path, out: Path, engine, save_frames: bool = False, max_keyframes: int = 200,
        second_pass: bool = False) -> dict:
    started = time.perf_counter()
    samples = sample_keyframes(video)
    wanted = {k.pts_ms for k in select_keyframes(samples, max_keyframes=max_keyframes)}
    sha = sha256_file(video)
    stem = sha[7:19]
    out.mkdir(parents=True, exist_ok=True)
    frame_dir = out / stem
    if save_frames:
        frame_dir.mkdir(exist_ok=True)
    target = out / f"{stem}.ocr.jsonl"
    partial = target.with_suffix(".partial")
    lines_total, reread, image_bytes, second_frames = 0, 0, 0, 0
    with partial.open("w", encoding="utf-8", newline="\n") as handle:
        for pts_ms, frame in decode_keyframes(video):
            if pts_ms not in wanted:
                continue
            image = frame.to_ndarray(format="bgr24")
            lines = engine.read(image)
            reread += reread_small_text(image, lines, engine.recognise)
            if second_pass and engine.name != "none" and needs_second_pass(lines):
                copy = invert_stretch(image)
                again = engine.read(copy)
                reread_small_text(copy, again, engine.recognise)
                lines = merge_passes(lines, again)
                second_frames += 1
            lines_total += len(lines)
            row = {"schemaVersion": "atlas.video-keyframe-ocr.v1", "videoSha256": sha, "ptsMs": pts_ms,
                   "width": frame.width, "height": frame.height, "engine": engine.name,
                   "engineVersion": engine.version, "lines": lines,
                   "classificationStatus": "PROPOSAL_ONLY", "canonicalAuthority": False}
            if save_frames:
                path = frame_dir / f"{pts_ms:010d}.webp"
                frame.to_image().save(path, "WEBP", quality=80)
                row["image"] = f"{stem}/{path.name}"
                image_bytes += path.stat().st_size
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")
    partial.replace(target)
    update_index(out, sha, video)
    return {"videoSha256": sha, "engine": engine.name, "engineVersion": engine.version,
            "keyframesDecoded": len(samples), "framesRead": len(wanted), "lines": lines_total,
            "smallBoxesImproved": reread, "secondPassFrames": second_frames, "imageBytes": image_bytes,
            "wallSeconds": round(time.perf_counter() - started, 1), "output": str(target)}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--video", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--engine", choices=sorted(ENGINES), default="rapidocr")
    parser.add_argument("--save-frames", action="store_true")
    parser.add_argument("--max-keyframes", type=int, default=200)
    parser.add_argument("--second-pass", action="store_true",
                        help="also read an inverted copy of frames whose text was read with low confidence")
    args = parser.parse_args()
    summary = run(args.video, args.out, ENGINES[args.engine](), args.save_frames, args.max_keyframes,
                  args.second_pass)
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Transcribe cataloged videos into timestamped ACE-style packets. Files only.

Uses the cached faster-whisper model (no download) and decodes through PyAV, so no
ffmpeg binary is needed. No database, no embeddings. Output is PROPOSAL_ONLY.

Usage: py -3.13 -X utf8 scripts/atlas/video_transcript_packet_v1.py \
         --root <folder> --catalog <catalog.jsonl> --out <folder> \
         (--video <relativePath> ... | --library <folder> ... | --all) \
         [--device cuda] [--limit N] [--overwrite]

One model load serves every selected video. A video that already has a packet file
in --out is skipped, so a stopped run resumes where it left off. Each attempt is
appended to <out>/run-log.jsonl.
"""
import argparse
import hashlib
import importlib.util
import json
import os
import sys
import time
from pathlib import Path
from typing import Callable, Iterator

import av
import jsonschema
import numpy as np
from faster_whisper import WhisperModel
from faster_whisper.utils import download_model

from video_catalog_v1 import REPO, Rules, sha256_file

PACKET_SCHEMA_PATH = REPO / ".okf" / "schemas" / "video-transcript-packet-v1.schema.json"
TARGET_SECONDS = 60.0
COMPUTE_TYPES = {"cpu": "int8", "cuda": "int8_float16"}
NOT_FOR_BULK = ("generated-clips/", "_duplicates/", "general-media/")
MAX_CONSECUTIVE_FAILURES = 5


def add_cuda_dll_directory() -> None:
    """CTranslate2 needs the CUDA 12 runtime DLLs; the installed torch wheel ships them."""
    spec = importlib.util.find_spec("torch")
    if spec is None or os.name != "nt":
        return
    lib = Path(spec.origin).parent / "lib"
    os.environ["PATH"] = f"{lib}{os.pathsep}{os.environ['PATH']}"
    os.add_dll_directory(str(lib))


def select_entries(entries: list, videos: list, libraries: list, everything: bool) -> list:
    """Named videos, whole library folders, or every entry outside the clip/duplicate folders."""
    by_path = {e["relativePath"]: e for e in entries}
    missing = [v for v in videos if v not in by_path]
    if missing:
        raise SystemExit(f"video is not in the catalog: {missing[0]}")
    selected = [by_path[v] for v in videos]
    prefixes = tuple(name.strip("/") + "/" for name in libraries)
    for entry in entries:
        path = entry["relativePath"]
        in_library = bool(prefixes) and path.startswith(prefixes)
        in_everything = everything and not path.startswith(NOT_FOR_BULK)
        if (in_library or in_everything) and entry not in selected:
            selected.append(entry)
    return selected


def iter_mono_16k_windows(path: Path, window_seconds: float = TARGET_SECONDS) -> Iterator[tuple[float, np.ndarray]]:
    """Yield bounded 16 kHz float32 windows instead of retaining a full decoded track."""
    if not np.isfinite(window_seconds) or window_seconds <= 0:
        raise ValueError("window_seconds must be a positive finite number")

    resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
    target_samples = max(1, int(round(window_seconds * 16000)))
    pending: list[np.ndarray] = []
    pending_samples = 0
    window_start_sample = 0

    with av.open(str(path)) as container:
        frames = container.decode(audio=0)
        for source_frame in frames:
            resampled = resampler.resample(source_frame)
            for frame in resampled:
                samples = np.asarray(frame.to_ndarray(), dtype=np.int16).reshape(-1)
                cursor = 0
                while cursor < samples.size:
                    take = min(target_samples - pending_samples, samples.size - cursor)
                    pending.append(samples[cursor : cursor + take].copy())
                    pending_samples += take
                    cursor += take
                    if pending_samples == target_samples:
                        audio = np.concatenate(pending).astype(np.float32)
                        audio *= 1.0 / 32768.0
                        yield window_start_sample / 16000.0, audio
                        window_start_sample += pending_samples
                        pending.clear()
                        pending_samples = 0

        for frame in resampler.resample(None):
            samples = np.asarray(frame.to_ndarray(), dtype=np.int16).reshape(-1)
            cursor = 0
            while cursor < samples.size:
                take = min(target_samples - pending_samples, samples.size - cursor)
                pending.append(samples[cursor : cursor + take].copy())
                pending_samples += take
                cursor += take
                if pending_samples == target_samples:
                    audio = np.concatenate(pending).astype(np.float32)
                    audio *= 1.0 / 32768.0
                    yield window_start_sample / 16000.0, audio
                    window_start_sample += pending_samples
                    pending.clear()
                    pending_samples = 0

    if pending_samples:
        audio = np.concatenate(pending).astype(np.float32)
        audio *= 1.0 / 32768.0
        yield window_start_sample / 16000.0, audio


def chunk_segments(segments: list, target: float = TARGET_SECONDS) -> list:
    """Group (start, end, text) segments, closing a chunk once it spans `target` seconds."""
    chunks, current = [], []
    for segment in segments:
        current.append(segment)
        if current[-1][1] - current[0][0] >= target:
            chunks.append(current)
            current = []
    if current:
        chunks.append(current)
    return [
        (c[0][0], c[-1][1], " ".join(s[2].strip() for s in c).strip())
        for c in chunks
    ]


def transcribe(
    entry: dict,
    path: Path,
    model,
    asr: dict,
    rules,
    validator,
    on_packet: Callable[[dict], None] | None = None,
    window_seconds: float = TARGET_SECONDS,
) -> tuple[list, float, float, int]:
    """Transcribe bounded windows; callers can stream each packet to disk as it is produced."""
    if sha256_file(path) != entry["videoSha256"]:
        raise ValueError("file bytes changed since the catalog was built")
    sha = entry["videoSha256"]
    packets = []
    audio_seconds = 0.0
    elapsed = 0.0
    packet_count = 0
    title = str(entry.get("title") or Path(entry["relativePath"]).name)
    folder = str(Path(entry["relativePath"]).parent)
    initial_prompt = f"{title} | {folder}"[:240]

    for window_start, audio in iter_mono_16k_windows(path, window_seconds):
        started = time.perf_counter()
        segments, info = model.transcribe(
            audio,
            vad_filter=True,
            condition_on_previous_text=False,
            initial_prompt=initial_prompt,
        )
        spoken = [(float(s.start), float(s.end), str(s.text).strip()) for s in segments if str(s.text).strip()]
        elapsed += time.perf_counter() - started
        audio_seconds += len(audio) / 16000.0
        if not spoken:
            continue

        start_ms = int((window_start + min(s[0] for s in spoken)) * 1000)
        end_ms = int((window_start + max(s[1] for s in spoken)) * 1000)
        text = " ".join(s[2] for s in spoken).strip()
        labels = rules.classify(f"{title}\n{folder}\n{text}")
        packet = {
            "schemaVersion": "atlas.video-transcript-packet.v1",
            "packetId": f"video:{sha[7:19]}:{start_ms}-{end_ms}",
            "videoSha256": sha,
            "title": title,
            "startMs": start_ms,
            "endMs": end_ms,
            "text": text,
            "textSha256": "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest(),
            "transcriptSource": "faster-whisper",
            "asr": {
                **asr,
                "initialPrompt": initial_prompt,
                "language": info.language,
                "languageProbability": round(float(info.language_probability), 4),
            },
            "suggestedLanguages": [row["id"] for row in labels["languages"]],
            "suggestedDomains": [d["groupId"] for d in labels["domains"]],
            "rulesRevision": rules.revision,
            "classificationStatus": "PROPOSAL_ONLY",
            "canonicalAuthority": False,
        }
        validator.validate(packet)
        if on_packet:
            on_packet(packet)
        else:
            packets.append(packet)
        packet_count += 1
    return packets, audio_seconds, elapsed, packet_count


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--catalog", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--video", action="append", default=[])
    parser.add_argument("--library", action="append", default=[])
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--limit", type=int)
    parser.add_argument("--overwrite", action="store_true")
    parser.add_argument("--model", default="base")
    parser.add_argument("--device", choices=sorted(COMPUTE_TYPES), default="cpu")
    parser.add_argument("--cpu-threads", type=int, default=max(1, (os.cpu_count() or 2) // 2))
    parser.add_argument("--window-seconds", type=float, default=TARGET_SECONDS)
    args = parser.parse_args()
    if not (args.video or args.library or args.all):
        parser.error("choose --video, --library or --all")

    entries = [json.loads(line) for line in args.catalog.read_text("utf-8").splitlines() if line]
    selected = select_entries(entries, args.video, args.library, args.all)

    args.out.mkdir(parents=True, exist_ok=True)
    log_path = args.out / "run-log.jsonl"
    pending, seen, already_done = [], set(), 0
    for entry in selected:
        sha = entry["videoSha256"]
        if sha in seen:
            continue
        seen.add(sha)
        if not args.overwrite and (args.out / f"{sha[7:19]}.packets.jsonl").exists():
            already_done += 1
        elif entry.get("hasAudio"):
            pending.append(entry)
    no_audio = len(seen) - already_done - len(pending)
    if args.limit is not None:
        pending = pending[: args.limit]

    if args.device == "cuda":
        add_cuda_dll_directory()
    compute_type = COMPUTE_TYPES[args.device]
    model_dir = download_model(args.model, local_files_only=True)
    started = time.perf_counter()
    if args.cpu_threads < 1 or not np.isfinite(args.window_seconds) or args.window_seconds <= 0:
        parser.error("--cpu-threads and --window-seconds must be positive")
    model = WhisperModel(model_dir, device=args.device, compute_type=compute_type,
                         cpu_threads=args.cpu_threads if args.device == "cpu" else 0) if pending else None
    load_seconds = time.perf_counter() - started
    asr = {
        "model": args.model,
        "modelRevision": Path(model_dir).name,
        "device": args.device,
        "computeType": compute_type,
    }
    rules = Rules()
    validator = jsonschema.Draft202012Validator(json.loads(PACKET_SCHEMA_PATH.read_text("utf-8")))

    done, failed, streak, audio_total, wall_total = 0, 0, 0, 0.0, 0.0
    for number, entry in enumerate(pending, 1):
        row = {"video": entry["relativePath"], "videoSha256": entry["videoSha256"], "device": args.device}
        try:
            target = args.out / f"{entry['videoSha256'][7:19]}.packets.jsonl"
            partial = target.with_suffix(".partial")
            with partial.open("w", encoding="utf-8", newline="\n") as packet_file:
                def write_packet(packet: dict) -> None:
                    packet_file.write(json.dumps(packet, ensure_ascii=False) + "\n")

                _, audio, wall, packet_count = transcribe(
                    entry, args.root / entry["relativePath"], model, asr, rules, validator,
                    on_packet=write_packet, window_seconds=args.window_seconds,
                )
                packet_file.flush()
            os.replace(partial, target)
            done, streak = done + 1, 0
            audio_total += audio
            wall_total += wall
            row.update(status="OK" if packet_count else "NO_SPEECH", packets=packet_count,
                       audioSeconds=round(audio, 1), wallSeconds=round(wall, 1),
                       realtimeFactor=round(audio / wall, 1), output=str(target))
        except Exception as error:
            failed, streak = failed + 1, streak + 1
            row.update(status="FAILED", error=f"{type(error).__name__}: {error}"[:300])
        with log_path.open("a", encoding="utf-8") as log:
            log.write(json.dumps(row, ensure_ascii=False) + "\n")
        print(f"{number}/{len(pending)} " + json.dumps(row, ensure_ascii=False), flush=True)
        if streak >= MAX_CONSECUTIVE_FAILURES:
            print("stopping: too many failures in a row", file=sys.stderr)
            break

    print(json.dumps({
        "selected": len(seen), "alreadyDone": already_done, "noAudio": no_audio,
        "transcribed": done, "failed": failed, "modelLoadSeconds": round(load_seconds, 1),
        "audioSeconds": round(audio_total, 1), "wallSeconds": round(wall_total, 1),
        "realtimeFactor": round(audio_total / wall_total, 1) if wall_total else None,
    }, indent=2))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())

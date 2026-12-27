import hashlib
import wave
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from video_transcript_packet_v1 import iter_mono_16k_windows, transcribe


class FakeRules:
    revision = "sha256:" + "a" * 64

    def classify(self, text):
        return {"languages": [], "domains": []}


class FakeValidator:
    def __init__(self):
        self.rows = []

    def validate(self, value):
        assert value["canonicalAuthority"] is False
        assert value["classificationStatus"] == "PROPOSAL_ONLY"
        self.rows.append(value)


class FakeModel:
    def __init__(self):
        self.calls = []

    def transcribe(self, audio, **kwargs):
        self.calls.append((len(audio), kwargs))
        duration = len(audio) / 16000
        return iter([SimpleNamespace(start=0.1, end=max(0.2, duration - 0.1), text="bounded test audio")]), SimpleNamespace(
            language="en", language_probability=0.99
        )


def write_test_wav(path: Path, seconds: float = 2.5) -> None:
    sample_rate = 16000
    samples = np.zeros(int(sample_rate * seconds), dtype="<i2")
    with wave.open(str(path), "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(sample_rate)
        output.writeframes(samples.tobytes())


def test_audio_decode_yields_bounded_windows(tmp_path):
    source = tmp_path / "synthetic.wav"
    write_test_wav(source, 2.5)

    windows = list(iter_mono_16k_windows(source, window_seconds=1.0))

    assert [round(start, 3) for start, _ in windows] == [0.0, 1.0, 2.0]
    assert [len(audio) for _, audio in windows] == [16000, 16000, 8000]
    assert all(audio.dtype == np.float32 for _, audio in windows)


def test_transcription_streams_proposal_packets_per_window(tmp_path):
    source = tmp_path / "synthetic.wav"
    write_test_wav(source, 2.5)
    video_hash = "sha256:" + hashlib.sha256(source.read_bytes()).hexdigest()
    entry = {"relativePath": "training/svelte/inspector.mp4", "title": "Svelte Inspector", "videoSha256": video_hash}
    model = FakeModel()
    validator = FakeValidator()
    streamed = []

    packets, audio_seconds, wall_seconds, packet_count = transcribe(
        entry,
        source,
        model,
        {"model": "fake", "modelRevision": "fake", "device": "cpu", "computeType": "int8"},
        FakeRules(),
        validator,
        on_packet=streamed.append,
        window_seconds=1.0,
    )

    assert packets == []
    assert packet_count == 3
    assert len(streamed) == len(validator.rows) == len(model.calls) == 3
    assert round(audio_seconds, 3) == 2.5
    assert wall_seconds >= 0
    assert [row["startMs"] for row in streamed] == [100, 1100, 2100]
    assert [row["endMs"] for row in streamed] == [900, 1900, 2400]
    assert all(call[1]["condition_on_previous_text"] is False for call in model.calls)
    assert all("Svelte Inspector" in call[1]["initial_prompt"] for call in model.calls)


def test_transcription_rejects_source_hash_mismatch(tmp_path):
    source = tmp_path / "synthetic.wav"
    write_test_wav(source, 0.2)
    entry = {"relativePath": "training/svelte/inspector.mp4", "title": "Svelte Inspector", "videoSha256": "sha256:" + "0" * 64}

    with pytest.raises(ValueError, match="file bytes changed"):
        transcribe(entry, source, FakeModel(), {}, FakeRules(), FakeValidator())

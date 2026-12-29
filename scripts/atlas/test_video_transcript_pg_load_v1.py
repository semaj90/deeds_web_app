"""Run: py -3.13 -m pytest scripts/atlas/test_video_transcript_pg_load_v1.py -q"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import video_transcript_pg_load_v1 as loader

PACKET = {
    "packetId": "video:0123456789ab:0-60000",
    "videoSha256": "sha256:" + "a" * 64,
    "title": "Indexes",
    "startMs": 0,
    "endMs": 60000,
    "text": "a b-tree",
    "textSha256": "sha256:" + "b" * 64,
    "asr": {"model": "base", "modelRevision": "rev1", "language": "en"},
    "rulesRevision": "rules1",
}


def test_rows_drop_the_checksum_prefix_and_fill_every_column():
    [row] = loader.text_rows([PACKET], "cache", "cache/indexes.mp4", "c" * 64)
    assert set(row) == set(loader.TEXT_COLUMNS)
    assert row["source_sha256"] == "a" * 64
    assert row["text_sha256"] == "b" * 64
    assert row["suggested_domains"] == []


def test_representation_revision_follows_the_model_files():
    assert loader.representation_revision("1" * 64) != loader.representation_revision("2" * 64)


def test_the_table_file_cannot_end_the_callers_transaction():
    statements = [line.split("--")[0].strip().upper() for line in loader.DDL_PATH.read_text("utf-8").splitlines()]
    assert not [s for s in statements if s.startswith(("COMMIT", "BEGIN", "ROLLBACK", "END;"))]

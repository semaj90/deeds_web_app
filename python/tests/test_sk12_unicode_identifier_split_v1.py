"""SK-12: Cross-language Unicode identifier splitting parity test against shared fixtures."""
from __future__ import annotations

import json
from pathlib import Path

from python.atlas_graph_runtime.chunk_sort_key_helpers_v1 import (
    code_identifier_tokens_unicode_v1,
)

FIXTURE_PATH = (
    Path(__file__).resolve().parents[2]
    / "scripts"
    / "atlas"
    / "fixtures"
    / "sk12-unicode-identifier-fixtures-v1.json"
)


def test_sk12_python_unicode_identifier_splitter_matches_shared_fixtures():
    fixture = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    for row in fixture["cases"]:
        got = code_identifier_tokens_unicode_v1(row["input"])
        assert got == row["expected"], f"Mismatch for {row['input']!r}: {got!r} != {row['expected']!r}"

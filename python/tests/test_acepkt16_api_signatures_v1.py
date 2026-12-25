from __future__ import annotations

import importlib.util
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / "scripts" / "atlas" / "audit-acepkt16-api-signatures-v1.py"


def _load_mod():
    spec = importlib.util.spec_from_file_location("audit_acepkt16_api_signatures_v1", SCRIPT_PATH)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_acepkt16_row_classification_separates_matching_vs_stale_revisions() -> None:
    mod = _load_mod()
    matched = mod.classify_symbol_version_row_v1(
        {
            "source_revision": "abc123",
            "parameter_names": ["x", "y"],
            "parameter_types": ["number", "string"],
            "return_types": ["Promise<void>"],
            "signature_normalized": "(x: number, y: string) => Promise<void>",
        },
        "sha256:abc123",
    )
    assert matched["revMatchesDisk"] is True
    assert matched["hasFullApiSignature"] is True

    stale = mod.classify_symbol_version_row_v1(
        {
            "source_revision": "sha256:old",
            "parameter_names": [],
            "parameter_types": None,
            "return_types": None,
            "signature_normalized": "",
        },
        "sha256:new",
    )
    assert stale["revMatchesDisk"] is False
    assert stale["hasAnySignatureField"] is False

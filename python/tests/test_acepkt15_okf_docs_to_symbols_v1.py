from __future__ import annotations

import hashlib
import importlib.util
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / "scripts" / "atlas" / "align-acepkt15-okf-docs-to-symbols-v1.py"


def _load_mod():
    spec = importlib.util.spec_from_file_location("align_acepkt15_okf_docs_to_symbols_v1", SCRIPT_PATH)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_acepkt15_span_verification_and_proposal_only_symbol_matching() -> None:
    mod = _load_mod()
    text = "Call alignSymbols and verifyAcePacketV3 before persisting any ACE packet."
    raw = text.encode("utf-8")
    digest = hashlib.sha256(raw).hexdigest()

    v = mod.verify_chunk_span_and_checksum_v1({
        "text": text,
        "start_byte": 0,
        "end_byte": len(raw),
        "chunk_checksum": f"sha256:{digest}",
    })
    assert v["spanRangeValid"] is True
    assert v["spanMatchesTextLength"] is True
    assert v["checksumMatches"] is True

    props = mod.propose_symbol_annotations_for_chunk_v1(
        {"chunk_id": "doc:1", "text": text},
        {
            "alignSymbols": [{"stableSymbolId": "sym:1", "symbolKind": "function", "sourceRef": "symbol-ace-align-v1.ts"}],
            "verifyAcePacketV3": [{"stableSymbolId": "sym:2", "symbolKind": "function", "sourceRef": "ace-packet-v3.ts"}],
        },
    )
    assert len(props) == 2
    assert {p["symbolName"] for p in props} == {"alignSymbols", "verifyAcePacketV3"}
    for p in props:
        assert p["admission"] == "PROPOSAL_ONLY"
        assert p["canonicalAuthority"] is False
        s, e = p["chunkLocalUtf8Span"]["startByte"], p["chunkLocalUtf8Span"]["endByte"]
        assert raw[s:e].decode("utf-8") == p["symbolName"]

from __future__ import annotations

import importlib.util
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / "scripts" / "atlas" / "propose-acepkt18-ontology-tuples-v1.py"


def _load_mod():
    spec = importlib.util.spec_from_file_location("propose_acepkt18_ontology_tuples_v1", SCRIPT_PATH)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_acepkt18_builds_validated_proposal_only_ontology_linked_tuple_without_inventing_obo_ids() -> None:
    mod = _load_mod()
    tup = mod.build_proposal_only_ontology_tuple_v1(
        {
            "chunkId": "pg18-chunk-42",
            "symbolName": "alignSymbols",
            "product": "PostgreSQL",
            "pageTitle": "11.2.5. GIN",
            "evidenceRevision": "sha256:ev123",
            "chunkLocalUtf8Span": {"startByte": 5, "endByte": 17},
            "matchedRegistryRows": [
                {"stableSymbolId": "sym:alignSymbols", "symbolKind": "function", "sourceRef": "symbol-ace-align-v1.ts"}
            ],
        },
        verified_ontology_ids=(),
    )
    d = tup.to_dict()
    assert d["schemaVersion"] == "ontology-linked-tuple.v1"
    assert d["evidenceState"] == "REFERENCE_ONLY"
    assert d["lifecycle"] == "DERIVED"
    assert d["ontologyIds"] == []
    assert d["conceptIds"] == []
    assert len(d["participants"]) == 3
    assert d["evidenceSpan"] == {"sourceRef": "atlas_external_doc_chunks:pg18-chunk-42", "start": 5, "end": 17}

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import jsonschema
import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
SCHEMA_PATH = REPO_ROOT / ".okf" / "schemas" / "ace-context-envelope-v1.schema.json"


def _canonical_checksum(payload: dict) -> str:
    body = {k: v for k, v in payload.items() if k != "checksum"}
    raw = json.dumps(body, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return f"sha256:{hashlib.sha256(raw).hexdigest()}"


def _valid_envelope() -> dict:
    base = {
        "schema": "atlas.ace-context-envelope.v1",
        "sourceRef": "src/lib/server/ace/ace-prompt-context-caller-v1.ts#L1-L40",
        "ConceptID": "ATLASFEAT:protocol.agentic.mcp_acp_a2a",
        "ConfidenceScore": 0.88,
        "ContextBlob": "Bounded revision-qualified ACE evidence card.",
        "canonicalAuthority": False,
    }
    base["checksum"] = _canonical_checksum(base)
    return base


def test_legal_e2e_05_valid_envelope_and_checksum_stability() -> None:
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    env = _valid_envelope()
    jsonschema.validate(instance=env, schema=schema)

    # Reordered keys must yield identical canonical checksum
    reordered = {k: env[k] for k in reversed(list(env.keys()))}
    jsonschema.validate(instance=reordered, schema=schema)
    assert _canonical_checksum(env) == _canonical_checksum(reordered) == env["checksum"]


@pytest.mark.parametrize("missing_key", ["sourceRef", "ConceptID", "ConfidenceScore"])
def test_legal_e2e_05_rejects_missing_required_fields(missing_key: str) -> None:
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    env = _valid_envelope()
    del env[missing_key]
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate(instance=env, schema=schema)


@pytest.mark.parametrize("forbidden_key", ["hiddenThoughts", "chainOfThought", "kv_cache", "tensor"])
def test_legal_e2e_05_rejects_forbidden_runtime_state_fields(forbidden_key: str) -> None:
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    env = _valid_envelope()
    env[forbidden_key] = "must-not-be-persisted"
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate(instance=env, schema=schema)


def test_legal_e2e_05_rejects_out_of_range_confidence() -> None:
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    env = _valid_envelope()
    env["ConfidenceScore"] = 1.25
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate(instance=env, schema=schema)

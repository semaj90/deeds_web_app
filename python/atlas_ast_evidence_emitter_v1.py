"""AST-feature -> typed-evidence payload NDJSON (proposal only, no writes).

Produces the *payload* records that `parseNdjsonTypedEvidence` (simdjson bridge) validates and wraps
in `TypedEvidenceEnvelopeV1`. Each record carries exact UTF-8 byte spans that were read back against the
source bytes; a feature whose span cannot be proven is refused with a typed reason, never guessed.
No confidence, relationship or ontology revision is invented.
"""

from __future__ import annotations

import hashlib
import json
from typing import Iterable

from pydantic import BaseModel, Field

from parent_atlas_ontology.domain_atlasdom_crosswalk_v1 import map_classifier_label

PAYLOAD_SCHEMA_ID = "atlas.ast-evidence-payload.v1"


class AstEvidencePayloadV1(BaseModel):
    schema_id: str = Field(default=PAYLOAD_SCHEMA_ID)
    source_ref: str = Field(..., min_length=1)
    source_sha256: str = Field(..., pattern=r"^[a-f0-9]{64}$")
    workspace_revision: str | None = None
    workspace_revision_status: str  # PROVIDED | NOT_PROVIDED
    parser_revision: str = Field(..., min_length=1)
    byte_start: int = Field(..., ge=0)
    byte_end: int = Field(..., ge=0)
    symbol_kind: str
    symbol_name: str
    line_number: int = Field(..., ge=1)
    domain_proposal: str | None = None  # ATLASDOM id, exact crosswalk match only
    ontology_revision: str | None = None
    ontology_revision_status: str  # PROVIDED | NOT_PROVIDED
    evidence_refs: tuple[str, ...]
    canonical_authority: bool = False

    model_config = {"extra": "forbid", "frozen": True}


def _line_start_byte(raw: bytes, line_number: int) -> int | None:
    pos = 0
    for _ in range(line_number - 1):
        nxt = raw.find(b"\n", pos)
        if nxt < 0:
            return None
        pos = nxt + 1
    return pos


def emit_ast_evidence(
    *,
    source_ref: str,
    source_bytes: bytes,
    features: Iterable[object],
    parser_revision: str,
    domain_label: str | None = None,
    workspace_revision: str | None = None,
    ontology_revision: str | None = None,
) -> tuple[list[AstEvidencePayloadV1], list[dict[str, str]]]:
    """Return (payloads, refusals). Refusal reasons are typed strings."""
    sha = hashlib.sha256(source_bytes).hexdigest()
    domain = None
    if domain_label:
        m = map_classifier_label(domain_label)
        domain = str(m["atlasdomId"]) if m["status"] == "MAPPED_EXACT" else None
    out: list[AstEvidencePayloadV1] = []
    refused: list[dict[str, str]] = []
    for f in features:
        name = getattr(f, "name", "")
        kind = getattr(f, "kind", "")
        raw_text = getattr(f, "rawText", None) or ""
        line = getattr(f, "lineNumber", None)
        if not raw_text or not isinstance(line, int) or line < 1:
            refused.append({"name": name, "reason": "SPAN_INPUT_MISSING"})
            continue
        nb, ne = getattr(f, "byteStart", None), getattr(f, "byteEnd", None)
        if isinstance(nb, int) and isinstance(ne, int):
            # native span from the parser: still read back against the bytes before use
            chunk = source_bytes[nb:ne]
            try:
                decoded = chunk.decode("utf-8")
            except UnicodeDecodeError:
                refused.append({"name": name, "reason": "NATIVE_SPAN_NOT_UTF8_BOUNDARY"})
                continue
            if not (0 <= nb <= ne <= len(source_bytes)) or not decoded.startswith(raw_text[: min(len(raw_text), 2000)]):
                refused.append({"name": name, "reason": "NATIVE_SPAN_READBACK_MISMATCH"})
                continue
            out.append(AstEvidencePayloadV1(
                source_ref=source_ref, source_sha256=sha, workspace_revision=workspace_revision,
                workspace_revision_status="PROVIDED" if workspace_revision else "NOT_PROVIDED",
                parser_revision=parser_revision, byte_start=nb, byte_end=ne, symbol_kind=kind,
                symbol_name=name, line_number=line, domain_proposal=domain,
                ontology_revision=ontology_revision,
                ontology_revision_status="PROVIDED" if ontology_revision else "NOT_PROVIDED",
                evidence_refs=(f"{source_ref}#{nb}-{ne}",),
            ))
            continue
        if len(raw_text) >= 2000:
            refused.append({"name": name, "reason": "RAWTEXT_TRUNCATED_NO_EXACT_END"})
            continue
        base = _line_start_byte(source_bytes, line)
        needle = raw_text.encode("utf-8")
        at = source_bytes.find(needle, base) if base is not None else -1
        if at < 0:
            refused.append({"name": name, "reason": "SPAN_READBACK_FAILED"})
            continue
        # the match must start on the declared line (not a later repeat)
        if b"\n" in source_bytes[base:at]:
            refused.append({"name": name, "reason": "SPAN_NOT_ON_DECLARED_LINE"})
            continue
        end = at + len(needle)
        if source_bytes[at:end] != needle:
            refused.append({"name": name, "reason": "SPAN_READBACK_MISMATCH"})
            continue
        out.append(AstEvidencePayloadV1(
            source_ref=source_ref,
            source_sha256=sha,
            workspace_revision=workspace_revision,
            workspace_revision_status="PROVIDED" if workspace_revision else "NOT_PROVIDED",
            parser_revision=parser_revision,
            byte_start=at,
            byte_end=end,
            symbol_kind=kind,
            symbol_name=name,
            line_number=line,
            domain_proposal=domain,
            ontology_revision=ontology_revision,
            ontology_revision_status="PROVIDED" if ontology_revision else "NOT_PROVIDED",
            evidence_refs=(f"{source_ref}#{at}-{end}",),
        ))
    return out, refused


def to_ndjson(payloads: Iterable[AstEvidencePayloadV1]) -> str:
    return "".join(json.dumps(p.model_dump(), sort_keys=True, ensure_ascii=False) + "\n" for p in payloads)


def emit_obo_edge_evidence(rel_path: str, *, workspace_revision: str | None = None) -> tuple[list[AstEvidencePayloadV1], list[dict[str, str]]]:
    """One payload per OBO edge span from the reviewed OBO file, with byte readback (no writes).

    `source_sha256` and `ontology_revision` are the SHA-256 of the exact OBO file bytes. A span whose
    bytes do not contain the edge's object id is refused. Domain proposal is not derived here.
    """
    from parent_atlas_ontology import obo_register_tuple_driver_v1 as drv

    terms, _typedefs, file_sha = drv.parse_obo(rel_path)
    raw = (drv.REPO_ROOT / rel_path).read_bytes()
    sha_hex = hashlib.sha256(raw).hexdigest()
    assert file_sha == "sha256:" + sha_hex
    out: list[AstEvidencePayloadV1] = []
    refused: list[dict[str, str]] = []
    for term in terms.values():
        if term.file != rel_path:
            continue
        for pred, obj, start, end in term.edges:
            label = f"{term.id} {pred} {obj}"
            try:
                body = raw[start:end].decode("utf-8")
            except UnicodeDecodeError:
                refused.append({"name": label, "reason": "OBO_SPAN_NOT_UTF8_BOUNDARY"})
                continue
            if not (0 <= start < end <= len(raw)) or obj not in body:
                refused.append({"name": label, "reason": "OBO_SPAN_READBACK_MISMATCH"})
                continue
            out.append(AstEvidencePayloadV1(
                source_ref=rel_path, source_sha256=sha_hex, workspace_revision=workspace_revision,
                workspace_revision_status="PROVIDED" if workspace_revision else "NOT_PROVIDED",
                parser_revision="obo_register_tuple_driver_v1",
                byte_start=start, byte_end=end, symbol_kind=f"obo_edge:{pred}", symbol_name=label,
                line_number=raw.count(b"\n", 0, start) + 1, domain_proposal=None,
                ontology_revision="sha256:" + sha_hex, ontology_revision_status="PROVIDED",
                evidence_refs=(f"{rel_path}#{start}-{end}",),
            ))
    return out, refused

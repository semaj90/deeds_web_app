"""Generate OBO 1.2 proposal stanzas & provide :8095-compatible keyword[] feature_label matching.

Reads `.okf/ontologies/proposals/feature-label-obo-taxonomy-v1.yaml`, verifies every
`parent_curie` against canonical `.okf/ontologies/atlas-domain-taxonomy-v1.obo`,
emits `.okf/ontologies/proposals/atlas-feature-label-terms-v1.proposal.obo`, and
exposes `match_keywords_to_feature_labels_v1(text)` for :8095 NLP sidecar / PFB1 bitset helpers.

Zero database writes; `canonicalAuthority: false`.
"""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[2]
TAXONOMY_YAML = ROOT / ".okf/ontologies/proposals/feature-label-obo-taxonomy-v1.yaml"
CANONICAL_DOMAIN_OBO = ROOT / ".okf/ontologies/atlas-domain-taxonomy-v1.obo"
PROPOSAL_OBO_OUT = ROOT / ".okf/ontologies/proposals/atlas-feature-label-terms-v1.proposal.obo"


def _load_canonical_domain_ids(obo_path: Path = CANONICAL_DOMAIN_OBO) -> set[str]:
    ids: set[str] = set()
    for line in obo_path.read_text(encoding="utf-8").splitlines():
        if line.startswith("id:"):
            ids.add(line.partition(":")[2].strip())
    return ids


def load_feature_label_taxonomy_v1(yaml_path: Path = TAXONOMY_YAML) -> list[dict[str, Any]]:
    data = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
    if data.get("canonical_authority") is not False:
        raise ValueError("TAXONOMY_CANONICAL_AUTHORITY_MUST_BE_FALSE")
    return list(data.get("entries") or [])


def build_proposal_obo_v1(
    yaml_path: Path = TAXONOMY_YAML,
    canonical_obo_path: Path = CANONICAL_DOMAIN_OBO,
) -> tuple[str, dict[str, Any]]:
    entries = load_feature_label_taxonomy_v1(yaml_path)
    valid_parents = _load_canonical_domain_ids(canonical_obo_path)

    seen_labels: set[str] = set()
    seen_curies: set[str] = set()
    lines = [
        "format-version: 1.2",
        "ontology: atlas-feature-label-terms-v1-proposal",
        "remark: Proposal-only feature_label -> ATLASFEAT CURIE vocabulary generated from feature-label-obo-taxonomy-v1.yaml; canonical_authority=false.",
        "",
    ]
    total_keywords = 0
    for idx, e in enumerate(entries):
        label = e["feature_label"]
        curie = e["proposed_curie"]
        parent = e["parent_curie"]
        if label in seen_labels:
            raise ValueError(f"DUPLICATE_FEATURE_LABEL:{label}")
        if curie in seen_curies:
            raise ValueError(f"DUPLICATE_CURIE:{curie}")
        if parent not in valid_parents:
            raise ValueError(f"UNKNOWN_PARENT_CURIE:{parent}")
        seen_labels.add(label)
        seen_curies.add(curie)

        hint = str(e["recommendation_hint"]).replace('"', "'")
        lines.append("[Term]")
        lines.append(f"id: {curie}")
        lines.append(f"name: {e['name']}")
        lines.append(f'def: "{hint}" [file:.okf/ontologies/proposals/feature-label-obo-taxonomy-v1.yaml]')
        lines.append(f'synonym: "{label}" EXACT []')
        for kw in e.get("keywords") or []:
            kw_s = str(kw).replace('"', "'")
            lines.append(f'synonym: "{kw_s}" RELATED []')
            total_keywords += 1
        lines.append(f"is_a: {parent}")
        lines.append(f"comment: pfb1_bit_index={idx}; status=PROPOSAL_ONLY")
        lines.append("")

    obo_text = "\n".join(lines)
    summary = {
        "schema": "atlas.feature-label-obo-proposal-receipt.v1",
        "terms": len(entries),
        "keywords": total_keywords,
        "proposalOboSha256": hashlib.sha256(obo_text.encode("utf-8")).hexdigest(),
        "canonicalAuthority": False,
        "databaseWrites": False,
    }
    return obo_text, summary


def match_keywords_to_feature_labels_v1(
    text: str,
    *,
    entries: list[dict[str, Any]] | None = None,
    top_k: int = 5,
) -> dict[str, Any]:
    """Deterministic :8095-compatible keyword[] matcher returning ranked feature_labels + PFB1 bitmask."""
    rows = entries if entries is not None else load_feature_label_taxonomy_v1()
    low = text.lower()
    hits: list[dict[str, Any]] = []
    pfb1_mask = 0

    for bit_idx, e in enumerate(rows):
        matched: list[str] = []
        for kw in e.get("keywords") or []:
            kw_l = str(kw).lower()
            if re.fullmatch(r"[a-z0-9_]+", kw_l):
                if re.search(rf"\b{re.escape(kw_l)}\b", low):
                    matched.append(str(kw))
            elif kw_l in low:
                matched.append(str(kw))
        if matched:
            pfb1_mask |= 1 << bit_idx
            hits.append({
                "featureLabel": e["feature_label"],
                "proposedCurie": e["proposed_curie"],
                "parentCurie": e["parent_curie"],
                "pfb1BitIndex": bit_idx,
                "matchedKeywords": matched,
                "score": len(matched),
                "recommendationHint": e["recommendation_hint"],
                "status": "PROPOSAL_ONLY",
            })

    hits.sort(key=lambda h: (-h["score"], h["pfb1BitIndex"]))
    return {
        "schema": "atlas.nlp8095-feature-label-keyword-match.v1",
        "canonicalAuthority": False,
        "pfb1BitmaskHex": f"0x{pfb1_mask:016x}",
        "matchedCount": len(hits),
        "hits": hits[:top_k],
    }


def main() -> int:
    obo_text, summary = build_proposal_obo_v1()
    PROPOSAL_OBO_OUT.write_text(obo_text, encoding="utf-8", newline="\n")
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

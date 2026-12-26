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


from collections import deque
import struct


def _is_word_char(ch: str) -> bool:
    return ("a" <= ch <= "z") or ("0" <= ch <= "9") or ch == "_"


class AhoCorasickFeatureMatcherV1:
    """Pure-Python deterministic O(L + B + X) Aho-Corasick automaton with word-boundary suppression.

    Prevents short RELATED keywords (e.g. 'gin') from triggering false-positive bit flips inside
    longer words ('engine', 'login', 'margin') while scanning input text in a single pass.
    """

    def __init__(self, entries: list[dict[str, Any]]) -> None:
        self.entries = entries
        self.transitions: list[dict[str, int]] = [{}]
        self.fail: list[int] = [0]
        # (bit_idx, kw_index_in_entry, orig_kw, kw_lower, is_word_only)
        self.outputs: list[list[tuple[int, int, str, str, bool]]] = [[]]

        for bit_idx, entry in enumerate(entries):
            for kw_idx, kw in enumerate(entry.get("keywords") or []):
                orig = str(kw)
                kw_l = orig.lower()
                if not kw_l:
                    continue
                is_word_only = bool(re.fullmatch(r"[a-z0-9_]+", kw_l))
                state = 0
                for ch in kw_l:
                    nxt = self.transitions[state].get(ch)
                    if nxt is None:
                        nxt = len(self.transitions)
                        self.transitions[state][ch] = nxt
                        self.transitions.append({})
                        self.fail.append(0)
                        self.outputs.append([])
                    state = nxt
                self.outputs[state].append((bit_idx, kw_idx, orig, kw_l, is_word_only))

        queue: deque[int] = deque()
        for ch, nxt in self.transitions[0].items():
            self.fail[nxt] = 0
            queue.append(nxt)

        while queue:
            r = queue.popleft()
            for ch, u in self.transitions[r].items():
                queue.append(u)
                v = self.fail[r]
                while v != 0 and ch not in self.transitions[v]:
                    v = self.fail[v]
                self.fail[u] = self.transitions[v].get(ch, 0)
                if self.outputs[self.fail[u]]:
                    self.outputs[u].extend(self.outputs[self.fail[u]])

    def scan(self, text: str) -> dict[int, list[str]]:
        low = text.lower()
        n = len(low)
        state = 0
        matched_by_bit: dict[int, dict[int, str]] = {}
        for pos, ch in enumerate(low):
            while state != 0 and ch not in self.transitions[state]:
                state = self.fail[state]
            state = self.transitions[state].get(ch, 0)
            if not self.outputs[state]:
                continue
            for bit_idx, kw_idx, orig, kw_l, is_word_only in self.outputs[state]:
                start = pos - len(kw_l) + 1
                if is_word_only:
                    left_ok = start == 0 or not _is_word_char(low[start - 1])
                    right_ok = (pos + 1 == n) or not _is_word_char(low[pos + 1])
                    if not (left_ok and right_ok):
                        continue
                bucket = matched_by_bit.setdefault(bit_idx, {})
                bucket.setdefault(kw_idx, orig)

        return {
            b: [kw for _, kw in sorted(kws.items())]
            for b, kws in matched_by_bit.items()
        }


_DEFAULT_AC_CACHE: tuple[int, AhoCorasickFeatureMatcherV1] | None = None


def _get_ac_matcher_v1(rows: list[dict[str, Any]]) -> AhoCorasickFeatureMatcherV1:
    global _DEFAULT_AC_CACHE
    key = hash(tuple((e.get("feature_label"), tuple(e.get("keywords") or ())) for e in rows))
    if _DEFAULT_AC_CACHE is None or _DEFAULT_AC_CACHE[0] != key:
        _DEFAULT_AC_CACHE = (key, AhoCorasickFeatureMatcherV1(rows))
    return _DEFAULT_AC_CACHE[1]


def pack_pfb1_roaring64_container_v1(mask_u64: int) -> bytes:
    """Serialize a 64-bit LSB0 PFB1 mask into a little-endian Roaring64-style array container."""
    if isinstance(mask_u64, bool) or not isinstance(mask_u64, int) or not (0 <= mask_u64 < (1 << 64)):
        raise ValueError("PFB1_MASK_U64_OUT_OF_RANGE")
    bits = [i for i in range(64) if (mask_u64 >> i) & 1]
    # Header: magic 'R64A' (4B), bucket_count (uint16 LE = 0 or 1), high48 (uint64 LE = 0), cardinality (uint16 LE), sorted uint16[] bits
    if not bits:
        return struct.pack("<4sH", b"R64A", 0)
    header = struct.pack("<4sHQH", b"R64A", 1, 0, len(bits))
    body = struct.pack(f"<{len(bits)}H", *bits)
    return header + body


def unpack_pfb1_roaring64_container_v1(blob: bytes) -> int:
    """Deserialize a `pack_pfb1_roaring64_container_v1` container back to a uint64 LSB0 mask."""
    if len(blob) < 6:
        raise ValueError("ROARING64_CONTAINER_TRUNCATED")
    magic, bucket_count = struct.unpack_from("<4sH", blob, 0)
    if magic != b"R64A":
        raise ValueError("ROARING64_CONTAINER_BAD_MAGIC")
    if bucket_count == 0:
        return 0
    if bucket_count != 1 or len(blob) < 16:
        raise ValueError("ROARING64_CONTAINER_UNSUPPORTED_BUCKET")
    high48, card = struct.unpack_from("<QH", blob, 6)
    if high48 != 0 or len(blob) != 16 + 2 * card:
        raise ValueError("ROARING64_CONTAINER_CORRUPT")
    bits = struct.unpack_from(f"<{card}H", blob, 16)
    mask = 0
    prev = -1
    for b in bits:
        if b <= prev or b >= 64:
            raise ValueError("ROARING64_BITS_NOT_STRICTLY_SORTED_U64")
        mask |= 1 << b
        prev = b
    return mask


def match_keywords_to_feature_labels_v1(
    text: str,
    *,
    entries: list[dict[str, Any]] | None = None,
    top_k: int = 5,
) -> dict[str, Any]:
    """Deterministic :8095-compatible Aho-Corasick keyword[] matcher returning ranked feature_labels + PFB1 bitmask."""
    rows = entries if entries is not None else load_feature_label_taxonomy_v1()
    matcher = _get_ac_matcher_v1(rows)
    matched_by_bit = matcher.scan(text)

    hits: list[dict[str, Any]] = []
    pfb1_mask = 0
    for bit_idx, matched in sorted(matched_by_bit.items()):
        e = rows[bit_idx]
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
    roaring_bytes = pack_pfb1_roaring64_container_v1(pfb1_mask)
    return {
        "schema": "atlas.nlp8095-feature-label-keyword-match.v1",
        "matcherEngine": "aho_corasick_word_boundary_v1",
        "canonicalAuthority": False,
        "pfb1BitmaskHex": f"0x{pfb1_mask:016x}",
        "pfb1Roaring64Hex": roaring_bytes.hex(),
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

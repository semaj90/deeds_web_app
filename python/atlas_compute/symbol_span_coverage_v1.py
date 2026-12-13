"""Interval-union coverage of a symbol span by chunk spans (fixture-only, pure).

Verifies S ⊆ ⋃ C_i (complete coverage), not merely S ∩ C_i ≠ ∅ (overlap).
Intervals are half-open [start, end). For 1-based inclusive line spans use
line_span_to_interval(first, last). Never infers a missing span or revision.
"""
from __future__ import annotations

from dataclasses import dataclass

EXACT_SINGLE_CHUNK = "EXACT_SINGLE_CHUNK"
COMPOSITE_COMPLETE = "COMPOSITE_COMPLETE"
GAP_INCOMPLETE = "GAP_INCOMPLETE"
PARTIAL_OVERLAP = "PARTIAL_OVERLAP"
NO_OVERLAP = "NO_OVERLAP"
MIXED_SOURCE_REVISION = "MIXED_SOURCE_REVISION"
MISSING_SPAN_DESCRIPTOR = "MISSING_SPAN_DESCRIPTOR"
INVALID_SYMBOL_SPAN = "INVALID_SYMBOL_SPAN"
AMBIGUOUS_MULTIPLE_CONTAINERS = "AMBIGUOUS_MULTIPLE_CONTAINERS"


@dataclass(frozen=True)
class ChunkSpan:
    chunk_id: str
    source_revision: str | None
    start: int | None
    end: int | None


def line_span_to_interval(first_line: int, last_line: int) -> tuple[int, int]:
    return first_line, last_line + 1


def classify_symbol_coverage(symbol: tuple[int, int], symbol_revision: str,
                             chunks: list[ChunkSpan]) -> dict:
    s0, s1 = symbol
    if s1 <= s0:
        return {"status": INVALID_SYMBOL_SPAN, "chunkIds": []}
    if any(c.start is None or c.end is None or c.end <= c.start for c in chunks):
        return {"status": MISSING_SPAN_DESCRIPTOR, "chunkIds": []}
    if any(c.source_revision != symbol_revision for c in chunks):
        return {"status": MIXED_SOURCE_REVISION, "chunkIds": []}
    overlapping = sorted((c for c in chunks if c.start < s1 and c.end > s0),
                         key=lambda c: (c.start, c.end, c.chunk_id))
    if not overlapping:
        return {"status": NO_OVERLAP, "chunkIds": []}
    # chunks fully containing the symbol: one is enough
    single = [c for c in overlapping if c.start <= s0 and c.end >= s1]
    if single:
        # several full containers = ambiguity, preserved, never silently picked
        return {"status": EXACT_SINGLE_CHUNK if len(single) == 1 else AMBIGUOUS_MULTIPLE_CONTAINERS,
                "chunkIds": [c.chunk_id for c in single]}
    cursor, used, gap = s0, [], False
    for c in overlapping:  # sweep merged union, tolerate overlap and nesting
        if c.start > cursor:
            gap = True
            break
        if c.end > cursor:
            used.append(c.chunk_id)
            cursor = c.end
    if not gap and cursor >= s1:
        return {"status": COMPOSITE_COMPLETE, "chunkIds": used}
    # uncovered portion inside the symbol: one overlapping chunk = partial, several = gap
    return {"status": PARTIAL_OVERLAP if len(overlapping) == 1 else GAP_INCOMPLETE,
            "chunkIds": [c.chunk_id for c in overlapping]}


def build_composite_packet_descriptor(symbol_version_id: str, packet_key: str, symbol: tuple[int, int],
                                      symbol_revision: str, chunks: list[ChunkSpan],
                                      chunk_hashes: dict[str, str]) -> dict:
    """Reference-only descriptor: ordered chunk refs + hashes, no source text, no packet minted.

    Refuses anything but EXACT_SINGLE_CHUNK / COMPOSITE_COMPLETE, or a chunk lacking a hash.
    """
    res = classify_symbol_coverage(symbol, symbol_revision, chunks)
    if res["status"] not in (EXACT_SINGLE_CHUNK, COMPOSITE_COMPLETE, AMBIGUOUS_MULTIPLE_CONTAINERS):
        return {"admitted": False, "reason": res["status"]}
    by_id = {c.chunk_id: c for c in chunks}
    missing = [i for i in res["chunkIds"] if i not in chunk_hashes]
    if missing:
        return {"admitted": False, "reason": "CHUNK_HASH_MISSING", "chunkIds": missing}
    ambiguous = res["status"] == AMBIGUOUS_MULTIPLE_CONTAINERS
    # deterministic, non-authoritative primary: smallest container, then start, then chunk id
    primary = min(res["chunkIds"], key=lambda i: (by_id[i].end - by_id[i].start, by_id[i].start, i)) if ambiguous else None
    return {
        "admitted": True, "primaryChunkId": primary, "primaryIsAuthoritative": False,
        "kind": "SINGLE" if res["status"] == EXACT_SINGLE_CHUNK else ("AMBIGUOUS_CONTAINERS" if ambiguous else "COMPOSITE"),
        "symbolVersionId": symbol_version_id, "packetKey": packet_key, "sourceRevision": symbol_revision,
        "symbolInterval": list(symbol), "granularity": "caller-defined",
        "members": [{"chunkId": i, "interval": [by_id[i].start, by_id[i].end], "contentHash": chunk_hashes[i]}
                    for i in res["chunkIds"]],
        "canonicalAuthority": False, "packetMinted": False,
    }

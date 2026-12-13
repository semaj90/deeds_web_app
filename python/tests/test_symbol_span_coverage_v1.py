import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from atlas_compute.symbol_span_coverage_v1 import *  # noqa

R = "sha256:a"
def c(i, s, e, r=R): return ChunkSpan(i, r, s, e)
def k(sym, chunks, rev=R): return classify_symbol_coverage(sym, rev, chunks)

def test_exact_single(): assert k((10, 20), [c("a", 0, 30)])["status"] == EXACT_SINGLE_CHUNK
def test_composite_adjacent(): assert k((10, 40), [c("a", 0, 25), c("b", 25, 50)])["status"] == COMPOSITE_COMPLETE
def test_composite_overlapping_dedup():
    r = k((10, 40), [c("a", 0, 30), c("b", 20, 50)]); assert r["status"] == COMPOSITE_COMPLETE and r["chunkIds"] == ["a", "b"]
def test_nested_chunk_ignored():
    r = k((10, 40), [c("a", 0, 30), c("n", 12, 18), c("b", 30, 50)]); assert r["status"] == COMPOSITE_COMPLETE and "n" not in r["chunkIds"]
def test_gap(): assert k((10, 40), [c("a", 0, 20), c("b", 25, 50)])["status"] == GAP_INCOMPLETE
def test_partial_single(): assert k((10, 40), [c("a", 0, 20)])["status"] == PARTIAL_OVERLAP
def test_uncovered_tail(): assert k((10, 40), [c("a", 0, 20), c("b", 20, 30)])["status"] == GAP_INCOMPLETE
def test_no_overlap(): assert k((10, 20), [c("a", 20, 30)])["status"] == NO_OVERLAP
def test_ambiguous_containers(): assert k((10, 20), [c("a", 0, 30), c("b", 5, 25)])["status"] == AMBIGUOUS_MULTIPLE_CONTAINERS
def test_mixed_revision(): assert k((10, 40), [c("a", 0, 25), c("b", 25, 50, "sha256:b")])["status"] == MIXED_SOURCE_REVISION
def test_missing_span(): assert k((10, 40), [ChunkSpan("a", R, None, None)])["status"] == MISSING_SPAN_DESCRIPTOR
def test_invalid_symbol(): assert k((10, 10), [c("a", 0, 30)])["status"] == INVALID_SYMBOL_SPAN
def test_line_conversion(): assert line_span_to_interval(5, 5) == (5, 6)
def test_adjacent_lines_complete():
    s = line_span_to_interval(8, 14); assert k(s, [c("a", *line_span_to_interval(1, 10)), c("b", *line_span_to_interval(11, 20))])["status"] == COMPOSITE_COMPLETE
def test_utf8_byte_offsets():
    text = "é" * 3 + "xyz"; b = text.encode(); sym = (b.index(b"x"), len(b))
    assert sym == (6, 9) and k(sym, [c("a", 0, 7), c("b", 7, 9)])["status"] == COMPOSITE_COMPLETE


def test_descriptor_composite_ordered_reference_only():
    d = build_composite_packet_descriptor("sv1", "pk1", (10, 40), R, [c("b", 25, 50), c("a", 0, 25)], {"a": "h1", "b": "h2"})
    assert d["admitted"] and d["kind"] == "COMPOSITE" and [m["chunkId"] for m in d["members"]] == ["a", "b"]
    assert d["packetMinted"] is False and "text" not in str(d)

def test_descriptor_refuses_gap_and_missing_hash():
    assert build_composite_packet_descriptor("s", "p", (10, 40), R, [c("a", 0, 20), c("b", 25, 50)], {})["reason"] == GAP_INCOMPLETE
    assert build_composite_packet_descriptor("s", "p", (10, 40), R, [c("a", 0, 25), c("b", 25, 50)], {"a": "h"})["reason"] == "CHUNK_HASH_MISSING"

def test_descriptor_single():
    assert build_composite_packet_descriptor("s", "p", (10, 20), R, [c("a", 0, 30)], {"a": "h"})["kind"] == "SINGLE"


def test_ambiguous_keeps_all_containers_with_deterministic_primary():
    ch = [c("big", 0, 100), c("small", 5, 30), c("mid", 8, 60)]
    d = build_composite_packet_descriptor("s", "p", (10, 20), R, ch, {"big": "h1", "small": "h2", "mid": "h3"})
    assert d["admitted"] and d["kind"] == "AMBIGUOUS_CONTAINERS" and len(d["members"]) == 3
    assert d["primaryChunkId"] == "small" and d["primaryIsAuthoritative"] is False
    d2 = build_composite_packet_descriptor("s", "p", (10, 20), R, list(reversed(ch)), {"big": "h1", "small": "h2", "mid": "h3"})
    assert d2["primaryChunkId"] == "small"

def test_ambiguous_tie_breaks_on_start_then_id():
    d = build_composite_packet_descriptor("s", "p", (10, 20), R, [c("b", 0, 30), c("a", 0, 30)], {"a": "h", "b": "h"})
    assert d["primaryChunkId"] == "a"

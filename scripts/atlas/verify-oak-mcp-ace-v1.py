"""Independently verify captured bytes, tuple spans and the ACE checksum."""
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from parent_atlas_ontology.models import OntologyLinkedTupleV1
from parent_atlas_ontology.validation import validate_ontology_linked_tuple

BASE = ROOT / ".tmp/review"


def sha(b):
    return hashlib.sha256(b).hexdigest()

def verify_span(page, start, end, expected):
    if not (0 <= start < end <= len(page)) or page[start:end] != expected:
        raise ValueError("SOURCE_SPAN_MISMATCH")


def main():
    read = lambda n: json.loads((BASE / n).read_bytes())
    corpus, tuples, packet, evidence = (read(n) for n in ("oak-mcp-corpus-v1.json",
        "oak-mcp-tuples-v1.json", "oak-mcp-ace-packet-v2.json", "oak-mcp-ace-evidence-v2.json"))
    pages = {p["url"]: p for p in corpus["pages"]}
    for p in pages.values():
        if p["revision"] != "sha256:" + sha(p["markdown"].encode()):
            raise ValueError("PAGE_DIGEST")
    for c in corpus["chunks"]:
        data = pages[c["sourceUrl"]]["markdown"].encode()
        verify_span(data, c["startByte"], c["endByte"], c["text"].encode())
        if sha(c["text"].encode()) != c["contentSha256"]:
            raise ValueError("CHUNK_SPAN")
    for proposal in tuples["proposals"]:
        t = validate_ontology_linked_tuple(OntologyLinkedTupleV1.from_dict(proposal["tuple"]))
        span = t.evidenceSpan
        page = pages[t.sourceRef]
        surface = page["markdown"].encode()[span.start:span.end]
        if (surface != t.surfaceText.encode() or t.provenance.sourceRevision != page["revision"]
                or t.provenance.evidenceSpanChecksum != "sha256:" + sha(surface) or t.evidenceState != "GATED"):
            raise ValueError("TUPLE_SPAN")
    payload = {k: packet[k] for k in ("runId", "sourceRef", "conceptId", "confidenceScore", "contextBlob")}
    # JS JSON.stringify serializes integral numbers without a decimal suffix.
    if payload["confidenceScore"] == 0:
        payload["confidenceScore"] = 0
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
    if packet["packetChecksum"] != "sha256:" + sha(encoded) or packet["canonicalAuthority"] or packet["kvCachePersisted"]:
        raise ValueError("PACKET_BINDING")
    for c in evidence["evidence"]:
        page = pages[c["sourceRef"]]
        verify_span(page["markdown"].encode(), c["startByte"], c["endByte"], c["text"].encode())
        if sha(c["text"].encode()) != c["sha256"]:
            raise ValueError("ACE_SPAN")
    recommendation = read("oak-mcp-recommendation-v2.json")
    selected = [c for c in evidence["evidence"] if c["chunkId"] == recommendation["proposal"]["evidenceId"]]
    if (len(selected) != 1 or recommendation["packetChecksum"] != packet["packetChecksum"]
            or recommendation["sourceRef"] != selected[0]["sourceRef"]
            or recommendation["sourceSpan"] != [selected[0]["startByte"], selected[0]["endByte"]]
            or recommendation["promptTokens"] > 4096
            or recommendation["promptTokens"] != recommendation["reportedPromptTokens"]):
        raise ValueError("RECOMMENDATION_BINDING")
    result = {"schema": "atlas.oak-mcp-readback.v1", "pages": len(pages),
        "chunksVerified": len(corpus["chunks"]), "tuplesVerified": len(tuples["proposals"]),
        "packetChecksum": packet["packetChecksum"], "canonicalAuthority": False,
        "productionAdmission": False, "databaseWrites": False}
    with (BASE / "oak-mcp-readback-v2.json").open("x", encoding="utf8") as out:
        json.dump(result, out, indent=2)
    print(json.dumps(result))


if __name__ == "__main__":
    main()

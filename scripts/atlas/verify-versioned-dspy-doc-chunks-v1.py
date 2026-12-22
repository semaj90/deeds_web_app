"""Independently read back proposal bytes and versioned chunk identities."""
import argparse
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_doc_coordinate import build_doc_coordinate, chunk_evidence_revision, external_doc_chunk_id_v2


def sha(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--snapshot", required=True)
    parser.add_argument("--proposal", required=True)
    args = parser.parse_args()
    snapshot = (ROOT / args.snapshot).resolve()
    proposal = (ROOT / args.proposal).resolve()
    manifest_bytes = (snapshot / "manifest.json").read_bytes()
    manifest = json.loads(manifest_bytes)
    receipt = json.loads((proposal / "receipt.json").read_bytes())
    if sha(manifest_bytes) != receipt["manifestSha256"]:
        raise ValueError("MANIFEST_READBACK_MISMATCH")
    pages = {p["canonicalUrl"]: p for p in manifest["pages"]}
    if len(pages) != len(manifest["pages"]):
        raise ValueError("DUPLICATE_PAGE_URL")
    seen, count, symbols = set(), 0, 0
    payload = hashlib.sha256()
    with (proposal / "chunks.ndjson").open("rb") as stream:
        for line in stream:
            payload.update(line)
            row = json.loads(line)
            chunk = row["chunk"]
            page = pages[chunk["source_url"]]
            path = (snapshot / page["artifactRefs"]["normalizedText"]).resolve()
            if not path.is_relative_to(snapshot):
                raise ValueError("ARTIFACT_PATH_ESCAPE")
            data = path.read_bytes()
            if sha(data) != page["normalizedTextSha256"] or sha(data) != row["normalizedArtifactSha256"]:
                raise ValueError("ARTIFACT_READBACK_MISMATCH")
            start, end = chunk["start_byte"], chunk["end_byte"]
            if not 0 <= start < end <= len(data) or data[start:end] != chunk["text"].encode("utf-8"):
                raise ValueError("SPAN_READBACK_MISMATCH")
            coordinate = build_doc_coordinate(provider="stanfordnlp", product="dspy", product_version="3.5.0",
                url=page["canonicalUrl"], content_hash=hashlib.sha256(data).hexdigest())
            revision = chunk_evidence_revision(page_evidence_revision=coordinate.evidence_revision,
                ordinal=chunk["ordinal"], start_byte=start, end_byte=end, chunk_checksum=hashlib.sha256(data[start:end]).hexdigest())
            identity = external_doc_chunk_id_v2(source_id=manifest["corpusId"], chunk_evidence_revision=revision)
            if (identity != chunk["chunk_id"] or revision != chunk["chunk_evidence_revision"]
                    or chunk["source_revision"] != coordinate.evidence_revision or identity in seen
                    or row["canonicalAuthority"] or row["trainingEligible"]):
                raise ValueError("CHUNK_IDENTITY_OR_ADMISSION_MISMATCH")
            seen.add(identity)
            count += 1
            symbols += len(chunk["api_signatures"])
    if count != receipt["chunkCount"] or "sha256:" + payload.hexdigest() != receipt["payloadSha256"]:
        raise ValueError("PAYLOAD_READBACK_MISMATCH")
    print(json.dumps({"verifiedChunks": count, "apiSignatureObservations": symbols,
                      "payloadSha256": receipt["payloadSha256"], "canonicalAuthority": False}))


if __name__ == "__main__":
    main()

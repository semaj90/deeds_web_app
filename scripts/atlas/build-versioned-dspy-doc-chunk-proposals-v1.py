"""Build local, noncanonical DSPy documentation chunks from a pinned snapshot."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_doc_coordinate import build_doc_coordinate
from atlas_external_docs import chunk_document


def digest(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def stable(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def scoped_url(url):
    parts = urlsplit(url)
    return (parts.scheme == "https" and parts.netloc == "dspy.ai"
            and (parts.path == "/3.5.0" or parts.path.startswith("/3.5.0/"))
            and not parts.username and not parts.password)


def page_chunks(snapshot, page, corpus_id):
    if page.get("status") != "FETCHED" or not all(
        scoped_url(page.get(key, "")) for key in ("canonicalUrl", "resolvedUrl")
    ):
        raise ValueError("VERSION_SCOPE_OR_FETCH_STATUS")
    ref = page["artifactRefs"]["normalizedText"]
    path = (snapshot / ref).resolve()
    if not path.is_relative_to(snapshot.resolve()):
        raise ValueError("ARTIFACT_PATH_ESCAPE")
    data = path.read_bytes()
    if digest(data) != page["normalizedTextSha256"]:
        raise ValueError("NORMALIZED_ARTIFACT_HASH_MISMATCH")
    text = data.decode("utf-8")
    coordinate = build_doc_coordinate(
        provider="stanfordnlp", product="dspy", product_version="3.5.0",
        url=page["canonicalUrl"], content_hash=hashlib.sha256(data).hexdigest(),
    )
    chunks = chunk_document(
        source_id=corpus_id, source_revision=coordinate.evidence_revision,
        source_url=coordinate.url, title=page.get("title", ""), text=text,
        doc_coordinate=coordinate, chunk_identity_version="V2", text_is_normalized=True,
    )
    for chunk in chunks:
        record = chunk.to_dict()
        if data[chunk.start_byte:chunk.end_byte] != chunk.text.encode("utf-8"):
            raise ValueError("CHUNK_SOURCE_SPAN_MISMATCH")
        yield {
            "schema": "atlas.versioned-doc-chunk-proposal.v1",
            "chunk": record,
            "normalizedArtifactRef": ref,
            "normalizedArtifactSha256": digest(data),
            "rawHtmlSha256": page["rawHtmlSha256"],
            "versionEvidence": "OFFICIAL_VERSIONED_URL_AND_LOCKFILE",
            "admissionState": "PROPOSAL_ONLY",
            "canonicalAuthority": False,
            "trainingEligible": False,
        }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--snapshot", required=True)
    parser.add_argument("--manifest-sha256", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    snapshot = (ROOT / args.snapshot).resolve()
    output = (ROOT / args.output).resolve()
    if not output.is_relative_to((ROOT / ".tmp" / "review").resolve()):
        raise ValueError("OUTPUT_MUST_BE_REVIEW_SCRATCH")
    raw = (snapshot / "manifest.json").read_bytes()
    if digest(raw) != args.manifest_sha256:
        raise ValueError("MANIFEST_HASH_MISMATCH")
    manifest = json.loads(raw)
    if manifest.get("versionChannel") != "3.5.0" or manifest.get("scope") != "https://dspy.ai/3.5.0/":
        raise ValueError("MANIFEST_VERSION_SCOPE_MISMATCH")
    lock = ROOT / "docker/atlas-dspy-repair-worker/requirements.lock.txt"
    lock_bytes = lock.read_bytes()
    if not re.search(rb"(?m)^dspy==3\.5\.0\s*$", lock_bytes):
        raise ValueError("DSPY_LOCK_MISMATCH")
    pages = manifest["pages"]
    output.mkdir(parents=True, exist_ok=False)
    count = 0
    seen = set()
    rejected = []
    payload_hash = hashlib.sha256()
    with (output / "chunks.ndjson").open("xb") as stream:
        for page in sorted(pages, key=lambda p: p.get("canonicalUrl", "")):
            try:
                records = list(page_chunks(snapshot, page, manifest["corpusId"]))
                ids = [r["chunk"]["chunk_id"] for r in records]
                if len(set(ids)) != len(ids) or any(i in seen for i in ids):
                    raise ValueError("DUPLICATE_CHUNK_ID")
                for record in records:
                    line = stable(record) + b"\n"
                    stream.write(line)
                    payload_hash.update(line)
                seen.update(ids)
                count += len(records)
            except (ValueError, KeyError, OSError, UnicodeError) as error:
                rejected.append({"url": page.get("canonicalUrl"), "reason": str(error)})
    receipt = {
        "schema": "atlas.versioned-doc-chunk-receipt.v1",
        "manifestSha256": digest(raw), "lockfileSha256": digest(lock_bytes),
        "lockfileRef": lock.relative_to(ROOT).as_posix(),
        "pageCount": len(pages), "rejectedPages": rejected, "chunkCount": count,
        "payloadSha256": "sha256:" + payload_hash.hexdigest(),
        "chunkIdentityVersion": "V2", "coordinateSpace": "NORMALIZED_DOCUMENT_UTF8_BYTES",
        "admissionState": "PROPOSAL_ONLY", "canonicalAuthority": False,
        "trainingEligible": False, "datastoreWritesPerformed": False,
    }
    (output / "receipt.json").write_bytes(stable(receipt) + b"\n")
    print(json.dumps(receipt, ensure_ascii=False))


if __name__ == "__main__":
    main()

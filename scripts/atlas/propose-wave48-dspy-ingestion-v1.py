"""Prepare source-verified external-document admission inputs in review scratch only."""
import argparse
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_doc_coordinate import build_doc_coordinate, chunk_evidence_revision, external_doc_chunk_id_v2


def digest(data):
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--snapshot", required=True)
    parser.add_argument("--proposal", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    snapshot = (ROOT / args.snapshot).resolve()
    proposal = (ROOT / args.proposal).resolve()
    output = (ROOT / args.output).resolve()
    if not output.is_relative_to((ROOT / ".tmp/review").resolve()) or output.exists():
        raise ValueError("NEW_REVIEW_SCRATCH_REQUIRED")
    manifest_bytes = (snapshot / "manifest.json").read_bytes()
    manifest = json.loads(manifest_bytes)
    receipt = json.loads((proposal / "receipt.json").read_bytes())
    sha = lambda data: "sha256:" + digest(data)
    if (sha(manifest_bytes) != receipt["manifestSha256"] or manifest["versionChannel"] != "3.5.0"
            or manifest["scope"] != "https://dspy.ai/3.5.0/" or manifest["sourceAuthority"] != "OFFICIAL"):
        raise ValueError("MANIFEST_BINDING")
    pages = {}
    for page in manifest["pages"]:
        url = page["canonicalUrl"]
        file = (snapshot / page["artifactRefs"]["normalizedText"]).resolve()
        if not file.is_relative_to(snapshot) or url in pages:
            raise ValueError("PAGE_IDENTITY")
        data = file.read_bytes()
        if sha(data) != page["normalizedTextSha256"]:
            raise ValueError("PAGE_DIGEST")
        coord = build_doc_coordinate(provider="stanfordnlp", product="dspy", product_version="3.5.0",
                                     url=url, content_hash=digest(data))
        pages[url] = (page, data, coord, [])
    seen = set()
    payload = hashlib.sha256()
    with (proposal / "chunks.ndjson").open("rb") as stream:
        for line in stream:
            payload.update(line)
            row = json.loads(line)
            c = row["chunk"]
            page, data, coord, chunks = pages[c["source_url"]]
            start, end = c["start_byte"], c["end_byte"]
            text = c["text"]
            if not 0 <= start < end <= len(data) or data[start:end] != text.encode("utf-8"):
                raise ValueError("CHUNK_SPAN")
            checksum = digest(data[start:end])
            revision = chunk_evidence_revision(page_evidence_revision=coord.evidence_revision,
                ordinal=c["ordinal"], start_byte=start, end_byte=end, chunk_checksum=checksum)
            identity = external_doc_chunk_id_v2(source_id=manifest["corpusId"], chunk_evidence_revision=revision)
            if (identity != c["chunk_id"] or revision != c["chunk_evidence_revision"]
                    or c["source_revision"] != coord.evidence_revision or c["chunk_checksum"] != checksum
                    or row["normalizedArtifactSha256"] != sha(data) or identity in seen):
                raise ValueError("CHUNK_BINDING")
            seen.add(identity)
            # The TypeScript consumer uses UTF-16 character offsets. Byte spans remain authoritative.
            start_char = len(data[:start].decode("utf-8").encode("utf-16-le")) // 2
            end_char = start_char + len(text.encode("utf-16-le")) // 2
            chunks.append(dict(chunkId=identity, ordinal=c["ordinal"], headingPath=c["heading_path"],
                sectionAnchor=None, startChar=start_char, endChar=end_char, startByte=start, endByte=end,
                text=text, domainClass=c["domain_class"], ontologyClasses=c["ontology_classes"],
                codeBlocks=c["code_blocks"], apiSignatures=c["api_signatures"], domainTags=[],
                symbols=[], conceptIds=[], chunkChecksum=checksum, evidenceRevision=revision))
    if len(seen) != receipt["chunkCount"] or payload.hexdigest() != receipt["payloadSha256"].removeprefix("sha256:"):
        raise ValueError("PROPOSAL_DIGEST")
    output.mkdir(parents=True)
    output_file = output / "pages.ndjson"
    with output_file.open("x", encoding="utf-8", newline="\n") as stream:
        for url, (page, data, coord, chunks) in sorted(pages.items()):
            chunks.sort(key=lambda c: c["ordinal"])
            if len({c["ordinal"] for c in chunks}) != len(chunks) or not chunks:
                raise ValueError("PAGE_CHUNK_ORDINALS")
            record = {"page": dict(provider="stanfordnlp", product="dspy", productVersion="3.5.0",
                architecture=None, language=None, url=url, title=page["title"], publisher=None,
                sourceAuthority="OFFICIAL", fetcher=manifest["captureMethod"], crawlRevision=sha(manifest_bytes),
                parserRevision=manifest["normalizerRevision"], contentHash=digest(data),
                evidenceRevision=coord.evidence_revision, retrievedAt=None),
                "manifestRevision": sha(manifest_bytes), "sourceRevision": coord.evidence_revision,
                "chunks": chunks, "admissionState": "PROPOSAL_ONLY",
                "blockers": ["RETRIEVAL_TIMESTAMP_REQUIRES_REVIEW", "EG2_NOT_EMBEDDED",
                             "SYMBOL_AND_CONCEPT_ADMISSION_PENDING"]}
            stream.write(json.dumps(record, ensure_ascii=True, separators=(",", ":")) + "\n")
    result = dict(schema="atlas.wave48.dspy-ingestion-proposal.v1", pages=len(pages), chunks=len(seen),
        manifestSha256=sha(manifest_bytes), sourceProposalSha256=receipt["payloadSha256"],
        pagesSha256=sha(output_file.read_bytes()), canonicalAuthority=False,
        productionAdmission=False, trainingEligible=False, persistentWrites=False)
    (output / "receipt.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result))


if __name__ == "__main__":
    main()

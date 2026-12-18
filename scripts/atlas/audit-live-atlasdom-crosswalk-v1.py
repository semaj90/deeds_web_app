"""Compare current source-grounded classification with the running NLP sidecar."""
import argparse
import hashlib
import json
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_nlp_classification_helper_v1 import ClassificationRequestV1, classify_request
from parent_atlas_ontology.domain_atlasdom_crosswalk_v1 import verify_classifier_crosswalk_projection_v1


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    # Read the same repository OBO bytes mounted by the sidecar.
    os.environ.setdefault("ATLAS_OAKLIB_ONTOLOGY_ROOT", str(ROOT / ".okf/ontologies"))
    os.environ.setdefault("ATLAS_OAKLIB_ONTOLOGY_FILE", "atlas-domain-and-language-terms-v1.obo")
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    cases = [
        ("python/atlas_okf_docs_pipeline.py", "def _embed_manifest_texts_v1"),
        ("scripts/atlas/lib/openspec-program-plan-v1.mjs", "function workPackageGroupIdentity"),
        ("python/parent_atlas_ontology/domain_atlasdom_crosswalk_v1.py", "def build_classifier_crosswalk_projection_v1"),
    ]
    # Use exact source lines for positive controls without including unrelated
    # neighboring keywords in the classification input.
    controls = [
        ("python/test_atlas_nlp_classification_helper_v1.py", 'text = "pgvector HNSW cosine similarity index for embedding retrieval over postgres"', "retrieval"),
        ("python/atlas_external_docs.py", '("testing", re.compile', "testing"),
    ]
    results = []
    for ref, marker, expected in [(ref, marker, None) for ref, marker in cases] + controls:
        raw = (ROOT / ref).read_bytes()
        text = raw.decode("utf-8")
        start = text.index(marker)
        excerpt = text[start:].splitlines()[0] if expected else text[start:start + 1200]
        start_byte = len(text[:start].encode("utf-8"))
        end_byte = start_byte + len(excerpt.encode("utf-8"))
        assert raw[start_byte:end_byte] == excerpt.encode("utf-8")
        body = {"text": excerpt, "sourceRef": ref, "sourceRevision": "sha256:" + hashlib.sha256(raw).hexdigest(),
                "workspaceRevision": "git-head:" + revision, "language": "python" if ref.endswith(".py") else "javascript"}
        local = classify_request(ClassificationRequestV1(**body))
        request = urllib.request.Request("http://127.0.0.1:8095/classify", data=json.dumps(body).encode(),
                                         headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=15) as response:
            live = json.load(response)
        fields = ("proposalChecksum", "atlasdomCandidate", "atlasdomCrosswalk", "atlasdomProjection", "atlasdomProjectionStatus")
        equal = {key: local.get(key) == live.get(key) for key in fields}
        def verify(proposal):
            base = {k: v for k, v in proposal.items() if k not in
                    {"proposalChecksum", "atlasdomCandidate", "atlasdomCrosswalk", "atlasdomProjection", "atlasdomProjectionStatus", "trainedClassifier"}}
            checksum = "sha256:" + hashlib.sha256(json.dumps(
                base, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode()).hexdigest()
            projection = proposal.get("atlasdomProjection") or {}
            return checksum == proposal.get("proposalChecksum") and verify_classifier_crosswalk_projection_v1(
                projection, proposal["atlasdomCrosswalk"], proposal_checksum=checksum,
                ontology_revision=projection.get("ontologyRevision"), source_ref=ref,
                source_revision=body["sourceRevision"], workspace_revision=body["workspaceRevision"])
        verified = verify(local) and verify(live)
        comparable = all(local.get(k) == live.get(k) for k in
                         ("domain", "ontologyLabels", "atlasdomCandidate", "atlasdomCrosswalk", "atlasdomProjectionStatus"))
        results.append({"sourceRef": ref, "sourceRevision": body["sourceRevision"],
                        "startByte": start_byte, "endByte": end_byte,
                        "excerptSha256": hashlib.sha256(excerpt.encode("utf-8")).hexdigest(),
                        "expectedDomain": expected, "expectedDomainMatched": expected is None or live.get("domain") == expected,
                        "domain": live.get("domain"), "candidate": live.get("atlasdomCandidate"),
                        "fieldParity": equal,
                        "differentBaseFields": [k for k in local if k not in fields and local.get(k) != live.get(k)],
                        "independentReceiptsValid": verified, "semanticFieldsMatch": comparable,
                        "liveProjectionStatus": live.get("atlasdomProjectionStatus"),
                        "liveWritesPerformed": live.get("writesPerformed"),
                        "liveCanonicalAuthority": live.get("canonicalAuthority")})
    proven = all(r["independentReceiptsValid"] and r["semanticFieldsMatch"] and r["expectedDomainMatched"] and r["liveWritesPerformed"] is False
                 and r["liveCanonicalAuthority"] is False for r in results)
    report = {"schema": "atlas.live-atlasdom-crosswalk-audit.v1", "gitHead": revision,
              "results": results, "qualifiedSemanticParity": proven,
              "exactReceiptParity": all(all(r["fieldParity"].values()) for r in results), "datastoreWrites": False,
              "workspaceRevisionScope": "GIT_HEAD_WITH_FILE_DIGEST_NOT_CLEAN_TREE"}
    with args.output.open("x", encoding="utf-8") as out:
        json.dump(report, out, indent=2, sort_keys=True)
    print(json.dumps({"cases": len(results), "liveParity": proven}))
    if not proven:
        sys.exit(2)


if __name__ == "__main__":
    main()

"""Read-only sidecar classification and local crosswalk receipt verification."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import urllib.request

from parent_atlas_ontology.domain_atlasdom_crosswalk_v1 import verify_classifier_crosswalk_projection_v1
from parent_atlas_ontology.oaklib_resource_v1 import read_configured_oaklib_resource_v1

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    output = args.output.resolve()
    if not output.is_relative_to((ROOT / ".tmp/review").resolve()):
        raise ValueError("OUTPUT_OUTSIDE_REVIEW")
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    _, ontology_revision, _ = read_configured_oaklib_resource_v1()
    cases = [
        ("python/atlas_token_window_audit_v1.py", "retrieval rerank embedding", "retrieval", "ATLASDOM:retrieval"),
        ("python/atlas_bm25_scalar_oracle_v1.py", "testing validator benchmark parity receipt", "testing", "ATLASDOM:test"),
        ("python/atlas_nlp_classification_helper_v1.py", "unmapped zebrafish quasar blorb", "training", None),
    ]
    results = []
    for path, title, expected_domain, expected_id in cases:
        raw = (ROOT / path).read_bytes()
        revision = "sha256:" + hashlib.sha256(raw).hexdigest()
        # A bounded, source-grounded excerpt; source revision covers the complete file.
        text = raw[: min(1000, len(raw))].decode("utf-8", errors="ignore")
        request = {"text": text, "title": title, "sourceRef": path, "sourceRevision": revision,
                   "workspaceRevision": "git:" + head, "runModelChallenger": False}
        req = urllib.request.Request("http://127.0.0.1:8095/classify",
            data=json.dumps(request).encode(), headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=15) as response:
            result = json.load(response)
        projection, crosswalk = result.get("atlasdomProjection"), result.get("atlasdomCrosswalk")
        additive = {"proposalChecksum", "atlasdomCandidate", "atlasdomCrosswalk",
                    "atlasdomProjection", "atlasdomProjectionStatus", "trainedClassifier"}
        base = {key: value for key, value in result.items() if key not in additive}
        proposal_digest = "sha256:" + hashlib.sha256(json.dumps(
            base, sort_keys=True, separators=(",", ":"), ensure_ascii=True
        ).encode()).hexdigest()
        if (result.get("sourceRef") != path or result.get("sourceRevision") != revision
                or result.get("workspaceRevision") != request["workspaceRevision"]
                or result.get("proposalChecksum") != proposal_digest
                or result.get("canonicalAuthority") is not False or result.get("writesPerformed") is not False
                or not verify_classifier_crosswalk_projection_v1(
                    projection, crosswalk, proposal_checksum=result["proposalChecksum"],
                    ontology_revision=ontology_revision, source_ref=path, source_revision=revision,
                    workspace_revision=request["workspaceRevision"])):
            raise ValueError("LIVE_CLASSIFICATION_BINDING_INVALID")
        expected_status = "MAPPED_EXACT" if expected_id is not None else "PROPOSAL_ONLY"
        if (result.get("domain") != expected_domain or crosswalk.get("atlasdomId") != expected_id
                or crosswalk.get("status") != expected_status):
            raise ValueError(f"LIVE_CLASSIFICATION_EXPECTATION_MISMATCH:{path}:{result.get('domain')}")
        results.append({"sourceRef": path, "sourceRevision": revision, "domain": result["domain"],
                        "crosswalkStatus": crosswalk["status"], "atlasdomId": crosswalk["atlasdomId"],
                        "proposalChecksum": result["proposalChecksum"],
                        "projectionChecksum": projection["projectionChecksum"]})
    report = {"schema": "atlas.live-classification-crosswalk-proof.v1", "head": head,
              "ontologyRevision": ontology_revision, "results": results,
              "authority": "PROPOSAL_ONLY", "writesPerformed": False,
              "workspaceScope": "GIT_HEAD_PLUS_INDIVIDUAL_SOURCE_HASHES"}
    with output.open("x", encoding="utf-8") as stream:
        json.dump(report, stream, indent=2)
    print(json.dumps(report))


if __name__ == "__main__":
    main()

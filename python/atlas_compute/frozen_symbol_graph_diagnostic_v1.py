"""Read-only fixture graph propagation using the existing frozen release."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import numpy as np
from scipy import sparse

from .sparse_spectral_labels_v1 import solve_sparse_spectral_labels_v1


def evaluate_frozen_symbol_graph_v1(root: Path) -> dict:
    manifest_bytes = (root / "manifest.json").read_bytes()
    sha = lambda b: hashlib.sha256(b).hexdigest()
    if sha(manifest_bytes) != (root / "manifest.sha256").read_text().split()[0]:
        raise ValueError("FROZEN_MANIFEST_CHECKSUM_MISMATCH")
    manifest = json.loads(manifest_bytes)
    if manifest.get("schema") != "atlas.frozen-evaluation-corpus-release.v1":
        raise ValueError("FROZEN_MANIFEST_SCHEMA_INVALID")
    artifacts = {}
    for name in ("candidates.jsonl", "relations.jsonl"):
        data = (root / name).read_bytes()
        spec = manifest["artifacts"][name]
        if sha(data) != spec["sha256"] or len(data) != spec["bytes"]:
            raise ValueError("FROZEN_ARTIFACT_CHECKSUM_MISMATCH")
        artifacts[name] = [json.loads(line) for line in data.splitlines() if line.strip()]
    candidates = artifacts["candidates.jsonl"]
    # This diagnostic materializes a candidate adjacency. Keep that operation
    # bounded; larger corpora require the incidence-based executor.
    if len(candidates) > 512 or len(artifacts["relations.jsonl"]) > 2048:
        raise ValueError("FROZEN_GRAPH_DIAGNOSTIC_BUDGET_EXCEEDED")
    if any(c["candidateOrdinal"] != i or c["workspaceRevision"] != manifest["workspaceRevision"]
           or not c.get("fixtureOnly") for i, c in enumerate(candidates)):
        raise ValueError("FROZEN_CANDIDATE_IDENTITY_INVALID")
    entities = {}
    for i, candidate in enumerate(candidates):
        content = candidate["contentUtf8"].encode("utf-8")
        if sha(content) != candidate["contentSha256"] or candidate["sourceRevision"] != "sha256:" + sha(content):
            raise ValueError("FROZEN_CANDIDATE_SOURCE_INVALID")
        for entity in candidate["entities"]:
            if entity["entityId"] in entities:
                raise ValueError("FROZEN_ENTITY_DUPLICATE")
            span = entity["evidenceSpan"]
            start, end = span["byteStart"], span["byteEnd"]
            if (entity["sourceRef"] != candidate["sourceRef"]
                    or entity["sourceRevision"] != candidate["sourceRevision"]
                    or entity["workspaceRevision"] != manifest["workspaceRevision"]
                    or type(start) is not int or type(end) is not int
                    or not 0 <= start < end <= len(content)
                    or content[start:end] != entity["needle"].encode("utf-8")):
                raise ValueError("FROZEN_ENTITY_SOURCE_INVALID")
            entities[entity["entityId"]] = (i, entity)
    # Relation incidence gives each relation equal total pair weight. The original
    # role-bearing records remain in the release; this projection is diagnostic.
    rows, cols, weights = [], [], []
    relation_count = 0
    for relation in artifacts["relations.jsonl"]:
        if not relation.get("fixtureOnly") or relation.get("productionAdmission") is not False:
            raise ValueError("FROZEN_RELATION_AUTHORITY_INVALID")
        if len(relation["participants"]) > 64:
            raise ValueError("FROZEN_GRAPH_DIAGNOSTIC_BUDGET_EXCEEDED")
        members = set()
        for participant in relation["participants"]:
            found = entities.get(participant["entityId"])
            if found is None:
                raise ValueError("FROZEN_RELATION_MEMBER_MISSING")
            i, entity = found
            evidence = participant["evidence"]
            if (evidence["sourceRef"] != entity["sourceRef"]
                    or evidence["sourceRevision"] != entity["sourceRevision"]
                    or evidence["workspaceRevision"] != manifest["workspaceRevision"]
                    or evidence["evidenceSpan"] != entity["evidenceSpan"]):
                raise ValueError("FROZEN_RELATION_EVIDENCE_MISMATCH")
            members.add(i)
        if len(members) < 2:
            continue
        relation_count += 1
        for i in sorted(members):
            rows.append(i)
            cols.append(relation_count - 1)
            weights.append(1.0)
    h = sparse.csr_matrix((weights, (rows, cols)), shape=(len(candidates), relation_count))
    sizes = np.asarray(h.sum(axis=0)).ravel()
    a = h @ sparse.diags(1 / sizes) @ h.T if relation_count else sparse.csr_matrix((len(candidates), len(candidates)))
    a.setdiag(0)
    a.eliminate_zeros()
    # One labeled seed per domain, evaluated on other fixture candidates only.
    domains = sorted({c["expectedDomain"] for c in candidates})
    seen = set()
    labels = np.full(len(candidates), -1, dtype=np.int64)
    for i, candidate in enumerate(candidates):
        domain = candidate["expectedDomain"]
        if domain not in seen:
            labels[i] = domains.index(domain)
            seen.add(domain)
    result = solve_sparse_spectral_labels_v1(a, labels, ordinal_checksum=sha(
        json.dumps([c["candidateId"] for c in candidates]).encode()), graph_revision=sha(manifest_bytes))
    held = np.flatnonzero(labels < 0)
    covered = [int(i) for i in held if result["available"][i]]
    predicted = result["classes"][np.argmax(result["probabilities"], axis=1)]
    correct = sum(domains[int(predicted[i])] == candidates[i]["expectedDomain"] for i in covered)
    return {"schema": "atlas.frozen-symbol-graph-diagnostic.v1", "manifestSha256": sha(manifest_bytes),
            "candidates": len(candidates), "relationsUsed": relation_count,
            "seedCount": int(np.sum(labels >= 0)), "heldOutCount": len(held),
            "coveredHeldOut": len(covered), "correctCovered": correct,
            "accuracyOnCovered": correct / len(covered) if covered else None,
            "residual": result["residual"], "resultChecksum": result["checksum"],
            "fixtureOnly": True, "productionAdmission": False, "trainingEligible": False}


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("release", type=Path)
    args = parser.parse_args()
    print(json.dumps(evaluate_frozen_symbol_graph_v1(args.release), indent=2))

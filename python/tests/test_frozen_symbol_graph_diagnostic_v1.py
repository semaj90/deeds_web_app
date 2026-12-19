import hashlib
import json

import pytest

from atlas_compute.frozen_symbol_graph_diagnostic_v1 import evaluate_frozen_symbol_graph_v1


def make_release(root):
    def digest(data):
        return hashlib.sha256(data).hexdigest()

    candidates = []
    for i, domain in enumerate(["a", "b", "a", "b"]):
        content = f"file{i}"
        revision = "sha256:" + digest(content.encode())
        entity = {"entityId": f"e{i}", "sourceRef": f"file{i}",
                  "sourceRevision": revision, "workspaceRevision": "workspace",
                  "evidenceSpan": {"byteStart": 0, "byteEnd": len(content)}, "needle": content}
        candidates.append({"candidateOrdinal": i, "candidateId": f"c{i}",
                           "workspaceRevision": "workspace", "fixtureOnly": True,
                           "expectedDomain": domain, "entities": [entity],
                           "sourceRef": f"file{i}",
                           "contentUtf8": content, "contentSha256": digest(content.encode()),
                           "sourceRevision": revision})
    participants = [{"entityId": f"e{i}", "evidence": {
        "sourceRef": f"file{i}", "sourceRevision": candidates[i]["sourceRevision"],
        "evidenceSpan": candidates[i]["entities"][0]["evidenceSpan"],
        "workspaceRevision": "workspace"}} for i in (0, 2)]
    relations = [{"fixtureOnly": True, "productionAdmission": False,
                  "participants": participants}]
    artifacts = {}
    for name, rows in (("candidates.jsonl", candidates), ("relations.jsonl", relations)):
        data = ("\n".join(json.dumps(row) for row in rows) + "\n").encode()
        (root / name).write_bytes(data)
        artifacts[name] = {"sha256": digest(data), "bytes": len(data)}
    manifest = json.dumps({"schema": "atlas.frozen-evaluation-corpus-release.v1",
                           "workspaceRevision": "workspace", "artifacts": artifacts}).encode()
    (root / "manifest.json").write_bytes(manifest)
    (root / "manifest.sha256").write_text(digest(manifest))


def test_graph_diagnostic_abstains_on_disconnected_nodes(tmp_path):
    make_release(tmp_path)
    result = evaluate_frozen_symbol_graph_v1(tmp_path)
    assert result["coveredHeldOut"] == 1
    assert result["accuracyOnCovered"] == 1
    assert result["productionAdmission"] is False


def test_graph_diagnostic_rejects_modified_artifacts(tmp_path):
    make_release(tmp_path)
    (tmp_path / "relations.jsonl").write_text("{}")
    with pytest.raises(ValueError, match="FROZEN_ARTIFACT_CHECKSUM_MISMATCH"):
        evaluate_frozen_symbol_graph_v1(tmp_path)

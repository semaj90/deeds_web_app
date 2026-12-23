"""Independently compare the staged proposal to Arrow and frozen membership."""
import hashlib
import json
from pathlib import Path
import pyarrow.ipc as ipc

root = Path(".tmp/review")


def load(name):
    return json.loads((root / name).read_text(encoding="utf-8-sig"))


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return sha(json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False,
                          allow_nan=False).encode("utf-8"))


proposal = load("wave35-query-feature-proposal-v2-source-bound.json")
receipt = load("wave35-same-model-features-v1.json")
membership_bytes = (root / "wave35-frozen-packet-membership-v1.json").read_bytes()
membership = json.loads(membership_bytes)["results"]
members = sorted(load("lineage-query-replay-v10.json")["corpusManifest"], key=lambda x: x["ordinal"])
wire = (root / "wave35-same-model-features-v1.arrow").read_bytes()
assert sha(wire) == proposal["identity"]["arrowSha256"] == receipt["arrowSha256"]
assert sha(membership_bytes) == proposal["identity"]["membershipReceiptSha256"]
assert proposal["featureNames"] == receipt["featureNames"]
assert proposal["featureRevision"] == "sha256:" + canonical(proposal["identity"])
data = ipc.open_stream(wire).read_all().to_pydict()
assert len(proposal["rows"]) == len(members) == len(membership) == len(data["ordinal"]) == 64
for i, row in enumerate(proposal["rows"]):
    member, binding = members[i], membership[i]
    assert row["ordinal"] == data["ordinal"][i] == member["ordinal"] == i
    assert row["canonicalId"] == data["canonical_id"][i] == member["canonicalId"] == binding["canonicalId"]
    assert row["sourceRef"] == member["sourceRef"] and row["contentSha256"] == member["contentSha256"]
    assert row["sourceRevision"] == data["source_revision"][i] == member["sourceRevision"]
    assert row["workspaceRevision"] == data["workspace_revision"][i] == member["workspaceRevision"]
    assert binding["status"] == "EXACT_MEMBERSHIP_CANDIDATE" and binding["qualifiedPacketKeys"] == [row["packetKey"]]
    mask = data["feature_mask_u16"][i]
    assert mask == row["featureMaskU16"] and 0 <= mask <= 0x1fff
    for j, name in enumerate(proposal["featureNames"]):
        assert row["observations"][name] == (data["rank_features_13d"][i][j] if mask & (1 << j) else None)
    digest = row.pop("inputDigest")
    assert digest == canonical({"identity": proposal["identity"], "row": row})
assert not proposal["writesPerformed"] and not proposal["productionAdmission"]
print(json.dumps({"status": "PASS", "rows": 64, "proposalOnly": True}))

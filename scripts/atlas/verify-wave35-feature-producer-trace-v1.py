"""Check producer trace completeness and receipt integrity against the staged rows."""
import hashlib
import json
from pathlib import Path

root = Path(".tmp/review")


def digest(name):
    assert Path(name).name == name
    return hashlib.sha256((root / name).read_bytes()).hexdigest()


def load(name):
    return json.loads((root / name).read_text(encoding="utf-8-sig"))


trace = load("wave35-feature-producer-trace-v2.json")
proposal = load("wave35-query-feature-proposal-v2-source-bound.json")
assert trace["productionAdmission"] is False and trace["writesPerformed"] is False
for name, expected in trace["receipts"].items():
    assert digest(name) == expected
for path, expected in trace["producerSourceHashes"].items():
    assert not Path(path).is_absolute() and ".." not in Path(path).parts
    assert hashlib.sha256(Path(path).read_bytes()).hexdigest() == expected
for key in ("querySha256", "queryVectorSha256", "modelRevision", "ordinalChecksum", "featureSchemaSha256"):
    assert trace[key] == proposal["identity"][key]
assert len(trace["rows"]) == len(proposal["rows"]) == 64
available = missing = 0
for t, r in zip(trace["rows"], proposal["rows"], strict=True):
    assert (t["canonicalId"], t["ordinal"], t["inputDigest"]) == (r["canonicalId"], r["ordinal"], r["inputDigest"])
    assert set(t["features"]) == set(proposal["featureNames"])
    for i, name in enumerate(proposal["featureNames"]):
        item = t["features"][name]
        flag = bool(r["featureMaskU16"] & (1 << i))
        assert item["available"] == flag == (r["observations"][name] is not None)
        if flag:
            assert item["producer"] and trace["receipts"][item["receipt"]] == item["receiptSha256"]
            assert item["normalizationRecipe"] and item["producerSourceHashes"]
            assert all(trace["producerSourceHashes"][p] == h for p, h in item["producerSourceHashes"].items())
            available += 1
        else:
            assert item["reason"] == "NO_QUALIFIED_PRODUCER"
            missing += 1
print(json.dumps({"status": "PASS", "rows": 64, "available": available, "missing": missing}))

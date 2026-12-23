"""Export diagnostic feature provenance from the frozen Wave 48 CPU receipt."""
import hashlib
import json
from pathlib import Path

import pyarrow.ipc as ipc

ROOT = Path(__file__).resolve().parents[2]
REVIEW = ROOT / ".tmp/review"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read(name):
    raw = (REVIEW / name).read_bytes()
    return raw, json.loads(raw.decode("utf-8-sig"))


def main():
    source_raw, source = read("wave35-query-feature-proposal-v2-source-bound.json")
    cohort_raw, cohort = read("lineage-query-replay-v10.json")
    obs_raw, obs = read("wave48-same-model-64-v1.json")
    _, receipt = read("wave48-same-model-features-v1.json")
    arrow = (REVIEW / "wave48-same-model-64.arrow").read_bytes()
    if (sha(source_raw) != obs["inputSha256"] or sha(cohort_raw) != obs["cohortSha256"]
            or sha(obs_raw) != receipt["observationSha256"] or sha(arrow) != receipt["arrowSha256"]
            or obs["ordinalChecksum"] != cohort["ordinalChecksum"]):
        raise ValueError("RECEIPT_BINDING")
    table = ipc.open_stream(arrow).read_all().to_pylist()
    members = {r["canonicalId"]: r for r in cohort["corpusManifest"]}
    scores = {r["canonicalId"]: r for r in obs["results"]}
    inputs = {r["canonicalId"]: r for r in source["rows"]}
    names = receipt["featureNames"]
    if len(table) != 64 or len(names) != 13 or len(members) != 64 or len(scores) != 64:
        raise ValueError("COHORT_SHAPE")
    owners = [
        *(["EG2 CPU same-model cosine"] * 4), "BM25 CSR reference",
        "byte n-gram CSR CPU", "OBO overlap", "GraphSAGE", "personalized PageRank",
        "exact symbol registry", "weighted user query", "AST declaration depth", "source byte span",
    ]
    recipes = [
        *[f"EG2 normalized prefix {d} / cosine" for d in (768, 512, 256, 128)],
        "cohort maximum scaling", "CPU byte n-gram CSR", "qualified concept overlap",
        "qualified graph embedding cosine", "query-specific PPR", "exact qualified symbol",
        "weighted term sum / 6 capped at 1", "AST depth / 16 capped at 1",
        "log1p(source span bytes) / 10 capped at 1",
    ]
    missing = {
        6: "NO_QUALIFIED_CONCEPT_OBSERVATION", 7: "NO_QUALIFIED_GRAPH_EMBEDDING",
        8: "NO_QUERY_BOUND_ADMITTED_GRAPH", 9: "NO_EXACT_SYMBOL_BINDING",
        11: "NO_ENCLOSING_AST_DECLARATION",
    }
    records = []
    seen = set()
    for ordinal, row in enumerate(table):
        cid = row["canonical_id"]
        m, s, original = members[cid], scores[cid], inputs[cid]
        if (cid in seen or row["ordinal"] != ordinal or m["ordinal"] != ordinal
                or s["ordinal"] != ordinal or original["ordinal"] != ordinal
                or any(row[k] != m[v] or row[k] != s[v] for k, v in
                       (("source_revision", "sourceRevision"), ("workspace_revision", "workspaceRevision")))):
            raise ValueError("ORDINAL_OR_REVISION")
        seen.add(cid)
        path = (ROOT / m["sourceRef"]).resolve()
        if not path.is_relative_to(ROOT):
            raise ValueError("SOURCE_SCOPE")
        data = path.read_bytes()
        if ("sha256:" + sha(data) != m["sourceRevision"]
                or sha(data[m["byteStart"]:m["byteEnd"]]) != m["contentSha256"]):
            raise ValueError("SOURCE_DRIFT")
        mask = row["feature_mask_u16"]
        features = []
        for i, name in enumerate(names):
            available = bool(mask & (1 << i))
            if available and i in missing:
                raise ValueError("UNEXPECTED_FEATURE")
            features.append({
                "ordinal": i, "name": name, "available": available,
                "value": row["rank_features_13d"][i] if available else None,
                "owner": owners[i], "normalization": recipes[i],
                "featureSchemaSha256": receipt["featureSchemaSha256"],
                "normalizationRevision": None,
                "representationRevision": obs["modelRevision"] if i < 4 else None,
                "sourceRevision": m["sourceRevision"],
                "evidenceRefs": ([m["sourceRef"], m["contentSha256"], sha(obs_raw)] if available else []),
                "refusalReason": None if available else missing.get(i, "PRODUCER_UNAVAILABLE"),
            })
        records.append({"canonicalId": cid, "ordinal": ordinal, "sourceRef": m["sourceRef"],
                        "sourceRevision": m["sourceRevision"], "workspaceRevision": m["workspaceRevision"],
                        "querySha256": obs["querySha256"], "ordinalChecksum": obs["ordinalChecksum"],
                        "featureMaskU16": mask, "features": features, "qualification": "DIAGNOSTIC_ONLY"})
    payload = "".join(json.dumps(r, separators=(",", ":"), ensure_ascii=False) + "\n" for r in records).encode()
    output = REVIEW / "wave48-feature-provenance-v2.jsonl"
    with output.open("xb") as f:
        f.write(payload)
    summary = {"schema": "atlas.wave48.feature-provenance.v1", "rows": len(records),
               "availableCells": sum(r["featureMaskU16"].bit_count() for r in records),
               "sha256": sha(payload), "inputArrowSha256": sha(arrow),
               "canonicalAuthority": False, "productionAdmission": False, "trainingEligible": False}
    with (REVIEW / "wave48-feature-provenance-v2.json").open("x", encoding="utf8") as f:
        json.dump(summary, f, indent=2)
    print(json.dumps(summary))


if __name__ == "__main__":
    main()

"""Read-only task NLP and feature-label lookup canary. Writes new files only, no database writes.

py -3.13 scripts/atlas/task-validation/build-task-nlp-canary-v1.py <out-dir>

Keywords come from the alias table below and are grounded by character span. Labels, ordinals,
ontology ids and revisions are looked up, never invented; a miss is recorded as an abstention.
"""

import hashlib
import importlib.util
import json
import math
import re
import sys
import time
import urllib.request
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq

ROOT = Path(__file__).resolve().parents[3]
CANARY = Path(__file__).with_name("build-task-context-canary-v1.py")
_spec = importlib.util.spec_from_file_location("context_canary", CANARY)
context = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(context)

TASKS = context.UNRESOLVED
PROPOSED_LABEL = {  # candidates from the operator's plan, not registry entries
    "ALIGN-04": "lineage.digest_transition", "GNN-01": "graph.trainer_inventory", "GNN-05": "graph.receipt_lineage",
    "SIMD-AUDIT-04": "encoding.utf8_validation", "TILE-04": "compute.simd_parity",
    "ML-CPU-01": "ranking.owner_enforcement", "LOG-07": "retrieval.representation_binding",
}
# canonical keyword -> surface forms. Deliberately narrow: SIMD is not AVX2, "digest" is not SHA-256.
ALIASES = {
    "avx2": r"AVX-?2", "avx512": r"AVX-?512", "simd": r"SIMD(?:JSON)?", "scalar": r"scalar", "parity": r"parity|equivalence",
    "latency": r"latency", "bitset": r"bitset", "nibble": r"nibble", "sha256": r"SHA-?256", "digest": r"digest",
    "checksum": r"checksum", "revision": r"revision", "graphsage": r"Graph ?SAGE", "embeddinggemma2": r"EG2|EmbeddingGemma ?2",
    "matryoshka_representation": r"MRL|Matryoshka", "fourhead": r"FourHead(?:AtlasRankerV1)?", "utf8": r"UTF-?8",
    "trainer": r"trainer", "seed": r"seed", "ranker": r"ranker", "registry": r"registry", "qdrant": r"Qdrant", "turbo8": r"Turbo ?8",
}


def sha(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def post(url: str, body: dict) -> dict:
    request = urllib.request.Request(url, json.dumps(body).encode(), {"content-type": "application/json"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)


def lit(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def latest_receipts() -> dict:
    found = {}
    for batch in sorted((ROOT / "docs/reports/task-validation").glob("batch-*")):
        if batch.name == "batch-1798064680019":  # superseded: parser bug
            continue
        for file in batch.glob("*.json"):
            if file.name != "batch.json":
                body = json.loads(file.read_text(encoding="utf-8"))
                found[body["declaredId"]] = (file, body)
    return found


def find_line(path: str, declared: str):
    data = (ROOT / path).read_bytes()
    pattern = re.compile(r"^\s*- \[[ x]\] " + re.escape(declared) + r"\b")
    for number, line in enumerate(data.decode("utf-8").splitlines(), 1):
        if pattern.match(line):
            return number, line.strip(), sha(data)
    raise SystemExit(f"TASK_LINE_NOT_FOUND:{declared}:{path}")


def cosine(a, b) -> float:
    return sum(x * y for x, y in zip(a, b)) / (math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b)))


def main() -> None:
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=False)
    timings = {}

    def timed(name, fn):
        start = time.perf_counter()
        value = fn()
        timings[name] = round((time.perf_counter() - start) * 1000, 1)
        return value

    receipts = latest_receipts()
    tasks = {}
    for declared in TASKS:
        body = receipts[declared][1]
        path = body["sourceRef"].split("#")[0]
        line, text, revision = find_line(path, declared)
        tasks[declared] = {"path": path, "line": line, "text": text, "revision": revision}

    pos = timed("posMs", lambda: {d: post("http://127.0.0.1:8095/pos", {"text": t["text"]}) for d, t in tasks.items()})

    labels = sorted(set(PROPOSED_LABEL.values()))
    hits = timed("labelLookupMs", lambda: context.psql(
        "select feature_label, 'atlas_packets' as owner, count(*) as n from atlas_packets where lower(feature_label) in ("
        + ",".join(lit(x) for x in labels) + ") group by 1 union all select feature_label, 'atlas_feature_envelopes', count(*) "
        "from atlas_feature_envelopes where lower(feature_label) in (" + ",".join(lit(x) for x in labels) + ") group by 1"))
    domains = timed("ontologyRowsMs", lambda: context.psql(
        "select group_id, group_label, coalesce(description, '') as description from atlas_domain_ontology order by group_id"))

    identifiers = {d: sorted(set(re.findall(r"`([A-Za-z_][A-Za-z0-9_]{5,})`", t["text"]))) for d, t in tasks.items()}
    wanted = sorted({name for names in identifiers.values() for name in names})
    registry = timed("symbolLookupMs", lambda: context.psql(
        "select canonical_name, canonical_qualified_name, symbol_kind, stable_symbol_id, status, created_from_source_ref, "
        "created_from_source_revision from atlas_symbol_registry where canonical_name in (" + ",".join(map(lit, wanted or [""])) + ")"))

    queries = [f"task: search result | query: {tasks[d]['text']}" for d in TASKS]
    documents = [f"title: {r['group_label']} | text: {r['description'] or r['group_label']}" for r in domains]
    texts = queries + documents
    # /embed takes preformatted texts for both sides; /api/embed only formats queries.
    batches = timed("embedMs", lambda: [post("http://127.0.0.1:8094/embed", {"texts": texts[s:s + 4], "dims": [768]})
                                        for s in range(0, len(texts), 4)])
    vectors = [vector for batch in batches for vector in batch["embeddings"]["768"]]
    if len(vectors) != len(queries) + len(documents):
        raise SystemExit("EMBEDDING_COUNT_MISMATCH")

    records, tuples = [], []
    for index, declared in enumerate(TASKS):
        task, (receipt_file, receipt) = tasks[declared], receipts[declared]
        keywords = []
        for name, pattern in ALIASES.items():
            match = re.search(r"(?<![A-Za-z0-9])(?:" + pattern + r")(?![A-Za-z0-9])", task["text"], re.IGNORECASE)
            if match:
                keywords.append({"keyword": name, "surface": match.group(0), "charSpan": [match.start(), match.end()]})
        ranked = sorted(((cosine(vectors[index], vectors[len(queries) + i]), r["group_id"]) for i, r in enumerate(domains)), reverse=True)
        label = PROPOSED_LABEL[declared]
        found = [h for h in hits if h["feature_label"].lower() == label]
        symbols = [r for r in registry if r["canonical_name"] in identifiers[declared]]
        for row in symbols:
            source = ROOT / row["created_from_source_ref"]
            row["revisionMatchesCurrentFile"] = source.is_file() and sha(source.read_bytes()).endswith(
                (row["created_from_source_revision"] or "-").removeprefix("sha256:"))
        not_proven = [c["text"] for c in receipt["criteria"] if c["status"] != "PROVEN"]
        files = [i["path"] for i in receipt["implementation"]]
        records.append({
            "schema_version": "atlas-task-nlp-v1", "canonical_authority": False, "qualification": "PROPOSAL_ONLY",
            "task_id": declared, "task_hash": receipt["taskHash"], "source_ref": task["path"], "source_line": task["line"],
            "source_revision": task["revision"], "workspace_revision": None,
            "workspace_revision_reason": "no admitted workspace snapshot for this run",
            "validation_status": receipt["qualification"], "validation_receipt": receipt_file.relative_to(ROOT).as_posix(),
            "nlp": {"action_verbs": pos[declared]["verbs"][:6], "keywords": keywords, "producer": "alias-table+spacy via :8095/pos"},
            "feature_label": {"candidate": label, "registry_id": None, "ordinal": None,
                              "status": "EXACT_MATCH" if found else "ABSTAINED_NOT_IN_REGISTRY", "matches": found},
            "domain_candidates": [{"group_id": g, "cosine": round(s, 4)} for s, g in ranked[:3]],
            "domain_margin_top1_top2": round(ranked[0][0] - ranked[1][0], 4),
            "identifiers_in_text": identifiers[declared], "symbol_bindings": symbols, "ontology_bindings": [],
            "implementation_files": files,
            "acceptance_criteria": [c["text"] for c in receipt["criteria"]], "insufficient_evidence": not_proven,
            "dependencies": context.DEPENDENCIES[declared] if receipt["qualification"] != "PROVEN" else [],
        })
        tuples += [(declared, "requires_evidence", c["text"]) for c in receipt["criteria"]]
        tuples += [(declared, "implemented_by", f) for f in files]
        tuples += [(declared, "depends_on", d) for d in records[-1]["dependencies"]]
        tuples += [(declared, "mentions_concept", k["keyword"]) for k in keywords]

    jsonl = "".join(json.dumps(r, sort_keys=True) + "\n" for r in records).encode()
    (out / "task-nlp.jsonl").write_bytes(jsonl)
    pq.write_table(pa.table({"subject": [t[0] for t in tuples], "predicate": [t[1] for t in tuples],
                             "object": [t[2] for t in tuples]}), out / "task-tuples.parquet", compression="zstd")
    summary = {"schema": "atlas.task-nlp-canary.v1", "databaseWrites": 0, "tasks": len(records), "tuples": len(tuples),
               "embedding": {"model": "google/embeddinggemma-2", "endpoint": ":8094", "dims": 768, "calibrated": False,
                             "modelId": batches[0]["model_id"], "artifactManifestSha256": batches[0]["artifact_manifest_sha256"],
                             "providers": batches[0]["execution_providers"], "truncatedInputs": sum(b["truncated_count"] for b in batches)},
               "qualifiedFeatureOrdinals": 0, "taskFeatureBitset": None, "latencyMs": timings,
               "files": {f.name: sha(f.read_bytes()) for f in sorted(out.iterdir())}}
    (out / "summary.json").write_text(json.dumps(summary, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps(summary, indent=1))
    for r in records:
        print(r["task_id"], r["validation_status"], r["feature_label"]["status"],
              ",".join(k["keyword"] for k in r["nlp"]["keywords"]),
              [(c["group_id"], c["cosine"]) for c in r["domain_candidates"][:2]],
              f"symbols={len(r['symbol_bindings'])}/{len(r['identifiers_in_text'])}")


if __name__ == "__main__":
    main()

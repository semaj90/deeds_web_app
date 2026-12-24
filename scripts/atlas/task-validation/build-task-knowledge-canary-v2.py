"""Proposal-only knowledge packets for the seven-task canary plus the 100-task concept sample.

py -3.13 scripts/atlas/task-validation/build-task-knowledge-canary-v2.py <new-out-dir>

Reads PostgreSQL with default_transaction_read_only=on, calls :8095 (LangExtract) and :8094 (EG2),
and writes only new files under <new-out-dir>. Nothing is admitted and no ordinal is allocated.
"""

import importlib.util
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pyarrow as pa
import pyarrow.feather as feather
import pyarrow.parquet as pq

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("nlp_canary", HERE / "build-task-nlp-canary-v1.py")
v1 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(v1)

ROOT, sha, post, cosine = v1.ROOT, v1.sha, v1.post, v1.cosine
REPORTS = ROOT / "docs/reports/task-validation"
CONCEPTS_FILE = REPORTS / "task-concept-labels-proposal-v1.json"
EVIDENCE = re.compile(r"\b(passed|pass|fail(?:s|ed|-closed)?|verified|proven|recorded|returning|correction|difference|no model|not covered|no \w+[^.]* found)\b", re.I)
OPEN = re.compile(r"\b(remains? open|pending|next step|not yet|do not prove)\b", re.I)
FLAGS = {"dependency_verified": False, "canonical_authority": False, "dispatch_authorized": False, "training_eligible": False}
timings: dict = {}


def timed(name, fn):
    start = time.perf_counter()
    value = fn()
    timings[name] = round(timings.get(name, 0) + (time.perf_counter() - start) * 1000, 1)
    return value


def psql(sql: str):
    env_arg = "PGOPTIONS=-c default_transaction_read_only=on"
    result = subprocess.run(["docker", "exec", "-i", "-e", env_arg, "legal-ai-postgres", "psql", "-U", "legal_admin", "-d",
                             "legal_ai_db", "-X", "-At", "-v", "ON_ERROR_STOP=1"],
                            input=f"select coalesce(json_agg(q), '[]') from ({sql}) q;", capture_output=True, encoding="utf-8")
    if result.returncode:
        raise SystemExit("PSQL_FAILED: " + result.stderr[:400])
    return json.loads(result.stdout)


lit = v1.lit


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, encoding="utf-8", errors="replace").stdout


def original_intent(path: str, task_id: str):
    """The earliest committed unchecked line for this task, if git has one."""
    pattern = re.compile(r"^\s*- \[ \] (?:\[[^\]]*\] )?" + re.escape(task_id) + r"\b")
    commits = git("log", "--format=%H", "-S", task_id, "--", path).split()
    for commit in reversed(commits):
        for line in git("show", f"{commit}:{path}").splitlines():
            if pattern.match(line):
                return line.strip(), f"GIT_OPEN_LINE:{commit}"
    return None, None


def sentences(text: str):
    return [s.strip() for s in re.split(r"(?<=[.;])\s+(?=[A-Z`*])", text) if s.strip()]


def facets(record, block: str, receipt: dict):
    task_id, path = record["task_id"], record["source_ref"]
    intent, intent_source = original_intent(path, task_id)
    body = block
    if "Original text:" in block:
        body, stated = block.split("Original text:", 1)
        if not intent:
            intent, intent_source = stated.strip(), "ORIGINAL_TEXT_MARKER"
    parts = sentences(body)
    if not intent:
        intent, intent_source = parts[0], "FIRST_SENTENCE_FALLBACK"
    findings = [s for s in parts if EVIDENCE.search(s)]
    findings += [f"Criterion {c['status']}: {c['text']}" for c in receipt["criteria"]]
    context = [s for s in parts if re.search(r"`[^`]*[/.][^`]*`", s) and s not in findings]
    context += [f"Implementation file: {f}" for f in record["implementation_files"]]
    next_action = [s for s in parts if OPEN.search(s)] + record["dependencies"]
    return intent_source, {
        "original_intent": intent, "implementation_context": " ".join(context),
        "validation_findings": " ".join(findings), "next_action": " ".join(next_action),
    }


def embed(texts: list[str], pinned: str):
    def one(start):
        return post("http://127.0.0.1:8094/embed", {"texts": texts[start:start + 4], "dims": [768]})
    vectors, truncated = [], 0
    with ThreadPoolExecutor(max_workers=2) as pool:  # the worker reports 2 workers
        for reply in pool.map(one, range(0, len(texts), 4)):
            if reply["artifact_manifest_sha256"] != pinned:
                raise SystemExit("EG2_ARTIFACT_IDENTITY_MISMATCH")
            vectors += reply["embeddings"]["768"]
            truncated += reply["truncated_count"]
    if len(vectors) != len(texts):
        raise SystemExit("EMBEDDING_COUNT_MISMATCH")
    return vectors, truncated


def concept_document(c: dict) -> str:
    extra = ", ".join(c.get("aliases", []) + c.get("keywords", []))
    return f"title: {c['preferredLabel']} | text: {c['definition']} Terms: {extra}"


def rank(vector, concept_ids, concept_vectors):
    ranked = sorted(((round(cosine(vector, v), 4), i) for i, v in zip(concept_ids, concept_vectors)), reverse=True)
    return {"top": [{"concept": i, "cosine": s} for s, i in ranked[:3]], "margin_top1_top2": round(ranked[0][0] - ranked[1][0], 4)}


def declarations(names: list[str]):
    """Where each backticked name is declared in code (regex over the working tree)."""
    found = {name: [] for name in names}
    if not names:
        return found
    # One pass for all names; git grep itself scans files on several threads.
    hits = git("grep", "--threads", str(os.cpu_count() or 4), "-n", "-o", "--untracked", "-E",
               r"(def|class|function|interface|type|enum|const|let)[[:space:]]+(" + "|".join(names) + r")([^A-Za-z0-9_]|$)",
               "--", "python", "scripts", "sveltekit-frontend/src", "sveltekit-frontend/scripts", "simd-bridge/cpp/*.cc",
               ":!scripts/atlas/task-validation")
    for hit in hits.splitlines():
        ref, line, match = hit.split(":", 2)
        name = re.split(r"\s+", match.strip())[1]
        name = re.match(r"[A-Za-z0-9_]+", name).group(0)
        if name in found and len(found[name]) < 8:
            found[name].append({"sourceRef": ref, "line": int(line)})
    return found


def path_forms(path: str):
    return [path, path.removeprefix("sveltekit-frontend/")] if path.startswith("sveltekit-frontend/") else [path]


def symbol_investigation(records):
    names = sorted({n for r in records for n in r["identifiers_in_text"]})
    declared = declarations(names)
    listed = ",".join(map(lit, names))
    exact = psql("select canonical_name, stable_symbol_id, status, symbol_kind, language, created_from_source_ref, "
                 f"created_from_source_revision from atlas_symbol_registry where canonical_name in ({listed})")
    aliases = psql(f"select alias_key, stable_symbol_id, source_ref from atlas_symbol_aliases where alias_key in ({listed})")
    by_extension = psql("select coalesce(substring(created_from_source_ref from '\\.([a-z]+)$'), 'none') ext, count(*) n "
                        "from atlas_symbol_registry group by 1 order by 2 desc limit 10")
    def one_file(path):
        forms = ",".join(map(lit, path_forms(path)))
        registry = psql("select created_from_source_ref ref, count(*) n, array_agg(distinct created_from_source_revision) revisions "
                        f"from atlas_symbol_registry where created_from_source_ref in ({forms}) group by 1")
        versions = psql(f"select source_ref ref, count(*) n from atlas_symbol_versions where source_ref in ({forms}) group by 1")
        current = sha((ROOT / path).read_bytes())
        return path, {"registryRows": registry, "versionRows": versions, "currentRevision": current,
                      "registryAtCurrentRevision": any(current in (r["revisions"] or []) for r in registry)}

    paths = sorted({f for r in records for f in r["implementation_files"]})
    with ThreadPoolExecutor(max_workers=8) as pool:
        files = dict(pool.map(one_file, paths))
    identifiers = {}
    for name in names:
        rows = [r for r in exact if r["canonical_name"] == name]
        places = declared[name]
        if rows:
            outcome = "REGISTERED"
        elif not places:
            outcome = "NOT_A_DECLARED_CODE_SYMBOL"
        elif all(p["sourceRef"].endswith(".py") for p in places):
            outcome = "DECLARED_IN_PYTHON_WHICH_THE_REGISTRY_DOES_NOT_HOLD"
        elif not any(files.get(p["sourceRef"], {}).get("registryRows") for p in places):
            outcome = "DECLARING_FILE_NOT_REGISTERED"
        else:
            outcome = "FILE_REGISTERED_UNDER_ANOTHER_PATH_OR_REVISION_NAME_ABSENT"
        identifiers[name] = {"outcome": outcome, "declaredAt": places, "registryRows": rows,
                             "aliasRows": [a for a in aliases if a["alias_key"] == name]}
    return {"schema": "atlas.task-symbol-lookup-investigation.v1", "databaseWrites": 0, "identifiers": identifiers,
            "implementationFiles": files, "registryRowsByExtension": by_extension}


def ontology_reconciliation():
    counts = psql(" union all ".join(f"select '{t}' \"table\", count(*) n from {t}" for t in (
        "feature_ontology_tuples", "atlas_ontology_concepts", "atlas_ontology_relations", "atlas_ontology_tuples",
        "atlas_ontology_linked_tuples", "atlas_concepts", "concept_records", "registry_ontology_tuples",
        "ontology_domain_tuples", "ontology_edges")))
    states = psql("select resolution_state, count(*) n, count(resolved_concept_id) resolved, min(created_at) first, max(created_at) last "
                  "from feature_ontology_tuples group by 1")
    producers = psql("select extractor_version, ontology_version, count(*) n from feature_ontology_tuples group by 1, 2")
    predicates = psql("select predicate, subject_type, object_type, count(*) n, count(distinct object_id) objects "
                      "from feature_ontology_tuples group by 1, 2, 3 order by 4 desc")
    domains = psql("select count(*) n, count(d.group_id) matched_domain_group from (select object_id from feature_ontology_tuples "
                   "where object_type = 'domain') f left join atlas_domain_ontology d on lower(d.group_id) = lower(split_part(f.object_id, ':', 2))")
    writers = [h for h in git("grep", "-l", "--untracked", "atlas-packets-ontology-v1", "--", "scripts", "sveltekit-frontend/src",
                              "sveltekit-frontend/scripts", "sveltekit-frontend/drizzle", "python").splitlines()
               if "task-validation" not in h]
    return {"schema": "atlas.ontology-tuple-reconciliation.v1", "databaseWrites": 0, "location": "public.feature_ontology_tuples (live table)",
            "tableCounts": counts, "resolutionStates": states, "producers": producers, "predicates": predicates,
            "domainObjectsAgainstAtlasDomainOntology": domains[0], "filesNamingTheProducer": writers}


def bm25(terms: list[str]):
    query = " ".join(terms)
    if not query:
        return []
    return psql("select id::text chunk_id, relative_path, round(pdb.score(id)::numeric, 3) score from codebase_chunk_index "
                f"where content ||| {lit(query)} order by pdb.score(id) desc limit 5")


def extend_concepts(out: Path):
    document = json.loads(CONCEPTS_FILE.read_text(encoding="utf-8"))
    (out / "task-concept-labels-proposal-v1.before.json").write_bytes(CONCEPTS_FILE.read_bytes())
    before = sha(CONCEPTS_FILE.read_bytes())
    for concept in document["labels"] + document["conceptDefinitions"]:
        if concept.get("status") == "APPROVED":
            concept["reviewDecision"] = "APPROVED"
        concept.update({"conceptSchema": "atlas-semantic-concept-v1", "status": "PROPOSAL_ONLY", "registry_id": None,
                        "ordinal": None, "ontology_id": None,
                        "capability": concept["labelId"].replace(".", ":")})
    document["conceptSchema"] = "atlas-semantic-concept-v1"
    document["fieldNames"] = {"execution_device": "executionDevices", "action": "taskActions", "related_concepts": "relatedConcepts"}
    document["previousVersionSha256"] = before
    CONCEPTS_FILE.write_text(json.dumps(document, indent=1) + "\n", encoding="utf-8", newline="\n")
    return document


def contracts():
    def signature(name, inputs, outputs, owner):
        return {"name": name, "inputs": inputs, "outputs": outputs, "existingOwner": owner, "status": "PROPOSAL_ONLY"}
    return {"schema": "atlas.task-knowledge-contracts.v1", "status": "PROPOSAL_ONLY", "implemented": False,
            "dspySignatures": [
                signature("SummarizeTask", ["task_block", "source_ref", "source_revision"], ["summary", "evidence_spans"], "python/parent_atlas_dspy_repair.py"),
                signature("ExtractKeywords", ["task_block", "alias_table"], ["keywords_with_char_spans"], "python/parent_atlas_dspy_repair.py"),
                signature("ClassifyEvidence", ["criterion", "receipt_excerpt"], ["status: PROVEN|NOT_PROVEN|INSUFFICIENT", "quoted_span"], "python/parent_atlas_dspy_repair.py")],
            "mcpTools": [
                signature("concept_lookup", ["query", "k<=10"], ["concept_id", "cosine", "alias_hit"], "atlas-tools-mcp"),
                signature("symbol_resolve", ["name", "source_ref", "source_revision"], ["stable_symbol_id|null", "outcome", "byte_span"], "atlas-tools-mcp align_symbols_ace_packet"),
                signature("task_evidence_classify", ["task_hash"], ["criteria_with_status", "receipt_path"], "atlas-tools-mcp lookup_task_packets")],
            "limits": "Read-only tools; bounded result counts; no tool writes a registry, ontology or task state."}


def classify_sample(concept_ids, concept_vectors, pinned):
    rows = [json.loads(l) for l in (REPORTS / "sample100-20261223/review-sample.jsonl").read_text(encoding="utf-8").splitlines()]
    cache, bound = {}, []
    for row in rows:
        lines = cache.setdefault(row["sourceRef"], (ROOT / row["sourceRef"]).read_text(encoding="utf-8").splitlines())
        at = row["line"] - 1
        block = lines[at:at + 1]
        for line in lines[at + 1:]:
            if line.startswith("- [") or line.startswith("#") or (line and not line[0].isspace()):
                break
            block.append(line)
        current, sampled = " ".join(" ".join(block).split()), " ".join(row["text"].split())
        bound.append(bool(block) and current.startswith(sampled))  # the sample stores the whole block, possibly cut
    texts = [re.sub(r"^\s*- \[[ x]\]\s*", "", r["text"]) for r in rows]
    vectors, truncated = timed("sampleEmbedMs", lambda: embed([f"task: search result | query: {t}" for t in texts], pinned))
    floor, margin = 0.60, 0.02
    results = []
    for row, vector, is_bound in zip(rows, vectors, bound):
        ranked = timed("sampleRankMs", lambda: rank(vector, concept_ids, concept_vectors))
        best = ranked["top"][0]
        accepted = best["cosine"] >= floor and ranked["margin_top1_top2"] >= margin
        results.append({"taskHash": row["taskHash"], "sourceRef": row["sourceRef"], "line": row["line"], "stratum": row["stratum"],
                        "sourceLineStillMatches": is_bound, "proposedConcept": best["concept"] if accepted else None,
                        "abstained": not accepted, **ranked, "reviewedPrimaryConcept": None})
    accepted = [r for r in results if not r["abstained"]]
    margins = sorted(r["margin_top1_top2"] for r in results)
    cosines = sorted(r["top"][0]["cosine"] for r in results)
    reuse = {}
    for r in accepted:
        reuse[r["proposedConcept"]] = reuse.get(r["proposedConcept"], 0) + 1
    report = {"tasks": len(results), "thresholds": {"cosineFloor": floor, "marginFloor": margin, "calibrated": False},
              "abstained": len(results) - len(accepted), "accepted": len(accepted), "conceptReuse": reuse,
              "sourceLineBindingCoverage": sum(bound) / len(bound), "truncatedInputs": truncated,
              "top1Cosine": {"min": cosines[0], "median": cosines[50], "max": cosines[-1]},
              "marginTop1Top2": {"min": margins[0], "median": margins[50], "max": margins[-1]},
              "precision": "PENDING_REVIEW", "recall": "PENDING_REVIEW"}
    return results, report


def jsonl(path: Path, rows):
    path.write_text("".join(json.dumps(r, sort_keys=True, default=str) + "\n" for r in rows), encoding="utf-8", newline="\n")


def dump(path: Path, value):
    path.write_text(json.dumps(value, indent=1, default=str) + "\n", encoding="utf-8", newline="\n")


def main() -> None:
    out = Path(sys.argv[1]).resolve()
    out.mkdir(parents=True, exist_ok=False)
    records = [json.loads(l) for l in (REPORTS / "task-nlp-canary-20261223/task-nlp.jsonl").read_text(encoding="utf-8").splitlines()]
    receipts = v1.latest_receipts()
    with urllib.request.urlopen("http://127.0.0.1:8094/health", timeout=20) as response:
        pinned = json.load(response)["artifact_manifest_sha256"]

    concepts_doc = extend_concepts(out)
    concepts = concepts_doc["labels"] + concepts_doc["conceptDefinitions"]
    concept_ids = [c["labelId"] for c in concepts]
    concept_vectors, concept_truncated = timed("conceptEmbedMs", lambda: embed([concept_document(c) for c in concepts], pinned))
    assignments = {a["taskId"]: a for a in concepts_doc["taskAssignments"]}

    investigation = timed("symbolInvestigationMs", lambda: symbol_investigation(records))
    reconciliation = timed("ontologyReconciliationMs", ontology_reconciliation)

    packets, tuples, extractions = [], [], []
    for record in records:
        task_id = record["task_id"]
        lines = (ROOT / record["source_ref"]).read_text(encoding="utf-8").splitlines()
        start = record["source_line"] - 1
        block = [lines[start]]
        for line in lines[start + 1:]:
            if line.startswith("- [") or line.startswith("#") or (line and not line[0].isspace()):
                break
            block.append(line)
        block = "\n".join(block).strip()
        receipt = receipts[task_id][1]
        intent_source, parts = timed("facetMs", lambda: facets(record, block, receipt))

        began = time.perf_counter()
        try:
            reply = timed("langExtractMs", lambda: post("http://127.0.0.1:8095/extract/documentation-facts",
                                                         {"text": block, "sourceUrl": record["source_ref"], "sourceRevision": sha(block.encode())}))
            facts, error = reply["facts"], reply.get("error")
            model = reply.get("modelId")
        except Exception as failure:  # a failed extraction is recorded, never replaced
            facts, error, model = [], f"{type(failure).__name__}: {failure}"[:200], None
        extraction = {"taskId": task_id, "facts": facts, "error": error, "requestedModelId": model,
                      "latencyMs": round((time.perf_counter() - began) * 1000, 1),
                      "textSha256": sha(block.encode())}
        extractions.append(extraction)

        present = [k for k, v in parts.items() if v]
        prefix = "task: search result | query: "
        vectors, truncated = timed("facetEmbedMs", lambda: embed([prefix + parts[k] for k in present], pinned))
        similarity = {k: rank(v, concept_ids, concept_vectors) for k, v in zip(present, vectors)}

        terms = [k["surface"] for k in record["nlp"]["keywords"]] + record["identifiers_in_text"]
        lexical = timed("bm25Ms", lambda: bm25(terms))
        lowered = block.lower()
        alias_hits = sorted({(c["labelId"], a) for c in concepts for a in c.get("aliases", []) if a.lower() in lowered})

        symbols = [{"name": n, **{k: investigation["identifiers"][n][k] for k in ("outcome", "declaredAt")},
                    "stable_symbol_id": (investigation["identifiers"][n]["registryRows"][0]["stable_symbol_id"]
                                         if len(investigation["identifiers"][n]["registryRows"]) == 1 else None)}
                   for n in record["identifiers_in_text"]]
        assigned = assignments[task_id]
        evidence = [{"criterion": c["text"], "status": c["status"]} for c in receipt["criteria"]]
        sources = [{"sourceRef": f, "sourceRevision": investigation["implementationFiles"][f]["currentRevision"],
                    "receiptRevision": next(i["sha256"] for i in receipt["implementation"] if i["path"] == f)}
                   for f in record["implementation_files"]]
        packet = {
            "schema": "atlas.task-knowledge-packet.v1", "qualification": "PROPOSAL_ONLY", **FLAGS,
            "task_id": task_id, "task_hash": record["task_hash"], "source_ref": record["source_ref"],
            "source_line": record["source_line"], "source_revision": record["source_revision"], "workspace_revision": None,
            "intent_source": intent_source, "facets": parts,
            "concepts": {"primary": assigned["primaryConcept"], "secondary_candidates": assigned["secondaryConceptCandidates"],
                         "validation_blockers": assigned["validationBlockerConcepts"], "eg2_similarity": similarity,
                         "alias_hits": [{"concept": c, "alias": a} for c, a in alias_hits]},
            "keywords": record["nlp"]["keywords"], "lexical_bm25": lexical, "symbols": symbols, "sources": sources,
            "evidence": evidence, "validation_status": record["validation_status"],
            "validation_receipt": record["validation_receipt"], "extracted_facts": facts,
            "observed": {"eg2": bool(similarity), "bm25": bool(lexical), "ast": any(s["declaredAt"] for s in symbols),
                         "registry": any(s["stable_symbol_id"] for s in symbols), "langextract": bool(facts), "obo": False},
        }
        packets.append(packet)

        def add(kind, predicate, value, confidence_source):
            tuples.append({"task_id": task_id, "task_hash": record["task_hash"], "relation": kind, "predicate": predicate,
                           "object": value, "provenance": confidence_source, "status": "PROPOSAL_ONLY"})
        add("task_concept", "has_primary_concept", assigned["primaryConcept"], "operator-approved review label")
        for c in assigned["secondaryConceptCandidates"]:
            add("task_concept", "has_secondary_candidate", c, "proposal file")
        for c in assigned["validationBlockerConcepts"]:
            add("task_concept", "has_validation_blocker", c, "proposal file; causality not established")
        for s in symbols:
            add("task_symbol", "mentions_identifier", s["name"], s["outcome"])
        for s in sources:
            add("task_source", "implemented_by", s["sourceRef"], s["sourceRevision"])
        for e in evidence:
            add("task_evidence", "requires_evidence", e["criterion"], e["status"])

    packet_dir = out / "packets"
    packet_dir.mkdir()
    for packet in packets:
        dump(packet_dir / f"{packet['task_id']}.json", packet)

    dump(out / "symbol-lookup-investigation.json", investigation)
    dump(out / "ontology-tuple-reconciliation.json", reconciliation)
    dump(out / "dspy-and-mcp-contracts.json", contracts())
    jsonl(out / "langextract.jsonl", extractions)
    jsonl(out / "task-tuples.jsonl", tuples)
    table = pa.Table.from_pylist(tuples)
    pq.write_table(table, out / "task-tuples.parquet", compression="zstd")
    feather.write_feather(table, out / "task-tuples.arrow", compression="zstd")

    # Sparse task x feature incidence (CSR). Column order is local to this file, not a registry ordinal.
    features = sorted({f"{t['relation']}:{t['object']}" for t in tuples if t["relation"] != "task_evidence"})
    column = {name: i for i, name in enumerate(features)}
    indptr, indices = [0], []
    for packet in packets:
        indices += sorted({column[f"{t['relation']}:{t['object']}"] for t in tuples
                           if t["task_id"] == packet["task_id"] and t["relation"] != "task_evidence"})
        indptr.append(len(indices))
    dump(out / "task-feature-incidence.json", {
        "schema": "atlas.task-feature-incidence.v1", "format": "CSR", "rows": [p["task_id"] for p in packets], "columns": features,
        "columnsSha256": sha(json.dumps(features).encode()), "indptr": indptr, "indices": indices,
        "data": "all ones", "registryOrdinals": None})

    sample, sample_report = classify_sample(concept_ids, concept_vectors, pinned)
    jsonl(out / "sample100-concept-proposals.jsonl", sample)

    agreement = {p["task_id"]: {k: v["top"][0]["concept"] == p["concepts"]["primary"] for k, v in p["concepts"]["eg2_similarity"].items()}
                 for p in packets}
    summary = {
        "schema": "atlas.task-knowledge-canary.v2", "databaseWrites": 0, **FLAGS, "tasks": len(packets), "tuples": len(tuples),
        "eg2ArtifactManifestSha256": pinned, "conceptTruncatedInputs": concept_truncated, "concepts": len(concept_ids),
        "top1MatchesAssignedPrimary": {facet: f"{sum(a.get(facet, False) for a in agreement.values())}/{sum(facet in a for a in agreement.values())}"
                                       for facet in ("original_intent", "implementation_context", "validation_findings", "next_action")},
        "agreementMeaning": "agreement with labels proposed by Claude Code, not accuracy",
        "intentSources": {p["task_id"]: p["intent_source"].split(":")[0] for p in packets},
        "symbolOutcomes": {o: sum(i["outcome"] == o for i in investigation["identifiers"].values())
                           for o in {i["outcome"] for i in investigation["identifiers"].values()}},
        "langExtract": {"facts": sum(len(e["facts"]) for e in extractions), "errors": sum(bool(e["error"]) for e in extractions)},
        "observed": {k: sum(p["observed"][k] for p in packets) for k in packets[0]["observed"]},
        "packetBytes": {p["task_id"]: (packet_dir / f"{p['task_id']}.json").stat().st_size for p in packets},
        "sample100": sample_report, "latencyMs": timings,
        "files": {f.relative_to(out).as_posix(): sha(f.read_bytes()) for f in sorted(out.rglob("*")) if f.is_file()},
    }
    dump(out / "summary.json", summary)
    print(json.dumps({k: v for k, v in summary.items() if k != "files"}, indent=1))


if __name__ == "__main__":
    os.environ.setdefault("PYTHONUTF8", "1")
    main()

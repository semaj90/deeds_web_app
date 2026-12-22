"""Prepare eight read-only, source-bound OpenSpec summary validation examples."""
import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_summary_faithfulness_v1 import (  # noqa: E402
    validate_summary_claim_numeric_v1,
    validate_summary_claim_technical_tokens_v1,
    validate_summary_claim_versions_v1,
)
from parent_atlas_ontology.obo_register_tuple_driver_v1 import OBO_FILES, parse_obo  # noqa: E402


def sha(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    out = (ROOT / args.output).resolve()
    if out.parent != (ROOT / ".tmp/review").resolve() or out.exists():
        raise ValueError("NEW_REVIEW_OUTPUT_REQUIRED")
    sql = """BEGIN READ ONLY;
    SELECT row_to_json(t)::text FROM (
      SELECT task_hash, summary_revision, canonical_task_key_candidate, source_ref,
        change_id, summary_kind, summary_text, input_sha256, producer, canonical_authority
      FROM public.openspec_task_summary_v1
      WHERE summary_kind = 'ORNITH' ORDER BY task_hash LIMIT 256
    ) t; ROLLBACK;"""
    proc = subprocess.run(
        ["docker", "exec", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d",
         "legal_ai_db", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql],
        capture_output=True, text=True, encoding="utf-8", timeout=30, check=True)
    rows = [json.loads(line) for line in proc.stdout.splitlines() if line.startswith("{")]
    wanted = {r["canonical_task_key_candidate"] for r in rows}
    tasks = {}
    for shard in sorted((ROOT / "repo-analysis/openspec-taskboard/board-shards").glob("tasks-*.ndjson")):
        with shard.open(encoding="utf-8") as f:
            for line in f:
                row = json.loads(line)
                if row.get("taskKey") in wanted:
                    tasks.setdefault(row["taskKey"], []).append(row)
    examples, rejected = [], []
    batch_dir = ROOT / ".tmp/atlas/wave16-ornith-summary-batch-100-v1"
    batch_report = json.loads((batch_dir / "report.json").read_text(encoding="utf-8"))
    batch_bytes = (batch_dir / "summaries-201.json").read_bytes()
    if sha(batch_bytes) != batch_report["sha256SummariesJson"]:
        raise ValueError("HISTORICAL_BATCH_CHECKSUM_MISMATCH")
    batch_rows = json.loads(batch_bytes)
    history = {r["taskId"]: r for r in batch_rows}
    if len(history) != len(batch_rows):
        raise ValueError("DUPLICATE_HISTORICAL_TASK")
    terms = {}
    ontology_sources = {}
    for rel in OBO_FILES:
        parsed, _, checksum = parse_obo(rel, repo_root=ROOT)
        ontology_sources[str(rel)] = checksum
        for term in parsed.values():
            terms[term.id] = term.name
    for row in rows:
        key = row["canonical_task_key_candidate"]
        matches = tasks.get(key, [])
        if len(matches) != 1:
            rejected.append({"taskKey": key, "reason": "TASK_ID_AMBIGUOUS_OR_MISSING"})
            continue
        task = matches[0]
        text = str(task.get("text") or "").strip()
        if sha(text.encode("utf-8")) != row["input_sha256"]:
            rejected.append({"taskKey": key, "reason": "INPUT_DIGEST_MISMATCH"})
            continue
        match = re.fullmatch(r"(.+)#L([1-9][0-9]*)", row["source_ref"])
        if not match or match.group(1) != task.get("source") or int(match.group(2)) != task.get("line"):
            rejected.append({"taskKey": key, "reason": "SOURCE_REFERENCE_MISMATCH"})
            continue
        path = (ROOT / match.group(1)).resolve()
        if not path.is_relative_to(ROOT) or not path.is_file():
            rejected.append({"taskKey": key, "reason": "SOURCE_UNAVAILABLE"})
            continue
        raw = path.read_bytes()
        lines = raw.splitlines(keepends=True)
        line_no = int(match.group(2))
        if line_no > len(lines):
            rejected.append({"taskKey": key, "reason": "SOURCE_LINE_MISSING"})
            continue
        line_text = lines[line_no - 1].decode("utf-8").strip()
        # The taskboard text may omit Markdown checkbox syntax. Require a literal
        # source witness and preserve the full original line separately.
        if not text or text not in line_text:
            rejected.append({"taskKey": key, "reason": "TASK_TEXT_NOT_IN_CURRENT_SOURCE_LINE"})
            continue
        start = sum(map(len, lines[:line_no - 1]))
        summary = row["summary_text"]
        historical = history.get(key)
        if not historical or historical.get("summary") != summary or historical.get("taskRevision") != task.get("blockHash"):
            rejected.append({"taskKey": key, "reason": "HISTORICAL_SUMMARY_IDENTITY_MISMATCH"})
            continue
        mentions = []
        for term_id, label in sorted(terms.items()):
            if not label or len(label) < 4:
                continue
            hit = re.search(r"(?<!\w)" + re.escape(label) + r"(?!\w)", text, re.IGNORECASE)
            if hit:
                mentions.append({"conceptId": term_id, "label": label,
                    "taskTextByteStart": len(text[:hit.start()].encode("utf-8")),
                    "taskTextByteEnd": len(text[:hit.end()].encode("utf-8")),
                    "surface": hit.group(), "status": "LEXICAL_PROPOSAL"})
        checks = {
            "technical": validate_summary_claim_technical_tokens_v1(text, summary),
            "numeric": validate_summary_claim_numeric_v1(text, summary),
            "versions": validate_summary_claim_versions_v1(text, summary),
        }
        sentence_count = len([part for part in re.split(r"(?<=[.!?])\s+", summary.strip()) if part])
        checks["sentenceCount"] = sentence_count
        checks["sentenceBudgetPass"] = 1 <= sentence_count <= 3
        examples.append({
            "taskId": key, "taskHash": row["task_hash"], "summaryRevision": row["summary_revision"],
            "summaryProducer": row["producer"], "inputSha256": row["input_sha256"],
            "taskRevision": task.get("blockHash"), "taskText": text, "summary": summary,
            "sourceRef": row["source_ref"], "sourceFileSha256": sha(raw),
            "sourceLineByteStart": start, "sourceLineByteEnd": start + len(lines[line_no - 1]),
            "sourceLine": line_text, "language": task.get("lspLanguage"),
            "checks": checks, "domainLabels": None, "oboKvPairs": mentions, "symbolEvidence": None,
            "officialDocEvidence": None, "unresolvedSymbols": None,
            "historicalModelId": batch_report.get("modelId"),
            "historicalBatchSha256": sha(batch_bytes),
            "modelArtifactRevision": None, "promptRevision": None,
            "status": "SOURCE_LINE_VERIFIED_REVIEW_REQUIRED", "trainingEligible": False,
        })
        if len(examples) == 8:
            break
    report = {"schema": "atlas.wave18-summary-validation-proposal.v1",
              "status": "PARTIAL", "examples": examples, "rejectedBeforeLimit": rejected,
              "ontologySources": ontology_sources,
              "inspectedRows": len(rows), "canonicalAuthority": False, "writesPerformed": False,
              "blockers": ["MODEL_PROMPT_IDENTITY_UNVERIFIED", "OBO_SYMBOL_DOC_BINDINGS_UNVERIFIED",
                           "SEMANTIC_REVIEW_REQUIRED", "DSPY_LIVE_REPLAY_NOT_RUN"]}
    report["payloadSha256"] = sha(json.dumps(examples, sort_keys=True, separators=(",", ":"),
                                             ensure_ascii=False).encode("utf-8"))
    with out.open("x", encoding="utf-8") as f:
        json.dump(report, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(json.dumps({"examples": len(examples), "rejected": len(rejected),
                      "payloadSha256": report["payloadSha256"]}))


if __name__ == "__main__":
    main()

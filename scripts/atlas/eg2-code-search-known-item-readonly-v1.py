"""Read-only known-item code search over the chunks that have EG2 RTX vectors.

Targets are identifiers defined in exactly one chunk of that subset, so the correct chunk is known
without human labels. Compares PostgreSQL full-text search (as /search/bm25 queries it, plus an
any-term variant) with EG2 dense search on the same chunks. This is not a relevance benchmark.
Query vectors come from the pinned q8 CPU model with the CodeRetrieval query prefix; stored
document vectors are the TensorRT-RTX recipe. No database writes, no GPU, no LLM.
Also writes a blind review sheet (candidates shuffled, retrieval method hidden).

Run from the repo root:  .venv-eg2-gpu/Scripts/python.exe scripts/atlas/eg2-code-search-known-item-readonly-v1.py
"""
from __future__ import annotations

import hashlib
import html
import json
import re
import subprocess
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parents[2]
MODEL = ROOT / "models/embeddinggemma2/onnx-q8"
REP = "semantic_768_eg2_trt_rtx_v1"
QUERY_PREFIX = "task: code retrieval | query: "
TARGETS = 40
SUBSET = (
    "codebase_chunk_eg2_embeddings e JOIN codebase_chunk_index c ON c.id = e.source_id "
    f"WHERE e.representation_id = '{REP}' "
    "AND c.source_revision ~ '^sha256:[0-9a-f]{64}$' "
    "AND c.workspace_revision ~ '^sha256:[0-9a-f]{64}$' "
    "AND e.input_sha256 ~ '^[0-9a-f]{64}$' AND e.input_truncated IS FALSE "
    "AND e.model_revision IS NOT NULL"
)
DEFINITION = re.compile(r"\b(?:function|class|def|func)\s+([a-z][A-Za-z0-9]{9,})\s*[(<:{]")
SECRET = re.compile(
    r"(?i)((?:password|passwd|secret|api[_-]?key|token)[\"' ]*[:=]\s*[\"'])[^\"'\n]{6,}"
    r"|postgres(?:ql)?://[^\s\"']+|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,}|BEGIN [A-Z ]*PRIVATE KEY[\s\S]*"
)


def psql_json(sql: str) -> list:
    script = f"BEGIN READ ONLY;\nSET LOCAL statement_timeout='150s';\nSELECT coalesce(json_agg(t), '[]') FROM ({sql}) t;\nROLLBACK;\n"
    done = subprocess.run(
        ["docker", "exec", "-i", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db",
         "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"],
        input=script.encode("utf-8"), capture_output=True, check=False,
    )
    if done.returncode:
        raise RuntimeError(done.stderr.decode("utf-8", "replace")[:600])
    return json.loads(done.stdout.decode("utf-8"))


def psql_json_rows(sql: str):
    """Stream row JSON from a read-only transaction, avoiding PostgreSQL's 1 GiB json_agg limit."""
    script = (
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n"
        "SET LOCAL statement_timeout='150s';\n"
        f"SELECT row_to_json(t)::text FROM ({sql}) t;\n"
        "ROLLBACK;\n"
    )
    proc = subprocess.Popen(
        ["docker", "exec", "-i", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db",
         "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None
    proc.stdin.write(script.encode("utf-8"))
    proc.stdin.close()
    for raw_line in proc.stdout:
        line = raw_line.decode("utf-8").strip()
        if line:
            yield json.loads(line)
    stderr = proc.stderr.read().decode("utf-8", "replace")
    return_code = proc.wait()
    if return_code:
        raise RuntimeError(stderr[:600])


def literal(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def words(name: str) -> str:
    return " ".join(w.lower() for w in re.findall(r"[A-Z]+(?=[A-Z][a-z]|\d|$)|[A-Z]?[a-z]+|\d+", name))


def main() -> None:
    corpus_chunks = psql_json(f"SELECT count(*)::int AS n FROM {SUBSET}")[0]["n"]
    if corpus_chunks <= 0:
        raise RuntimeError("EG2_SEARCH_COHORT_EMPTY")
    ids: list[str] = []
    paths: list[str] = []
    defined: dict[str, set[str]] = {}
    source_revisions: set[str] = set()
    workspace_revisions: set[str] = set()
    model_revisions: set[str] = set()
    docs = np.empty((corpus_chunks, 768), dtype=np.float32)
    row_count = 0
    rows_sql = (
        f"SELECT e.source_id::text AS id, c.relative_path AS path, c.content, e.embedding::text AS v, "
        f"c.source_revision, c.workspace_revision, e.model_revision, e.input_sha256 "
        f"FROM {SUBSET} ORDER BY e.source_id"
    )
    for row in psql_json_rows(rows_sql):
        if row_count >= corpus_chunks:
            raise RuntimeError("EG2_COHORT_CHANGED_DURING_READBACK")
        vector = np.asarray(json.loads(row["v"]), dtype=np.float32)
        if vector.shape != (768,) or not np.isfinite(vector).all():
            raise RuntimeError("EG2_DOCUMENT_VECTOR_INVALID")
        docs[row_count] = vector
        ids.append(row["id"])
        paths.append(row["path"])
        source_revisions.add(row["source_revision"])
        workspace_revisions.add(row["workspace_revision"])
        model_revisions.add(row["model_revision"])
        for name in DEFINITION.findall(row.get("content") or ""):
            defined.setdefault(name, set()).add(row["id"])
        row_count += 1
    if row_count != corpus_chunks:
        raise RuntimeError("EG2_COHORT_COUNT_CHANGED_DURING_READBACK")
    index = {source_id: ordinal for ordinal, source_id in enumerate(ids)}
    docs /= np.linalg.norm(docs, axis=1, keepdims=True)

    eligible = [n for n, owners in defined.items() if len(owners) == 1 and len(words(n).split()) >= 3]
    names = sorted(eligible, key=lambda n: hashlib.md5(n.encode()).hexdigest())[:TARGETS]

    tokenizer = Tokenizer.from_file(str(MODEL / "tokenizer.json"))
    tokenizer.enable_truncation(512)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 8
    options.enable_cpu_mem_arena = False
    options.enable_mem_pattern = False
    session = ort.InferenceSession(str(MODEL / "onnx/model_quantized.onnx"), options, providers=["CPUExecutionProvider"])
    empty = np.zeros((0, 512), np.float32)

    def dense(query: str) -> list[str]:
        token_ids = np.array([tokenizer.encode(QUERY_PREFIX + query).ids], np.int64)
        vector = session.run(["sentence_embedding"], {
            "input_ids": token_ids, "attention_mask": np.ones_like(token_ids),
            "image_features": empty, "video_features": empty, "audio_features": empty})[0][0]
        scores = docs @ (vector / np.linalg.norm(vector))
        return [ids[k] for k in np.argsort(-scores)[:10]]

    def lexical(query: str, any_term: bool) -> list[str]:
        tsquery = f"websearch_to_tsquery('english', {literal(query)})"
        if any_term:
            tsquery = f"replace(plainto_tsquery('english', {literal(query)})::text, ' & ', ' | ')::tsquery"
        rows = psql_json(
            f"SELECT e.source_id::text AS id FROM {SUBSET} AND c.search_vector @@ {tsquery} "
            f"ORDER BY ts_rank_cd(c.search_vector, {tsquery}, 32) DESC, e.source_id LIMIT 10")
        return [r["id"] for r in rows]

    results = []
    for number, name in enumerate(names, 1):
        target = next(iter(defined[name]))
        for form, query in (("exact_name", name), ("split_words", words(name))):
            lanes = {"fts_all_terms": lexical(query, False), "fts_any_term": lexical(query, True), "eg2_dense": dense(query)}
            results.append({"queryId": f"KI-{number:02d}-{form}", "form": form, "query": query, "targetId": target,
                            "targetPath": paths[index[target]], "lanes": lanes})

    summary = {}
    for form in ("exact_name", "split_words"):
        subset = [r for r in results if r["form"] == form]
        summary[form] = {}
        for lane in ("fts_all_terms", "fts_any_term", "eg2_dense"):
            ranks = [r["lanes"][lane].index(r["targetId"]) + 1 if r["targetId"] in r["lanes"][lane] else 0 for r in subset]
            summary[form][lane] = {
                "queries": len(subset),
                "targetFirst": sum(k == 1 for k in ranks),
                "targetInTop10": sum(k > 0 for k in ranks),
                "mrrAt10": round(sum(1 / k for k in ranks if k) / len(subset), 3),
                "noResults": sum(not r["lanes"][lane] for r in subset),
            }

    candidate_ids = sorted({chunk_id for result in results for lane in result["lanes"].values()
                            for chunk_id in lane[:10]} | {result["targetId"] for result in results})
    if any(not re.fullmatch(r"[0-9a-fA-F-]{36}", chunk_id) for chunk_id in candidate_ids):
        raise RuntimeError("EG2_CANDIDATE_ID_INVALID")
    candidate_array = "ARRAY[" + ",".join(literal(chunk_id) for chunk_id in candidate_ids) + "]::uuid[]"
    candidate_rows = psql_json(
        f"SELECT e.source_id::text AS id, c.relative_path AS path, c.source_revision, c.workspace_revision, "
        f"c.content_hash, e.input_sha256, e.model_revision, e.representation_id "
        f"FROM {SUBSET} AND e.source_id = ANY({candidate_array})"
    ) if candidate_ids else []
    candidate_refs = {row["id"]: row for row in candidate_rows}
    if set(candidate_ids) != set(candidate_refs):
        raise RuntimeError("EG2_CANDIDATE_IDENTITY_READBACK_MISMATCH")
    for result in results:
        result["candidateEvidence"] = [candidate_refs[chunk_id] for lane in result["lanes"].values()
                                       for chunk_id in lane[:10]]

    stamp = time.strftime("%Y%m%dT%H%M%S")
    receipt = {
        "schema": "atlas.eg2-code-search-known-item.v1", "representationId": REP, "corpusChunks": len(ids),
        "cohortQualification": "SOURCE_WORKSPACE_AND_INPUT_SHA256_VALID; INPUTS_UNTRUNCATED",
        "sourceRevisionCount": len(source_revisions), "workspaceRevisionCount": len(workspace_revisions),
        "modelRevisions": sorted(model_revisions),
        "eligibleIdentifiers": len(eligible), "targets": len(names),
        "queryEncoder": "onnx-community/embeddinggemma-2-ONNX q8 CPU, CodeRetrieval prefix",
        "limits": ["Known-item only: another chunk may also be a good answer.",
                   "Targets are single-definition identifiers; no natural-language questions.",
                   "Full-text search is restricted to the same chunks as dense search."],
        "summary": summary, "results": results, "writesPerformed": False, "canonicalAuthority": False,
    }
    receipt_path = ROOT / f".tmp/review/eg2-code-search-known-item-{stamp}.json"
    receipt_path.write_text(json.dumps(receipt, indent=1), encoding="utf-8")

    review_ids = sorted({chunk_id for result in results if result["form"] == "split_words"
                         for lane in result["lanes"].values() for chunk_id in lane[:5]})
    if any(not re.fullmatch(r"[0-9a-fA-F-]{36}", chunk_id) for chunk_id in review_ids):
        raise RuntimeError("EG2_REVIEW_CANDIDATE_ID_INVALID")
    review_array = "ARRAY[" + ",".join(literal(chunk_id) for chunk_id in review_ids) + "]::uuid[]"
    review_rows = psql_json(
        f"SELECT e.source_id::text AS id, c.relative_path AS path, c.content "
        f"FROM {SUBSET} AND e.source_id = ANY({review_array})"
    ) if review_ids else []
    review_by_id = {row["id"]: row for row in review_rows}
    if set(review_ids) != set(review_by_id):
        raise RuntimeError("EG2_REVIEW_CANDIDATE_READBACK_MISMATCH")

    cards = []
    for r in (r for r in results if r["form"] == "split_words"):
        pool = {i for lane in r["lanes"].values() for i in lane[:5]}
        ordered = sorted(pool, key=lambda i: hashlib.md5((r["queryId"] + i).encode()).hexdigest())
        items = []
        for chunk_id in ordered:
            row = review_by_id[chunk_id]
            snippet = SECRET.sub(lambda m: (m.group(1) or "") + "[REDACTED]", row["content"] or "")[:900]
            grades = "".join(f'<label><input type="radio" name="{r["queryId"]}|{chunk_id}" value="{g}"> {t}</label> '
                             for g, t in ((2, "answers it"), (1, "related"), (0, "not relevant")))
            items.append(f"<details open><summary>{html.escape(row['path'])}</summary><pre>{html.escape(snippet)}</pre>{grades}</details>")
        cards.append(f"<section><h2>{r['queryId']}: {html.escape(r['query'])}</h2>{''.join(items)}</section>")
    sheet = f"""<!doctype html><meta charset="utf-8"><title>EG2 code search review</title>
<style>body{{font:14px system-ui;max-width:900px;margin:auto;padding:16px}}pre{{white-space:pre-wrap;background:#f4f4f4;padding:8px;max-height:220px;overflow:auto}}button{{position:sticky;top:8px;padding:8px}}</style>
<p>Grade each result for the query. The search method is hidden. Answers are saved in this browser; use Export when done.</p>
<button onclick="exportGrades()">Export JSONL</button>{''.join(cards)}
<script>const K='eg2-review-{stamp}';const saved=JSON.parse(localStorage.getItem(K)||'{{}}');
for(const el of document.querySelectorAll('input')){{if(saved[el.name]===el.value)el.checked=true;el.onchange=()=>{{saved[el.name]=el.value;localStorage.setItem(K,JSON.stringify(saved))}}}}
function exportGrades(){{const lines=Object.entries(saved).map(([k,v])=>{{const[queryId,chunkId]=k.split('|');return JSON.stringify({{queryId,chunkId,grade:Number(v)}})}});const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([lines.join('\\n')]));a.download='eg2-code-search-grades.jsonl';a.click()}}</script>"""
    sheet_path = ROOT / f".tmp/review/eg2-code-search-review-{stamp}.html"
    sheet_path.write_text(sheet, encoding="utf-8")

    print(json.dumps({"corpusChunks": len(ids), "eligibleIdentifiers": len(eligible), "targets": len(names), "summary": summary}, indent=1))
    print("receipt", receipt_path.relative_to(ROOT).as_posix(), hashlib.sha256(receipt_path.read_bytes()).hexdigest())
    print("review sheet", sheet_path.relative_to(ROOT).as_posix(), "redactions", sheet.count("[REDACTED]"))


if __name__ == "__main__":
    main()

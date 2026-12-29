"""Enrich stratified-100-human-review-sheet.csv with contextual summaries & clues (read-only PG18).

Prefers existing PG18 public.openspec_task_summary_v1 rows (ORNITH > EXTRACTIVE); falls back to a
deterministic extractive summary + cited paths + alias keywords for tasks not in the PG18 table.
Updates checksums.sha256.json; zero database writes.
"""
from __future__ import annotations

import csv
import hashlib
import importlib.util
import json
import pathlib
import re
from collections import Counter

import psycopg

ROOT = pathlib.Path(__file__).resolve().parents[3]
OUT_DIR = ROOT / ".tmp/atlas/wave40-seven-task-pipeline-v1/out"
NDJSON_PATH = ROOT / "docs/reports/openspec-all-tasks-export-v1.ndjson"

_nlp_spec = importlib.util.spec_from_file_location(
    "nlp_canary", ROOT / "scripts/atlas/task-validation/build-task-nlp-canary-v1.py"
)
_nlp = importlib.util.module_from_spec(_nlp_spec)
_nlp_spec.loader.exec_module(_nlp)


def load_pg_url() -> str:
    for ep in (".env", "sveltekit-frontend/.env", ".env.local", "sveltekit-frontend/.env.local"):
        p = ROOT / ep
        if p.exists():
            for line in p.read_text(encoding="utf-8", errors="ignore").splitlines():
                m = re.match(r"^\s*(DATABASE_URL|POSTGRES_URL)\s*=\s*['\"]?([^'\"\s]+)['\"]?\s*$", line)
                if m:
                    return m.group(2)
    raise RuntimeError("DATABASE_URL not found")


def extractive_fallback(change: str, status: str, full_text: str) -> tuple[str, list[str]]:
    clean = re.sub(r"\s+", " ", (full_text or "").strip())
    # First sentence or clause up to 220 chars
    m = re.match(r"^(.{30,220}?[.!?])(?:\s|$)", clean)
    lead = m.group(1) if m else clean[:220]
    refs = sorted(set(re.findall(r"`([^`]{3,80})`", clean)))[:4]
    kws = []
    for name, pat in _nlp.ALIASES.items():
        if re.search(r"(?<![A-Za-z0-9])(?:" + pat + r")(?![A-Za-z0-9])", clean, re.IGNORECASE):
            kws.append(name)
    suffix = f" [refs: {', '.join(refs)}]" if refs else ""
    summary = f"[{change} | {status}] {lead}{suffix}"
    return summary[:360], sorted(set(kws + [r for r in refs if "/" not in r and len(r) <= 32]))[:8]


def main() -> None:
    rows_100 = [json.loads(l) for l in (OUT_DIR / "stratified-100-tasks.jsonl").read_text(encoding="utf-8").splitlines()]
    wanted_ids = {r["taskId"] for r in rows_100}

    # Load full task text from NDJSON for the 100 tasks
    full_text_by_id: dict[str, str] = {}
    with NDJSON_PATH.open(encoding="utf-8") as fh:
        for line in fh:
            d = json.loads(line)
            if d.get("taskId") in wanted_ids:
                full_text_by_id[d["taskId"]] = d.get("text") or ""

    # Build exact join keys matching openspec_task_summary_v1:
    # canonical_task_key_candidate = "<change>:<line>" (no 'L') and source_ref = "<path>#L<line>"
    key_no_l_by_id = {r["taskId"]: f"{r.get('change')}:{r.get('line')}" for r in rows_100}
    src_line_by_id = {r["taskId"]: f"{r.get('sourceRef')}#L{r.get('line')}" for r in rows_100}
    lookup_keys = sorted(set(key_no_l_by_id.values()))
    lookup_src_lines = sorted(set(src_line_by_id.values()))

    pg_by_key: dict[str, dict] = {}
    pg_by_src_line: dict[str, dict] = {}
    with psycopg.connect(load_pg_url(), autocommit=False) as conn:
        with conn.cursor() as cur:
            cur.execute("SET TRANSACTION READ ONLY")
            cur.execute(
                """
                SELECT canonical_task_key_candidate, source_ref, change_id, summary_kind,
                       summary_text, keywords, triage_class, cluster_id
                FROM public.openspec_task_summary_v1
                WHERE canonical_task_key_candidate = ANY(%s)
                   OR source_ref = ANY(%s)
                ORDER BY CASE WHEN summary_kind = 'ORNITH' THEN 0 ELSE 1 END,
                         updated_at DESC,
                         summary_revision DESC
                """,
                (lookup_keys, lookup_src_lines),
            )
            for ck, sref, cid, kind, stxt, kws, triage, clus in cur.fetchall():
                rec = {
                    "kind": kind,
                    "summary": (stxt or "").strip(),
                    "keywords": kws if isinstance(kws, list) else [],
                    "triageClass": triage or "",
                    "clusterId": "" if clus is None else str(clus),
                }
                if ck and ck not in pg_by_key:
                    pg_by_key[ck] = rec
                if sref and sref not in pg_by_src_line:
                    pg_by_src_line[sref] = rec
        conn.rollback()

    src_counts = Counter()
    csv_path = OUT_DIR / "stratified-100-human-review-sheet.csv"
    with csv_path.open("w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh)
        w.writerow([
            "taskId", "change", "status", "sourceRef", "line", "sourceShaMatchesExport",
            "summarySource", "taskSummary", "contextKeywords", "triageClass", "clusterId",
            "taskTextPreview",
            "catalogA_decision", "catalogA_top1", "catalogA_cos", "catalogA_margin",
            "catalogB_decision", "catalogB_top1", "catalogB_cos", "catalogB_margin",
            "humanApprovedConcept", "reviewNotes",
        ])
        for r in rows_100:
            tid = r["taskId"]
            full_txt = full_text_by_id.get(tid) or r.get("taskTextPreview") or ""
            fb_sum, fb_kws = extractive_fallback(r.get("change") or "", r.get("status") or "", full_txt)
            pg_hit = pg_by_key.get(key_no_l_by_id[tid]) or pg_by_src_line.get(src_line_by_id[tid])
            if pg_hit and pg_hit["summary"]:
                sum_src = f"PG18_{pg_hit['kind']}"
                summary_txt = re.sub(r"\s+", " ", pg_hit["summary"])[:360]
                kws_merged = sorted(set([str(k) for k in pg_hit["keywords"][:6]] + fb_kws))[:8]
                triage = pg_hit["triageClass"]
                clus = pg_hit["clusterId"]
            else:
                sum_src = "EXTRACTIVE_FALLBACK"
                summary_txt = fb_sum
                kws_merged = fb_kws
                triage = ""
                clus = ""
            src_counts[sum_src] += 1
            w.writerow([
                tid, r.get("change"), r.get("status"), r.get("sourceRef"), r.get("line"),
                r.get("sourceShaMatchesExport"),
                sum_src, summary_txt, ", ".join(kws_merged), triage, clus,
                (r.get("taskTextPreview") or "").replace("\n", " "),
                r.get("decision"), r.get("top1Concept"), r.get("top1Cosine"), r.get("marginTop1Top2"),
                r.get("balancedDecision"), r.get("balancedTop1Concept"), r.get("balancedTop1Cosine"), r.get("balancedMarginTop1Top2"),
                "", "",
            ])

    # Refresh checksums.sha256.json so integrity tests stay 100% synced
    chk_path = OUT_DIR / "checksums.sha256.json"
    checksums = json.loads(chk_path.read_text(encoding="utf-8"))
    raw = csv_path.read_bytes()
    checksums["stratified-100-human-review-sheet.csv"] = {
        "bytes": len(raw),
        "sha256": "sha256:" + hashlib.sha256(raw).hexdigest(),
    }
    chk_path.write_text(json.dumps(checksums, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps({
        "csvPath": str(csv_path.relative_to(ROOT)),
        "rows": len(rows_100),
        "summarySources": dict(src_counts),
        "csvSha256": checksums["stratified-100-human-review-sheet.csv"]["sha256"],
        "csvBytes": len(raw),
        "databaseWrites": 0,
    }, indent=1))


if __name__ == "__main__":
    main()

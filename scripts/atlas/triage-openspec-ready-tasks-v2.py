#!/usr/bin/env python3
"""Non-destructive v2 rule-based triage of the 6,420 DAG-ready OpenSpec tasks.

Reads parallel-session repo-analysis/openspec-taskboard/dag/ready-tasks.json + board-shards/
+ sample-for-review.json read-only, and writes strictly under .tmp/atlas/wave16-triage-v2/.
Fixes the 5 regex bugs observed on the 60-item spot-check:
  1. Split standing policy verbs (keep/preserve/avoid/prevent/treat/prefer) -> DECISION_INVARIANT
  2. Add SUPERSEDED for '(Original ... superseded ...)' text
  3. Do not treat uppercase hyphenated task IDs (RECEIPT-WRITER-01) as NOTE_START prefixes
  4. Strip '**ID — title:**', lowercase-suffix IDs, and '(NOT_STARTED):'; add save/scope/backfill/shadow comparison
  5. Avoid partial parenthetical defers ('(TRACE deferred)') and embedded 'human review' inside doc/status lines
"""
from __future__ import annotations

import glob
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

import simdjson

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / "repo-analysis" / "openspec-taskboard"
OUT_DIR = ROOT / ".tmp" / "atlas" / "wave16-triage-v2"

I = re.I
NUM = re.compile(r"^[\s*`#>\-]*\d+[A-Za-z]?(\.\d+[A-Za-z]?)*[.)\s:]+")
BOLD_HEADER = re.compile(r"^\*\*[^*]{2,80}[:—–\-]\*\*\s*|^\*\*[^*]{2,80}\*\*\s*[:—–\-]?\s*")
TASK_ID = re.compile(r"^(`[^`]+`|[A-Z][A-Z0-9]*(?:[-_.][A-Za-z0-9]+)+(?:\s*/\s*[A-Z][A-Z0-9]*(?:[-_.][A-Za-z0-9]+)+)*)\s*(?:\([^)]{1,40}\))?\s*[:—–\-]?\s*")
DATED_STATUS = re.compile(r"^20\d\d-\d\d-\d\d\b")
SUPERSEDED = re.compile(r"^\(original\b[^)]*\bsuperseded\b|\bsuperseded\s+by\b", I)
NOTE_START = re.compile(r"^(DEC|NOTE|STATUS|CORRECTION|RESULT|FINDING|OBSERVED|RECEIPT|PARTIAL|DONE|CLOSED|SUPERSEDED|VALIDATION)\s*[:—–\s]", I)
STATUS_START = re.compile(r"^(not|no|partially|currently|already|real gap|nothing|none|still)\b|\b(currently (fails|stale|blocked)|real gap found|no .* binary on this machine)\b", I)
POLICY_VERB = re.compile(r"^(keep|preserve|avoid|prevent|treat|prefer)\b", I)
HUMAN_STRONG = re.compile(
    r"^(operator decision|owner decision|human[- ]?authori[sz]|operator[- ]?authori[sz]|decision required|"
    r"requires? (an )?(explicit )?(operator|human)|migration owner reviews)|"
    r"\b(owner decision:|operator decision:|explicit operator authorization|human-reviewed retain/reject|"
    r"ask the (operator|user)|operator decision, not (wired|fixed)|run only with an explicitly authorized)\b",
    I,
)
DEFER_STRONG = re.compile(
    r"^(explicitly deferred|deferred\b)|\b(deferred this session|deferred to\b|deferred;|remains? (deferred|blocked)|waiting (on|for)|blocked (on|by|until)|do not reopen|not started until)\b",
    I,
)
WORK_VERB = re.compile(
    r"^(implement|add|build|create|wire|prove|run|verify|write|fix|replace|compare|generate|define|extend|document|record|migrate|reconcile|resolve|audit|measure|export|populate|backfill|pin|gate|expose|route|normalize|validate|update|introduce|ensure|make|use|reuse|move|archive|rename|register|emit|persist|bind|split|merge|remove|test|benchmark|inspect|review|check|confirm|design|draft|port|mirror|replay|seal|stamp|wrap|enforce|require|reject|return|surface|schedule|train|evaluate|rank|classify|index|enrich|produce|publish|map|connect|integrate|expand|reduce|refactor|consolidate|calibrate|freeze|decide|establish|complete|identify|read|re-run|rerun|re-verify|reopen|choose|select|limit|cap|apply|finish|close|land|ship|start|stop|load|fetch|parse|compile|collect|capture|attach|assert|declare|derive|extract|score|sort|tag|trace|upgrade|install|enable|disable|unblock|backport|rebuild|rewrite|simplify|cut|hand|release|restore|rotate|save|scope|offline shadow comparison)\b",
    I,
)
WORK_COLON_PHRASE = re.compile(r"\b(backfill|shadow (?:retrieval )?evaluation|shadow comparison|offline shadow|embedding lineage census|memory policy)\b", I)
STATUS_NUMS = re.compile(r"(\d[\d,]*\s*/\s*\d[\d,]*|\b\d[\d,.]*\s*%|\bcurrent(ly)?\b.{0,60}\b(is|are|was|reports?)\b|\b(verified|measured|observed|found|reported) (on|at|in)\b|\bas of 20\d\d)", I)


def strip_wrappers(text: str) -> str:
    s = (text or "").strip()
    s = NUM.sub("", s, count=1).strip()
    s = BOLD_HEADER.sub("", s, count=1).strip()
    s = s.replace("**", "").lstrip(" `#>-")
    # Preserve hyphenated task ID detection vs NOTE_START
    body = TASK_ID.sub("", s, count=1).strip(" :—–-`*") or s
    return body


def classify_v2(text: str) -> tuple[str, str]:
    s = (text or "").strip()
    if SUPERSEDED.search(s[:180]):
        return "SUPERSEDED", "superseded-marker"
    if DATED_STATUS.match(s):
        return "STATUS_NOTE", "dated-status-line"
    # Check NOTE_START only when NOT a hyphenated uppercase task ID (e.g. RECEIPT-WRITER-01)
    if NOTE_START.match(s) and not re.match(r"^[A-Z]+-[A-Z0-9-]+", s):
        return "STATUS_NOTE", "note-prefix"

    body = strip_wrappers(s)
    # Strip trailing parenthetical defers like '(TRACE deferred)' before checking DEFERRED
    s_no_paren_defer = re.sub(r"\([^)]*\bdeferred\b[^)]*\)", "", s, flags=I)

    s_clean = s.replace("**", "").strip()
    if HUMAN_STRONG.search(s_clean[:260]):
        return "HUMAN_GATE", "human-authority-anchored"
    if POLICY_VERB.match(body):
        return "DECISION_INVARIANT", "policy-verb"
    s_no_paren_defer = re.sub(r"\([^)]*\bdeferred\b[^)]*\)", "", s_clean, flags=I)
    if DEFER_STRONG.search(s_no_paren_defer[:260]):
        return "DEFERRED", "deferred-anchored"
    if STATUS_START.search(body[:120]) and not WORK_VERB.match(body):
        return "STATUS_NOTE", "status-start"
    if WORK_VERB.match(body):
        return "WORK_ITEM", "leading-work-verb"
    if WORK_COLON_PHRASE.search(s[:140]) and not STATUS_START.search(body[:80]):
        return "WORK_ITEM", "work-noun-phrase"
    if STATUS_NUMS.search(s):
        return "STATUS_NOTE", "status-numbers"
    if re.search(r"^(?:do not|never)\s+(?:run|use|prune|drop)\b", body, I):
        return "DECISION_INVARIANT", "guardrail-imperative"
    return "UNCLASSIFIED", "no-rule"


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    ready = json.loads((BASE / "dag/ready-tasks.json").read_text(encoding="utf8"))
    want = {t["taskKey"] for t in ready}
    parser, full = simdjson.Parser(), {}
    for f in sorted(glob.glob(str(BASE / "board-shards/tasks-*.ndjson"))):
        with open(f, "rb") as fh:
            for line in fh:
                if line.strip():
                    d = parser.parse(line).as_dict()
                    if d["taskKey"] in want:
                        full[d["taskKey"]] = d

    rows = []
    for t in ready:
        f = full[t["taskKey"]]
        c, rule = classify_v2(f["text"])
        rows.append({
            "taskKey": t["taskKey"],
            "change": t["change"],
            "mutationClass": t["mutationClass"],
            "class": c,
            "rule": rule,
            "fanout": t["fanout"],
        })

    counts = Counter(r["class"] for r in rows)
    by_rule = Counter(r["rule"] for r in rows)
    v1_sample = json.loads((BASE / "dag/sample-for-review.json").read_text(encoding="utf8"))
    v1_report = json.loads((BASE / "dag/triage-report.json").read_text(encoding="utf8"))

    v2_map = {r["taskKey"]: r for r in rows}
    sample_diff = []
    changed = 0
    for item in v1_sample:
        new_r = v2_map.get(item["taskKey"])
        new_c = new_r["class"] if new_r else "MISSING"
        new_rule = new_r["rule"] if new_r else "missing"
        if new_c != item["class"]:
            changed += 1
        sample_diff.append({
            "taskKey": item["taskKey"],
            "v1Class": item["class"],
            "v2Class": new_c,
            "v2Rule": new_rule,
            "changed": new_c != item["class"],
            "text": item["text"][:140],
        })

    wb = defaultdict(list)
    for r in rows:
        if r["class"] == "WORK_ITEM":
            wb[(r["change"], r["mutationClass"])].append(r)

    report = {
        "schema": "atlas.openspec-ready-triage.v2",
        "canonicalAuthority": False,
        "writesOutsideTmp": 0,
        "modelCalls": 0,
        "ready": len(rows),
        "v1ByClass": v1_report["byClass"],
        "v2ByClass": dict(counts),
        "v2ByRule": dict(by_rule),
        "unclassifiedDelta": counts.get("UNCLASSIFIED", 0) - v1_report["byClass"].get("UNCLASSIFIED", 0),
        "workItemsByMutation": dict(Counter(r["mutationClass"] for r in rows if r["class"] == "WORK_ITEM")),
        "sample60ChangedCount": changed,
        "sample60ChangedItems": [x for x in sample_diff if x["changed"]],
    }
    (OUT_DIR / "triage-v2.json").write_text(json.dumps(rows, separators=(",", ":")), encoding="utf8")
    (OUT_DIR / "sample-60-v1-vs-v2.json").write_text(json.dumps(sample_diff, indent=2) + "\n", encoding="utf8")
    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()

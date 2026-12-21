#!/usr/bin/env python
"""Rule-based triage of the DAG-ready OpenSpec tasks: WORK_ITEM / HUMAN_GATE / STATUS_NOTE / DEFERRED / UNCLASSIFIED.
Deterministic regex rules (first match wins, order below), no model calls, no writes outside repo-analysis/.
Output is a proposal for human spot-check (sample-for-review.json); only WORK_ITEM is regrouped into batches.
Usage: py -3.13 scripts/atlas/triage-openspec-ready-tasks-v1.py
"""
import glob, json, random, re
from collections import Counter, defaultdict
from pathlib import Path
import simdjson

BASE = Path(__file__).resolve().parents[2] / "repo-analysis/openspec-taskboard"
ready = json.loads((BASE / "dag/ready-tasks.json").read_text(encoding="utf8"))
want = {t["taskKey"] for t in ready}
parser, full = simdjson.Parser(), {}
for f in sorted(glob.glob(str(BASE / "board-shards/tasks-*.ndjson"))):
    for line in open(f, "rb"):
        if line.strip():
            d = parser.parse(line).as_dict()
            if d["taskKey"] in want:
                full[d["taskKey"]] = d

I = re.I
HUMAN = re.compile(r"\b(human|operator|owner|user)[- ]?(authori[sz]|approv|decision|review|grant|rotat|run|own)|operator-owned|requires? (an )?(explicit )?(operator|human)|explicit(ly)? (operator )?(authori[sz]|approv)|needs? (an )?(operator|human)|ask the (operator|user)", I)
DEFER = re.compile(r"\b(deferred|defer until|out of scope|not started until|after phase 20|do not (run|start|proceed)|remains? (deferred|blocked)|waiting (on|for)|blocked (on|by|until))\b", I)
STATUS = re.compile(r"(\d[\d,]*\s*/\s*\d[\d,]*|\b\d[\d,.]*\s*%|\bcurrent(ly)?\b.{0,60}\b(is|are|was|reports?)\b|\b(verified|measured|observed|found|reported) (on|at|in)\b|\bas of 20\d\d)", I)
NOTE_START = re.compile(r"^(DEC|NOTE|STATUS|CORRECTION|RESULT|FINDING|OBSERVED|RECEIPT|PARTIAL|DONE|CLOSED|SUPERSEDED)\b", I)
VERB = re.compile(r"^(implement|add|build|create|wire|prove|run|verify|write|fix|replace|compare|generate|define|extend|document|record|keep|migrate|reconcile|resolve|audit|measure|export|populate|backfill|pin|gate|expose|route|normalize|validate|update|introduce|ensure|make|use|reuse|move|archive|rename|register|emit|persist|bind|split|merge|remove|test|benchmark|inspect|review|check|confirm|design|draft|port|mirror|replay|seal|stamp|wrap|enforce|require|reject|return|surface|schedule|train|evaluate|rank|classify|index|enrich|produce|publish|map|connect|integrate|expand|reduce|refactor|consolidate|calibrate|freeze|decide|establish|complete|preserve|identify|read|re-run|rerun|re-verify|reopen|prefer|choose|select|limit|cap|prevent|avoid|treat|apply|finish|close|land|ship|start|stop|load|fetch|parse|compile|collect|capture|attach|assert|declare|derive|extract|score|sort|tag|trace|upgrade|install|enable|disable|unblock|backport|rebuild|rewrite|simplify|split|cut|hand|release|restore|rotate)\b", I)
ID = re.compile(r"^(`[^`]+`|[A-Z][A-Z0-9]*(?:[-_.][A-Za-z0-9]+)+)\s*[:—–\-]?\s*")

NUM = re.compile(r"^[\s*`#>\-]*\d+(\.\d+)*[.)]?\s+")
STATUS_START = re.compile(r"^(not|no|partially|currently|already|real gap|nothing|none|still)\b|\b(currently (fails|stale|blocked)|real gap found)\b", I)

def classify(text):
    s = (text or "").strip()
    n = NUM.sub("", s, count=1)
    n = n.replace("**", "").lstrip(" `#>-")
    body = ID.sub("", n, count=1).strip(" :—–-`*") or n
    if STATUS_START.search(body[:120]) and not VERB.match(body): return "STATUS_NOTE", "status-start"
    if NOTE_START.match(s) or NOTE_START.match(body): return "STATUS_NOTE", "note-prefix"
    if HUMAN.search(s): return "HUMAN_GATE", "human-authority-phrase"
    if DEFER.search(s): return "DEFERRED", "deferred-phrase"
    if VERB.match(body): return ("STATUS_NOTE", "verb+status-numbers") if STATUS.search(s) and re.search(r"\b(is|are|was)\b.{0,40}\d", s[:200]) and not re.match(r"^(prove|verify|run|compare|measure|audit)", body, I) else ("WORK_ITEM", "leading-verb")
    if STATUS.search(s): return "STATUS_NOTE", "status-numbers"
    return "UNCLASSIFIED", "no-rule"

rows = []
for t in ready:
    f = full[t["taskKey"]]
    c, rule = classify(f["text"])
    rows.append({"taskKey": t["taskKey"], "change": t["change"], "mutationClass": t["mutationClass"], "class": c, "rule": rule, "fanout": t["fanout"]})
(BASE / "dag/triage.json").write_text(json.dumps(rows, separators=(",", ":")), encoding="utf8")

counts = Counter(r["class"] for r in rows)
rng = random.Random(7)
sample = []
for c in counts:
    pool = [r for r in rows if r["class"] == c]
    for r in rng.sample(pool, min(12, len(pool))):
        sample.append({"class": c, "rule": r["rule"], "taskKey": r["taskKey"], "text": full[r["taskKey"]]["text"][:220], "humanVerdict": None})
(BASE / "dag/sample-for-review.json").write_text(json.dumps(sample, indent=1), encoding="utf8")

wb = defaultdict(list)
for r in rows:
    if r["class"] == "WORK_ITEM": wb[(r["change"], r["mutationClass"])].append(r)
RISK = {"READ_ONLY": 0, "LOCAL_ARTIFACT": 1, "CODE_ONLY": 2, "PROJECTION_WRITE": 3, "CACHE_WRITE": 3, "DB_WRITE": 4, "GRAPHIFY_RUN": 4, "DDL": 5}
batches = []
for (chg, mc), ts in wb.items():
    for i in range(0, len(ts), 20):
        part = ts[i:i + 20]
        batches.append({"batchId": f"{chg}:{mc}:{i // 20 + 1}", "change": chg, "mutationClass": mc, "riskTier": RISK.get(mc, 5), "size": len(part),
                        "maxFanout": max(x["fanout"] for x in part), "schedulerPermission": "NOT_SELECTED", "taskKeys": [x["taskKey"] for x in part]})
batches.sort(key=lambda b: (b["riskTier"], -b["maxFanout"], -b["size"], b["batchId"]))
(BASE / "dag/batches-work-items.json").write_text(json.dumps(batches, separators=(",", ":")), encoding="utf8")
rep = {"schema": "atlas.openspec-ready-triage.v1", "canonicalAuthority": False, "ready": len(rows), "byClass": dict(counts),
       "byRule": dict(Counter(r["rule"] for r in rows)), "workItemBatches": len(batches),
       "workItemsByMutation": dict(Counter(r["mutationClass"] for r in rows if r["class"] == "WORK_ITEM")),
       "precisionNote": "UNMEASURED until sample-for-review.json humanVerdict fields are filled", "modelCalls": 0}
(BASE / "dag/triage-report.json").write_text(json.dumps(rep, indent=1), encoding="utf8")
print(json.dumps(rep, indent=1))

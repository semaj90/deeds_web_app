#!/usr/bin/env python
"""OpenSpec task DAG: simdjson shard parse -> dependency resolution -> NetworkX analysis -> DAG shards,
ready tasks, change x mutationClass batches and a compaction handoff. Derived, canonicalAuthority:false.
No DB/cache/model writes. Every task stays schedulerPermission NOT_SELECTED; "ready" means dependency-free
and ACTIONABLE, never selected. Dependencies resolve through the declared ID that starts a task's text;
an unresolved or ambiguous dependency keeps the task out of the ready set (fail closed).
Usage: py -3.13 scripts/atlas/build-openspec-task-dag-v1.py
"""
import glob, json, re, hashlib
from collections import Counter, defaultdict
from pathlib import Path
import networkx as nx
import simdjson

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / "repo-analysis/openspec-taskboard"
OUT = BASE / "dag"
OUT.mkdir(parents=True, exist_ok=True)
MAX = 9_000_000
KEEP = ("taskKey", "change", "line", "state", "executionState", "lane", "mutationClass", "priority",
        "waveId", "controllerBlockerKey", "declaredDependencies", "effectiveDependencies", "text", "source")

parser = simdjson.Parser()
tasks = []
for f in sorted(glob.glob(str(BASE / "board-shards/tasks-*.ndjson"))):
    with open(f, "rb") as fh:
        for line in fh:
            if line.strip():
                d = parser.parse(line).as_dict()
                tasks.append({k: d.get(k) for k in KEEP})
ID = re.compile(r"^([A-Z][A-Z0-9]*(?:[-_.][A-Za-z0-9]+)+)")
by_id = defaultdict(list)
for t in tasks:
    m = ID.match(t["text"] or "")
    t["declaredId"] = m.group(1) if m else None
    if t["declaredId"]:
        by_id[t["declaredId"]].append(t)

def resolve(t, dep):
    c = by_id.get(dep, [])
    if len(c) == 1:
        return c[0], "RESOLVED"
    same = [x for x in c if x["change"] == t["change"]]
    if len(same) == 1:
        return same[0], "RESOLVED_SAME_CHANGE"
    return None, ("AMBIGUOUS" if c else "UNKNOWN_ID")

G = nx.DiGraph()
open_tasks = [t for t in tasks if t["state"] == "OPEN"]
for t in open_tasks:
    G.add_node(t["taskKey"])
stat, blocked, unresolved = Counter(), {}, []
for t in open_tasks:
    for dep in t["effectiveDependencies"] or []:
        tgt, how = resolve(t, dep)
        if tgt is None:
            stat[how] += 1; blocked.setdefault(t["taskKey"], []).append((dep, how)); continue
        if tgt["state"] == "DONE":
            stat["SATISFIED_DONE"] += 1; continue
        if tgt["taskKey"] == t["taskKey"]:
            stat["SELF"] += 1; continue
        G.add_edge(tgt["taskKey"], t["taskKey"])  # dep -> dependent
        stat["EDGE_OPEN_TO_OPEN"] += 1

is_dag = nx.is_directed_acyclic_graph(G)
cycles = [] if is_dag else [c for c in nx.simple_cycles(G, length_bound=6)][:20]
condensed = G if is_dag else nx.condensation(G)
gens = list(nx.topological_generations(condensed))
critical = nx.dag_longest_path(condensed) if is_dag else []
wcc = [c for c in nx.weakly_connected_components(G) if len(c) > 1]
fan = sorted(((G.out_degree(n), n) for n in G if G.out_degree(n)), reverse=True)[:25]
pr = nx.pagerank(G.reverse(copy=False) if G.number_of_edges() else G) if G.number_of_edges() else {}
tk = {t["taskKey"]: t for t in open_tasks}
compact = lambda t: {k: t[k] for k in ("taskKey", "change", "line", "lane", "mutationClass", "priority", "waveId", "executionState")} | {"text": (t["text"] or "")[:140]}

# ---- DAG shards (nodes with at least one edge, packed by weakly connected component)
comps = sorted(wcc, key=len, reverse=True)
shards, cur, cur_size = [], [], 0
for c in comps:
    sub = G.subgraph(c)
    rec = {"component": len(shards), "nodes": [compact(tk[n]) for n in c],
           "edges": [list(e) for e in sub.edges()]}
    size = len(json.dumps(rec, separators=(",", ":")).encode())
    if size > MAX:
        raise SystemExit(f"COMPONENT_OVER_MAX {size}")
    if cur_size + size > MAX:
        shards.append(cur); cur, cur_size = [], 0
    cur.append(rec); cur_size += size
if cur:
    shards.append(cur)
files = []
for i, s in enumerate(shards, 1):
    p = OUT / f"dag-shard-{i:03d}.json"
    p.write_text(json.dumps(s, separators=(",", ":")), encoding="utf8")
    files.append({"file": p.name, "bytes": p.stat().st_size, "components": len(s), "nodes": sum(len(r["nodes"]) for r in s)})

# ---- ready set (fail closed)
ready = [t for t in open_tasks if t["executionState"] == "ACTIONABLE" and t["taskKey"] not in blocked and G.in_degree(t["taskKey"]) == 0]
for t in ready:
    t["fanout"] = G.out_degree(t["taskKey"])
ready.sort(key=lambda t: (-(t["fanout"]), -(t["priority"] or 0), t["change"], t["line"] or 0))
(OUT / "ready-tasks.json").write_text(json.dumps([compact(t) | {"fanout": t["fanout"]} for t in ready], separators=(",", ":")), encoding="utf8")

RISK = {"READ_ONLY": 0, "LOCAL_ARTIFACT": 1, "CODE_ONLY": 2, "PROJECTION_WRITE": 3, "CACHE_WRITE": 3, "DB_WRITE": 4, "GRAPHIFY_RUN": 4, "DDL": 5}
GRANT = {0: "REVIEW_TASK_TEXT_FIRST", 1: "REVIEW_TASK_TEXT_FIRST", 2: "BRANCH_AND_REVIEW"}  # mutationClass is keyword-derived: never an unattended-execution predicate
bm = defaultdict(list)
for t in ready:
    bm[(t["change"], t["mutationClass"])].append(t)
batches = []
for (chg, mc), ts in bm.items():
    r = RISK.get(mc, 5)
    for i in range(0, len(ts), 20):
        part = ts[i:i + 20]
        batches.append({"batchId": f"{chg}:{mc}:{i // 20 + 1}", "change": chg, "mutationClass": mc, "riskTier": r,
                        "requires": GRANT.get(r, "EXPLICIT_OPERATOR_GRANT_PER_BATCH"), "size": len(part),
                        "maxFanout": max(x["fanout"] for x in part), "schedulerPermission": "NOT_SELECTED",
                        "taskKeys": [x["taskKey"] for x in part]})
batches.sort(key=lambda b: (b["riskTier"], -b["maxFanout"], -b["size"], b["batchId"]))
(OUT / "batches.json").write_text(json.dumps(batches, separators=(",", ":")), encoding="utf8")

analysis = {
    "schema": "atlas.openspec-task-dag-analysis.v1", "canonicalAuthority": False, "parser": f"pysimdjson Parser (python {simdjson.__name__})",
    "tasks": len(tasks), "openTasks": len(open_tasks), "graph": {"nodes": G.number_of_nodes(), "edges": G.number_of_edges()},
    "isDag": is_dag, "cyclesSample": cycles, "topologicalGenerations": len(gens),
    "generationSizes": [len(g) for g in gens][:12], "criticalPathLength": len(critical), "criticalPath": critical[:25],
    "weaklyConnectedComponents(size>1)": len(wcc), "largestComponent": max((len(c) for c in wcc), default=0),
    "dependencyResolution": dict(stat), "tasksBlockedByUnresolvedDependency": len(blocked),
    "topFanout": [{"taskKey": n, "unlocks": d, "change": tk[n]["change"], "text": (tk[n]["text"] or "")[:100]} for d, n in fan],
    "topPageRankUnlockers": [{"taskKey": n, "score": round(s, 5)} for n, s in sorted(pr.items(), key=lambda x: -x[1])[:10]],
    "readyTasks": len(ready), "batches": len(batches),
    "batchesByRisk": dict(Counter(b["riskTier"] for b in batches)), "dagShardFiles": files,
}
(OUT / "analysis.json").write_text(json.dumps(analysis, indent=1), encoding="utf8")
index = json.loads((BASE / "board-shards/index.json").read_text(encoding="utf8"))
handoff = {
    "schema": "atlas.openspec-compaction-handoff.v1", "canonicalAuthority": False,
    "boardSha256": index["source"]["sha256"], "taskCount": index["taskCount"], "openTasks": len(open_tasks),
    "ready": len(ready), "blockedUnresolved": len(blocked), "waitingOnOpenDependency": sum(1 for n in G if G.in_degree(n)),
    "isDag": is_dag, "schedulerPermission": "NOT_SELECTED (no selection file exists; ready != selected)",
    "firstLowRiskBatches_reviewTextFirst": [{k: b[k] for k in ("batchId", "size", "mutationClass", "maxFanout")} for b in batches if b["riskTier"] <= 1][:10],
    "firstBranchReviewBatches": [{k: b[k] for k in ("batchId", "size", "maxFanout")} for b in batches if b["riskTier"] == 2][:10],
    "paths": {"board": "docs/reports/openspec-workboard-v1.json", "shards": "repo-analysis/openspec-taskboard/board-shards/",
              "clusters": "repo-analysis/openspec-taskboard/clusters/", "dag": "repo-analysis/openspec-taskboard/dag/"},
    "rebuild": ["node scripts/atlas/build-openspec-workboard-v1.mjs --include-secondary-roots --include-nested-roots",
                "node scripts/atlas/shard-openspec-workboard-v1.mjs", "py -3.13 scripts/atlas/build-openspec-task-dag-v1.py"],
    "openGates": ["mutationClass is keyword-derived; READ_ONLY batches contain build work, human gates and status notes: triage each task (WORK_ITEM / HUMAN_GATE / STATUS_NOTE) before any execution", "Kanban<->source crosswalk (8 categories) unassigned", "OBO conceptIds 0/132", "ContextManifest/Valkey admission needs explicit grant",
                  "DB_WRITE/DDL/PROJECTION/CACHE/GRAPHIFY batches need per-batch operator grant"],
}
(OUT / "handoff.json").write_text(json.dumps(handoff, indent=1), encoding="utf8")
print(json.dumps({k: analysis[k] for k in ("openTasks", "graph", "isDag", "topologicalGenerations", "criticalPathLength", "dependencyResolution", "tasksBlockedByUnresolvedDependency", "readyTasks", "batches", "batchesByRisk", "dagShardFiles")}, indent=1))

"""Read-only: GraphSAGE symbol inventory, task-context canaries and a task state audit. Writes new files only.

py -3.13 scripts/atlas/task-validation/build-task-context-canary-v1.py <closure-receipt.json> <out-dir>
"""

import ast
import hashlib
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
UNRESOLVED = ["SIMD-AUDIT-04", "LOG-07", "ML-CPU-01", "GNN-05", "TILE-04", "GNN-01", "ALIGN-04"]
DEPENDENCIES = {
    "SIMD-AUDIT-04": [], "ML-CPU-01": ["governance decision on the single ranking-policy authority"], "GNN-05": [],
    "TILE-04": [], "GNN-01": ["correct the task's inventory statement"],
    "ALIGN-04": ["a real revision-bound ranking dataset", "a follow-up line recording the new checksum"],
    "LOG-07": ["eight EG2/Turbo8 representation binding fields", "a qualified representation mapping"],
}


def sha(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def psql(sql: str):
    out = subprocess.run(["docker", "exec", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db", "-At", "-c",
                          f"set default_transaction_read_only = on; select coalesce(json_agg(q), '[]') from ({sql}) q"],
                         capture_output=True, check=True, encoding="utf-8").stdout
    return json.loads(out[out.index("["):])


def python_symbols(path: str, wanted=None):
    source = (ROOT / path).read_bytes()
    starts = [0]
    for line in source.splitlines(keepends=True):
        starts.append(starts[-1] + len(line))
    rows = []
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and (wanted is None or wanted(node.name)):
            # ast column offsets are UTF-8 byte offsets.
            rows.append({"name": node.name, "kind": type(node).__name__, "startByte": starts[node.lineno - 1] + node.col_offset,
                         "endByte": starts[node.end_lineno - 1] + node.end_col_offset, "startLine": node.lineno})
    return sha(source), sorted(rows, key=lambda r: r["startByte"])


def graphsage_inventory():
    listed = subprocess.run(["git", "grep", "-l", "--untracked", "-i", "graphsage", "--", "python", "scripts", "packages", "services",
                             ":!scripts/atlas/task-validation"], cwd=ROOT, capture_output=True, encoding="utf-8").stdout.split()
    files = [f for f in listed if f.endswith(".py")]
    symbols, references = [], {}
    for path in files:
        revision, found = python_symbols(path, lambda n: "graphsage" in n.lower() or "graph_sage" in n.lower())
        for row in found:
            if "/tests/" not in path:
                symbols.append({"sourceRef": path, "sourceRevision": revision, **row,
                                "role": "trainer" if row["name"].startswith("train_") else "encoder" if row["name"].startswith("encode_")
                                else "model" if row["kind"] == "ClassDef" else "other"})
    for symbol in [s for s in symbols if s["role"] in ("trainer", "encoder")]:
        hits = subprocess.run(["git", "grep", "-n", "--untracked", "-F", symbol["name"] + "(", "--", "python", "scripts", "services", "packages"],
                              cwd=ROOT, capture_output=True, encoding="utf-8").stdout.splitlines()
        references[symbol["name"]] = [h.split(":")[0] + ":" + h.split(":")[1] for h in hits if f"def {symbol['name']}(" not in h]
    return {"schema": "atlas.graphsage-producer-inventory.v1", "qualification": "PROPOSAL_ONLY", "databaseWrites": 0,
            "symbols": symbols, "callSites": references, "limit": "Python definitions only; dynamic dispatch is not traced."}


def main() -> None:
    closure = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    out = Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=False)
    tickets = {t["declaredId"]: t for t in closure["tickets"]}

    receipts = {}
    for batch in sorted((ROOT / "docs/reports/task-validation").glob("batch-*")):
        if batch.name == "batch-1798064680019":  # superseded: parser bug
            continue
        for file in batch.glob("*.json"):
            if file.name != "batch.json":
                body = json.loads(file.read_text(encoding="utf-8"))
                receipts[body["declaredId"]] = (file, body)
    rows = {r["source_ref"].split("#")[0] + "|" + r["task_hash"]: r for r in psql("select * from openspec_task_validation_receipt_v1")}
    persisted = {r["task_hash"]: r for r in rows.values()}
    state = {r["task_id"]: r for r in psql("select task_id, status, lane, params from kanban_tasks where task_id in ("
                                           + ",".join(f"'{t['taskId']}'" for t in tickets.values()) + ")")}
    ontology = psql("select (select count(*) from atlas_ontology_concepts) concepts, (select count(*) from atlas_ontology_relations) relations, "
                    "(select count(*) from atlas_ontology_tuples) tuples")[0]

    audit = []
    for declared, ticket in tickets.items():
        file, body = receipts[declared]
        lines = (ROOT / ticket["source"]["path"]).read_text(encoding="utf-8").splitlines()
        checkbox = lines[ticket["source"]["line"] - 1].lstrip()[:5]
        stale = [i["path"] for i in body["implementation"] if sha((ROOT / i["path"]).read_bytes()) != i["sha256"]]
        row = persisted.get(body["taskHash"])
        kanban = state.get(ticket["taskId"], {})
        audit.append({
            "declaredId": declared, "taskId": ticket["taskId"], "declaredStatus": "checked" if "[x]" in checkbox else "open",
            "kanban": f"{kanban.get('status')}/{kanban.get('lane')}", "validationStatus": body["qualification"],
            "evidenceScope": [c["text"] for c in body["criteria"]], "notProven": [c["text"] for c in body["criteria"] if c["status"] != "PROVEN"],
            "reviewStatus": "criteria mapped by Claude Code, not independently reviewed", "productionReady": False,
            "receipt": file.relative_to(ROOT).as_posix(), "staleFiles": stale,
            "persistedRow": "none" if not row else ("current" if row["receipt_sha256"] == sha((ROOT / row["receipt_path"]).read_bytes()) and not [
                i for i in json.loads((ROOT / row["receipt_path"]).read_text(encoding="utf-8"))["implementation"]
                if sha((ROOT / i["path"]).read_bytes()) != i["sha256"]] else "stale"),
        })

    canaries = []
    for declared in UNRESOLVED:
        ticket = tickets[declared]
        file, body = receipts[declared]
        sources = []
        for item in body["implementation"]:
            path = item["path"]
            revision = sha((ROOT / path).read_bytes())
            entry = {"sourceRef": path, "sourceRevision": revision}
            if path.endswith(".py"):
                entry["symbols"] = python_symbols(path)[1][:40]
            elif path.endswith((".ts", ".mjs")):
                entry["symbols"] = "not extracted here; align_symbols_ace_packet covers TS/JS one file per call"
            sources.append(entry)
        refs = [f"{s['sourceRef']}@{s['sourceRevision']}" for s in sources]
        canaries.append({
            "schema": "atlas.task-context-canary.v1", "canonicalAuthority": False, "admitted": False, "qualification": "PROPOSAL_ONLY",
            "declaredId": declared, "taskId": ticket["taskId"], "taskHash": body["taskHash"],
            "declaredParameters": state.get(ticket["taskId"], {}).get("params"), "sources": sources,
            "ontologyTuples": [], "ontologyUnavailableReason": f"atlas_ontology tables: {ontology}",
            "embeddingSimilarity": None, "embeddingUnavailableReason": "no query-bound EG2 comparison was run for this task",
            "ordinalMask": {"order": "sources as listed", "bitOrder": "LSB0", "count": len(refs),
                            "hex": format((1 << len(refs)) - 1, "x"), "checksum": sha(json.dumps(refs).encode())},
            "dependencies": DEPENDENCIES[declared],
            "validationReceipt": {"path": file.relative_to(ROOT).as_posix(), "sha256": sha(file.read_bytes()),
                                  "qualification": body["qualification"], "persisted": body["taskHash"] in persisted},
        })

    for name, value in (("graphsage-inventory.json", graphsage_inventory()), ("task-state-audit.json", audit),
                        ("task-context-canaries.json", canaries)):
        (out / name).write_text(json.dumps(value, indent=1) + "\n", encoding="utf-8", newline="\n")
        print(name, sha((out / name).read_bytes()))
    for row in audit:
        print(row["declaredId"], row["declaredStatus"], row["kanban"], row["validationStatus"], row["persistedRow"],
              "STALE" if row["staleFiles"] else "")


if __name__ == "__main__":
    main()

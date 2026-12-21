#!/usr/bin/env python3
"""Build bounded, ontology-linked ACE JSON packets from triaged WORK_ITEM tasks.

Reuses:
  - .tmp/atlas/wave16-triage-v2/triage-v2.json (deterministic v2 WORK_ITEM triage)
  - repo-analysis/openspec-taskboard/board-shards/tasks-*.ndjson (full task text)
  - repo-analysis/openspec-taskboard/ace-packets/packets.json (sourceRef + sourceFileSha256 lineage)
  - parent_atlas_ontology.ontology_linked_fabric_v1.build_ace_packet_chain
  - .tmp/atlas/wave16-obo-mentions-check/source-mention-proposals.json (exact OBO mentions)

Writes strictly under .tmp/atlas/wave16-workitem-ace-packets-v1/ (PROPOSAL_ONLY, writes: 0).
Verifies token count against live :8090/tokenize (4,096 ACE budget).
"""
from __future__ import annotations

import glob
import hashlib
import json
import sys
import urllib.request
from collections import defaultdict
from pathlib import Path
from typing import Any

import simdjson

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from parent_atlas_ontology.ontology_linked_fabric_v1 import build_ace_packet_chain  # noqa: E402

TRIAGE_PATH = ROOT / ".tmp" / "atlas" / "wave16-triage-v2" / "triage-v2.json"
BOARD_DIR = ROOT / "repo-analysis" / "openspec-taskboard"
MENTIONS_PATH = ROOT / ".tmp" / "atlas" / "wave16-obo-mentions-check" / "source-mention-proposals.json"
OUT_DIR = ROOT / ".tmp" / "atlas" / "wave16-workitem-ace-packets-v1"

MAX_BATCHES = 30
TASKS_PER_PACKET = 8
MAX_TASK_CHARS = 220
TOKEN_BUDGET = 4096


def sha_json(obj: Any) -> str:
    raw = json.dumps(obj, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return "sha256:" + hashlib.sha256(raw).hexdigest()


def tokenize_8090(text: str) -> int | None:
    try:
        req = urllib.request.Request(
            "http://127.0.0.1:8090/tokenize",
            data=json.dumps({"content": text}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            tokens = json.loads(resp.read().decode("utf-8")).get("tokens")
            return len(tokens) if isinstance(tokens, list) else None
    except Exception:
        return None


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    triage = json.loads(TRIAGE_PATH.read_text(encoding="utf-8"))
    work_items = [r for r in triage if r["class"] == "WORK_ITEM"]
    want_keys = {r["taskKey"] for r in work_items}

    # Load full task records with pysimdjson
    parser, full = simdjson.Parser(), {}
    for f in sorted(glob.glob(str(BOARD_DIR / "board-shards" / "tasks-*.ndjson"))):
        with open(f, "rb") as fh:
            for line in fh:
                if line.strip():
                    d = parser.parse(line).as_dict()
                    if d["taskKey"] in want_keys:
                        full[d["taskKey"]] = d

    # Index existing packet metadata & exact OBO source mentions by change
    board_packets = json.loads((BOARD_DIR / "ace-packets" / "packets.json").read_text(encoding="utf-8"))
    pkt_by_change = {p["change"]: p for p in board_packets if "change" in p}

    mentions_by_change: dict[str, list[str]] = defaultdict(list)
    if MENTIONS_PATH.exists():
        m_data = json.loads(MENTIONS_PATH.read_text(encoding="utf-8"))
        for m in m_data.get("mentions", []):
            pk = str(m.get("packetKey") or "")
            if pk.startswith("openspec:taskboard:"):
                chg = pk[len("openspec:taskboard:"):]
                cid = m.get("conceptId")
                if cid and cid not in mentions_by_change[chg]:
                    mentions_by_change[chg].append(cid)

    # Prioritize READ_ONLY and CODE_ONLY WORK_ITEM groups (lowest mutation risk first)
    by_group: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for r in work_items:
        if r["mutationClass"] in {"READ_ONLY", "LOCAL_ARTIFACT", "CODE_ONLY"}:
            by_group[(r["change"], r["mutationClass"])].append(r)

    tier = {"READ_ONLY": 0, "LOCAL_ARTIFACT": 1, "CODE_ONLY": 2}
    ordered_groups = sorted(
        by_group.items(),
        key=lambda kv: (tier.get(kv[0][1], 9), -max(x["fanout"] for x in kv[1]), -len(kv[1]), kv[0][0]),
    )[:MAX_BATCHES]

    packets: list[dict[str, Any]] = []
    for idx, ((chg, mc), items) in enumerate(ordered_groups, start=1):
        items_sorted = sorted(items, key=lambda x: (-x["fanout"], x["taskKey"]))[:TASKS_PER_PACKET]
        bp = pkt_by_change.get(chg, {})
        tasks_payload = []
        for it in items_sorted:
            ft = full[it["taskKey"]]
            txt = (ft.get("text") or "").strip()
            if len(txt) > MAX_TASK_CHARS:
                txt = txt[: MAX_TASK_CHARS - 1] + "…"
            tasks_payload.append({
                "taskKey": it["taskKey"],
                "line": ft.get("line"),
                "blockHash": ft.get("blockHash"),
                "mutationClass": mc,
                "fanout": it["fanout"],
                "text": txt,
            })

        chain = build_ace_packet_chain(
            packet_key=f"openspec:workitem:{chg}:{mc}:{idx:03d}",
            task_intent={
                "change": chg,
                "mutationClass": mc,
                "riskTier": tier[mc],
                "taskCount": len(tasks_payload),
                "totalGroupWorkItems": len(items),
                "tasks": tasks_payload,
            },
            ontology_context={
                "matchedOboConcepts": mentions_by_change.get(chg, [])[:16],
                "authority": "PROPOSED_MENTION_ONLY",
                "canonicalAuthority": False,
            },
            source_evidence={
                "sourceRef": bp.get("sourceRef"),
                "sourceFileSha256": bp.get("sourceFileSha256"),
                "parentBoardPacketChecksum": bp.get("packetChecksum"),
            },
            feature_summary={
                "eg2CompatReceipt": "docs/reports/eg2-cpu-query-compat-receipt-v3.json",
                "triageVersion": "atlas.openspec-ready-triage.v2",
                "modelCallsUsed": 0,
            },
            recommendation_context={
                "schedulerPermission": "NOT_SELECTED",
                "reviewRequiredBeforeExecute": True,
                "canonicalAuthority": False,
            },
            token_budget=TOKEN_BUDGET,
        )
        chain["packetChecksum"] = sha_json(chain)
        packets.append(chain)

    # Tokenize the largest serialized packet + first packet live on :8090/tokenize
    sizes = [len(json.dumps(p, separators=(",", ":"))) for p in packets]
    largest_idx = max(range(len(packets)), key=lambda i: sizes[i])
    tok_first = tokenize_8090(json.dumps(packets[0], separators=(",", ":")))
    tok_largest = tokenize_8090(json.dumps(packets[largest_idx], separators=(",", ":")))

    json_bytes = (json.dumps(packets, indent=2) + "\n").encode("utf-8")
    ndjson_bytes = ("\n".join(json.dumps(p, separators=(",", ":")) for p in packets) + "\n").encode("utf-8")
    (OUT_DIR / "workitem-ace-packets.json").write_bytes(json_bytes)
    (OUT_DIR / "workitem-ace-packets.ndjson").write_bytes(ndjson_bytes)

    with_obo = sum(1 for p in packets if p["nodes"]["packet-node-002"]["payload"]["matchedOboConcepts"])
    report = {
        "schema": "atlas.wave16-workitem-ace-packets-report.v1",
        "canonicalAuthority": False,
        "writes": {"db": 0, "neo4j": 0, "qdrant": 0, "valkey": 0},
        "totalWorkItemsAvailable": len(work_items),
        "packetsEmitted": len(packets),
        "tasksPacked": sum(p["nodes"]["packet-node-001"]["payload"]["taskCount"] for p in packets),
        "packetsWithOboConcepts": with_obo,
        "byMutationClass": {
            mc: sum(1 for p in packets if p["nodes"]["packet-node-001"]["payload"]["mutationClass"] == mc)
            for mc in ("READ_ONLY", "LOCAL_ARTIFACT", "CODE_ONLY")
        },
        "largestPacketKey": packets[largest_idx]["packetKey"],
        "largestPacketBytes": sizes[largest_idx],
        "tokens8090FirstPacket": tok_first,
        "tokens8090LargestPacket": tok_largest,
        "allWithin4096Budget": (tok_largest <= TOKEN_BUDGET) if tok_largest is not None else None,
        "artifacts": {
            "jsonBytes": len(json_bytes),
            "jsonSha256": "sha256:" + hashlib.sha256(json_bytes).hexdigest(),
            "ndjsonBytes": len(ndjson_bytes),
            "ndjsonSha256": "sha256:" + hashlib.sha256(ndjson_bytes).hexdigest(),
        },
    }
    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()

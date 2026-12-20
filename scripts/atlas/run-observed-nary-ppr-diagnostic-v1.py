import hashlib
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from atlas_compute.observed_hypergraph_ppr_v1 import rank_observed_hypergraph_v1

source, expected, output, *seed_args = sys.argv[1:]
if not re.fullmatch(r"[a-f0-9]{64}", expected) or not re.fullmatch(r"\.tmp/review/[\w.-]+\.json", output):
    raise ValueError("SCOPE_REQUIRED")
raw = Path(source).read_bytes()
if hashlib.sha256(raw).hexdigest() != expected:
    raise ValueError("INPUT_CHECKSUM_MISMATCH")
envelope = json.loads(raw)
if seed_args:
    if seed_args == ["task-to-source-policy"]:
        if any(e.get("relationType") != "IMPLEMENTS_TASK_EVIDENCE" for e in envelope["edges"]):
            raise ValueError("ROLE_POLICY_RELATION_MISMATCH")
        # Diagnostic direction for this relation. This grants no graph admission.
        envelope["allowedRoleTransitions"] = [["Task", "SourceChunk"], ["Task", "PacketLineage"],
                                                ["Task", "SymbolOrKind"], ["PacketLineage", "SourceChunk"]]
        candidates = sorted({m["type"] + ":" + m["id"] for e in envelope["edges"]
                             for m in e["members"] if m["role"] == "Task"})
        if not candidates:
            raise ValueError("SEED_SELECTOR_EMPTY")
        envelope["seedEntities"] = [candidates[0]]
    elif len(seed_args) != 1 or seed_args[0] != "first-source-chunk":
        raise ValueError("SEED_SELECTOR_INVALID")
    else:
        candidates = sorted({m["type"] + ":" + m["id"] for e in envelope["edges"]
                             for m in e["members"] if m["role"] == "SourceChunk"})
        if not candidates:
            raise ValueError("SEED_SELECTOR_EMPTY")
        envelope["seedEntities"] = [candidates[0]]
result = rank_observed_hypergraph_v1(envelope)
result["inputSha256"] = expected
data = json.dumps(result, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
with Path(output).open("xb") as out:
    out.write(data)
print(json.dumps({"output": output, "sha256": hashlib.sha256(data).hexdigest(),
                  "edges": result["edgeCount"], "seeds": result["seedCount"],
                  "converged": result["ranking"]["converged"],
                  "residualL1": result["ranking"]["residualL1"],
                  "roleRankingConverged": (result["roleRanking"] or {}).get("converged"),
                  "roleResidualL1": (result["roleRanking"] or {}).get("residualL1")}))

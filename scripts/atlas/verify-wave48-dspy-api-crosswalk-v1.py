"""Independently check the proposed installed-DSPy API crosswalk."""
import hashlib
from importlib.metadata import distribution
import json
from pathlib import Path

root = Path(__file__).resolve().parents[2]
base = root / ".tmp/review"
report_bytes = (base / "wave48-dspy-installed-api-crosswalk-v1.json").read_bytes()
report = json.loads(report_bytes)
board_bytes = (root / "docs/reports/openspec-workboard-v1.json").read_bytes()
board = json.loads(board_bytes)
tasks = {t["logicalTaskKey"]: t for t in board["taskInventory"] if t.get("logicalTaskKey")}
matches = (base / "wave48-dspy-task-matches-current-v1/matches.ndjson").read_bytes()
chunks_bytes = (base / "dspy-versioned-chunks-20261220-v2/chunks.ndjson").read_bytes()
chunks = {c["chunk"]["chunk_id"]: c["chunk"] for c in map(json.loads, chunks_bytes.splitlines())}
match_rows = {(m["task"]["logicalTaskKey"], m["apiName"]): m for m in map(json.loads, matches.splitlines())}
dist = distribution("dspy")
digest = lambda data: hashlib.sha256(data).hexdigest()
assert dist.version == "3.5.0"
assert report["workboardSha256"] == digest(board_bytes)
assert report["inputSha256"] == digest(matches)
seen = set()
for link in report["links"]:
    key = (link["taskId"], link["api"])
    assert key not in seen
    seen.add(key)
    task = tasks[key[0]]
    match = match_rows[key]
    assert task["state"] == "OPEN"
    assert task["blockHash"] == match["task"]["taskRevision"]
    task_file = (root / link["taskSource"]).resolve()
    assert task_file.is_relative_to(root)
    assert "sha256:" + digest(task_file.read_bytes()) == link["taskSourceRevision"]
    source_file = Path(dist.locate_file("dspy")) / link["implementationFile"]
    source = source_file.read_bytes()
    assert digest(source) == link["implementationSha256"]
    lines = source.splitlines(keepends=True)
    start = sum(map(len, lines[:link["definitionStartLine"] - 1]))
    end = sum(map(len, lines[:link["definitionEndLine"]]))
    assert (start, end) == (link["definitionByteStart"], link["definitionByteEnd"])
    assert digest(source[start:end]) == link["definitionSha256"]
    assert link["api"].split(".")[-1].encode() in source[start:end]
    for doc in link["documentation"]:
        chunk = chunks[doc["chunkId"]]
        assert chunk["source_url"] == doc["url"]
        assert chunk["source_revision"] == doc["pageRevision"]
        assert any(c["chunkId"] == doc["chunkId"] for c in match["documentationCandidates"])
    assert link["status"] == "PROPOSAL_ONLY"
assert seen and not report["canonicalAuthority"] and not report["graphAdmission"]
result = dict(schema="atlas.wave48.dspy-api-crosswalk-readback.v1",
              inputSha256=digest(report_bytes), verifiedLinks=len(seen),
              distinctTasks=len({key[0] for key in seen}), canonicalAuthority=False,
              graphAdmission=False, trainingEligible=False)
with (base / "wave48-dspy-api-crosswalk-readback-v1.json").open("x", encoding="utf8") as out:
    json.dump(result, out, indent=2)
    out.write("\n")
print(json.dumps(result))

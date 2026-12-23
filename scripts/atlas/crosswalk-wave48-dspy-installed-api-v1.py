"""Propose source-bound links between DSPy 3.5.0 APIs, docs and task references."""
import hashlib
import importlib.metadata
import inspect
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(root / "python"), str(root)]
import dspy
from atlas_dspy_corpus_config_v1 import qualified_dspy_snapshot_version_v1

sha = lambda b: hashlib.sha256(b).hexdigest()
base = root / ".tmp/review"
snapshot = root / ".okf/docs/dspy/snapshots/20261218T045258Z-053564a1211d"
assert importlib.metadata.version("dspy") == qualified_dspy_snapshot_version_v1(snapshot) == "3.5.0"
manifest = json.loads((snapshot / "manifest.json").read_bytes())
pages = {p["canonicalUrl"]: p for p in manifest["pages"]}
match_dir = base / "wave48-dspy-task-matches-current-v1"
matches = (match_dir / "matches.ndjson").read_bytes()
receipt = json.loads((match_dir / "receipt.json").read_bytes())
assert receipt["payloadSha256"] == "sha256:" + sha(matches)
board_path = root / "docs/reports/openspec-workboard-v1.json"
assert receipt["workboardSha256"] == "sha256:" + sha(board_path.read_bytes())
board = json.loads(board_path.read_bytes())
board_tasks = {t.get("logicalTaskKey"): t for t in board["taskInventory"] if t.get("logicalTaskKey")}
chunk_bytes = (base / "dspy-versioned-chunks-20261220-v2/chunks.ndjson").read_bytes()
assert receipt["chunkPayloadSha256"] == "sha256:" + sha(chunk_bytes)
chunks = {c["chunk"]["chunk_id"]: c["chunk"] for c in map(json.loads, chunk_bytes.splitlines())}
links = []
for line in matches.splitlines():
    match = json.loads(line)
    name = match["apiName"]
    if not name.startswith("dspy.") or name.count(".") != 1:
        continue
    symbol = getattr(dspy, name.split(".")[1], None)
    if not inspect.isclass(symbol) and not inspect.isfunction(symbol):
        continue
    file = Path(inspect.getsourcefile(symbol)).resolve()
    package = Path(dspy.__file__).resolve().parent
    if not file.is_relative_to(package):
        continue
    lines, start = inspect.getsourcelines(symbol)
    source = file.read_bytes()
    task = match["task"]
    current = board_tasks.get(task["logicalTaskKey"])
    if not current or current.get("blockHash") != task["taskRevision"] or current.get("state") != "OPEN":
        continue
    task_file = (root / task["sourceRef"]).resolve()
    if not task_file.is_relative_to(root) or "sha256:" + sha(task_file.read_bytes()) != task["sourceFileRevision"]:
        continue
    docs = []
    for candidate in match["documentationCandidates"]:
        page = pages[candidate["pageUrl"]]
        chunk = chunks[candidate["chunkId"]]
        assert chunk["source_url"] == candidate["pageUrl"]
        assert chunk["source_revision"] == candidate["pageRevision"]
        text = (snapshot / page["artifactRefs"]["normalizedText"]).read_bytes()
        assert "sha256:" + sha(text) == page["normalizedTextSha256"]
        if name.split(".")[1].casefold() not in page["canonicalUrl"].casefold():
            continue
        docs.append(dict(url=page["canonicalUrl"], contentSha256=sha(text),
                         pageRevision=candidate["pageRevision"], chunkId=candidate["chunkId"]))
    if docs:
        source_lines = source.splitlines(keepends=True)
        byte_start = sum(map(len, source_lines[:start - 1]))
        byte_end = sum(map(len, source_lines[:start - 1 + len(lines)]))
        links.append(dict(taskId=task["logicalTaskKey"], taskSource=task["sourceRef"],
            taskSourceRevision=task["sourceFileRevision"], api=name, packageVersion="3.5.0",
            implementationFile=str(file.relative_to(package)).replace("\\", "/"),
            implementationSha256=sha(source), definitionStartLine=start,
            definitionByteStart=byte_start, definitionByteEnd=byte_end,
            definitionSha256=sha(source[byte_start:byte_end]),
            definitionEndLine=start+len(lines)-1, documentation=docs,
            relationship="PROPOSED_DOCUMENTS_API", taskReferenceExplicit=match["taskReferenceExplicit"],
            status="PROPOSAL_ONLY"))
report = dict(schema="atlas.wave48.dspy-api-crosswalk.v1", inputSha256=sha(matches),
    workboardSha256=sha(board_path.read_bytes()), links=links, canonicalAuthority=False,
    graphAdmission=False, trainingEligible=False)
with (base / "wave48-dspy-installed-api-crosswalk-v1.json").open("x", encoding="utf8") as f:
    json.dump(report, f, indent=2); f.write("\n")
print(json.dumps(dict(links=len(links), apis=sorted({l["api"] for l in links}),
                      tasks=len({l["taskId"] for l in links}))))

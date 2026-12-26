from __future__ import annotations

import ast
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
INPUT = ROOT / ".tmp/review/wave35-frozen-symbol-alignment-proposal-git-recovery-v7.json"
OUT = ROOT / ".tmp/review/wave35-python-source-parser-alignment-v2.json"
proposal_bytes = INPUT.read_bytes()
proposal = json.loads(proposal_bytes)
if proposal.get("canonicalAuthority") is not False or proposal.get("writesPerformed") is not False or proposal.get("productionAdmission") is not False:
    raise SystemExit("INPUT_NOT_PROPOSAL_ONLY")
snapshot_revision = proposal.get("admissionReceipt", {}).get("snapshotRevision", "")
if len(snapshot_revision) != 71 or not snapshot_revision.startswith("sha256:"):
    raise SystemExit("SNAPSHOT_REVISION_INVALID")
snapshot_root = ROOT / ".tmp/workspace-source-snapshots" / snapshot_revision[7:]
rows = [row for row in proposal.get("unmatchedSymbolCandidateProposals", []) if row.get("sourceRef", "").lower().endswith(".py")]
grouped: dict[str, list[dict]] = {}
for row in rows:
    grouped.setdefault(row["sourceRef"], []).append(row)

def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()

files = []
for source_ref, candidates in sorted(grouped.items()):
    source_path = (snapshot_root / Path(*source_ref.split("/"))).resolve()
    if not source_path.is_relative_to(snapshot_root.resolve()):
        raise SystemExit("SOURCE_REF_ESCAPES_SNAPSHOT")
    try:
        raw = source_path.read_bytes()
    except OSError:
        files.append({"sourceRef": source_ref, "status": "SOURCE_MISSING", "candidateCount": len(candidates), "rows": []})
        continue
    source_revision = "sha256:" + digest(raw)
    if any(row.get("sourceRevision") != source_revision for row in candidates):
        files.append({"sourceRef": source_ref, "status": "SOURCE_REVISION_MISMATCH", "actualRevision": source_revision,
                      "candidateCount": len(candidates), "rows": []})
        continue
    try:
        text = raw.decode("utf-8-sig", errors="strict")
        tree = ast.parse(text, filename=source_ref, type_comments=True)
    except (UnicodeDecodeError, SyntaxError) as exc:
        files.append({"sourceRef": source_ref, "status": "PARSER_ERROR", "actualRevision": source_revision,
                      "candidateCount": len(candidates), "error": str(exc)[:240], "rows": []})
        continue
    lines = raw.decode("utf-8-sig", errors="strict").splitlines(keepends=True)
    bom_bytes = 3 if raw.startswith(b"\xef\xbb\xbf") else 0
    line_starts = [bom_bytes]
    for line in lines[:-1]:
        line_starts.append(line_starts[-1] + len(line.encode("utf-8")))

    declarations: list[dict] = []
    def visit(node: ast.AST, in_class_body: bool = False) -> None:
        if isinstance(node, ast.ClassDef):
            declarations.append({"name": node.name, "kind": "class", "start": node.lineno, "startCol": node.col_offset,
                                 "end": node.end_lineno, "endCol": node.end_col_offset})
            for child in node.body:
                visit(child, True)
            for field, value in ast.iter_fields(node):
                if field != "body":
                    if isinstance(value, ast.AST): visit(value, False)
                    elif isinstance(value, list):
                        for item in value:
                            if isinstance(item, ast.AST): visit(item, False)
            return
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            declarations.append({"name": node.name, "kind": "method" if in_class_body else "function", "start": node.lineno,
                                 "startCol": node.col_offset, "end": node.end_lineno, "endCol": node.end_col_offset})
            for child in node.body:
                visit(child, False)
            return
        for child in ast.iter_child_nodes(node):
            visit(child, False)

    visit(tree)
    parsed = []
    def byte_offset(line: int | None, column: int | None) -> int:
        if line is None or column is None or line < 1 or line > len(line_starts):
            raise ValueError("AST_SOURCE_POSITION_INVALID")
        return line_starts[line - 1] + column

    for declaration in declarations:
        parsed.append({**declaration, "startByte": byte_offset(declaration["start"], declaration["startCol"]),
                       "endByte": byte_offset(declaration["end"], declaration["endCol"])})
    observations = []
    for row in candidates:
        name = row.get("declarationName")
        same_name = [node for node in parsed if isinstance(name, str) and node["name"] == name]
        matches = [node for node in same_name if node["kind"] == row.get("declarationKind")]
        exact = [node for node in matches if node["startByte"] == row.get("byteStart") and node["endByte"] == row.get("byteEnd")]
        containers = [node for node in parsed if node["startByte"] <= row.get("byteStart", -1) and node["endByte"] >= row.get("byteEnd", -1)]
        containers.sort(key=lambda node: node["endByte"] - node["startByte"])
        status = ("CANDIDATE_NAME_MISSING" if not isinstance(name, str) or not name else
                  "EXACT_SOURCE_AST_SPAN" if len(exact) == 1 else
                  "AMBIGUOUS_EXACT_SOURCE_AST_SPAN" if len(exact) > 1 else
                  "AMBIGUOUS_SOURCE_AST_NAME_KIND" if len(matches) > 1 else
                  "SOURCE_AST_SPAN_DIFFERENCE" if len(matches) == 1 else
                  "DECLARATION_KIND_MISMATCH" if same_name else
                  "NO_SOURCE_AST_NAME_KIND_MATCH")
        observations.append({"candidateOrdinal": row.get("candidateOrdinal"), "candidateId": row.get("candidateId"),
                             "declarationName": name, "declarationKind": row.get("declarationKind"),
                             "candidateSpan": {"startByte": row.get("byteStart"), "endByte": row.get("byteEnd")},
                             "status": status,
                             "parserSpans": [{"name": node["name"], "kind": node["kind"], "startByte": node["startByte"], "endByte": node["endByte"]} for node in (matches or same_name)],
                             "containingDeclarationStatus": ("ONE_CONTAINER" if len(containers) == 1 else
                                                              "MULTIPLE_CONTAINERS" if len(containers) > 1 else "NO_CONTAINER") if status == "CANDIDATE_NAME_MISSING" else None,
                             "containingDeclarationHints": [{"name": node["name"], "kind": node["kind"], "startByte": node["startByte"],
                                                             "endByte": node["endByte"]} for node in containers[:3]] if status == "CANDIDATE_NAME_MISSING" else []})
    files.append({"sourceRef": source_ref, "status": "PARSED_SOURCE_REVISION_VERIFIED", "actualRevision": source_revision,
                  "candidateCount": len(candidates), "rows": observations})

observations = [row for file in files for row in file.get("rows", [])]
counts = {status: sum(row["status"] == status for row in observations) for status in sorted({row["status"] for row in observations})}
counts["missingNameOneContainer"] = sum(row.get("containingDeclarationStatus") == "ONE_CONTAINER" for row in observations)
counts["missingNameMultipleContainers"] = sum(row.get("containingDeclarationStatus") == "MULTIPLE_CONTAINERS" for row in observations)
counts["missingNameNoContainer"] = sum(row.get("containingDeclarationStatus") == "NO_CONTAINER" for row in observations)
body = {"schema": "atlas.wave35.python-source-parser-alignment.v1", "mode": "READ_ONLY_PROPOSAL", "inputPath": str(INPUT.relative_to(ROOT)),
        "inputSha256": digest(proposal_bytes), "snapshotRevision": snapshot_revision, "pythonVersion": sys.version.split()[0],
        "candidateCount": len(rows), "parsedFileCount": sum(file["status"] == "PARSED_SOURCE_REVISION_VERIFIED" for file in files),
        "counts": counts, "files": files, "canonicalAuthority": False, "writesPerformed": False,
        "productionAdmission": False, "trainingEligible": False}
output = (json.dumps(body, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
if len(output) > 10 * 1024 * 1024:
    raise SystemExit("RECEIPT_EXCEEDS_10_MIB")
with OUT.open("xb") as stream:
    stream.write(output)
print(json.dumps({"output": str(OUT.relative_to(ROOT)), "bytes": len(output), "sha256": digest(output),
                  "candidateCount": len(rows), "parsedFileCount": body["parsedFileCount"], "counts": counts,
                  "canonicalAuthority": False, "writesPerformed": False, "productionAdmission": False, "trainingEligible": False}))

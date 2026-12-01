#!/usr/bin/env python3
"""Reparse the SPLIT-01 sample and measure structural units against the baseline audit; no writes."""
from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import subprocess
import sys
from datetime import datetime, timezone


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def run_node(script: pathlib.Path, payload: dict) -> dict:
    result = subprocess.run(
        ["node", str(script)], input=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        capture_output=True, check=False, timeout=120,
    )
    if result.returncode != 0:
        raise RuntimeError(result.stderr.decode("utf-8", "replace").strip() or "STRUCTURAL_UNITS_DRIVER_FAILED")
    try:
        return json.loads(result.stdout.decode("utf-8", "strict"))
    except json.JSONDecodeError as exc:
        raise RuntimeError("STRUCTURAL_UNITS_DRIVER_OUTPUT_INVALID") from exc


def iter_nodes(nodes):
    for node in nodes:
        yield node
        yield from iter_nodes(node.get("children", []))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=pathlib.Path, default=pathlib.Path.cwd())
    parser.add_argument("--source-audit", type=pathlib.Path, default=pathlib.Path(".tmp/review/split-01-audit-v1/receipt-full240.json"))
    parser.add_argument("--tokenizer", type=pathlib.Path, default=pathlib.Path("models/embeddinggemma2/onnx-trt-rtx/tokenizer.json"))
    parser.add_argument("--tokenizer-sha256", default="4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4")
    # Audit against EG2's 8K context ceiling to expose whole-source coverage needs. This is a
    # planning cap only: the governed indexing recipe remains 512 until an 8K worker profile has
    # its own representation/checkpoint identity and an adaptive, VRAM-qualified batch budget.
    parser.add_argument("--token-cap", type=int, default=8192)
    parser.add_argument("--out", type=pathlib.Path, required=True)
    args = parser.parse_args()
    root = args.root.resolve()
    source_audit = (root / args.source_audit).resolve()
    tokenizer_path = (root / args.tokenizer).resolve()
    out = (root / args.out).resolve()
    if out.exists():
        parser.error("output exists; select a new receipt path")
    if not 1 <= args.token_cap <= 8192:
        parser.error("token cap out of bounds")
    tokenizer_bytes = tokenizer_path.read_bytes()
    tokenizer_sha = sha(tokenizer_bytes)
    if tokenizer_sha != args.tokenizer_sha256.removeprefix("sha256:").lower():
        raise ValueError("TOKENIZER_HASH_MISMATCH")

    sys.path.insert(0, str(root / "python"))
    from tokenizers import Tokenizer
    from miniforge_nlp_sidecar import AstChunkRequest
    from miniforge_nlp_sidecar_v2 import ast_chunk

    tokenizer = Tokenizer.from_file(str(tokenizer_path))
    tokenizer.no_truncation()
    tokenizer.no_padding()
    audit = json.loads(source_audit.read_text(encoding="utf-8"))
    if audit.get("schema") != "atlas.split-01.audit.v1" or not isinstance(audit.get("files"), list):
        raise ValueError("SOURCE_AUDIT_SCHEMA_INVALID")

    prepared_inputs = []
    file_errors = []
    base_rows = {row.get("path"): row for row in audit["files"] if isinstance(row, dict)}
    for path, base_row in sorted(base_rows.items()):
        try:
            unresolved_path = root / path
            if unresolved_path.is_symlink():
                raise ValueError("SOURCE_SYMLINK_REFUSED")
            source_path = unresolved_path.resolve()
            source_path.relative_to(root)
            if not source_path.is_file():
                raise ValueError("SOURCE_UNSAFE_OR_MISSING")
            source_bytes = source_path.read_bytes()
            if len(source_bytes) > 512 * 1024:
                raise ValueError("SOURCE_SIZE_LIMIT")
            source = source_bytes.decode("utf-8", "strict")
            revision = "sha256:" + sha(source_bytes)
            if revision != base_row.get("source_revision"):
                file_errors.append({"path": path, "status": "SOURCE_CHANGED_SINCE_BASE_AUDIT"})
                continue
            language = base_row.get("language")
            if not language:
                file_errors.append({"path": path, "status": "UNMAPPED_EXTENSION"})
                continue
            request = AstChunkRequest(
                source=source,
                language=language,
                filePath=path,
                sourceRef=path,
                sourceRevision=revision,
            )
            response = ast_chunk(request)
            chunks = [chunk.model_dump(by_alias=True) for chunk in response.chunks]
            diagnostics = list(response.diagnostics or [])
            diagnostic_summary = {
                "spanInvalid": sum("CONSILIENCY_BYTE_SPAN_INVALID" in item for item in diagnostics),
                "spanRemapped": sum("CONSILIENCY_LF_BYTE_SPAN_REMAPPED" in item for item in diagnostics),
                "chunkingErrors": sum(item.startswith("ChunkingError:") for item in diagnostics),
            }
            old_spans = [
                [row["start"], row["end"]]
                for row in base_row.get("chunks", [])
                if row.get("status") == "VALID_SOURCE_SLICE" and isinstance(row.get("start"), int) and isinstance(row.get("end"), int)
            ]
            prepared_inputs.append({
                "key": path,
                "source": source,
                "chunks": chunks,
                "engine": response.engine,
                "rootHasError": bool(response.parser_observation.root_has_error) if response.parser_observation else response.syntax_status != "CLEAN",
                "errorTag": response.error_tag,
                "syntaxStatus": response.syntax_status,
                "scanCompleteness": response.scan_completeness,
                "diagnosticSummary": diagnostic_summary,
                "oldSpans": old_spans,
                "sourceRevision": revision,
                "sourceBytes": len(source_bytes),
            })
        except Exception as exc:
            file_errors.append({"path": path, "status": "LOCAL_PARSE_FAILED", "errorType": type(exc).__name__})

    driver = root / "scripts/atlas/split_01_units_driver_v1.mjs"
    prepared = run_node(driver, {"phase": "prepare", "files": prepared_inputs})
    for file in prepared["files"]:
        base = next(item for item in prepared_inputs if item["key"] == file["key"])
        source_bytes = base["source"].encode("utf-8")
        for node in iter_nodes(file["roots"]):
            start, end = node["span"]
            text = source_bytes[start:end].decode("utf-8", "strict")
            formatted = f"title: {file['key']} | text: {text.strip()}"
            node["token_count"] = len(tokenizer.encode(formatted).ids)
        file["source"] = base["source"]
        file["engine"] = base["engine"]
        file["rootHasError"] = base["rootHasError"]
        file["syntaxStatus"] = base["syntaxStatus"]
    selection = run_node(driver, {"phase": "select", "tokenLimit": args.token_cap, "files": prepared["files"]})

    results = []
    for row in selection["files"]:
        base = next(item for item in prepared_inputs if item["key"] == row["key"])
        row.update({
            "sourceRevision": base["sourceRevision"],
            "scanCompleteness": base["scanCompleteness"],
            "sourceBytes": base["sourceBytes"],
            "errorTag": base["errorTag"],
            "diagnosticSummary": base["diagnosticSummary"],
        })
        results.append(row)

    summary = {
        "filesReparsed": len(results),
        "filesSkippedOrFailed": len(file_errors),
        "selectedUnits": sum(row["selected_count"] for row in results),
        "selectedOverTokenCap": sum(row["token_over_cap_count"] for row in results),
        "selectedSpanErrors": sum(row["span_error_count"] for row in results),
        "selectedOverlaps": sum(row["selected_overlaps"] for row in results),
        "filesWithParserErrors": sum(row["syntax_status"] != "CLEAN" or row["scanCompleteness"] != "COMPLETE" or row["errorTag"] is not None for row in results),
        "filesWithInvalidSpanDiagnostics": sum(row["diagnosticSummary"]["spanInvalid"] > 0 for row in results),
        "invalidSpanDiagnostics": sum(row["diagnosticSummary"]["spanInvalid"] for row in results),
        "filesWithChunkingErrorDiagnostics": sum(row["diagnosticSummary"]["chunkingErrors"] > 0 for row in results),
        "chunkingErrorDiagnostics": sum(row["diagnosticSummary"]["chunkingErrors"] for row in results),
        "lfSpanRemapDiagnostics": sum(row["diagnosticSummary"]["spanRemapped"] for row in results),
        "splitParents": sum(row["split_parent_count"] for row in results),
        "splitParentsWithGaps": sum(row["split_parents_with_non_whitespace_gaps"] for row in results),
        "baselineAuditSpans": sum(row["baseline_audit_span_count"] for row in results),
        "baselineAuditSpansWithDeclaration": sum(row["baseline_audit_spans_with_declaration"] for row in results),
        "baselineAuditSpansCutByDeclaration": sum(row["baseline_audit_spans_cut_by_declaration"] for row in results),
    }
    report = {
        "schema": "atlas.split-01.structural-units-local.v1",
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "status": "READ_ONLY_CANDIDATE_MEASUREMENT",
        "canonicalAuthority": False,
        "datastoreWritesPerformed": False,
        "gpuInferencePerformed": False,
        "sourceAuditPath": str(source_audit.relative_to(root)),
        "sourceAuditSha256": sha(source_audit.read_bytes()),
        "tokenizerSha256": tokenizer_sha,
        "tokenRecipe": "title: {path} | text: {content.strip()}",
        "tokenLimit": args.token_cap,
        "canonicalChunkIds": "NOT_ASSIGNED",
        "summary": summary,
        "files": results,
        "fileErrors": file_errors,
        "promotionStatus": "NOT_AUTHORIZED",
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("x", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    print(json.dumps(summary, indent=2))
    print("Receipt:", out.relative_to(root))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

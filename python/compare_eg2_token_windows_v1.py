"""Read-only token-window comparison on a bounded, source-pinned Svelte cohort."""
import argparse
import hashlib
import json
from pathlib import Path

from tokenizers import Tokenizer

from python.atlas_graph_runtime.token_window_source_spans_v1 import token_window_source_spans_v1


def digest(data):
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cohort", required=True)
    parser.add_argument("--tokenizer", required=True)
    parser.add_argument("--tokenizer-sha256", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--limit", type=int, default=8)
    parser.add_argument("--model-limit", type=int, default=512)
    parser.add_argument("--structural-spans")
    parser.add_argument("--structural-sha256")
    args = parser.parse_args()
    if not 1 <= args.limit <= 64 or not 1 <= args.model_limit <= 8192:
        raise ValueError("INVALID_BUDGET")
    root = Path.cwd().resolve()
    tokenizer_bytes = Path(args.tokenizer).read_bytes()
    if digest(tokenizer_bytes) != args.tokenizer_sha256:
        raise ValueError("TOKENIZER_DIGEST_MISMATCH")
    tok = Tokenizer.from_str(tokenizer_bytes.decode())
    tok.no_truncation()
    tok.no_padding()
    cohort_bytes = Path(args.cohort).read_bytes()
    cohort = json.loads(cohort_bytes)
    results = []
    structural_results = []
    structural = {}
    if args.structural_spans:
        raw = Path(args.structural_spans).read_bytes()
        if digest(raw) != args.structural_sha256:
            raise ValueError("STRUCTURAL_RECEIPT_DIGEST_MISMATCH")
        evidence = json.loads(raw)
        if evidence["cohortSha256"] != digest(cohort_bytes) or evidence["workspaceRevision"] != cohort["workspaceRevision"]:
            raise ValueError("STRUCTURAL_COHORT_MISMATCH")
        for entry in evidence["files"]:
            if entry["sourceRef"] in structural:
                raise ValueError("DUPLICATE_STRUCTURAL_SOURCE")
            structural[entry["sourceRef"]] = entry
    for entry in cohort["files"][:args.limit]:
        ref = entry["sourceRef"]
        file = (root / ref).resolve()
        if not file.is_relative_to(root) or file.suffix != ".svelte":
            raise ValueError("INVALID_SOURCE_PATH")
        source = file.read_bytes()
        if "sha256:" + digest(source) != entry["sourceRevision"]:
            raise ValueError("SOURCE_REVISION_MISMATCH:" + ref)
        if args.structural_spans:
            observed = structural.get(ref)
            if not observed or observed["sourceRevision"] != entry["sourceRevision"]:
                raise ValueError("STRUCTURAL_SOURCE_MISMATCH")
            for provider, nodes in (("treesitter", observed["chunks"]), ("svelte_compiler", observed.get("templateChunks", []))):
                parents = []
                for node in nodes:
                    start, end = node["startByte"], node["endByte"]
                    if not 0 <= start < end <= len(source) or digest(source[start:end]) != node["contentSha256"]:
                        raise ValueError("STRUCTURAL_SPAN_MISMATCH")
                    children = token_window_source_spans_v1(
                        source[start:end], tok, window_tokens=args.model_limit, overlap_tokens=0,
                        model_limit=args.model_limit, format_input=lambda s: f"title: {ref} | text: {s.strip()}",
                    ) if source[start:end].strip() else []
                    parents.append({"evidenceKey": node["evidenceKey"], "nodeType": node["nodeType"],
                                    "startByte": start, "endByte": end,
                                    "children": [{**child, "startByte": start + child["startByte"],
                                                  "endByte": start + child["endByte"]} for child in children]})
                # Preserve code outside observed nodes for a fair whole-file comparison.
                ranges = sorted((p["startByte"], p["endByte"]) for p in parents)
                gaps, cursor = [], 0
                for start, end in ranges + [(len(source), len(source))]:
                    if start > cursor:
                        gap = source[cursor:start]
                        if gap.strip():
                            spans = token_window_source_spans_v1(
                                gap, tok, window_tokens=args.model_limit, overlap_tokens=0,
                                model_limit=args.model_limit, format_input=lambda s: f"title: {ref} | text: {s.strip()}",
                            )
                            gaps.extend({**s, "startByte": cursor + s["startByte"],
                                         "endByte": cursor + s["endByte"]} for s in spans)
                    cursor = max(cursor, end)
                structural_results.append({"sourceRef": ref, "provider": provider,
                                           "syntaxStatus": observed["syntaxStatus"], "parents": parents,
                                           "residualSpans": gaps})
        for size in (128, 256, 384, 512):
            for overlap in (0, 32, 64):
                spans = token_window_source_spans_v1(
                    source, tok, window_tokens=size, overlap_tokens=overlap,
                    model_limit=args.model_limit, format_input=lambda s: f"title: {ref} | text: {s.strip()}",
                )
                results.append({"sourceRef": ref, "sourceRevision": entry["sourceRevision"],
                                "window": size, "overlap": overlap, "spans": spans})
    report = {"schema": "atlas.eg2-token-window-comparison.v1",
              "cohortSha256": digest(cohort_bytes), "tokenizerSha256": args.tokenizer_sha256,
              "workspaceRevision": cohort["workspaceRevision"], "modelLimit": args.model_limit,
              "files": min(args.limit, len(cohort["files"])), "results": results,
              "structuralReceiptSha256": args.structural_sha256 if args.structural_spans else None,
              "structuralResults": structural_results,
              "writesPerformed": False, "productionAdmission": False,
              "limitations": ["Token-window diagnostics only; no embeddings or relevance judgments.",
                              "Structural observations may overlap or omit source regions and are not resolved symbols."]}
    output = (root / args.output).resolve()
    if output.parent != (root / ".tmp/review").resolve():
        raise ValueError("OUTPUT_MUST_BE_REVIEW_ARTIFACT")
    data = (json.dumps(report, indent=2, ensure_ascii=False) + "\n").encode()
    with output.open("xb") as handle:
        handle.write(data)
    print(json.dumps({"output": args.output, "sha256": digest(data), "files": report["files"],
                      "configurations": len(results)}))


if __name__ == "__main__":
    main()

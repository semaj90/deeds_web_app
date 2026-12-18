"""Bounded source-byte token-window comparison. No canonical writes."""
import argparse
import ast
import hashlib
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
sys.path.insert(0, str(ROOT))
from atlas_token_window_audit_v1 import token_window_proposals_v1
from atlas_graph_runtime.eg2_onnx_adapter_v1 import DEFAULT_EG2_ONNX_DIR, _load_cached_tokenizer


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    output = args.output.resolve()
    if not output.is_relative_to((ROOT / ".tmp/review").resolve()):
        raise ValueError("WINDOW_AUDIT_OUTPUT_OUTSIDE_REVIEW")
    spec = importlib.util.spec_from_file_location("baseline", ROOT / "scripts/atlas/eval-okf-ssl-baseline-v1.py")
    baseline = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(baseline)
    tok = _load_cached_tokenizer(str((DEFAULT_EG2_ONNX_DIR / "tokenizer.json").resolve()))
    paths = subprocess.check_output(["git", "ls-files", "--", "python/atlas_*.py"], cwd=ROOT).decode().splitlines()
    paths = sorted(paths, key=lambda p: hashlib.sha256(p.encode()).digest())[:24]
    sources = []
    for path in paths:
        raw = (ROOT / path).read_bytes()
        try:
            tree = ast.parse(raw)
        except (SyntaxError, UnicodeError):
            continue
        lines = raw.splitlines(keepends=True)
        offsets = [0]
        for line in lines:
            offsets.append(offsets[-1] + len(line))
        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and node.end_lineno:
                start, end = offsets[node.lineno - 1], offsets[node.end_lineno]
                sources.append({"path": path, "revision": hashlib.sha256(raw).hexdigest(),
                                "name": node.name, "start": start, "end": end, "raw": raw})
                break
    if len(sources) < 2:
        raise ValueError("WINDOW_AUDIT_COHORT_TOO_SMALL")
    queries = [r["name"] for r in sources]
    results = {}
    structural_docs = [s["raw"][s["start"]:s["end"]].decode("utf-8") for s in sources]
    structural_ranks = baseline.ranks(baseline.bm25(queries, structural_docs))
    results["python_ast_declaration"] = {
        "windows": len(structural_docs),
        "overModelLimit": sum(len(tok.encode("title: none | text: " + d).ids) > 512 for d in structural_docs),
        "sourceRecallAt1": float((structural_ranks == 1).mean()),
        "sourceMrr": float((1 / structural_ranks).mean()),
        "note": "Unsplit declaration baseline; over-limit declarations are reported, not encoded."
    }
    for window in (128, 256, 384, 512):
        for overlap in (0, 32, 64):
            docs, owners, over = [], [], 0
            for i, source in enumerate(sources):
                windows = token_window_proposals_v1(source["raw"], tok, window=window,
                    overlap=overlap, prompt="title: none | text: ")
                for w in windows:
                    over += not w["fitsModelLimit"]
                    if not w["fitsModelLimit"]:
                        continue
                    docs.append(source["raw"][w["startByte"]:w["endByte"]].decode())
                    owners.append(i)
            scores = baseline.bm25(queries, docs)
            ranks = []
            for i, row in enumerate(scores):
                own = max((float(v) for v, owner in zip(row, owners) if owner == i), default=0)
                # Evaluate source-level retrieval with deterministic pessimistic ties.
                best = {}
                for value, owner in zip(row, owners):
                    best[owner] = max(best.get(owner, 0), float(value))
                ranks.append(sum(v >= own for v in best.values()) if own > 0 else len(sources) + 1)
            results[f"{window}/{overlap}"] = {"windows": len(docs), "overModelLimit": over,
                "sourceRecallAt1": sum(r == 1 for r in ranks) / len(ranks),
                "sourceMrr": sum(1/r for r in ranks) / len(ranks)}
    report = {"schema": "atlas.source-token-window-audit.v1", "authority": "PROPOSAL_ONLY",
              "labelPolicy": "UNREVIEWED_FIRST_DECLARATION_NAME_TO_FILE", "sources": [
                  {k: v for k, v in s.items() if k != "raw"} for s in sources],
              "results": results, "datastoreWritesPerformed": False}
    with output.open("x", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(json.dumps({"sources": len(sources), "results": results}))


if __name__ == "__main__":
    main()

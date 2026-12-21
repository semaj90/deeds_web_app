"""Measure frozen chunk inputs with the local EG2 tokenizer; never embed or write stores."""
import argparse
import hashlib
import json
from pathlib import Path

from tokenizers import Tokenizer


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def model_windows(text, tokenizer, width, overlap, title=None):
    if width <= 0 or not 0 <= overlap < width:
        raise ValueError("INVALID_WINDOW")
    if tokenizer.truncation is not None or tokenizer.padding is not None:
        raise ValueError("UNBOUNDED_OR_TRUNCATED_TOKENIZER_REQUIRED")
    offsets = tokenizer.encode(text, add_special_tokens=False).offsets
    if any(not 0 <= a <= b <= len(text) for a, b in offsets):
        raise ValueError("INVALID_TOKEN_OFFSETS")
    offsets = [(a, b) for a, b in offsets if b > a]
    if any(a > c for (a, _), (c, _) in zip(offsets, offsets[1:])):
        raise ValueError("UNORDERED_TOKEN_OFFSETS")
    if not offsets:
        # Whitespace and other tokenizer-skipped source still needs byte coverage.
        if text:
            rendered = f"title: {title or 'none'} | text: {text.strip()}" if title is not None else text
            if len(tokenizer.encode(rendered, add_special_tokens=title is not None).ids) > width:
                raise ValueError("RECIPE_OVERHEAD_EXCEEDS_WINDOW")
            return [(0, len(text.encode()), 0, 0)]
        return []
    # Include inter-token whitespace and preserve UTF-8 byte boundaries.
    boundaries = [0] + [len(text[:a].encode()) for a, _ in offsets[1:]]
    boundaries.append(len(text.encode()))
    result = []
    start = 0
    while start < len(offsets):
        end = min(start + width, len(offsets))
        if title is not None:
            while end > start:
                body = text.encode()[boundaries[start]:boundaries[end]].decode()
                rendered = f"title: {title or 'none'} | text: {body.strip()}"
                if len(tokenizer.encode(rendered, add_special_tokens=True).ids) <= width:
                    break
                end -= 1
            if end == start:
                raise ValueError("RECIPE_OVERHEAD_EXCEEDS_WINDOW")
        result.append((boundaries[start], boundaries[end], start, end))
        if end == len(offsets):
            break
        start = max(start + 1, end - overlap)
    return result


def model_window_variants(candidates, tokenizer):
    variants = []
    for width in (128, 256, 384, 512):
        for overlap in (0, 32, 64):
            name = f"eg2-token-window-{width}-overlap-{overlap}"
            chunks = []
            for parent in candidates:
                source = parent["contentUtf8"].encode()
                for start, end, token_start, token_end in model_windows(parent["contentUtf8"], tokenizer, width, overlap, parent["sourceRef"]):
                    content = source[start:end]
                    rendered = f"title: {parent['sourceRef'] or 'none'} | text: {content.decode('utf-8').strip()}"
                    input_tokens = len(tokenizer.encode(rendered, add_special_tokens=True).ids)
                    chunks.append({"candidateId": f'{parent["candidateId"]}:{name}:{start}-{end}',
                                   "parentCandidateId": parent["candidateId"], "parentOrdinal": parent["candidateOrdinal"],
                                   "sourceRef": parent["sourceRef"], "sourceRevision": parent["sourceRevision"],
                                   "workspaceRevision": parent["workspaceRevision"], "byteStart": start, "byteEnd": end,
                                   "contentSha256": digest(content), "text": content.decode(),
                                   "inputTokens": input_tokens, "inputSha256": digest(rendered.encode()),
                                   "windowSize": width, "overlap": overlap,
                                   "surfaceTokenStart": token_start, "surfaceTokenEnd": token_end})
            variants.append({"variant": name, "windowTokenBasis": "EG2_RECIPE_TOKENS_INCLUDING_SPECIAL", "chunks": chunks})
    return variants


def verify_model_windows(windows, candidates, tokenizer, release_hash, tokenizer_hash):
    """Independently remeasure exported recipes against the pinned tokenizer."""
    if tokenizer.truncation is not None or tokenizer.padding is not None:
        raise ValueError("UNBOUNDED_OR_TRUNCATED_TOKENIZER_REQUIRED")
    if (windows.get("schema") != "atlas.frozen-eg2-token-windows.v1"
            or windows.get("releaseManifestSha256") != release_hash
            or windows.get("tokenizerSha256") != tokenizer_hash):
        raise ValueError("WINDOW_AUTHORITY_MISMATCH")
    parents = {c["candidateId"]: c for c in candidates}
    if len(parents) != len(candidates):
        raise ValueError("DUPLICATE_CANDIDATE")
    expected = {f"eg2-token-window-{w}-overlap-{o}": (w, o)
                for w in (128, 256, 384, 512) for o in (0, 32, 64)}
    variants = windows.get("variants", [])
    if len(variants) != len(expected) or {v["variant"] for v in variants} != set(expected):
        raise ValueError("WINDOW_VARIANTS_INVALID")
    for variant in variants:
        width, overlap = expected[variant["variant"]]
        if variant.get("windowTokenBasis") != "EG2_RECIPE_TOKENS_INCLUDING_SPECIAL":
            raise ValueError("WINDOW_TOKEN_BASIS_INVALID")
        seen = set()
        spans = {key: [] for key in parents}
        for chunk in variant["chunks"]:
            parent = parents.get(chunk.get("parentCandidateId"))
            if (parent is None or chunk["candidateId"] in seen
                    or chunk.get("parentOrdinal") != parent["candidateOrdinal"]
                    or any(chunk.get(k) != parent[k] for k in ("sourceRef", "sourceRevision", "workspaceRevision"))
                    or chunk.get("windowSize") != width or chunk.get("overlap") != overlap):
                raise ValueError("WINDOW_IDENTITY_MISMATCH")
            seen.add(chunk["candidateId"])
            raw = parent["contentUtf8"].encode()
            start, end = chunk["byteStart"], chunk["byteEnd"]
            if type(start) is not int or type(end) is not int or not 0 <= start < end <= len(raw):
                raise ValueError("WINDOW_SPAN_INVALID")
            content = raw[start:end]
            if content.decode("utf-8", errors="strict") != chunk["text"] or digest(content) != chunk["contentSha256"]:
                raise ValueError("WINDOW_SPAN_INVALID")
            recipe = f"title: {parent['sourceRef'] or 'none'} | text: {chunk['text'].strip()}"
            count = len(tokenizer.encode(recipe, add_special_tokens=True).ids)
            if (count != chunk["inputTokens"] or count > width
                    or digest(recipe.encode()) != chunk["inputSha256"]):
                raise ValueError("WINDOW_REMEASUREMENT_MISMATCH")
            spans[parent["candidateId"]].append((start, end))
        for key, ranges in spans.items():
            covered = 0
            for start, end in sorted(ranges):
                if start > covered:
                    raise ValueError("WINDOW_COVERAGE_GAP")
                covered = max(covered, end)
            if covered != len(parents[key]["contentUtf8"].encode()):
                raise ValueError("WINDOW_COVERAGE_GAP")
    return {"variantsVerified": len(variants), "parentsVerified": len(parents)}


def measure(report, candidates, tokenizer, max_tokens):
    if max_tokens <= 0 or tokenizer.truncation is not None or tokenizer.padding is not None:
        raise ValueError("UNBOUNDED_OR_TRUNCATED_TOKENIZER_REQUIRED")
    by_id = {c["candidateId"]: c for c in candidates}
    if len(by_id) != len(candidates):
        raise ValueError("DUPLICATE_CANDIDATE")
    variants = []
    for variant in report["chunkingAblations"]["variants"]:
        rows = []
        seen = set()
        for chunk in variant.get("chunkIdentityMap", []):
            if chunk["candidateId"] in seen:
                raise ValueError("DUPLICATE_CHUNK")
            seen.add(chunk["candidateId"])
            parent = by_id[chunk["parentCandidateId"]]
            if any(chunk[k] != parent[k] for k in ("sourceRef", "sourceRevision", "workspaceRevision")):
                raise ValueError("SOURCE_IDENTITY_MISMATCH")
            source = parent["contentUtf8"].encode("utf-8")
            start, end = chunk["byteStart"], chunk["byteEnd"]
            if not 0 <= start < end <= len(source):
                raise ValueError("INVALID_SPAN")
            content = source[start:end]
            if digest(content) != chunk["contentSha256"]:
                raise ValueError("CHUNK_DIGEST_MISMATCH")
            # Match the existing eg-doc-title-text-v1 recipe.
            rendered = f"title: {parent['sourceRef'] or 'none'} | text: {content.decode('utf-8').strip()}"
            count = len(tokenizer.encode(rendered, add_special_tokens=True).ids)
            rows.append({"chunkId": chunk["candidateId"], "inputSha256": digest(rendered.encode()),
                         "tokens": count, "exceedsBudget": count > max_tokens})
        counts = sorted(r["tokens"] for r in rows)
        variants.append({"variant": variant["variant"], "chunks": rows, "chunkCount": len(rows),
                         "overBudget": sum(r["exceedsBudget"] for r in rows),
                         "maxTokens": max(counts) if counts else None})
    return variants


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--release", type=Path, required=True)
    parser.add_argument("--report", type=Path)
    parser.add_argument("--tokenizer", type=Path, required=True)
    parser.add_argument("--max-tokens", type=int)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--windows-output", type=Path)
    parser.add_argument("--verify-windows", type=Path)
    args = parser.parse_args()
    if not args.verify_windows and (not args.report or not args.output or not args.max_tokens):
        parser.error("--report, --max-tokens and --output are required for measurement")
    if args.output and args.output.parent.as_posix() != ".tmp/review":
        raise ValueError("SCRATCH_OUTPUT_REQUIRED")
    manifest_bytes = (args.release / "manifest.json").read_bytes()
    manifest = json.loads(manifest_bytes)
    manifest_hash = digest(manifest_bytes)
    if manifest_hash != (args.release / "manifest.sha256").read_text().split()[0]:
        raise ValueError("MANIFEST_DIGEST_MISMATCH")
    candidates_bytes = (args.release / "candidates.jsonl").read_bytes()
    if digest(candidates_bytes) != manifest["artifacts"]["candidates.jsonl"]["sha256"]:
        raise ValueError("CANDIDATE_DIGEST_MISMATCH")
    candidates = [json.loads(line) for line in candidates_bytes.splitlines() if line]
    tokenizer = Tokenizer.from_file(str(args.tokenizer))
    tokenizer.no_truncation()
    tokenizer.no_padding()
    if args.verify_windows:
        window_bytes = args.verify_windows.read_bytes()
        proof = verify_model_windows(json.loads(window_bytes), candidates, tokenizer, manifest_hash,
                                     digest(args.tokenizer.read_bytes()))
        print(json.dumps({**proof, "windowsSha256": digest(window_bytes),
                          "authority": "DIAGNOSTIC_ONLY"}))
        return
    report_bytes = args.report.read_bytes()
    report = json.loads(report_bytes)
    if report["releaseManifestSha256"] != manifest_hash or report["workspaceRevision"] != manifest["workspaceRevision"]:
        raise ValueError("REPORT_RELEASE_MISMATCH")
    if args.windows_output:
        if args.windows_output.parent.as_posix() != ".tmp/review":
            raise ValueError("SCRATCH_OUTPUT_REQUIRED")
        windows = {"schema": "atlas.frozen-eg2-token-windows.v1", "releaseManifestSha256": manifest_hash,
                   "tokenizerSha256": digest(args.tokenizer.read_bytes()),
                   "variants": model_window_variants(candidates, tokenizer)}
        with args.windows_output.open("x", encoding="utf-8", newline="\n") as f:
            json.dump(windows, f, ensure_ascii=False, sort_keys=True)
    result = {"schema": "atlas.frozen-chunk-eg2-token-budget.v1", "releaseManifestSha256": manifest_hash,
              "chunkReportSha256": digest(report_bytes), "tokenizerSha256": digest(args.tokenizer.read_bytes()),
              "recipe": "eg-doc-title-text-v1", "maxTokens": args.max_tokens,
              "authority": "DIAGNOSTIC_ONLY", "variants": measure(report, candidates, tokenizer, args.max_tokens)}
    output = (json.dumps(result, sort_keys=True, indent=2) + "\n").encode()
    with args.output.open("xb") as f:
        f.write(output)
    print(json.dumps({"output": str(args.output), "sha256": digest(output),
                      "variants": len(result["variants"])}))


if __name__ == "__main__":
    main()

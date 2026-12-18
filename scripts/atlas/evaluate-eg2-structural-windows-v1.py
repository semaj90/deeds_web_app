"""Read-only source-span/window comparison using the existing pinned tokenizer."""
import argparse
import hashlib
import json
from pathlib import Path

from tokenizers import Tokenizer


def sha(data):
    return hashlib.sha256(data).hexdigest()


def formatted(path, text):
    return f"title: {path or 'none'} | text: {text.strip()}"


def coverage(spans):
    total = 0
    previous_end = 0
    for start, end in sorted(spans):
        total += max(0, end - max(start, previous_end))
        previous_end = max(previous_end, end)
    return total


def structural_selection(spans, limit):
    """Diagnostic selection of existing AST spans, longest fitting span first."""
    selected = []
    cursor = 0
    for start, end, tokens in sorted(spans, key=lambda s: (s[0], -s[1])):
        if start >= cursor and tokens <= limit:
            selected.append((start, end, tokens))
            cursor = end
    return selected


def windows(text, path, tokenizer, limit, overlap):
    """Return character spans; count the actual formatted input without truncation."""
    if not 0 <= overlap < limit:
        raise ValueError("INVALID_WINDOW")
    offsets = [(a, b) for a, b in tokenizer.encode(text, add_special_tokens=False).offsets if b > a]
    if not offsets:
        return []
    result = []
    start = 0
    while start < len(offsets):
        end = min(start + limit, len(offsets))
        while end > start:
            a = 0 if start == 0 else offsets[start][0]
            b = len(text) if end == len(offsets) else offsets[end][0]
            count = len(tokenizer.encode(formatted(path, text[a:b])).ids)
            if b > a and count <= limit:
                break
            end -= 1
        if end == start:
            raise ValueError("PROMPT_OR_TOKEN_EXCEEDS_LIMIT")
        result.append((a, b, count))
        if end == len(offsets):
            break
        # Progress is guaranteed even when the requested overlap exceeds usable capacity.
        start = max(start + 1, end - overlap)
    return result


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--audit", type=Path, required=True)
    p.add_argument("--tokenizer", type=Path, required=True)
    p.add_argument("--tokenizer-sha256", required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--max-files", type=int, default=12)
    args = p.parse_args()
    if not 1 <= args.max_files <= 240:
        p.error("max-files must be between 1 and 240")
    if args.out.exists():
        p.error("output already exists")
    root = Path.cwd().resolve()
    token_hash = sha(args.tokenizer.read_bytes())
    if token_hash != args.tokenizer_sha256.removeprefix("sha256:").lower():
        raise ValueError("TOKENIZER_HASH_MISMATCH")
    tok = Tokenizer.from_file(str(args.tokenizer))
    tok.no_truncation()
    tok.no_padding()
    audit_bytes = args.audit.read_bytes()
    audit = json.loads(audit_bytes)
    if audit.get("schema") != "atlas.split-01.audit.v1":
        raise ValueError("AUDIT_SCHEMA_INVALID")
    results, rejected = [], []
    for row in sorted(audit["files"], key=lambda r: r["path"]):
        if len(results) >= args.max_files:
            break
        name = row["path"]
        try:
            target = (root / name).resolve()
            target.relative_to(root)
            if (root / name).is_symlink() or target.stat().st_size > 512 * 1024:
                raise ValueError("UNSAFE_OR_OVERSIZE")
            raw = target.read_bytes()
            if "sha256:" + sha(raw) != row.get("source_revision"):
                raise ValueError("SOURCE_REVISION_MISMATCH")
            text = raw.decode("utf-8", "strict")
            # Python tokenizer offsets are character offsets. Bind reported spans to UTF-8 bytes.
            byte_offsets = [0]
            for char in text:
                byte_offsets.append(byte_offsets[-1] + len(char.encode("utf-8")))
            structural = []
            for chunk in row.get("chunks", []):
                if chunk.get("status") != "VALID_SOURCE_SLICE":
                    continue
                a, b = chunk["start"], chunk["end"]
                if not 0 <= a < b <= len(raw) or sha(raw[a:b]) != chunk.get("chunk_sha256"):
                    raise ValueError("AST_SLICE_MISMATCH")
                content = raw[a:b].decode("utf-8", "strict")
                n = len(tok.encode(formatted(name, content)).ids)
                structural.append((a, b, n))
            if not structural:
                continue
            structural = sorted(set(structural))
            comparisons = []
            structural_comparisons = []
            for limit in (128, 256, 384, 512):
                selected = structural_selection(structural, limit)
                structural_comparisons.append({
                    "limit": limit, "count": len(selected),
                    "coveredBytes": coverage([(a, b) for a, b, _ in selected]),
                    "totalFormattedTokens": sum(n for _, _, n in selected),
                    "spans": selected,
                })
            for limit in (128, 256, 384, 512):
                for overlap in (0, 32, 64):
                    spans = windows(text, name, tok, limit, overlap)
                    byte_spans = [(byte_offsets[a], byte_offsets[b], n) for a, b, n in spans]
                    boundaries = {v for a, b, _ in structural for v in (a, b)}
                    comparisons.append({
                        "limit": limit, "overlap": overlap, "count": len(spans),
                        "maxFormattedTokens": max((n for _, _, n in spans), default=0),
                        "totalFormattedTokens": sum(n for _, _, n in spans),
                        "coveredBytes": coverage([(a, b) for a, b, _ in byte_spans]),
                        "astBoundaryEndpointsMatched": sum(v in boundaries for a, b, _ in byte_spans for v in (a, b)),
                        "spans": byte_spans,
                    })
            results.append({"path": name, "sourceRevision": row["source_revision"],
                            "sourceBytes": len(raw), "observedAstByteSpans": structural,
                            "astCoveredBytes": coverage([(a, b) for a, b, _ in structural]),
                            "astOver512": sum(n > 512 for _, _, n in structural),
                            "structuralSelections": structural_comparisons, "windows": comparisons})
        except (ValueError, OSError, UnicodeError, KeyError) as exc:
            reason = str(exc) if isinstance(exc, ValueError) and str(exc) in {
                "UNSAFE_OR_OVERSIZE", "SOURCE_REVISION_MISMATCH", "AST_SLICE_MISMATCH",
                "INVALID_WINDOW", "PROMPT_OR_TOKEN_EXCEEDS_LIMIT"
            } else type(exc).__name__
            rejected.append({"path": name, "reason": reason})
    report = {"schema": "atlas.eg2-structural-window-evaluation.v1",
              "auditSha256": sha(audit_bytes), "tokenizerSha256": token_hash,
              "recipe": "title: {path} | text: {content.strip()}",
              "baseline": "OBSERVED_AST_SPANS_NOT_CANONICAL_CHUNKS",
              "modelInputLimit": 512, "truncationEnabled": False,
              "writesPerformed": False, "productionAdmission": False,
              "files": results, "rejected": rejected}
    with args.out.open("x", encoding="utf-8") as out:
        json.dump(report, out, ensure_ascii=False, separators=(",", ":"))
    print(json.dumps({"files": len(results), "rejected": len(rejected), "report": str(args.out)}))


if __name__ == "__main__":
    main()

"""Read-only token census of the frozen EG2 manifest, plus a no-GPU adaptive batch simulation.

Rebuilds each document input as `title: {relative_path} | text: {content.strip()}`, checks it against
the manifest's input hash, and counts tokens with the pinned EG2 tokenizer without truncation.
Padded tokens (batch size x longest input in the batch) are a proxy for GPU work, not a timing.

Run from the repo root:  .venv-eg2-gpu/Scripts/python.exe scripts/atlas/eg2-context-census-readonly-v1.py
"""
from __future__ import annotations

import hashlib
import json
import subprocess
import time
from pathlib import Path

from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / ".tmp/review/eg2-reembed-manifest-20261129T001042415Z/eligible.ndjson"
MANIFEST_SHA256 = "62a97d890172b91b97f57af444dff36d17df22159a2463f0bc17e1b3e466e741"
TOKENIZER = ROOT / "models/embeddinggemma2/onnx-q8/tokenizer.json"
PROFILES = (512, 1024, 2048, 4096, 8192)
COHORT = 5000


def main() -> None:
    raw = MANIFEST.read_bytes()
    if hashlib.sha256(raw).hexdigest() != MANIFEST_SHA256:
        raise SystemExit("MANIFEST_SHA256_MISMATCH")
    expected = {}
    for line in raw.decode("utf-8").splitlines():
        if line:
            item = json.loads(line)
            expected[item["id"]] = item["inputSha256"]

    tokenizer = Tokenizer.from_file(str(TOKENIZER))
    tokenizer.no_truncation()
    tokenizer.no_padding()

    # CSV output avoids COPY text-format backslash escaping.
    sql = ("BEGIN READ ONLY; SET LOCAL statement_timeout='600s';\n"
           "COPY (SELECT json_build_object('i', id, 'p', relative_path, 'c', content)::text FROM codebase_chunk_index) "
           "TO STDOUT WITH (FORMAT csv, DELIMITER E'\\x02', QUOTE E'\\x01');\nROLLBACK;\n")
    proc = subprocess.Popen(
        ["docker", "exec", "-i", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db", "-X", "-q",
         "-v", "ON_ERROR_STOP=1"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    proc.stdin.write(sql.encode())
    proc.stdin.close()

    lengths: dict[str, int] = {}
    chars: dict[str, int] = {}
    mismatched = 0
    pending: list[tuple[str, str]] = []

    def flush() -> None:
        for (chunk_id, _), encoding in zip(pending, tokenizer.encode_batch([t for _, t in pending])):
            lengths[chunk_id] = len(encoding.ids)
        pending.clear()

    for line in proc.stdout:
        row = json.loads(line.decode("utf-8").rstrip("\r\n").strip("\x01"))
        digest = expected.get(row["i"])
        if digest is None:
            continue
        text = f"title: {(row['p'] or '').strip() or 'none'} | text: {(row['c'] or '').strip()}"
        if hashlib.sha256(text.encode("utf-8")).hexdigest() != digest:
            mismatched += 1
            continue
        chars[row["i"]] = len(text)
        pending.append((row["i"], text))
        if len(pending) >= 2000:
            flush()
    if proc.wait() != 0:
        raise SystemExit("PSQL_FAILED")
    if pending:
        flush()

    ordered = [lengths[i] for i in sorted(lengths)]
    n = len(ordered)
    ranked = sorted(ordered)
    pct = {f"p{p}": ranked[min(n - 1, n * p // 100)] for p in (50, 90, 95, 99)}
    over = {str(limit): sum(v > limit for v in ordered) for limit in PROFILES}

    def simulate(limit: int, budget: int, max_batch: int, by_length: bool) -> dict:
        padded = real = batches = 0
        for start in range(0, n, COHORT):  # reorder only inside a cohort so checkpoints keep ID order
            cohort = [min(v, limit) for v in ordered[start:start + COHORT]]
            if by_length:
                cohort.sort()
            group: list[int] = []
            for value in cohort + [None]:
                if value is not None and len(group) < max_batch and (len(group) + 1) * max(group + [value]) <= budget:
                    group.append(value)
                    continue
                if group:
                    padded += len(group) * max(group)
                    real += sum(group)
                    batches += 1
                group = [] if value is None else [value]
        return {"batches": batches, "paddedTokens": padded, "realTokens": real, "paddingShare": round(1 - real / padded, 4)}

    plans = {
        "id_order_512_batch8": simulate(512, 4096, 8, False),
        "length_sorted_512_batch8": simulate(512, 4096, 8, True),
        "length_sorted_512_budget4096_max32": simulate(512, 4096, 32, True),
        "length_sorted_8192_budget8192_max32": simulate(8192, 8192, 32, True),
    }
    report = {
        "schema": "atlas.eg2-context-census.v1", "manifestSha256": MANIFEST_SHA256,
        "tokenizerSha256": hashlib.sha256(TOKENIZER.read_bytes()).hexdigest(),
        "manifestEntries": len(expected), "counted": n, "inputHashMismatches": mismatched,
        "missingRows": len(expected) - n - mismatched,
        "tokens": {**pct, "max": ranked[-1], "total": sum(ordered)},
        "inputsOverProfile": over,
        "inputsOver8000Chars": sum(c > 8000 for c in chars.values()),
        "batchSimulation": plans,
        "limits": ["Padded tokens are a work proxy, not GPU time or VRAM.", "Batches above 8 and inputs above 512 tokens are not proven on this RTX engine."],
        "writesPerformed": False, "canonicalAuthority": False,
    }
    out = ROOT / f".tmp/review/eg2-context-census-{time.strftime('%Y%m%dT%H%M%S')}.json"
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=1))
    print("receipt", out.relative_to(ROOT).as_posix(), hashlib.sha256(out.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()

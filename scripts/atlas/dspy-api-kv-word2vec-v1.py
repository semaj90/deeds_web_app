"""API signature key-value records plus skip-gram word2vec neighbours for one local doc snapshot.

usage: py -3.13 scripts/atlas/dspy-api-kv-word2vec-v1.py SNAPSHOT_DIR OUT_PREFIX

CPU only, offline, no datastore access. Neighbours are PROPOSAL_ONLY word associations,
never identity or synonym claims. Refuses pages whose hash differs from the manifest and
never overwrites an output file.
"""
from __future__ import annotations

import collections
import hashlib
import json
import pathlib
import random
import re
import sys

import numpy as np

SEED, DIM, WINDOW, NEG, EPOCHS, MIN_COUNT, BATCH = 13, 100, 5, 5, 8, 4, 512
HEADING = re.compile(r"^(#{1,6}) (.+?)\s*\ufffd?\s*¶?\s*$", re.M)
TOKEN = re.compile(r"[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*")
STOP = set("the a an of to and or in is are be for with on that this it as by from if you "
           "your can we will not self none true false def return import class str int".split())


def tidy(text: str) -> str:
    text = re.sub(r"\s*\.\s*(?=[A-Za-z_])", ".", text)
    text = re.sub(r"\s*([\[\(])\s*", r"\1", text)
    text = re.sub(r"\s+([\]\),:])", r"\1", text)
    return re.sub(r"\s+", " ", text).strip()


def split_params(body: str) -> list[dict]:
    parts, depth, current = [], 0, ""
    for char in body:
        depth += char in "[({"
        depth -= char in "])}"
        if char == "," and depth == 0:
            parts.append(current)
            current = ""
        else:
            current += char
    parts.append(current)
    out = []
    for part in (p.strip() for p in parts):
        if not part or part in ("*", "/"):
            continue
        name, _, default = part.partition("=")
        name, _, annotation = name.partition(":")
        out.append({"name": name.strip(), "type": annotation.strip() or None,
                    "default": default.strip() or None})
    return out


def parse_signature(heading: str) -> dict | None:
    start = heading.find("(")
    if start < 0:
        return None
    depth = 0
    for index in range(start, len(heading)):
        depth += heading[index] == "("
        depth -= heading[index] == ")"
        if depth == 0:
            name = tidy(heading[:start]).replace(" ", "")
            if not TOKEN.fullmatch(name):
                return None
            returns = heading[index + 1:].strip()
            return {"name": name, "params": split_params(tidy(heading[start + 1:index])),
                    "returns": tidy(returns[2:]) if returns.startswith("->") else None}
    return None


def records_for(page: dict, text: str) -> list[dict]:
    owner, out = None, []
    for match in HEADING.finditer(text):
        level, heading = len(match.group(1)), match.group(2)
        parsed = parse_signature(heading)
        if level <= 3:
            title = tidy(heading.lstrip("# ")).replace(" ", "")
            if parsed:
                owner = parsed["name"]
            elif title.startswith("dspy."):
                owner = title.split("(")[0]
        if not parsed:
            continue
        name = parsed["name"]
        if level >= 4 and owner:
            key, kind = f"{owner}.{name}", "method"
        else:
            key = name
            kind = "class" if name.rsplit(".", 1)[-1][:1].isupper() else "function"
        start = len(text[:match.start()].encode("utf-8"))
        out.append({"key": key, "kind": kind, "params": parsed["params"],
                    "returns": parsed["returns"], "url": page["canonicalUrl"],
                    "textSha256": page["normalizedTextSha256"],
                    "byteStart": start,
                    "byteEnd": start + len(match.group(0).encode("utf-8"))})
    return out


def tokens(text: str) -> list[str]:
    text = re.sub(r"```\n(?:\d+\n)+```", " ", text)
    out = []
    for tok in TOKEN.findall(text):
        is_code = "_" in tok or "." in tok or any(c.isupper() for c in tok[1:])
        tok = tok if is_code else tok.lower()
        if len(tok) > 1 and tok not in STOP:
            out.append(tok)
    return out


def train(docs: list[list[str]]) -> tuple[list[str], np.ndarray, collections.Counter]:
    counts = collections.Counter(t for d in docs for t in d)
    vocab = sorted(t for t, c in counts.items() if c >= MIN_COUNT)
    index = {t: i for i, t in enumerate(vocab)}
    rng = np.random.default_rng(SEED)
    picker = random.Random(SEED)
    total = sum(counts[t] for t in vocab)
    keep = {i: min(1.0, (1e-4 * total / counts[t]) ** 0.5) for t, i in index.items()}
    noise = np.array([counts[t] ** 0.75 for t in vocab])
    noise /= noise.sum()
    vin = (rng.random((len(vocab), DIM)) - 0.5) / DIM
    vout = np.zeros((len(vocab), DIM))
    for epoch in range(EPOCHS):
        pairs = []
        for doc in docs:
            ids = [index[t] for t in doc if t in index]
            ids = [i for i in ids if picker.random() < keep[i]]
            for pos, center in enumerate(ids):
                width = picker.randint(1, WINDOW)
                for other in ids[max(0, pos - width):pos] + ids[pos + 1:pos + 1 + width]:
                    pairs.append((center, other))
        arr = np.array(pairs)
        rng.shuffle(arr)
        rate = 0.05 * (1 - epoch / EPOCHS) + 0.005
        for at in range(0, len(arr), BATCH):
            centre, ctx = arr[at:at + BATCH, 0], arr[at:at + BATCH, 1]
            v = vin[centre]
            targets = np.concatenate(
                [ctx[:, None], rng.choice(len(vocab), (len(ctx), NEG), p=noise)], axis=1)
            u = vout[targets]
            score = np.einsum("bd,bkd->bk", v, u)
            grad = 1.0 / (1.0 + np.exp(-np.clip(score, -10, 10)))
            grad[:, 0] -= 1.0
            np.add.at(vin, centre, -rate * np.einsum("bk,bkd->bd", grad, u))
            np.add.at(vout, targets.ravel(), -rate * (grad[:, :, None] * v[:, None, :]).reshape(-1, DIM))
        print(f"epoch {epoch + 1}/{EPOCHS} pairs={len(arr)}", flush=True)
    unit = vin - vin.mean(axis=0)
    unit /= np.linalg.norm(unit, axis=1, keepdims=True) + 1e-12
    return vocab, unit, counts


def main(snapshot: str, prefix: str) -> None:
    root = pathlib.Path(snapshot)
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    docs, records = [], []
    for page in manifest["pages"]:
        raw = (root / page["artifactRefs"]["normalizedText"]).read_bytes()
        if hashlib.sha256(raw).hexdigest() != page["normalizedTextSha256"].removeprefix("sha256:"):
            raise SystemExit(f"PAGE_HASH_MISMATCH:{page['canonicalUrl']}")
        text = raw.decode("utf-8")
        docs.append(tokens(text))
        if "/api/" in page["canonicalUrl"]:
            records += records_for(page, text)
    unique = {(r["key"], r["url"]): r for r in records}
    vocab, unit, counts = train(docs)
    index = {t: i for i, t in enumerate(vocab)}

    def neighbours(term: str, k: int = 8) -> list[dict]:
        if term not in index:
            return []
        sims = unit @ unit[index[term]]
        order = [i for i in np.argsort(-sims) if vocab[i] != term][:k]
        return [{"term": vocab[i], "cosine": round(float(sims[i]), 4)} for i in order]

    rows = []
    for record in sorted(unique.values(), key=lambda r: (r["key"], r["url"])):
        short = record["key"].rsplit(".", 1)[-1]
        term = next((t for t in (record["key"], short, short.lower()) if t in index), None)
        rows.append({**record, "w2vTerm": term, "w2vCount": counts.get(term, 0),
                     "w2vNeighbors": neighbours(term) if term else [],
                     "status": "PROPOSAL_ONLY"})
    meta = {"schema": "atlas.doc-api-kv-word2vec.v1", "corpusId": manifest["corpusId"],
            "pagesManifestSha256": manifest["pagesManifestSha256"], "pages": len(docs),
            "tokens": sum(map(len, docs)), "vocabulary": len(vocab), "records": len(rows),
            "params": {"seed": SEED, "dim": DIM, "window": WINDOW, "negative": NEG,
                       "epochs": EPOCHS, "minCount": MIN_COUNT, "batch": BATCH},
            "canonicalAuthority": False}
    with open(prefix + ".jsonl", "x", encoding="utf-8") as out:
        out.writelines(json.dumps(r, ensure_ascii=False) + "\n" for r in rows)
    probes = ["JSONAdapter", "ChatAdapter", "GEPA", "signature", "metric", "optimizer",
              "use_native_function_calling", "BaseLM", "trainset", "tools"]
    meta["probes"] = {p: neighbours(p) for p in probes}
    with open(prefix + ".meta.json", "x", encoding="utf-8") as out:
        json.dump(meta, out, indent=1)
    print(json.dumps({k: meta[k] for k in ("pages", "tokens", "vocabulary", "records")}))
    for probe in probes:
        print(probe, [n["term"] for n in meta["probes"][probe][:6]])
    sample = next((r for r in rows if r["key"] == "dspy.JSONAdapter"), None)
    print(json.dumps(sample["params"] if sample else None))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])

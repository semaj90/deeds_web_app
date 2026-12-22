"""EG2-BACKFILL-04: dense, keyword and hybrid (RRF) retrieval on backfilled vs earlier rows. Read-only.

Queries are the first comment line of the target chunk (known-item, not human judged). Because that
text is inside the chunk, keyword search is favoured; compare cohorts and lanes with that in mind.
A hit is any chunk whose trimmed content equals the target's. Queries embed on the CPU worker (:8094).
argv[1] = new JSON report path; argv[2] = optional [{"id8","query"}] file replacing the comment queries.
No database writes. No reranker.
"""
import importlib.util
import json
import pathlib
import subprocess
import sys

import numpy as np

here = pathlib.Path(__file__)
spec = importlib.util.spec_from_file_location("rel", here.with_name("eg2-title-form-relevance-readonly-v1.py"))
rel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rel)
base = rel.base
N = 300
DEPTH = 100
COHORTS = {"backfill_2026_12_22": "e.created_at::date = DATE '2026-12-22'",
           "earlier_rows": "e.created_at::date < DATE '2026-12-22'"}


def jsonl(q):
    return [json.loads(x) for x in rel.sql(q).decode("utf-8").splitlines() if x.startswith(("{", "["))]


def main(report_path, queries_path=None):
    rep = base.REP
    rows = jsonl(
        "SELECT json_build_object('id', e.source_id, 'h', md5(btrim(c.content, E' \\t\\r\\n'))) "
        "FROM public.codebase_chunk_eg2_embeddings e JOIN public.codebase_chunk_index c ON c.id=e.source_id "
        f"WHERE e.representation_id='{rep}'")
    hash_of = {r["id"]: r["h"] for r in rows}

    # Legacy duplicates (Wave 41): no revision, no lines, path only exists under sveltekit-frontend/.
    root = here.parents[2]
    legacy = {r["id"] for r in jsonl(
        "SELECT json_build_object('id', e.source_id, 'p', c.relative_path) "
        "FROM public.codebase_chunk_eg2_embeddings e JOIN public.codebase_chunk_index c ON c.id=e.source_id "
        f"WHERE e.representation_id='{rep}' AND c.source_revision IS NULL AND c.line_start IS NULL")
        if not (root / r["p"]).exists() and (root / "sveltekit-frontend" / r["p"]).exists()}

    raw = subprocess.run(base.PSQL + [
        "COPY (SELECT source_id, embedding::vector(768) FROM public.codebase_chunk_eg2_embeddings "
        f"WHERE representation_id='{rep}') TO STDOUT (FORMAT binary)"], capture_output=True, check=True).stdout
    off = 19 + int.from_bytes(raw[15:19], "big")
    dt = np.dtype([("nf", ">i2"), ("il", ">i4"), ("id", "V16"), ("vl", ">i4"),
                   ("dim", ">i2"), ("pad", ">i2"), ("v", ">f4", 768)])
    a = np.frombuffer(raw, dtype=dt, count=(len(raw) - off - 2) // dt.itemsize, offset=off)
    ids = []
    for i in a["id"]:
        h = bytes(i).hex()
        ids.append(f"{h[:8]}-{h[8:12]}-{h[12:16]}-{h[16:20]}-{h[20:]}")
    full = a["v"].astype(np.float32)
    full /= np.linalg.norm(full, axis=1, keepdims=True)

    report = {"schema": "atlas.eg2-backfill-retrieval-quality.v1", "corpus_rows": len(ids),
              "databaseWrites": False, "canonicalAuthority": False, "reranker": None,
              "relevance": "known-item; not human judged",
              "queries_file": queries_path,
              "legacy_rows": len(legacy),
              "cohorts": {}}
    given = json.load(open(queries_path, encoding="utf-8")) if queries_path else None
    for name, where in ([("supplied_queries", "")] if given else COHORTS.items()):
        sample = [] if given else jsonl(
            "SELECT json_build_object('id', e.source_id, 'c', c.content) "
            "FROM public.codebase_chunk_eg2_embeddings e JOIN public.codebase_chunk_index c ON c.id=e.source_id "
            f"WHERE e.representation_id='{rep}' AND {where} "
            "ORDER BY md5('quality-v1' || e.source_id::text) LIMIT 2000")
        picked = []
        for g in given or []:
            match = [i for i in ids if i.startswith(g["id8"])]
            assert len(match) == 1, g["id8"]
            picked.append((match[0], g["query"]))
        for r in sample:
            m = rel.COMMENT.search(r["c"])
            if m:
                picked.append((r["id"], m.group(1).strip()))
            if len(picked) == N:
                break
        q = base.embed([f"task: code retrieval | query: {t}" for _, t in picked])
        scores = q @ full.T

        dense, hnsw_recall, lexical = [], [], []
        for n, (target, text) in enumerate(picked):
            top = np.argpartition(-scores[n], DEPTH)[:DEPTH]
            dense.append([ids[i] for i in top[np.argsort(-scores[n][top])]])
            vec = "[" + ",".join(f"{x:.7f}" for x in q[n]) + "]"
            ann = rel.sql(
                "SET hnsw.ef_search=100; SELECT source_id FROM public.codebase_chunk_eg2_embeddings "
                f"WHERE representation_id='{rep}' ORDER BY embedding <=> '{vec}'::halfvec(768) LIMIT 10"
            ).decode().split()
            ann = [x for x in ann if x in hash_of]
            tenth = scores[n][top].min() if len(top) < 10 else np.sort(scores[n][top])[-10]
            pos = {ids[i]: scores[n][i] for i in top}
            hnsw_recall.append(sum(pos.get(x, -2.0) >= tenth - 1e-6 for x in ann) / 10)
            words = "".join(ch if ch.isalnum() or ch == "_" else " " for ch in text)
            found = rel.sql(
                "SELECT id FROM public.codebase_chunk_index "
                f"WHERE content ||| '{words}' ORDER BY pdb.score(id) DESC LIMIT {DEPTH * 3}"
            ).decode().split()
            lexical.append([x for x in found if x in hash_of][:DEPTH])

        hybrid = []
        for d, l in zip(dense, lexical):
            s = {}
            for lane in (d, l):
                for rank, x in enumerate(lane, 1):
                    s[x] = s.get(x, 0.0) + 1.0 / (60 + rank)
            hybrid.append(sorted(s, key=lambda x: (-s[x], x))[:DEPTH])

        out = {"queries": len(picked), "hnsw_recall@10_vs_exact": float(np.mean(hnsw_recall))}
        rr = {}
        for lane, lists in (("dense_exact", dense), ("keyword_bm25", lexical), ("hybrid_rrf", hybrid)):
            ranks = []
            for (target, _), got in zip(picked, lists):
                want = hash_of[target]
                ranks.append(next((k for k, x in enumerate(got, 1) if hash_of[x] == want), DEPTH + 1))
            r = np.array(ranks)
            rr[lane] = np.where(r <= 10, 1.0 / r, 0.0)
            out[lane] = {"hit@1": float((r <= 1).mean()), "hit@10": float((r <= 10).mean()),
                         "mrr@10": float(rr[lane].mean()), "not_in_top100": float((r > DEPTH).mean())}
        diff = rr["hybrid_rrf"] - rr["dense_exact"]
        boot = np.random.default_rng(0).choice(diff, size=(10000, len(diff))).mean(1)
        out["hybrid_minus_dense_mrr@10"] = {"mean": float(diff.mean()),
                                            "ci95": [float(np.quantile(boot, .025)), float(np.quantile(boot, .975))]}
        # Same queries with legacy rows removed; only queries whose target is not itself legacy.
        keep = [n for n, (target, _) in enumerate(picked) if target not in legacy]
        out["legacy"] = {"queries_with_legacy_target": len(picked) - len(keep), "scored_queries": len(keep)}
        for lane, lists in (("dense_exact", dense), ("keyword_bm25", lexical), ("hybrid_rrf", hybrid)):
            if lane == "hybrid_rrf":
                filtered = []
                for n in keep:
                    f = {}
                    for part in (dense[n], lexical[n]):
                        for rank, x in enumerate([y for y in part if y not in legacy], 1):
                            f[x] = f.get(x, 0.0) + 1.0 / (60 + rank)
                    filtered.append(sorted(f, key=lambda x: (-f[x], x))[:DEPTH])
            else:
                filtered = [[y for y in lists[n] if y not in legacy] for n in keep]
            row = {"legacy_share_of_top10_slots": float(np.mean([sum(x in legacy for x in lists[n][:10]) / 10 for n in keep])),
                   "queries_with_legacy_in_top10": int(sum(any(x in legacy for x in lists[n][:10]) for n in keep))}
            for label, got_lists in (("with_legacy", [lists[n] for n in keep]), ("without_legacy", filtered)):
                r = np.array([next((k for k, x in enumerate(got, 1) if hash_of[x] == hash_of[picked[n][0]]), DEPTH + 1)
                              for n, got in zip(keep, got_lists)])
                row[label] = {"hit@10": float((r <= 10).mean()), "mrr@10": float(np.where(r <= 10, 1.0 / r, 0.0).mean())}
            out["legacy"][lane] = row
        report["cohorts"][name] = out
    with open(report_path, "x", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main(*sys.argv[1:3])

"""Compare library transcript chunks with repository code chunks, and CPU with RTX vectors.

Read-only: nothing is written to PostgreSQL, Qdrant or any cache; only the receipt file.

Code matches: a sampled transcript chunk is embedded as a code-retrieval query and searched against the
RTX-made code vectors. The hits are candidates. Similarity is not a reviewed link and not a training label.
With --rtx-url: the same chunks are embedded by both workers, and the report gives the cosine per chunk and
how much the top-10 lists agree, including a CPU query against RTX documents.

Usage: py -3.13 -X utf8 scripts/atlas/video_transcript_compare_v1.py --receipt <file.json>
         [--sample 100] [--code-matches 8] [--rtx-url http://127.0.0.1:18094]
"""
import argparse
import json
import sys
from pathlib import Path

import psycopg

from video_transcript_index_v1 import BATCH, DOCUMENT_TEMPLATE, EMBED_URL, call
from video_transcript_pg_load_v1 import database_url

CODE_REPRESENTATION = "semantic_768_eg2_trt_rtx_v1"
CODE_QUERY = "task: code retrieval | query: {text}"
PROSE_QUERY = "task: search result | query: {text}"


def embed_at(url: str, texts: list) -> list:
    manifest = call("GET", f"{url}/health")["artifact_manifest_sha256"]
    vectors: list = []
    for start in range(0, len(texts), BATCH):
        batch = texts[start : start + BATCH]
        result = call("POST", f"{url}/embed", {"texts": batch, "dims": [768], "reject_over_context": True,
                                               "expected_artifact_manifest_sha256": manifest})
        if result["truncated_count"] or len(result["embeddings"]["768"]) != len(batch):
            raise SystemExit("embedding worker truncated or dropped input")
        vectors.extend(result["embeddings"]["768"])
    return vectors


def dot(a: list, b: list) -> float:
    """Cosine for the unit vectors the workers return."""
    return sum(x * y for x, y in zip(a, b))


def top(query: list, documents: list, k: int = 10) -> list:
    return sorted(range(len(documents)), key=lambda i: -dot(query, documents[i]))[:k]


def overlap(left: list, right: list, documents_left: list, documents_right: list) -> float:
    shared = [len(set(top(a, documents_left)) & set(top(b, documents_right))) for a, b in zip(left, right)]
    return round(sum(shared) / (10 * len(shared)), 4)


def code_matches(cursor, vector: list, k: int = 5) -> list:
    cursor.execute("SET LOCAL hnsw.iterative_scan = relaxed_order")  # keep scanning until k rows pass the filter
    cursor.execute(
        "SELECT c.source_ref, c.ast_symbols, c.kind, c.line_start, 1 - (e.embedding <=> %(v)s::halfvec) "
        "FROM public.codebase_chunk_eg2_embeddings e JOIN public.codebase_chunk_index c ON c.id = e.source_id "
        "WHERE e.representation_id = %(r)s "
        "AND c.ast_symbols::text NOT IN ('[]', '{}', 'null', '') AND c.source_ref ~* %(code)s "
        "AND c.source_ref !~* %(skip)s ORDER BY e.embedding <=> %(v)s::halfvec LIMIT %(k)s",
        {"v": "[" + ",".join(map(repr, vector)) + "]", "r": CODE_REPRESENTATION, "k": k,
         "code": r"\.(ts|js|mjs|mts|svelte|py|go|rs|cpp|cc|h)$", "skip": r"(backup|\.docker-build|archive)"})
    return [{"sourceRef": s, "astSymbols": str(y)[:200], "kind": n, "line": line, "cosine": round(float(c), 4)}
            for s, y, n, line, c in cursor.fetchall()]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--receipt", required=True, type=Path)
    parser.add_argument("--sample", type=int, default=100)
    parser.add_argument("--code-matches", type=int, default=8)
    parser.add_argument("--rtx-url")
    args = parser.parse_args()

    connection = psycopg.connect(database_url(), connect_timeout=10)
    connection.read_only = True
    try:
        cursor = connection.cursor()
        cursor.execute(  # md5 order: the same sample every run while the table is unchanged
            "SELECT segment_key, title, transcript_text, library, start_ms "
            "FROM public.library_video_transcript_chunks_v1 ORDER BY md5(segment_key) LIMIT %s", (args.sample,))
        chunks = cursor.fetchall()
        report: dict = {"sample": len(chunks), "writesPerformed": False, "codeRepresentation": CODE_REPRESENTATION,
                        "codeMatchesAre": "CANDIDATES_NOT_REVIEWED"}

        picked = chunks[: args.code_matches]
        queries = embed_at(args.rtx_url or EMBED_URL, [CODE_QUERY.format(text=c[2]) for c in picked])
        report["codeQueryWorker"] = args.rtx_url or EMBED_URL
        report["codeMatches"] = [
            {"segment": c[0], "title": c[1], "library": c[3], "startMs": c[4], "said": c[2][:160],
             "nearestCode": code_matches(cursor, v)} for c, v in zip(picked, queries)]

        if args.rtx_url:
            documents = [DOCUMENT_TEMPLATE.format(title=c[1], text=c[2]) for c in chunks]
            titles = [PROSE_QUERY.format(text=t) for t in sorted({c[1] for c in chunks})]
            cpu_docs, rtx_docs = embed_at(EMBED_URL, documents), embed_at(args.rtx_url, documents)
            cpu_queries, rtx_queries = embed_at(EMBED_URL, titles), embed_at(args.rtx_url, titles)
            same = sorted(dot(a, b) for a, b in zip(cpu_docs, rtx_docs))
            report["parity"] = {
                "documentCosineMin": round(same[0], 6), "documentCosineMedian": round(same[len(same) // 2], 6),
                "queries": len(titles),
                "top10AgreementCpuVsRtx": overlap(cpu_queries, rtx_queries, cpu_docs, rtx_docs),
                "top10AgreementCpuQueryOnRtxDocs": overlap(cpu_queries, rtx_queries, rtx_docs, rtx_docs)}
    finally:
        connection.close()

    args.receipt.parent.mkdir(parents=True, exist_ok=True)
    args.receipt.write_text(json.dumps(report, indent=2), "utf-8")
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())

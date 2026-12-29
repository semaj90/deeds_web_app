"""Give every external-doc chunk a vector in one recorded EG2 space, and report what the old column holds.

Step 1 (default): embed on the CPU worker, save the vectors to a local .npz, compare with the stored
                  content_embedding. PostgreSQL is only read.
--rehearse:       create the table and insert inside a transaction that is rolled back.
--apply:          insert into an already-created table and read the count back. Needs approval.

Usage: py -3.13 -X utf8 scripts/atlas/external_doc_eg2_vectors_v1.py --work <dir> [--rehearse | --apply]
"""
import argparse
import hashlib
import json
import sys
from pathlib import Path

import numpy
import psycopg

from video_transcript_index_v1 import BATCH, DOCUMENT_TEMPLATE, EMBED_URL, call
from video_transcript_pg_load_v1 import database_url

TABLE = "public.atlas_external_doc_chunk_eg2_embeddings_v1"
REPRESENTATION = "semantic_768_eg2_q8_cpu_external_doc_v1"
DDL = Path(__file__).resolve().parents[2] / "drizzle/manual/20261228_atlas_external_doc_chunk_eg2_embeddings_v1.sql"


def digest(text: str) -> str:
    return "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest()


def split_at(text: str) -> int:
    """A break near the middle: paragraph, then line, then space, else the middle itself."""
    middle = len(text) // 2
    for mark in ("\n\n", "\n", " "):
        found = text.rfind(mark, len(text) // 4, middle + len(text) // 4)
        if found > 0:
            return found + len(mark)
    return middle


def parts(title: str, text: str, known: dict, too_long: set, embed_one, offset: int = 0) -> list:
    """(start, end, input hash) spans that each fit the model, covering the whole text in order."""
    source = DOCUMENT_TEMPLATE.format(title=title, text=text)
    sha = digest(source)
    if sha not in known and sha not in too_long:
        vector = embed_one(source)
        if vector is None:
            too_long.add(sha)
        else:
            known[sha] = numpy.asarray(vector, numpy.float32)
    if sha in known:
        return [(offset, offset + len(text), sha)]
    if len(text) < 2:
        raise SystemExit("cannot split a text that is over the model context")
    cut = split_at(text)
    return (parts(title, text[:cut], known, too_long, embed_one, offset)
            + parts(title, text[cut:], known, too_long, embed_one, offset + cut))


def fetch_chunks(connection) -> list:
    rows = connection.execute(
        "SELECT c.id::text, p.product, p.title, c.text, c.content_embedding::text "
        "FROM public.atlas_external_doc_chunks c JOIN public.atlas_external_doc_pages p ON p.id = c.page_id "
        "ORDER BY c.id").fetchall()
    chunks = []
    for row_id, product, title, text, stored in rows:
        source = DOCUMENT_TEMPLATE.format(title=title or "none", text=text)
        chunks.append({"id": row_id, "product": product, "input": source, "stored": stored,
                       "title": title or "none", "text": text, "sha": digest(source)})
    return chunks


def embed(texts: list, manifest: str) -> list:
    """Vectors in order; None for a text longer than the model context (never silently truncated)."""
    try:
        result = call("POST", f"{EMBED_URL}/embed", {"texts": texts, "dims": [768], "reject_over_context": True,
                                                    "expected_artifact_manifest_sha256": manifest})
    except SystemExit as error:  # call() reports HTTP errors this way; anything but length stops the run
        if "OVER_CONTEXT" not in str(error):
            raise
        if len(texts) == 1:
            return [None]
        return [vector for text in texts for vector in embed([text], manifest)]
    vectors = result["embeddings"]["768"]
    if result["truncated_count"] or len(vectors) != len(texts):
        raise SystemExit("embedding worker truncated or dropped input")
    return vectors


def compare(chunks: list, vectors: dict) -> dict:
    """Cosine of the stored vector with the new one. Near 0 means the stored one is another model's."""
    report: dict = {}
    for chunk in chunks:
        row = report.setdefault(chunk["product"], {"chunks": 0, "stored": 0, "sameSpace": 0, "otherSpace": 0, "unclear": 0})
        row["chunks"] += 1
        if chunk["stored"] is None or chunk["id"] not in vectors:
            continue
        row["stored"] += 1
        stored = numpy.asarray(json.loads(chunk["stored"]), numpy.float32)
        new = vectors[chunk["id"]][0][3]  # first part when the chunk was split
        cosine = float(stored @ new / (numpy.linalg.norm(stored) * numpy.linalg.norm(new)))
        row["sameSpace" if cosine >= 0.8 else "otherSpace" if cosine <= 0.3 else "unclear"] += 1
    return report


def insert(connection, chunks: list, vectors: dict, manifest: str) -> int:
    rows = [(c["id"], REPRESENTATION, manifest, sha, ordinal, start, end, "[" + ",".join(map(repr, vector.tolist())) + "]")
            for c in chunks for ordinal, (start, end, sha, vector) in enumerate(vectors.get(c["id"], []))]
    with connection.cursor() as cursor:
        cursor.executemany(
            f"INSERT INTO {TABLE} (chunk_row_id, representation_id, model_revision, input_sha256, part_ordinal, "
            "part_start_char, part_end_char, embedding) "
            "VALUES (%s::uuid, %s, %s, %s, %s, %s, %s, %s::halfvec) ON CONFLICT DO NOTHING", rows)
    stored = connection.execute(
        f"SELECT count(*) FROM {TABLE} WHERE representation_id = %s AND model_revision = %s",
        (REPRESENTATION, manifest)).fetchone()[0]
    if stored != len(rows):
        raise SystemExit(f"readback mismatch: {stored} rows stored, {len(rows)} expected")
    return stored


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--work", required=True, type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--rehearse", action="store_true")
    mode.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    args.work.mkdir(parents=True, exist_ok=True)
    cache = args.work / "vectors.npz"

    manifest = call("GET", f"{EMBED_URL}/health")["artifact_manifest_sha256"]
    connection = psycopg.connect(database_url(), connect_timeout=10)
    try:
        chunks = fetch_chunks(connection)
        connection.rollback()

        known: dict = {}  # input hash -> vector, only from the same model artifact
        too_long: set = set()
        if cache.exists():
            with numpy.load(cache) as saved:
                if str(saved["manifest"]) == manifest:
                    known = dict(zip(saved["sha"].tolist(), saved["vectors"]))
                    too_long = set(saved["too_long"].tolist()) if "too_long" in saved else set()
        missing = [c for c in chunks if c["sha"] not in known and c["sha"] not in too_long]
        if (args.rehearse or args.apply) and not known:  # over-length chunks are legitimately absent
            raise SystemExit("run the embedding step first (no --rehearse/--apply)")

        def save() -> None:
            numpy.savez(cache, manifest=manifest, sha=numpy.array(list(known)), vectors=numpy.stack(list(known.values())),
                        too_long=numpy.array(sorted(too_long), dtype="U71"))

        for start in range(0, 0 if args.rehearse or args.apply else len(missing), BATCH):
            batch = missing[start : start + BATCH]
            for chunk, vector in zip(batch, embed([c["input"] for c in batch], manifest)):
                if vector is None:
                    too_long.add(chunk["sha"])
                else:
                    known[chunk["sha"]] = numpy.asarray(vector, numpy.float32)
            if (start // BATCH) % 100 == 99 or start + BATCH >= len(missing):
                save()
                print(f"embedded {min(start + BATCH, len(missing))}/{len(missing)}", flush=True)

        writing = args.rehearse or args.apply

        def embed_one(text: str):
            if writing:
                raise SystemExit("a part is not embedded yet: run the embedding step first")
            return embed([text], manifest)[0]

        vectors = {}
        for chunk in chunks:
            spans = parts(chunk["title"], chunk["text"], known, too_long, embed_one)
            vectors[chunk["id"]] = [(start, end, sha, known[sha]) for start, end, sha in spans]
        if not writing:
            save()
        receipt = {"representationId": REPRESENTATION, "modelRevision": manifest, "chunks": len(chunks),
                   "withNewVector": len(vectors), "withoutNewVector": len(chunks) - len(vectors),
                   "chunksSplit": sum(len(v) > 1 for v in vectors.values()), "vectorRows": sum(map(len, vectors.values())), "oldColumnByProduct": compare(chunks, vectors), "writesPerformed": False}

        if args.rehearse or args.apply:
            if args.rehearse:  # psycopg holds one open transaction; the DDL file has no COMMIT
                connection.execute(DDL.read_text("utf-8"))
            receipt["rowsStored"] = insert(connection, chunks, vectors, manifest)
            if args.apply:
                connection.commit()
                receipt["writesPerformed"] = True
            else:
                connection.rollback()
                receipt["rolledBack"] = connection.execute("SELECT to_regclass(%s) IS NULL", (TABLE,)).fetchone()[0]
    finally:
        connection.close()

    name = "apply" if args.apply else "rehearsal" if args.rehearse else "audit"
    (args.work / f"{name}-receipt.json").write_text(json.dumps(receipt, indent=2), "utf-8")
    print(json.dumps(receipt, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())

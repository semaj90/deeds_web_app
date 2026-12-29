"""Load video library transcripts from packet files into PostgreSQL.

Text goes to public.library_video_transcript_chunks_v1. With --vectors, EmbeddingGemma 2
vectors go to public.video_transcript_eg2_embeddings_v1. They are computed again on :8094:
the Qdrant collection stores a lossy turbo8 copy, which must not become the database copy.

The default is a rehearsal: one transaction that creates the table if it is absent, loads,
checks, and is rolled back. --apply commits rows and refuses to create the table.

Usage: py -3.13 -X utf8 scripts/atlas/video_transcript_pg_load_v1.py \
         --packets-dir <dir> --catalog <catalog.jsonl> --library <folder> ... \
         --receipt <receipt.json> [--max-files N] [--vectors] [--query "words"] [--apply]
"""
import argparse
import hashlib
import json
import os
import sys
import uuid
from pathlib import Path

import jsonschema
import psycopg

from video_catalog_v1 import REPO
from video_transcript_index_v1 import (
    COLLECTION, DOCUMENT_TEMPLATE, EMBED_URL, PACKET_SCHEMA_PATH, QDRANT_URL, REPRESENTATION_ID,
    call, embed, read_packets, select_packet_files,
)

DDL_PATH = REPO / "drizzle" / "manual" / "20261228_library_video_transcript_chunks_v1.sql"
TEXT_TABLE = "public.library_video_transcript_chunks_v1"
VECTOR_TABLE = "public.video_transcript_eg2_embeddings_v1"
TEXT_COLUMNS = (
    "segment_key", "asr_model_revision", "source_sha256", "start_ms", "end_ms", "library", "relative_path",
    "title", "transcript_text", "text_sha256", "asr_model", "language", "suggested_languages",
    "suggested_domains", "rules_revision", "packet_file_sha256",
)
# A row is rewritten only when something a reader can see has changed.
COMPARED = ("source_sha256", "library", "relative_path", "title", "text_sha256", "suggested_domains")
UPSERT_TEXT = (
    f"INSERT INTO {TEXT_TABLE} AS t ({', '.join(TEXT_COLUMNS)}) "
    f"VALUES ({', '.join(f'%({c})s' for c in TEXT_COLUMNS)}) "
    "ON CONFLICT (segment_key, asr_model_revision) DO UPDATE SET "
    f"{', '.join(f'{c} = EXCLUDED.{c}' for c in TEXT_COLUMNS[2:])}, loaded_at = now() "
    f"WHERE ({', '.join(f't.{c}' for c in COMPARED)}) IS DISTINCT FROM "
    f"({', '.join(f'EXCLUDED.{c}' for c in COMPARED)})"
)
UPSERT_VECTOR = (
    f"INSERT INTO {VECTOR_TABLE} AS v (segment_key, representation_id, representation_revision, "
    "model_artifact_sha256, source_sha256, start_ms, end_ms, embedding_768, qdrant_point_id, metadata_kv) "
    "VALUES (%(segment_key)s, %(representation_id)s, %(representation_revision)s, %(model)s, "
    "%(source_sha256)s, %(start_ms)s, %(end_ms)s, %(embedding)s::vector, %(point_id)s, %(metadata)s::jsonb) "
    "ON CONFLICT (segment_key, representation_id, representation_revision) DO UPDATE SET "
    "embedding_768 = EXCLUDED.embedding_768, qdrant_point_id = EXCLUDED.qdrant_point_id, "
    "metadata_kv = EXCLUDED.metadata_kv "
    "WHERE v.metadata_kv IS DISTINCT FROM EXCLUDED.metadata_kv "
    "OR v.qdrant_point_id IS DISTINCT FROM EXCLUDED.qdrant_point_id"
)


def database_url() -> str:
    """DATABASE_URL from the environment, else from the workspace .env. Never printed."""
    value = os.environ.get("DATABASE_URL")
    if not value:
        env_file = REPO / ".env"
        lines = env_file.read_text("utf-8").splitlines() if env_file.exists() else []
        for line in lines:
            if line.startswith("DATABASE_URL="):
                value = line.split("=", 1)[1].strip().strip("\"'")
    if not value:
        raise SystemExit("DATABASE_URL is not set")
    return value


def text_rows(packets: list, library: str, relative_path: str, file_sha256: str) -> list:
    """One database row per packet; checksums lose their 'sha256:' prefix."""
    return [{
        "segment_key": p["packetId"],
        "asr_model_revision": p["asr"]["modelRevision"],
        "source_sha256": p["videoSha256"].removeprefix("sha256:"),
        "start_ms": p["startMs"],
        "end_ms": p["endMs"],
        "library": library,
        "relative_path": relative_path,
        "title": p["title"],
        "transcript_text": p["text"],
        "text_sha256": p["textSha256"].removeprefix("sha256:"),
        "asr_model": p["asr"]["model"],
        "language": p["asr"].get("language"),
        "suggested_languages": p.get("suggestedLanguages", []),
        "suggested_domains": p.get("suggestedDomains", []),
        "rules_revision": p["rulesRevision"],
        "packet_file_sha256": file_sha256,
    } for p in packets]


def representation_revision(manifest: str) -> str:
    """Changes when the model files, the document recipe or the dimension change."""
    recipe = json.dumps({"manifest": manifest, "template": DOCUMENT_TEMPLATE, "dims": 768}, sort_keys=True)
    return "sha256:" + hashlib.sha256(recipe.encode("utf-8")).hexdigest()


def point_ids_in_qdrant(ids: list) -> set:
    result = call("POST", f"{QDRANT_URL}/collections/{COLLECTION}/points", {"ids": ids, "with_payload": False})
    return {point["id"] for point in result["result"]} if result else set()


def load_vectors(cursor, rows: list, manifest: str) -> int:
    """Embed and upsert the rows whose stored vector is missing or was made from other input."""
    revision = representation_revision(manifest)
    cursor.execute(
        f"SELECT segment_key, metadata_kv->>'embeddingInputSha256' FROM {VECTOR_TABLE} "
        "WHERE representation_id = %s AND representation_revision = %s AND segment_key = ANY(%s)",
        (REPRESENTATION_ID, revision, [r["segment_key"] for r in rows]),
    )
    stored = dict(cursor.fetchall())
    documents = [DOCUMENT_TEMPLATE.format(title=r["title"], text=r["transcript_text"]) for r in rows]
    hashes = ["sha256:" + hashlib.sha256(d.encode("utf-8")).hexdigest() for d in documents]
    fresh = [i for i, r in enumerate(rows) if stored.get(r["segment_key"]) != hashes[i]]
    if not fresh:
        return 0
    vectors = embed([documents[i] for i in fresh], manifest)
    points = [_point_id(rows[i]["segment_key"]) for i in fresh]
    present = point_ids_in_qdrant(points)
    cursor.executemany(UPSERT_VECTOR, [{
        "segment_key": rows[i]["segment_key"],
        "representation_id": REPRESENTATION_ID,
        "representation_revision": revision,
        "model": manifest.removeprefix("sha256:"),
        "source_sha256": rows[i]["source_sha256"],
        "start_ms": rows[i]["start_ms"],
        "end_ms": rows[i]["end_ms"],
        "embedding": "[" + ",".join(map(repr, vector)) + "]",
        "point_id": point_id if point_id in present else None,
        "metadata": json.dumps({"library": rows[i]["library"], "embeddingInputSha256": hashes[i]}),
    } for i, point_id, vector in zip(fresh, points, vectors)])
    return len(fresh)


def _point_id(segment_key: str) -> str:
    """The same id video_transcript_index_v1.py gives this chunk in Qdrant."""
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"{REPRESENTATION_ID}/{segment_key}"))


def table_exists(cursor, name: str) -> bool:
    cursor.execute("SELECT to_regclass(%s) IS NOT NULL", (name,))
    return cursor.fetchone()[0]


def rejects_wrong_checksum(cursor, row: dict) -> bool:
    cursor.execute("SAVEPOINT bad_row")
    try:
        cursor.execute(UPSERT_TEXT, {**row, "segment_key": "video:000000000000:0-1", "text_sha256": "0" * 64})
        rejected = False
    except psycopg.errors.CheckViolation:
        rejected = True
    cursor.execute("ROLLBACK TO SAVEPOINT bad_row")
    return rejected


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--packets-dir", required=True, type=Path)
    parser.add_argument("--catalog", required=True, type=Path)
    parser.add_argument("--library", action="append", required=True)
    parser.add_argument("--receipt", required=True, type=Path)
    parser.add_argument("--max-files", type=int)
    parser.add_argument("--vectors", action="store_true")
    parser.add_argument("--query", default="database index")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()

    catalog = [json.loads(line) for line in args.catalog.read_text("utf-8").splitlines() if line]
    found, missing = select_packet_files(args.packets_dir, catalog, args.library, [])
    prefixes = tuple(name.strip("/") + "/" for name in args.library)
    paths: dict = {}
    for entry in catalog:
        if entry["relativePath"].startswith(prefixes):
            paths.setdefault(entry["videoSha256"][7:19], entry["relativePath"])

    validator = jsonschema.Draft202012Validator(json.loads(PACKET_SCHEMA_PATH.read_text("utf-8")))
    loaded = []
    for path, library in found[: args.max_files]:
        raw, packets = read_packets(path, validator)
        if packets:
            name = path.name.split(".")[0]
            loaded.append(text_rows(packets, library, paths[name], hashlib.sha256(raw).hexdigest()))
    rows = [row for file_rows in loaded for row in file_rows]
    if not rows:
        raise SystemExit("no packets selected")

    manifest = call("GET", f"{EMBED_URL}/health")["artifact_manifest_sha256"] if args.vectors else None

    # No "with" block: leaving one commits, and a rehearsal must never commit.
    connection = psycopg.connect(database_url(), connect_timeout=10)
    report: dict = {"mode": "apply" if args.apply else "rehearsal", "files": len(loaded), "packets": len(rows),
                    "videosWithoutPacketFile": len(missing)}
    try:
        cursor = connection.cursor()
        cursor.execute("SET LOCAL lock_timeout = '5s'")
        cursor.execute("SET LOCAL statement_timeout = '120s'")
        cursor.execute("SAVEPOINT open_transaction")  # fails if no transaction is open
        report["server"] = f"{connection.info.host}:{connection.info.port}/{connection.info.dbname}"
        existed = table_exists(cursor, TEXT_TABLE)
        report["tableExistedBefore"] = existed
        if not existed:
            if args.apply:
                raise SystemExit(f"{TEXT_TABLE} does not exist; apply {DDL_PATH.name} first")
            cursor.execute(DDL_PATH.read_text("utf-8"))

        cursor.executemany(UPSERT_TEXT, rows)
        report["textRowsWritten"] = cursor.rowcount
        keys = [r["segment_key"] for r in rows]
        cursor.execute(f"SELECT count(*) FROM {TEXT_TABLE} WHERE segment_key = ANY(%s)", (keys,))
        report["textRowsReadBack"] = cursor.fetchone()[0]
        if report["textRowsReadBack"] != len(set(keys)):
            raise SystemExit("readback does not match what was written")

        if args.vectors:
            report["vectorsWritten"] = sum(load_vectors(cursor, file_rows, manifest) for file_rows in loaded)
            cursor.execute(
                f"SELECT count(*) FROM {TEXT_TABLE} t JOIN {VECTOR_TABLE} v USING (segment_key) "
                "WHERE t.segment_key = ANY(%s) AND v.representation_id = %s", (keys, REPRESENTATION_ID))
            report["textJoinedToVector"] = cursor.fetchone()[0]

        if not args.apply:
            cursor.executemany(UPSERT_TEXT, rows)
            report["textRowsWrittenOnSecondLoad"] = cursor.rowcount
            if args.vectors:
                report["vectorsWrittenOnSecondLoad"] = sum(
                    load_vectors(cursor, file_rows, manifest) for file_rows in loaded)
            report["wrongChecksumRejected"] = rejects_wrong_checksum(cursor, rows[0])

        cursor.execute(
            f"SELECT title, start_ms, round(ts_rank(search_tsv, q)::numeric, 3) FROM {TEXT_TABLE}, "
            "websearch_to_tsquery('english', %s) q WHERE search_tsv @@ q ORDER BY 3 DESC, 1, 2 LIMIT 3",
            (args.query,))
        report["query"] = args.query
        report["topHits"] = [{"title": t, "startMs": s, "rank": float(r)} for t, s, r in cursor.fetchall()]

        if args.apply:
            connection.commit()
        else:
            connection.rollback()
            report["tableExistsAfterRollback"] = table_exists(cursor, TEXT_TABLE)
    finally:
        connection.rollback()
        connection.close()

    report["writesPerformed"] = args.apply
    args.receipt.parent.mkdir(parents=True, exist_ok=True)
    args.receipt.write_text(json.dumps(report, indent=2), "utf-8")
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())

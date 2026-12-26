"""Idempotent single-transaction PostgreSQL 18 PDF uploader (Wave 48 -> atlas_external_doc_pages/chunks).

Verifies SHA-256 digests of `chunks.ndjson` and `api-kv-proposals-v1.ndjson` before touching PG18.
Dry-run by default; `--apply` requires `ATLAS_PG18_PDF_UPSERT_AUTHORIZED=1`.
Executes one atomic transaction, keeps `content_embedding = NULL` (no unverified vectors),
populates `search_vector = to_tsvector('english', text)`, and performs an independent
`REPEATABLE READ READ ONLY` readback + rollback SQL receipt.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import psycopg

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_BASE = ROOT / ".tmp/review/wave48-postgresql-local-index-v1"
AUTH_ENV = "ATLAS_PG18_PDF_UPSERT_AUTHORIZED"
PAGE_URL = "https://www.postgresql.org/files/documentation/pdf/18/postgresql-18-A4.pdf"
PAGE_EVIDENCE_PREFIX = "pg18-pdf-wave48-v1"


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def byte_offset_to_char_index(text: str, byte_offset: int) -> int:
    raw = text.encode("utf-8")
    if not 0 <= byte_offset <= len(raw):
        raise ValueError("BYTE_OFFSET_OUT_OF_RANGE")
    prefix = raw[:byte_offset]
    try:
        decoded = prefix.decode("utf-8")
    except UnicodeDecodeError as error:
        raise ValueError("BYTE_OFFSET_NOT_UTF8_BOUNDARY") from error
    if len(decoded.encode("utf-8")) != byte_offset:
        raise ValueError("BYTE_OFFSET_NOT_UTF8_BOUNDARY")
    return len(decoded)


def _load_env(repo_root: Path = ROOT) -> None:
    for rel in (".env", ".env.local"):
        p = repo_root / rel
        if not p.exists():
            continue
        for line in p.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def load_verified_wave48_payloads_v1(base_dir: Path = DEFAULT_BASE) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    receipt = json.loads((base_dir / "receipt.json").read_bytes())
    kv_receipt = json.loads((base_dir / "api-kv-receipt-v1.json").read_bytes())

    chunks_p = base_dir / "chunks.ndjson"
    pages_p = base_dir / "pages.ndjson"
    cards_p = base_dir / "api-kv-proposals-v1.ndjson"
    if sha256_file(chunks_p) != receipt["chunkPayloadSha256"]:
        raise ValueError("CHUNKS_SHA256_MISMATCH")
    if sha256_file(pages_p) != receipt["pagePayloadSha256"]:
        raise ValueError("PAGES_SHA256_MISMATCH")
    if sha256_file(cards_p) != kv_receipt["cardsPayloadSha256"]:
        raise ValueError("CARDS_SHA256_MISMATCH")

    chunks_by_id = {
        row["candidateId"]: row
        for row in (json.loads(l) for l in chunks_p.read_text(encoding="utf-8").splitlines() if l.strip())
    }
    pages_by_number = {
        row["page"]: row["text"]
        for row in (json.loads(l) for l in pages_p.read_text(encoding="utf-8").splitlines() if l.strip())
    }
    cards = [json.loads(l) for l in cards_p.read_text(encoding="utf-8").splitlines() if l.strip()]

    rows: list[dict[str, Any]] = []
    for card in cards:
        cid = card["candidateId"]
        chunk = chunks_by_id.get(cid)
        if chunk is None:
            raise ValueError(f"CHUNK_MISSING_FOR_CARD:{cid}")
        page_text = pages_by_number.get(chunk["page"])
        if page_text is None:
            raise ValueError(f"PAGE_MISSING_FOR_CHUNK:{cid}")
        page_bytes = page_text.encode("utf-8")
        start_byte, end_byte = int(chunk["startByte"]), int(chunk["endByte"])
        if page_bytes[start_byte:end_byte] != chunk["text"].encode("utf-8"):
            raise ValueError(f"CHUNK_SPAN_MISMATCH:{cid}")
        sql_kv = card.get("sqlKvFeatures") or []
        api_sigs = sorted({kv["statement_kind"] for kv in sql_kv if kv.get("statement_kind")})
        symbols = sorted({kv["access_method"].upper() for kv in sql_kv if kv.get("access_method")})
        rows.append({
            "chunk_id": f"{PAGE_EVIDENCE_PREFIX}:{cid}",
            "ordinal": int(chunk["ordinal"]),
            "heading_path": card["source"].get("headingPath") or [],
            "section_anchor": f"page-{chunk['page']}",
            "start_char": byte_offset_to_char_index(page_text, start_byte),
            "end_char": byte_offset_to_char_index(page_text, end_byte),
            "start_byte": start_byte,
            "end_byte": end_byte,
            "text": chunk["text"],
            "domain_class": card["featureLabel"],
            "ontology_classes": [card["ontologyRef"]] if card.get("ontologyRef") else [],
            "code_blocks": json.dumps(sql_kv, separators=(",", ":")),
            "api_signatures": api_sigs,
            "domain_tags": [card["featureLabel"], "postgresql-18", "wave48-pdf"],
            "symbols": symbols,
            "concept_ids": [card["ontologyRef"]] if card.get("ontologyRef") else [],
            "chunk_checksum": f"sha256:{chunk['contentSha256']}",
            "evidence_revision": f"{PAGE_EVIDENCE_PREFIX}:chunk:{cid}",
        })

    page_meta = {
        "provider": "postgresql-official-pdf",
        "product": "PostgreSQL",
        "product_version": "18.4",
        "architecture": "multi-arch",
        "language": "sql",
        "url": PAGE_URL,
        "title": "PostgreSQL 18 Documentation (A4 PDF, 3,178 pages)",
        "publisher": "PostgreSQL Global Development Group",
        "source_authority": "OFFICIAL",
        "fetcher": "local-okf-pdf-wave48",
        "crawl_revision": f"sha256:{receipt['sourceSha256']}",
        "parser_revision": f"pymupdf-wave48-v1:{kv_receipt['cardsPayloadSha256'][:16]}",
        "content_hash": f"sha256:{receipt['sourceSha256']}",
        "evidence_revision": f"{PAGE_EVIDENCE_PREFIX}:page:{receipt['sourceSha256']}",
        "sourceSha256": receipt["sourceSha256"],
        "cardsPayloadSha256": kv_receipt["cardsPayloadSha256"],
    }
    return page_meta, rows


def _read_counts(dsn: str, page_evidence_rev: str) -> dict[str, Any]:
    with psycopg.connect(dsn, options="-c default_transaction_read_only=on") as conn:
        with conn.cursor() as cur:
            cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            cur.execute("SELECT COUNT(*) FROM public.atlas_external_doc_pages")
            total_pages = int(cur.fetchone()[0])
            cur.execute("SELECT COUNT(*) FROM public.atlas_external_doc_chunks")
            total_chunks = int(cur.fetchone()[0])
            cur.execute(
                "SELECT id::text FROM public.atlas_external_doc_pages WHERE evidence_revision = %s",
                (page_evidence_rev,),
            )
            row = cur.fetchone()
            page_id = row[0] if row else None
            pg18_chunks = 0
            pg18_fts = 0
            pg18_null_emb = 0
            if page_id:
                cur.execute(
                    """SELECT COUNT(*),
                              COUNT(*) FILTER (WHERE search_vector IS NOT NULL),
                              COUNT(*) FILTER (WHERE content_embedding IS NULL)
                       FROM public.atlas_external_doc_chunks WHERE page_id = %s::uuid""",
                    (page_id,),
                )
                r = cur.fetchone()
                pg18_chunks, pg18_fts, pg18_null_emb = int(r[0]), int(r[1]), int(r[2])
            return {
                "totalPages": total_pages,
                "totalChunks": total_chunks,
                "pg18PageId": page_id,
                "pg18Chunks": pg18_chunks,
                "pg18ChunksWithFts": pg18_fts,
                "pg18ChunksWithNullEmbedding": pg18_null_emb,
            }


def run_upsert_v1(
    *,
    base_dir: Path = DEFAULT_BASE,
    dsn: str,
    apply: bool = False,
    authorized: bool = False,
) -> dict[str, Any]:
    if apply and not authorized:
        raise PermissionError(f"PG18_PDF_UPSERT_UNAUTHORIZED:set {AUTH_ENV}=1")

    page_meta, rows = load_verified_wave48_payloads_v1(base_dir)
    preimage = _read_counts(dsn, page_meta["evidence_revision"])

    if not apply:
        return {
            "schema": "atlas.wave48.pg18-pdf-upsert-receipt.v1",
            "mode": "DRY_RUN",
            "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "databaseWritesPerformed": False,
            "canonicalAuthority": False,
            "plannedPages": 1,
            "plannedChunks": len(rows),
            "pageEvidenceRevision": page_meta["evidence_revision"],
            "preimage": preimage,
            "postimage": None,
            "rollbackSql": f"DELETE FROM public.atlas_external_doc_pages WHERE evidence_revision = '{page_meta['evidence_revision']}';",
        }

    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO public.atlas_external_doc_pages (
                    provider, product, product_version, architecture, language, url, title,
                    publisher, source_authority, fetcher, crawl_revision, parser_revision,
                    content_hash, evidence_revision, retrieved_at
                )
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,now())
                ON CONFLICT (evidence_revision) DO UPDATE SET
                    parser_revision = EXCLUDED.parser_revision,
                    title = EXCLUDED.title,
                    retrieved_at = now()
                RETURNING id::text
                """,
                (
                    page_meta["provider"], page_meta["product"], page_meta["product_version"],
                    page_meta["architecture"], page_meta["language"], page_meta["url"], page_meta["title"],
                    page_meta["publisher"], page_meta["source_authority"], page_meta["fetcher"],
                    page_meta["crawl_revision"], page_meta["parser_revision"], page_meta["content_hash"],
                    page_meta["evidence_revision"],
                ),
            )
            page_id = cur.fetchone()[0]

            params = [
                (
                    page_id, r["chunk_id"], r["ordinal"], r["heading_path"], r["section_anchor"],
                    r["start_char"], r["end_char"], r["start_byte"], r["end_byte"], r["text"],
                    r["domain_class"], r["ontology_classes"], r["code_blocks"], r["api_signatures"],
                    r["domain_tags"], r["symbols"], r["concept_ids"], r["chunk_checksum"], r["evidence_revision"],
                )
                for r in rows
            ]
            cur.executemany(
                """
                INSERT INTO public.atlas_external_doc_chunks (
                    page_id, chunk_id, ordinal, heading_path, section_anchor,
                    start_char, end_char, start_byte, end_byte, text,
                    domain_class, ontology_classes, code_blocks, api_signatures,
                    domain_tags, symbols, concept_ids, chunk_checksum, evidence_revision
                )
                VALUES (
                    %s::uuid, %s, %s, %s, %s,
                    %s, %s, %s, %s, %s,
                    %s, %s, %s::jsonb, %s,
                    %s, %s, %s, %s, %s
                )
                ON CONFLICT (chunk_id) DO UPDATE SET
                    domain_class = EXCLUDED.domain_class,
                    heading_path = EXCLUDED.heading_path,
                    code_blocks = EXCLUDED.code_blocks,
                    api_signatures = EXCLUDED.api_signatures,
                    domain_tags = EXCLUDED.domain_tags,
                    symbols = EXCLUDED.symbols
                """,
                params,
            )
        conn.commit()

    # Independent read-only readback in a separate transaction
    postimage = _read_counts(dsn, page_meta["evidence_revision"])
    if postimage["pg18Chunks"] != len(rows) or postimage["pg18ChunksWithFts"] != len(rows) or postimage["pg18ChunksWithNullEmbedding"] != len(rows):
        raise RuntimeError(f"READBACK_MISMATCH:{json.dumps(postimage)}")

    return {
        "schema": "atlas.wave48.pg18-pdf-upsert-receipt.v1",
        "mode": "APPLY",
        "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "databaseWritesPerformed": True,
        "independentReadbackVerified": True,
        "canonicalAuthority": False,
        "pageId": postimage["pg18PageId"],
        "pageEvidenceRevision": page_meta["evidence_revision"],
        "upsertedPages": 1,
        "upsertedChunks": len(rows),
        "preimage": preimage,
        "postimage": postimage,
        "rollbackSql": f"DELETE FROM public.atlas_external_doc_pages WHERE id = '{postimage['pg18PageId']}'::uuid;",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Upsert Wave 48 PostgreSQL 18 PDF chunks into PG18.")
    parser.add_argument("--base", type=Path, default=DEFAULT_BASE)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--out", type=Path, default=DEFAULT_BASE / "pg18-upsert-receipt-v1.json")
    args = parser.parse_args()
    _load_env()
    dsn = os.environ["DATABASE_URL"]
    receipt = run_upsert_v1(
        base_dir=args.base,
        dsn=dsn,
        apply=args.apply,
        authorized=os.environ.get(AUTH_ENV) == "1",
    )
    if args.apply:
        args.out.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(receipt, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

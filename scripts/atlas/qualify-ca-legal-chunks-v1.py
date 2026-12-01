"""Read-only qualification of the California statute chunks before any new embedding run.

Usage (repo root): python scripts/atlas/qualify-ca-legal-chunks-v1.py
Reads PostgreSQL through `docker exec psql` in a READ ONLY transaction. Prints counts only, never statute text.
"""
from __future__ import annotations

import collections
import json
import subprocess

FROM = ("from legal_nodes n join library_documents d on d.id = n.document_id "
        "where d.source_kind = 'pubinfo_bulk'")
NODE_SQL = ("select json_build_object('id', n.id, 'cite', n.citation_label, 'full', n.full_text, 'tags', n.tags_json, "
            "'chunks', (select count(*) from legal_chunks c where c.legal_node_id = n.id)) " + FROM)
CHUNK_SQL = ("select json_build_object('chars', length(c.chunk_text), 'md5', md5(c.chunk_text), 'node', c.legal_node_id, "
             "'embedded', c.embedding is not null, 'blank', btrim(c.chunk_text) = '') "
             "from legal_chunks c join legal_nodes n on n.id = c.legal_node_id "
             "join library_documents d on d.id = n.document_id where d.source_kind = 'pubinfo_bulk'")


def rows(sql: str):
    command = ["docker", "exec", "-e", "PGOPTIONS=-c default_transaction_read_only=on", "legal-ai-postgres",
               "psql", "-U", "legal_admin", "-d", "legal_ai_db", "-v", "ON_ERROR_STOP=1", "-Atc", sql]
    out = subprocess.run(command, capture_output=True, text=True, encoding="utf-8", check=True, timeout=600).stdout
    # Split on newlines only: statute text may contain other Unicode line separators.
    return [json.loads(line) for line in out.split("\n") if line]


def main() -> None:
    nodes, chunks = rows(NODE_SQL), rows(CHUNK_SQL)
    tags = [n["tags"] or {} for n in nodes]
    versions = collections.Counter((t.get("law_code"), t.get("section_num")) for t in tags)
    texts = collections.Counter(c["md5"] for c in chunks)
    sizes = sorted(c["chars"] for c in chunks)
    pct = lambda q: sizes[min(len(sizes) - 1, int(q * len(sizes)))]
    report = {
        "schema": "atlas.ca-legal-chunk-qualification.v1",
        "writesPerformed": False,
        "nodes": len(nodes),
        "chunks": len(chunks),
        "sections_without_chunks": sum(1 for n in nodes if not n["chunks"]),
        "chunks_blank": sum(c["blank"] for c in chunks),
        "chunks_without_embedding": sum(not c["embedded"] for c in chunks),
        "duplicate_text_groups": sum(1 for v in texts.values() if v > 1),
        "duplicate_text_extra_copies": sum(v - 1 for v in texts.values() if v > 1),
        "chunk_chars": {"p50": pct(0.5), "p95": pct(0.95), "p99": pct(0.99), "max": sizes[-1]},
        # Character counts are a screen only; the exact limit check needs the EG2 tokenizer.
        "chunks_over_2000_chars": sum(1 for s in sizes if s > 2000),
        # tags_json.sha256 is the digest of the SOURCE XML (extract-ca-codes-pubinfo.py), not of the stored plain
        # text, so it cannot verify full_text. No digest of the stored text is recorded.
        "source_xml_sha256_recorded": sum(1 for t in tags if str(t.get("sha256") or "").strip()),
        "stored_text_digest_recorded": False,
        "missing": {key: sum(1 for t in tags if not str(t.get(key) or "").strip())
                    for key in ("law_code", "section_num", "effective_date", "history", "version_id", "source_id")},
        "missing_citation": sum(1 for n in nodes if not (n["cite"] or "").strip()),
        "law_codes": len({t.get("law_code") for t in tags}),
        "sections_with_more_than_one_node": sum(1 for v in versions.values() if v > 1),
        "future_effective_dates": sum(1 for t in tags if str(t.get("effective_date") or "")[:10] > "2026-11-30"),
        "domain_label_keys_present": sorted({k for t in tags for k in t if "domain" in k.lower() or "taxonom" in k.lower()}),
    }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()

"""Build version-qualified PostgreSQL 18 API documentation KV cards & N-ary tuple proposals.

Consumes the frozen Wave 48 local PDF index (`chunks.ndjson`, `structure-proposals-v2.ndjson`,
`pages.ndjson`, `receipt.json`, `structure-receipt-v2.json`), verifies every input SHA-256,
and emits:
  - api-kv-proposals-v1.ndjson       (typed API documentation knowledge cards, PROPOSAL_ONLY)
  - nary-tuple-proposals-v1.ndjson   (arity >= 3 documentation concept tuples, PROPOSAL_ONLY)
  - api-kv-receipt-v1.json           (deterministic receipt, canonicalAuthority: false, databaseWrites: false)

Usage:
  py -3.13 scripts/atlas/build-wave48-postgres-api-kv-proposals-v1.py
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from collections import Counter
from pathlib import Path
from typing import Any

import sqlglot

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_BASE = ROOT / ".tmp/review/wave48-postgresql-local-index-v1"
RUNTIME_PRODUCT = "PostgreSQL"
RUNTIME_MAJOR = 18
RUNTIME_RESOLVED = "18.4 (Debian 18.4-1.pgdg12+1)"
ONTOLOGY_DOMAIN_REF = "ATLASDOM:database.postgresql"

# Controlled hierarchical feature_label taxonomy rules (ordered most-specific first).
FEATURE_TAXONOMY_RULES: tuple[tuple[str, str, re.Pattern[str]], ...] = (
    ("database.postgresql.indexing.gin", "INDEX_ACCESS_METHOD", re.compile(r"\bgin\b|generalized inverted index", re.I)),
    ("database.postgresql.indexing.gist", "INDEX_ACCESS_METHOD", re.compile(r"\bgist\b|\bsp-gist\b|generalized search tree", re.I)),
    ("database.postgresql.indexing.brin", "INDEX_ACCESS_METHOD", re.compile(r"\bbrin\b|block range index", re.I)),
    ("database.postgresql.indexing.btree", "INDEX_ACCESS_METHOD", re.compile(r"\bb-?tree\b", re.I)),
    ("database.postgresql.indexing.partial_index", "INDEX_FEATURE", re.compile(r"partial index", re.I)),
    ("database.postgresql.indexing.expression_index", "INDEX_FEATURE", re.compile(r"indexes on expressions|expression index", re.I)),
    ("database.postgresql.indexing.operator_class", "INDEX_FEATURE", re.compile(r"operator class|operator famil", re.I)),
    ("database.postgresql.indexing", "INDEX_CONCEPT", re.compile(r"\bcreate\s+(?:unique\s+)?index\b|\bindexes?\b", re.I)),
    ("database.postgresql.query_planning.explain", "QUERY_PLANNING", re.compile(r"\bexplain\b|query plan|bitmap (?:index|heap) scan", re.I)),
    ("database.postgresql.query_planning.statistics", "QUERY_PLANNING", re.compile(r"\banalyze\b|planner statistics|selectivity|pg_stats", re.I)),
    ("database.postgresql.data_types.jsonb", "DATA_TYPE", re.compile(r"\bjsonb?\b", re.I)),
    ("database.postgresql.data_types.tsvector", "DATA_TYPE", re.compile(r"\btsvector\b|\btsquery\b|full text search", re.I)),
    ("database.postgresql.data_types.array", "DATA_TYPE", re.compile(r"\barrays?\b|array containment", re.I)),
    ("database.postgresql.data_types.bytea", "DATA_TYPE", re.compile(r"\bbytea\b|binary data", re.I)),
    ("database.postgresql.transactions.mvcc", "CONCURRENCY", re.compile(r"\bmvcc\b|concurrency control|isolation level", re.I)),
    ("database.postgresql.transactions.locking", "CONCURRENCY", re.compile(r"\bexplicit locking\b|\bdeadlock\b|\block\s+table\b", re.I)),
    ("database.postgresql.partitioning", "TABLE_PARTITIONING", re.compile(r"\bpartition(?:ing|ed)?\b|\binheritance\b", re.I)),
    ("database.postgresql.replication", "REPLICATION_HA", re.compile(r"\breplication\b|\bwal\b|write-ahead log|\bstandby\b|\blogical decoding\b", re.I)),
    ("database.postgresql.backup", "BACKUP_RECOVERY", re.compile(r"\bbackup\b|\brestore\b|\bpg_dump\b|\bpg_basebackup\b|point-in-time recovery", re.I)),
    ("database.postgresql.security", "SECURITY_AUTH", re.compile(r"\bauthentication\b|\bpg_hba\b|\bprivileges?\b|\brole\b|\brow security\b|\bssl\b|\btls\b", re.I)),
    ("database.postgresql.configuration", "SERVER_CONFIG", re.compile(r"\bserver configuration\b|\bpostgresql\.conf\b|\bguc\b|\bwork_mem\b|\bshared_buffers\b", re.I)),
    ("database.postgresql.catalogs", "SYSTEM_CATALOG", re.compile(r"\bsystem catalogs?\b|\bpg_class\b|\bpg_attribute\b|\binformation_schema\b|\bpg_catalog\b", re.I)),
    ("database.postgresql.plpgsql", "PROCEDURAL_LANGUAGE", re.compile(r"\bpl/pgsql\b|\bplpgsql\b|\bprocedural languages?\b|\btriggers?\b", re.I)),
    ("database.postgresql.functions", "BUILTIN_FUNCTIONS", re.compile(r"\bfunctions and operators\b|\baggregate functions?\b|\bwindow functions?\b|\bstring functions?\b", re.I)),
    ("database.postgresql.extensions", "EXTENSION_MODULE", re.compile(r"\bextensions?\b|\bcontrib\b|\badditional supplied modules?\b|\bforeign data wrapper\b|\bfdw\b", re.I)),
    ("database.postgresql.administration", "ADMINISTRATION", re.compile(r"\bvacuum\b|\bautovacuum\b|\bmonitoring\b|\bmaintenance\b|\bpg_ctl\b|\binitdb\b|\bclient applications?\b", re.I)),
    ("database.postgresql.sql.ddl", "SQL_DDL", re.compile(r"\bcreate\s+(?:table|view|schema|trigger|function)\b|\balter\s+table\b|\bdrop\s+table\b", re.I)),
    ("database.postgresql.sql.query", "SQL_QUERY", re.compile(r"\bselect\b|\bwith\s+recursive\b|\bqueries\b|\bjoins?\b|\bsubquer", re.I)),
)

_USING_AM_RE = re.compile(r"\bUSING\s+([A-Za-z_][A-Za-z0-9_]*)", re.I)
_DDL_AST_TYPES = {"Create", "Alter", "Drop", "Truncate"}


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def normalize_heading(text: str) -> str:
    return re.sub(r"\s+", " ", text.replace("\u00a0", " ")).strip()


def classify_feature_label_v1(heading_path: list[str], text: str, sql_kv: list[dict[str, Any]]) -> tuple[str, str]:
    """Assign a controlled hierarchical feature_label and entityKind from heading + SQL + text."""
    heading_blob = " ".join(normalize_heading(h) for h in heading_path)
    for label, kind, pattern in FEATURE_TAXONOMY_RULES:
        if pattern.search(heading_blob):
            return label, kind
    for kv in sql_kv:
        am = str(kv.get("access_method") or "").lower()
        if am in ("gin", "gist", "brin", "btree"):
            return f"database.postgresql.indexing.{am}", "INDEX_ACCESS_METHOD"
        if kv.get("statement_kind") == "CREATE_INDEX":
            return "database.postgresql.indexing", "INDEX_CONCEPT"
        if kv.get("statement_kind") == "EXPLAIN":
            return "database.postgresql.query_planning.explain", "QUERY_PLANNING"
    snippet = text[:800]
    for label, kind, pattern in FEATURE_TAXONOMY_RULES:
        if pattern.search(snippet):
            return label, kind
    return "database.postgresql.reference", "DOCUMENTATION_SECTION"


def extract_sql_kv_features_v1(sql_text: str, *, ast_type: str | None = None) -> dict[str, Any]:
    """Extract deterministic key-value features from a verified PostgreSQL SQL statement."""
    cleaned = re.sub(r"\s+", " ", sql_text).strip()
    upper = cleaned.upper()
    if upper.startswith("CREATE UNIQUE INDEX") or upper.startswith("CREATE INDEX"):
        stmt_kind = "CREATE_INDEX"
        op_kind = "DDL"
    elif upper.startswith("EXPLAIN"):
        stmt_kind = "EXPLAIN"
        op_kind = "DIAGNOSTIC"
    elif upper.startswith("SELECT"):
        stmt_kind = "SELECT"
        op_kind = "DQL"
    else:
        stmt_kind = (ast_type or "SQL_STATEMENT").upper()
        op_kind = "DDL" if ast_type in _DDL_AST_TYPES else "DML_OR_QUERY"

    access_method = None
    m_am = _USING_AM_RE.search(cleaned)
    if m_am:
        access_method = m_am.group(1).lower()

    parsed_type = ast_type
    if parsed_type is None:
        try:
            tree = sqlglot.parse_one(cleaned, read="postgres")
            parsed_type = type(tree).__name__
        except sqlglot.errors.ParseError:
            parsed_type = "UNPARSED"

    return {
        "statement_kind": stmt_kind,
        "ast_type": parsed_type,
        "access_method": access_method,
        "operation_kind": op_kind,
        "requires_approval": op_kind == "DDL",
        "concurrently": "CONCURRENTLY" in upper,
        "sha256": sha256_bytes(sql_text.encode("utf-8")),
    }


def first_description_sentence(text: str, max_chars: int = 240) -> str:
    flat = re.sub(r"\s+", " ", text).strip()
    if len(flat) <= max_chars:
        return flat
    cut = flat[:max_chars].rsplit(" ", 1)[0].rstrip(".,;:")
    return f"{cut}..."


def build_knowledge_card_and_tuples_v1(
    chunk: dict[str, Any],
    structure: dict[str, Any],
    page_bytes: bytes,
    *,
    document_sha256: str,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Build one API documentation knowledge card and 0+ N-ary concept tuples (arity >= 3)."""
    heading_path = [normalize_heading(h) for h in structure.get("headingPathAtPage") or [] if normalize_heading(h)]
    section_title = heading_path[-1] if heading_path else f"PostgreSQL 18 Page {chunk['page']}"

    sql_kv: list[dict[str, Any]] = []
    for stmt in structure.get("sqlAst") or []:
        raw_sql = page_bytes[stmt["startByte"] : stmt["endByte"]].decode("utf-8")
        if sha256_bytes(raw_sql.encode("utf-8")) != stmt["sha256"]:
            raise ValueError(f"SQL_SPAN_SHA256_MISMATCH:{chunk['candidateId']}")
        kv = extract_sql_kv_features_v1(raw_sql, ast_type=stmt.get("astType"))
        kv["startByte"] = stmt["startByte"]
        kv["endByte"] = stmt["endByte"]
        sql_kv.append(kv)

    feature_label, entity_kind = classify_feature_label_v1(heading_path, chunk["text"], sql_kv)
    card = {
        "schema": "atlas.wave48.postgres-api-kv-card.v1",
        "candidateId": chunk["candidateId"],
        "ordinal": chunk["ordinal"],
        "featureLabel": feature_label,
        "title": section_title,
        "description": first_description_sentence(chunk["text"]),
        "entityKind": entity_kind,
        "ontologyRef": ONTOLOGY_DOMAIN_REF,
        "runtime": {
            "product": RUNTIME_PRODUCT,
            "majorVersion": RUNTIME_MAJOR,
            "resolvedVersion": RUNTIME_RESOLVED,
        },
        "sqlKvFeatures": sql_kv,
        "recommendationStatus": "PROPOSAL_ONLY",
        "source": {
            "documentSha256": document_sha256,
            "sectionTitle": section_title,
            "headingPath": heading_path,
            "pageStart": chunk["page"],
            "pageEnd": chunk["page"],
            "startByte": chunk["startByte"],
            "endByte": chunk["endByte"],
            "extractionMethod": "pymupdf_native_text",
            "evidenceTextSha256": chunk["contentSha256"],
        },
        "qualification": {
            "sourceVerified": True,
            "versionVerified": True,
            "ontologyAdmitted": False,
        },
    }

    tuples: list[dict[str, Any]] = []
    # Emit N-ary documentation concept tuples (arity >= 4) whenever SQL syntax or a specific
    # index/query-planning/data-type/concurrency concept is present.
    if sql_kv:
        for idx, kv in enumerate(sql_kv):
            members = [
                {"role": "runtime", "value": f"{RUNTIME_PRODUCT} {RUNTIME_MAJOR}"},
                {"role": "feature_label", "value": feature_label},
                {"role": "statement_kind", "value": kv["statement_kind"]},
                {"role": "operation_kind", "value": kv["operation_kind"]},
                {"role": "section", "value": section_title},
                {"role": "source_chunk", "value": chunk["candidateId"]},
            ]
            if kv.get("access_method"):
                members.insert(3, {"role": "access_method", "value": kv["access_method"].upper()})
            tid = "doc_he_v1_" + sha256_bytes(
                json.dumps([chunk["candidateId"], idx, kv["sha256"]], separators=(",", ":")).encode()
            )[:32]
            tuples.append({
                "hyperedgeId": tid,
                "relation": "DOC_SQL_IMPLEMENTATION_PATTERN",
                "tupleOrigin": "DOCUMENTATION_CONCEPT_CANDIDATE",
                "members": members,
                "arity": len(members),
                "status": "PROPOSAL_ONLY",
                "canonicalAuthority": False,
                "sourceDocumentSha256": document_sha256,
                "evidenceSpan": {"page": chunk["page"], "startByte": kv["startByte"], "endByte": kv["endByte"], "sha256": kv["sha256"]},
            })
    elif feature_label != "database.postgresql.reference":
        members = [
            {"role": "runtime", "value": f"{RUNTIME_PRODUCT} {RUNTIME_MAJOR}"},
            {"role": "feature_label", "value": feature_label},
            {"role": "entity_kind", "value": entity_kind},
            {"role": "section", "value": section_title},
            {"role": "source_chunk", "value": chunk["candidateId"]},
        ]
        tid = "doc_he_v1_" + sha256_bytes(
            json.dumps([chunk["candidateId"], feature_label, section_title], separators=(",", ":")).encode()
        )[:32]
        tuples.append({
            "hyperedgeId": tid,
            "relation": "DOC_CONCEPT_SECTION_BINDING",
            "tupleOrigin": "DOCUMENTATION_CONCEPT_CANDIDATE",
            "members": members,
            "arity": len(members),
            "status": "PROPOSAL_ONLY",
            "canonicalAuthority": False,
            "sourceDocumentSha256": document_sha256,
            "evidenceSpan": {"page": chunk["page"], "startByte": chunk["startByte"], "endByte": chunk["endByte"], "sha256": chunk["contentSha256"]},
        })

    return card, tuples


def run(base_dir: Path = DEFAULT_BASE, *, overwrite: bool = False) -> dict[str, Any]:
    receipt = json.loads((base_dir / "receipt.json").read_bytes())
    struct_receipt = json.loads((base_dir / "structure-receipt-v2.json").read_bytes())

    chunks_bytes = (base_dir / "chunks.ndjson").read_bytes()
    if sha256_bytes(chunks_bytes) != receipt["chunkPayloadSha256"]:
        raise ValueError("CHUNK_PAYLOAD_SHA256_MISMATCH")
    struct_bytes = (base_dir / "structure-proposals-v2.ndjson").read_bytes()
    if sha256_bytes(struct_bytes) != struct_receipt["structureSha256"]:
        raise ValueError("STRUCTURE_PAYLOAD_SHA256_MISMATCH")
    pages_bytes = (base_dir / "pages.ndjson").read_bytes()
    if sha256_bytes(pages_bytes) != receipt["pagePayloadSha256"]:
        raise ValueError("PAGE_PAYLOAD_SHA256_MISMATCH")

    pages = {p["page"]: p["text"].encode("utf-8") for p in map(json.loads, pages_bytes.splitlines())}
    struct_by_id = {s["candidateId"]: s for s in map(json.loads, struct_bytes.splitlines())}

    mode = "wb" if overwrite else "xb"
    cards_path = base_dir / "api-kv-proposals-v1.ndjson"
    tuples_path = base_dir / "nary-tuple-proposals-v1.ndjson"
    receipt_path = base_dir / "api-kv-receipt-v1.json"

    label_counts: Counter[str] = Counter()
    arity_counts: Counter[int] = Counter()
    sql_kv_count = 0
    card_count = 0
    tuple_count = 0

    with cards_path.open(mode) as cf, tuples_path.open(mode) as tf:
        for raw_line in chunks_bytes.splitlines():
            chunk = json.loads(raw_line)
            structure = struct_by_id.get(chunk["candidateId"])
            if structure is None:
                raise ValueError(f"STRUCTURE_ROW_MISSING:{chunk['candidateId']}")
            card, tuples = build_knowledge_card_and_tuples_v1(
                chunk, structure, pages[chunk["page"]], document_sha256=receipt["sourceSha256"]
            )
            cf.write((json.dumps(card, ensure_ascii=True, separators=(",", ":")) + "\n").encode("utf-8"))
            card_count += 1
            sql_kv_count += len(card["sqlKvFeatures"])
            label_counts[card["featureLabel"]] += 1
            for tup in tuples:
                tf.write((json.dumps(tup, ensure_ascii=True, separators=(",", ":")) + "\n").encode("utf-8"))
                tuple_count += 1
                arity_counts[tup["arity"]] += 1

    out_receipt = {
        "schema": "atlas.wave48.postgres-api-kv-receipt.v1",
        "sourceSha256": receipt["sourceSha256"],
        "chunkPayloadSha256": receipt["chunkPayloadSha256"],
        "structureSha256": struct_receipt["structureSha256"],
        "runtime": {"product": RUNTIME_PRODUCT, "majorVersion": RUNTIME_MAJOR, "resolvedVersion": RUNTIME_RESOLVED},
        "cards": card_count,
        "sqlKvFeatures": sql_kv_count,
        "naryTuples": tuple_count,
        "arityDistribution": {str(k): v for k, v in sorted(arity_counts.items())},
        "featureLabelCounts": dict(label_counts.most_common()),
        "cardsPayloadSha256": sha256_bytes(cards_path.read_bytes()),
        "tuplesPayloadSha256": sha256_bytes(tuples_path.read_bytes()),
        "canonicalAuthority": False,
        "productionAdmission": False,
        "databaseWrites": False,
    }
    with receipt_path.open("w" if overwrite else "x", encoding="utf-8", newline="\n") as rf:
        json.dump(out_receipt, rf, indent=2)
        rf.write("\n")
    return out_receipt


def main() -> int:
    parser = argparse.ArgumentParser(description="Build PostgreSQL 18 API KV cards and N-ary tuple proposals.")
    parser.add_argument("--base", type=Path, default=DEFAULT_BASE)
    parser.add_argument("--overwrite", action="store_true")
    args = parser.parse_args()
    out = run(args.base, overwrite=args.overwrite)
    print(json.dumps({k: out[k] for k in ("cards", "sqlKvFeatures", "naryTuples", "arityDistribution", "canonicalAuthority", "databaseWrites")}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

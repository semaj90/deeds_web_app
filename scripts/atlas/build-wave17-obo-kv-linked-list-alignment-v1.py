#!/usr/bin/env python3
"""Wave 17 OBO Key-Value Doubly-Linked List Alignment for Symbol Registry, Relational DB,
QLoRA Validation Gate, .okf, LangChain Deep Agents, MCP Tool Calls, and A2A Routing.

Strictly read-only (writes: 0 to PG18, Neo4j, Qdrant, Valkey, docs/.okf/).
Reuses existing repository owners verbatim:
  - python/parent_atlas_ontology/{models.py,validation.py} (OntologyLinkedTupleV1)
  - sveltekit-frontend/src/lib/server/atlas/contracts/ontology-linked-tuple-v1.ts (Zod parity)
  - scripts/atlas/lib/acp-a2a-lane-classifier-v1.mjs (ACP/A2A lane routing)
  - .tmp/atlas/wave16-oak08-post-fix-v1/oak08-post-fix-receipt-v2.json (OAK-08 0-conflict receipt)
  - .tmp/atlas/wave17-neo4j-multihop-audit-v1/report.json (Neo4j two-layer bridge evidence)
  - .tmp/atlas/wave17-symbol-qualification-v1/qualified_crosswalk.ndjson (9 QUALIFIED symbols)

Does NOT promote ontology edges, write DB rows, train QLoRA, or mark trainingEligible=true
before human review of golden-label-review-sheet-340.csv.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from parent_atlas_ontology.models import (  # noqa: E402
    OntologyLinkedTupleEvidenceSpanV1,
    OntologyLinkedTupleProvenanceV1,
    OntologyLinkedTupleV1,
    OntologyParticipantV1,
)
from parent_atlas_ontology.validation import (  # noqa: E402
    OntologyLinkedTupleValidationError,
    validate_ontology_linked_tuple,
)

OAK08_RECEIPT = ROOT / ".tmp" / "atlas" / "wave16-oak08-post-fix-v1" / "oak08-post-fix-receipt-v2.json"
W17_CROSSWALK = ROOT / ".tmp" / "atlas" / "wave17-symbol-qualification-v1" / "qualified_crosswalk.ndjson"
W17_STAGED = ROOT / ".tmp" / "atlas" / "wave17-staged-docs-and-nary-canary-v1" / "staged_doc_symbols.ndjson"
NEO4J_AUDIT = ROOT / ".tmp" / "atlas" / "wave17-neo4j-multihop-audit-v1" / "report.json"
GOLDEN_SHEET = ROOT / ".tmp" / "atlas" / "wave16-oak08-post-fix-v1" / "golden-label-review-sheet-340.csv"
OUT_DIR = ROOT / ".tmp" / "atlas" / "wave17-obo-kv-linked-list-alignment-v1"
PSQL = r"C:\Program Files\PostgreSQL\18\bin\psql.exe"

# Deterministic keyword -> OAK-08-clean OBO CURIE hints (strictly verified against parsed OBO IDs)
PATH_DOMAIN_HINTS: tuple[tuple[str, str], ...] = (
    ("qdrant", "ATLASTECH:qdrant"),
    ("pgvector", "ATLASTECH:pgvector"),
    ("valkey", "ATLASTECH:valkey"),
    ("redis", "ATLASTECH:valkey"),
    ("mcp", "ATLASDOM:api"),
    ("api/", "ATLASDOM:api"),
    ("+server.ts", "ATLASDOM:api"),
    ("auth", "ATLASDOM:auth"),
    ("cache", "ATLASDOM:cache"),
    ("retriev", "ATLASDOM:retrieval"),
    ("search", "ATLASDOM:retrieval"),
    ("graph", "ATLASDOM:graph"),
    ("neo4j", "ATLASDOM:graph"),
    ("pagerank", "ATLASALG:pagerank"),
    ("drizzle", "ATLASDOM:database"),
    ("schema", "ATLASDOM:database"),
    ("postgres", "ATLASDOM:database"),
    ("gpu", "ATLASDOM:gpu"),
    ("cuda", "ATLASDOM:gpu"),
    ("svelte", "ATLASDOM:frontend"),
    ("components/", "ATLASDOM:frontend"),
    (".spec.", "ATLASDOM:test"),
    (".test.", "ATLASDOM:test"),
    ("compiler", "ATLASDOM:compiler"),
)

# Existing real agent/tool owners in this repository
AGENT_TOOL_REGISTRY: dict[str, dict[str, Any]] = {
    "deepAgent": {
        "owner": "scripts/atlas/okf-openwiki-deep-agent-probe-v1.mjs",
        "factory": "packages/atlas-orchestrator (createDeepAgent)",
        "tools": ["okf_list_files", "okf_read_file", "openwiki_list_pages", "openwiki_read_page"],
        "liveStatus": "LIVE_DEFERRED_8090_DOWN",
    },
    "langchainTool": {
        "owner": "sveltekit-frontend/src/lib/server/agent/tools/oak-resolve.ts",
        "toolName": "oak_resolve_concept",
        "sidecarEndpoint": ":8095/oak",
        "readOnly": True,
    },
    "mcpTools": {
        "owner": "sveltekit-frontend/src/mcp/openspec-evidence-tools.ts",
        "readOnlyTools": [
            "atlas-tools:find_source_refs",
            "atlas-tools:find_feature",
            "atlas-tools:trace_database",
            "atlas-tools:trace_tool_chain",
            "atlas-task-kernel:atlas_context",
        ],
    },
    "a2aProtocol": {
        "specDoc": "docs/.okf/dev/raw/a2a-protocol/a2a-protocol-org-latest-specification-specification.md",
        "classifierOwner": "scripts/atlas/lib/acp-a2a-lane-classifier-v1.mjs",
    },
}


def sha256_str(s: str) -> str:
    return "sha256:" + hashlib.sha256(s.encode("utf-8")).hexdigest()


def sha256_bytes(b: bytes) -> str:
    return "sha256:" + hashlib.sha256(b).hexdigest()


def parse_obo_terms(obo_paths: list[Path]) -> tuple[dict[str, dict[str, Any]], dict[str, str]]:
    """Minimal strict OBO stanza parser returning (terms_by_id, obo_sha256_by_path)."""
    terms: dict[str, dict[str, Any]] = {}
    shas: dict[str, str] = {}
    for p in obo_paths:
        raw = p.read_bytes()
        shas[p.relative_to(ROOT).as_posix()] = sha256_bytes(raw)
        cur: dict[str, Any] | None = None
        for line in raw.decode("utf-8").splitlines():
            line = line.strip()
            if line == "[Term]":
                if cur and cur.get("id"):
                    _merge_term(terms, cur, p.name)
                cur = {"synonyms": [], "is_a": [], "sources": [p.name]}
            elif line.startswith("[") and line.endswith("]"):
                if cur and cur.get("id"):
                    _merge_term(terms, cur, p.name)
                cur = None
            elif cur is not None and ": " in line:
                k, v = line.split(": ", 1)
                if k == "id":
                    cur["id"] = v.strip()
                elif k == "name":
                    cur["name"] = v.strip()
                elif k == "namespace":
                    cur["namespace"] = v.strip()
                elif k == "def":
                    cur["def"] = v.strip()
                elif k == "synonym":
                    m = re.match(r'^"([^"]+)"\s+(\w+)', v)
                    if m:
                        cur["synonyms"].append(f"{m.group(2)}:{m.group(1)}")
                elif k == "is_a":
                    cur["is_a"].append(v.split("!", 1)[0].strip())
        if cur and cur.get("id"):
            _merge_term(terms, cur, p.name)
    return terms, shas


def _merge_term(terms: dict[str, dict[str, Any]], cur: dict[str, Any], fname: str) -> None:
    tid = cur["id"]
    if tid not in terms:
        terms[tid] = {
            "id": tid,
            "name": cur.get("name", ""),
            "namespace": cur.get("namespace", "atlas"),
            "synonyms": sorted(set(cur["synonyms"])),
            "is_a": sorted(set(cur["is_a"])),
            "sources": [fname],
        }
    else:
        existing = terms[tid]
        if existing["name"] and cur.get("name") and existing["name"] != cur["name"]:
            raise RuntimeError(f"OAK08_NAME_CONFLICT_DETECTED:{tid}:{existing['name']!r}!={cur['name']!r}")
        existing["name"] = existing["name"] or cur.get("name", "")
        existing["synonyms"] = sorted(set(existing["synonyms"]) | set(cur["synonyms"]))
        existing["is_a"] = sorted(set(existing["is_a"]) | set(cur["is_a"]))
        if fname not in existing["sources"]:
            existing["sources"].append(fname)


def pg_jsonl(sql: str) -> list[dict[str, Any]]:
    env = os.environ.copy()
    db_url = env.get("DATABASE_URL") or env.get("PG_DSN")
    if not db_url and not env.get("PGPASSWORD"):
        env_file = ROOT / "sveltekit-frontend" / ".env"
        if env_file.is_file():
            for line in env_file.read_text(encoding="utf-8").splitlines():
                if line.startswith("DATABASE_URL="):
                    db_url = line.split("=", 1)[1].strip().strip('"').strip("'")
                    break
    if not db_url and not env.get("PGPASSWORD"):
        raise RuntimeError("MISSING_DB_CREDENTIALS: set DATABASE_URL or PGPASSWORD in environment")
    cmd = (
        [PSQL, db_url]
        if db_url
        else [PSQL, "-h", "127.0.0.1", "-p", "5434", "-U", env.get("PGUSER", "legal_admin"), "-d", env.get("PGDATABASE", "legal_ai_db")]
    )
    full = f"BEGIN READ ONLY;\n{sql}\nROLLBACK;"
    proc = subprocess.run(
        cmd + ["-At", "-v", "ON_ERROR_STOP=1", "-c", full],
        env=env,
        capture_output=True,
        text=True,
        timeout=20,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"PSQL_FAILED_RC_{proc.returncode}")
    rows: list[dict[str, Any]] = []
    for line in proc.stdout.splitlines():
        line = line.strip()
        if line.startswith("{") and line.endswith("}"):
            rows.append(json.loads(line))
    return rows


def classify_acp_a2a(cases: list[dict[str, str]]) -> list[dict[str, Any]]:
    """Invoke the REAL owner scripts/atlas/lib/acp-a2a-lane-classifier-v1.mjs via Node."""
    js = (
        "import { classifyLanePhaseForCandidate } from './scripts/atlas/lib/acp-a2a-lane-classifier-v1.mjs';"
        f"const items = {json.dumps(cases)};"
        "console.log(JSON.stringify(items.map(x => ({ ...x, ...classifyLanePhaseForCandidate(x.kind, x.diagnostic) }))));"
    )
    proc = subprocess.run(["node", "--input-type=module", "-e", js], cwd=str(ROOT), capture_output=True, text=True, check=True)
    return json.loads(proc.stdout.strip())


def resolve_obo_id(text: str, valid_ids: set[str]) -> str | None:
    low = text.lower()
    for needle, curie in PATH_DOMAIN_HINTS:
        if needle in low and curie in valid_ids:
            return curie
    return None


def main() -> None:
    ap = argparse.ArgumentParser(description="Wave 17 OBO KV doubly-linked list alignment builder")
    ap.add_argument("--pg-limit", type=int, default=60, help="Max PG18 symbol registry rows (default 60)")
    ap.add_argument("--stratified", action="store_true", help="Stratify across (language, symbol_kind) including all tagged TS/JS rows")
    ap.add_argument("--out-dir", type=Path, default=OUT_DIR, help="Output directory under .tmp/atlas/")
    args = ap.parse_args()

    out_dir: Path = args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    # 1. Verify OAK-08 zero-conflict receipt & parse all 3 authoritative OBO files
    oak08 = json.loads(OAK08_RECEIPT.read_text(encoding="utf-8"))
    if oak08.get("conflictCount") != 0 or oak08.get("status") != "RESOLVED_ZERO_CONFLICTS":
        raise RuntimeError(f"OAK08_NOT_ZERO_CONFLICTS:{oak08.get('status')}")
    obo_paths = [ROOT / entry["path"] for entry in oak08["sourceInventory"]]
    obo_terms, obo_shas = parse_obo_terms(obo_paths)
    if len(obo_terms) != oak08["uniqueTermIds"]:
        raise RuntimeError(f"OBO_TERM_COUNT_MISMATCH:{len(obo_terms)}!={oak08['uniqueTermIds']}")
    valid_obo_ids = set(obo_terms.keys())
    ontology_rev = sha256_str(json.dumps(obo_shas, sort_keys=True))

    # 2. Load PG18 domain_taxonomy_v1 & bounded sample of versioned symbols from atlas_symbol_registry + versions
    pg_domains = pg_jsonl("SELECT row_to_json(t)::text FROM (SELECT domain_id, label FROM public.domain_taxonomy_v1 ORDER BY domain_id) t;")
    lim = max(1, min(args.pg_limit, 2000))
    if args.stratified:
        pg_sym_sql = (
            "SELECT row_to_json(t)::text FROM ("
            "WITH ranked AS ("
            "SELECT r.stable_symbol_id, r.canonical_name, r.canonical_qualified_name, r.language, r.symbol_kind, "
            "r.created_from_source_ref, r.created_from_source_revision, r.registry_revision, r.status, "
            "v.symbol_version_id, v.workspace_revision, v.byte_start, v.byte_end, v.upstream_chunk_id, v.packet_key, "
            "row_number() OVER (PARTITION BY r.language, r.symbol_kind ORDER BY r.stable_symbol_id) AS rn "
            "FROM public.atlas_symbol_registry r "
            "JOIN public.atlas_symbol_versions v ON v.stable_symbol_id = r.stable_symbol_id "
            "WHERE r.status <> 'DEPRECATED' AND v.byte_end >= v.byte_start AND v.byte_start >= 0"
            ") "
            "SELECT stable_symbol_id, canonical_name, canonical_qualified_name, language, symbol_kind, "
            "created_from_source_ref, created_from_source_revision, registry_revision, status, "
            "symbol_version_id, workspace_revision, byte_start, byte_end, upstream_chunk_id, packet_key "
            "FROM ranked "
            "ORDER BY (CASE WHEN language <> 'unknown' THEN 0 ELSE 1 END), rn, language, symbol_kind "
            f"LIMIT {lim}"
            ") t;"
        )
    else:
        pg_sym_sql = (
            "SELECT row_to_json(t)::text FROM ("
            "SELECT r.stable_symbol_id, r.canonical_name, r.canonical_qualified_name, r.language, r.symbol_kind, "
            "r.created_from_source_ref, r.created_from_source_revision, r.registry_revision, r.status, "
            "v.symbol_version_id, v.workspace_revision, v.byte_start, v.byte_end, v.upstream_chunk_id, v.packet_key "
            "FROM public.atlas_symbol_registry r "
            "JOIN public.atlas_symbol_versions v ON v.stable_symbol_id = r.stable_symbol_id "
            "WHERE r.status <> 'DEPRECATED' AND v.byte_end >= v.byte_start AND v.byte_start >= 0 "
            f"ORDER BY r.stable_symbol_id LIMIT {lim}"
            ") t;"
        )
    pg_sym_sample = pg_jsonl(pg_sym_sql)

    # 3. Load Wave 17 qualified doc-symbol crosswalk (9 QUALIFIED) & Neo4j bridge audit
    w17_qual = [
        r for r in (json.loads(l) for l in W17_CROSSWALK.read_text(encoding="utf-8").splitlines() if l.strip())
        if r.get("quality") == "QUALIFIED"
    ]
    w17_staged = [json.loads(l) for l in W17_STAGED.read_text(encoding="utf-8").splitlines() if l.strip()]
    neo4j_report = json.loads(NEO4J_AUDIT.read_text(encoding="utf-8"))

    # 4. Compute ACP/A2A routing decisions via the real JS owner
    routing_list = classify_acp_a2a([
        {"key": "symbol_registry_alignment", "kind": "LINEAGE_ADMISSION", "diagnostic": "NEO4J_TWO_LAYER_SPLIT_UNLINKED_PATH_OVERLAP"},
        {"key": "qlora_training_gate", "kind": "AUTHORIZATION", "diagnostic": "GOLDEN_LABEL_REVIEW_SHEET_340_PENDING"},
        {"key": "doc_symbol_backfill", "kind": "DATABASE_SCHEMA", "diagnostic": "ATLAS_EXTERNAL_DOC_CHUNKS_SYMBOLS_EMPTY"},
        {"key": "staleness_check", "kind": "LINEAGE_ADMISSION", "diagnostic": "STALE_SOURCE_REVISION"},
    ])
    routing_by_key = {r["key"]: r for r in routing_list}

    # 5. Build OntologyLinkedTupleV1 records (exact mirror of TS Zod schema) + OBO KV linked list
    tuples_out: list[dict[str, Any]] = []
    linked_rows: list[dict[str, Any]] = []
    domain_counts: Counter[str] = Counter()
    seen_tuple_ids: set[str] = set()

    def add_record(t: OntologyLinkedTupleV1, kv: dict[str, Any], chain_group: str) -> None:
        validate_ontology_linked_tuple(t)
        if t.tupleId in seen_tuple_ids:
            return
        seen_tuple_ids.add(t.tupleId)
        tuples_out.append(t.to_dict())
        linked_rows.append({"chainGroup": chain_group, "tupleId": t.tupleId, "kvPairs": kv})

    # 5a. OBO term dictionary nodes (126 zero-conflict terms -> linked list backbone)
    for tid in sorted(obo_terms.keys()):
        term = obo_terms[tid]
        tuple_id = sha256_str(f"obo-term\0{tid}\0{ontology_rev}")[7:]
        onto_prefix = tid.split(":", 1)[0]
        dto = OntologyLinkedTupleV1(
            tupleId=tuple_id,
            schemaVersion="ontology-linked-tuple.v1",
            sourceRef=f".okf/ontologies/{term['sources'][0]}",
            surfaceText=term["name"] or tid,
            label=tid,
            labelKind="ontology",
            labelSource="manual",
            confidence=1.0,
            evidenceState="REFERENCE_ONLY",
            lifecycle="OBSERVED",
            ontologyIds=(onto_prefix,),
            conceptIds=(tid,),
            participants=(
                OntologyParticipantV1(entityId=tid, entityKind="semantic_concept", role="target", label=term["name"] or tid),
                OntologyParticipantV1(entityId="mcp:atlas-tools:oak_resolve_concept", entityKind="mcp_tool_call", role="tool", label="oak_resolve_concept"),
            ),
            evidenceRefs=(f"oak08:{oak08['gitCommit']}", f"obo:{term['sources'][0]}"),
            provenance=OntologyLinkedTupleProvenanceV1(
                sourceTables=("domain_taxonomy_v1", "atlas_domain_ontology"),
                labelerVersion="oak08-post-fix-v2",
                taggerVersion=None,
                ontologyVersion="oaklib-0.7.4",
                nlpVersion=None,
                ontologyRevision=ontology_rev,
                producerId="build-wave17-obo-kv-linked-list-alignment-v1.py",
                producerRevision="wave17-v1",
            ),
        )
        kv = {
            "termId": tid,
            "name": term["name"],
            "namespace": term["namespace"],
            "exactSynonyms": term["synonyms"],
            "isA": term["is_a"],
            "oboSources": term["sources"],
            "oak08Conflicts": 0,
            "pgTables": ["domain_taxonomy_v1", "atlas_domain_ontology"],
            "langchainTool": "oak_resolve_concept",
            "a2aTarget": routing_by_key["symbol_registry_alignment"]["a2aTarget"],
            "trainingEligible": False,
        }
        add_record(dto, kv, "obo_backbone")

    # 5b. PG18 symbol registry + version rows joined to OAK-08-clean OBO CURIEs
    for row in pg_sym_sample:
        src_ref = str(row["created_from_source_ref"])
        obo_id = resolve_obo_id(f"{src_ref} {row['canonical_qualified_name']}", valid_obo_ids)
        concept_ids = (obo_id,) if obo_id else ()
        onto_ids = (obo_id.split(":", 1)[0],) if obo_id else ()
        if obo_id:
            domain_counts[obo_id] += 1
        sym_id = str(row["stable_symbol_id"])
        tuple_id = sha256_str(f"pg-symbol\0{sym_id}\0{row['symbol_version_id']}\0{ontology_rev}")[7:]
        dto = OntologyLinkedTupleV1(
            tupleId=tuple_id,
            schemaVersion="ontology-linked-tuple.v1",
            packetKey=row.get("packet_key") or None,
            sourceRef=src_ref,
            surfaceText=str(row["canonical_name"]),
            label=obo_id or "UNMAPPED_DOMAIN_PROPOSAL",
            labelKind="ontology",
            labelSource="regex",
            confidence=0.65 if obo_id else 0.0,
            evidenceState="REFERENCE_ONLY",
            lifecycle="DERIVED",
            ontologyIds=onto_ids,
            conceptIds=concept_ids,
            participants=(
                OntologyParticipantV1(entityId=sym_id, entityKind="ast_symbol", role="symbol", label=str(row["canonical_qualified_name"])),
                OntologyParticipantV1(entityId=src_ref, entityKind="source_ref", role="source"),
                *(
                    (OntologyParticipantV1(entityId=obo_id, entityKind="semantic_concept", role="target", label=obo_terms[obo_id]["name"]),)
                    if obo_id else ()
                ),
                OntologyParticipantV1(entityId="mcp:atlas-tools:find_source_refs", entityKind="mcp_tool_call", role="tool"),
            ),
            evidenceRefs=(f"pg:atlas_symbol_registry:{sym_id}", f"pg:atlas_symbol_versions:{row['symbol_version_id']}"),
            evidenceSpan=OntologyLinkedTupleEvidenceSpanV1(
                sourceRef=src_ref,
                start=int(row["byte_start"]),
                end=int(row["byte_end"]),
            ),
            provenance=OntologyLinkedTupleProvenanceV1(
                sourceTables=("atlas_symbol_registry", "atlas_symbol_versions", "domain_taxonomy_v1"),
                labelerVersion="path-domain-hint-v1",
                taggerVersion=None,
                ontologyVersion="oaklib-0.7.4",
                nlpVersion=None,
                sourceRevision=str(row["created_from_source_revision"]),
                workspaceRevision=str(row["workspace_revision"]),
                ontologyRevision=ontology_rev,
                producerId="build-wave17-obo-kv-linked-list-alignment-v1.py",
                producerRevision="wave17-v1",
            ),
        )
        route = routing_by_key["symbol_registry_alignment"]
        kv = {
            "stableSymbolId": sym_id,
            "symbolVersionId": str(row["symbol_version_id"]),
            "canonicalQualifiedName": str(row["canonical_qualified_name"]),
            "language": str(row["language"]),
            "symbolKind": str(row["symbol_kind"]),
            "pgTables": ["atlas_symbol_registry", "atlas_symbol_versions"],
            "sourceRef": src_ref,
            "sourceRevision": str(row["created_from_source_revision"]),
            "workspaceRevision": str(row["workspace_revision"]),
            "upstreamChunkId": str(row["upstream_chunk_id"]),
            "oboConceptId": obo_id,
            "neo4jVirtualBridgePct": neo4j_report["unlinkedPathOverlap"]["matchEitherPct"],
            "lanePhase": route["lanePhase"],
            "acpTarget": route["acpTarget"],
            "a2aTarget": route["a2aTarget"],
            "mcpTool": "atlas-tools:find_source_refs",
            "trainingEligible": False,
        }
        add_record(dto, kv, "pg_symbol_registry")

    # 5c. Wave 17 9 QUALIFIED official-doc <-> repo candidate links
    for r in w17_qual:
        doc_sym = str(r["docSymbol"])
        prod = str(r["product"])
        obo_id = resolve_obo_id(f"{prod} {r.get('sourceUrl','')} {doc_sym}", valid_obo_ids)
        concept_ids = (obo_id,) if obo_id else ()
        onto_ids = (obo_id.split(":", 1)[0],) if obo_id else ()
        tuple_id = sha256_str(f"w17-doc-sym\0{r['chunkId']}\0{doc_sym}\0{r['evidenceRevision']}")[7:]
        dto = OntologyLinkedTupleV1(
            tupleId=tuple_id,
            schemaVersion="ontology-linked-tuple.v1",
            sourceRef=str(r["sourceUrl"]),
            surfaceText=doc_sym,
            label=obo_id or "UNMAPPED_DOC_API_CANDIDATE",
            labelKind="ontology",
            labelSource="regex",
            confidence=0.70 if r.get("matchTier") == "TIER1_EXACT_QUALIFIED_CANDIDATE" else 0.50,
            evidenceState="REFERENCE_ONLY",
            lifecycle="DERIVED",
            ontologyIds=onto_ids,
            conceptIds=concept_ids,
            participants=(
                OntologyParticipantV1(entityId=f"doc:{prod}@{r['productVersion']}:{doc_sym}", entityKind="ast_symbol", role="symbol", label=doc_sym),
                OntologyParticipantV1(entityId=str(r["chunkId"]), entityKind="source_ref", role="source"),
                *(
                    (OntologyParticipantV1(entityId=obo_id, entityKind="semantic_concept", role="target", label=obo_terms[obo_id]["name"]),)
                    if obo_id else ()
                ),
                OntologyParticipantV1(entityId="mcp:atlas-tools:trace_database", entityKind="mcp_tool_call", role="tool"),
            ),
            evidenceRefs=(f"pg:atlas_external_doc_chunks:{r['chunkId']}", str(r["evidenceRevision"])),
            provenance=OntologyLinkedTupleProvenanceV1(
                sourceTables=("atlas_external_doc_chunks", "atlas_symbol_registry"),
                labelerVersion="wave17-symbol-qual-v1",
                taggerVersion=None,
                ontologyVersion="oaklib-0.7.4",
                nlpVersion=None,
                sourceRevision=str(r["evidenceRevision"]),
                ontologyRevision=ontology_rev,
                producerId="build-wave17-obo-kv-linked-list-alignment-v1.py",
                producerRevision="wave17-v1",
            ),
        )
        route = routing_by_key["doc_symbol_backfill"]
        kv = {
            "docSymbol": doc_sym,
            "product": prod,
            "productVersion": str(r["productVersion"]),
            "matchTier": str(r["matchTier"]),
            "matchedRepoCount": int(r["matchedRepoCount"]),
            "matchedRepoKinds": r["matchedRepoKinds"],
            "chunkId": str(r["chunkId"]),
            "evidenceRevision": str(r["evidenceRevision"]),
            "oboConceptId": obo_id,
            "provesLocalImplementation": False,
            "lanePhase": route["lanePhase"],
            "acpTarget": route["acpTarget"],
            "a2aTarget": route["a2aTarget"],
            "mcpTool": "atlas-tools:trace_database",
            "trainingEligible": False,
        }
        add_record(dto, kv, "wave17_doc_symbol_candidates")

    # 6. Link into a deterministic doubly-linked list with SHA-256 hash chain
    linked_list: list[dict[str, Any]] = []
    prev_chain_hash = "sha256:" + "0" * 64
    n = len(linked_rows)
    for idx, item in enumerate(linked_rows):
        prev_id = linked_rows[idx - 1]["tupleId"] if idx > 0 else None
        next_id = linked_rows[idx + 1]["tupleId"] if idx + 1 < n else None
        chain_hash = sha256_str(f"{prev_chain_hash}\0{item['tupleId']}")
        linked_list.append({
            "chainIndex": idx,
            "chainGroup": item["chainGroup"],
            "tupleId": item["tupleId"],
            "prevTupleId": prev_id,
            "nextTupleId": next_id,
            "chainHash": chain_hash,
            "kvPairs": item["kvPairs"],
        })
        prev_chain_hash = chain_hash

    # 7. Python negative validation gates on OntologyLinkedTupleV1
    sample_dict = tuples_out[0]
    neg_cases = {
        "rejectInvalidEvidenceState": {**sample_dict, "evidenceState": "MAGIC"},
        "rejectConfidenceOutOfRange": {**sample_dict, "confidence": 1.5},
        "rejectInvalidParticipantKind": {
            **sample_dict,
            "participants": [{"entityId": "x", "entityKind": "bogus_kind", "role": "symbol", "label": None}],
        },
        "rejectNegativeSpan": {
            **sample_dict,
            "evidenceSpan": {"sourceRef": "a", "start": 10, "end": 5},
        },
    }
    py_neg_results: dict[str, bool] = {}
    for name, bad in neg_cases.items():
        try:
            validate_ontology_linked_tuple(OntologyLinkedTupleV1.from_dict(bad))
            py_neg_results[name] = False
        except OntologyLinkedTupleValidationError:
            py_neg_results[name] = True
    if not all(py_neg_results.values()):
        raise RuntimeError(f"PY_NEGATIVE_GATE_FAILED:{py_neg_results}")

    # 8. Write NDJSON artifacts + report (strictly under .tmp/atlas/)
    tuples_bytes = ("\n".join(json.dumps(x, separators=(",", ":")) for x in tuples_out) + "\n").encode("utf-8")
    list_bytes = ("\n".join(json.dumps(x, separators=(",", ":")) for x in linked_list) + "\n").encode("utf-8")
    (out_dir / "ontology_linked_tuples.ndjson").write_bytes(tuples_bytes)
    (out_dir / "obo_kv_linked_list.ndjson").write_bytes(list_bytes)

    qlora_gate = {
        "oak08ConflictCount": oak08["conflictCount"],
        "oak08Status": oak08["status"],
        "pg18DomainTaxonomyRows": len(pg_domains),
        "goldenReviewSheetPresent": GOLDEN_SHEET.is_file(),
        "goldenReviewSheetStatus": "PENDING_HUMAN_REVIEW",
        "trainingEligible": False,
        "blockingReason": "Human review of golden-label-review-sheet-340.csv (17x20, 317 files) still pending.",
    }

    lang_counts = dict(sorted(Counter(str(r["language"]) for r in pg_sym_sample).items()))
    kind_counts = dict(sorted(Counter(str(r["symbol_kind"]) for r in pg_sym_sample).items()))
    mapped_pg_count = sum(domain_counts.values())

    report = {
        "schema": "atlas.wave17-obo-kv-linked-list-alignment.v1",
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "trainingEligible": False,
        "stratified": bool(args.stratified),
        "writes": {"postgres": 0, "neo4j": 0, "qdrant": 0, "valkey": 0, "docsOkf": 0},
        "oboSources": obo_shas,
        "ontologyRevision": ontology_rev,
        "oboUniqueTerms": len(obo_terms),
        "pgSymbolSampleCount": len(pg_sym_sample),
        "pgSymbolMappedCount": mapped_pg_count,
        "pgSymbolMappedPct": round(100.0 * mapped_pg_count / max(1, len(pg_sym_sample)), 2),
        "pgSymbolLanguageCounts": lang_counts,
        "pgSymbolKindCounts": kind_counts,
        "wave17DocSymbolCount": len(w17_qual),
        "wave17StagedDocSymbolCount": len(w17_staged),
        "totalOntologyLinkedTuples": len(tuples_out),
        "linkedListLength": len(linked_list),
        "linkedListTailChainHash": prev_chain_hash,
        "mappedDomainCountsInPgSample": dict(sorted(domain_counts.items())),
        "chainGroupCounts": dict(Counter(x["chainGroup"] for x in linked_list)),
        "neo4jVirtualBridge": {
            "totalSourceRefs": neo4j_report["unlinkedPathOverlap"]["totalSourceRefs"],
            "matchEither": neo4j_report["unlinkedPathOverlap"]["matchEither"],
            "matchEitherPct": neo4j_report["unlinkedPathOverlap"]["matchEitherPct"],
            "codebaseFileDuplicateAbsolutePath": neo4j_report["unlinkedPathOverlap"]["codebaseFileDuplicateAbsolutePath"],
        },
        "qloraValidationGate": qlora_gate,
        "acpA2aRouting": routing_list,
        "agentToolRegistry": AGENT_TOOL_REGISTRY,
        "pythonNegativeGates": py_neg_results,
        "zodCrossCheckStatus": "PENDING_TS_CHECK",
        "checksums": {
            "ontologyLinkedTuplesSha256": sha256_bytes(tuples_bytes),
            "oboKvLinkedListSha256": sha256_bytes(list_bytes),
        },
    }
    (out_dir / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()

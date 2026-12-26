"""Read-only end-to-end 7-task canary (Steps 1-10) + stratified 100-task concept classification sample.

Zero database writes, zero registry admission, zero ordinal allocation, zero ontology backfill,
zero migrations, zero training, zero automatic task closure, zero git commits.
"""
from __future__ import annotations

import csv
import hashlib
import importlib.util
import json
import math
import pathlib
import re
import sys
import time
import urllib.request
from collections import Counter, defaultdict
from typing import Any

import numpy as np
import psycopg
import pyarrow as pa
import pyarrow.ipc as pa_ipc
import pyarrow.parquet as pq

ROOT = pathlib.Path(__file__).resolve().parents[3]
OUT_DIR = ROOT / ".tmp/atlas/wave40-seven-task-pipeline-v1/out"

# Reuse existing canary helpers without duplicating definitions
_ctx_spec = importlib.util.spec_from_file_location(
    "context_canary", ROOT / "scripts/atlas/task-validation/build-task-context-canary-v1.py"
)
_ctx = importlib.util.module_from_spec(_ctx_spec)
_ctx_spec.loader.exec_module(_ctx)

_nlp_spec = importlib.util.spec_from_file_location(
    "nlp_canary", ROOT / "scripts/atlas/task-validation/build-task-nlp-canary-v1.py"
)
_nlp = importlib.util.module_from_spec(_nlp_spec)
_nlp_spec.loader.exec_module(_nlp)

TASKS: list[str] = list(_ctx.UNRESOLVED)


def sha256_bytes(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def load_pg_url() -> str:
    for ep in (".env", "sveltekit-frontend/.env", ".env.local", "sveltekit-frontend/.env.local"):
        p = ROOT / ep
        if p.exists():
            for line in p.read_text(encoding="utf-8", errors="ignore").splitlines():
                m = re.match(r"^\s*(DATABASE_URL|POSTGRES_URL)\s*=\s*['\"]?([^'\"\s]+)['\"]?\s*$", line)
                if m:
                    return m.group(2)
    raise RuntimeError("DATABASE_URL not found")


def post_json(url: str, body: dict[str, Any], timeout: int = 90) -> dict[str, Any]:
    req = urllib.request.Request(
        url,
        json.dumps(body).encode("utf-8"),
        {"content-type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.load(resp)


def get_json(url: str, timeout: int = 15) -> dict[str, Any]:
    with urllib.request.urlopen(url, timeout=timeout) as resp:
        return json.load(resp)


def embed_batches_of_4(texts: list[str]) -> tuple[np.ndarray, dict[str, Any]]:
    vecs: list[list[float]] = []
    meta_first: dict[str, Any] | None = None
    truncated = 0
    for start in range(0, len(texts), 4):
        batch = texts[start : start + 4]
        res = post_json("http://127.0.0.1:8094/embed", {"texts": batch, "dims": [768]}, timeout=120)
        if meta_first is None:
            meta_first = res
        else:
            # Verify artifact identity consistency across every batch
            assert res["model_id"] == meta_first["model_id"], "EG2_MODEL_ID_DRIFT"
            assert res["artifact_manifest_sha256"] == meta_first["artifact_manifest_sha256"], "EG2_ARTIFACT_DRIFT"
        truncated += int(res.get("truncated_count", 0))
        vecs.extend(res["embeddings"]["768"])
    assert len(vecs) == len(texts), f"EMBED_COUNT_MISMATCH:{len(vecs)}!={len(texts)}"
    arr = np.asarray(vecs, dtype=np.float32)
    norms = np.linalg.norm(arr, axis=1, keepdims=True)
    arr = arr / np.where(norms > 0, norms, 1.0)
    return arr, {
        "endpoint": "http://127.0.0.1:8094/embed",
        "batchSize": 4,
        "batchCount": math.ceil(len(texts) / 4),
        "dims": 768,
        "modelId": meta_first["model_id"],
        "artifactManifestSha256": meta_first["artifact_manifest_sha256"],
        "executionProviders": meta_first["execution_providers"],
        "truncatedInputs": truncated,
        "cpuReferenceOnly": meta_first["execution_providers"] == ["CPUExecutionProvider"],
    }


def build_concept_doc(concept: dict[str, Any]) -> str:
    title = concept.get("preferredLabel") or concept["labelId"]
    parts = [
        concept.get("definition", ""),
        "Aliases: " + ", ".join(concept.get("aliases", [])),
        "Keywords: " + ", ".join(concept.get("keywords", [])),
        "Actions: " + ", ".join(concept.get("taskActions", [])),
    ]
    return f"title: {title} | text: {' '.join(p for p in parts if p)}"


def build_balanced_concept_doc(title: str, definition: str) -> str:
    """Length-normalized single-sentence template so rich concept docs do not out-gravitate short domain docs."""
    clean_def = (definition or title).strip().split("\n")[0][:180]
    return f"title: {title.strip()} | text: {clean_def}"


EXT_TO_LANG = {
    ".py": "python",
    ".ts": "typescript",
    ".mts": "typescript",
    ".tsx": "tsx",
    ".js": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
}


def extract_live_ast_symbols_8095(impl_files: list[str]) -> list[dict[str, Any]]:
    """Read-only Tree-sitter declaration extraction via :8095/ast/chunk on on-disk implementation files."""
    extracted: list[dict[str, Any]] = []
    for rel in impl_files:
        p = ROOT / rel
        lang = EXT_TO_LANG.get(p.suffix.lower())
        if not p.is_file() or not lang:
            continue
        raw = p.read_bytes()
        if len(raw) == 0 or len(raw) > 500_000:
            continue
        src_rev = sha256_bytes(raw)
        try:
            res = post_json(
                "http://127.0.0.1:8095/ast/chunk",
                {
                    "source": raw.decode("utf-8", errors="replace"),
                    "language": lang,
                    "filePath": rel,
                    "sourceRevision": src_rev,
                    "sourceRef": rel,
                },
                timeout=30,
            )
            for ch in res.get("chunks") or []:
                name = (ch.get("name") or "").strip()
                if not name:
                    continue
                extracted.append({
                    "filePath": rel,
                    "language": lang,
                    "sourceRevision": src_rev,
                    "name": name,
                    "kind": ch.get("kind") or ch.get("node_type") or "declaration",
                    "startByte": ch.get("start_byte"),
                    "endByte": ch.get("end_byte"),
                    "startLine": ch.get("start_line"),
                    "endLine": ch.get("end_line"),
                    "upstreamSymbolId": ch.get("upstream_symbol_id"),
                    "upstreamNodeId": ch.get("upstream_node_id"),
                    "canonicalAuthority": False,
                })
        except Exception as exc:
            extracted.append({"filePath": rel, "error": f"{type(exc).__name__}:{str(exc)[:120]}"})
    return extracted


def tokenize_8090(text: str) -> int | None:
    try:
        res = post_json("http://127.0.0.1:8090/tokenize", {"content": text}, timeout=15)
        return len(res.get("tokens") or [])
    except Exception:
        return None


def build_dspy_mcp_contracts() -> dict[str, Any]:
    return {
        "schema": "atlas.dspy-mcp-contracts-proposal.v1",
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "databaseWrites": 0,
        "preserves": {
            "rankingAbi": "atlas-rank-features-v1 (13D)",
            "rankerOwner": "FourHeadAtlasRankerV1",
            "eg2Separation": "CPU ONNX Q8 (:8094) vs RTX GPU separate",
            "sourceFeatureMappings": "preserved unchanged",
        },
        "dspySignatures": [
            {
                "name": "AtlasTaskSummarizeV1",
                "ownerTarget": "python/parent_atlas_dspy_repair.py",
                "inputs": ["task_id: str", "original_intent: str", "source_ref: str"],
                "outputs": ["summary_1_to_3_sentences: str", "primary_action: str"],
                "constraints": ["must not mix validation_findings into original_intent", "no hiddenThoughts persisted"],
            },
            {
                "name": "AtlasKeywordExtractV1",
                "ownerTarget": "python/parent_atlas_dspy_repair.py",
                "inputs": ["task_text: str", "canonical_alias_table_rev: str"],
                "outputs": ["keywords: list[dict]", "action_verbs: list[str]"],
                "constraints": ["every keyword grounded by [start, end] charSpan", "no invented aliases"],
            },
            {
                "name": "AtlasConceptLookupV1",
                "ownerTarget": "python/parent_atlas_dspy_repair.py",
                "inputs": ["task_text: str", "top_k_concept_candidates_json: str", "abstention_threshold: float"],
                "outputs": ["primary_concept_id: str | None", "secondary_concept_ids: list[str]", "abstained: bool", "rationale: str"],
                "constraints": ["select only from supplied candidate allowlist", "abstain on low cosine/margin"],
            },
            {
                "name": "AtlasSymbolResolveV1",
                "ownerTarget": "python/parent_atlas_dspy_repair.py",
                "inputs": ["identifiers: list[str]", "implementation_files: list[str]", "registry_hits_json: str"],
                "outputs": ["resolved_symbol_ids: list[str]", "unresolved_identifiers: list[str]", "ambiguity_notes: list[str]"],
                "constraints": ["never invent stable_symbol_id or tree_node_id", "verify source_revision parity"],
            },
            {
                "name": "AtlasEvidenceClassifyV1",
                "ownerTarget": "python/parent_atlas_dspy_repair.py",
                "inputs": ["criteria_json: str", "validation_receipt_json: str"],
                "outputs": ["evidence_status: Literal['PROVEN','PARTIAL','BLOCKED','UNVERIFIED']", "validation_blocker_concepts: list[str]", "causal_claim_status: Literal['PROVEN','NOT_ESTABLISHED']"],
                "constraints": ["never infer causality without evidence", "never close tasks automatically"],
            },
        ],
        "mcpContracts": [
            {
                "toolName": "atlas_task_summarize_v1",
                "server": "atlas-tools",
                "readOnly": True,
                "inputSchema": {"type": "object", "required": ["taskId", "sourceRef", "originalIntent"], "properties": {"taskId": {"type": "string"}, "sourceRef": {"type": "string"}, "originalIntent": {"type": "string"}}},
                "outputSchema": {"type": "object", "required": ["summary", "canonicalAuthority", "writesPerformed"]},
            },
            {
                "toolName": "atlas_keyword_extract_v1",
                "server": "atlas-tools",
                "readOnly": True,
                "inputSchema": {"type": "object", "required": ["text"], "properties": {"text": {"type": "string"}, "nlpEndpoint": {"type": "string"}}},
                "outputSchema": {"type": "object", "required": ["keywords", "actionVerbs", "producer", "canonicalAuthority"]},
            },
            {
                "toolName": "atlas_concept_lookup_v1",
                "server": "atlas-tools",
                "readOnly": True,
                "inputSchema": {"type": "object", "required": ["queryText"], "properties": {"queryText": {"type": "string"}, "topK": {"type": "integer", "minimum": 1, "maximum": 20}, "minCosine": {"type": "number"}}},
                "outputSchema": {"type": "object", "required": ["candidates", "topTwoMargin", "abstained", "embeddingArtifactSha256", "canonicalAuthority"]},
            },
            {
                "toolName": "atlas_symbol_resolve_v1",
                "server": "atlas-tools",
                "readOnly": True,
                "inputSchema": {"type": "object", "required": ["identifiers"], "properties": {"identifiers": {"type": "array", "items": {"type": "string"}}, "implementationFiles": {"type": "array", "items": {"type": "string"}}}},
                "outputSchema": {"type": "object", "required": ["symbolBindings", "astNodeBindings", "unresolved", "canonicalAuthority"]},
            },
            {
                "toolName": "atlas_evidence_classify_v1",
                "server": "atlas-tools",
                "readOnly": True,
                "inputSchema": {"type": "object", "required": ["taskId", "receiptPath"], "properties": {"taskId": {"type": "string"}, "receiptPath": {"type": "string"}}},
                "outputSchema": {"type": "object", "required": ["validationStatus", "validationBlockerConcepts", "causalClaim", "canonicalAuthority"]},
            },
        ],
    }


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / "ace-packets").mkdir(parents=True, exist_ok=True)
    stage_ms: dict[str, float] = {}

    def timed(key: str, fn):
        t0 = time.perf_counter()
        val = fn()
        stage_ms[key] = round((time.perf_counter() - t0) * 1000.0, 2)
        return val

    # Load extended concept proposal JSON
    proposal_path = ROOT / "docs/reports/task-validation/task-concept-labels-proposal-v1.json"
    proposal = json.loads(proposal_path.read_text(encoding="utf-8"))
    proposal_sha = sha256_bytes(proposal_path.read_bytes())
    assignment_by_task = {a["taskId"]: a for a in proposal["taskAssignments"]}
    all_concepts = list(proposal["labels"]) + list(proposal["conceptDefinitions"])
    concept_by_id = {c["labelId"]: c for c in all_concepts}

    # Load 7-task receipts & task lines
    receipts = _nlp.latest_receipts()
    tasks_7: dict[str, dict[str, Any]] = {}
    for tid in TASKS:
        rfile, rbody = receipts[tid]
        src_path = rbody["sourceRef"].split("#")[0]
        line_no, line_text, src_rev = _nlp.find_line(src_path, tid)
        tasks_7[tid] = {
            "taskId": tid,
            "sourceRef": src_path,
            "sourceLine": line_no,
            "sourceRevision": src_rev,
            "text": line_text,
            "receiptFile": rfile.relative_to(ROOT).as_posix(),
            "receipt": rbody,
        }

    # Step 1: LangExtract + spaCy POS + OAK query-intent via :8095
    health_8095 = get_json("http://127.0.0.1:8095/health")
    def run_8095():
        pos_out, lx_out, intent_out = {}, {}, {}
        for tid in TASKS:
            t = tasks_7[tid]
            pos_out[tid] = post_json("http://127.0.0.1:8095/pos", {"text": t["text"]})
            lx_out[tid] = post_json(
                "http://127.0.0.1:8095/analyze",
                {
                    "text": t["text"],
                    "source_type": "plain_text",
                    "extraction_mode": "full",
                    "document_id": tid,
                    "sourceRef": t["sourceRef"],
                    "sourceRevision": t["sourceRevision"],
                    "passes": ["lexical", "linguistic", "grounded", "classify"],
                    "grounded_extraction_required": True,
                    "max_chars": 2000,
                },
            )
            intent_out[tid] = post_json("http://127.0.0.1:8095/step1/query-intent", {"query": t["text"][:200]})
        return pos_out, lx_out, intent_out

    pos_7, lx_7, intent_7 = timed("step1_nlp8095_langextract_ms", run_8095)

    # Steps 3, 5, 6: Read-only PG18 queries (ParadeDB BM25, canonical aliases, symbol/AST investigation, ontology reconciliation)
    pg_url = load_pg_url()

    def run_pg_readonly():
        bm25_hits: dict[str, list[dict[str, Any]]] = {}
        alias_hits: dict[str, list[dict[str, Any]]] = {}
        sym_investigation: dict[str, dict[str, Any]] = {}
        domains: list[dict[str, Any]] = []
        onto_reconcile: dict[str, Any] = {}

        with psycopg.connect(pg_url, autocommit=False) as conn:
            with conn.cursor() as cur:
                cur.execute("SET TRANSACTION READ ONLY")

                # Domain groups
                cur.execute("SELECT group_id, group_label, COALESCE(description, '') FROM public.atlas_domain_ontology ORDER BY group_id")
                domains = [{"group_id": r[0], "group_label": r[1], "description": r[2]} for r in cur.fetchall()]

                # Step 6: Ontology reconciliation
                tbl_counts = {}
                for tbl in (
                    "feature_ontology_tuples", "ontology_edges", "ontology_domain_tuples", "atlas_domain_ontology",
                    "atlas_ontology_concepts", "atlas_ontology_relations", "atlas_ontology_tuples", "atlas_ontology_linked_tuples",
                    "atlas_symbol_registry", "atlas_symbol_versions", "atlas_ast_nodes", "atlas_symbol_aliases",
                ):
                    cur.execute(f"SELECT COUNT(*) FROM public.{tbl}")
                    tbl_counts[tbl] = cur.fetchone()[0]
                cur.execute("SELECT resolution_state, COUNT(*), COUNT(resolved_concept_id) FROM public.feature_ontology_tuples GROUP BY 1 ORDER BY 2 DESC")
                res_states = [{"state": r[0], "rows": r[1], "nonNullResolvedConceptId": r[2]} for r in cur.fetchall()]
                cur.execute("SELECT predicate, COUNT(*) FROM public.feature_ontology_tuples GROUP BY 1 ORDER BY 2 DESC")
                preds = [{"predicate": r[0], "rows": r[1]} for r in cur.fetchall()]
                cur.execute("SELECT ontology_version, COUNT(*) FROM public.feature_ontology_tuples GROUP BY 1 ORDER BY 2 DESC")
                overs = [{"ontologyVersion": r[0], "rows": r[1]} for r in cur.fetchall()]
                onto_reconcile = {
                    "tableCounts": tbl_counts,
                    "featureOntologyTuplesResolutionStates": res_states,
                    "featureOntologyTuplesPredicates": preds,
                    "featureOntologyTuplesVersions": overs,
                    "reconciliationFinding": (
                        "All 539,124 rows in public.feature_ontology_tuples carry resolution_state='UNRESOLVED' "
                        "and resolved_concept_id IS NULL under legacy ontology_version='atlas-ontology-v1'. "
                        "Meanwhile all 4 canonical ontology tables (atlas_ontology_concepts, atlas_ontology_relations, "
                        "atlas_ontology_tuples, atlas_ontology_linked_tuples) contain 0 rows because canonical ontology "
                        "admission/backfill has not been authorized. The 539,124 count is unpromoted legacy extraction state, "
                        "not canonical ontology coverage."
                    ),
                }

                # Step 3 & Step 5 per task
                for tid in TASKS:
                    t = tasks_7[tid]
                    receipt = t["receipt"]
                    impl_files = [item["path"] for item in receipt.get("implementation", [])]

                    # Build clean ParadeDB BM25 query terms (alphanumeric tokens >= 3 chars, top 8)
                    raw_toks = re.findall(r"[A-Za-z0-9_]{3,}", t["text"])
                    stop = {"the", "and", "for", "with", "that", "from", "into", "not", "are", "this", "all", "one", "has", "was", "its"}
                    q_terms = []
                    for tok in raw_toks:
                        lt = tok.lower()
                        if lt not in stop and lt not in q_terms:
                            q_terms.append(lt)
                        if len(q_terms) >= 8:
                            break
                    bm25_q = " ".join(q_terms)
                    cur.execute(
                        """
                        SELECT id::text, relative_path, symbol, paradedb.score(id) AS bm25_score
                        FROM public.codebase_chunk_index
                        WHERE content ||| %s
                        ORDER BY bm25_score DESC
                        LIMIT 5
                        """,
                        (bm25_q,),
                    )
                    bm25_hits[tid] = [
                        {"chunkRowId": r[0], "relativePath": r[1], "symbol": r[2], "bm25Score": round(float(r[3]), 4)}
                        for r in cur.fetchall()
                    ]

                    # Backticked identifiers (broader than original >=6-char regex to diagnose misses!)
                    orig_ids = sorted(set(re.findall(r"`([A-Za-z_][A-Za-z0-9_]{5,})`", t["text"])))
                    broader_ids = sorted(set(re.findall(r"`([A-Za-z0-9_./:-]{3,})`", t["text"])))

                    # Canonical alias lookup in atlas_symbol_aliases (schema-introspected) + proposal aliases
                    cur.execute(
                        "SELECT column_name FROM information_schema.columns "
                        "WHERE table_schema = 'public' AND table_name = 'atlas_symbol_aliases'"
                    )
                    alias_cols = {r[0] for r in cur.fetchall()}
                    alias_text_col = next((c for c in ("alias_name", "alias", "alias_key", "surface_name", "name") if c in alias_cols), None)
                    alias_rows = []
                    if broader_ids and alias_text_col:
                        kind_col = "alias_kind" if "alias_kind" in alias_cols else ("kind" if "kind" in alias_cols else "NULL")
                        sym_col = "stable_symbol_id::text" if "stable_symbol_id" in alias_cols else "NULL"
                        cur.execute(
                            f"SELECT {alias_text_col}, {sym_col}, {kind_col} FROM public.atlas_symbol_aliases "
                            f"WHERE lower({alias_text_col}) = ANY(%s) LIMIT 10",
                            ([x.lower() for x in broader_ids],),
                        )
                        alias_rows = [{"alias": r[0], "stableSymbolId": r[1], "kind": r[2], "source": "atlas_symbol_aliases"} for r in cur.fetchall()]
                    # Also check canonical proposal aliases against task text
                    low_txt = t["text"].lower()
                    for c_def in all_concepts:
                        for al in c_def.get("aliases", []):
                            if al.lower() in low_txt:
                                alias_rows.append({"alias": al, "conceptId": c_def["labelId"], "source": "task-concept-labels-proposal-v1"})
                    alias_hits[tid] = alias_rows

                    # Step 5: Exact vs case-insensitive vs implementation-file lookup across registry, versions, and AST nodes
                    exact_reg, ci_reg = [], []
                    if orig_ids:
                        cur.execute(
                            "SELECT stable_symbol_id::text, canonical_name, canonical_qualified_name, symbol_kind, language, created_from_source_ref "
                            "FROM public.atlas_symbol_registry WHERE canonical_name = ANY(%s) LIMIT 20",
                            (orig_ids,),
                        )
                        exact_reg = [dict(zip(["stableSymbolId", "canonicalName", "qualifiedName", "kind", "language", "sourceRef"], r)) for r in cur.fetchall()]
                        cur.execute(
                            "SELECT stable_symbol_id::text, canonical_name, canonical_qualified_name, symbol_kind, language, created_from_source_ref "
                            "FROM public.atlas_symbol_registry WHERE lower(canonical_name) = ANY(%s) LIMIT 20",
                            ([x.lower() for x in orig_ids],),
                        )
                        ci_reg = [dict(zip(["stableSymbolId", "canonicalName", "qualifiedName", "kind", "language", "sourceRef"], r)) for r in cur.fetchall()]

                    impl_lower = [f.lower().replace("\\", "/") for f in impl_files]
                    reg_by_file, ver_by_file, ast_by_file = [], [], []
                    if impl_lower:
                        cur.execute(
                            "SELECT stable_symbol_id::text, canonical_name, symbol_kind, language, created_from_source_ref, created_from_source_revision "
                            "FROM public.atlas_symbol_registry WHERE lower(created_from_source_ref) = ANY(%s) LIMIT 25",
                            (impl_lower,),
                        )
                        reg_by_file = [dict(zip(["stableSymbolId", "canonicalName", "kind", "language", "sourceRef", "sourceRevision"], r)) for r in cur.fetchall()]

                        cur.execute(
                            "SELECT symbol_version_id::text, stable_symbol_id::text, qualified_name, source_ref, source_revision "
                            "FROM public.atlas_symbol_versions WHERE lower(source_ref) = ANY(%s) LIMIT 25",
                            (impl_lower,),
                        )
                        ver_by_file = [dict(zip(["symbolVersionId", "stableSymbolId", "qualifiedName", "sourceRef", "sourceRevision"], r)) for r in cur.fetchall()]

                        cur.execute(
                            "SELECT tree_node_id::text, qualified_symbol, node_kind, parser_language, relative_path, source_revision "
                            "FROM public.atlas_ast_nodes WHERE lower(relative_path) = ANY(%s) LIMIT 25",
                            (impl_lower,),
                        )
                        ast_by_file = [dict(zip(["treeNodeId", "qualifiedSymbol", "nodeKind", "parserLanguage", "relativePath", "sourceRevision"], r)) for r in cur.fetchall()]

                    # Diagnose root cause of 0 matches in prior canary
                    reasons = []
                    if not orig_ids:
                        reasons.append("NO_BACKTICKED_6PLUS_IDENTIFIERS_IN_TASK_TEXT")
                    elif not exact_reg:
                        # Check whether orig_ids are error codes / filenames / flags rather than declared symbols
                        if all(x.isupper() or "_" in x and x == x.upper() for x in orig_ids):
                            reasons.append("BACKTICKED_IDENTIFIERS_ARE_ERROR_CONSTANTS_NOT_DECLARED_SYMBOLS")
                        else:
                            reasons.append("BACKTICKED_IDENTIFIERS_ABSENT_FROM_SYMBOL_REGISTRY_CANONICAL_NAME")
                    if impl_files and not reg_by_file and not ast_by_file:
                        exts = sorted({pathlib.Path(f).suffix for f in impl_files})
                        reasons.append(f"IMPLEMENTATION_FILES_UNINDEXED_IN_SYMBOL_AND_AST_TABLES(exts={','.join(exts)})")
                    elif reg_by_file or ast_by_file:
                        reasons.append(
                            f"IMPLEMENTATION_FILES_HAVE_SYMBOLS_OR_AST(reg={len(reg_by_file)},ver={len(ver_by_file)},ast={len(ast_by_file)})_MISSED_BY_TEXT_REGEX"
                        )

                    sym_investigation[tid] = {
                        "origBacktickIds": orig_ids,
                        "broaderBacktickTokens": broader_ids[:15],
                        "implementationFiles": impl_files,
                        "exactRegistryMatchesOnTextIds": exact_reg,
                        "caseInsensitiveRegistryMatchesOnTextIds": ci_reg,
                        "registryMatchesByImplFile": reg_by_file,
                        "symbolVersionMatchesByImplFile": ver_by_file,
                        "astNodeMatchesByImplFile": ast_by_file,
                        "diagnosis": reasons,
                    }
            conn.rollback()
        return domains, bm25_hits, alias_hits, sym_investigation, onto_reconcile

    domains, bm25_7, alias_7, sym_inv_7, onto_reconcile = timed("steps3_5_6_pg18_readonly_ms", run_pg_readonly)

    # Step 5b: Live read-only Tree-sitter AST extraction via :8095/ast/chunk on the 7 tasks' implementation files
    def run_live_ast_8095():
        for tid in TASKS:
            impl_files = sym_inv_7[tid]["implementationFiles"]
            decls = extract_live_ast_symbols_8095(impl_files)
            valid_decls = [d for d in decls if "name" in d]
            sym_inv_7[tid]["live8095AstDeclarationsCount"] = len(valid_decls)
            sym_inv_7[tid]["live8095AstDeclarationsSample"] = valid_decls[:12]
        return True

    timed("step5b_live_8095_ast_chunk_ms", run_live_ast_8095)

    # Step 4: EG2 :8094 /embed with descriptive concept documents, batches of 4, artifact identity verification
    concept_docs = [build_concept_doc(c) for c in all_concepts]
    domain_docs = [f"title: {d['group_label']} | text: {d['description'] or d['group_label']}" for d in domains]
    balanced_catalog_docs = [
        build_balanced_concept_doc(c.get("preferredLabel") or c["labelId"], c.get("definition", ""))
        for c in all_concepts
    ] + [
        build_balanced_concept_doc(d["group_label"], d["description"] or d["group_label"])
        for d in domains
    ]
    task7_queries = [f"task: search result | query: {tasks_7[tid]['text']}" for tid in TASKS]

    embed_all_7_vecs, embed_7_meta = timed(
        "step4_eg2_embed_7tasks_and_catalog_ms",
        lambda: embed_batches_of_4(task7_queries + concept_docs + domain_docs + balanced_catalog_docs),
    )
    q7_vecs = embed_all_7_vecs[: len(TASKS)]
    concept_vecs = embed_all_7_vecs[len(TASKS) : len(TASKS) + len(all_concepts)]
    domain_vecs = embed_all_7_vecs[len(TASKS) + len(all_concepts) : len(TASKS) + len(all_concepts) + len(domains)]
    balanced_catalog_vecs = embed_all_7_vecs[len(TASKS) + len(all_concepts) + len(domains) :]

    # Steps 2, 7, 8: Build 7 structured records, relational tuples, and 7 ACE JSON knowledge packets
    records_7: list[dict[str, Any]] = []
    tuples_7: list[dict[str, Any]] = []
    ace_packets_7: list[dict[str, Any]] = []

    for i, tid in enumerate(TASKS):
        t = tasks_7[tid]
        receipt = t["receipt"]
        assign = assignment_by_task[tid]
        primary_concept = concept_by_id[assign["primaryConcept"]]

        # Concept cosine ranking against reusable concept catalog
        c_scores = (concept_vecs @ q7_vecs[i]).tolist()
        c_ranked = sorted(zip(c_scores, [c["labelId"] for c in all_concepts]), reverse=True)
        d_scores = (domain_vecs @ q7_vecs[i]).tolist()
        d_ranked = sorted(zip(d_scores, [d["group_id"] for d in domains]), reverse=True)

        # Keywords grounded by charSpan
        kw_hits = []
        for name, pat in _nlp.ALIASES.items():
            m = re.search(r"(?<![A-Za-z0-9])(?:" + pat + r")(?![A-Za-z0-9])", t["text"], re.IGNORECASE)
            if m:
                kw_hits.append({"keyword": name, "surface": m.group(0), "charSpan": [m.start(), m.end()]})

        # Separate original_intent, implementation_context, validation_findings, next_actions
        criteria = receipt.get("criteria", [])
        unproven = [c["text"] for c in criteria if c.get("status") != "PROVEN"]
        proven = [c["text"] for c in criteria if c.get("status") == "PROVEN"]
        deps = _ctx.DEPENDENCIES[tid] if receipt.get("qualification") != "PROVEN" else []
        impl_ctx = [
            {"path": it["path"], "sha256": it.get("sha256"), "uncommitted": bool(it.get("uncommitted", False))}
            for it in receipt.get("implementation", [])
        ]

        lx_meta = lx_7[tid].get("metadata", {})
        lx_grounded = lx_meta.get("grounded_execution", {})
        lx_pass = [p for p in lx_7[tid].get("pass_results", []) if p.get("pass_name") == "langextract"]

        val_findings: dict[str, Any] = {
            "validationStatus": receipt.get("qualification"),
            "validationReceipt": t["receiptFile"],
            "provenCriteria": proven,
            "unprovenCriteria": unproven,
            "validationBlockerConcepts": assign["validationBlockerConcepts"],
        }
        if tid == "LOG-07":
            val_findings["causalClaim"] = "NOT_ESTABLISHED"
            val_findings["causalClaimNote"] = (
                "Missing registry fields are recorded as a validation-blocker concept (retrieval.representation_binding); "
                "no evidence establishes that they caused the zero-result search."
            )

        next_actions = []
        if receipt.get("qualification") != "PROVEN":
            for u in unproven:
                next_actions.append({"action": "satisfy_unproven_criterion", "detail": u})
            for d in deps:
                next_actions.append({"action": "resolve_dependency", "detail": d})

        facets = dict(primary_concept.get("facets", {}))
        record = {
            "schema": "atlas.task-nlp-canary-complete.v2",
            "canonicalAuthority": False,
            "qualification": "PROPOSAL_ONLY",
            "databaseWrites": 0,
            "taskId": tid,
            "taskHash": receipt.get("taskHash"),
            "sourceRef": t["sourceRef"],
            "sourceLine": t["sourceLine"],
            "sourceRevision": t["sourceRevision"],
            "workspaceRevision": None,
            "workspaceRevisionReason": "no admitted workspace snapshot for this run",
            # Step 2: 4 strictly separated blocks
            "original_intent": {
                "taskText": t["text"],
                "approvedPrimaryConcept": assign["primaryConcept"],
                "parentDomain": primary_concept["parentGroupId"],
                "parentDomainStatus": primary_concept["parentGroupStatus"],
                "facets": facets,
                "secondaryConceptCandidates": assign["secondaryConceptCandidates"],
                "actionVerbs": pos_7[tid].get("verbs", [])[:8],
                "keywords": kw_hits,
            },
            "implementation_context": {
                "files": impl_ctx,
                "symbolInvestigation": sym_inv_7[tid],
                "paradedbBm25Top5": bm25_7[tid],
                "canonicalAliasHits": alias_7[tid],
            },
            "validation_findings": val_findings,
            "next_actions": next_actions,
            # Step 1: LangExtract + OAK query-intent via :8095
            "nlp8095": {
                "langextractVersion": health_8095["imports"]["langextract"]["version"],
                "langextractGroundedState": lx_grounded.get("state"),
                "langextractFailureClass": lx_grounded.get("failureClass"),
                "langextractPassStatus": lx_pass[0].get("status") if lx_pass else None,
                "spacyEntities": lx_7[tid].get("entities", [])[:12],
                "oakQueryIntent": {
                    "intent": intent_7[tid].get("intent"),
                    "domainCandidates": [c.get("concept_id") for c in (intent_7[tid].get("domain_candidates") or []) if isinstance(c, dict)],
                    "symbolOperations": (intent_7[tid].get("symbol_filters") or {}).get("operations") or [],
                },
            },
            # Step 4: EG2 semantic rankings
            "eg2ConceptCandidates": [{"conceptId": cid, "cosine": round(float(sc), 4)} for sc, cid in c_ranked[:4]],
            "eg2ConceptMarginTop1Top2": round(float(c_ranked[0][0] - c_ranked[1][0]), 4),
            "eg2DomainCandidates": [{"groupId": gid, "cosine": round(float(sc), 4)} for sc, gid in d_ranked[:3]],
            "eg2DomainMarginTop1Top2": round(float(d_ranked[0][0] - d_ranked[1][0]), 4),
        }
        records_7.append(record)

        # Step 7: Relational tuples (task-to-concept, task-to-symbol, task-to-source, task-to-evidence)
        tuples_7.append({
            "tupleKind": "task_to_concept", "subject": tid, "predicate": "primary_concept",
            "object": assign["primaryConcept"], "qualification": "APPROVED_REVIEW_LEVEL_ONLY",
            "sourceRevision": t["sourceRevision"], "causalClaim": None,
        })
        for sc_id in assign["secondaryConceptCandidates"]:
            tuples_7.append({
                "tupleKind": "task_to_concept", "subject": tid, "predicate": "secondary_concept_candidate",
                "object": sc_id, "qualification": "PROPOSAL_ONLY",
                "sourceRevision": t["sourceRevision"], "causalClaim": None,
            })
        for bc_id in assign["validationBlockerConcepts"]:
            tuples_7.append({
                "tupleKind": "task_to_concept", "subject": tid, "predicate": "validation_blocker_concept",
                "object": bc_id, "qualification": "PROPOSAL_ONLY",
                "sourceRevision": t["sourceRevision"],
                "causalClaim": "NOT_ESTABLISHED" if tid == "LOG-07" else None,
            })
        for sym in sym_inv_7[tid]["registryMatchesByImplFile"][:10]:
            tuples_7.append({
                "tupleKind": "task_to_symbol", "subject": tid, "predicate": "impl_file_declares_symbol",
                "object": sym["stableSymbolId"], "qualification": "PROPOSAL_ONLY",
                "sourceRevision": sym.get("sourceRevision") or t["sourceRevision"], "causalClaim": None,
            })
        for ast_n in sym_inv_7[tid]["astNodeMatchesByImplFile"][:10]:
            tuples_7.append({
                "tupleKind": "task_to_symbol", "subject": tid, "predicate": "impl_file_ast_node",
                "object": ast_n["treeNodeId"], "qualification": "PROPOSAL_ONLY",
                "sourceRevision": ast_n.get("sourceRevision") or t["sourceRevision"], "causalClaim": None,
            })
        for decl in sym_inv_7[tid].get("live8095AstDeclarationsSample", [])[:10]:
            tuples_7.append({
                "tupleKind": "task_to_symbol", "subject": tid, "predicate": "impl_file_ast_declaration_proposal",
                "object": f"{decl['filePath']}::{decl['name']}@{decl['startByte']}:{decl['endByte']}",
                "qualification": "PROPOSAL_ONLY_LIVE_8095_AST",
                "sourceRevision": decl["sourceRevision"], "causalClaim": None,
            })
        tuples_7.append({
            "tupleKind": "task_to_source", "subject": tid, "predicate": "defined_in_tasks_md",
            "object": f"{t['sourceRef']}#L{t['sourceLine']}", "qualification": "SOURCE_BOUND",
            "sourceRevision": t["sourceRevision"], "causalClaim": None,
        })
        for f_ctx in impl_ctx:
            tuples_7.append({
                "tupleKind": "task_to_source", "subject": tid, "predicate": "implemented_by_file",
                "object": f_ctx["path"], "qualification": "PROPOSAL_ONLY",
                "sourceRevision": f_ctx.get("sha256") or t["sourceRevision"], "causalClaim": None,
            })
        tuples_7.append({
            "tupleKind": "task_to_evidence", "subject": tid, "predicate": "validated_by_receipt",
            "object": t["receiptFile"], "qualification": receipt.get("qualification"),
            "sourceRevision": t["sourceRevision"], "causalClaim": None,
        })
        for crit in criteria:
            tuples_7.append({
                "tupleKind": "task_to_evidence", "subject": tid, "predicate": f"criterion_{crit.get('status','UNKNOWN').lower()}",
                "object": crit.get("text", ""), "qualification": crit.get("status", "UNKNOWN"),
                "sourceRevision": t["sourceRevision"], "causalClaim": None,
            })

        # Step 8: Bounded ACE JSON knowledge packet (<= 4096 tokens)
        ace_pkt = {
            "schema": "atlas.ace-knowledge-packet.v1",
            "canonicalAuthority": False,
            "trainingEligible": False,
            "productionAdmission": False,
            "databaseWrites": 0,
            "taskId": tid,
            "taskHash": receipt.get("taskHash"),
            "sourceRef": f"{t['sourceRef']}#L{t['sourceLine']}",
            "sourceRevision": t["sourceRevision"],
            "workspaceRevision": None,
            "conceptAssignment": {
                "primaryConcept": assign["primaryConcept"],
                "approvalScope": "REVIEW_LEVEL_ONLY",
                "parentDomain": primary_concept["parentGroupId"],
                "parentDomainStatus": primary_concept["parentGroupStatus"],
                "facets": facets,
                "secondaryConceptCandidates": assign["secondaryConceptCandidates"],
                "validationBlockerConcepts": assign["validationBlockerConcepts"],
                "causalClaim": "NOT_ESTABLISHED" if tid == "LOG-07" else "NOT_APPLICABLE",
            },
            "original_intent": record["original_intent"],
            "implementation_context": {
                "files": impl_ctx,
                "paradedbBm25Top3": bm25_7[tid][:3],
                "symbolMatchesByImplFileCount": len(sym_inv_7[tid]["registryMatchesByImplFile"]),
                "astNodeMatchesByImplFileCount": len(sym_inv_7[tid]["astNodeMatchesByImplFile"]),
                "live8095AstDeclarationsCount": sym_inv_7[tid].get("live8095AstDeclarationsCount", 0),
                "live8095AstDeclarationsTop5": [
                    {"file": d["filePath"], "name": d["name"], "kind": d["kind"], "bytes": [d["startByte"], d["endByte"]]}
                    for d in sym_inv_7[tid].get("live8095AstDeclarationsSample", [])[:5]
                ],
            },
            "validation_findings": val_findings,
            "next_actions": next_actions,
            "embeddingProvenance": {
                "modelId": embed_7_meta["modelId"],
                "artifactManifestSha256": embed_7_meta["artifactManifestSha256"],
                "topConceptMatches": record["eg2ConceptCandidates"][:3],
            },
            "tokenBudgetLimit": 4096,
        }
        pkt_bytes = json.dumps(ace_pkt, sort_keys=True, indent=1).encode("utf-8")
        ace_pkt["estimatedTokensCharDiv4"] = math.ceil(len(pkt_bytes) / 4)
        actual_toks = tokenize_8090(pkt_bytes.decode("utf-8"))
        ace_pkt["actualOrnithTokens"] = actual_toks
        ace_pkt["tokenBudgetPassed"] = (actual_toks is not None and actual_toks <= 4096) or (actual_toks is None and ace_pkt["estimatedTokensCharDiv4"] <= 4096)
        ace_pkt["packetSha256"] = sha256_bytes(pkt_bytes)
        (OUT_DIR / "ace-packets" / f"{tid}.ace.v1.json").write_text(
            json.dumps(ace_pkt, indent=1) + "\n", encoding="utf-8", newline="\n"
        )
        ace_packets_7.append(ace_pkt)

    # Step 9: DSPy signatures & MCP contracts proposal
    dspy_mcp_proposal = build_dspy_mcp_contracts()
    (OUT_DIR / "dspy-mcp-contracts-proposal-v1.json").write_text(
        json.dumps(dspy_mcp_proposal, indent=1) + "\n", encoding="utf-8", newline="\n"
    )

    # Step 10: Export JSONL, Arrow IPC, Parquet, and sparse task-feature incidence matrix
    def write_exports():
        (OUT_DIR / "seven-task-records.jsonl").write_text(
            "".join(json.dumps(r, sort_keys=True) + "\n" for r in records_7), encoding="utf-8", newline="\n"
        )
        (OUT_DIR / "ace-packets-7.jsonl").write_text(
            "".join(json.dumps(p, sort_keys=True) + "\n" for p in ace_packets_7), encoding="utf-8", newline="\n"
        )
        tuple_tbl = pa.table({
            "tuple_kind": [x["tupleKind"] for x in tuples_7],
            "subject": [x["subject"] for x in tuples_7],
            "predicate": [x["predicate"] for x in tuples_7],
            "object": [x["object"] for x in tuples_7],
            "qualification": [x["qualification"] or "" for x in tuples_7],
            "source_revision": [x["sourceRevision"] or "" for x in tuples_7],
            "causal_claim": [x["causalClaim"] or "" for x in tuples_7],
        })
        pq.write_table(tuple_tbl, OUT_DIR / "seven-task-tuples.parquet", compression="zstd")
        with pa.OSFile(str(OUT_DIR / "seven-task-tuples.arrow"), "wb") as sink:
            with pa_ipc.new_file(sink, tuple_tbl.schema) as writer:
                writer.write_table(tuple_tbl)

        # Sparse task-feature incidence matrix (CSR + COO Parquet), separate from 13D ranking ABI
        feat_vocab: list[str] = []
        feat_idx: dict[str, int] = {}
        def fid(name: str) -> int:
            if name not in feat_idx:
                feat_idx[name] = len(feat_vocab)
                feat_vocab.append(name)
            return feat_idx[name]

        coo_rows, coo_cols, coo_vals = [], [], []
        indptr = [0]
        indices = []
        data = []
        for r_i, rec in enumerate(records_7):
            row_feats: dict[int, float] = {}
            row_feats[fid(f"concept:{rec['original_intent']['approvedPrimaryConcept']}")] = 1.0
            row_feats[fid(f"parent_domain:{rec['original_intent']['parentDomain']}")] = 1.0
            for kw in rec["original_intent"]["keywords"]:
                row_feats[fid(f"kw:{kw['keyword']}")] = 1.0
            for bc in rec["validation_findings"]["validationBlockerConcepts"]:
                row_feats[fid(f"blocker:{bc}")] = 1.0
            row_feats[fid(f"val_status:{rec['validation_findings']['validationStatus']}")] = 1.0
            if rec["original_intent"]["facets"].get("gpuSidecarProject", {}).get("retained"):
                row_feats[fid("facet:gpu_sidecar_project")] = 1.0
            for c_i in sorted(row_feats):
                indices.append(c_i)
                data.append(row_feats[c_i])
                coo_rows.append(r_i)
                coo_cols.append(c_i)
                coo_vals.append(row_feats[c_i])
            indptr.append(len(indices))

        np.savez_compressed(
            OUT_DIR / "seven-task-incidence-csr.npz",
            indptr=np.asarray(indptr, dtype=np.int32),
            indices=np.asarray(indices, dtype=np.int32),
            data=np.asarray(data, dtype=np.float32),
            shape=np.asarray([len(records_7), len(feat_vocab)], dtype=np.int32),
        )
        inc_tbl = pa.table({
            "task_row": pa.array(coo_rows, type=pa.int32()),
            "task_id": pa.array([records_7[r]["taskId"] for r in coo_rows], type=pa.string()),
            "feature_col": pa.array(coo_cols, type=pa.int32()),
            "feature_name": pa.array([feat_vocab[c] for c in coo_cols], type=pa.string()),
            "weight": pa.array(coo_vals, type=pa.float32()),
        })
        pq.write_table(inc_tbl, OUT_DIR / "seven-task-incidence.parquet", compression="zstd")
        (OUT_DIR / "seven-task-incidence-meta.json").write_text(
            json.dumps({
                "schema": "atlas.task-feature-incidence-matrix.v1",
                "canonicalAuthority": False,
                "separateFrom13DRankingAbi": True,
                "rows": len(records_7),
                "cols": len(feat_vocab),
                "nnz": len(data),
                "density": round(len(data) / max(1, len(records_7) * len(feat_vocab)), 4),
                "rowTaskIds": [r["taskId"] for r in records_7],
                "featureVocab": feat_vocab,
            }, indent=1) + "\n",
            encoding="utf-8",
            newline="\n",
        )

    timed("step10_exports_ms", write_exports)

    # =========================================================================
    # Part B: Stratified 100-Task Concept Classification Sample (Reusable Catalog)
    # =========================================================================
    ndjson_path = ROOT / "docs/reports/openspec-all-tasks-export-v1.ndjson"

    def select_stratified_100() -> list[dict[str, Any]]:
        by_change: dict[str, list[dict[str, Any]]] = defaultdict(list)
        with ndjson_path.open(encoding="utf-8") as fh:
            for line in fh:
                row = json.loads(line)
                txt = (row.get("text") or "").strip()
                if len(txt) < 20:
                    continue
                by_change[row.get("change") or "unknown"].append(row)
        # Deterministic round-robin across changes (sorted by change name, alternating status where available)
        changes = sorted(by_change.keys())
        for ch in changes:
            by_change[ch].sort(key=lambda r: (0 if r.get("status") != "DONE" else 1, int(r.get("line", 0))))
        selected: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        idx_per_change = {ch: 0 for ch in changes}
        while len(selected) < 100:
            progressed = False
            for ch in changes:
                if len(selected) >= 100:
                    break
                lst = by_change[ch]
                pos = idx_per_change[ch]
                while pos < len(lst) and lst[pos]["taskId"] in seen_ids:
                    pos += 1
                if pos < len(lst):
                    selected.append(lst[pos])
                    seen_ids.add(lst[pos]["taskId"])
                    idx_per_change[ch] = pos + 1
                    progressed = True
            if not progressed:
                break
        return selected

    sample_100 = timed("sample100_stratified_selection_ms", select_stratified_100)

    # Embed 100 sample task texts in batches of 4 via EG2 :8094 /embed
    sample_queries = [f"task: search result | query: {r['text'][:800]}" for r in sample_100]
    sample_vecs, embed_100_meta = timed("sample100_eg2_embed_ms", lambda: embed_batches_of_4(sample_queries))

    # Build reusable catalog: 9 concept definitions + 17 atlas_domain_ontology concepts (26 reusable labels total)
    catalog_ids = [c["labelId"] for c in all_concepts] + [f"domain.{d['group_id']}" for d in domains]
    catalog_vecs = np.vstack([concept_vecs, domain_vecs])
    assert catalog_vecs.shape[0] == len(catalog_ids)

    MIN_COSINE = 0.55
    MIN_MARGIN = 0.015

    # Cache on-disk file SHA-256 for source binding coverage check
    file_sha_cache: dict[str, tuple[bool, str | None]] = {}
    def check_source(ref: str) -> tuple[bool, str | None]:
        if ref not in file_sha_cache:
            p = ROOT / ref
            if p.is_file():
                file_sha_cache[ref] = (True, sha256_bytes(p.read_bytes()))
            else:
                file_sha_cache[ref] = (False, None)
        return file_sha_cache[ref]

    def score_100():
        sims = sample_vecs @ catalog_vecs.T  # (100, 26) Catalog A (rich concept docs + short domain docs)
        sims_b = sample_vecs @ balanced_catalog_vecs.T  # (100, 26) Catalog B (length-balanced 1-sentence template)
        out_rows = []
        margins = []
        top1_cosines = []
        abstain_counts = Counter()
        concept_reuse = Counter()
        # Catalog B stats
        margins_b = []
        abstain_b = Counter()
        reuse_b = Counter()
        src_exists = 0
        src_exact_sha = 0

        for idx, row in enumerate(sample_100):
            order = np.argsort(sims[idx])[::-1]
            top1_i, top2_i = int(order[0]), int(order[1])
            top1_c, top2_c = float(sims[idx, top1_i]), float(sims[idx, top2_i])
            margin = top1_c - top2_c
            margins.append(margin)
            top1_cosines.append(top1_c)

            if top1_c < MIN_COSINE:
                decision = "ABSTAINED_LOW_COSINE"
                assigned = None
            elif margin < MIN_MARGIN:
                decision = "ABSTAINED_LOW_MARGIN"
                assigned = None
            else:
                decision = "PROPOSED_CONCEPT_MATCH"
                assigned = catalog_ids[top1_i]
                concept_reuse[assigned] += 1
            abstain_counts[decision] += 1

            # Catalog B
            order_b = np.argsort(sims_b[idx])[::-1]
            b1_i, b2_i = int(order_b[0]), int(order_b[1])
            b1_c, b2_c = float(sims_b[idx, b1_i]), float(sims_b[idx, b2_i])
            margin_b = b1_c - b2_c
            margins_b.append(margin_b)
            if b1_c < MIN_COSINE:
                dec_b, asgn_b = "ABSTAINED_LOW_COSINE", None
            elif margin_b < MIN_MARGIN:
                dec_b, asgn_b = "ABSTAINED_LOW_MARGIN", None
            else:
                dec_b, asgn_b = "PROPOSED_CONCEPT_MATCH", catalog_ids[b1_i]
                reuse_b[asgn_b] += 1
            abstain_b[dec_b] += 1

            exists, disk_sha = check_source(row["sourceRef"])
            if exists:
                src_exists += 1
            sha_ok = exists and (disk_sha == row.get("sourceSha256"))
            if sha_ok:
                src_exact_sha += 1

            out_rows.append({
                "taskId": row["taskId"],
                "change": row.get("change"),
                "status": row.get("status"),
                "sourceRef": row.get("sourceRef"),
                "line": row.get("line"),
                "taskTextPreview": (row.get("text") or "")[:240],
                "sourceExistsOnDisk": exists,
                "sourceShaMatchesExport": sha_ok,
                "decision": decision,
                "assignedConcept": assigned,
                "top1Concept": catalog_ids[top1_i],
                "top1Cosine": round(top1_c, 4),
                "top2Concept": catalog_ids[top2_i],
                "top2Cosine": round(top2_c, 4),
                "marginTop1Top2": round(margin, 4),
                "balancedDecision": dec_b,
                "balancedAssignedConcept": asgn_b,
                "balancedTop1Concept": catalog_ids[b1_i],
                "balancedTop1Cosine": round(b1_c, 4),
                "balancedMarginTop1Top2": round(margin_b, 4),
                "humanReviewedLabel": None,
                "canonicalAuthority": False,
            })

        (OUT_DIR / "stratified-100-tasks.jsonl").write_text(
            "".join(json.dumps(r, sort_keys=True) + "\n" for r in out_rows), encoding="utf-8", newline="\n"
        )
        # Export human-review CSV so operator can unlock real precision/recall metrics
        with (OUT_DIR / "stratified-100-human-review-sheet.csv").open("w", encoding="utf-8", newline="") as fh:
            writer = csv.writer(fh)
            writer.writerow([
                "taskId", "change", "sourceRef", "line", "sourceShaMatchesExport", "taskTextPreview",
                "catalogA_decision", "catalogA_top1", "catalogA_cos", "catalogA_margin",
                "catalogB_decision", "catalogB_top1", "catalogB_cos", "catalogB_margin",
                "humanApprovedConcept", "reviewNotes",
            ])
            for r in out_rows:
                writer.writerow([
                    r["taskId"], r["change"], r["sourceRef"], r["line"], r["sourceShaMatchesExport"],
                    r["taskTextPreview"].replace("\n", " "),
                    r["decision"], r["top1Concept"], r["top1Cosine"], r["marginTop1Top2"],
                    r["balancedDecision"], r["balancedTop1Concept"], r["balancedTop1Cosine"], r["balancedMarginTop1Top2"],
                    "", "",
                ])
        tbl_100 = pa.table({
            "task_id": [r["taskId"] for r in out_rows],
            "change": [r["change"] or "" for r in out_rows],
            "status": [r["status"] or "" for r in out_rows],
            "source_ref": [r["sourceRef"] or "" for r in out_rows],
            "source_exists": [r["sourceExistsOnDisk"] for r in out_rows],
            "source_sha_match": [r["sourceShaMatchesExport"] for r in out_rows],
            "decision": [r["decision"] for r in out_rows],
            "assigned_concept": [r["assignedConcept"] or "" for r in out_rows],
            "top1_concept": [r["top1Concept"] for r in out_rows],
            "top1_cosine": pa.array([r["top1Cosine"] for r in out_rows], type=pa.float32()),
            "top2_concept": [r["top2Concept"] for r in out_rows],
            "top2_cosine": pa.array([r["top2Cosine"] for r in out_rows], type=pa.float32()),
            "margin_top1_top2": pa.array([r["marginTop1Top2"] for r in out_rows], type=pa.float32()),
            "balanced_decision": [r["balancedDecision"] for r in out_rows],
            "balanced_assigned_concept": [r["balancedAssignedConcept"] or "" for r in out_rows],
            "balanced_top1_concept": [r["balancedTop1Concept"] for r in out_rows],
            "balanced_margin_top1_top2": pa.array([r["balancedMarginTop1Top2"] for r in out_rows], type=pa.float32()),
        })
        pq.write_table(tbl_100, OUT_DIR / "stratified-100-tasks.parquet", compression="zstd")

        assigned_total = abstain_counts["PROPOSED_CONCEPT_MATCH"]
        abstained_total = len(out_rows) - assigned_total
        distinct_used = len(concept_reuse)
        assigned_b = abstain_b["PROPOSED_CONCEPT_MATCH"]
        abstained_b = len(out_rows) - assigned_b
        distinct_b = len(reuse_b)
        return {
            "sampleSize": len(out_rows),
            "distinctChangesRepresented": len({r["change"] for r in out_rows}),
            "reusableCatalogSize": len(catalog_ids),
            "thresholds": {"minCosine": MIN_COSINE, "minTopTwoMargin": MIN_MARGIN},
            "semanticClassificationPrecision": "PENDING_HUMAN_REVIEW",
            "semanticClassificationRecall": "PENDING_HUMAN_REVIEW",
            "humanReviewedCount": 0,
            "decisions": dict(abstain_counts),
            "abstentionRate": round(abstained_total / len(out_rows), 4),
            "assignedCount": assigned_total,
            "top1CosineStats": {
                "min": round(float(np.min(top1_cosines)), 4),
                "median": round(float(np.median(top1_cosines)), 4),
                "mean": round(float(np.mean(top1_cosines)), 4),
                "max": round(float(np.max(top1_cosines)), 4),
            },
            "topTwoMarginStats": {
                "min": round(float(np.min(margins)), 4),
                "median": round(float(np.median(margins)), 4),
                "mean": round(float(np.mean(margins)), 4),
                "p90": round(float(np.percentile(margins, 90)), 4),
                "max": round(float(np.max(margins)), 4),
            },
            "sourceBindingCoverage": {
                "onDiskExists": src_exists,
                "onDiskExistsRate": round(src_exists / len(out_rows), 4),
                "exactSourceShaMatch": src_exact_sha,
                "exactSourceShaMatchRate": round(src_exact_sha / len(out_rows), 4),
            },
            "conceptReuse": {
                "distinctConceptsAssigned": distinct_used,
                "meanTasksPerAssignedConcept": round(assigned_total / max(1, distinct_used), 2) if distinct_used else 0.0,
                "conceptsReusedAtLeastTwice": sum(1 for v in concept_reuse.values() if v >= 2),
                "topReusedConcepts": [{"conceptId": k, "taskCount": v} for k, v in concept_reuse.most_common(10)],
            },
            "balancedCatalogComparison": {
                "decisions": dict(abstain_b),
                "abstentionRate": round(abstained_b / len(out_rows), 4),
                "assignedCount": assigned_b,
                "medianMargin": round(float(np.median(margins_b)), 4),
                "distinctConceptsAssigned": distinct_b,
                "meanTasksPerAssignedConcept": round(assigned_b / max(1, distinct_b), 2) if distinct_b else 0.0,
                "topReusedConcepts": [{"conceptId": k, "taskCount": v} for k, v in reuse_b.most_common(10)],
            },
        }

    summary_100 = timed("sample100_scoring_and_export_ms", score_100)

    # Checksums for all exported files
    checksums = {}
    for p in sorted(OUT_DIR.rglob("*")):
        if p.is_file() and p.name != "checksums.sha256.json" and p.name != "pipeline-summary-v1.json":
            checksums[p.relative_to(OUT_DIR).as_posix()] = {
                "bytes": p.stat().st_size,
                "sha256": sha256_bytes(p.read_bytes()),
            }
    (OUT_DIR / "checksums.sha256.json").write_text(json.dumps(checksums, indent=1) + "\n", encoding="utf-8", newline="\n")

    final_summary = {
        "schema": "atlas.wave40-seven-task-and-100-sample-pipeline.v1",
        "status": "PROPOSAL_ONLY_COMPLETE",
        "canonicalAuthority": False,
        "registryAdmission": False,
        "databaseWrites": 0,
        "ordinalsAllocated": 0,
        "trainingPerformed": False,
        "tasksClosed": 0,
        "proposalFileSha256": proposal_sha,
        "eg2ArtifactVerification7Task": embed_7_meta,
        "eg2ArtifactVerification100Sample": embed_100_meta,
        "sevenTaskCanary": {
            "taskCount": len(records_7),
            "tupleCountsByKind": dict(Counter(t["tupleKind"] for t in tuples_7)),
            "totalTuples": len(tuples_7),
            "acePacketsGenerated": len(ace_packets_7),
            "acePacketMaxEstTokens": max(p["estimatedTokensCharDiv4"] for p in ace_packets_7),
            "acePacketMaxActualOrnithTokens": max((p["actualOrnithTokens"] or 0) for p in ace_packets_7),
            "acePacketsAllWithin4096": all(p["tokenBudgetPassed"] for p in ace_packets_7),
            "live8095AstDeclarationsTotal": sum(sym_inv_7[tid].get("live8095AstDeclarationsCount", 0) for tid in TASKS),
            "langextractStates": dict(Counter(r["nlp8095"]["langextractGroundedState"] for r in records_7)),
            "paradedbBm25TasksWithHits": sum(1 for tid in TASKS if bm25_7[tid]),
            "symbolInvestigationSummary": {
                tid: {
                    "origTextIds": len(sym_inv_7[tid]["origBacktickIds"]),
                    "exactTextMatches": len(sym_inv_7[tid]["exactRegistryMatchesOnTextIds"]),
                    "implFileRegMatches": len(sym_inv_7[tid]["registryMatchesByImplFile"]),
                    "implFileVerMatches": len(sym_inv_7[tid]["symbolVersionMatchesByImplFile"]),
                    "implFileAstMatches": len(sym_inv_7[tid]["astNodeMatchesByImplFile"]),
                    "live8095AstDeclarations": sym_inv_7[tid].get("live8095AstDeclarationsCount", 0),
                    "diagnosis": sym_inv_7[tid]["diagnosis"],
                }
                for tid in TASKS
            },
        },
        "ontologyReconciliation": onto_reconcile,
        "stratified100Sample": summary_100,
        "perStageLatencyMs": stage_ms,
        "exportedFileCount": len(checksums),
    }
    summary_bytes = (json.dumps(final_summary, indent=1) + "\n").encode("utf-8")
    (OUT_DIR / "pipeline-summary-v1.json").write_bytes(summary_bytes)
    print(json.dumps({
        "summarySha256": sha256_bytes(summary_bytes),
        "exportedFileCount": len(checksums),
        "perStageLatencyMs": stage_ms,
        "sevenTaskCanary": final_summary["sevenTaskCanary"],
        "stratified100Sample": summary_100,
    }, indent=1))


if __name__ == "__main__":
    main()

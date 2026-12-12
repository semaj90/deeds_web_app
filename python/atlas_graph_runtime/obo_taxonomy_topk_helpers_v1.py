"""OBO :8095 taxonomy, keyword mapping, language nuances, Top-K recommendations,
RLM/DSPy prompt alignment, and unsupervised cluster hint helpers (v1).

Strictly PROPOSAL_ONLY (`canonicalAuthority=False`, `derivedOnly=True`). Never mutates
PG18, Qdrant, or Neo4j. Consumes `.okf/ontologies/atlas-domain-and-language-terms-v1.obo`.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from hashlib import sha256
import json
import math
from pathlib import Path
import re
from typing import Any, Mapping, Sequence

import numpy as np
try:
    from .okf_source_identity_v1 import workspace_source_ref_v1
except ImportError:  # script-style imports used by the existing sidecar
    from okf_source_identity_v1 import workspace_source_ref_v1


@dataclass(frozen=True)
class OboTermV1:
    id: str
    name: str
    is_a: tuple[str, ...] = ()
    relationships: tuple[tuple[str, str], ...] = ()
    synonyms: tuple[str, ...] = ()


LANGUAGE_NUANCES_V1: dict[str, dict[str, Any]] = {
    "typescript": {
        "obo_id": "ATLASLANG:typescript",
        "extensions": (".ts", ".mts"),
        "markers": ("interface ", "type ", "zod", "export async function", "SearchRuntime"),
        "nuance": "Strict ESM/TS contracts, Zod payload validation, and .js/.ts server import discipline.",
    },
    "svelte": {
        "obo_id": "ATLASLANG:svelte",
        "extensions": (".svelte",),
        "markers": ("$state", "$derived", "$props", "onclick", "{#snippet"),
        "nuance": "Svelte 5 runes-only reactivity ($state/$derived/$props) and Bits UI child snippets.",
    },
    "python": {
        "obo_id": "ATLASLANG:python",
        "extensions": (".py",),
        "markers": ("def ", "class ", "torch", "nn.Module", "pytest"),
        "nuance": "Type-annotated Python 3.13 ML/sidecar kernels with explicit CPU/CUDA parity guards.",
    },
    "go": {
        "obo_id": "ATLASLANG:go",
        "extensions": (".go",),
        "markers": ("func ", "package ", "http.Handler", "qdrant", "pgx"),
        "nuance": "Read-only Go retrieval executors returning revision/identity metadata without owning RRF.",
    },
    "sql": {
        "obo_id": "ATLASLANG:sql",
        "extensions": (".sql",),
        "markers": ("SELECT ", "ALTER TABLE", "PRIMARY KEY", "halfvec", "hnsw"),
        "nuance": "PostgreSQL 18 canonical schema/migration DDL with single-transaction and lock_timeout guards.",
    },
    "cuda_cpp": {
        "obo_id": "ATLASLANG:cuda_cpp",
        "extensions": (".cu", ".cc", ".cpp", ".h"),
        "markers": ("__global__", "__m256", "napi_value", "__cpuid", "_xgetbv"),
        "nuance": "Baseline /O2 + per-file /arch:AVX2 runtime dispatch and CUDA SM 8.6 native kernels.",
    },
}


def parse_obo_terms_v1(obo_path: str | Path) -> dict[str, OboTermV1]:
    """Parse [Term] stanzas from an OBO 1.2 file into a keyed lookup map."""
    return parse_obo_text_v1(Path(obo_path).read_text(encoding="utf-8"))


def parse_obo_text_v1(text: str) -> dict[str, OboTermV1]:
    """Parse the exact ontology text whose bytes were independently hashed."""
    terms: dict[str, OboTermV1] = {}
    in_term = False
    cur_id = ""
    cur_name = ""
    cur_is_a: list[str] = []
    cur_rels: list[tuple[str, str]] = []
    cur_syns: list[str] = []

    def flush() -> None:
        if in_term and cur_id:
            terms[cur_id] = OboTermV1(
                id=cur_id,
                name=cur_name or cur_id,
                is_a=tuple(cur_is_a),
                relationships=tuple(cur_rels),
                synonyms=tuple(cur_syns),
            )

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("!"):
            continue
        if line == "[Term]":
            flush()
            in_term = True
            cur_id, cur_name = "", ""
            cur_is_a, cur_rels, cur_syns = [], [], []
            continue
        if line.startswith("[") and line.endswith("]"):
            flush()
            in_term = False
            continue
        if not in_term or ":" not in line:
            continue
        key, val = line.split(":", 1)
        key = key.strip()
        val = val.split("!", 1)[0].strip()
        if key == "id":
            cur_id = val
        elif key == "name":
            cur_name = val
        elif key == "is_a":
            cur_is_a.append(val.split()[0])
        elif key == "relationship":
            parts = val.split()
            if len(parts) >= 2:
                cur_rels.append((parts[0], parts[1]))
        elif key == "synonym":
            m = re.search(r'"([^"]+)"', val)
            if m:
                cur_syns.append(m.group(1))
    flush()
    return terms


def build_obo_term_source_evidence_v1(
    obo_path: str | Path,
    *,
    repo_root: str | Path | None = None,
    max_term_bytes: int = 65536,
) -> dict[str, Any]:
    """Bind existing parsed OBO terms to exact source-byte stanza spans.

    This is a proposal/readback adapter around `parse_obo_terms_v1`; it does not
    admit ontology IDs, merge proposal vocabularies, or write a graph/store.
    """
    path = Path(obo_path)
    if not isinstance(max_term_bytes, int) or max_term_bytes < 256 or max_term_bytes > 1048576:
        raise ValueError("OBO_TERM_SPAN_LIMIT_INVALID")
    if repo_root is None:
        source_ref = path.as_posix()
    else:
        repo = Path(repo_root).resolve()
        okf_root = repo / ".okf"
        if okf_root.is_dir():
            try:
                source_ref = workspace_source_ref_v1(path, source_root=okf_root)
            except ValueError:
                try:
                    path.absolute().relative_to(okf_root.absolute())
                except ValueError:
                    source_ref = path.resolve().relative_to(repo).as_posix()
                else:
                    raise
        else:
            source_ref = path.resolve().relative_to(repo).as_posix()

    raw = path.read_bytes()
    raw.decode("utf-8", errors="strict")
    terms = parse_obo_terms_v1(path)

    source_revision = "sha256:" + sha256(raw).hexdigest()
    evidence: list[dict[str, Any]] = []
    seen: set[str] = set()
    start: int | None = None
    term_id: str | None = None
    offset = 0

    def flush(end: int) -> None:
        nonlocal start, term_id
        if start is None:
            return
        stanza = raw[start:end]
        if term_id:
            if term_id in seen:
                raise ValueError("OBO_DUPLICATE_TERM_ID")
            if term_id not in terms:
                raise ValueError("OBO_TERM_SOURCE_PARSE_MISMATCH")
            seen.add(term_id)
            if not stanza or len(stanza) > max_term_bytes:
                raise ValueError("OBO_TERM_SPAN_LIMIT_EXCEEDED")
            decoded = stanza.decode("utf-8", errors="strict")
            if f"id: {term_id}" not in decoded:
                raise ValueError("OBO_TERM_ID_NOT_IN_SOURCE_SPAN")
            row = terms[term_id]
            evidence.append({
                "schema": "atlas.okf-obo-term-source-evidence.v1",
                "sourceRef": source_ref,
                "sourceRevision": source_revision,
                "sourceByteLength": len(raw),
                "ontologyRevision": source_revision,
                "ontologyId": term_id,
                "termLabel": row.name,
                "startByte": start,
                "endByte": end,
                "byteLength": len(stanza),
                "spanSha256": "sha256:" + sha256(stanza).hexdigest(),
                "sourceText": decoded,
                "status": "PROPOSED",
                "authority": "PROPOSAL_ONLY",
                "canonicalAuthority": False,
            })
        start = None
        term_id = None

    for line in raw.splitlines(keepends=True):
        stripped = line.strip()
        if stripped.startswith(b"[") and stripped.endswith(b"]"):
            flush(offset)
            if stripped == b"[Term]":
                start = offset
            offset += len(line)
            continue
        if start is not None and stripped.startswith(b"id:"):
            try:
                term_id = stripped[3:].strip().decode("utf-8", errors="strict")
            except UnicodeDecodeError as exc:
                raise ValueError("OBO_TERM_ID_INVALID_UTF8") from exc
        offset += len(line)
    flush(len(raw))
    if seen != set(terms):
        raise ValueError("OBO_TERM_SOURCE_COVERAGE_MISMATCH")
    return {
        "schema": "atlas.okf-obo-term-source-evidence-batch.v1",
        "sourceRef": source_ref,
        "sourceRevision": source_revision,
        "ontologyRevision": source_revision,
        "termCount": len(evidence),
        "terms": evidence,
        "canonicalAuthority": False,
        "writesPerformed": False,
        "note": "Exact local OBO term spans for review; ontology IDs remain proposals until existing OAK/ontology admission approves them.",
    }


def detect_language_nuances_v1(relative_path: str, content: str) -> dict[str, Any]:
    """Detect language profile, OBO language term ID, and syntax nuance hints."""
    rel = relative_path.lower()
    matched_lang = "unknown"
    matched_meta: dict[str, Any] | None = None
    for lang, meta in LANGUAGE_NUANCES_V1.items():
        if rel.endswith(meta["extensions"]):
            matched_lang = lang
            matched_meta = meta
            break
    if matched_meta is None:
        for lang, meta in LANGUAGE_NUANCES_V1.items():
            if any(marker in content for marker in meta["markers"]):
                matched_lang = lang
                matched_meta = meta
                break
    markers_hit = [m for m in (matched_meta["markers"] if matched_meta else ()) if m in content]
    return {
        "language": matched_lang,
        "oboTermId": matched_meta["obo_id"] if matched_meta else None,
        "markersHit": markers_hit,
        "nuance": matched_meta["nuance"] if matched_meta else "Generic source artifact.",
        "canonicalAuthority": False,
    }


def map_keywords_and_relations_v1(
    text: str,
    relative_path: str,
    obo_terms: Mapping[str, OboTermV1],
) -> dict[str, Any]:
    """Map keywords and language nuances to OBO term IDs and 1-hop relations (PROPOSAL_ONLY)."""
    lowered = f"{relative_path}\n{text}".lower()
    matched_ids: list[str] = []
    relations: list[dict[str, str]] = []

    nuance = detect_language_nuances_v1(relative_path, text)
    if nuance["oboTermId"] and nuance["oboTermId"] in obo_terms:
        matched_ids.append(nuance["oboTermId"])

    for term_id, term in obo_terms.items():
        candidates = [term.name.lower(), * (s.lower() for s in term.synonyms)]
        short_id = term_id.split(":", 1)[-1].replace("_", " ").lower()
        candidates.append(short_id)
        if any(len(c) >= 3 and re.search(rf"\b{re.escape(c)}\b", lowered) for c in candidates):
            if term_id not in matched_ids:
                matched_ids.append(term_id)

    for tid in matched_ids:
        term = obo_terms.get(tid)
        if not term:
            continue
        for parent in term.is_a:
            relations.append({"subject": tid, "predicate": "is_a", "object": parent})
        for pred, obj in term.relationships:
            relations.append({"subject": tid, "predicate": pred, "object": obj})

    return {
        "schema": "atlas.obo-taxonomy-proposal.v1",
        "languageNuance": nuance,
        "matchedTermIds": matched_ids,
        "relations": relations,
        "canonicalAuthority": False,
        "advisoryOnly": True,
    }


def rank_recommendation_topk_v1(
    query: str,
    candidates: Sequence[Mapping[str, Any]],
    obo_terms: Mapping[str, OboTermV1],
    *,
    k: int = 5,
) -> list[dict[str, Any]]:
    """Deterministic Top-K recommendation scorer combining cosine + OBO overlap + language nuance."""
    if k <= 0:
        raise ValueError("TOP_K_MUST_BE_POSITIVE")
    q_map = map_keywords_and_relations_v1(query, "", obo_terms)
    q_terms = set(q_map["matchedTermIds"])
    q_tokens = set(re.findall(r"[a-z0-9_]{3,}", query.lower()))

    scored: list[dict[str, Any]] = []
    for idx, cand in enumerate(candidates):
        rel_path = str(cand.get("relative_path") or cand.get("source_ref") or "")
        content = str(cand.get("content") or "")
        raw_score = cand.get("cosine")
        if raw_score is None:
            raw_score = cand.get("score", 0.0)
        base_score = float(raw_score)
        if not math.isfinite(base_score):
            raise ValueError("CANDIDATE_SCORE_MUST_BE_FINITE")
        c_map = map_keywords_and_relations_v1(content, rel_path, obo_terms)
        c_terms = set(c_map["matchedTermIds"])
        obo_overlap = len(q_terms & c_terms) / max(1, len(q_terms)) if q_terms else 0.0
        c_tokens = set(re.findall(r"[a-z0-9_]{3,}", f"{rel_path} {content}".lower()))
        lex_overlap = len(q_tokens & c_tokens) / max(1, len(q_tokens)) if q_tokens else 0.0
        combined = 0.65 * base_score + 0.20 * obo_overlap + 0.15 * lex_overlap
        scored.append({
            "id": str(cand.get("id") or idx),
            "sourceRef": rel_path,
            "combinedScore": round(combined, 6),
            "cosineScore": round(base_score, 6),
            "oboOverlap": round(obo_overlap, 6),
            "lexicalOverlap": round(lex_overlap, 6),
            "languageNuance": c_map["languageNuance"],
            "matchedTermIds": c_map["matchedTermIds"],
            "relations": c_map["relations"],
            "canonicalAuthority": False,
        })
    scored.sort(key=lambda item: (-item["combinedScore"], item["id"]))
    return scored[:k]


def map_obo_topic_domains_v1(
    query: str,
    obo_terms: Mapping[str, OboTermV1],
    canonical_domains: Sequence[str],
) -> dict[str, Any]:
    """Map a topic query to canonical domains via ATLASDOM:<domain>[.sub] terms (PROPOSAL_ONLY).

    Exact match only: a term id's first segment must equal a caller-supplied canonical domain.
    The caller owns the domain list (TypeScript `CANONICAL_DOMAINS` in domain-taxonomy.ts),
    so no second copy of the list lives here. No aliases, no fuzzy matching.
    """
    canonical = set(canonical_domains)
    matched = map_keywords_and_relations_v1(query, "", obo_terms)["matchedTermIds"]
    domains: set[str] = set()
    unresolved: list[str] = []
    for term_id in matched:
        if not term_id.startswith("ATLASDOM:"):
            continue
        head = term_id.split(":", 1)[1].split(".", 1)[0]
        if head in canonical:
            domains.add(head)
        else:
            unresolved.append(term_id)
    return {
        "schema": "atlas.obo-topic-domain-proposal.v1",
        "domains": sorted(domains),
        "unresolvedTermIds": sorted(unresolved),
        "matchedTermIds": matched,
        "canonicalAuthority": False,
        "advisoryOnly": True,
    }


def build_rlm_dspy_recommendation_prompt_v1(
    query: str,
    topk_candidates: Sequence[Mapping[str, Any]],
    *,
    max_tokens: int = 256,
) -> dict[str, Any]:
    """Build a bounded RLM/DSPy-aligned recommendation prompt packet from Top-K candidates."""
    cards = [
        {
            "sourceRef": c["sourceRef"],
            "score": c["combinedScore"],
            "language": c.get("languageNuance", {}).get("language"),
            "nuance": c.get("languageNuance", {}).get("nuance"),
            "oboTerms": c.get("matchedTermIds", [])[:6],
        }
        for c in topk_candidates
    ]
    payload = {
        "schema": "atlas.rlm-dspy-recommendation-prompt.v1",
        "dspySignature": "query, context_cards, citation_contract -> cited_recommendation",
        "query": query.strip(),
        "contextCards": cards,
        "citationContract": "Cite only sourceRef paths present in contextCards; never invent symbols.",
        "maxTokens": int(max_tokens),
        "canonicalAuthority": False,
        "rawHitsPassedToLlm": False,
    }
    payload["manifestSha256"] = "sha256:" + sha256(json.dumps(payload, sort_keys=True).encode("utf-8")).hexdigest()
    return payload


def build_unsupervised_cluster_hint_v1(
    vectors: np.ndarray,
    *,
    k: int = 4,
    iters: int = 12,
    seed: int = 0xA71A5,
) -> dict[str, Any]:
    """Spherical KMeans candidate cluster hints (non-promotional routing/grouping only)."""
    arr = np.ascontiguousarray(vectors, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[0] == 0 or not np.isfinite(arr).all():
        raise ValueError("CLUSTER_INPUT_INVALID")
    n, d = arr.shape
    k_eff = max(1, min(int(k), n))
    norms = np.linalg.norm(arr, axis=1, keepdims=True)
    x = arr / np.where(norms > 1e-12, norms, 1.0)

    rng = np.random.default_rng(seed)
    init_idx = rng.choice(n, size=k_eff, replace=False)
    centroids = x[init_idx].copy()

    assignments = np.zeros(n, dtype=np.int32)
    for _ in range(max(1, iters)):
        sims = x @ centroids.T
        new_assign = np.argmax(sims, axis=1).astype(np.int32)
        if np.array_equal(new_assign, assignments) and _ > 0:
            break
        assignments = new_assign
        for c in range(k_eff):
            members = x[assignments == c]
            if len(members) > 0:
                mean = members.mean(axis=0)
                mn = float(np.linalg.norm(mean))
                centroids[c] = mean / (mn if mn > 1e-12 else 1.0)

    return {
        "schema": "atlas.unsupervised-spherical-kmeans-hint.v1",
        "k": k_eff,
        "dim": d,
        "assignments": assignments.tolist(),
        "centroidsShape": [k_eff, d],
        "canonicalAuthority": False,
        "derivedOnly": True,
    }

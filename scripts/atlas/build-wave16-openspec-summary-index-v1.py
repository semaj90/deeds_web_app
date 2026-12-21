#!/usr/bin/env python3
"""Build the Tier-1 derived 5-view OpenSpec task summary index (CPU only, read-only sources).

Outputs ONLY to .tmp/atlas/wave16-openspec-summary-index-v1/ (zero writes to repo-analysis/,
Postgres, Qdrant, Valkey, or EG2). Marks every artifact PROPOSAL_ONLY and canonicalAuthority=false.

Views:
  1. dense_search_ready.ndjson       — 7,788 EXTRACTIVE + 100 separate ORNITH summaries (embedding-ready)
  2. tfidf_csr_nibble_q4.npz         — TF-IDF CSR + packed 4-bit unsigned nibble weights (2/byte)
     task_summary_sample_64x8.pfb1.bin — canonical PFB1 block (104B header, reused encoder)
  3. token_feature_remap.json        — vocab -> tokenId map (records raw & upstream SHA-256)
  4. recommendations.ndjson          — triage class, risk tier, mutation class, ready, OAK-08-clean OBO
  5. ace_descriptors.ndjson          — compact ACE descriptors binding Views 1-4 by SHA-256
  + pg18_openspec_task_summary_v1_staging.ndjson — 1:1 staging rows for live public.openspec_task_summary_v1
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

import numpy as np
import scipy.sparse as sp

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from atlas_graph_runtime.packed_feature_block_v1 import encode_packed_feature_block_v1  # noqa: E402
from parent_atlas_ontology.obo_register_tuple_driver_v1 import OBO_FILES, parse_obo  # noqa: E402

BOARD_DIR = ROOT / "repo-analysis" / "openspec-taskboard"
SHARDS_DIR = BOARD_DIR / "board-shards"
MATRIX_DIR = BOARD_DIR / "matrix"
DAG_DIR = BOARD_DIR / "dag"
TRIAGE_V2_PATH = ROOT / ".tmp" / "atlas" / "wave16-triage-v2" / "triage-v2.json"
ORNITH_100_PATH = ROOT / ".tmp" / "atlas" / "wave16-ornith-summary-batch-100-v1" / "summaries-100.json"
OAK08_PATH = Path(r"C:\Users\james\Desktop\graphsage-colab-current-20261213\runs\muse_outputs\oaklib\oak08-duplicate-conflicts-review-v1.json")
OUT_DIR = ROOT / ".tmp" / "atlas" / "wave16-openspec-summary-index-v1"

RISK_TIER_MAP: dict[str, int] = {
    "READ_ONLY": 0,
    "LOCAL_ARTIFACT": 1,
    "CODE_ONLY": 2,
    "PROJECTION_WRITE": 3,
    "CACHE_WRITE": 3,
    "DB_WRITE": 4,
    "GRAPHIFY_RUN": 4,
    "DDL": 5,
}

PATH_RE = re.compile(r"[A-Za-z0-9_.\-/]+\.(?:ts|tsx|mts|js|mjs|py|go|rs|sql|md|json|yaml|yml|obo|cu|cpp|hpp|svelte)\b")
NORM = lambda s: re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def sha256_bytes(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    return sha256_bytes(path.read_bytes())


def load_obo_and_conflicts() -> tuple[list[dict[str, str]], dict[str, list[str]], set[str]]:
    if not OAK08_PATH.is_file():
        raise RuntimeError(f"OAK08_CONFLICT_FILE_MISSING:{OAK08_PATH}")
    d = json.loads(OAK08_PATH.read_text(encoding="utf-8"))
    conflicted: set[str] = set()
    for entry in d.get("conflicts", []):
        if isinstance(entry, dict):
            tid = entry.get("termId") or entry.get("id")
            if tid:
                conflicted.add(str(tid))
    expected = d.get("conflictCount")
    if not conflicted or (isinstance(expected, int) and len(conflicted) < expected):
        raise RuntimeError(f"OAK08_CONFLICT_PARSE_ERROR:{len(conflicted)}<{expected}")

    seen: set[str] = set()
    records: list[dict[str, str]] = []
    by_token: dict[str, list[str]] = {}
    for rel in OBO_FILES:
        terms, _, _ = parse_obo(rel, repo_root=ROOT)
        for t in terms.values():
            if t.id in seen or t.id.startswith("ATLASEXT:") or t.id in conflicted:
                continue
            seen.add(t.id)
            norm = NORM(t.name)
            records.append({"id": t.id, "label": t.name, "norm": norm})
            if norm and " " not in norm and len(norm) >= 3:
                by_token.setdefault(norm, []).append(t.id)
    return records, by_token, conflicted


def match_obo_task_and_paths(
    text: str,
    cited_paths: list[str],
    obo_records: list[dict[str, str]],
    by_token: dict[str, list[str]],
    conflicted: set[str],
    limit: int = 6,
) -> tuple[list[str], str]:
    hits: list[str] = []
    seen: set[str] = set()
    nt = f" {NORM(text)} "
    for rec in obo_records:
        if rec["id"] in conflicted or rec["id"] in seen:
            continue
        if len(rec["norm"]) >= 3 and f" {rec['norm']} " in nt:
            seen.add(rec["id"])
            hits.append(rec["id"])
            if len(hits) >= limit:
                return hits, "task_text_exact"

    source = "task_text_exact" if hits else "none"
    # Fallback: deepest semantic tokens from cited source paths (strip wrapper root sveltekit-frontend/)
    for cp in cited_paths:
        cleaned = cp.replace("\\", "/")
        if cleaned.startswith("sveltekit-frontend/"):
            cleaned = cleaned[len("sveltekit-frontend/"):]
        tokens = [tok for tok in re.split(r"[^a-z0-9]+", cleaned.lower()) if len(tok) >= 3]
        for tok in reversed(tokens):
            for oid in by_token.get(tok, []):
                if oid not in conflicted and oid not in seen:
                    seen.add(oid)
                    hits.append(oid)
                    if source == "none":
                        source = "cited_path_token"
                    if len(hits) >= limit:
                        return hits, "task_and_path" if source == "task_text_exact" else source
    return hits, source


def first_sentence(text: str, max_chars: int = 220) -> str:
    clean = re.sub(r"\s+", " ", text).strip()
    m = re.split(r"(?<=[.!?])\s+", clean, maxsplit=1)
    s = m[0] if m else clean
    if len(s) > max_chars:
        s = s[: max_chars - 3].rstrip() + "..."
    return s


def pack_nibbles_u4(values: np.ndarray) -> tuple[bytes, float, float, dict[str, float]]:
    arr = values.astype(np.float32, copy=False)
    vmin = float(arr.min()) if arr.size else 0.0
    vmax = float(arr.max()) if arr.size else 1.0
    scale = (vmax - vmin) / 15.0 if vmax > vmin else 1.0
    q = np.clip(np.rint((arr - vmin) / scale), 0, 15).astype(np.uint8)
    # Pad odd length with 0 (low nibble first, high nibble zeroed in trailing byte)
    padded_len = q.size + (q.size & 1)
    qp = np.zeros(padded_len, dtype=np.uint8)
    qp[: q.size] = q
    packed = (qp[0::2] | (qp[1::2] << 4)).astype(np.uint8)
    recon = vmin + q.astype(np.float32) * scale
    diff = arr - recon
    max_abs = float(np.max(np.abs(diff))) if arr.size else 0.0
    rmse = float(np.sqrt(np.mean(diff * diff))) if arr.size else 0.0
    denom = float(np.linalg.norm(arr) * np.linalg.norm(recon))
    cos = float(np.dot(arr, recon) / denom) if denom > 0 else 1.0
    return packed.tobytes(), vmin, scale, {
        "count": int(arr.size),
        "packedBytes": int(packed.size),
        "rawFloat32Bytes": int(arr.nbytes),
        "ratio": round(arr.nbytes / max(packed.size, 1), 2),
        "vmin": round(vmin, 6),
        "vmax": round(vmax, 6),
        "scale": round(scale, 6),
        "maxAbsErr": round(max_abs, 6),
        "rmse": round(rmse, 6),
        "cosine": round(cos, 6),
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="Build Tier-1 5-view OpenSpec task summary index")
    ap.add_argument("--ornith-path", type=Path, default=ORNITH_100_PATH, help="Path to Ornith summaries JSON")
    args = ap.parse_args()
    ornith_path: Path = args.ornith_path

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    obo_records, obo_by_token, conflicted = load_obo_and_conflicts()

    cluster_by_key = json.loads((BOARD_DIR / "clusters" / "assignments.json").read_text(encoding="utf-8"))  # seed 7, k=120
    # Load matrix artifacts (read-only)
    row_keys: list[str] = json.loads((MATRIX_DIR / "rows.json").read_text(encoding="utf-8"))
    vocab: list[str] = json.loads((MATRIX_DIR / "vocab.json").read_text(encoding="utf-8"))
    vocab_file_sha = sha256_file(MATRIX_DIR / "vocab.json")
    mat_report = json.loads((MATRIX_DIR / "report.json").read_text(encoding="utf-8"))
    tfidf: sp.csr_matrix = sp.load_npz(MATRIX_DIR / "tfidf.csr.npz").tocsr()
    assert tfidf.shape == (len(row_keys), len(vocab)), f"SHAPE_MISMATCH:{tfidf.shape}"

    kw_by_key: dict[str, list[dict[str, Any]]] = {}
    with (MATRIX_DIR / "keywords.ndjson").open(encoding="utf-8") as fh:
        for line in fh:
            if line.strip():
                rec = json.loads(line)
                kw_by_key[rec["taskKey"]] = rec.get("keywords", [])

    # Load shard metadata for all OPEN tasks matching row_keys
    wanted = set(row_keys)
    task_meta: dict[str, dict[str, Any]] = {}
    for shard in sorted(SHARDS_DIR.glob("tasks-*.ndjson")):
        with shard.open(encoding="utf-8") as fh:
            for line in fh:
                if not line.strip():
                    continue
                row = json.loads(line)
                tk = row.get("taskKey")
                if tk in wanted:
                    task_meta[tk] = row
    missing_meta = len(wanted) - len(task_meta)
    assert missing_meta == 0, f"MISSING_SHARD_META:{missing_meta}"

    # Load triage v2 & ready tasks & Ornith 100-task summaries
    triage_map: dict[str, dict[str, Any]] = {
        r["taskKey"]: r for r in json.loads(TRIAGE_V2_PATH.read_text(encoding="utf-8"))
    }
    ready_map: dict[str, dict[str, Any]] = {
        r["taskKey"]: r for r in json.loads((DAG_DIR / "ready-tasks.json").read_text(encoding="utf-8"))
    }
    ornith_map: dict[str, dict[str, Any]] = {
        r["taskId"]: r for r in json.loads(ornith_path.read_text(encoding="utf-8"))
    }

    # Build View 2: TF-IDF CSR + packed 4-bit unsigned nibbles
    packed_bytes, q_vmin, q_scale, quant_stats = pack_nibbles_u4(tfidf.data)
    q4_path = OUT_DIR / "tfidf_csr_nibble_q4.npz"
    np.savez_compressed(
        q4_path,
        indptr=tfidf.indptr.astype(np.int32),
        indices=tfidf.indices.astype(np.int32),
        q4_packed=np.frombuffer(packed_bytes, dtype=np.uint8),
        shape=np.array(tfidf.shape, dtype=np.int32),
        nnz=np.array([tfidf.nnz], dtype=np.int32),
        vmin=np.array([q_vmin], dtype=np.float32),
        scale=np.array([q_scale], dtype=np.float32),
    )
    q4_sha = sha256_file(q4_path)

    # Build View 3: Vocabulary -> tokenId remap
    df_counts = np.diff(tfidf.tocsc().indptr)
    top_idx = np.argsort(-df_counts)[:25]
    remap_obj = {
        "schema": "atlas.wave16-token-feature-remap.v1",
        "canonicalAuthority": False,
        "rows": len(row_keys),
        "terms": len(vocab),
        "vocabFileSha256": vocab_file_sha,
        "upstreamReportVocabSha256": mat_report.get("vocabSha256"),
        "top25ByDocFreq": [{"tokenId": int(i), "term": vocab[int(i)], "docFreq": int(df_counts[int(i)])} for i in top_idx],
        "tokenToId": {term: idx for idx, term in enumerate(vocab)},
    }
    remap_bytes = (json.dumps(remap_obj, separators=(",", ":")) + "\n").encode("utf-8")
    remap_path = OUT_DIR / "token_feature_remap.json"
    remap_path.write_bytes(remap_bytes)
    remap_sha = sha256_bytes(remap_bytes)

    # Revision hashes for PG18 staging rows
    extractive_rev = "extractive-v1-" + vocab_file_sha.split(":")[1][:12]
    ornith_rev = "ornith-v2-glossary-" + sha256_file(ornith_path).split(":")[1][:12]

    # Build View 1 (dense_search_ready), View 4 (recommendations), and PG18 staging rows
    dense_lines: list[str] = []
    rec_lines: list[str] = []
    pg_lines: list[str] = []
    seen_pks: set[tuple[str, str, str]] = set()
    pfb_bits: list[int] = []
    pfb_nibbles: list[int] = []

    obo_match_sources: Counter[str] = Counter()
    triage_counts: Counter[str] = Counter()
    risk_counts: Counter[int] = Counter()
    leaked_obo = 0
    ornith_overlaid = 0

    for row_idx, tk in enumerate(row_keys):
        meta = task_meta[tk]
        text = str(meta.get("text") or "").strip()
        change = str(meta.get("change") or "")
        source = str(meta.get("source") or "")
        line_no = int(meta.get("line") or 0)
        source_ref = f"{source}#L{line_no}" if line_no > 0 else source
        task_hash = str(meta.get("blockHash") or sha256_bytes(f"{tk}:{text}".encode("utf-8")))
        input_sha = sha256_bytes(text.encode("utf-8"))
        mutation = str(meta.get("mutationClass") or "UNKNOWN")
        risk_tier = RISK_TIER_MAP.get(mutation, -1)
        risk_counts[risk_tier] += 1

        tr = triage_map.get(tk)
        triage_class = str(tr["class"]) if tr else "NOT_READY"
        triage_counts[triage_class] += 1
        rd = ready_map.get(tk)
        is_ready = rd is not None

        cited_paths = sorted(set(PATH_RE.findall(text)))[:8]
        kws_weighted = kw_by_key.get(tk, [])
        kw_terms = [str(k["term"]) for k in kws_weighted[:8]]

        obo_ids, obo_src = match_obo_task_and_paths(text, cited_paths, obo_records, obo_by_token, conflicted, limit=6)
        if any(o in conflicted for o in obo_ids):
            leaked_obo += 1
        if obo_ids:
            obo_match_sources[obo_src] += 1
        else:
            obo_match_sources["none"] += 1

        kw_str = ", ".join(kw_terms[:6]) if kw_terms else "none"
        path_str = ", ".join(cited_paths[:3]) if cited_paths else "none"
        extractive_summary = f"[{change}] ({triage_class}, {mutation}) {first_sentence(text)} | kw: {kw_str} | paths: {path_str}."

        orn = ornith_map.get(tk)
        if orn is not None:
            ornith_overlaid += 1

        # 64 x 8 PFB1 sample (first 64 rows)
        if row_idx < 64:
            feat_bits = [
                1 if kw_terms else 0,
                1 if orn is not None else 0,
                1 if is_ready else 0,
                1 if cited_paths else 0,
                1 if obo_ids else 0,
                1 if triage_class == "WORK_ITEM" else 0,
                1 if risk_tier >= 4 else 0,
                1 if source_ref else 0,
            ]
            feat_nibs = [
                min(len(kw_terms), 15),
                15 if orn is not None else 0,
                15 if is_ready else 0,
                min(len(cited_paths), 15),
                min(len(obo_ids), 15),
                15 if triage_class == "WORK_ITEM" else 0,
                max(0, min(risk_tier * 3, 15)),
                min(int(meta.get("priority") or 0) // 7, 15),
            ]
            pfb_bits.extend(feat_bits)
            pfb_nibbles.extend(feat_nibs)

        dense_lines.append(json.dumps({
            "rowIndex": row_idx,
            "taskKey": tk,
            "taskHash": task_hash,
            "change": change,
            "sourceRef": source_ref,
            "inputSha256": input_sha,
            "representation": "extractive_task_summary_v1",
            "extractiveSummary": extractive_summary,
            "keywords": kw_terms,
            "citedPaths": cited_paths,
            "oboConcepts": obo_ids,
            "ornithSummary": {
                "representation": orn["representation"],
                "summary": orn["summary"],
                "keywords": orn["keywords"],
                "ontologyPairs": orn["ontologyPairs"],
            } if orn is not None else None,
            "canonicalAuthority": False,
        }, separators=(",", ":")))

        rec_lines.append(json.dumps({
            "rowIndex": row_idx,
            "taskKey": tk,
            "change": change,
            "triageClass": triage_class,
            "mutationClass": mutation,
            "riskTier": risk_tier,
            "ready": is_ready,
            "priority": meta.get("priority"),
            "waveId": meta.get("waveId"),
            "fanoutCount": meta.get("fanoutCount", 0),
            "oboConcepts": obo_ids,
            "oboMatchSource": obo_src,
            "hasOrnithSummary": orn is not None,
            "clusterId": cluster_by_key.get(tk),
            "canonicalAuthority": False,
        }, separators=(",", ":")))

        # Identical block text under different taskKeys shares one blockHash: disambiguate by taskKey
        # (deterministic) so no distinct task is dropped. First occurrence keeps the plain blockHash.
        if (task_hash, extractive_rev, "EXTRACTIVE") in seen_pks:
            task_hash = sha256_bytes(f"{task_hash}:{tk}".encode("utf-8"))
        pk_ext = (task_hash, extractive_rev, "EXTRACTIVE")
        if pk_ext not in seen_pks:
            seen_pks.add(pk_ext)
            pg_lines.append(json.dumps({
                "task_hash": task_hash,
                "summary_revision": extractive_rev,
                "canonical_task_key_candidate": tk,
                "source_ref": source_ref,
                "change_id": change,
                "summary_kind": "EXTRACTIVE",
                "summary_text": extractive_summary,
                "keywords": kw_terms,
                "triage_class": triage_class,
                "risk_tier": risk_tier if risk_tier >= 0 else None,
                "cluster_id": cluster_by_key.get(tk),
                "input_sha256": input_sha,
                "producer": "build-wave16-openspec-summary-index-v1.py",
                "canonical_authority": False,
            }, separators=(",", ":")))

        if orn is not None:
            pk_orn = (task_hash, ornith_rev, "ORNITH")
            if pk_orn not in seen_pks:
                seen_pks.add(pk_orn)
                pg_lines.append(json.dumps({
                    "task_hash": task_hash,
                    "summary_revision": ornith_rev,
                    "canonical_task_key_candidate": tk,
                    "source_ref": source_ref,
                    "change_id": change,
                    "summary_kind": "ORNITH",
                    "summary_text": orn["summary"],
                    "keywords": orn["keywords"],
                    "triage_class": triage_class,
                    "risk_tier": risk_tier if risk_tier >= 0 else None,
                    "cluster_id": cluster_by_key.get(tk),
                    "input_sha256": input_sha,
                    "producer": "run-wave16-ornith-summary-batch-v1.py",
                    "canonical_authority": False,
                }, separators=(",", ":")))

    dense_bytes = ("\n".join(dense_lines) + "\n").encode("utf-8")
    dense_path = OUT_DIR / "dense_search_ready.ndjson"
    dense_path.write_bytes(dense_bytes)
    dense_sha = sha256_bytes(dense_bytes)

    rec_bytes = ("\n".join(rec_lines) + "\n").encode("utf-8")
    rec_path = OUT_DIR / "recommendations.ndjson"
    rec_path.write_bytes(rec_bytes)
    rec_sha = sha256_bytes(rec_bytes)

    pg_bytes = ("\n".join(pg_lines) + "\n").encode("utf-8")
    pg_path = OUT_DIR / "pg18_openspec_task_summary_v1_staging.ndjson"
    pg_path.write_bytes(pg_bytes)
    pg_sha = sha256_bytes(pg_bytes)

    # Canonical PFB1 64x8 sample block
    pfb1_bytes = encode_packed_feature_block_v1(
        feature_map_rev=1,
        candidate_count=64,
        feature_count=8,
        bits=pfb_bits,
        nibbles=pfb_nibbles,
    )
    pfb1_path = OUT_DIR / "task_summary_sample_64x8.pfb1.bin"
    pfb1_path.write_bytes(pfb1_bytes)
    pfb1_sha = sha256_bytes(pfb1_bytes)

    # Build View 5: Compact ACE descriptors binding Views 1-4 by SHA-256
    ace_lines: list[str] = []
    for row_idx, tk in enumerate(row_keys):
        meta = task_meta[tk]
        ace_lines.append(json.dumps({
            "schema": "atlas.wave16-task-summary-ace-descriptor.v1",
            "rowIndex": row_idx,
            "taskKey": tk,
            "taskHash": str(meta.get("blockHash") or ""),
            "status": "PROPOSAL_ONLY",
            "canonicalAuthority": False,
            "dispatchAuthorized": False,
            "refs": {
                "denseSearchSha256": dense_sha,
                "tfidfNibbleQ4Sha256": q4_sha,
                "tokenRemapSha256": remap_sha,
                "recommendationsSha256": rec_sha,
            },
            "hasOrnithSummary": tk in ornith_map,
        }, separators=(",", ":")))
    ace_bytes = ("\n".join(ace_lines) + "\n").encode("utf-8")
    ace_path = OUT_DIR / "ace_descriptors.ndjson"
    ace_path.write_bytes(ace_bytes)
    ace_sha = sha256_bytes(ace_bytes)

    report = {
        "schema": "atlas.wave16-openspec-summary-index.v1",
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "trainingEligible": False,
        "dispatchAuthorized": False,
        "writes": {"postgres": 0, "qdrant": 0, "valkey": 0, "eg2": 0, "repoAnalysis": 0},
        "tasksIndexed": len(row_keys),
        "ornithSummariesOverlaid": ornith_overlaid,
        "conflictedOboIdsLoaded": len(conflicted),
        "leakedConflictedOboIds": leaked_obo,
        "oboMatchSources": dict(obo_match_sources),
        "triageCounts": dict(triage_counts),
        "riskTierCounts": {str(k): v for k, v in sorted(risk_counts.items())},
        "tfidfNibbleQuant4": quant_stats,
        "pfb1Sample": {"rows": 64, "features": 8, "bytes": len(pfb1_bytes), "sha256": pfb1_sha},
        "vocabLineage": {
            "vocabFileSha256": vocab_file_sha,
            "upstreamReportVocabSha256": mat_report.get("vocabSha256"),
        },
        "pg18Staging": {
            "targetTable": "public.openspec_task_summary_v1",
            "totalRows": len(pg_lines),
            "extractiveRows": sum(1 for k in seen_pks if k[2] == "EXTRACTIVE"),
            "ornithRows": sum(1 for k in seen_pks if k[2] == "ORNITH"),
            "extractiveRevision": extractive_rev,
            "ornithRevision": ornith_rev,
            "sha256": pg_sha,
            "loaded": False,
        },
        "views": {
            "denseSearchReady": {"file": dense_path.name, "bytes": len(dense_bytes), "sha256": dense_sha},
            "tfidfCsrNibbleQ4": {"file": q4_path.name, "bytes": q4_path.stat().st_size, "sha256": q4_sha},
            "tokenFeatureRemap": {"file": remap_path.name, "bytes": len(remap_bytes), "sha256": remap_sha},
            "recommendations": {"file": rec_path.name, "bytes": len(rec_bytes), "sha256": rec_sha},
            "aceDescriptors": {"file": ace_path.name, "bytes": len(ace_bytes), "sha256": ace_sha},
        },
    }
    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()

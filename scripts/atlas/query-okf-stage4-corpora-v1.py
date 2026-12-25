"""Unified Read-Only Lookup & ACE Evidence Bundler across all Stage-4 OKF Corpora.

Dynamically discovers every corpus at `completed_stage >= 4` from
`.okf/corpora/corpus-wiki-workboard-v1.yaml`, scores API KV cards deterministically
(title, featureLabel, description, CST declarations, SQL KV), attaches matching
N-ary concept tuples and OBO CURIE DAG ancestors, and emits a bounded
`PROPOSAL_ONLY` ACE documentation evidence bundle (or abstains cleanly when
evidence is below threshold).

Zero database writes; `canonicalAuthority: false`.

Usage:
  py -3.13 scripts/atlas/query-okf-stage4-corpora-v1.py --query "PostgreSQL 18 GIN index" --top-k 5
"""
from __future__ import annotations

import argparse
import json
import re
from collections import defaultdict
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[2]
WORKBOARD_PATH = ROOT / ".okf/corpora/corpus-wiki-workboard-v1.yaml"
OBO_RECEIPT_PATH = ROOT / ".tmp/atlas/obo-register-tuple-dryrun-v1.json"

_STOPWORDS = frozenset({
    "the", "and", "for", "with", "that", "this", "from", "into", "using", "how",
    "does", "what", "are", "can", "use", "our", "in", "on", "to", "of", "a", "an",
})


def tokenize_query_v1(query: str) -> list[str]:
    parts = [t.lower() for t in re.findall(r"[A-Za-z0-9_]+", query) if len(t) >= 2]
    filtered = [t for t in parts if t not in _STOPWORDS]
    return list(dict.fromkeys(filtered or parts))


def discover_stage4_corpora_v1(workboard_path: Path = WORKBOARD_PATH, *, repo_root: Path = ROOT) -> list[dict[str, Any]]:
    data = yaml.safe_load(workboard_path.read_text(encoding="utf-8"))
    found = []
    for entry in data.get("entries") or []:
        if int(entry.get("completed_stage", 0)) < 4 or not entry.get("receipt_path"):
            continue
        receipt_p = repo_root / entry["receipt_path"]
        base_dir = receipt_p.parent
        cards_p = base_dir / "api-kv-proposals-v1.ndjson"
        tuples_p = base_dir / "nary-tuple-proposals-v1.ndjson"
        if cards_p.exists() and tuples_p.exists():
            found.append({
                "id": entry["id"],
                "name": entry["name"],
                "version": entry["version"],
                "featureNamespace": entry["feature_namespace"],
                "cardsPath": cards_p,
                "tuplesPath": tuples_p,
                "receiptPath": receipt_p,
            })
    return found


def _load_obo_dag(obo_path: Path) -> tuple[dict[str, Any], dict[str, list[tuple[str, str]]]]:
    if not obo_path.exists():
        return {}, {}
    obo = json.loads(obo_path.read_text(encoding="utf-8"))
    adj: dict[str, list[tuple[str, str]]] = defaultdict(list)
    for tup in obo.get("tuples") or []:
        parts = tup.get("participants") or []
        src = next((p["entityId"] for p in parts if p.get("role") in ("source", "subject")), None)
        tgt = next((p["entityId"] for p in parts if p.get("role") in ("target", "object")), None)
        if src and tgt:
            adj[src].append((tup.get("label") or "related", tgt))
    return obo.get("register") or {}, dict(adj)


def _score_card(card: dict[str, Any], terms: list[str], corpus_id: str) -> tuple[float, list[str]]:
    title_l = str(card.get("title") or "").lower()
    label_l = str(card.get("featureLabel") or "").lower()
    desc_l = str(card.get("description") or "").lower()
    prod_l = str((card.get("runtime") or {}).get("product") or "").lower()
    corpus_l = corpus_id.lower()

    # Collect CST declaration names and SQL KV terms
    code_tokens: list[str] = []
    for block in card.get("codeCstFeatures") or []:
        code_tokens.append(str(block.get("language") or "").lower())
        for d in block.get("declarations") or []:
            code_tokens.append(str(d.get("name") or "").lower())
    for kv in card.get("sqlKvFeatures") or []:
        code_tokens.append(str(kv.get("statement_kind") or "").lower())
        if kv.get("access_method"):
            code_tokens.append(str(kv["access_method"]).lower())
    code_blob = " ".join(code_tokens)

    score = 0.0
    matched: list[str] = []
    for t in terms:
        hit = False
        if t in label_l:
            score += 4.0
            hit = True
        if t in title_l:
            score += 3.0
            hit = True
        if t in prod_l or t in corpus_l:
            score += 2.5
            hit = True
        if t in code_blob:
            score += 2.0
            hit = True
        if t in desc_l:
            score += 1.0
            hit = True
        if hit:
            matched.append(t)

    if matched and len(matched) == len(terms):
        score += 3.0
    if score > 0 and (card.get("codeCstFeatures") or card.get("sqlKvFeatures")):
        score += 0.5
    return round(score, 3), matched


def query_stage4_corpora_v1(
    query: str,
    *,
    top_k: int = 5,
    min_score: float = 4.0,
    corpora_filter: list[str] | None = None,
    workboard_path: Path = WORKBOARD_PATH,
    obo_path: Path = OBO_RECEIPT_PATH,
    repo_root: Path = ROOT,
) -> dict[str, Any]:
    terms = tokenize_query_v1(query)
    corpora = discover_stage4_corpora_v1(workboard_path, repo_root=repo_root)
    if corpora_filter:
        allowed = set(corpora_filter)
        corpora = [c for c in corpora if c["id"] in allowed]

    if not terms:
        return {
            "schema": "atlas.okf-stage4-ace-evidence-bundle.v1",
            "query": query,
            "terms": [],
            "status": "ABSTAIN",
            "abstentionReason": "EMPTY_QUERY_TERMS",
            "canonicalAuthority": False,
            "databaseWrites": False,
            "corporaSearched": len(corpora),
            "cardsScanned": 0,
            "hits": [],
            "naryTuples": [],
            "dagHits": {},
        }

    scored: list[tuple[float, int, str, dict[str, Any], list[str], Path]] = []
    cards_scanned = 0
    for corpus in corpora:
        for line in corpus["cardsPath"].read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            card = json.loads(line)
            cards_scanned += 1
            sc, matched = _score_card(card, terms, corpus["id"])
            if sc >= min_score:
                scored.append((sc, len(matched), corpus["id"], card, matched, corpus["tuplesPath"]))

    scored.sort(key=lambda row: (-row[0], -row[1], row[2], row[3].get("candidateId", "")))
    top_rows = scored[:top_k]

    if not top_rows:
        return {
            "schema": "atlas.okf-stage4-ace-evidence-bundle.v1",
            "query": query,
            "terms": terms,
            "status": "ABSTAIN",
            "abstentionReason": "NO_EVIDENCE_ABOVE_THRESHOLD",
            "canonicalAuthority": False,
            "databaseWrites": False,
            "corporaSearched": len(corpora),
            "cardsScanned": cards_scanned,
            "hits": [],
            "naryTuples": [],
            "dagHits": {},
        }

    # Attach matching N-ary tuples only from corpora that produced top hits
    wanted_ids_by_tuple_path: dict[Path, set[str]] = defaultdict(set)
    for _sc, _mc, _cid, card, _matched, tpath in top_rows:
        wanted_ids_by_tuple_path[tpath].add(card["candidateId"])

    matched_tuples: list[dict[str, Any]] = []
    for tpath, wanted_ids in wanted_ids_by_tuple_path.items():
        for line in tpath.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            tup = json.loads(line)
            if any(m.get("role") == "source_chunk" and m.get("value") in wanted_ids for m in tup.get("members") or []):
                matched_tuples.append(tup)
                if len(matched_tuples) >= top_k * 2:
                    break

    register, adj = _load_obo_dag(obo_path)
    dag_hits: dict[str, list[dict[str, Any]]] = {}
    for _sc, _mc, _cid, card, _matched, _tp in top_rows:
        ref = card.get("ontologyRef")
        if ref and ref in register and ref not in dag_hits:
            dag_hits[ref] = [{"from": ref, "predicate": p, "to": o, "hop": 1} for p, o in adj.get(ref, [])]

    hits = [
        {
            "rank": idx + 1,
            "score": sc,
            "matchedTerms": matched,
            "corpusId": cid,
            "candidateId": card["candidateId"],
            "featureLabel": card["featureLabel"],
            "title": card["title"],
            "description": card["description"],
            "ontologyRef": card.get("ontologyRef"),
            "runtime": card.get("runtime"),
            "source": card.get("source"),
            "hasCodeOrSql": bool(card.get("codeCstFeatures") or card.get("sqlKvFeatures")),
            "recommendationStatus": "PROPOSAL_ONLY",
        }
        for idx, (sc, _mc, cid, card, matched, _tp) in enumerate(top_rows)
    ]

    return {
        "schema": "atlas.okf-stage4-ace-evidence-bundle.v1",
        "query": query,
        "terms": terms,
        "status": "EVIDENCE_FOUND_PROPOSAL_ONLY",
        "abstentionReason": None,
        "canonicalAuthority": False,
        "databaseWrites": False,
        "corporaSearched": len(corpora),
        "cardsScanned": cards_scanned,
        "hits": hits,
        "naryTuples": matched_tuples,
        "dagHits": dag_hits,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Query all Stage-4 OKF corpora and emit an ACE evidence bundle.")
    parser.add_argument("--query", required=True)
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--min-score", type=float, default=4.0)
    args = parser.parse_args()
    bundle = query_stage4_corpora_v1(args.query, top_k=args.top_k, min_score=args.min_score)
    compact = {
        "schema": bundle["schema"],
        "status": bundle["status"],
        "corporaSearched": bundle["corporaSearched"],
        "cardsScanned": bundle["cardsScanned"],
        "hits": [{"rank": h["rank"], "score": h["score"], "corpusId": h["corpusId"], "featureLabel": h["featureLabel"], "title": h["title"]} for h in bundle["hits"]],
        "naryTupleCount": len(bundle["naryTuples"]),
        "dagHits": bundle["dagHits"],
    }
    print(json.dumps(compact, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

"""Build a PROPOSAL_ONLY OBO -> domain crosswalk and replay the five KV/OBO queries.

Read-only against PostgreSQL (session default_transaction_read_only=on). No cache,
Qdrant, or service calls. Outputs are created exclusively (never overwritten).
Candidate counts are tuple matches, not relevance.
"""
from __future__ import annotations

import hashlib
import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REG_PATH = ROOT / ".tmp/review/obo-register-tuple-dryrun-v1.json"
EXISTING_XW = ROOT / ".tmp/review/atlasalg-to-atlasdom-crosswalk-proposal-v1.json"
PRIOR_BENCH = ROOT / ".tmp/review/kv-obo-hmm-query-bench-v1.json"
OUT_PROPOSAL = ROOT / ".tmp/atlas/ontology-crosswalk-proposal-v1.json"
OUT_RECEIPT = ROOT / ".tmp/atlas/ontology-crosswalk-replay-receipt-v1.json"
OBO_FILES = (
    ".okf/ontologies/atlas-domain-and-language-terms-v1.obo",
    ".okf/ontologies/atlas-domain-taxonomy-v1.obo",
    ".okf/ontologies/atlas-codebase-semantic-terms-v1.obo",
)
QUERIES = [
    "bm25 lexical search",
    "postgresql pgvector embedding",
    "cuda ptx rtx gpu",
    "cache valkey redis",
    "api database auth",
]


def sha(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def canon(obj) -> bytes:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode()


def psql(sql: str):
    out = subprocess.run(
        ["docker", "exec", "-e", "PGOPTIONS=-c default_transaction_read_only=on", "legal-ai-postgres",
         "psql", "-U", "legal_admin", "-d", "legal_ai_db", "-X", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", sql],
        capture_output=True, text=True, encoding="utf-8", check=True,
    ).stdout.strip()
    return json.loads(out)


def parse_obo(rel: str):
    terms = []
    for block in re.split(r"\n\s*\n", (ROOT / rel).read_text(encoding="utf-8")):
        lines = block.strip().splitlines()
        if not lines or lines[0] != "[Term]":
            continue
        term = {"file": rel, "synonyms": [], "relations": []}
        for line in lines[1:]:
            key, _, value = line.partition(": ")
            if key in ("id", "name"):
                term[key] = value.strip()
            elif key == "synonym":
                m = re.match(r'"(.*)"\s+(\w+)', value)
                if m:
                    term["synonyms"].append((m.group(1), m.group(2)))
            elif key == "is_a":
                term["relations"].append(("is_a", value.split("!")[0].strip()))
            elif key == "relationship":
                p, o = value.split("!")[0].split()[:2]
                term["relations"].append((p, o))
        terms.append(term)
    return terms


def norm_tok(s: str) -> str:
    return re.sub(r"[^a-z0-9._-]+", "", s.lower()).strip()


def alias_map_of(register: dict) -> dict[str, list[str]]:
    """Same rule as run_kv_obo_hmm_bench_v1.build_alias_map."""
    amap: dict[str, set[str]] = {}
    for obo_id, entry in register.items():
        keys = {norm_tok(obo_id.split(":", 1)[-1])}
        keys |= {norm_tok(t) for t in re.findall(r"[a-zA-Z0-9._-]+", entry.get("label") or "")}
        for syn in entry.get("synonyms") or []:
            val = syn.get("text") if isinstance(syn, dict) else syn[0] if isinstance(syn, list) else syn
            # The prior script ignored dict-shaped synonyms; keep that behaviour.
            if isinstance(val, str) and not isinstance(syn, dict):
                keys.add(norm_tok(val))
        for k in keys:
            if len(k) >= 2:
                amap.setdefault(k, set()).add(obo_id)
    return {k: sorted(v) for k, v in sorted(amap.items())}


def pg_encodings(ids: set[str]) -> set[str]:
    """ATLASDOM:<g> is encoded in tuples as atlas_domain_ontology:<g> and domain:<g>."""
    out = set(ids)
    for i in ids:
        if i.startswith("ATLASDOM:"):
            g = i.split(":", 1)[1]
            out |= {f"atlas_domain_ontology:{g}", f"domain:{g}"}
    return out


def count(ids: set[str]) -> dict:
    if not ids:
        return {"hit": False, "tupleRows": 0, "distinctPackets": 0}
    arr = ",".join("'" + i.replace("'", "''") + "'" for i in sorted(ids))
    res = psql(
        "SELECT json_build_object('tupleRows', count(*), 'distinctPackets', count(DISTINCT packet_key)) "
        "FROM public.atlas_ontology_linked_tuples "
        f"WHERE ontology_ids && ARRAY[{arr}]::text[] OR concept_ids && ARRAY[{arr}]::text[]"
    )
    return {"hit": res["tupleRows"] > 0, **res}


def main() -> None:
    reg_bytes = REG_PATH.read_bytes()
    reg = json.loads(reg_bytes)
    register = reg["register"]
    domains = psql(
        "SELECT json_agg(json_build_object('g', group_id, 'label', group_label, 'parent', parent_group_id, "
        "'examples', examples) ORDER BY group_id) FROM public.atlas_domain_ontology"
    )
    table_xw = psql(
        "SELECT json_agg(x ORDER BY source_vocab, source_value) FROM (SELECT source_vocab, source_value, "
        "taxonomy_domain_id, match_method, crosswalk_version FROM public.atlas_domain_vocabulary_crosswalk_v1) x"
    )
    store_counts = psql(
        "SELECT json_build_object('atlas_ontology_concepts', (SELECT count(*) FROM atlas_ontology_concepts), "
        "'atlas_ontology_relations', (SELECT count(*) FROM atlas_ontology_relations), "
        "'bm25CrosswalkRows', (SELECT count(*) FROM atlas_domain_vocabulary_crosswalk_v1 WHERE source_value ~* 'bm25'), "
        "'featureTuplesConceptBm25', (SELECT count(*) FROM feature_ontology_tuples WHERE object_id = 'concept:bm25'), "
        "'featureTuplesConceptBm25Resolved', (SELECT count(*) FROM feature_ontology_tuples "
        "WHERE object_id = 'concept:bm25' AND resolved_concept_id IS NOT NULL))"
    )

    terms: dict[str, dict] = {}
    relations = set()
    for rel in OBO_FILES:
        for t in parse_obo(rel):
            terms.setdefault(t["id"], t)
            relations |= {(t["id"], p, o, rel) for p, o in t["relations"]}

    by_group = {d["g"]: d for d in domains}
    identity, alias, broader = [], [], []
    for tid, t in sorted(terms.items()):
        if tid.startswith("ATLASDOM:"):
            d = by_group.get(tid.split(":", 1)[1])
            if d and d["label"] == t["name"]:
                g = d["g"]
                identity.append({"oboId": tid, "domainGroupId": g,
                                 "tupleEncodings": [f"atlas_domain_ontology:{g}", f"domain:{g}"],
                                 "verifiedBy": "OBO name == atlas_domain_ontology.group_label and id suffix == group_id"})
                if d["parent"] and f"ATLASDOM:{d['parent']}" in terms:
                    broader.append({"subject": tid, "object": f"ATLASDOM:{d['parent']}", "predicate": "PART_OF",
                                    "verifiedBy": "atlas_domain_ontology.parent_group_id", "evidenceStrength": "TYPED_PARENT"})
        for text, scope in t["synonyms"]:
            if scope == "EXACT" and tid.startswith("ATLASDOM:"):
                alias.append({"surface": text, "oboId": tid, "scope": scope, "verifiedBy": "OBO synonym EXACT"})
        if not tid.startswith(("ATLASDOM:", "ATLASEXT:", "ATLASLANG:")):
            for d in domains:
                hit = [e for e in d["examples"] or [] if e.lower() == t["name"].lower()]
                if hit and f"ATLASDOM:{d['g']}" in terms:
                    broader.append({"subject": tid, "object": f"ATLASDOM:{d['g']}", "predicate": "PART_OF",
                                    "verifiedBy": f"atlas_domain_ontology[{d['g']}].examples contains '{hit[0]}'",
                                    "evidenceStrength": "UNTYPED_EXAMPLE_LIST"})

    algorithm_related = [{"subject": s, "predicate": p, "object": o, "sourceFile": f}
                         for s, p, o, f in sorted(relations)
                         if o in terms and s.startswith(("ATLASALG:", "ATLASTECH:", "ATLASMODEL:"))]
    mapped = {b["subject"] for b in broader}
    proposal = {
        "schema": "atlas.ontology-crosswalk-proposal.v1",
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "ontologyRevision": reg["ontologyRevision"],
        "workspaceRevision": None,
        "inputs": {
            "oboFiles": {f: sha((ROOT / f).read_bytes()) for f in OBO_FILES},
            "oboRegisterReceipt": sha(reg_bytes),
            "atlasDomainOntologyRows": sha(canon(domains)),
            "vocabularyCrosswalkTableRows": sha(canon(table_xw)),
            "producerScript": sha(Path(__file__).read_bytes()),
        },
        "identity": identity,
        "alias": alias,
        "broaderDomain": broader,
        "related": algorithm_related,
        "notMapped": sorted(i for i in terms if i.startswith("ATLASALG:") and i not in mapped),
    }
    proposal["proposalChecksum"] = sha(canon(proposal))

    existing = json.loads(EXISTING_XW.read_bytes())["mappings"]
    amap = alias_map_of(register)
    prior = {q["query"]: q["pgLinkedTupleLookup"]["matchedRows"] for q in json.loads(PRIOR_BENCH.read_bytes())["queries"]}
    results = []
    for q in QUERIES:
        toks = [norm_tok(t) for t in re.findall(r"[a-zA-Z0-9._-]+", q) if norm_tok(t)]
        obo = sorted({i for t in toks for i in amap.get(t, [])})
        # A: OBO expansion only; ATLASDOM encodings are identity, no broader step.
        a_ids = pg_encodings(set(obo))
        # B: the prior script (.tmp crosswalk + dotted-id collapse to parent).
        b_dom = set(obo) | {d for i in obo for d in existing.get(i, [])}
        b_ids = set(b_dom)
        for i in b_dom:
            if i.startswith("ATLASDOM:"):
                g = i.split(":", 1)[1].split(".", 1)[0]
                b_ids |= {f"atlas_domain_ontology:{g}", f"domain:{g}"}
        # C: this proposal: identity + one broader-domain hop; 'related' is not traversed.
        c_dom = set(obo) | {b["object"] for b in broader if b["subject"] in obo}
        c_ids = pg_encodings(c_dom)
        results.append({
            "query": q,
            "tokens": toks,
            "unmatchedTokens": [t for t in toks if t not in amap],
            "oboIds": obo,
            "beforeOboOnly": {"lookupIds": sorted(a_ids), **count(a_ids)},
            "beforeExistingTmpCrosswalk": {"lookupIds": sorted(b_ids), **count(b_ids), "priorReceiptTupleRows": prior.get(q)},
            "afterProposal": {"lookupIds": sorted(c_ids), "domainsUsed": sorted(i for i in c_dom if i.startswith("ATLASDOM:")), **count(c_ids)},
        })

    with OUT_PROPOSAL.open("x", encoding="utf-8", newline="\n") as fh:
        fh.write(json.dumps(proposal, indent=2) + "\n")
    receipt = {
        "schema": "atlas.ontology-crosswalk-replay-receipt.v1",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "canonicalAuthority": False,
        "writesPerformed": False,
        "countsAreRelevance": False,
        "postgresSession": "default_transaction_read_only=on",
        "proposalPath": OUT_PROPOSAL.relative_to(ROOT).as_posix(),
        "proposalFileSha256": sha(OUT_PROPOSAL.read_bytes()),
        "proposalChecksum": proposal["proposalChecksum"],
        "existingTmpCrosswalkSha256": sha(EXISTING_XW.read_bytes()),
        "priorBenchSha256": sha(PRIOR_BENCH.read_bytes()),
        "storeCounts": store_counts,
        "queries": results,
    }
    with OUT_RECEIPT.open("x", encoding="utf-8", newline="\n") as fh:
        fh.write(json.dumps(receipt, indent=2) + "\n")

    print(json.dumps({
        "proposalSha": sha(OUT_PROPOSAL.read_bytes()),
        "receiptSha": sha(OUT_RECEIPT.read_bytes()),
        "counts": {k: len(proposal[k]) for k in ("identity", "alias", "broaderDomain", "related")},
        "broader": [f"{b['subject']} -> {b['object']} ({b['evidenceStrength']})" for b in broader],
        "notMapped": proposal["notMapped"],
        "storeCounts": store_counts,
        "queries": [[r["query"], r["oboIds"], r["unmatchedTokens"]] + [
            (r[k]["tupleRows"], r[k]["distinctPackets"]) for k in ("beforeOboOnly", "beforeExistingTmpCrosswalk", "afterProposal")]
            + [r["beforeExistingTmpCrosswalk"]["priorReceiptTupleRows"]] for r in results],
    }, indent=1))


if __name__ == "__main__":
    main()

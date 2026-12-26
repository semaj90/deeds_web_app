#!/usr/bin/env python3
"""Read-only OBO 1.4 hygiene + merged `pronto` & `oaklib` DAG validation (Blueprint Check 1).

Validates `.okf/ontologies/proposals/atlas-feature-label-terms-v1.proposal.obo` both:
1. Standalone syntax hygiene: zero deprecated synonym tags (`exact_synonym`, etc.),
   valid OBO 1.4 scopes (`EXACT`, `BROAD`, `NARROW`, `RELATED`) with `[]` dbxrefs,
   unique CURIE IDs, and acyclic `is_a` structure.
2. Merged with `.okf/ontologies/atlas-domain-and-language-terms-v1.obo` (in-memory /
   ephemeral temp file, zero repo mutations) parsed through BOTH `pronto` and `oaklib`
   (`get_adapter("simpleobo:...")` / `OboGraphInterface`) verifying `is_a` ancestor
   closures (e.g. `ATLASFEAT:database.postgresql.indexing.gin -> ATLASDOM:database.postgresql -> ATLASDOM:database`).
"""
from __future__ import annotations

import argparse
import collections
import io
import json
import re
import tempfile
from pathlib import Path
from typing import Any, Sequence

import networkx as nx

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DOMAIN_OBO = REPO_ROOT / ".okf" / "ontologies" / "atlas-domain-and-language-terms-v1.obo"
DEFAULT_PROPOSAL_OBO = REPO_ROOT / ".okf" / "ontologies" / "proposals" / "atlas-feature-label-terms-v1.proposal.obo"

INTERNAL_CURIE_PREFIX_IRIS_V1: dict[str, str] = {
    "ATLASDOM": "https://parent-atlas.local/obo/ATLASDOM_",
    "ATLASFEAT": "https://parent-atlas.local/obo/ATLASFEAT_",
    "ATLASSYM": "https://parent-atlas.local/obo/ATLASSYM_",
    "ATLASAPI": "https://parent-atlas.local/obo/ATLASAPI_",
    "ATLASHW": "https://parent-atlas.local/obo/ATLASHW_",
    "ATLASPLAT": "https://parent-atlas.local/obo/ATLASPLAT_",
    "ATLASISA": "https://parent-atlas.local/obo/ATLASISA_",
    "ATLASLANG": "https://parent-atlas.local/obo/ATLASLANG_",
    "ATLASEXT": "https://parent-atlas.local/obo/ATLASEXT_",
}


def build_merged_obo_text_v1(domain_obo_text: str, proposal_obo_text: str) -> str:
    """Merge base domain OBO with `[Term]`/`[Typedef]` stanzas from proposal OBO without mutating disk."""
    proposal_lines = proposal_obo_text.splitlines()
    stanza_start = next(
        (i for i, line in enumerate(proposal_lines) if line.startswith("[Term]") or line.startswith("[Typedef]")),
        len(proposal_lines),
    )
    body = "\n".join(proposal_lines[stanza_start:]).strip()
    return domain_obo_text.rstrip() + "\n\n" + body + "\n"


def run_obo_proposal_hygiene_audit_v1(
    *,
    proposal_path: Path = DEFAULT_PROPOSAL_OBO,
    domain_path: Path = DEFAULT_DOMAIN_OBO,
) -> dict[str, Any]:
    t = proposal_path.read_text(encoding="utf-8")
    d_text = domain_path.read_text(encoding="utf-8")

    stanzas = [s for s in re.split(r"\n(?=\[)", t) if s.startswith("[Term]")]
    deprecated_tags = re.findall(r"^(?:exact|narrow|broad|related)_synonym:", t, re.M)
    syn_re = re.compile(r'^synonym:\s*"(?:[^"\\]|\\.)*"\s*([A-Z]+)?\s*(\[[^\]]*\])?', re.M)
    syns = syn_re.findall(t)
    scopes = collections.Counter(s[0] or "NONE" for s in syns)
    bad_scope = {k: v for k, v in scopes.items() if k not in ("EXACT", "BROAD", "NARROW", "RELATED")}
    no_dbxref_list = sum(1 for s in syns if not s[1])

    ids, edges, cur = [], [], None
    for line in t.splitlines():
        if line.startswith("id:"):
            cur = line.split(":", 1)[1].strip()
            ids.append(cur)
        elif line.startswith("is_a:") and cur:
            edges.append((cur, line.split(":", 1)[1].strip().split()[0]))

    domain_ids = {
        line.split(":", 1)[1].strip()
        for line in d_text.splitlines()
        if line.startswith("id:")
    }
    defined_proposal = set(ids)
    combined_defined = defined_proposal | domain_ids

    g = nx.DiGraph(edges)
    curies_ok = all(re.fullmatch(r"[A-Z][A-Z0-9_]*:[A-Za-z0-9_.\-]+", i) for i in ids)
    prefixes_used = sorted({i.split(":", 1)[0] for i in combined_defined if ":" in i})
    unmapped_prefixes = [p for p in prefixes_used if p not in INTERNAL_CURIE_PREFIX_IRIS_V1]

    merged_text = build_merged_obo_text_v1(d_text, t)

    # 1. Validate combined ontology in `pronto` (in-memory BytesIO, zero disk writes)
    import pronto

    onto = pronto.Ontology(io.BytesIO(merged_text.encode("utf-8")))
    pronto_term_ids = {term.id for term in onto.terms()}
    gin_superclasses = sorted(
        s.id for s in onto["ATLASFEAT:database.postgresql.indexing.gin"].superclasses(with_self=False)
    )

    # 2. Validate combined ontology in `oaklib` (`simpleobo:` adapter over ephemeral temp file)
    from oaklib import get_adapter
    from oaklib.datamodels.vocabulary import IS_A

    with tempfile.NamedTemporaryFile(mode="w", suffix=".obo", encoding="utf-8", delete=False) as tmp:
        tmp.write(merged_text)
        tmp_path = Path(tmp.name)
    try:
        oak_adapter = get_adapter(f"simpleobo:{tmp_path}")
        oak_entities = list(oak_adapter.entities(filter_obsoletes=True))
        gin_ancestors = sorted(
            a for a in oak_adapter.ancestors("ATLASFEAT:database.postgresql.indexing.gin", predicates=[IS_A])
            if a != "ATLASFEAT:database.postgresql.indexing.gin"
        )
    finally:
        tmp_path.unlink(missing_ok=True)

    unresolved_in_merged = sorted({b for _, b in edges if b not in combined_defined})

    return {
        "schema": "atlas.obo-proposal-hygiene-and-oak-pronto-audit.v1",
        "proposalFile": str(proposal_path.relative_to(REPO_ROOT)).replace("\\", "/") if proposal_path.is_relative_to(REPO_ROOT) else str(proposal_path),
        "domainFile": str(domain_path.relative_to(REPO_ROOT)).replace("\\", "/") if domain_path.is_relative_to(REPO_ROOT) else str(domain_path),
        "terms": len(stanzas),
        "uniqueIds": len(defined_proposal),
        "duplicateIds": len(ids) - len(defined_proposal),
        "allIdsAreCuries": curies_ok,
        "prefixMapComplete": len(unmapped_prefixes) == 0,
        "unmappedPrefixes": unmapped_prefixes,
        "deprecatedSynonymTags": len(deprecated_tags),
        "synonymCount": len(syns),
        "synonymScopes": dict(scopes),
        "invalidScopes": bad_scope,
        "synonymsWithoutDbxrefBrackets": no_dbxref_list,
        "isaEdges": len(edges),
        "isDag": nx.is_directed_acyclic_graph(g),
        "standaloneExternalParents": sorted({b for _, b in edges if b not in defined_proposal}),
        "unresolvedParentsAfterMerge": unresolved_in_merged,
        "prontoMergedValidation": {
            "parsed": True,
            "version": pronto.__version__,
            "mergedTermCount": len(pronto_term_ids),
            "ginSuperclasses": gin_superclasses,
        },
        "oaklibMergedValidation": {
            "parsed": True,
            "entityCount": len(oak_entities),
            "ginIsAAncestors": gin_ancestors,
        },
        "canonicalAuthority": False,
        "writesPerformed": False,
    }


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Validate ATLASFEAT proposal OBO with pronto and oaklib.")
    parser.add_argument("--out", type=Path, default=None)
    args = parser.parse_args(argv)
    report = run_obo_proposal_hygiene_audit_v1()
    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

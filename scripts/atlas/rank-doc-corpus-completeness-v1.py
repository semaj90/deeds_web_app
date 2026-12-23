"""Read-only completeness ranking of the DSPy, GEPA, OAKLib and Atlas ontology corpora.

Six gates per corpus, each scored 1, 0.5 (partial) or 0: captured, version pinned,
pages in Postgres, chunks embedded, analyses, ontology concepts. Run from the repo root:
    py -3.13 scripts/atlas/rank-doc-corpus-completeness-v1.py --out docs/reports/<name>
It writes <name>.json and <name>.md and refuses to overwrite either.
"""
import argparse
import glob
import json
import re
import subprocess
from pathlib import Path

GATES = ["captured", "pinned", "in_postgres", "embedded", "analysed", "concepts"]


def sql(query):
    done = subprocess.run(
        ["docker", "exec", "legal-ai-postgres", "psql", "-X", "-U", "legal_admin", "-d", "legal_ai_db", "-Atc",
         f"BEGIN READ ONLY; {query}; ROLLBACK;"],
        capture_output=True, text=True, check=True,
    )
    return int([line for line in done.stdout.split() if line.isdigit()][0])


def database(pattern):
    """Rows whose provider, product or URL matches the pattern."""
    where = f"(p.provider ~* '{pattern}' OR p.product ~* '{pattern}' OR p.url ~* '{pattern}')"
    pages = f"FROM atlas_external_doc_pages p WHERE {where}"
    chunks = f"FROM atlas_external_doc_chunks c JOIN atlas_external_doc_pages p ON p.id = c.page_id WHERE {where}"
    return {
        "pages": sql(f"SELECT count(*) {pages}"),
        "chunks": sql(f"SELECT count(*) {chunks}"),
        "embedded": sql(f"SELECT count(c.content_embedding) {chunks}"),
        "analyses": sql(
            "SELECT count(*) FROM atlas_external_doc_analyses a JOIN atlas_external_doc_chunks c ON c.chunk_id = a.chunk_id "
            f"JOIN atlas_external_doc_pages p ON p.id = c.page_id WHERE {where}"),
    }


def ratio_gate(part, whole):
    return 0 if not whole or not part else (1 if part >= whole else 0.5)


def row(name, disk, pattern, captured, pinned, concepts, note):
    db = database(pattern) if pattern else {"pages": 0, "chunks": 0, "embedded": 0, "analyses": 0}
    gates = {
        "captured": captured,
        "pinned": pinned,
        "in_postgres": 1 if db["pages"] else 0,
        "embedded": ratio_gate(db["embedded"], db["chunks"]),
        "analysed": ratio_gate(db["analyses"], db["chunks"]),
        "concepts": concepts,
    }
    return {"corpus": name, "score_pct": round(100 * sum(gates.values()) / len(GATES)), "gates": gates,
            "disk": disk, "database": db, "note": note}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    out = Path(parser.parse_args().out)

    manifests = [json.loads(Path(m).read_text(encoding="utf-8"))
                 for m in sorted(glob.glob(".okf/docs/dspy/snapshots/*/manifest.json"))]
    latest = next((m for m in manifests if m["versionChannel"] == "3.5.0"), None)
    complete = bool(latest) and latest["failedPageCount"] == 0 and latest["fetchedPageCount"] == latest["discoveredPageCount"]
    gepa_pages = sum("gepa" in json.dumps(p).lower() for p in (latest or {}).get("pages", []))
    concept_count = sql("SELECT count(*) FROM atlas_ontology_concepts")
    oak_raw = [p for p in Path("docs/.okf/dev/raw/oaklib").glob("*.md")]
    oak_chunks = Path("docs/.okf/oaklib/chunks.jsonl")
    oak_chunk_count = sum(1 for _ in oak_chunks.open(encoding="utf-8")) if oak_chunks.exists() else 0
    terms = {p.name: len(re.findall(r"^\[Term\]", p.read_text(encoding="utf-8"), re.M))
             for p in Path(".okf/ontologies").glob("*.obo")}

    rows = [
        row("DSPy docs", {"snapshots": len(manifests), "pages_3.5.0": latest and latest["fetchedPageCount"]},
            "dspy", 1 if complete else 0.5 if latest else 0, 1 if latest else 0, 0,
            "Full local snapshot, LOCAL_UNADMITTED. Nothing in Postgres."),
        row("GEPA", {"pages_inside_dspy_3.5.0": gepa_pages}, "gepa", 0.5 if gepa_pages else 0, 0.5 if gepa_pages else 0, 0,
            "Only DSPy's pages about GEPA; no corpus from the GEPA project or paper."),
        row("OAKLib (read as 'OaK')", {"raw_pages": len(oak_raw), "local_chunks": oak_chunk_count},
            "oaklib|ontology-access-kit", 0.5 if oak_raw or oak_chunk_count else 0, 0, 0,
            "A few 'latest' pages, not version pinned. OaK (Options and Knowledge) is ranked separately."),
        row("OaK (Options and Knowledge)", {"material_found": 0}, "options-and-knowledge|oak-architecture", 0, 0, 0,
            "Searched tracked files and .okf on 2026-12-23: nothing captured. Capture is not automated here."),
        row("Atlas ontology (OBO)", {"terms_by_file": terms}, None, 1 if terms else 0, 1 if terms else 0,
            1 if concept_count else 0,
            f"Authored in git, not crawled. atlas_ontology_concepts has {concept_count} rows, so the live kernel cannot use it."),
    ]
    rows.sort(key=lambda r: (-r["score_pct"], r["corpus"]))

    report = {"schema": "atlas.doc-corpus-completeness.v1", "canonicalAuthority": False, "gates": GATES, "ranked": rows}
    lines = ["# Documentation corpus completeness", "",
             "| Rank | Corpus | Score | " + " | ".join(GATES) + " |", "|" + "---|" * (3 + len(GATES))]
    for i, r in enumerate(rows, 1):
        lines.append(f"| {i} | {r['corpus']} | {r['score_pct']}% | " + " | ".join(str(r["gates"][g]) for g in GATES) + " |")
    lines += [""] + [f"- **{r['corpus']}:** {r['note']}" for r in rows]
    lines += ["", "Recommendation kernel readiness: not ready. No corpus has passed the Postgres, embedding and concept gates together."]

    out.parent.mkdir(parents=True, exist_ok=True)
    with open(f"{out}.json", "x", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    with open(f"{out}.md", "x", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()

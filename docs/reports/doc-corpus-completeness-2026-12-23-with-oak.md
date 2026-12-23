# Documentation corpus completeness

| Rank | Corpus | Score | captured | pinned | in_postgres | embedded | analysed | concepts |
|---|---|---|---|---|---|---|---|---|
| 1 | Atlas ontology (OBO) | 33% | 1 | 1 | 0 | 0 | 0 | 0 |
| 2 | DSPy docs | 33% | 1 | 1 | 0 | 0 | 0 | 0 |
| 3 | GEPA | 17% | 0.5 | 0.5 | 0 | 0 | 0 | 0 |
| 4 | OAKLib (read as 'OaK') | 8% | 0.5 | 0 | 0 | 0 | 0 | 0 |
| 5 | OaK (Options and Knowledge) | 0% | 0 | 0 | 0 | 0 | 0 | 0 |

- **Atlas ontology (OBO):** Authored in git, not crawled. atlas_ontology_concepts has 0 rows, so the live kernel cannot use it.
- **DSPy docs:** Full local snapshot, LOCAL_UNADMITTED. Nothing in Postgres.
- **GEPA:** Only DSPy's pages about GEPA; no corpus from the GEPA project or paper.
- **OAKLib (read as 'OaK'):** A few 'latest' pages, not version pinned. OaK (Options and Knowledge) is ranked separately.
- **OaK (Options and Knowledge):** Searched tracked files and .okf on 2026-12-23: nothing captured. Capture is not automated here.

Recommendation kernel readiness: not ready. No corpus has passed the Postgres, embedding and concept gates together.

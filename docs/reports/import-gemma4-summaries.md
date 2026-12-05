# Import Gemma4 Summaries

Generated: 2026-12-04T18:59:23.722Z
Mode: dry-run
Input: `.tmp/gemma4-summaries-5k.ndjson`
Accepted rows: 4996
Inserted rows: 0
Duplicate skips: 0
Rejected rows: 2
Status skips: 0
Parse errors: 0
Summary packet export: `.tmp/gemma4-summary-packets.ndjson`

## Sample

- packet:0afd7c4be8a6 | null | 517 chars
- packet:110dda44151b | null | 600 chars
- packet:04e9ff55d7c2 | null | 603 chars
- packet:16fb900669ca | null | 421 chars
- packet:04ea324d6539 | null | 581 chars

## Next Steps

- Run the EmbeddingGemma batch worker over atlas_summary_layers rows without embeddings.
- Mirror canonical feature/source metadata to Qdrant payloads.
- Warm Redis/BitFrost semantic cache from packet and summary rows.
- Materialize chrom97 summary packets from .tmp/gemma4-summary-packets.ndjson.
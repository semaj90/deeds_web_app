## Context

Go search queries the 512-d turbo8 collection, rescores in the 768-d one, checks packet lineage in PostgreSQL, then rescores against FP32. Each stage filters on one workspace revision. Both collection mappings point at `e0a457ea…`; the workspace admitted on 2026-12-24 is `93181392…`.

Plan of 2026-12-24 (`.tmp/review/eg2-turbo8-vector-reuse-plan-20261224-v2.json`):

| Group | Points |
|---|---|
| Missing from Qdrant | 36,040 |
| Can be added | 18,918 |
| Excluded: file not in today's snapshot | 16,079 |
| Excluded: file changed since chunking | 811 |
| Excluded: old 16-character content hash | 232 |
| Planned points Go could return today | 913 |
| Existing points without `workspace_id` | 42,127 |
| Of those, could take new metadata only | 34,360 (Go could return 1,170) |
| Existing points that would need today's revision before a mapping switch | 127,422 |

## Goals / Non-Goals

**Goals:** reuse stored vectors, prove each input, and give an exact rollback list.

**Non-Goals:** embedding, a writer, a mapping switch, packet lineage repair, or a search quality claim.

## Decisions

- **No apply mode.** The planner refuses unknown arguments. A writer needs its own review and approval.
- **Recompute the cohort.** ID lists from earlier runs are never an input.
- **Do not reuse `project_pg18_to_qdrant_turbo16_v1.py` as it stands.** It can write turbo8, but it reads the half-precision column, cannot select a cohort, stamps the chunk's old workspace revision, and would replace the payload of all 135,287 existing points.
- **Keep FP32 claims honest.** The 34,360 metadata-only points came from the half-precision column. A 500-point sample matched FP32 at cosine 0.99994 or higher in both collections. That supports a rebind but does not prove FP32 input.
- **Lineage first.** Adding 18,005 points that Go must discard would use up shortlist places and add nothing to results.

## Risks / Trade-offs

- [Files change after planning] → rerun the planner immediately before a write and compare its ID digest.
- [Switching the mapping before moving existing points hides them] → move the points first, then both mappings, then check with a signed-in search.
- [The 512-d and 768-d collections drift apart] → write both in the same batch order and require identical point IDs at readback.

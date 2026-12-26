# Design: Parent Atlas Kafka Projection Initiative (`PA-KAFKA-001`)

## Objective & Scope Boundary

Isolate the Kafka/CDC projection initiative (`PA-KAFKA-001`) into its own governance home with a four-tool ownership split (Spec Kit, OpenSpec, GSD, `docs/`) and shared identity metadata so it never collides with core Parent Atlas graph/retrieval/GPU work.

- **In scope:** Recording shared identity metadata (`initiative_id: PA-KAFKA-001`, `spec_kit_feature: 111-parent-atlas-kafka-projection`, `proof_status: NOT_PROVEN`) and scoping future sibling changes (`kafka-readiness-audit`, `projection-outbox-contract`, `kafka-outbox-publisher`, `qdrant-projection-consumer`, `studio-kafka-lane`).
- **Non-goals:** Duplicating event schemas/Kafka Connect templates inside OpenSpec, creating Spec Kit or GSD scaffolding implicitly, or absorbing `parent-atlas-graph-retrieval-proof`, `parent-atlas-gpu-sidecar-patch-tournament`, `parent-atlas-okf-knowledge-layers`, or `parent-atlas-kv-cache-adaptation-research`.

## Canonical Owners

- Initiative architecture: Spec Kit (`specs/111-parent-atlas-kafka-projection/` — not yet created).
- Bounded behavioral contracts: OpenSpec (`openspec/changes/`).
- Execution phases: GSD (`.planning/phases/111-...` — not yet created).
- Runtime proofs & reports: `docs/`.

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Initiative isolation | Dedicated `PA-KAFKA-001` slug across all four tools | Folding CDC/Kafka into graph/retrieval/GPU changes |
| Spec placement | Keep OpenSpec scoped to behavioral deltas; architecture in Spec Kit | Duplicating full event schemas across all four tools |

## Constraints & Risks

- **Placeholder status:** `proof_status: NOT_PROVEN`; no Kafka scaffolding exists yet.

## Verification

- Confirm any future sibling change carries all five `PA-KAFKA-001` shared-identity fields.
- `openspec validate parent-atlas-kafka-projection-initiative --type change --strict --no-interactive`.

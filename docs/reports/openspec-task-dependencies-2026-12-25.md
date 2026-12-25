# OpenSpec open-task dependencies (2026-12-25)

Generated read-only from each task's own "depends on / blocked by / requires" text. Unstated dependencies are not listed. Not canonical.

## Totals
```json
{
 "openTasks": 7981,
 "openStatingDependency": 171,
 "edges": 252,
 "edgeStates": {
  "done": 32,
  "open": 208,
  "not found": 9,
  "ambiguous": 3
 },
 "readyAfterDeps": 15,
 "cycles": 0
}
```

## Open tasks blocking the most others
| Blocker | Waiting tasks |
|---|---|
| parent-atlas-contextual-chat-prefill-routing :: CHAT-08 | 5 |
| parent-atlas-workboard-feature-utility-fabric :: ACEPKT-09 | 4 |
| parent-atlas-workboard-feature-utility-fabric :: KPARAM-04 | 4 |
| parent-atlas-contextual-chat-prefill-routing :: CHAT-05 | 3 |
| parent-atlas-contextual-chat-prefill-routing :: CHAT-10 | 3 |
| parent-atlas-contextual-chat-prefill-routing :: CHAT-15 | 3 |
| parent-atlas-contextual-chat-prefill-routing :: CHAT-21 | 3 |
| parent-atlas-contextual-chat-prefill-routing :: CHAT-38 | 3 |
| parent-atlas-contextual-chat-prefill-routing :: CHAT-63 | 3 |
| parent-atlas-task-validation-agentic-repair :: VAL-05 | 3 |
| parent-atlas-workboard-feature-utility-fabric :: NS-3 | 3 |
| parent-atlas-workboard-feature-utility-fabric :: ACEPKT-05 | 3 |
| parent-atlas-workboard-feature-utility-fabric :: ACEPKT-06 | 3 |
| parent-atlas-workboard-feature-utility-fabric :: ACEREC-04 | 3 |
| parent-atlas-code-intel-e2e :: SOURCE-SYMBOL-AUTHORITY-01 | 2 |
| parent-atlas-code-intel-e2e :: AST-LIVE-JOIN-01 | 2 |
| parent-atlas-contextual-chat-prefill-routing :: CHAT-07 | 2 |
| parent-atlas-contextual-chat-prefill-routing :: CHAT-09 | 2 |
| parent-atlas-contextual-chat-prefill-routing :: CHAT-04 | 2 |
| parent-atlas-contextual-chat-prefill-routing :: CHAT-14 | 2 |
| parent-atlas-contextual-chat-prefill-routing :: CHAT-16 | 2 |
| parent-atlas-contextual-chat-prefill-routing :: CHAT-39 | 2 |
| parent-atlas-contextual-chat-prefill-routing :: CHAT-18 | 2 |
| parent-atlas-contextual-chat-prefill-routing :: CHAT-19 | 2 |
| parent-atlas-contextual-chat-prefill-routing :: CHAT-31 | 2 |

## Change -> change (open)
| Edge | Count |
|---|---|
| parent-atlas-ml-graph-retrieval-convergence -> parent-atlas-ace-rlm-bitfrost-integration | 1 |
| parent-atlas-retrieval-logic-convergence -> parent-atlas-retrieval-staging-planes | 1 |
| parent-atlas-tensor-residency-integration -> parent-atlas-candidate-feature-execution-fabric | 1 |
| parent-atlas-gpu-compute-lanes-consolidation -> parent-atlas-ace-rlm-bitfrost-integration | 1 |

## Cycles
none found

## Every stated dependency

### atlas-feature-intelligence
- PACKET-ROUTING-INDEX-01 (openspec/changes/atlas-feature-intelligence/tasks.md:48) -> FI-TITLE-ADDRESS-01 [open]
- FI-03 (openspec/changes/atlas-feature-intelligence/tasks.md:131) -> FI-02 [open]

### courtroom-upload-story-pipeline
- REV-08 (legal/openspec/changes/courtroom-upload-story-pipeline/tasks.md:144) -> REV-03 [done], REV-04 [done]

### parent-atlas-ace-rlm-bitfrost-integration
- SYSTEM-PROMPT-01 (openspec/changes/parent-atlas-ace-rlm-bitfrost-integration/tasks.md:14698) -> CTX-E2E-01 [open]

### parent-atlas-adaptive-backprop-hll-monitoring
- AWM-01-03 (openspec/changes/parent-atlas-adaptive-backprop-hll-monitoring/tasks.md:42) -> ATLAS-SOURCE-REVISION-01 [not found]

### parent-atlas-agentic-file-compiler
- AFC-E2E-02 (openspec/changes/parent-atlas-agentic-file-compiler/tasks.md:1008) -> AFC-E2E-01 [done]

### parent-atlas-agentic-repair-bundle-integration
- T15-EVAL (openspec/changes/parent-atlas-agentic-repair-bundle-integration/tasks.md:269) -> T15-FIT [open]

### parent-atlas-code-intel-e2e
- AST-LIVE-JOIN-01 (openspec/changes/parent-atlas-code-intel-e2e/tasks.md:215) -> SOURCE-SYMBOL-AUTHORITY-01 [open]
- CLANG-SEMANTIC-CHALLENGER-01 (openspec/changes/parent-atlas-code-intel-e2e/tasks.md:221) -> AST-LIVE-JOIN-01 [open]
- CODE-IMPACT-01 (openspec/changes/parent-atlas-code-intel-e2e/tasks.md:229) -> SOURCE-SYMBOL-AUTHORITY-01 [open], AST-LIVE-JOIN-01 [open]
- MCP-CODE-INTEL-01 (openspec/changes/parent-atlas-code-intel-e2e/tasks.md:236) -> CODE-IMPACT-01 [open]

### parent-atlas-compute-rank-cache-eval-dspy-gepa
- GEPA-768-INPUT-01 (openspec/changes/parent-atlas-compute-rank-cache-eval-dspy-gepa/tasks.md:328) -> DSPY-SIDECAR-01 [open], GEPA-VERSION-01 [open], GEPA-HELDOUT-01 [open], GEPA-SHADOW-01 [open]
- DSPY-RECOMMEND-01 (openspec/changes/parent-atlas-compute-rank-cache-eval-dspy-gepa/tasks.md:962) -> GEPA-768-INPUT-01 [open]

### parent-atlas-contextual-chat-prefill-routing
- CHAT-04 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:10) -> CHAT-01 [done]
- CHAT-05 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:11) -> CHAT-01 [done]
- CHAT-06 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:15) -> CHAT-01 [done], CHAT-05 [open]
- CHAT-07 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:16) -> CHAT-06 [open]
- CHAT-08 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:17) -> CHAT-07 [open]
- CHAT-09 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:18) -> CHAT-08 [open]
- CHAT-10 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:19) -> CHAT-09 [open]
- CHAT-11 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:20) -> CHAT-02 [done], CHAT-10 [open]
- CHAT-12 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:24) -> CHAT-04 [open], CHAT-08 [open]
- CHAT-13 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:25) -> CHAT-09 [open]
- CHAT-14 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:26) -> CHAT-13 [open]
- CHAT-15 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:27) -> CHAT-14 [open]
- CHAT-16 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:28) -> CHAT-14 [open]
- CHAT-17 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:29) -> CHAT-15 [open], CHAT-16 [open]
- CHAT-18 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:30) -> CHAT-17 [open], CHAT-39 [open]
- CHAT-19 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:31) -> CHAT-18 [open]
- CHAT-20 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:32) -> CHAT-19 [open]
- CHAT-21 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:33) -> CHAT-10 [open], CHAT-20 [open]
- CHAT-22 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:37) -> CHAT-02 [done], CHAT-08 [open]
- CHAT-23 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:38) -> CHAT-08 [open], CHAT-05 [open]
- CHAT-24 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:39) -> CHAT-23 [open]
- CHAT-25 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:40) -> CHAT-24 [open], CHAT-21 [open]
- CHAT-26 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:41) -> CHAT-25 [open]
- CHAT-27 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:42) -> CHAT-26 [open]
- CHAT-28 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:46) -> CHAT-03 [done], CHAT-08 [open]
- CHAT-29 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:47) -> CHAT-28 [open]
- CHAT-30 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:48) -> CHAT-29 [open]
- CHAT-31 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:49) -> CHAT-30 [open]
- CHAT-32 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:50) -> CHAT-31 [open], CHAT-21 [open]
- CHAT-33 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:51) -> CHAT-31 [open]
- CHAT-34 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:52) -> CHAT-32 [open], CHAT-33 [open]
- CHAT-35 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:56) -> CHAT-01 [done], CHAT-05 [open]
- CHAT-36 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:57) -> CHAT-35 [open]
- CHAT-37 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:58) -> CHAT-36 [open], CHAT-07 [open]
- CHAT-38 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:59) -> CHAT-35 [open]
- CHAT-39 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:60) -> CHAT-38 [open]
- CHAT-40 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:61) -> CHAT-38 [open]
- CHAT-41 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:62) -> CHAT-39 [open], CHAT-40 [open]
- CHAT-42 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:63) -> CHAT-37 [open], CHAT-41 [open]
- CHAT-43 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:67) -> CHAT-03 [done], CHAT-38 [open]
- CHAT-44 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:68) -> CHAT-43 [open]
- CHAT-45 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:69) -> CHAT-44 [open], CHAT-40 [open]
- CHAT-46 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:70) -> CHAT-45 [open], CHAT-19 [open]
- CHAT-47 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:71) -> CHAT-46 [open]
- CHAT-48 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:75) -> CHAT-03 [done], CHAT-11 [open]
- CHAT-49 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:76) -> CHAT-10 [open], CHAT-21 [open]
- CHAT-50 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:77) -> CHAT-49 [open]
- CHAT-51 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:78) -> CHAT-50 [open], CHAT-33 [open]
- CHAT-52 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:79) -> CHAT-48 [open], CHAT-51 [open]
- CHAT-53 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:83) -> CHAT-22 [open], CHAT-15 [open]
- CHAT-54 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:84) -> CHAT-22 [open], CHAT-04 [open]
- CHAT-55 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:85) -> CHAT-54 [open]
- CHAT-56 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:86) -> CHAT-55 [open]
- CHAT-57 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:87) -> CHAT-56 [open], CHAT-53 [open]
- CHAT-58 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:88) -> CHAT-53 [open], CHAT-51 [open], CHAT-18 [open]
- CHAT-59 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:89) -> CHAT-57 [open], CHAT-58 [open], CHAT-16 [open]
- CHAT-60 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:93) -> CHAT-15 [open], CHAT-54 [open]
- CHAT-61 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:94) -> CHAT-60 [open], CHAT-56 [open], CHAT-27 [open]
- CHAT-62 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:95) -> CHAT-61 [open], CHAT-59 [open]
- CHAT-63 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:99) -> CHAT-12 [open], CHAT-27 [open], CHAT-34 [open], CHAT-42 [open], CHAT-47 [open], CHAT-52 [open]
- CHAT-64 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:100) -> CHAT-63 [open]
- CHAT-65 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:101) -> CHAT-63 [open], CHAT-61 [open], CHAT-59 [open]
- CHAT-66 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:102) -> CHAT-64 [open], CHAT-65 [open]
- CHAT-67 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:103) -> CHAT-66 [open], CHAT-62 [open]
- CHAT-68 (openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md:107) -> CHAT-63 [open]

### parent-atlas-deep-research-ingestion
- DISCOVERY-04B (openspec/changes/parent-atlas-deep-research-ingestion/tasks.md:86) -> DOC-06A [done, parent-atlas-versioned-doc-intelligence]

### parent-atlas-gpu-compute-lanes-consolidation
- GPU-PACKET-PASS-01 (sveltekit-frontend/openspec/changes/parent-atlas-gpu-compute-lanes-consolidation/tasks.md:90) -> BITFROST-LIVE-WARM-01 [open, parent-atlas-ace-rlm-bitfrost-integration]
- WB-RANK-01 (sveltekit-frontend/openspec/changes/parent-atlas-gpu-compute-lanes-consolidation/tasks.md:2654) -> WB-CARD-02 [open]

### parent-atlas-gpu-sidecar-patch-tournament
- TOUR-QLORA-GATE-01 (openspec/changes/parent-atlas-gpu-sidecar-patch-tournament/tasks.md:33) -> TOUR-P1-EVAL-01 [open], TOUR-RECEIPT-01 [open]
- ROUTE-03 (openspec/changes/parent-atlas-gpu-sidecar-patch-tournament/tasks.md:352) -> KNN-TOPK-02 [open]
- TOUR-QLORA-02 (openspec/changes/parent-atlas-gpu-sidecar-patch-tournament/tasks.md:469) -> TOUR-QLORA-01 [open]

### parent-atlas-graphify-recovery-proof-ladder
- SRCREF-RECONCILE-01 (openspec/changes/parent-atlas-graphify-recovery-proof-ladder/tasks.md:707) -> SRCREF-HARNESS-01 [open]
- EVID-GAP-03 (openspec/changes/parent-atlas-graphify-recovery-proof-ladder/tasks.md:847) -> EVID-GAP-02 [open]
- EVID-GAP-05 (openspec/changes/parent-atlas-graphify-recovery-proof-ladder/tasks.md:849) -> EVID-GAP-03 [open], EVID-GAP-04 [open]

### parent-atlas-kafka-projection-initiative
- KAFKA-15 (openspec/changes/parent-atlas-kafka-projection-initiative/tasks.md:65) -> KAFKA-05 [open]

### parent-atlas-ml-graph-retrieval-convergence
- TOP10-05 (openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md:3152) -> GAP-GDS-REVISION-01 [open, parent-atlas-ace-rlm-bitfrost-integration]
- TASKNLP-04 (openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md:3256) -> LOG-07 [done, parent-atlas-runtime-log-remediation]
- LOG07-B (openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md:3259) -> LOG07-A [open]
- LOG07-C (openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md:3260) -> LOG07-B [open]
- LOG07-E (openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md:3262) -> LOG07-C [open], LOG07-D [open]

### parent-atlas-multi-agent-wave-plan
- line 101 (openspec/changes/parent-atlas-multi-agent-wave-plan/tasks.md:101) -> PERSISTENCE-DECISION-01 [done, parent-atlas-repair-candidate-feature-matrix]

### parent-atlas-neural-prefill-encoder
- PKG-07 (openspec/changes/parent-atlas-neural-prefill-encoder/tasks.md:232) -> PKG-03 [done], PKG-04 [open], PKG-05 [done], PKG-06 [done]
- G-08 (openspec/changes/parent-atlas-neural-prefill-encoder/tasks.md:3227) -> G-01 [open], G-02 [done], G-03 [done], G-04 [done], G-05 [open], G-06 [open], G-07 [open]

### parent-atlas-nlp-sidecar-feature-compiler
- line 1811 (openspec/changes/parent-atlas-nlp-sidecar-feature-compiler/tasks.md:1811) -> S01-08K [ambiguous]

### parent-atlas-nlp-sidecar-okf-alignment
- WIR-NLP-01 (openspec/changes/parent-atlas-nlp-sidecar-okf-alignment/tasks.md:26) -> DRF-NLP-02 [open], DRF-NLP-03 [open]

### parent-atlas-ontology-kernel
- line 954 (openspec/changes/parent-atlas-ontology-kernel/tasks.md:954) -> OAK-02 [not found], OAK-08 [not found]
- line 995 (openspec/changes/parent-atlas-ontology-kernel/tasks.md:995) -> OAK-00 [not found], OAK-10 [not found]
- NEXT-23 (openspec/changes/parent-atlas-ontology-kernel/tasks.md:5529) -> NEXT-22 [open]

### parent-atlas-repair-candidate-feature-matrix
- line 211 (openspec/changes/parent-atlas-repair-candidate-feature-matrix/tasks.md:211) -> ACE-FSO-02 [not found]
- DOC-TOPK-02 (openspec/changes/parent-atlas-repair-candidate-feature-matrix/tasks.md:225) -> ACE-FSO-02 [not found]
- REC-04 (openspec/changes/parent-atlas-repair-candidate-feature-matrix/tasks.md:1551) -> REC-03 [done]

### parent-atlas-retire-384-lane
- ARC-384-01 (openspec/changes/parent-atlas-retire-384-lane/tasks.md:60) -> DEC-384-03 [open]
- ARC-384-02 (openspec/changes/parent-atlas-retire-384-lane/tasks.md:61) -> ARC-384-01 [open]
- ARC-384-03 (openspec/changes/parent-atlas-retire-384-lane/tasks.md:62) -> ARC-384-02 [open]
- DRP-384-02 (openspec/changes/parent-atlas-retire-384-lane/tasks.md:77) -> DRP-384-01 [open]
- DRP-384-03 (openspec/changes/parent-atlas-retire-384-lane/tasks.md:78) -> DRP-384-01 [open]

### parent-atlas-retrieval-lod-algorithm-taxonomy
- P24-SNAPSHOT-02 (openspec/changes/parent-atlas-retrieval-lod-algorithm-taxonomy/tasks.md:1004) -> P24-LINEAGE-01 [open]
- P24-TEST-LOCK-09 (openspec/changes/parent-atlas-retrieval-lod-algorithm-taxonomy/tasks.md:1011) -> P24-EXIT-08 [open]

### parent-atlas-retrieval-logic-convergence
- SEARCH-FABRIC-05 (openspec/changes/parent-atlas-retrieval-logic-convergence/tasks.md:637) -> DIM-08 [open, parent-atlas-retrieval-staging-planes]
- CACHE-FABRIC-03 (openspec/changes/parent-atlas-retrieval-logic-convergence/tasks.md:649) -> CACHE-FABRIC-02 [open]

### parent-atlas-retrieval-staging-planes
- SPINE-02 (sveltekit-frontend/openspec/changes/parent-atlas-retrieval-staging-planes/tasks.md:393) -> DIM-03 [open]
- SPINE-05 (sveltekit-frontend/openspec/changes/parent-atlas-retrieval-staging-planes/tasks.md:396) -> E2E-SPINE-PROOF-01 [not found]
- ACEPKT-02 (sveltekit-frontend/openspec/changes/parent-atlas-retrieval-staging-planes/tasks.md:402) -> DIM-04 [not found]
- TODO-ENVELOPE-01 (sveltekit-frontend/openspec/changes/parent-atlas-retrieval-staging-planes/tasks.md:608) -> NEXT-01 [ambiguous]

### parent-atlas-runtime-log-remediation
- LOG-16 (openspec/changes/parent-atlas-runtime-log-remediation/tasks.md:36) -> LOG-09 [open], LOG-10 [open]

### parent-atlas-task-validation-agentic-repair
- VAL-02 (openspec/changes/parent-atlas-task-validation-agentic-repair/tasks.md:8) -> VAL-01 [open]
- VAL-03 (openspec/changes/parent-atlas-task-validation-agentic-repair/tasks.md:12) -> VAL-02 [open]
- VAL-04 (openspec/changes/parent-atlas-task-validation-agentic-repair/tasks.md:13) -> VAL-03 [open]
- VAL-05 (openspec/changes/parent-atlas-task-validation-agentic-repair/tasks.md:17) -> VAL-04 [open]
- VAL-06 (openspec/changes/parent-atlas-task-validation-agentic-repair/tasks.md:18) -> VAL-05 [open]
- VAL-07 (openspec/changes/parent-atlas-task-validation-agentic-repair/tasks.md:19) -> VAL-06 [open]
- VAL-08 (openspec/changes/parent-atlas-task-validation-agentic-repair/tasks.md:23) -> VAL-05 [open]
- VAL-09 (openspec/changes/parent-atlas-task-validation-agentic-repair/tasks.md:24) -> VAL-08 [open]
- VAL-10 (openspec/changes/parent-atlas-task-validation-agentic-repair/tasks.md:28) -> VAL-05 [open]
- VAL-11 (openspec/changes/parent-atlas-task-validation-agentic-repair/tasks.md:29) -> VAL-10 [open]
- VAL-12 (openspec/changes/parent-atlas-task-validation-agentic-repair/tasks.md:30) -> VAL-11 [open], VAL-09 [open]
- VAL-13 (openspec/changes/parent-atlas-task-validation-agentic-repair/tasks.md:31) -> VAL-12 [open]
- VAL-14 (openspec/changes/parent-atlas-task-validation-agentic-repair/tasks.md:35) -> VAL-13 [open], VAL-07 [open]

### parent-atlas-tensor-residency-integration
- EXEC-LOD-08 (openspec/changes/parent-atlas-tensor-residency-integration/tasks.md:2299) -> UNIFIED-RESIDENCY-CURRENT-COHORT-ADMISSION-01 [open], REV-OWNER-GRAPH-05B [open, parent-atlas-candidate-feature-execution-fabric]

### parent-atlas-topology-representation-admission
- TOPO-11A (openspec/changes/parent-atlas-topology-representation-admission/tasks.md:477) -> TOPO-11 [open]

### parent-atlas-versioned-doc-intelligence
- DOC-26 (openspec/changes/parent-atlas-versioned-doc-intelligence/tasks.md:1242) -> DOC-02 [done], DOC-27 [ambiguous]
- DOC-BATCH-13 (openspec/changes/parent-atlas-versioned-doc-intelligence/tasks.md:1794) -> DOC-BATCH-10 [open], DOC-BATCH-11 [open], DOC-BATCH-12 [open]

### parent-atlas-workboard-feature-utility-fabric
- NS-3 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:192) -> NS-1 [done]
- NS-4 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:193) -> NS-3 [open]
- NS-6 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:197) -> NS-3 [open]
- WORKBOARD-DATA-EXEC-01 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:382) -> NS-9 [open], NS-3 [open]
- ACEPKT-05 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:740) -> ACEPKT-03 [done]
- ACEPKT-06 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:741) -> ACEPKT-04 [done], ACEPKT-05 [open]
- ACEPKT-07 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:742) -> ACEPKT-04 [done]
- ACEPKT-08 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:743) -> ACEPKT-06 [open]
- ACEPKT-09 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:744) -> ACEPKT-02 [done]
- ACEPKT-10 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:745) -> ACEPKT-09 [open]
- ACEPKT-11 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:746) -> ACEPKT-09 [open], ACEPKT-10 [open]
- ACEPKT-12 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:747) -> ACEPKT-11 [open]
- ACEPKT-13 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:748) -> ACEPKT-11 [open]
- ACEPKT-14 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:756) -> ACEPKT-06 [open], ACEPKT-12 [open]
- ACEPKT-15 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:766) -> ACEPKT-09 [open]
- ACEPKT-16 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:767) -> ACEPKT-09 [open]
- ACEPKT-17 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:768) -> ACEPKT-04 [done], ACEPKT-05 [open]
- ACEPKT-18 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:769) -> ACEPKT-15 [open]
- ACEPKT-19 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:770) -> ACEPKT-05 [open]
- ACEPKT-20 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:771) -> ACEPKT-19 [open]
- ACEPKT-21 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:772) -> ACEPKT-04 [done]
- ACEPKT-22 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:773) -> ACEPKT-07 [open]
- ACEPKT-23 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:774) -> ACEPKT-16 [open], ACEPKT-17 [open], ACEPKT-18 [open], ACEPKT-22 [open]
- ACEPKT-26 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:779) -> ACEPKT-03 [done]
- KPARAM-04 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:794) -> KPARAM-03 [open]
- KPARAM-05 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:796) -> KPARAM-04 [open]
- KPARAM-06 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:797) -> KPARAM-04 [open]
- KPARAM-07 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:798) -> KPARAM-03 [open], KPARAM-04 [open]
- KPARAM-08 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:799) -> KPARAM-05 [open]
- KPARAM-10 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:801) -> KPARAM-08 [open]
- KPARAM-11 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:802) -> ACEPKT-06 [open], ACEPKT-17 [open]
- KPARAM-12 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:803) -> KPARAM-11 [open]
- ACEREC-04 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:819) -> ACEREC-03 [done]
- ACEREC-05 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:820) -> ACEREC-04 [open]
- ACEREC-06 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:821) -> ACEREC-04 [open]
- ACEREC-07 (openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md:822) -> ACEREC-04 [open], KPARAM-04 [open]

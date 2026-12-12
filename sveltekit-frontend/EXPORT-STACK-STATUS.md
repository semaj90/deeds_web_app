# Export Stack Status

**Snapshot date**: July 6, 2026 (Session 109+)
**Current status**: Historical inventory; its completion/readiness claims are superseded by the 2026-12-12 lineage review below.

---

## Summary

This historical inventory records script presence and earlier wiring. Script presence does not prove current corpus eligibility, source admission, or training readiness.

| Script | Status | Dependencies | Purpose |
|--------|--------|--------------|---------|
| **arrow-batch-export.mjs** | ✅ Present | apache-arrow | Serialize to Arrow IPC format |
| **gin-index-accelerate.mjs** | ✅ Present | pg | Create FTS + vector indexes |
| **msgpack-envelope-materialize.mjs** | ✅ Present | msgpack5 | Binary hot cache format |
| **autoencoder-dataset-readiness.mjs** | ✅ **CONTRACT-TESTED** | pg | Review-only EG2/AE candidate inventory; not a QLoRA exporter |
| **slm-agent-event-pubsub.mjs** | ✅ Present | ioredis, amqplib | Event routing for SLM inference |
| **triton-trt-llm-batch-orchestrator.mjs** | ✅ Present | ioredis | TensorRT-LLM + QLoRA adapter swapping |

---

## Tested & Verified ✅

**autoencoder-dataset-readiness.mjs**:
- Current command: `npm run atlas:review:ae-candidate-inventory:analyze`
- This owner produces a review inventory only. Candidate rows are `REVIEW_REQUIRED`, `training_eligible=false`, and `source_authority=NOT_VERIFIED` until independently admitted and labeled.
- The old `atlas:export:qlora:*` names remain compatibility aliases; they do not authorize or create a training-ready QLoRA dataset.
- Historical live counts below are stale and must not be used as current readiness evidence.

---

## Dependencies Required

To enable all export scripts, add these to package.json:

```bash
npm install apache-arrow msgpack5
```

---

## LAYER 1 → Export → LAYER 2 Pipeline

```
LAYER 1 (Identity) ✅ COMPLETE
    ↓
Export Stack (arrow, msgpack, gin-index)
    ↓
Historical autoencoder candidate inventory (not canonical EG2; not training eligible)
    ↓
LAYER 2 (Compiler Output) ⏳ NEEDS ast-grep, lexical, entities
    ↓
Offline training (blocked pending reviewed, revision-pinned examples and held-out evaluation)
```

The historical LAYER 2 action below is retained as an archive of the July plan. Current work is tracked in the Parent Atlas convergence OpenSpec; do not use this page as current execution order or readiness evidence.

---

## npm Scripts Reference

```bash
# Review-only AE candidate inventory (no training eligibility)
npm run atlas:review:ae-candidate-inventory:analyze
npm run atlas:review:ae-candidate-inventory:prepare
npm run atlas:review:ae-candidate-inventory:sample
# Deprecated compatibility aliases; these run the same review-only owner
npm run atlas:export:qlora:analyze
npm run atlas:export:qlora:prepare
npm run atlas:export:qlora:prepare:sample

# SLM Event Pub/Sub (requires Redis + RabbitMQ)
npm run atlas:slm:event-pubsub:listen
npm run atlas:slm:event-pubsub:demo

# TensorRT-LLM Batch Orchestrator (adapter management)
npm run atlas:orchestrator:triton:dry       # Analyze VRAM usage
npm run atlas:orchestrator:triton:start     # Start daemon

# Arrow / GIN / MsgPack (when dependencies installed)
npm run atlas:export:arrow:dry
npm run atlas:export:gin-index:dry
npm run atlas:export:msgpack:dry
```

---

**Created By**: Claude Code (Session 109+ Continuation)  
**Files Created**: 1 (autoencoder-dataset-readiness.mjs)  
**npm Aliases Added**: 13  
**Database Queries**: 4 (coverage analysis via Postgres)

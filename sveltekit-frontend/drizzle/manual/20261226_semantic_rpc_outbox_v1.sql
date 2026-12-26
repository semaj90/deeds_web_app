-- APPLIED 2026-12-26 (operator-approved PG18 transaction; readback confirmed 11/9 cols and 6/6 valid+ready indexes)
-- FB-02: Transactional outbox/inbox tables matching sveltekit-frontend/src/lib/server/ace/transport/inbox-outbox.ts
-- Additive, idempotent DDL. Safe to apply inside a transaction.
-- Never persist hiddenThoughts, chainOfThought, kv_cache, or tensor payloads.

CREATE TABLE IF NOT EXISTS public.semantic_rpc_outbox (
    message_id        uuid        PRIMARY KEY,
    run_id            uuid        NOT NULL,
    method            text        NOT NULL,
    destination       text        NOT NULL,
    payload           jsonb       NOT NULL,
    contract_version  text        NOT NULL,
    idempotency_key   text        NOT NULL UNIQUE,
    status            text        NOT NULL DEFAULT 'pending'
                                  CHECK (status IN ('pending', 'delivered', 'failed', 'expired')),
    attempt_count     integer     NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    created_at        timestamptz NOT NULL DEFAULT NOW(),
    delivered_at      timestamptz
);

CREATE INDEX IF NOT EXISTS semantic_rpc_outbox_pending_idx
    ON public.semantic_rpc_outbox (created_at ASC)
    WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS public.semantic_rpc_inbox (
    message_id        uuid        PRIMARY KEY,
    source            text        NOT NULL,
    method            text        NOT NULL,
    payload           jsonb       NOT NULL,
    contract_version  text        NOT NULL,
    idempotency_key   text        NOT NULL UNIQUE,
    received_at       timestamptz NOT NULL DEFAULT NOW(),
    processed_at      timestamptz,
    processing_status text        NOT NULL DEFAULT 'pending'
                                  CHECK (processing_status IN ('pending', 'processed', 'failed'))
);

CREATE INDEX IF NOT EXISTS semantic_rpc_inbox_pending_idx
    ON public.semantic_rpc_inbox (received_at ASC)
    WHERE processing_status = 'pending';

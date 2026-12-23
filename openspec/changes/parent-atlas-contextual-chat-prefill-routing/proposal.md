# Deliver verified contextual chat in Parent Atlas

## Why

An operator asking “What blocks our DSPy corpus?” should see the same scoped evidence, missing inputs and next task on the first page load, a chat turn and a resumed job. The two existing chat routes select different context. A query-only packet lookup cannot establish who may use it. The stream can announce a saved trace without a confirmed write. A transport health check or a high embedding count answers none of these questions.

## What Changes

- Bind the existing JSON and streaming chat paths to the authenticated verified-context service. Give SSR, hydrated Svelte 5 controls and protected tRPC reads a common view of grants, evidence and failures.
- Resolve current revisions before cache reuse. Compile bounded ACE packets from verified retrieval, qualified relationships and task evidence. Deliver only the admitted context to llama-server.
- Add a durable asynchronous path for long work, resumable events and cancellation. Verify Caddy edge negotiation separately from actual native gRPC method delivery.
- Connect the existing parser, typed CPU reference and optional ATen accelerator to a versioned Protobuf control contract. Preserve the 13-feature ABI and measure parity before enabling acceleration.
- Extend the current admin corpus panel with source-specific inventory, comparable coverage rankings and evidence-linked recommendations. Publish daily inputs through existing Graphify and taskboard owners.
- Add independent acceptance runs for isolation, stale evidence, worker recovery, browser delivery and rollback.

## Capabilities

### New Capabilities

- `contextual-chat-delivery` defines the cross-component observable behavior of one contextual turn and its background work.

### Modified Capabilities

None. Existing transport, evidence, cache and ranking contracts remain with their current owners. This change tests their composition.

## Impact

The expected implementation touches SvelteKit chat, verified context, admin views, PostgreSQL readbacks, queue consumers, Valkey, Caddy, native RPC clients and test fixtures. Existing clients retain their response contracts during rollout. Any required migration or wire change needs a compatibility and rollback test before enablement.

This is a planning change. It does not switch models, upgrade SvelteKit, start services, authorize data writes, enable crawls or mark previously blocked work complete. Start with the [implementation guide](handoff.md), [design](design.md), [requirements](specs/contextual-chat-delivery/spec.md) and [task ledger](tasks.md).

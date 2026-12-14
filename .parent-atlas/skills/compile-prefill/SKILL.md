# compile-prefill

Nominates a cacheable prefill compilation plan (`COMPILE_PREFILL`) bound to a `ContextManifest` checksum, model revision, prompt template revision, and evidence revisions.

- Never owns canonical cache storage or model runtime execution.
- Always sets `canonicalWritesRequested: false`.

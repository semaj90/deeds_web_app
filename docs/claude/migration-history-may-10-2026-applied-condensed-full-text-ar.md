## Migration history (May 10, 2026 — applied) — condensed (full text archived 2026-10-03)

Verbatim original (commands, verification matrix): `docs/archive/claude-md-legacy-reference-2026-10-03.md`. Standing facts: 5 SQL files not in `drizzle/meta/_journal.json` were applied by hand with `docker exec -i legal-ai-postgres psql …` (all `IF NOT EXISTS`); `vlm_image_tags` created; `password_reset_tokens.user_id` uuid→integer. SeaweedFS retargeting is the `SEAWEED_S3_PORT` override in `env.server.ts` (see the Object Storage section). **`PLAYWRIGHT_SKIP_GLOBAL_SETUP=true`** was required while `cases.user_id` was uuid and the global-setup case seed failed; re-check against the current schema before relying on it. Known degradations then: `/cases` empty-state when integer `users.id` meets a uuid `cases.user_id`; ownership filters should use `evidence.uploaded_by` (integer), not `evidence.user_id`.

---


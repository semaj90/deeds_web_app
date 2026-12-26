# Proposal: California codes legal corpus

Written 2026-12-26 from this change's `tasks.md`, after the work was done. `tasks.md` stays the record.

## Why

Before 2026-10-17 the legal library and its search routes existed but held no law.

## What Changes

- Load the official California Legislature bulk feed for five codes (PEN, HSC, CIV, WIC, EVID; 35,102 sections).
- Add the text-search and vector indexes with additive, idempotent manual SQL.
- Embed the chunks and search them from `/library` and `/api/library/search`.

## Non-goals

- No other codes, constitution, federal law, case law or repealed text (LC-DATA-02).
- No claim of production readiness.

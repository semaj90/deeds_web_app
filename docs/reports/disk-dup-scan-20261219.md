# Disk Duplicate Scan — deeds-web-app
**Date:** 2026-12-19
**Scope:** 299,040 source files (excludes heavy/binary dirs) + full-dir size audit
**Method:** SHA-256 content hashing via node walk + node dir-size walks

---

## ⚠️ CRITICAL: DISK NEARLY FULL
- **C: drive — 920 GB used, only 10.44 GB free** (out of 930 GB total).
- The `du` command failed with **os error 112 (not enough space)** when writing to Temp.
- **Urgent action needed** — this is not just a dedup exercise; the system is out of space.

---

## TL;DR
- **9,511 duplicate-content groups** across **62,057 files** (mostly tiny source files).
- Biggest real dupes are **build/model artifacts** already outside git (untracked).
- Heavy dirs total **~34 GB** but are **gitignored** (not in repo, won't bloat git).
- **No safe, high-value dedup action exists** without touching build/model dirs (intentionally retained).
- Report-only; no file changes made.

---

## Disk Usage by Directory (verified via node walk)

| Directory | Size | Tracked by Git? |
|-----------|------|-----------------|
| `models/` | **17,805 MB** (17.8 GB) | No (binary weights gitignored) |
| `deeds_labs/` | **16,346 MB** (16.3 GB) | No (gitignored) |
| `sveltekit-frontend/build/` | **5,537 MB** (5.5 GB) | No (gitignored) |
| `backups/` | **3,507 MB** (3.5 GB) | No (gitignored) |
| `offline-data/` | 643 MB | No (gitignored) |
| `sveltekit-frontend/.svelte-kit/.svelte-check/` | 19 MB | No (gitignored) |
| `packages/parent-atlas/dist/` | 5 MB | No (gitignored) |
| `static/` | 0 MB | — |

**Total heavy dirs: ~34 GB** — all outside git.

---

## Top Duplicate Groups by Size

### 1. `.d.svelte.ts` type-check stubs — 286 copies (largest group)
All identical generated files. Two variants:
- `packages/parent-atlas/dist/core/*.d.ts` (built)
- `sveltekit-frontend/.svelte-kit/.svelte-check/svelte/**/*.d.svelte.ts` (svelte-check output)

**Verified:** 0 tracked files (not in git). Safe to gitignore/clean.

### 2. ONNX model files — 1.5 GB each × 3 locations
- `embed_tokens_q4f16.onnx_data` (1.5GB): `sveltekit-frontend/build/`, `static/`, `triton-model-repository/`
- `decoder_model_merged_q4f16.onnx_data` (1.5GB): same 3 locations

**Verified:** `*.onnx` gitignored in `models/.gitignore`. Not tracked.

### 3. `.engine` TRT files — 1.1 GB each × 3
`NvTensorRTRTXExecutionProvider_*.engine` across:
- `models/embeddinggemma2/onnx-trt-rtx/`
- `deeds_labs/archive/2026-11-29-eg2-rtx-evidence/.tmp/review/...`
- `models/embeddinggemma2/onnx-trt-rtx/ep-context-20261127/`

**Verified:** `deeds_labs/` and `models/` gitignored. Not tracked.

---

## Git Tracking Verification

| Check | Result |
|-------|--------|
| Heavy binary files tracked (gguf/onnx/engine/duckdb/bin) | **0 files** |
| `.d.svelte.ts` stubs tracked | **0 files** |
| `models/` status (untracked) | **Clean** (all gitignored) |
| `deeds_labs/` status (untracked) | **Clean** (all gitignored) |
| Duplicate basenames in git-tracked files | **0** |

**Gitignore coverage confirmed:**
- `.gitignore:529` → `sveltekit-frontend/.svelte-kit/`
- `.gitignore:522` → `dist/` (packages/parent-atlas)
- `.gitignore:523` → `sveltekit-frontend/build/`
- `.gitignore:910` → `deeds_labs/`
- `.gitignore:1023/1035/1100` → selective `models/` patterns
- `models/.gitignore` → `*.gguf`, `*.onnx`, `*.engine`, `*.bin`, etc.

---

## Key Context

| Metric | Value |
|--------|-------|
| Total dup groups | 9,511 |
| Files involved in dups | 62,057 |
| Tracked dir total | 8,671 MB |
| Heavy dirs total (untracked) | ~34,000 MB (34 GB) |
| Duplicate basenames in git-tracked files | 0 |
| Disk free (C:) | **10.44 GB** |

- **All heavy dirs are untracked/gitignored.** These dups are **not** in git and won't bloat the repo.
- Biggest singletons (legitimate, not dups): `hforf.gguf` 5.9GB, ONNX 1.5GB×2, DuckDB 906MB.

---

## Verdict
The real disk hogs are legitimate singletons (models, labs data). The 9,511 dup groups are mostly tiny source files; the only multi-GB dupes are build/model artifacts already outside git. **No safe, high-value dedup action exists** without touching build/model dirs (which are intentionally retained).

**The urgent issue is disk space, not dedup.** C: is nearly full (10.44 GB free). This needs immediate attention — likely via Docker prune, temp cleanup, or moving data to another drive.

---

## Next Steps (if acting)

### Priority 1: Free disk space (URGENT)
- Run `docker builder prune -f` + `docker image prune` (per AGENTS.md)
- Compact `docker_data.vhdx` offline (`wsl --shutdown` + `Optimize-VHD`)
- Clear Windows Temp: `%TEMP%\*`, `$env:TEMP\*`
- Move large dirs to another drive if available

### Priority 2: Repo hygiene (safe, optional)
- Add `.svelte-kit/.svelte-check` and `packages/parent-atlas/dist` to `.gitignore` to stop stub growth (repo-only, safe).
- Re-run scan scripts to confirm.

## Scan Scripts
- `C:\Users\james\.opencode\plan\_contentdup.cjs` (content dup detection)
- `C:\Users\james\.opencode\plan\_du1.cjs` (dir sizes)
- `C:\Users\james\.opencode\plan\_duatlas.cjs` (dir sizes, skipSeg)

## Verification Commands
- `Get-PSDrive C` → disk space status
- `git check-ignore -v <dir>` → gitignore coverage
- `git ls-files "models" "deeds_labs"` → tracked files (should be config only)

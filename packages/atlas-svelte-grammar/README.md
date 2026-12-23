# Atlas Svelte 2026 Tree-sitter Grammar: Evaluation & Packaging Note

## Why Not Just Download the Fork?

1. **Source-Only Distribution**:
   The upstream 2026 fork (`sveltejs/tree-sitter-svelte`) is distributed as source code (`grammar.js`, `src/parser.c`, `src/scanner.c`). Upstream does not publish precompiled native dynamic libraries (`.so` or `.dll`) for arbitrary OS/libc/ABI configurations.
2. **ast-grep & Tree-sitter C ABI Requirement**:
   To load a grammar into `ast-grep` via `customLanguages` or into Python via `tree_sitter.Language(ptr)`, the grammar must be compiled into a native dynamic library exporting the exact C function `tree_sitter_svelte()`.
3. **Reproducibility vs. Quick Evaluation**:
   - For **immediate evaluation**, we compiled `tree-sitter-svelte.so` directly in WSL using GCC 13.3.0 in under 1 second. This enabled instant zero-overhead testing on the 10 baseline components.
   - The **multi-stage Dockerfile** exists purely as a reproducible, immutable packaging recipe. It pins the exact commit (`e36b60c145a4fd52a29e8b40a75174638d61f170`) and compiler environment for automated CI builds without requiring build tools (gcc, binutils, git) in the production `:8095` sidecar or production images.
4. **Current Status**:
   - Pinned source commit: `e36b60c145a4fd52a29e8b40a75174638d61f170` (re-pinned 2026-12-12; the earlier `29886944...` is not found in either upstream repo, and the older `dist/linux-x64/tree-sitter-svelte.so` has unverified provenance). New Linux binary: `dist/linux-x64/tree-sitter-svelte-e36b60c.so` (SHA-256 `72282f98a2e71e87b1faad0e568e773c407e319ea83c0aac7fa4a86625cf13c3`); Svelte 5 fixture parsed with no errors. Docker build from the new pin not re-run.
   - Linux binary: `dist/linux-x64/tree-sitter-svelte.so` (SHA-256: `5137f7e98bcdb8de2cedf62f26befe94b44a609600a74b7cfb08030a2780b133`)
   - Windows binary: `dist/win32-x64/tree-sitter-svelte.dll` (SHA-256 `25a74a5befbd76d29d06e93517975c4d153249962b54cd6f0175096309de8fe1`, per `grammar.lock.json`). Checked 2026-12-22: it reported the same `ERROR` node lines as the Linux build on 1,032 `.svelte` files. Both reject a bare `&` or `>` in page text.
   - Evaluation: 10/10 element count agreement on the baseline; `svelte:*` excluded; status remains `PARTIAL`.

/**
 * Sub-helpers for grouping retrieved chunks by where they came from, so a caller can cap how many
 * results one file or one directory contributes. Pure: no I/O, no scoring, no reordering.
 *
 * TODO(hmm-chunk-classification): classify chunks before grouping (imports, signature, body, test,
 * generated, docs) so a cap can prefer a function body over its file's import block. An HMM/Viterbi
 * pass over a file's ordered chunks is one candidate; reuse `analysis/k-best-viterbi.ts`, which is
 * CHALLENGER_ONLY today. Preconditions before it may affect ranking:
 *   1. real line spans for every chunk in the sequence (many indexed chunks have none);
 *   2. a reviewed, revision-pinned label set with a held-out split;
 *   3. it beats a deterministic AST-kind baseline on that split.
 * Until then, do not emit guessed labels or posterior scores.
 */

/** Stable identity of the file behind a source ref, or null when there is nothing to group on. */
export function fileKey(sourceRef: string | null | undefined): string | null {
  const path = (sourceRef ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/#.*$/, '')
    .replace(/\/{2,}/g, '/')
    .replace(/^(\.\/)+/, '')
    // The index stores app files both with and without the workspace folder.
    .replace(/^sveltekit-frontend\//, '');
  return path || null;
}

/** The file's full parent directory. Never a prefix of it: `src/lib/a` and `src/lib/b` stay distinct. */
export function directoryKey(sourceRef: string | null | undefined): string | null {
  const path = fileKey(sourceRef);
  if (!path) return null;
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '.' : path.slice(0, slash);
}

/**
 * Keeps the first `max` items per key, in input order (pass items already ranked). Items with a
 * null key are always kept. A `max` that is not a positive number disables the cap.
 */
export function capByKey<T>(
  items: readonly T[],
  keyOf: (item: T) => string | null,
  max: number,
): { kept: T[]; dropped: Array<{ item: T; key: string }> } {
  if (!(max > 0)) return { kept: [...items], dropped: [] };
  const counts = new Map<string, number>();
  const kept: T[] = [];
  const dropped: Array<{ item: T; key: string }> = [];
  for (const item of items) {
    const key = keyOf(item);
    if (key === null) {
      kept.push(item);
      continue;
    }
    const count = counts.get(key) ?? 0;
    if (count >= max) {
      dropped.push({ item, key });
      continue;
    }
    counts.set(key, count + 1);
    kept.push(item);
  }
  return { kept, dropped };
}

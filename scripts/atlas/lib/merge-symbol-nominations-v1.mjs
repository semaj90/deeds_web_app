// Preserve lexical order and append exact-symbol nominations without allowing
// conflicting identities for the same physical row.
export function mergeSymbolNominationsV1(lexical, symbols, limit = 25) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 256) throw Error('NOMINATION_LIMIT_INVALID');
  const result = [], byId = new Map(), rejected = new Set();
  for (const row of [...lexical, ...symbols]) {
    if (!row || !['chunkRowId', 'sourceRef', 'sourceRevision', 'workspaceRevision']
      .every(k => typeof row[k] === 'string' && row[k].length)) throw Error('NOMINATION_IDENTITY_INVALID');
    const key = JSON.stringify([row.sourceRef, row.sourceRevision, row.workspaceRevision]);
    if (rejected.has(row.chunkRowId)) continue;
    if (byId.has(row.chunkRowId)) {
      if (byId.get(row.chunkRowId) !== key) {
        rejected.add(row.chunkRowId);
        const index = result.findIndex(r => r.chunkRowId === row.chunkRowId);
        if (index >= 0) result.splice(index, 1);
      }
      continue;
    }
    byId.set(row.chunkRowId, key);
    result.push(row);
  }
  return result.slice(0, limit);
}

/** Restore nomination order after a database join, whose row order is unspecified. */
export function orderQualifiedNominationsV1(rows, requests, limit = 5) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 256) throw Error('NOMINATION_LIMIT_INVALID');
  const positions = new Map(requests.map((row, index) => [row.chunkRowId, index]));
  if (positions.size !== requests.length) throw Error('NOMINATION_DUPLICATE_ID');
  return rows.map(row => {
    const rank = positions.get(row.chunkRowId);
    if (rank === undefined) throw Error('CODE_RETRIEVAL_IDENTITY_MISSING');
    return { ...row, rank };
  }).sort((a, b) => a.rank - b.rank || a.chunkRowId.localeCompare(b.chunkRowId)).slice(0, limit);
}
import { extractQualifiedSymbolQueryTermsV1 } from './qualified-exact-symbol-hit-v1.mjs';

export function symbolNominationTermsV1(query) {
  const terms = extractQualifiedSymbolQueryTermsV1(query);
  if (typeof query !== 'string') return [];
  const exact = query.trim();
  if (terms.length === 1 && terms[0] === exact) return terms;
  return terms.filter(term => /[\p{Ll}][\p{Lu}]|[_$.:#]|^[\p{Lu}]{2,}[\p{Nd}]*$/u.test(term)).slice(0, 16);
}

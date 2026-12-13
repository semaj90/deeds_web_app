// feature_label candidate contract + deterministic tournament (v1, uncalibrated).
// Pure functions only: no database, network or writes. Zod is loaded from the
// sveltekit-frontend install so this script needs no new dependency at the root.
import { createRequire } from 'node:module';
import { rankFeatureLabelCandidatesV1 } from './pass2-feature-label-candidates-v1.mjs';

const require = createRequire(new URL('../../../sveltekit-frontend/package.json', import.meta.url));
const { z } = require('zod');

export const CANDIDATE_METHODS_V1 = ['CURRENT_FEATURE_LABEL', 'DOMAIN_CLASS', 'SYMBOL', 'IDENTIFIER', 'KEYWORD', 'REGISTRY_ALIAS'];

const PACKET_KEY_RE = /^(ace:)?packet:[A-Za-z0-9:_.-]+$/;
const SOURCE_EXT_RE = /\.(cmake|tcl|ts|tsx|js|mjs|cjs|py|svelte|json|md|sql|rs|c|h|cpp|hpp|go|yml|yaml|toml|txt|css|html)$/i;

export const CandidateV1Schema = z.object({
  method: z.enum(CANDIDATE_METHODS_V1),
  label: z.string().trim().min(1).max(512),
  // null = method unavailable for this packet. Never zero-fill a missing score.
  score: z.number().min(0).max(1).nullable(),
  witnesses: z.array(z.object({ field: z.enum(['SYMBOL', 'IMPORT', 'IDENTIFIER', 'KEYWORD']), value: z.string(), alias: z.string() })).optional(),
}).strict();

export const PacketRecordV1Schema = z.object({
  packet_key: z.string().regex(PACKET_KEY_RE, 'packet_key shape'),
  source_ref: z.string().trim().min(1, 'source_ref required'),
  candidates: z.array(CandidateV1Schema).min(1),
}).strict();

export function basenameOf(sourceRef) {
  return String(sourceRef).split(/[\\/]/).pop() ?? '';
}

// True when a label is a file name, not a feature name. Such labels are
// reported and excluded from winning, never silently accepted.
export function isFilenameLikeV1(label, sourceRef) {
  const l = String(label ?? '').trim();
  if (!l) return true;
  if (l === basenameOf(sourceRef)) return true;
  return SOURCE_EXT_RE.test(l);
}

// A label receives at most one vote per distinct normalized observation, even if
// the same token is repeated in multiple columns or several aliases match it.
export function proposeFunctionalLabelsV1(fields, entries, sourceRef) {
  const observed = new Map();
  for (const field of ['SYMBOL', 'IMPORT', 'IDENTIFIER', 'KEYWORD']) {
    for (const token of (fields[field] ?? '').split('|')) {
      const value = token.trim();
      if (!value || value.length > 256 || /^(?:title|proto):|^title[-_][0-9a-f]{8,}$|^[0-9a-f]{16,}$|^[0-9]+$|[\\/]/i.test(value)
        || isFilenameLikeV1(value, sourceRef)) continue;
      const key = value.toLowerCase();
      const previous = observed.get(key);
      if (!previous || (field === previous.field && value < previous.value)) observed.set(key, { field, value });
    }
  }
  const labels = new Map();
  for (const key of [...observed.keys()].sort()) {
    const witness = observed.get(key);
    for (const hit of rankFeatureLabelCandidatesV1({ entries, symbolName: witness.value, limit: entries.length })) {
      if (hit.featureLabelKey === 'general') continue;
      const label = hit.featureLabelKey;
      if (!labels.has(label)) labels.set(label, []);
      labels.get(label).push({ ...witness, alias: hit.matchedAliases[0].alias });
    }
  }
  return [...labels].map(([label, witnesses]) => ({
    method: 'REGISTRY_ALIAS', label, score: witnesses.length / observed.size, witnesses,
  }));
}

// Deterministic tournament: highest available score among non-filename candidates.
// Returns a winner or an explicit null with a reason. Weights are not used in v1.
export function pickFeatureLabelV1(record) {
  const parsed = PacketRecordV1Schema.safeParse(record);
  if (!parsed.success) {
    return { status: 'REJECTED', reason: 'SCHEMA_INVALID', issues: parsed.error.issues.map((i) => i.message) };
  }
  const { packet_key, source_ref, candidates } = parsed.data;
  const eligible = candidates.filter((c) => c.method === 'REGISTRY_ALIAS' && c.witnesses?.length
    && c.score !== null && !isFilenameLikeV1(c.label, source_ref));
  if (eligible.length === 0) {
    const scored = candidates.some((c) => c.score !== null);
    return {
      status: 'NO_WINNER',
      packet_key,
      reason: scored ? 'ONLY_FILENAME_LIKE_OR_UNSCORED_CANDIDATES' : 'NO_SCORED_CANDIDATES',
    };
  }
  eligible.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  const top = eligible[0];
  const tied = eligible.filter((c) => c.score === top.score && c.label !== top.label).length > 0;
  const ranking = { topK: eligible.slice(0, 5), confidence: null, scoreRecipe: 'distinct-observation-coverage-v1' };
  if (tied) return { ...ranking, status: 'TIE', packet_key, reason: 'EQUAL_TOP_SCORE_DIFFERENT_LABELS' };
  return { ...ranking, status: 'WINNER', packet_key, label: top.label, method: top.method, score: top.score };
}

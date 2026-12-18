// Feature-label evidence row, 16D ABI v1. Pure validation, no DB or network.
// Separate from the 13D retrieval scorer ABI and the 16D XGBoost sidecar ABI: do not mix them.
// A missing signal is null with its mask bit 0. Zero is a valid measured value.
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';

const require = createRequire(new URL('../../../sveltekit-frontend/package.json', import.meta.url));
const { z } = require('zod');

export const FL_EVIDENCE_ABI_V1 = 'atlas.feature-label-evidence.v1';
export const FL_EVIDENCE_FEATURES_V1 = Object.freeze([
  'eg2_label_cosine', 'eg2_centroid_cosine', 'bm25_phrase', 'ast_symbol_support',
  'import_support', 'obo_concept_match', 'entity_overlap', 'domain_probability',
  'pagerank_authority', 'ppr_proximity', 'kmeans_term_support', 'community_fit',
  'taxonomy_specificity', 'path_role_support', 'cross_signal_agreement', 'reviewed_prior',
]);
export const FL_METHODS_V1 = Object.freeze([
  'BM25_PHRASE', 'EG2_LABEL', 'CENTROID_TERM', 'AST_SYMBOL', 'IMPORT', 'OBO_CONCEPT',
  'ENTITY', 'DOMAIN', 'GRAPH_NEIGHBOR', 'LABEL_PROPAGATION',
]);
export const FL_NULL_REASONS_V1 = Object.freeze([
  'NOT_COMPUTED', 'SOURCE_EMPTY', 'REVISION_MISMATCH', 'NOT_ADMITTED', 'NOT_APPLICABLE',
]);

const SHA = /^sha256:[0-9a-f]{64}$/;
const unit = z.number().min(0).max(1).nullable();
const featureShape = Object.fromEntries(FL_EVIDENCE_FEATURES_V1.map((n) => [n, unit]));

export const FeatureLabelEvidenceRowV1Schema = z
  .object({
    abi: z.literal(FL_EVIDENCE_ABI_V1),
    packet_key: z.string().trim().min(1),
    source_ref: z.string().trim().min(1),
    source_revision: z.string().regex(SHA),
    feature_revision: z.string().trim().min(1),
    candidate_label: z.string().trim().min(1).max(256),
    candidate_method: z.enum(FL_METHODS_V1),
    features: z.object(featureShape).strict(),
    null_reasons: z.partialRecord(z.enum(FL_EVIDENCE_FEATURES_V1), z.enum(FL_NULL_REASONS_V1)),
  })
  .strict()
  .superRefine((row, ctx) => {
    for (const name of FL_EVIDENCE_FEATURES_V1) {
      const missing = row.features[name] === null;
      const reason = row.null_reasons[name];
      if (missing && !reason) ctx.addIssue({ code: 'custom', path: ['null_reasons', name], message: 'null feature needs a reason' });
      if (!missing && reason) ctx.addIssue({ code: 'custom', path: ['null_reasons', name], message: 'reason given for a measured feature' });
    }
  });

export function signalMaskV1(features) {
  let mask = 0;
  FL_EVIDENCE_FEATURES_V1.forEach((n, i) => { if (features[n] !== null && features[n] !== undefined) mask |= 1 << i; });
  return mask;
}

export function evidenceRowKeyV1(row) {
  return createHash('sha256')
    .update([row.packet_key, row.source_ref, row.candidate_method, row.candidate_label, row.feature_revision].join('\u0000'))
    .digest('hex');
}

// Matches the six-column database identity. Keep V1 stable for historical receipts.
export function evidenceRowKeyV2(row) {
  const r = FeatureLabelEvidenceRowV1Schema.parse(row);
  return createHash('sha256')
    .update(JSON.stringify([
      'atlas.feature-label-evidence-key.v2',
      r.packet_key, r.source_ref, r.source_revision,
      r.candidate_method, r.candidate_label, r.feature_revision,
    ]))
    .digest('hex');
}

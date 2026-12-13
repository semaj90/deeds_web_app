/**
 * EG2 FP32 reference contract (pure, no I/O). Shared verdict logic for the autoencoder
 * readiness probe; mirrors python/train_latent_autoencoder.py (embedding_fp32, fail closed).
 *
 * A halfvec column, or a vector column derived from one, is NOT original FP32 provenance.
 */

export const EG2_FP32_COLUMN = 'embedding_fp32';
export const EG2_FP32_DIMENSIONS = 768;
export const EG2_EXPECTED_DATABASE = 'legal_ai_db';

const VECTOR_TYPE_RE = /^vector\((\d+)\)$/;

/**
 * @param {object} input
 * @param {string} input.database current_database() of the connection
 * @param {string} [input.expectedDatabase]
 * @param {Array<{column_name:string, format_type:string, generation_expression?:string|null, column_default?:string|null}>} input.columns
 * @param {{representationRows:number, fp32NonNull:number, distinctModelRevisions:string[], staleBindingRows:number}} [input.rowStats]
 * @param {{upstream_revision?:string|null}|null} [input.registryRow]
 * @returns {{verdict:string, reasons:string[], ready:boolean}}
 */
export function classifyEg2Fp32Reference(input) {
  const reasons = [];
  const block = (verdict, reason) => {
    reasons.push(reason);
    return { verdict, reasons, ready: false };
  };

  const expectedDatabase = input.expectedDatabase ?? EG2_EXPECTED_DATABASE;
  if (input.database !== expectedDatabase) {
    return block('BLOCKED_WRONG_DATABASE_PROFILE', `database=${input.database} expected=${expectedDatabase}`);
  }

  const col = (input.columns ?? []).find((c) => c.column_name === EG2_FP32_COLUMN);
  if (!col) return block('BLOCKED_CANONICAL_FP32_COLUMN_MISSING', `${EG2_FP32_COLUMN} not found`);

  const m = VECTOR_TYPE_RE.exec(String(col.format_type ?? '').trim());
  if (!m) return block('BLOCKED_FP32_COLUMN_WRONG_TYPE', `type=${col.format_type} (halfvec and other types are not FP32)`);
  if (Number(m[1]) !== EG2_FP32_DIMENSIONS) {
    return block('BLOCKED_FP32_COLUMN_WRONG_DIMENSIONS', `dims=${m[1]} expected=${EG2_FP32_DIMENSIONS}`);
  }

  const derivation = `${col.generation_expression ?? ''} ${col.column_default ?? ''}`.toLowerCase();
  if (/halfvec|\bembedding\b/.test(derivation)) {
    return block('BLOCKED_FP32_DERIVED_FROM_HALFVEC', 'column is generated/defaulted from another embedding; not original FP32');
  }

  const stats = input.rowStats;
  if (!stats || !(stats.representationRows > 0)) {
    return block('BLOCKED_NO_REPRESENTATION_ROWS', 'no rows for the target representation');
  }
  if (stats.fp32NonNull < stats.representationRows) {
    return block('BLOCKED_FP32_NULL_VALUES', `${stats.representationRows - stats.fp32NonNull} null of ${stats.representationRows}`);
  }
  const revisions = stats.distinctModelRevisions ?? [];
  const pinned = input.registryRow?.upstream_revision;
  if (revisions.length !== 1 || !pinned || revisions[0] !== pinned) {
    return block('BLOCKED_MODEL_REVISION_INCOMPATIBLE', `rows=${JSON.stringify(revisions)} registry=${pinned ?? 'none'}`);
  }
  if (stats.staleBindingRows > 0) {
    return block('BLOCKED_STALE_SOURCE_BINDING', `${stats.staleBindingRows} rows with stale or unqualified source binding`);
  }

  return { verdict: 'READY_FP32_REFERENCE_QUALIFIED', reasons: [], ready: true };
}

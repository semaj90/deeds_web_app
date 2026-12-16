/**
 * Selection for BitFrost summary warm-up. Contamination detection is owned by summary-quality-v1;
 * this module only decides which row (if any) may be cached per packet_key. No I/O.
 */
import { analyzeSummaryContaminationV1 } from './summary-quality-v1.mjs';

const LEADING_REASONING_RE = /^\s*(?:thinking process\b|here(?:'|’)s a thinking proc)/i;

export function summaryCacheRejectReasonsV1(value) {
  const text = typeof value === 'string' ? value : '';
  if (!text.trim()) return ['EMPTY_SUMMARY'];
  const reasons = [...analyzeSummaryContaminationV1(text).reasons];
  if (LEADING_REASONING_RE.test(text) && !reasons.includes('REASONING_LEAK')) reasons.push('REASONING_LEAK');
  return reasons;
}

function parseJsonField(value) {
  return typeof value === 'string' ? JSON.parse(value) : (value ?? {});
}

/**
 * @param rows analysis_pass_results rows. Order does not matter.
 * @returns newest cacheable row per packet_key, plus counts of rejected rows by reason.
 */
export function selectNewestCacheableRowsV1(rows) {
  const chosen = new Map();
  const rejected = {};
  let superseded = 0;
  const reject = (reason) => { rejected[reason] = (rejected[reason] ?? 0) + 1; };
  const newestFirst = [...rows].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  for (const row of newestFirst) {
    if (!row.packet_key || !row.output) { reject('MISSING_KEY_OR_OUTPUT'); continue; }
    let output;
    let provenance;
    try {
      output = parseJsonField(row.output);
      provenance = parseJsonField(row.provenance);
    } catch {
      reject('INVALID_JSON');
      continue;
    }
    const reasons = summaryCacheRejectReasonsV1(output.summary);
    if (reasons.length) { reject(reasons[0]); continue; }
    if (chosen.has(row.packet_key)) { superseded++; continue; }
    chosen.set(row.packet_key, { ...row, output, provenance });
  }
  return { selected: [...chosen.values()], rejected, superseded };
}

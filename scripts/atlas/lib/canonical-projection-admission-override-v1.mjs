/**
 * Date-bound operator override for the canonical projection admission gate. Pure: no I/O.
 * Valid only for the exact token AND only on the UTC date the operator approved.
 */
export const ADMISSION_OVERRIDE_ENV = 'ATLAS_GRAPHIFY_ADMISSION_OVERRIDE';
export const APPROVED_OVERRIDE_DATE_UTC = '2026-12-15';

export function evaluateAdmissionOverrideV1(value, now) {
  if (!value) return { active: false, reason: 'NOT_SET' };
  if (value !== `OPERATOR_OVERRIDE_NOT_SAFE_TO_PROJECT:${APPROVED_OVERRIDE_DATE_UTC}`) return { active: false, reason: 'TOKEN_MISMATCH' };
  if (now.toISOString().slice(0, 10) !== APPROVED_OVERRIDE_DATE_UTC) return { active: false, reason: 'EXPIRED' };
  return { active: true, reason: 'OPERATOR_APPROVED' };
}

export const ADMISSION_REUSE_ENV = 'ATLAS_GRAPHIFY_ADMISSION_REUSE_AFTER_MS';
export const ADMISSION_REUSE_MAX_AGE_MS = 5 * 60 * 1000;

/** True only for a report this same daily run produced moments ago. The verdict is still evaluated by the caller. */
export function canReuseAdmissionReportV1({ reuseAfter, reportMtimeMs, nowMs }) {
  const after = Number(reuseAfter);
  if (!reuseAfter || !Number.isFinite(after) || after <= 0 || reportMtimeMs == null) return false;
  return reportMtimeMs >= after && reportMtimeMs <= nowMs && nowMs - reportMtimeMs <= ADMISSION_REUSE_MAX_AGE_MS;
}

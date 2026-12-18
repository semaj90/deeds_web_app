import { createHash } from 'node:crypto';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}
const digest = value => 'sha256:' + createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');

// Observations describe the producer report. They confer no cache reuse or source authority.
export function buildGraphifyDailyStageReceiptsV1(report) {
  if (typeof report.runId !== 'string' || !report.runId.trim() ||
      typeof report.repositoryRevision !== 'string' || !report.repositoryRevision.trim() ||
      !report.stages || typeof report.stages !== 'object' || Array.isArray(report.stages)) {
    throw new Error('GRAPHIFY_STAGE_REPORT_IDENTITY_REQUIRED');
  }
  return Object.entries(report.stages).sort(([a], [b]) => a.localeCompare(b)).map(([stage, observation]) => {
    if (!observation || typeof observation.status !== 'string' ||
        !['PROVEN', 'PARTIAL', 'SKIPPED', 'FAILED', 'BLOCKED'].includes(observation.status)) {
      throw new Error('GRAPHIFY_STAGE_STATUS_INVALID:' + stage);
    }
    const body = {
      schema: 'atlas.graphify-daily-stage-observation.v1',
      runId: report.runId, repositoryRevision: report.repositoryRevision,
      stage, producerStatus: observation.status, observationChecksum: digest(observation),
      canonicalAuthority: false, cacheReuseAuthorized: false, writesPerformed: false,
    };
    return { ...body, receiptChecksum: digest(body) };
  });
}

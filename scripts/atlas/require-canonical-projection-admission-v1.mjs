#!/usr/bin/env node
/**
 * Execute the existing read-only fabric audit and enforce its receipt verdict.
 * The audit intentionally writes a local report but historically exited zero
 * for NOT_SAFE_TO_PROJECT; this wrapper makes that verdict an actual gate.
 *
 * --representation=<id> [--lanes=<a>,<b>] judges live writes for that representation only.
 * Without it, all 11 checks must pass for every representation.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ADMISSION_OVERRIDE_ENV, ADMISSION_REUSE_ENV, canReuseAdmissionReportV1, evaluateAdmissionOverrideV1 } from './lib/canonical-projection-admission-override-v1.mjs';
import { summarizeCanonicalProjectionAdmissionV1 } from './canonical-projection-admission-summary-v1.mjs';

const argument = (name) => process.argv.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);
const representationId = argument('--representation') ?? null;
const lanes = argument('--lanes')?.split(',').filter(Boolean) ?? null;
if (representationId === '' || (lanes && !representationId)) throw new Error('GRAPHIFY_PROMOTION_ADMISSION_REPRESENTATION_REQUIRED');

const root = resolve(import.meta.dirname, '../..');
const reportPath = resolve(root, 'docs/reports', `atlas-canonical-projection-fabric-audit-${new Date().toISOString().slice(0, 10)}.json`);

const reuseAudit = canReuseAdmissionReportV1({
  reuseAfter: process.env[ADMISSION_REUSE_ENV],
  reportMtimeMs: existsSync(reportPath) ? statSync(reportPath).mtimeMs : null,
  nowMs: Date.now(),
});
if (reuseAudit) {
  console.log(`GRAPHIFY_PROMOTION_ADMISSION_REUSING_AUDIT:${reportPath}`);
} else {
  execFileSync(process.execPath, [resolve(root, 'scripts/atlas/audit-canonical-projection-fabric.mjs')], {
    cwd: root,
    stdio: 'inherit',
    timeout: 10 * 60 * 1000,
  });
}

if (!existsSync(reportPath)) {
  throw new Error(`GRAPHIFY_PROMOTION_ADMISSION_REPORT_MISSING:${reportPath}`);
}

const report = JSON.parse(readFileSync(reportPath, 'utf8'));
const summary = summarizeCanonicalProjectionAdmissionV1(report, { representationId, lanes });
const override = evaluateAdmissionOverrideV1(process.env[ADMISSION_OVERRIDE_ENV], new Date());
if (!summary.admitted && override.active) {
	const receiptPath = resolve(root, 'docs/reports', `graphify-admission-override-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
	writeFileSync(receiptPath, `${JSON.stringify({
		schema: 'atlas.graphify-admission-override.v1',
		code: 'GRAPHIFY_PROMOTION_ADMISSION_OVERRIDDEN_BY_OPERATOR',
		admitted: false,
		overridden: true,
		at: new Date().toISOString(),
		summary,
		reportPath,
	}, null, 2)}\n`, { flag: 'wx' });
	console.warn(JSON.stringify({ code: 'GRAPHIFY_PROMOTION_ADMISSION_OVERRIDDEN_BY_OPERATOR', ...summary, receiptPath }, null, 2));
} else if (!summary.admitted) {
	console.error(JSON.stringify({
		code: 'GRAPHIFY_PROMOTION_ADMISSION_BLOCKED',
		...summary,
		reportPath,
	}, null, 2));
	process.exitCode = 1;
	throw new Error('GRAPHIFY_PROMOTION_ADMISSION_BLOCKED');
}

if (summary.admitted) console.log('GRAPHIFY_PROMOTION_ADMISSION_PROVEN');

#!/usr/bin/env node
/**
 * Antigravity GAN Validation Lifecycle Hook (read-only gate)
 *
 * Enforces the gan-validation skill invariants on edit/write/stop events:
 * - Verifies legal/openspec/changes/crime-scene-reconstruction/tasks.md remains well-formed.
 * - Flags any [x] DONE task modified without an accompanying spec/test/report/receipt reference.
 * - Inspects docs/reports/task-attempt-receipts-v1.jsonl (when present) for COMPLETED attempt receipts.
 * - Advisory reporting only: never mutates workspace files or promotes status automatically.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const taskPaths = [
	resolve(repoRoot, 'legal/openspec/changes/crime-scene-reconstruction/tasks.md'),
	resolve(repoRoot, 'openspec/changes/parent-atlas-retrieval-fusion-reachability/tasks.md'),
	resolve(repoRoot, 'openspec/changes/parent-atlas-governed-compute-fabric/tasks.md'),
	resolve(repoRoot, 'openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md'),
];
const reportsDir = resolve(repoRoot, 'docs/reports');
const receiptsPath = resolve(repoRoot, 'docs/reports/task-attempt-receipts-v1.jsonl');

function inspectLatestGanReadonlyReceipt() {
	if (!existsSync(reportsDir)) return null;
	const files = readdirSync(reportsDir)
		.filter((f) => /^gan-readonly-live-proof-v1-.*\.json$/.test(f))
		.sort();
	if (!files.length) return null;
	const latestName = files[files.length - 1];
	try {
		const parsed = JSON.parse(readFileSync(resolve(reportsDir, latestName), 'utf8'));
		const db = parsed?.databaseIdentity;
		const txReadOnly = parsed?.execution?.transactionReadOnly === true;
		return {
			file: `docs/reports/${latestName}`,
			status: parsed?.status ?? null,
			database: db?.database ?? null,
			port: db?.port ?? null,
			transactionReadOnly: txReadOnly,
			noWritesPerformed: parsed?.writesPerformed === false,
			validIdentity: Boolean(db?.database && db?.port && txReadOnly && parsed?.writesPerformed === false),
		};
	} catch {
		return { file: `docs/reports/${latestName}`, validIdentity: false };
	}
}

function readCompletedReceiptKeys() {
	const completed = new Set();
	if (!existsSync(receiptsPath)) return completed;
	const lines = readFileSync(receiptsPath, 'utf8').split(/\r?\n/);
	for (const line of lines) {
		if (!line.trim()) continue;
		try {
			const parsed = JSON.parse(line);
			if (parsed?.result === 'COMPLETED' && typeof parsed.logicalTaskKey === 'string') {
				completed.add(parsed.logicalTaskKey);
			}
		} catch {
			// Skip malformed lines without failing the read-only census.
		}
	}
	return completed;
}

// Advisory only: never affects status or violations, and a load or run failure yields null.
async function readTmpScriptInventory() {
	try {
		const { buildTmpScriptInventory } = await import('./audit-tmp-script-inventory-v1.mjs');
		const inventory = await buildTmpScriptInventory({ repoRoot, sampleLimit: Number.MAX_SAFE_INTEGER }); // uncapped so the set count is exact
		return {
			total: inventory.total,
			similarNameTotal: inventory.similarNameTotal,
			writeLikeTotal: inventory.writeLikeTotal,
			duplicateSetCount: inventory.duplicateSets.length,
		};
	} catch {
		return null;
	}
}

// Advisory only: never affects status or violations, and a load or run failure yields null.
async function readDailyGraphifyGanSummary() {
	try {
		const { buildDailyGraphifyGanAudit } = await import('./audit-daily-graphify-gan-v1.mjs');
		const audit = await buildDailyGraphifyGanAudit({ repoRoot, checkPostgres: false });
		return {
			status: audit.status,
			admittedWorkspaceRevision: audit.admittedWorkspaceRevision,
			violationCodes: audit.violations.map((v) => v.code),
			missingConfigScripts: audit.config?.missingScripts?.length ?? 0,
		};
	} catch {
		return null;
	}
}

async function main() {
	const census = { total: 0, done: 0, partial: 0, open: 0 };
	const unreferencedDoneLines = [];
	const coercedEvidenceLines = [];
	const checkedLinesWithReferences = [];
	for (const tasksPath of taskPaths) {
		if (!existsSync(tasksPath)) continue;
		const relativePath = tasksPath.slice(repoRoot.length + 1).replaceAll('\\', '/');
		const lines = readFileSync(tasksPath, 'utf8').split(/\r?\n/);
		lines.forEach((line, idx) => {
			if (/^\s*-\s*\[x\]/i.test(line)) {
				census.done++;
				census.total++;
				const hasEvidenceRef = /\.(spec|test)\.(ts|js|mjs|py|c|rs)|docs\/reports\/|receipt|sha256:|PASS/i.test(line);
				const entry = { file: relativePath, line: idx + 1, text: line.trim().slice(0, 120) };
				if (!hasEvidenceRef) unreferencedDoneLines.push(entry);
				else checkedLinesWithReferences.push(entry);
				if (/halfvec::vector|cast\s+halfvec\s+to\s+fp32|\b0\s+passed\b/i.test(line)) {
					coercedEvidenceLines.push(entry);
				}
			} else if (/^\s*-\s*\[~\]/.test(line)) {
				census.partial++;
				census.total++;
			} else if (/^\s*-\s*\[ \]/.test(line)) {
				census.open++;
				census.total++;
			}
		});
	}

	const completedReceipts = readCompletedReceiptKeys();
	const latestReadonlyReceipt = inspectLatestGanReadonlyReceipt();
	const violations = [];
	if (unreferencedDoneLines.length > 0) {
		violations.push({
			code: 'DONE_WITHOUT_EVIDENCE_REF',
			count: unreferencedDoneLines.length,
			recommendation: 'Attach spec/test/report/receipt reference or revert [x] to [~]/[ ]',
			samples: unreferencedDoneLines.slice(0, 5)
		});
	}
	if (coercedEvidenceLines.length > 0) {
		violations.push({
			code: 'FORBIDDEN_EVIDENCE_COERCION',
			count: coercedEvidenceLines.length,
			recommendation: 'Never claim halfvec cast as FP32 recovery or 0-passed runs as DONE',
			samples: coercedEvidenceLines.slice(0, 5)
		});
	}

	const tmpScriptInventory = await readTmpScriptInventory();
	const dailyGraphifyGan = await readDailyGraphifyGanSummary();

	console.log(
		JSON.stringify({
			hook: 'gan-validation-gate',
			advisoryOnly: true,
			status: violations.length > 0 ? 'UNSUPPORTED_COMPLETION_CLAIMS'
				: census.done > 0 ? 'REFERENCED_CLAIMS_STILL_REQUIRE_INDEPENDENT_READBACK' : 'CENSUS_CLEAR',
			census,
			advisoryCompletedReceiptKeyCount: completedReceipts.size,
			latestReadonlyReceipt,
			checkedLinesWithReferences: checkedLinesWithReferences.slice(0, 5),
			violations,
			tmpScriptInventory,
			dailyGraphifyGan,
			policy: 'CREATED != WIRED != PROVEN != DONE',
			interpretation: 'Advisory census only. References and TaskAttemptReceiptV1 entries are not independent source, execution, or authorization proof. The hook never marks tasks complete.',
			canonicalAuthority: false,
			writesPerformed: false
		})
	);
}

await main();

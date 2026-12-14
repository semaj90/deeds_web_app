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

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const taskPaths = [
	resolve(repoRoot, 'legal/openspec/changes/crime-scene-reconstruction/tasks.md'),
	resolve(repoRoot, 'openspec/changes/parent-atlas-retrieval-fusion-reachability/tasks.md'),
	resolve(repoRoot, 'openspec/changes/parent-atlas-governed-compute-fabric/tasks.md'),
];
const receiptsPath = resolve(repoRoot, 'docs/reports/task-attempt-receipts-v1.jsonl');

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

function main() {
	const census = { total: 0, done: 0, partial: 0, open: 0 };
	const unreferencedDoneLines = [];
	const checkedLinesWithReferences = [];
	for (const tasksPath of taskPaths) {
		if (!existsSync(tasksPath)) continue;
		const relativePath = tasksPath.slice(repoRoot.length + 1).replaceAll('\\', '/');
		const lines = readFileSync(tasksPath, 'utf8').split(/\r?\n/);
		lines.forEach((line, idx) => {
			if (/^\s*-\s*\[x\]/i.test(line)) {
				census.done++;
				census.total++;
				const hasEvidenceRef = /\.(spec|test)\.(ts|js|mjs|py)|docs\/reports\/|receipt|sha256:/i.test(line);
				const entry = { file: relativePath, line: idx + 1, text: line.trim().slice(0, 120) };
				if (!hasEvidenceRef) unreferencedDoneLines.push(entry);
				else checkedLinesWithReferences.push(entry);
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
	const violations = [];
	if (unreferencedDoneLines.length > 0) {
		violations.push({
			code: 'DONE_WITHOUT_EVIDENCE_REF',
			count: unreferencedDoneLines.length,
			recommendation: 'Attach spec/test/report/receipt reference or revert [x] to [~]/[ ]',
			samples: unreferencedDoneLines.slice(0, 5)
		});
	}

	console.log(
		JSON.stringify({
			hook: 'gan-validation-gate',
			advisoryOnly: true,
			status: violations.length > 0 ? 'UNSUPPORTED_COMPLETION_CLAIMS'
				: census.done > 0 ? 'REFERENCED_CLAIMS_STILL_REQUIRE_INDEPENDENT_READBACK' : 'CENSUS_CLEAR',
			census,
			advisoryCompletedReceiptKeyCount: completedReceipts.size,
			checkedLinesWithReferences: checkedLinesWithReferences.slice(0, 5),
			violations,
			policy: 'CREATED != WIRED != PROVEN != DONE',
			interpretation: 'Advisory census only. References and TaskAttemptReceiptV1 entries are not independent source, execution, or authorization proof. The hook never marks tasks complete.',
			canonicalAuthority: false,
			writesPerformed: false
		})
	);
}

main();

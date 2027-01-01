#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
function option(name, fallback) {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : fallback;
}

const taskFile = option('--task-file', 'legal/openspec/changes/crime-scene-reconstruction/tasks.md');
const receiptFile = option('--pg18-receipt', '.tmp/review/crime-scene-pg18-catalog-readback-20261231-v1.json');
const expectedReceiptSha256 = option('--pg18-receipt-sha256', '');
const outputFile = option('--output', '');
const read = (file) => fs.readFileSync(file, 'utf8');
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

for (const file of [taskFile, receiptFile]) {
	if (!fs.existsSync(file)) throw new Error(`INPUT_MISSING: ${file}`);
}

const taskBytes = read(taskFile);
const receiptBytes = read(receiptFile);
const receiptSha256 = sha256(receiptBytes);
if (expectedReceiptSha256 && expectedReceiptSha256.toLowerCase() !== receiptSha256) {
	throw new Error('PG18_RECEIPT_CHECKSUM_MISMATCH');
}
const receipt = JSON.parse(receiptBytes);
if (receipt.schema !== 'atlas.crime-scene-pg18-catalog-readback.v1' || receipt.writesPerformed !== false) {
	throw new Error('PG18_RECEIPT_CONTRACT_OR_READ_ONLY_GUARD_FAILED');
}

const lines = taskBytes.split(/\r?\n/);
const tablesByName = new Map((receipt.tables ?? []).map((row) => [row.table, row]));
const tasks = Object.entries(receipt.taskMappings ?? {}).map(([taskId, tableNames]) => {
	const taskLines = [];
	const taskIdPattern = new RegExp(`\\b${taskId.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}\\b`);
	lines.forEach((text, index) => {
		if (!taskIdPattern.test(text)) return;
		const checkbox = text.match(/^\s*[-*]\s+\[([xX~ ])\]/);
		taskLines.push({ line: index + 1, ledgerState: checkbox?.[1]?.toLowerCase() === 'x' ? 'CHECKED_DECLARED'
			: checkbox?.[1] === '~' ? 'PARTIAL_DECLARED' : checkbox ? 'OPEN' : 'REFERENCE_ONLY', text: text.trim() });
	});
	const tableEvidence = tableNames.map((name) => {
		const table = tablesByName.get(name);
		return table ? {
			table: name,
			exists: table.exists === true,
			rowCount: table.rowCount ?? null,
			columns: (table.columns ?? []).map(({ name: columnName, type, nullable }) => ({ name: columnName, type, nullable })),
			indexes: (table.indexes ?? []).map(({ name: indexName, definition }) => ({ name: indexName, definition }))
		} : { table: name, exists: false, rowCount: null, columns: [], indexes: [] };
	});
	const pathRefs = [...new Set(taskLines.flatMap(({ text }) =>
		[...text.matchAll(/`([^`]+)`/g)].map((match) => match[1]).filter((value) => value.includes('/') && !value.includes('{'))
	))];
	const resolveRepoRef = (relativePath) => [relativePath, `sveltekit-frontend/${relativePath}`, `legal/${relativePath}`]
		.map((candidate) => path.resolve(process.cwd(), candidate)).find((candidate) => fs.existsSync(candidate)) ?? null;
	const sourceFileEvidence = pathRefs.filter((relativePath) => /\.(?:ts|js|mjs|py|sql)$/i.test(relativePath) && !/^(?:\.tmp|docs)\//i.test(relativePath))
		.map((relativePath) => ({ path: relativePath, resolvedPath: resolveRepoRef(relativePath) }));
	const receiptReferences = pathRefs.filter((relativePath) => /^(?:\.tmp|docs\/reports)\//i.test(relativePath))
		.map((relativePath) => ({ path: relativePath, resolvedPath: resolveRepoRef(relativePath) }));
	const declaredState = taskLines.some((row) => row.ledgerState === 'CHECKED_DECLARED') ? 'CHECKED_DECLARED'
		: taskLines.some((row) => row.ledgerState === 'PARTIAL_DECLARED') ? 'PARTIAL_DECLARED'
			: taskLines.some((row) => row.ledgerState === 'OPEN') ? 'OPEN' : 'UNMARKED';
	return {
		taskId,
		ledgerRows: taskLines,
		sourceFileEvidence,
		receiptReferences,
		pg18: tableEvidence,
		ganEvidenceState: {
			CREATED: sourceFileEvidence.some((file) => file.resolvedPath) ? 'SOURCE_FILE_PRESENT' : 'NOT_EVIDENCED_BY_TASK_ROW',
			WIRED: 'NOT_CHECKED_BY_PG18_CATALOG_RECEIPT',
			PROVEN: tableEvidence.every((table) => table.exists) ? 'PG18_CATALOG_ONLY' : 'PG18_OBJECT_GAP',
			DONE: declaredState === 'CHECKED_DECLARED' ? 'CHECKED_DECLARATION_REQUIRES_ACCEPTANCE_RECEIPT'
				: declaredState === 'PARTIAL_DECLARED' ? 'PARTIAL_DECLARED'
					: declaredState === 'OPEN' ? 'OPEN' : 'UNMARKED'
		}
	};
});

const output = {
	schema: 'atlas.crime-scene-pg18-evidence-summary.v1',
	generatedAtUtc: new Date().toISOString(),
	authority: 'OBSERVATION_ONLY',
	workspaceRevision: process.env.ATLAS_WORKSPACE_REVISION ?? null,
	inputs: {
		taskFile,
		taskFileSha256: sha256(taskBytes),
		pg18Receipt: receiptFile,
		pg18ReceiptSha256: receiptSha256,
		pg18ReceiptChecksumPinned: Boolean(expectedReceiptSha256),
		pg18ReceiptGeneratedAtUtc: receipt.generatedAtUtc ?? null,
		pg18Database: receipt.database ?? null,
		writesPerformed: false
	},
	summary: {
		mappedTasks: tasks.length,
		mappedTables: new Set(tasks.flatMap((task) => task.pg18.map((table) => table.table))).size,
		missingTables: tasks.flatMap((task) => task.pg18.filter((table) => !table.exists).map((table) => `${task.taskId}:${table.table}`)),
		catalogRowsOnly: true,
		taskCheckboxesChanged: false,
		ganEvidenceStates: {
			CREATED: 'Existing source file references are listed per task; catalog objects do not establish app implementation.',
			WIRED: 'Requires call-site/route trace; never inferred from PG18 catalog objects.',
			PROVEN: 'Only the exact PG18 table/column/index/row catalog observations are proven by this receipt; behavior is not.',
			DONE: {
				checkedDeclared: tasks.filter((task) => task.ledgerRows.some((row) => row.ledgerState === 'CHECKED_DECLARED')).length,
				partialDeclared: tasks.filter((task) => !task.ledgerRows.some((row) => row.ledgerState === 'CHECKED_DECLARED') && task.ledgerRows.some((row) => row.ledgerState === 'PARTIAL_DECLARED')).length,
				openOrUnmarked: tasks.filter((task) => !task.ledgerRows.some((row) => ['CHECKED_DECLARED', 'PARTIAL_DECLARED'].includes(row.ledgerState))).length,
				acceptedWithIndependentReceipt: 0,
				acceptanceInferred: false
			}
		}
	},
	tasks
};
const json = JSON.stringify(output, null, 2) + '\n';
if (outputFile) {
	fs.mkdirSync(path.dirname(outputFile), { recursive: true });
	fs.writeFileSync(outputFile, json, 'utf8');
}
process.stdout.write(json);

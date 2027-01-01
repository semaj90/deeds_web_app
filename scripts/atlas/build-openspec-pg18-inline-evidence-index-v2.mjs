#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeOpenSpecWorkspaceRevisionV1 } from './audit-openspec-evidence-fabric-v1.mjs';
import { blockHash, taskBlock } from './lib/wfu-metadata.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sha256 = (bytes) => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;

function resolveOwner(root, reference) {
	const candidates = [reference, `sveltekit-frontend/${reference}`, `sveltekit-frontend/src/lib/${reference}`, `legal/${reference}`];
	for (const relativePath of candidates) {
		const fullPath = path.resolve(root, relativePath);
		if (!fullPath.startsWith(`${root}${path.sep}`) || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) continue;
		const bytes = fs.readFileSync(fullPath);
		const resolvedPath = path.relative(root, fullPath).replaceAll('\\', '/');
		return { path: resolvedPath, resolvedPath, exists: true, byteLength: bytes.length, sha256: sha256(bytes) };
	}
	return null;
}

// Older v3 receipts scored enriched rows but serialized only the historical claims.
// Never emit an undefined presence flag or accept a count copied from the ledger.
export function bindCatalogObservationV2(object, tables) {
	const table = object.kind === 'table' ? object.name : object.table;
	const matches = tables.filter(t => t.name === table);
	if (matches.length !== 1 || !['column', 'table'].includes(object.kind)) throw new Error('CATALOG_BINDING_INVALID');
	const [catalog] = matches;
	const present = catalog.exists === true && (object.kind === 'table' || catalog.columns.some(c => c.name === object.name));
	if (object.present !== present) throw new Error('CATALOG_PRESENCE_MISMATCH');
	if (object.kind === 'column') return { kind: object.kind, table, name: object.name, present, catalog };
	const observedRows = present ? catalog.rowCount : null;
	const rowCountMatches = present && observedRows === object.claimedRows;
	if ((present && !/^\d+$/.test(String(observedRows))) || !/^\d+$/.test(String(object.claimedRows))
		|| object.observedRows !== observedRows || object.rowCountMatches !== rowCountMatches) {
		throw new Error('CATALOG_COUNT_MISMATCH');
	}
	return { kind: object.kind, table, present, catalog, claimedRows: object.claimedRows, observedRows, rowCountMatches };
}

export function buildOpenSpecPg18InlineEvidenceRecordsV2(report, root = ROOT) {
	if (report?.schema !== 'atlas.openspec-pg18-task-catalog-reconciliation.v3' || report.writesPerformed !== false || report.canonicalAuthority !== false) {
		throw new Error('PG18_RECONCILIATION_SCHEMA_OR_AUTHORITY_INVALID');
	}
	if (report.workspaceContentRevision !== computeOpenSpecWorkspaceRevisionV1(root)
		|| report.database?.transaction_read_only !== true || report.database.name !== 'legal_ai_db') throw new Error('STALE_OR_UNSAFE_CENSUS');
	return report.taskEvidence.map((row) => {
		const changeId = row.tasksPath.match(/(?:^|\/)changes\/([^/]+)\/tasks\.md$/)?.[1];
		if (!changeId) throw new Error(`CHANGE_ID_UNRESOLVED:${row.taskId}`);
		if (!/^legal\/openspec\/changes\/[\w-]+\/tasks\.md$/.test(row.tasksPath)) throw new Error('INVALID_TASK_PATH');
		const bytes = fs.readFileSync(path.join(root, row.tasksPath));
		if (sha256(bytes) !== report.sourceFiles[row.tasksPath]) throw new Error('STALE_TASK_FILE');
		if (row.currentTaskMatches === 1 && (row.currentTaskRef !== row.tasksPath + '#L' + row.currentTask.line
			|| blockHash(taskBlock(bytes.toString('utf8').split(/\r?\n/), row.currentTask.line - 1)) !== row.currentTaskBlockHash)) throw new Error('STALE_TASK_BLOCK');
		const objects = row.objects.map(object => bindCatalogObservationV2(object, report.tables));
		const sourceOwners = [...new Set((row.currentTask?.text ?? '').match(/(?:[\w.-]+\/)+[\w.-]+\.(?:ts|tsx|js|mjs|py|cpp|h|sql)/g) ?? [])]
			.map((reference) => resolveOwner(root, reference)).filter(Boolean);
		const lineageExact = row.currentTaskMatches === 1;
		const contextBlob = {
			claimBoundary: 'Catalog schema/aggregate counts and current task source only; no behavior or completion claim.',
			taskText: lineageExact ? row.currentTask.text : null,
			pg18Objects: objects,
			evidenceMask: row.evidenceMask,
			retrievalLineage: row.retrievalLineage,
		};
		return {
			schema: 'atlas.openspec-pg18-inline-evidence.v2',
			recordType: 'catalog-match',
			workspaceRevision: report.workspaceContentRevision,
			revisionScope: 'OPENSPEC_CHANGE_FILES_ONLY',
			changeId,
			taskId: row.taskId,
			ledger: {
				path: row.tasksPath,
				line: lineageExact ? row.currentTask.line : row.historicalTaskLine,
				currentSourceRef: row.currentTaskMatches === 1 ? row.currentTaskRef : null,
				currentLine: row.currentTaskMatches === 1 ? row.currentTask?.line ?? null : null,
				declaredState: row.currentTaskMatches === 1 ? row.currentTask?.state ?? null : null,
				sha256: report.sourceFiles[row.tasksPath],
				taskBlockSha256: row.currentTaskMatches === 1 ? row.currentTaskBlockHash : null,
				text: row.currentTaskMatches === 1 ? row.currentTask?.text ?? null : null,
			},
			mappingReview: {
				method: row.mappingMethod,
				pairJoinEligible: row.pairJoinEligible === true,
				status: lineageExact ? 'EXACT_CURRENT_TASK' : 'CURRENT_TASK_MAPPING_UNRESOLVED',
				reportedLine: row.historicalTaskLine,
				currentLine: lineageExact ? row.currentTask.line : null,
			},
			pg18: {
				database: report.database.name,
				serverVersionNum: report.database.server_version_num,
				objects,
				tables: [...new Set(objects.map((object) => object.table))],
			},
			testEvidence: { status: 'NO_CURRENT_TASK_BOUND_TEST_RECEIPT', passed: null, total: null, receipt: null, receiptSha256: null },
			ganEvidence: {
				CREATED: { status: sourceOwners.length ? 'SOURCE_OWNER_OBSERVED' : 'UNASSESSED', sourceOwners },
				WIRED: { status: 'UNASSESSED' },
				PROVEN: { status: 'UNASSESSED' },
				DONE: { status: 'UNASSESSED' },
			},
			retrievalLineage: row.retrievalLineage,
			evidenceMask: row.evidenceMask,
			sourceOwners,
			deterministicValidation: {
				catalogReferenceScore: row.catalogValidation.score,
				matchedReferences: row.catalogValidation.matchedReferences,
				totalReferences: row.catalogValidation.totalReferences,
				taskAcceptanceScore: null,
				meaning: 'PG18 catalog and aggregate-row-count match only; not implementation acceptance or task completion.',
			},
			admission: 'OBSERVATION_ONLY',
			lineageDisposition: row.currentTaskMatches === 1 ? 'EXACT_CURRENT_TASK' : 'HISTORICAL_CATALOG_MATCH_CURRENT_TASK_UNRESOLVED',
			aceContext: {
				schema: 'atlas.context-manifest.card.v1',
				sourceRef: row.currentTaskMatches === 1 ? row.currentTaskRef : null,
				ConceptID: row.pairJoinEligible ? `openspec-task:${changeId}/${row.taskId}` : `openspec-occurrence:${changeId}/${row.currentTaskBlockHash}`,
				ConfidenceScore: lineageExact ? 1 : 0,
				ContextBlob: contextBlob,
			},
			canonicalAuthority: false,
			taskCompletionAuthority: false,
		};
	});
}

function readArg(name, fallback) {
	const index = process.argv.indexOf(name);
	return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
	const input = readArg('--input', '.tmp/review/openspec-pg18-catalog-evidence-latest.json');
	const output = readArg('--output', '.tmp/review/openspec-pg18-inline-evidence-v2.ndjson');
	const receiptPath = readArg('--receipt', '.tmp/review/openspec-pg18-inline-evidence-index-v2.json');
	const inputBytes = fs.readFileSync(path.resolve(ROOT, input));
	const report = JSON.parse(inputBytes.toString('utf8'));
	const records = buildOpenSpecPg18InlineEvidenceRecordsV2(report, ROOT);
	const outputBytes = Buffer.from(`${records.map((record) => JSON.stringify(record)).join('\n')}\n`, 'utf8');
	const absoluteOutput = path.resolve(ROOT, output);
	const absoluteReceipt = path.resolve(ROOT, receiptPath);
	for (const candidate of [absoluteOutput, absoluteReceipt]) {
		if (!candidate.startsWith(`${ROOT}${path.sep}`)) throw new Error('OUTPUT_PATH_OUTSIDE_WORKSPACE');
		fs.mkdirSync(path.dirname(candidate), { recursive: true });
		if (fs.existsSync(candidate)) throw new Error(`OUTPUT_ALREADY_EXISTS:${path.relative(ROOT, candidate)}`);
	}
	fs.writeFileSync(absoluteOutput, outputBytes, { flag: 'wx' });
	const receipt = {
		schema: 'atlas.openspec-pg18-inline-evidence-index-receipt.v2',
		workspaceRevision: report.workspaceContentRevision,
		generatedAtUtc: new Date().toISOString(),
		input: path.relative(ROOT, path.resolve(ROOT, input)).replaceAll('\\', '/'),
		inputSha256: sha256(inputBytes),
		output: path.relative(ROOT, absoluteOutput).replaceAll('\\', '/'),
		outputSha256: sha256(outputBytes),
		recordCount: records.length,
		crimeSceneRecordCount: records.filter((record) => record.changeId === 'crime-scene-reconstruction').length,
		canonicalAuthority: false,
		writesPerformed: false,
		taskCheckboxesChanged: false,
		acceptanceScoresGenerated: false,
	};
	const receiptBytes = Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
	fs.writeFileSync(absoluteReceipt, receiptBytes, { flag: 'wx' });
	console.log(JSON.stringify({ status: 'OBSERVATION_INDEX_WRITTEN', ...receipt, receiptSha256: sha256(receiptBytes) }, null, 2));
}

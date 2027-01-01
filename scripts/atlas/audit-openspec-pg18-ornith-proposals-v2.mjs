#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blockHash, taskBlock } from './lib/wfu-metadata.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const prefixed = (value) => value?.startsWith('sha256:') ? value.slice(7) : value;
function arg(name, fallback) {
	const index = process.argv.indexOf(name);
	return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const indexPath = arg('--index', '.tmp/review/openspec-pg18-inline-evidence-v2-20270101042900.ndjson');
const indexReceiptPath = arg('--index-receipt', '.tmp/review/openspec-pg18-inline-evidence-index-v2-20270101042900.json');
const proposalPath = arg('--proposals', '.tmp/review/openspec-pg18-ornith-proposals-v2-20270101042900.json');
const outputPath = arg('--output', '.tmp/review/openspec-pg18-ornith-proposals-audit-v2-20270101042900.json');
const indexBytes = fs.readFileSync(path.resolve(ROOT, indexPath));
const receiptBytes = fs.readFileSync(path.resolve(ROOT, indexReceiptPath));
const proposalBytes = fs.readFileSync(path.resolve(ROOT, proposalPath));
const receipt = JSON.parse(receiptBytes.toString('utf8'));
const proposals = JSON.parse(proposalBytes.toString('utf8'));
const records = indexBytes.toString('utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line));
const sourceChecks = new Map();
for (const record of records) {
	const sourcePath = record.ledger.path;
	const fileBytes = fs.readFileSync(path.resolve(ROOT, sourcePath));
	const actualFileHash = `sha256:${digest(fileBytes)}`;
	const lines = fileBytes.toString('utf8').split(/\r?\n/);
	const startLine = record.ledger.currentLine;
	const actualBlockHash = record.ledger.currentSourceRef ? blockHash(taskBlock(lines, startLine - 1)) : null;
	const previous = sourceChecks.get(sourcePath);
	sourceChecks.set(sourcePath, {
		expectedFileSha256: record.ledger.sha256,
		actualFileSha256: actualFileHash,
		fileHashMatches: actualFileHash === record.ledger.sha256,
		currentTaskLineChecks: [ ...(previous?.currentTaskLineChecks ?? []), ...(record.ledger.currentSourceRef ? [{ taskId: record.taskId, line: startLine, expectedBlockSha256: record.ledger.taskBlockSha256, observedLineSha256: actualBlockHash, blockHashMatches: actualBlockHash === record.ledger.taskBlockSha256 }] : []) ],
	});
}
const resultRows = proposals.results ?? [];
const proposalRows = resultRows.flatMap((row) => row.proposals ?? []);
const refs = proposalRows.map((row) => row.packetRef);
const expectedRefs = records.map((_, index) => `PG18-${String(index + 1).padStart(2, '0')}`);
const allowedStages = new Set(['CREATED', 'WIRED', 'BEHAVIORAL_PROOF', 'ACCEPTANCE', 'MAPPING', 'NONE']);
const sourceCheckRows = [...sourceChecks.values()];
const checks = {
	indexReceiptMatchesBytes: prefixed(receipt.outputSha256) === digest(indexBytes),
	proposalInputMatchesIndex: proposals.inputFile === indexPath && prefixed(proposals.inputSha256) === digest(indexBytes),
	proposalReceiptMatches: proposals.indexReceipt === indexReceiptPath && prefixed(proposals.indexReceiptSha256) === digest(receiptBytes),
	allSourceFilesCurrent: sourceCheckRows.every((row) => row.fileHashMatches),
	allCurrentTaskBlocksCurrent: sourceCheckRows.flatMap((row) => row.currentTaskLineChecks).every((row) => row.blockHashMatches),
	proposalOnly: proposals.status === 'PROPOSAL_ONLY' && proposals.authority === 'PROPOSAL_ONLY',
	allBatchesProposalOnly: resultRows.every((row) => row.status === 'PROPOSAL_ONLY'),
	completeUniquePacketCoverage: refs.length === expectedRefs.length && new Set(refs).size === expectedRefs.length && expectedRefs.every((ref) => refs.includes(ref)),
	validGapStages: proposalRows.every((row) => allowedStages.has(row.gapStage)),
	noDatabaseWrites: proposals.databaseWrites === 0,
	noTaskCheckboxChanges: proposals.taskCheckboxesChanged === false,
};
const sourceBoundChecksPass = Object.values(checks).every(Boolean);
const report = {
	schema: 'atlas.openspec-pg18-ornith-proposal-audit.v2',
	generatedAtUtc: new Date().toISOString(),
	status: sourceBoundChecksPass ? 'SOURCE_BOUND_PROPOSAL_ONLY_ACE_ADMISSION_UNPROVEN' : 'PROPOSALS_REJECTED_OR_STALE',
	modelId: proposals.modelId,
	checks,
	counts: {
		indexRecords: records.length,
		crimeSceneRecords: records.filter((row) => row.changeId === 'crime-scene-reconstruction').length,
		proposalRows: proposalRows.length,
		uniquePacketRefs: new Set(refs).size,
		batches: resultRows.length,
		failedBatches: resultRows.filter((row) => row.status !== 'PROPOSAL_ONLY').length,
		currentSourceFiles: sourceCheckRows.length,
		currentTaskLineBindings: sourceCheckRows.flatMap((row) => row.currentTaskLineChecks).length,
	},
	workspaceRevision: receipt.workspaceRevision ?? null,
	contextAdmission: {
		status: 'UNADMITTED_RETRIEVAL_CANDIDATES',
		canonicalAceInjectionEstablished: false,
		reason: 'Live Atlas context returned missing source/workspace revisions and proofUsable=false; local source-bound packets were sent only for advisory gap proposals.',
	},
	inputRefs: { indexPath, indexSha256: `sha256:${digest(indexBytes)}`, indexReceiptPath, indexReceiptSha256: `sha256:${digest(receiptBytes)}`, proposalPath, proposalSha256: `sha256:${digest(proposalBytes)}` },
	sourceChecks: Object.fromEntries(sourceChecks),
	canonicalAuthority: false,
	taskCompletionAuthority: false,
	databaseWrites: 0,
	taskCheckboxesChanged: false,
};
const out = path.resolve(ROOT, outputPath);
if (!out.startsWith(`${ROOT}${path.sep}`) || fs.existsSync(out)) throw new Error('AUDIT_OUTPUT_INVALID_OR_EXISTS');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify({ status: report.status, checks, reportPath: path.relative(ROOT, out).replaceAll('\\', '/'), reportSha256: `sha256:${digest(fs.readFileSync(out))}` }, null, 2));
if (report.status === 'PROPOSALS_REJECTED_OR_STALE') process.exitCode = 1;

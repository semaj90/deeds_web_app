// Read-only inventory of existing EmbeddingGemma 2 TensorRT-RTX evidence.
// Re-verifies every GPU insert run from its raw ONNX Runtime profile with the builder's own verifier,
// hashes the sealed artifacts, and counts stored rows per run in one READ ONLY transaction.
// No GPU, embedding, database writes or service calls. Writes one new report file (never overwrites).
// Usage (repo root): node scripts/atlas/eg2-rtx-evidence-inventory-readonly-v1.mjs --out=docs/reports/<name>.json
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchingProfileNamesV1, verifyGpuRunV1 } from './lib/eg2-reembed-batch-v1.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';
const RUN_DIR = '.tmp/review/eg2-gpu-runs';
const COMPILE_DIR = 'models/embeddinggemma2/onnx-trt-rtx/ep-context-20261127';
const MANIFEST = '.tmp/review/eg2-reembed-manifest-20261129T001042415Z/eligible.ndjson';
const CHECKPOINT = '.tmp/review/eg2-checkpoints/eg2-trt-rtx-v1.json';

const abs = (p) => path.resolve(repoRoot, p);
const rel = (p) => path.relative(repoRoot, p).split(path.sep).join('/');
const frontendRequire = createRequire(abs('sveltekit-frontend/package.json'));
frontendRequire('tsx/cjs/api').register();
const { validateEg2BatchExecutionReceiptV1 } = frontendRequire(abs('sveltekit-frontend/src/lib/server/atlas/execution/topk-execution-receipt-v1.ts'));
const { createLiveSourceFetchPortV1 } = frontendRequire(abs('sveltekit-frontend/src/lib/server/atlas/execution/live-source-fetch-port-v1.ts'));

export function receiptChecksumsValid(receipt) {
	try {
		validateEg2BatchExecutionReceiptV1(receipt);
		return true;
	} catch {
		return false;
	}
}

export function classifyEg2RowProvenanceV1({ receipt, row, run, stored, duplicateClaim = false }) {
	const manifest = receipt?.manifest;
	const receiptValid = receiptChecksumsValid(receipt) && receipt.workflow_id === manifest.taskId &&
		receipt.action_id === manifest.batchRequestId && receipt.representation_revision === (manifest.representationRevision ?? manifest.modelRevision) &&
		receipt.source_snapshot_revision === manifest.admittedWorkspaceRevision;
	// The DB batch receipt is committed atomically with its vectors, while the run JSON is a
	// separate filesystem artifact. The builder persists runId + batchRequestId before opening
	// the PG transaction, so those identities are enough to recover an exact link if the process
	// crashes after COMMIT but before it can append batchReceiptIds to the run file.
	const receiptListedByRun = Boolean(run && run.runId === manifest.runId &&
		run.batchRequestIds?.includes(manifest.batchRequestId) &&
		receipt.execution_id === `eg2-batch:${manifest.runId}:${manifest.batchRequestId}`);
	const acceptanceVerified = Boolean(run && receiptListedByRun && run.profileCheck?.verified &&
		run.acceptance?.status === 'ACCEPTED' && run.acceptance.runSha256Matches && run.acceptance.profileSha256Matches &&
		run.workerInstanceId === manifest.workerInstanceId && run.manifestSha256 === manifest.manifestSha256 &&
		run.modelRevision === manifest.modelRevision && run.representationId === manifest.representationId);
	const storedWireSha256 = stored?.halfvec_wire_hex
		? createHash('sha256').update(Buffer.from(stored.halfvec_wire_hex, 'hex')).digest('hex') : null;
	const exactRowMatch = Boolean(stored && stored.representation_id === manifest.representationId &&
		stored.model_revision === manifest.modelRevision && stored.input_sha256 === row.inputSha256 &&
		storedWireSha256 === row.persistedHalfvecWireSha256);
	const status = !receiptValid ? 'RECEIPT_INVALID'
		: duplicateClaim ? 'DUPLICATE_ROW_CLAIM'
		: !exactRowMatch ? 'DATABASE_ROW_MISMATCH'
		: !run ? 'RUN_RECORD_MISSING'
		: !receiptListedByRun ? 'RUN_RECEIPT_LINK_MISMATCH'
		: !acceptanceVerified ? 'GPU_PROFILE_NOT_ACCEPTED'
		: 'GPU_ROW_VERIFIED';
	return { sourceId: row.sourceId, inputSha256: row.inputSha256, executionId: receipt.execution_id,
		runId: manifest.runId, batchRequestId: manifest.batchRequestId, status,
		rowReceiptChecksumValid: receiptValid, exactStoredInputAndHalfvecMatch: exactRowMatch,
		acceptedRunProfileLinked: acceptanceVerified };
}

export function verifyCurrentEg2SourceSpanV1({ row, sourceFetchPort }) {
	const result = {
		sourceId: row.sourceId,
		sourceRef: row.sourceRef,
		sourceRevision: row.sourceRevision,
		startByte: row.startByte,
		endByte: row.endByte,
		sourceSpanSha256: row.sourceSpanSha256,
		status: 'SOURCE_RECEIPT_INVALID',
	};
	if (!/^[a-f0-9]{64}$/.test(row.sourceFileSha256 ?? '') ||
		row.sourceRevision !== `sha256:${row.sourceFileSha256}` ||
		!Number.isSafeInteger(row.sourceByteLength) || row.sourceByteLength < 0 ||
		!Number.isSafeInteger(row.startByte) || !Number.isSafeInteger(row.endByte) ||
		row.startByte < 0 || row.endByte <= row.startByte || row.endByte > row.sourceByteLength ||
		!/^[a-f0-9]{64}$/.test(row.sourceSpanSha256 ?? '')) return result;
	const bytes = sourceFetchPort.readBytes(row.sourceRef);
	if (!bytes) return { ...result, status: 'SOURCE_BYTES_UNAVAILABLE' };
	const source = Buffer.from(bytes);
	if (source.byteLength !== row.sourceByteLength ||
		createHash('sha256').update(source).digest('hex') !== row.sourceFileSha256) {
		return { ...result, status: 'SOURCE_FILE_CHANGED' };
	}
	if (createHash('sha256').update(source.subarray(row.startByte, row.endByte)).digest('hex') !== row.sourceSpanSha256) {
		return { ...result, status: 'SOURCE_SPAN_MISMATCH' };
	}
	return { ...result, status: 'CURRENT_SOURCE_SPAN_VERIFIED' };
}

export function classifyCanonicalEg2TargetV1({ row, admittedWorkspaceRevision, reportedWorkspaceRevision = null, currentSourceStatus, canonicalRows }) {
	const matches = canonicalRows.filter((candidate) => candidate.id === row.sourceId);
	const target = matches[0] ?? null;
	const exactBindings = matches.filter((candidate) =>
		candidate.binding_workspace_revision === admittedWorkspaceRevision &&
		candidate.binding_source_revision === row.sourceRevision &&
		candidate.binding_checksum === row.bindingChecksum);
	const reportedBindings = reportedWorkspaceRevision ? matches.filter((candidate) =>
		candidate.binding_workspace_revision === reportedWorkspaceRevision) : [];
	const reportedWorkspaceBindingStatus = !reportedWorkspaceRevision ? 'NO_REPORTED_WORKSPACE'
		: reportedBindings.length === 0 ? 'BINDING_MISSING'
		: reportedBindings.length !== 1 ? 'BINDING_AMBIGUOUS'
		: reportedBindings[0].binding_source_revision === row.sourceRevision
			? 'SOURCE_REVISION_MATCH' : 'SOURCE_REVISION_CHANGED';
	const identityStatus = currentSourceStatus !== 'CURRENT_SOURCE_SPAN_VERIFIED' ? 'CURRENT_SOURCE_NOT_VERIFIED'
		: !target ? 'CANONICAL_ROW_MISSING'
		: target.relative_path !== row.sourceRef || target.source_ref !== row.sourceRef ? 'CANONICAL_SOURCE_REF_MISMATCH'
		: target.content_hash !== row.storedChunkHash ? 'CANONICAL_CHUNK_HASH_MISMATCH'
		: exactBindings.length !== 1 ? 'EXACT_RECEIPT_BINDING_NOT_UNIQUE'
		: 'HISTORICAL_BINDING_EXACT';
	const canonicalVectorState = !target ? 'UNAVAILABLE'
		: !target.vector_present ? 'EMPTY'
		: String(target.embedding_model ?? '').startsWith('embeddinggemma:latest') ? 'LEGACY_VECTOR_PRESENT'
		: 'OTHER_VECTOR_PRESENT';
	const vectorText = typeof target?.vector_text === 'string' ? target.vector_text : null;
	const canonicalVectorTextSha256 = vectorText === null ? null
		: `sha256:${createHash('sha256').update(vectorText, 'utf8').digest('hex')}`;
	return {
		sourceId: row.sourceId,
		sourceRef: row.sourceRef,
		receiptWorkspaceRevision: admittedWorkspaceRevision,
		reportedWorkspaceRevision,
		reportedWorkspaceBindingStatus,
		reportedWorkspaceSourceRevision: reportedBindings.length === 1 ? reportedBindings[0].binding_source_revision : null,
		currentSourceStatus,
		identityStatus,
		canonicalVectorState,
		canonicalVectorTextSha256,
		canonicalVectorReadbackStatus: !target || !target.vector_present ? 'NO_VECTOR'
			: canonicalVectorTextSha256 ? 'VECTOR_TEXT_SHA256_READ_BACK' : 'VECTOR_TEXT_UNAVAILABLE',
		canonicalWorkspaceRevision: target?.workspace_revision ?? null,
		canonicalSourceRevision: target?.source_revision ?? null,
		canonicalRepresentationRevision: target?.representation_revision ?? null,
		canonicalEmbeddingModel: target?.embedding_model ?? null,
		requiresReplacementReview: canonicalVectorState !== 'EMPTY' && canonicalVectorState !== 'UNAVAILABLE',
		canonicalWriteAuthorized: false,
	};
}

async function describe(file) {
	const full = abs(file);
	if (!existsSync(full)) return { path: file, present: false };
	const hash = createHash('sha256');
	for await (const chunk of createReadStream(full)) hash.update(chunk);
	return { path: file, present: true, bytes: statSync(full).size, sha256: hash.digest('hex') };
}

function databaseUrl() {
	if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
	for (const envPath of [abs('.env'), abs('sveltekit-frontend/.env')]) {
		if (!existsSync(envPath)) continue;
		const line = readFileSync(envPath, 'utf8').split(/\r?\n/).find((l) => /^\s*DATABASE_URL\s*=/.test(l));
		const value = line?.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '');
		if (value) return value;
	}
	throw new Error('DATABASE_URL_MISSING');
}

async function main() {
	const out = process.argv.find((a) => a.startsWith('--out='))?.slice(6);
	if (!out) throw new Error('OUT_REQUIRED');
	const admissionBytes = readFileSync(abs('docs/reports/workspace-revision-tournament-admission-v1.json'));
	const admission = JSON.parse(admissionBytes.toString('utf8'));
	const reportedWorkspaceRevision = admission.status === 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED'
		&& admission.authority === true && /^sha256:[a-f0-9]{64}$/.test(admission.workspaceRevision ?? '')
		? admission.workspaceRevision : null;

	const runFiles = readdirSync(abs(RUN_DIR)).filter((f) => f.endsWith('.json') && !f.endsWith('.acceptance.json')).sort();
	const runs = [];
	for (const name of runFiles) {
		const runPath = `${RUN_DIR}/${name}`;
		const run = JSON.parse(readFileSync(abs(runPath), 'utf8'));
		const file = await describe(runPath);
		const profileDir = path.dirname(path.resolve(repoRoot, run.profilePrefix));
		let profileCheck;
		let profileFile = null;
		try {
			const profiles = matchingProfileNamesV1(readdirSync(profileDir), path.basename(run.profilePrefix)).map((n) => ({
				name: n,
				bytes: readFileSync(path.join(profileDir, n)),
				mtimeMs: statSync(path.join(profileDir, n)).mtimeMs,
			}));
			const proof = verifyGpuRunV1(run, profiles);
			profileFile = rel(path.join(profileDir, proof.profileName));
			profileCheck = { verified: true, nodeEvents: proof.nodeEvents, providerEvents: proof.providerEvents, profileSha256: proof.profileSha256 };
		} catch (error) {
			profileCheck = { verified: false, reason: String(error.message) };
		}
		let acceptance = null;
		const acceptancePath = `${runPath}.acceptance.json`;
		if (existsSync(abs(acceptancePath))) {
			const record = JSON.parse(readFileSync(abs(acceptancePath), 'utf8'));
			acceptance = {
				...(await describe(acceptancePath)),
				status: record.status,
				verifiedAt: record.verifiedAt,
				runSha256Matches: record.runSha256 === file.sha256,
				profileSha256Matches: profileCheck.verified && record.proof?.profileSha256 === profileCheck.profileSha256,
			};
		}
		runs.push({
			run: name, mode: run.mode, startedAt: run.startedAt, representationId: run.representationId,
			modelRevision: run.modelRevision, manifestSha256: run.manifestSha256,
			runId: run.runId ?? null, batchRequestIds: run.batchRequestIds ?? [], batchReceiptIds: run.batchReceiptIds ?? [],
			workerInstanceId: run.workerInstanceId ?? null,
			embedRequests: run.embedRequests, insertedRows: run.insertedRows,
			file, profileFile, profileCheck, acceptance,
		});
	}

	const { Client } = createRequire(abs('sveltekit-frontend/package.json'))('pg');
	const client = new Client({ connectionString: databaseUrl() });
	await client.connect();
	const apply = runs.filter((r) => r.mode === 'APPLY').sort((a, b) => a.startedAt.localeCompare(b.startedAt));
	let totalRows;
	let unverifiedRows = [];
	let exactRowProvenance = [];
	const verifiedSourceRows = [];
	let canonicalTargetRows = [];
	let provenanceReceiptCount = 0;
	let invalidProvenanceReceiptCount = 0;
	try {
		await client.query('BEGIN TRANSACTION READ ONLY');
		totalRows = (await client.query('SELECT count(*)::int n FROM codebase_chunk_eg2_embeddings WHERE representation_id=$1', [REPRESENTATION_ID])).rows[0].n;
		const receiptResult = await client.query(
			`SELECT execution_id, workflow_id, action_id, compute_backend, representation_revision, source_snapshot_revision,
			        input_checksum, output_checksum, manifest_checksum, manifest
			   FROM atlas_algorithm_execution_receipts
			  WHERE algorithm='embeddinggemma2' AND logical_lane='semantic_768'
		    AND manifest->>'schema'='atlas.eg2-batch-row-provenance.v1'
		    AND manifest->>'representationId'=$1`,
			[REPRESENTATION_ID],
		);
		const rowReceipts = receiptResult.rows;
		provenanceReceiptCount = rowReceipts.length;
		invalidProvenanceReceiptCount = rowReceipts.filter((receipt) => !receiptChecksumsValid(receipt) ||
			receipt.workflow_id !== receipt.manifest?.taskId || receipt.action_id !== receipt.manifest?.batchRequestId ||
			receipt.representation_revision !== (receipt.manifest?.representationRevision ?? receipt.manifest?.modelRevision) ||
			receipt.source_snapshot_revision !== receipt.manifest?.admittedWorkspaceRevision).length;
		for (const [index, run] of apply.entries()) {
			// Runs were sequential, so a run owns the rows created from its start until the next run starts.
			const end = apply[index + 1]?.startedAt ?? '2100-01-01T00:00:00Z';
			const result = await client.query(
				`SELECT source_id::text id, input_sha256 FROM codebase_chunk_eg2_embeddings
				  WHERE representation_id=$1 AND created_at >= $2::timestamptz AND created_at < $3::timestamptz ORDER BY source_id`,
				[REPRESENTATION_ID, run.startedAt, end],
			);
			run.rowsCreatedInWindow = result.rows.length;
			run.rowCountMatchesRunFile = result.rows.length === run.insertedRows;
			run.rowSetSha256 = createHash('sha256').update(result.rows.map((r) => `${r.id}:${r.input_sha256}`).join('\n')).digest('hex');
			if (!run.profileCheck.verified) unverifiedRows.push(...result.rows.map((r) => ({ sourceId: r.id, inputSha256: r.input_sha256, run: run.run })));
		}
		const manifestRows = rowReceipts.flatMap((receipt) => Array.isArray(receipt.manifest?.rows)
			? receipt.manifest.rows.map((row) => ({ receipt, row })) : []);
		const sourceIds = [...new Set(manifestRows.map(({ row }) => row.sourceId).filter((id) => typeof id === 'string'))];
		const storedRows = sourceIds.length === 0 ? [] : (await client.query(
			`SELECT source_id::text AS source_id, representation_id, model_revision,
			        to_jsonb(e)->>'input_sha256' AS input_sha256,
			        encode(halfvec_send(e.embedding), 'hex') AS halfvec_wire_hex
			   FROM codebase_chunk_eg2_embeddings e
			  WHERE source_id = ANY($1::uuid[]) AND representation_id=$2`,
			[sourceIds, REPRESENTATION_ID],
		)).rows;
		const storedByIdentity = new Map(storedRows.map((row) => [`${row.source_id}:${row.representation_id}:${row.model_revision}`, row]));
		const runById = new Map(runs.filter((run) => run.runId).map((run) => [run.runId, run]));
		const claimCounts = new Map();
		for (const { receipt, row } of manifestRows) {
			const key = `${row.sourceId}:${receipt.manifest.representationId}:${receipt.manifest.modelRevision}`;
			claimCounts.set(key, (claimCounts.get(key) ?? 0) + 1);
		}
		exactRowProvenance = manifestRows.map(({ receipt, row }) => {
			const manifest = receipt.manifest;
			const key = `${row.sourceId}:${manifest.representationId}:${manifest.modelRevision}`;
			const run = runById.get(manifest.runId);
			const stored = storedByIdentity.get(key);
			const provenance = classifyEg2RowProvenanceV1({ receipt, row, run, stored, duplicateClaim: (claimCounts.get(key) ?? 0) > 1 });
			if (provenance.status === 'GPU_ROW_VERIFIED') verifiedSourceRows.push({ row, admittedWorkspaceRevision: manifest.admittedWorkspaceRevision });
			return provenance;
		});
		const verifiedIds = [...new Set(verifiedSourceRows.map(({ row }) => row.sourceId))];
		const receiptWorkspaces = [...new Set(verifiedSourceRows.map(({ admittedWorkspaceRevision }) => admittedWorkspaceRevision))];
		if (reportedWorkspaceRevision) receiptWorkspaces.push(reportedWorkspaceRevision);
		canonicalTargetRows = verifiedIds.length === 0 ? [] : (await client.query(
			`SELECT c.id::text AS id, c.relative_path, c.source_ref, c.content_hash,
			        c.workspace_revision, c.source_revision, c.representation_revision,
		        c.embedding_model, c.content_embedding_768 IS NOT NULL AS vector_present,
		        c.content_embedding_768::text AS vector_text,
			        b.workspace_revision AS binding_workspace_revision,
			        b.source_revision AS binding_source_revision,
			        b.binding_checksum
			   FROM public.codebase_chunk_index c
			   LEFT JOIN public.atlas_workspace_source_bindings b
			     ON b.repo_id='deeds-web-app' AND b.canonical_source_ref=c.relative_path
			    AND b.workspace_revision = ANY($2::text[])
			  WHERE c.id = ANY($1::uuid[])
			  ORDER BY c.id, b.workspace_revision, b.source_revision`,
			[verifiedIds, receiptWorkspaces],
		)).rows;
		await client.query('ROLLBACK');
	} finally {
		await client.end();
	}

	const accepted = apply.filter((r) => r.profileCheck.verified && r.rowCountMatchesRunFile &&
		r.acceptance?.status === 'ACCEPTED' && r.acceptance.runSha256Matches && r.acceptance.profileSha256Matches);
	const windowAttributedGpuRows = accepted.reduce((sum, r) => sum + r.rowsCreatedInWindow, 0);
	const attributed = apply.reduce((sum, r) => sum + r.rowsCreatedInWindow, 0);
	const exactGpuVerifiedRows = exactRowProvenance.filter((row) => row.status === 'GPU_ROW_VERIFIED').length;
	const sourceFetchPort = createLiveSourceFetchPortV1({ baseDirectories: [repoRoot] });
	const currentSourceCrosswalk = verifiedSourceRows.map(({ row, admittedWorkspaceRevision }) => ({
		...verifyCurrentEg2SourceSpanV1({ row, sourceFetchPort }),
		admittedWorkspaceRevision,
	}));
	const sourceStatusById = new Map(currentSourceCrosswalk.map((row) => [row.sourceId, row.status]));
	const canonicalPromotionTargets = verifiedSourceRows.map(({ row, admittedWorkspaceRevision }) =>
		classifyCanonicalEg2TargetV1({
			row, admittedWorkspaceRevision, reportedWorkspaceRevision,
			currentSourceStatus: sourceStatusById.get(row.sourceId),
			canonicalRows: canonicalTargetRows,
		}));

	const artifacts = [];
	for (const file of [
		...readdirSync(abs(COMPILE_DIR)).filter((n) => statSync(abs(`${COMPILE_DIR}/${n}`)).isFile()).sort().map((n) => `${COMPILE_DIR}/${n}`),
		MANIFEST, CHECKPOINT,
		...runs.map((r) => r.profileFile).filter(Boolean),
	]) artifacts.push(await describe(file));

	const report = {
		schema: 'atlas.eg2-rtx-evidence-inventory.v1',
		generatedAt: new Date().toISOString(),
		representationId: REPRESENTATION_ID,
		reportedWorkspaceAdmission: {
			receiptSha256: `sha256:${createHash('sha256').update(admissionBytes).digest('hex')}`,
			workspaceRevision: reportedWorkspaceRevision,
			authorityClaim: admission.authority === true,
			trustedCurrentAuthority: false,
		},
		summary: {
			storedRows: totalRows,
			rowsWithReverifiedExclusiveRtxProfile: exactGpuVerifiedRows,
			currentSourceSpanStatuses: Object.fromEntries([...new Set(currentSourceCrosswalk.map((row) => row.status))].map((status) => [status, currentSourceCrosswalk.filter((row) => row.status === status).length])),
			canonicalTargetIdentityStatuses: Object.fromEntries([...new Set(canonicalPromotionTargets.map((row) => row.identityStatus))].map((status) => [status, canonicalPromotionTargets.filter((row) => row.identityStatus === status).length])),
			canonicalTargetVectorStates: Object.fromEntries([...new Set(canonicalPromotionTargets.map((row) => row.canonicalVectorState))].map((status) => [status, canonicalPromotionTargets.filter((row) => row.canonicalVectorState === status).length])),
			canonicalVectorReadbackStatuses: Object.fromEntries([...new Set(canonicalPromotionTargets.map((row) => row.canonicalVectorReadbackStatus))].map((status) => [status, canonicalPromotionTargets.filter((row) => row.canonicalVectorReadbackStatus === status).length])),
			reportedWorkspaceBindingStatuses: Object.fromEntries([...new Set(canonicalPromotionTargets.map((row) => row.reportedWorkspaceBindingStatus))].map((status) => [status, canonicalPromotionTargets.filter((row) => row.reportedWorkspaceBindingStatus === status).length])),
			legacyWindowRowsAttributedToRuns: attributed,
			legacyWindowRowsWithinAcceptedRuns: windowAttributedGpuRows,
			legacyWindowRowsWithoutVerifiedProfile: unverifiedRows.length,
			rowProvenanceReceipts: provenanceReceiptCount,
			invalidRowProvenanceReceipts: invalidProvenanceReceiptCount,
			exactRowProvenanceStatuses: Object.fromEntries([...new Set(exactRowProvenance.map((row) => row.status))].map((status) => [status, exactRowProvenance.filter((row) => row.status === status).length])),
			applyRuns: apply.length,
			acceptedAndReverifiedApplyRuns: accepted.length,
		},
		limits: [
			'Legacy creation-time windows are reported separately and are not counted as exact row-to-run proof.',
			'Exact GPU_ROW_VERIFIED requires a valid row receipt, exact PG input and halfvec digest readback, a matching run/batch link, and an accepted finalized profile.',
			'GPU placement is not source authority, workspace admission, retrieval quality or promotion.',
			'Current source-span readback is scoped to this repository root and does not establish current workspace admission, canonical vector authority, or a task identity.',
			'Canonical target readback describes existing rows and historical receipt bindings; it is not a replacement plan or write grant.',
		],
		runs,
		exactRowProvenance,
		currentSourceCrosswalk,
		canonicalPromotionTargets,
		artifacts,
		unverifiedRows,
		writesPerformed: false,
		canonicalAuthority: false,
	};
	writeFileSync(abs(out), `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
	console.log(JSON.stringify(report.summary));
	console.log(`artifacts present ${artifacts.filter((a) => a.present).length}/${artifacts.length}`);
	console.log(`acceptance links ok ${runs.filter((r) => r.acceptance?.runSha256Matches && r.acceptance?.profileSha256Matches).length}/${runs.filter((r) => r.acceptance).length}`);
	if (attributed !== totalRows) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();

// EG2 recipe-scoped batch writer. DRY-RUN is the default and never calls the embedder.
// APPLY requires an exact reviewed manifest digest, trusted workspace/source authority,
// a matching exclusive GPU lease, and a strict TensorRT-RTX worker. This script does not
// apply schema changes or treat exact disk bytes as workspace admission.
// APPLY rows stay unaccepted until, after stopping that worker, `--verify-gpu-run=<run.json>` accepts
// the profile it wrote. `--check-worker` runs the same checks on 8 chunks without database writes.
// Direct APPLY remains restricted to the exact 100-row canary. Bulk APPLY is accepted only
// for one digest-validated 100-row child of an immutable parent plan, with separate parent scope.
// Bulk: first build an immutable parent with build-eg2-parent-batch-plan-v1.mts, then pass one child
// manifest plus --parent-manifest/--parent-manifest-sha256/--parent-source-manifest/--child-index.
// Child 0 is the exact-100 canary; later children require --canary-run and --canary-acceptance.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
	assert100RowApplyCohortV1,
	assertEg2ParentChildBatchLimitV1,
	tokenizeInBoundedBatchesV1,
	selectEg2ResumeEntriesV1,
	assertEg2ParentBatchApplyV1,
	assertEg2ParentGrantSourceCoverageV1,
	eg2EntrySourceRefV1,
	assertEg2ParentConservationV1,
	parseManifestV1,
	validateEg2ParentBatchPlanV1,
	validateEg2ProvenanceCohortV1,
	validateCheckpointV1,
	validateEmbeddingResponseV1,
	decodeEmbeddingHttpBodyV1,
	createRunGuardsV1,
	cosineV1,
	matchingProfileNamesV1,
	recipeFromCompileReceiptV1,
	sha256Hex,
	validateWorkerHealthV1,
	verifyGpuRunV1,
	persistBatchWithConflictHandlingV1,
	verifyPersistedRecipeRowV1,
	verifyZeroWorkResumeV1,
	validateManifestSourceRowV1,
	validateTokenizeResponseV1,
	planAdaptiveTokenBatchesV1,
	validateGpuLeaseV1,
	eg2RetitleRowStateV1,
} from './lib/eg2-reembed-batch-v1.mjs';
import {
	buildEg2BatchExecutionReceiptV1,
	persistEg2BatchExecutionReceiptV1,
} from '../../sveltekit-frontend/src/lib/server/atlas/execution/topk-execution-receipt-v1.ts';
import { assertCanonicalWriteAuthorized } from './lib/admission-write-guard-v1.mjs';
import { createEg2BlockedApplyReceiptV1, eg2BindingSourceRefSqlV1, resolveEg2BoundSourceRefV1, EG2_WRITE_OPERATION_SCOPE_V1, evaluateEg2WriteAuthorityV1, loadActiveActorWorkspaceGrantV1, readContainedSourceBytesV1, verifyEg2BindingDerivedChunkProvenanceV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { requireNonEmptyEmbeddingBatchV1, isValidEmbeddingVectorV1, assertEg2WorkerBatchVectorsV1 } from './lib/embedding-input-guard-v1.mjs';
import { encodeRetrievalDocument, EMBEDDINGGEMMA2_BASE_MODEL_ID, EMBEDDINGGEMMA2_CORPUS_PROMPT_REVISION_V1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.ts';
import { resolveTrustedWorkspaceAuthorityV1, type TrustedWorkspaceAuthorityV1 } from '../../sveltekit-frontend/src/lib/server/retrieval/trusted-workspace-authority-v1.ts';

const require = createRequire(path.resolve('sveltekit-frontend/package.json'));
const { Client } = require('pg');
const { decode: decodeMessagePack } = require('@msgpack/msgpack');

function flag(name: string): string | undefined {
	const prefix = `--${name}=`;
	const value = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
	return value?.slice(prefix.length);
}

// Requested per-call batch, validated before any other argument so bad values fail fast.
// Conservative default is 4 to match the RTX launcher's VRAM-safe default. Each call is capped at the worker's
// advertised max_batch via Math.min(batchSize, worker.maxBatch).
const requestedBatchSize = Number(flag('batch') ?? '4');
if (!Number.isSafeInteger(requestedBatchSize) || requestedBatchSize < 1 || requestedBatchSize > 32) {
	throw new Error('EG2_BATCH_INVALID');
}
const batchSize = requestedBatchSize;

function requiredFlag(name: string): string {
	const value = flag(name)?.trim();
	if (!value) throw new Error(`EG2_REQUIRED_FLAG --${name}`);
	return value;
}

function loadDatabaseUrl(repoRoot: string): string {
	if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
	const envPath = existsSync(path.join(repoRoot, 'sveltekit-frontend/.env'))
		? path.join(repoRoot, 'sveltekit-frontend/.env')
		: path.join(repoRoot, '.env');
	const line = readFileSync(envPath, 'utf8').split(/\r?\n/).find((item) => /^\s*DATABASE_URL\s*=/.test(item));
	const value = line?.slice(line.indexOf('=') + 1).trim().replace(/^(["'])(.*)\1$/, '$2');
	if (!value) throw new Error('DATABASE_URL missing in environment or local .env');
	return value;
}

function assertGpuLeaseForWorker(verifyGpuIdentity = false) {
	const expectedOwner = flag('gpu-lease-owner')?.trim();
	if (!expectedOwner) throw new Error('EG2_GPU_LEASE_OWNER_REQUIRED');
	const leasePath = path.resolve('.tmp', 'atlas', 'gpu-vram-lease.json');
	let lease: unknown;
	try {
		lease = JSON.parse(readFileSync(leasePath, 'utf8').replace(/^\uFEFF/, ''));
	} catch {
		throw new Error('EG2_GPU_LEASE_UNAVAILABLE');
	}
	const validated = validateGpuLeaseV1(lease, { expectedOwner });
	if (verifyGpuIdentity) {
		const currentGpu = execFileSync('nvidia-smi', ['--query-gpu=uuid', '--format=csv,noheader,nounits'], { encoding: 'utf8', timeout: 10_000 }).trim().split(/\r?\n/)[0];
		if (currentGpu !== validated.gpuIdentity) throw new Error('EG2_GPU_LEASE_GPU_IDENTITY_MISMATCH');
	}
	return validated;
}

async function postJson(url: string, body: unknown, timeoutMs = 90_000): Promise<any> {
	const response = await fetch(url, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(timeoutMs),
	});
	if (!response.ok) throw new Error(`EG2_WORKER_HTTP_${response.status} url=${url}`);
	return response.json();
}

async function postEmbeddingResponse(
	url: string,
	body: unknown,
	binary: boolean,
): Promise<{ format: 'ARPC_MSGPACK_FLOAT32_LE_V1' | 'JSON'; body: Uint8Array }> {
	const response = await fetch(url, {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			accept: binary ? 'application/vnd.atlas.arpc;version=1' : 'application/json',
		},
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(180_000),
	});
	if (!response.ok) throw new Error(`EG2_WORKER_HTTP_${response.status} url=${url}`);
	const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
	const responseBytes = new Uint8Array(await response.arrayBuffer());
	if (contentType === 'application/vnd.atlas.arpc') {
		if (!binary) throw new Error('EG2_UNREQUESTED_BINARY_RESPONSE');
		return { format: 'ARPC_MSGPACK_FLOAT32_LE_V1', body: responseBytes };
	}
	if (binary) throw new Error('EG2_BINARY_RESPONSE_NOT_NEGOTIATED');
	if (contentType !== 'application/json') throw new Error('EG2_JSON_RESPONSE_CONTENT_TYPE_INVALID');
	return { format: 'JSON', body: responseBytes };
}

async function getJson(url: string): Promise<any> {
	const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
	if (!response.ok) throw new Error(`EG2_WORKER_HEALTH_HTTP_${response.status}`);
	return response.json();
}

/** Offline step, run after the worker has stopped. Reads local files only; no database or worker. */
function verifyGpuRun(runPath: string) {
	const runBytes = readFileSync(runPath);
	const run = JSON.parse(runBytes.toString('utf8'));
	const directory = path.dirname(String(run.profilePrefix));
	const names = matchingProfileNamesV1(readdirSync(directory), path.basename(String(run.profilePrefix)));
	const proof = verifyGpuRunV1(run, names.map((name: string) => {
		const file = path.join(directory, name);
		return { name, bytes: readFileSync(file), mtimeMs: statSync(file).mtimeMs };
	}));
	const acceptance = {
		schema: 'atlas.eg2-gpu-run-acceptance.v1', status: 'ACCEPTED', verifiedAt: new Date().toISOString(),
		runSha256: sha256Hex(runBytes), workerInstanceId: run.workerInstanceId, mode: run.mode,
		embedRequests: run.embedRequests, insertedRows: run.insertedRows, proof,
	};
	writeFileSync(`${runPath}.acceptance.json`, JSON.stringify(acceptance, null, 2) + '\n', { flag: 'wx' });
	console.log(JSON.stringify(acceptance, null, 2));
}

function assertPreviousRunAccepted(runPath: string) {
	const acceptancePath = `${runPath}.acceptance.json`;
	let accepted = false;
	if (existsSync(runPath) && existsSync(acceptancePath)) {
		const record = JSON.parse(readFileSync(acceptancePath, 'utf8'));
		accepted = record.status === 'ACCEPTED' && record.runSha256 === sha256Hex(readFileSync(runPath));
	}
	if (!accepted) throw new Error(`EG2_PREVIOUS_RUN_NOT_GPU_VERIFIED run=${runPath}`);
}

const verifyRunPath = flag('verify-gpu-run');
if (verifyRunPath) {
	verifyGpuRun(path.resolve(verifyRunPath));
	process.exit(0);
}
const repoRoot = path.resolve('.');
const applyWrites = process.argv.includes('--apply');
// Title the document with the plain relative path instead of the bound source ref. Source bytes,
// bindings and grants still use the source ref. Replaces only an exact source-ref-titled pre-image.
const retitle = process.argv.includes('--retitle-relative-path');
// Run the whole apply path, then roll every transaction back and leave the checkpoint alone.
const rehearse = process.argv.includes('--rehearse');
if (rehearse && !applyWrites) throw new Error('EG2_REHEARSE_REQUIRES_APPLY');
const titleForV1 = (row: any, sourceRef: string) => (retitle ? String(row.relative_path) : sourceRef);
const checkWorker = process.argv.includes('--check-worker');
const parentSessionMode = process.argv.includes('--parent-session');
const canaryCheckpointPath = path.resolve(repoRoot, '.tmp/review/eg2-checkpoints/eg2-trt-rtx-canary-authorized.json');
if (applyWrites && checkWorker) throw new Error('EG2_APPLY_AND_CHECK_WORKER_ARE_EXCLUSIVE');
if (parentSessionMode && !applyWrites) throw new Error('EG2_PARENT_SESSION_REQUIRES_APPLY');
// Cast on the initializer keeps the declared union (see workerIdentity below).
let admittedGpuLease = null as ReturnType<typeof validateGpuLeaseV1> | null;
// Apply preflight: runs before any database or worker access. Every refusal writes a blocked receipt.
let applyWorkspaceAuthority: TrustedWorkspaceAuthorityV1 | null = null;
let applyActorId: string | null = null;
let applyTaskId: string | null = null;
let applyParentPlan: { parent: any; parentSha256: string; child: any; childIndex: number; sourceEntries: any[] } | null = null;
let applyParentSession: { parent: any; parentSha256: string; childStart: number; childEnd: number; sourceEntries: any[]; childEntriesByOffset: Map<number, { child: any; childIndex: number }> } | null = null;
if (applyWrites) {
	try {
		const parentManifestPath = flag('parent-manifest');
		if (parentSessionMode && !parentManifestPath) throw new Error('EG2_PARENT_SESSION_REQUIRES_PARENT_MANIFEST');
		const requestedCheckpoint = flag('checkpoint');
		if (parentManifestPath) {
			const parentBytes = readFileSync(path.resolve(parentManifestPath));
			const parentSha = requiredFlag('parent-manifest-sha256').replace(/^sha256:/i, '').toLowerCase();
			const sourceManifestBytes = readFileSync(path.resolve(requiredFlag('parent-source-manifest')));
			const provenanceSourceBytes = readFileSync(path.resolve(requiredFlag('provenance-source-manifest')));
			const provenanceAuditBytes = readFileSync(path.resolve(requiredFlag('provenance-audit')));
			const parent = JSON.parse(parentBytes.toString('utf8'));
			const childBytesByIndex = new Map<number, Buffer>();
			for (const child of parent.children ?? []) {
				const expectedChildPath = `children/child-${String(child.childIndex).padStart(3, '0')}.ndjson`;
				if (child.path !== expectedChildPath || !Number.isSafeInteger(child.childIndex)) throw new Error('EG2_PARENT_CHILD_PATH_INVALID');
				childBytesByIndex.set(child.childIndex, readFileSync(path.resolve(path.dirname(path.resolve(parentManifestPath)), child.path)));
			}
			const validatedPlan = validateEg2ParentBatchPlanV1({ parentBytes, expectedParentSha256: parentSha, sourceManifestBytes, childBytesByIndex });
			const provenance = validateEg2ProvenanceCohortV1({
				fullManifestBytes: provenanceSourceBytes,
				auditBytes: provenanceAuditBytes,
				expectedFullManifestSha256: requiredFlag('provenance-source-manifest-sha256').replace(/^sha256:/i, '').toLowerCase(),
				expectedAuditSha256: requiredFlag('provenance-audit-sha256'),
				workspaceRevision: validatedPlan.parent.workspaceRevision,
				qualifiedManifestBytes: sourceManifestBytes,
				expectedQualifiedManifestSha256: validatedPlan.sourceManifestSha256,
			});
			if (provenance.auditSha256 !== validatedPlan.parent.provenanceAuditSha256 ||
				provenance.fullManifestSha256 !== validatedPlan.parent.provenanceManifestSha256 ||
				provenance.refusedRows !== validatedPlan.parent.refusedRowCount) throw new Error('EG2_PARENT_PROVENANCE_RECEIPT_MISMATCH');
			const canaryRunPath = flag('canary-run');
			const canaryAcceptancePath = flag('canary-acceptance');
			const canaryRunBytes = canaryRunPath ? readFileSync(path.resolve(canaryRunPath)) : null;
			const canaryRun = canaryRunBytes ? { bytes: canaryRunBytes, ...JSON.parse(canaryRunBytes.toString('utf8')) } : undefined;
			const canaryAcceptance = canaryAcceptancePath ? JSON.parse(readFileSync(path.resolve(canaryAcceptancePath), 'utf8')) : undefined;
			if (parentSessionMode) {
				const rangeRaw = flag('child-range') ?? `0..${validatedPlan.parent.children.length - 1}`;
				const rangeMatch = rangeRaw.match(/^(\d+)\.\.(\d+)$/);
				if (!rangeMatch) throw new Error(`EG2_CHILD_RANGE_INVALID:${rangeRaw}`);
				const childStart = Number(rangeMatch[1]);
				const childEnd = Number(rangeMatch[2]);
				if (childStart < 0 || childEnd < childStart || childEnd >= validatedPlan.parent.children.length) {
					throw new Error(`EG2_CHILD_RANGE_OUT_OF_BOUNDS:${rangeRaw}`);
				}
				if (childEnd - childStart + 1 > 50) throw new Error('EG2_PARENT_SESSION_MAX_50_CHILDREN');
				const childEntriesByOffset = new Map<number, { child: any; childIndex: number }>();
				let sessionOffset = 0;
				for (let idx = childStart; idx <= childEnd; idx += 1) {
					const childBytes = childBytesByIndex.get(idx)!;
					const childParsed = parseManifestV1(childBytes, { expectedSha256: validatedPlan.parent.children[idx].manifestSha256, limit: 101 });
					const parentGate = assertEg2ParentBatchApplyV1({
						parent: validatedPlan.parent, expectedParentSha256: parentSha, taskId: requiredFlag('task-id'),
						workspaceRevision: process.env.ATLAS_ADMITTED_WORKSPACE_REVISION?.trim() ?? '',
						representationId: requiredFlag('representation-id'), modelRevision: requiredFlag('model-revision'), childIndex: idx,
						canaryAcceptance, canaryRun,
					});
					assertEg2ParentChildBatchLimitV1({ limit: childParsed.entries.length,
						manifestEntryCount: childParsed.entries.length, childEntryCount: parentGate.child.entryCount,
						parent: validatedPlan.parent, child: parentGate.child,
						childManifestBytes: childBytes, sourceEntries: validatedPlan.sourceEntries });
					childEntriesByOffset.set(sessionOffset, { child: parentGate.child, childIndex: idx });
					sessionOffset += childParsed.entries.length;
				}
				applyParentSession = { parent: validatedPlan.parent, parentSha256: validatedPlan.parentSha256, childStart, childEnd, sourceEntries: validatedPlan.sourceEntries, childEntriesByOffset };
			} else {
				const applyManifestBytes = readFileSync(path.resolve(requiredFlag('manifest')));
				const applyManifestSha256 = requiredFlag('manifest-sha256').toLowerCase();
				const boundedManifest = parseManifestV1(applyManifestBytes, {
					expectedSha256: applyManifestSha256,
					limit: 101,
				});
				const applyLimit = Number(flag('limit') ?? String(boundedManifest.entries.length));
				const childIndex = Number(requiredFlag('child-index'));
				const parentGate = assertEg2ParentBatchApplyV1({
					parent: validatedPlan.parent, expectedParentSha256: parentSha, taskId: requiredFlag('task-id'),
					workspaceRevision: process.env.ATLAS_ADMITTED_WORKSPACE_REVISION?.trim() ?? '',
					representationId: requiredFlag('representation-id'), modelRevision: requiredFlag('model-revision'), childIndex,
					canaryAcceptance, canaryRun,
				});
				assertEg2ParentChildBatchLimitV1({ limit: applyLimit,
					manifestEntryCount: boundedManifest.entries.length, childEntryCount: parentGate.child.entryCount,
					parent: validatedPlan.parent, child: parentGate.child,
					childManifestBytes: childBytesByIndex.get(childIndex)!, sourceEntries: validatedPlan.sourceEntries });
				if (parentGate.child.manifestSha256 !== boundedManifest.manifestSha256) throw new Error('EG2_PARENT_CHILD_MANIFEST_MISMATCH');
				const childCheckpoint = path.resolve(requestedCheckpoint ?? path.join('.tmp', 'review', 'eg2-checkpoints', `parent-${parentSha.slice(0, 16)}`, `child-${String(childIndex).padStart(3, '0')}.json`));
				const checkpointRoot = path.resolve(repoRoot, '.tmp', 'review', 'eg2-checkpoints');
				if (!childCheckpoint.startsWith(checkpointRoot + path.sep) || childCheckpoint === canaryCheckpointPath) throw new Error('EG2_PARENT_CHECKPOINT_PATH_INVALID');
				const requiredChildCheckpoint = path.resolve(repoRoot, '.tmp', 'review', 'eg2-checkpoints', `parent-${parentSha.slice(0, 16)}`, `child-${String(childIndex).padStart(3, '0')}.json`);
				if (childCheckpoint !== requiredChildCheckpoint) throw new Error('EG2_PARENT_CHECKPOINT_IDENTITY_MISMATCH');
				applyParentPlan = { parent: validatedPlan.parent, parentSha256: validatedPlan.parentSha256, child: parentGate.child, childIndex, sourceEntries: validatedPlan.sourceEntries };
			}
		} else {
			const applyManifestBytes = readFileSync(path.resolve(requiredFlag('manifest')));
			const applyManifestSha256 = requiredFlag('manifest-sha256').toLowerCase();
			const boundedManifest = parseManifestV1(applyManifestBytes, {
				expectedSha256: applyManifestSha256,
				limit: 101,
			});
			const applyLimit = Number(flag('limit') ?? '1000');
			assert100RowApplyCohortV1({
				limit: applyLimit,
				manifestEntryCount: boundedManifest.entries.length,
				checkpointPath: requestedCheckpoint ? path.resolve(requestedCheckpoint) : '',
				requiredCheckpointPath: canaryCheckpointPath,
			});
		}
		const admissionPath = path.resolve(repoRoot, flag('admission') ?? 'docs/reports/workspace-revision-tournament-admission-v1.json');
		const admissionBytes = readFileSync(admissionPath);
		const admission = JSON.parse(admissionBytes.toString('utf8'));
		if (applyParentPlan && (!applyParentPlan.parent.sourceAdmissionReceiptSha256 ||
			applyParentPlan.parent.sourceAdmissionReceiptSha256 !== sha256Hex(admissionBytes))) {
			throw new Error('EG2_PARENT_ADMISSION_RECEIPT_DIGEST_MISMATCH');
		}
		assertCanonicalWriteAuthorized({
			root: repoRoot,
			admission,
			apply: true,
			argv: process.argv.slice(2),
			confirmToken: '--confirm-eg2-canonical-write-v1=AUTHORIZE_EG2_CANONICAL_WRITE_V1',
		});
		applyTaskId = flag('task-id')?.trim() || null;
		if (!applyTaskId) throw new Error('EG2_TASK_ID_REQUIRED');
		if (!process.env.ATLAS_ADMITTED_WORKSPACE_REVISION?.trim()) {
			throw new Error('EG2_WORKSPACE_AUTHORITY_UNAVAILABLE:NO_OPERATOR_PIN');
		}
		admittedGpuLease = assertGpuLeaseForWorker(true);
		applyWorkspaceAuthority = await resolveTrustedWorkspaceAuthorityV1();
		if (applyWorkspaceAuthority.status !== 'TRUSTED') {
			throw new Error(`EG2_WORKSPACE_AUTHORITY_UNAVAILABLE:${applyWorkspaceAuthority.reason}`);
		}
		applyActorId = flag('actor-id') ?? null;
		if (!applyActorId) throw new Error('EG2_ACTOR_ID_REQUIRED');
	} catch (error) {
		const receipt = createEg2BlockedApplyReceiptV1({
			manifestSha256: flag('manifest-sha256')?.toLowerCase() ?? null,
			representationId: flag('representation-id') ?? null,
			blockers: [error instanceof Error ? error.message : String(error)],
		});
		const outDir = path.join(repoRoot, '.tmp', 'review');
		mkdirSync(outDir, { recursive: true });
		const out = path.join(outDir, `eg2-apply-blocked-${Date.now()}-${randomUUID()}.json`);
		const bytes = Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
		writeFileSync(out, bytes, { flag: 'wx' });
		console.log(JSON.stringify({ ...receipt, receipt: path.relative(repoRoot, out), receiptSha256: createHash('sha256').update(bytes).digest('hex') }, null, 2));
		process.exit(2);
	}
}

const manifestPath = path.resolve(applyParentSession ? requiredFlag('parent-source-manifest') : requiredFlag('manifest'));
const expectedManifestSha256 = (applyParentSession
	? String(applyParentSession.parent.sourceManifestSha256).replace(/^sha256:/i, '')
	: requiredFlag('manifest-sha256')).toLowerCase();
const representationId = requiredFlag('representation-id');
const maxTokens = Number(flag('max-tokens') ?? '512');
if (!Number.isSafeInteger(maxTokens) || maxTokens < 512 || maxTokens > 8192) throw new Error('EG2_MAX_TOKENS_INVALID');
// A longer context changes truncation and therefore the vector recipe; require a visible new ID.
if (maxTokens !== 512 && !representationId.endsWith(`_ctx${maxTokens}`)) {
	throw new Error(`EG2_CONTEXT_PROFILE_REQUIRES_VERSIONED_REPRESENTATION_ID suffix=_ctx${maxTokens}`);
}
const recipe = recipeFromCompileReceiptV1(readFileSync(path.resolve(requiredFlag('compile-receipt'))), requiredFlag('compile-receipt-sha256'));
const inputRecipe = {
	schema: 'atlas.eg2-embedding-input-recipe.v1' as const,
	modelId: EMBEDDINGGEMMA2_BASE_MODEL_ID,
	compileReceiptSha256: recipe.receiptSha256,
	sourceGraphSha256: recipe.sourceGraphSha256,
	weightsSha256: recipe.weightsSha256,
	contextModelSha256: recipe.contextModelSha256,
	engineSha256: recipe.engineSha256,
	ortVersion: recipe.ortVersion,
	modelRevision: recipe.modelRevision,
	tokenizerSha256: recipe.tokenizerSha256,
	representationId,
	maxTokens,
	corpusPromptRevision: EMBEDDINGGEMMA2_CORPUS_PROMPT_REVISION_V1,
	encoderRevision: 'embeddinggemma2-corpus-encoder-v1' as const,
};
// The graph and weights are compile inputs (the engine embeds them), so check those lineage files here.
for (const [file, expected] of [
	[recipe.sourceGraphPath, recipe.sourceGraphSha256],
	[path.join(path.dirname(recipe.sourceGraphPath), 'model.onnx_data'), recipe.weightsSha256],
] as const) {
	const hash = createHash('sha256');
	for await (const block of createReadStream(file)) hash.update(block);
	if (hash.digest('hex') !== expected) throw new Error(`EG2_SOURCE_ARTIFACT_SHA256_MISMATCH file=${file}`);
}
const modelRevision = recipe.modelRevision;
if (flag('model-revision') && flag('model-revision') !== modelRevision) {
	throw new Error(`EG2_MODEL_REVISION_IS_DERIVED expected=${modelRevision}`);
}
if (applyParentPlan && (applyParentPlan.parent.modelRevision !== modelRevision ||
	applyParentPlan.parent.compileReceiptSha256 !== recipe.receiptSha256)) {
	throw new Error('EG2_PARENT_MODEL_OR_COMPILE_RECEIPT_MISMATCH');
}
const cpuModelSha256 = flag('compare-cpu-model-sha256');
if (cpuModelSha256 !== undefined && (!checkWorker || !/^[a-f0-9]{64}$/.test(cpuModelSha256))) {
	throw new Error('EG2_CPU_COMPARISON_REQUIRES_CHECK_WORKER_AND_MODEL_DIGEST');
}
const useWorker = applyWrites || checkWorker;
const binaryEmbedResponse = process.argv.includes('--binary-embed-response');
if (binaryEmbedResponse && !useWorker) throw new Error('EG2_BINARY_RESPONSE_REQUIRES_WORKER');
if (checkWorker) admittedGpuLease = assertGpuLeaseForWorker(true);
const limit = Number(flag('limit') ?? (checkWorker ? '8' : (applyParentSession ? String(applyParentSession.sourceEntries.length) : '1000')));
const transactionBatchSize = (applyParentPlan || applyParentSession) ? 100 : batchSize;
if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000_000) throw new Error('EG2_LIMIT_INVALID');
if (!/^[a-f0-9]{64}$/.test(expectedManifestSha256)) throw new Error('EG2_MANIFEST_SHA256_INVALID');
const manifestBytes = readFileSync(manifestPath);
const parsedManifest = parseManifestV1(manifestBytes, { expectedSha256: expectedManifestSha256, limit: 1_000_000 });
const identity = { manifestSha256: parsedManifest.manifestSha256, representationId, modelRevision };
const checkpointPath = path.resolve(flag('checkpoint') ?? (applyParentSession
	? path.join('.tmp', 'review', 'eg2-checkpoints', `parent-${applyParentSession.parentSha256.slice(0, 16)}`, `session-${applyParentSession.childStart}-${applyParentSession.childEnd}.json`)
	: applyParentPlan
		? path.join('.tmp', 'review', 'eg2-checkpoints', `parent-${applyParentPlan.parentSha256.slice(0, 16)}`, `child-${String(applyParentPlan.childIndex).padStart(3, '0')}.json`)
		: path.join('.tmp', 'review', 'eg2-checkpoints', `${parsedManifest.manifestSha256.slice(0, 16)}.json`)));
const checkpointRoot = path.resolve(repoRoot, '.tmp', 'review', 'eg2-checkpoints');
if (!checkpointPath.startsWith(checkpointRoot + path.sep)) throw new Error('EG2_CHECKPOINT_PATH_OUTSIDE_REVIEW_DIR');
if (applyWrites && !applyParentPlan && !applyParentSession && checkpointPath !== canaryCheckpointPath) throw new Error('EG2_APPLY_REQUIRES_DEDICATED_CANARY_CHECKPOINT');
if ((applyParentPlan || applyParentSession) && checkpointPath === canaryCheckpointPath) throw new Error('EG2_PARENT_CHECKPOINT_MUST_BE_PARENT_SCOPED');
const checkpoint = existsSync(checkpointPath)
	? validateCheckpointV1(JSON.parse(readFileSync(checkpointPath, 'utf8')), {
		...identity,
		...(applyParentPlan ? { parentManifestSha256: applyParentPlan.parentSha256, childManifestSha256: applyParentPlan.child.manifestSha256, childIndex: applyParentPlan.childIndex } : {}),
	})
	: { lastId: '' };
if (checkpoint.lastId && !parsedManifest.entries.some((entry: any) => entry.id === checkpoint.lastId)) {
	throw new Error('EG2_CHECKPOINT_LAST_ID_NOT_IN_MANIFEST');
}
// Parent children always reconcile every row against PG18. The checkpoint is progress metadata,
// never authority to skip readback after a commit/checkpoint interruption.
const sessionStartOffset = applyParentSession ? applyParentSession.parent.children[applyParentSession.childStart].offset : 0;
const sessionEndOffset = applyParentSession
	? applyParentSession.parent.children[applyParentSession.childEnd].offset + applyParentSession.parent.children[applyParentSession.childEnd].entryCount
	: parsedManifest.entries.length;
const scopedEntries = applyParentSession ? parsedManifest.entries.slice(sessionStartOffset, sessionEndOffset) : parsedManifest.entries;
const entries = selectEg2ResumeEntriesV1({
	entries: scopedEntries,
	lastId: checkpoint.lastId,
	reconcileAll: Boolean(applyParentPlan || applyParentSession),
}).slice(0, limit);

const embedUrl = (flag('embed-url') ?? process.env.EG2_EMBED_URL ?? 'http://127.0.0.1:18094').replace(/\/+$/, '');
const workerUrl = new URL(embedUrl);
if (workerUrl.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(workerUrl.hostname)) {
	throw new Error('EG2_WORKER_URL_MUST_BE_LOOPBACK_HTTP');
}
const expectedServerModelId = flag('server-model-id');
if (useWorker && !expectedServerModelId) throw new Error('EG2_SERVER_MODEL_ID_REQUIRED');
const databaseUrl = loadDatabaseUrl(repoRoot);
const client = new Client({ connectionString: databaseUrl });
await client.connect();
const storageColumnCheck = await client.query(
	`SELECT
		EXISTS (
			SELECT 1 FROM information_schema.columns
			WHERE table_schema='public' AND table_name='codebase_chunk_eg2_embeddings' AND column_name='embedding_fp32'
		) AS fp32_available,
		(
			SELECT count(*) = 2 FROM information_schema.columns
			WHERE table_schema='public' AND table_name='codebase_chunk_eg2_embeddings'
			  AND column_name IN ('input_sha256', 'input_truncated')
		) AS recipe_columns_available`,
	);
const fp32StorageColumnAvailable = storageColumnCheck.rows[0]?.fp32_available === true;
const recipeColumnsAvailable = storageColumnCheck.rows[0]?.recipe_columns_available === true;

const counts = {
	requested: limit, selected: entries.length, sourceMatched: 0, alreadyPresent: 0, inserted: 0,
	truncated: 0, inferenceRequests: 0, maxPaddedTokensObserved: 0,
	recoveryDispositions: { INSERTED: 0, FP32_RECOVERED: 0, ALREADY_PRESENT_VERIFIED: 0 },
};
let workEntries = entries;
const startedAt = Date.now();
const timingMs = { pgRead: 0, sourceValidation: 0, gpuGuards: 0, gpuTokenize: 0, gpuEmbed: 0, embedResponseDecode: 0, cpuEmbed: 0, sampledParity: 0 };
async function time<T>(stage: keyof typeof timingMs, run: () => Promise<T>): Promise<T> {
	const start = performance.now();
	try {
		return await run();
	} finally {
		timingMs[stage] += performance.now() - start;
	}
}
let cpuWorkerInstanceId: string | null = null;
const comparison = { count: 0, minimumCosine: 1, sumCosine: 0, belowThreshold: 0, belowThresholdTruncated: 0 };
const comparisonOutliers: Array<{ inputSha256: string; tokenCount: number; truncated: boolean; cosine: number }> = [];
// Cast on the initializer keeps the declared union; a bare `= null` narrows later reads to `null`
// because assignments inside admitWorker() are not tracked by control-flow analysis.
let workerIdentity = null as ReturnType<typeof validateWorkerHealthV1> | null;
let gpuRun: any = null;
let gpuRunPath: string | null = null;

const saveGpuRun = () => writeFileSync(gpuRunPath!, JSON.stringify(gpuRun, null, 2) + '\n');
function persistCheckpointAtomically(checkpoint: Record<string, unknown>) {
	mkdirSync(path.dirname(checkpointPath), { recursive: true });
	const temporaryPath = `${checkpointPath}.${randomUUID()}.tmp`;
	writeFileSync(temporaryPath, `${JSON.stringify(checkpoint)}\n`, { flag: 'wx' });
	renameSync(temporaryPath, checkpointPath);
}

/** Admit the worker and open the run record before any request, so a crash still leaves it pending. */
async function admitWorker() {
	const health = await getJson(`${embedUrl}/health`);
	workerIdentity = validateWorkerHealthV1(health, { expectedModelId: expectedServerModelId!, recipe, expectedMaxTokens: maxTokens });
	if (!admittedGpuLease || workerIdentity.instanceId !== admittedGpuLease.workerInstanceId ||
		health.gpu_lease_valid !== true || health.gpu_lease_id !== admittedGpuLease.leaseId ||
		health.gpu_lease_generation !== admittedGpuLease.generation || health.gpu_identity !== admittedGpuLease.gpuIdentity ||
		health.gpu_worker_instance_id !== admittedGpuLease.workerInstanceId) {
		throw new Error('EG2_WORKER_GPU_LEASE_BINDING_MISMATCH');
	}
	const prefix = workerIdentity.profilePrefix;
	if (!path.isAbsolute(prefix) || !existsSync(path.dirname(prefix))) throw new Error('EG2_WORKER_PROFILE_PREFIX_MUST_BE_ABSOLUTE_AND_LOCAL');
	const profiles = matchingProfileNamesV1(readdirSync(path.dirname(prefix)), path.basename(prefix));
	// ORT can create a zero-byte profile at initialization and finalize it only at shutdown.
	if (profiles.length > 1 || profiles.some((name: string) => {
		const profile = statSync(path.join(path.dirname(prefix), name));
		return !profile.isFile() || profile.size !== 0;
	})) {
		throw new Error('EG2_WORKER_PROFILE_PREFIX_ALREADY_USED start the worker with a new ORT_PROFILE_PREFIX');
	}
	const reference = await getJson(`${referenceUrl}/health`);
	if (reference?.status !== 'ok' || reference.max_tokens !== maxTokens || typeof reference.model_id !== 'string') {
		throw new Error('EG2_PARITY_REFERENCE_NOT_READY');
	}
	if (reference.model_id === workerIdentity.modelId) throw new Error('EG2_PARITY_REFERENCE_MUST_BE_A_DIFFERENT_MODEL_BUILD');
	referenceModelId = reference.model_id;
	if (cpuModelSha256 !== undefined) {
		if (reference.provider_mode !== 'cpu' || reference.providers?.length !== 1 ||
			reference.providers[0] !== 'CPUExecutionProvider' ||
			!Number.isSafeInteger(reference.max_batch) || reference.max_batch < batchSize ||
			reference.artifacts?.model_file_sha256 !== cpuModelSha256 ||
			reference.artifacts?.tokenizer_sha256 !== recipe.tokenizerSha256 ||
			typeof reference.instance_id !== 'string' || !reference.instance_id) {
			throw new Error('EG2_CPU_COMPARISON_REFERENCE_IDENTITY_UNVERIFIED');
		}
		cpuWorkerInstanceId = reference.instance_id;
	}
	const runDir = path.join(repoRoot, '.tmp', 'review', 'eg2-gpu-runs');
	mkdirSync(runDir, { recursive: true });
	gpuRunPath = path.join(runDir, `${Date.now()}-${workerIdentity.instanceId}.json`);
	gpuRun = {
		schema: 'atlas.eg2-gpu-run.v1', status: 'PENDING_GPU_VERIFICATION', mode: applyWrites ? 'APPLY' : 'CHECK_WORKER',
		runId: randomUUID(), batchRequestIds: [], batchReceiptIds: [],
		startedAt: new Date().toISOString(), workerInstanceId: workerIdentity.instanceId, workerSessionId: workerIdentity.sessionId, profilePrefix: prefix,
		gpuLease: admittedGpuLease,
		profileNameAtAdmission: profiles[0] ?? null,
		runtimeIdentity: {
			ortVersion: workerIdentity.ortVersion,
			epPackageVersion: workerIdentity.epPackageVersion,
			trtRtxEngineVersion: workerIdentity.trtRtxEngineVersion,
		},
		manifestSha256: parsedManifest.manifestSha256, representationId, modelRevision, recipe,
		...(applyParentPlan ? { parentManifestSha256: applyParentPlan.parentSha256, childManifestSha256: applyParentPlan.child.manifestSha256,
			childIndex: applyParentPlan.childIndex, parentEntryCount: applyParentPlan.parent.entryCount,
			workspaceRevision: applyWorkspaceAuthority?.workspaceRevision ?? null } : {}),
		adaptiveBatching: { contextTokens: maxTokens, maxBatch: Math.min(batchSize, workerIdentity.maxBatch), maxPaddedTokens: workerIdentity.maxPaddedTokens, orderPreserved: true },
		embedRequests: 0, embedResponseFormat: binaryEmbedResponse ? 'ARPC_MSGPACK_FLOAT32_LE_V1' : 'JSON',
		embedResponseBytes: 0, embedResponseDecodeMs: 0,
		insertedRows: 0, referenceModelId, guardConfig: guards.config,
	};
	// Only one loader run may claim a worker profile, including while the placeholder is empty.
	try {
		writeFileSync(`${prefix}.claimed`, JSON.stringify({ workerInstanceId: workerIdentity.instanceId, gpuRunPath }), { flag: 'wx' });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
			throw new Error('EG2_WORKER_PROFILE_PREFIX_ALREADY_USED start the worker with a new ORT_PROFILE_PREFIX');
		}
		throw error;
	}
	writeFileSync(gpuRunPath, JSON.stringify(gpuRun, null, 2) + '\n', { flag: 'wx' });
}

const llamaUrl = (flag('llama-url') ?? 'http://127.0.0.1:8090').replace(/\/+$/, '');
const referenceUrl = (flag('reference-url') ?? 'http://127.0.0.1:8094').replace(/\/+$/, '');
for (const url of [llamaUrl, referenceUrl]) {
	const { protocol, hostname } = new URL(url);
	if (protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) throw new Error(`EG2_GUARD_URL_MUST_BE_LOOPBACK_HTTP url=${url}`);
}
let lastVerifiedStoppedAtMs = 0;
const VERIFIED_STOPPED_CACHE_MS = 60_000;
// Thresholds are fixed in the helper; only the endpoints can be pointed elsewhere.
const guards = createRunGuardsV1({
	getSlots: async () => {
		try {
			const slots = await getJson(`${llamaUrl}/slots`);
			lastVerifiedStoppedAtMs = 0;
			return slots;
		} catch (err) {
			if (llamaUrl === 'http://127.0.0.1:8090' || llamaUrl === 'http://localhost:8090') {
				const now = Date.now();
				if (lastVerifiedStoppedAtMs > 0 && now - lastVerifiedStoppedAtMs < VERIFIED_STOPPED_CACHE_MS) {
					return [{ id: 0, is_processing: false, verifiedStopped: true }];
				}
				const raw = execFileSync(
					'pwsh',
					['-NoProfile', '-File', path.join(repoRoot, 'scripts', 'manage-llama-8090-vram.ps1'), '-Action', 'status'],
					{ encoding: 'utf8', timeout: 60_000 },
				);
				const st = JSON.parse(raw);
				const lease = admittedGpuLease;
				const ownsActiveLease =
					Boolean(lease?.owner) &&
					st?.admissionState?.reason === `EXISTING_LEASE_ACTIVE:${lease?.owner}` &&
					st?.gpuLease?.leaseId === lease?.leaseId &&
					Number(st?.admissionState?.freeMiB ?? 0) >= Number(st?.admissionState?.minFreeMiB ?? 2000);
				if (
					st?.listenPid === null &&
					st?.processIdentity?.pid === null &&
					st?.admissionState?.state === 'VERIFIED_STOPPED' &&
					(st?.admissionState?.admissible === true || ownsActiveLease)
				) {
					lastVerifiedStoppedAtMs = now;
					return [{ id: 0, is_processing: false, verifiedStopped: true }];
				}
			}
			throw err;
		}
	},
	getFreeMiB: () => {
		const line = execFileSync('nvidia-smi', ['--query-gpu=uuid,memory.free', '--format=csv,noheader,nounits'], { encoding: 'utf8', timeout: 10_000 }).trim().split(/\r?\n/)[0];
		const [gpuIdentity, freeMiBText] = line.split(',').map((part) => part.trim());
		if (gpuIdentity !== admittedGpuLease?.gpuIdentity) throw new Error('EG2_GPU_LEASE_GPU_IDENTITY_MISMATCH');
		return Number(freeMiBText);
	},
	referenceEmbed: async (text: string) => (await postJson(`${referenceUrl}/embed`, { texts: [text], dims: [768] }, 180_000)).embeddings?.['768']?.[0],
	sleep: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
});
let referenceModelId: string | null = null;
let guardedBatches = 0;

async function embedOnAdmittedWorker(texts: string[]) {
	const admittedWorkerIdentity = workerIdentity;
	const currentLease = assertGpuLeaseForWorker();
	if (!admittedGpuLease || !admittedWorkerIdentity || currentLease.leaseId !== admittedGpuLease.leaseId ||
		currentLease.generation !== admittedGpuLease.generation || currentLease.workerInstanceId !== admittedWorkerIdentity.instanceId) {
		throw new Error('EG2_GPU_LEASE_CHANGED_DURING_RUN');
	}
	const sameWorker = (payload: any) => {
		if (payload.model_id !== workerIdentity!.modelId) throw new Error('EG2_RESPONSE_MODEL_ID_MISMATCH');
		if (payload.instance_id !== workerIdentity!.instanceId) throw new Error('EG2_WORKER_RESTARTED_OR_CHANGED');
		if (workerIdentity!.sessionId && payload.session_id !== workerIdentity!.sessionId) {
			throw new Error('EG2_WORKER_SESSION_RESTARTED_OR_CHANGED');
		}
		if (payload.artifact_manifest_sha256 !== workerIdentity!.artifacts.manifest_sha256) throw new Error('EG2_RESPONSE_ARTIFACT_MANIFEST_MISMATCH');
		if (payload.tokenizer_sha256 !== workerIdentity!.artifacts.tokenizer_sha256) throw new Error('EG2_RESPONSE_TOKENIZER_SHA256_MISMATCH');
		if (payload.gpu_lease_id !== admittedGpuLease!.leaseId || payload.gpu_lease_generation !== admittedGpuLease!.generation ||
			payload.gpu_identity !== admittedGpuLease!.gpuIdentity) throw new Error('EG2_RESPONSE_GPU_LEASE_BINDING_MISMATCH');
	};
	const tokenizeBatch = Math.max(1, Math.min(batchSize, admittedWorkerIdentity.maxBatch));
	const tokenInfo = await tokenizeInBoundedBatchesV1({
		texts,
		maxBatch: tokenizeBatch,
		maxTokens,
		expectedModelId: admittedWorkerIdentity.modelId,
		requestSlice: (slice) => time('gpuTokenize', () => postJson(`${embedUrl}/tokenize`, { texts: slice })),
		onResponse: (payload) => sameWorker(payload),
	});
	const plans = planAdaptiveTokenBatchesV1(tokenInfo.tokenCounts, {
		maxTokens,
		maxBatch: Math.min(batchSize, admittedWorkerIdentity.maxBatch),
		maxPaddedTokens: admittedWorkerIdentity.maxPaddedTokens,
	});
	const vectors = new Array(texts.length);
	const batchRequestIdByIndex = new Array(texts.length);
	for (const plan of plans) {
		const start = plan.start;
		const end = plan.end;
		const batchTexts = texts.slice(start, end);
		const batchTruncation = tokenInfo.wouldTruncate.slice(start, end);
		const batchTokenCounts = tokenInfo.tokenCounts.slice(start, end);
		const batchIndex = guardedBatches++;
		const batchRequestId = randomUUID();
		const activeLease = assertGpuLeaseForWorker();
		if (!admittedGpuLease || activeLease.leaseId !== admittedGpuLease.leaseId ||
			activeLease.generation !== admittedGpuLease.generation || activeLease.workerInstanceId !== admittedWorkerIdentity.instanceId) {
			throw new Error('EG2_GPU_LEASE_CHANGED_DURING_RUN');
		}
		await time('gpuGuards', () => guards.beforeBatch(batchIndex));
		const embedResponse = await time('gpuEmbed', () => postEmbeddingResponse(`${embedUrl}/embed`, { texts: batchTexts, dims: [768] }, binaryEmbedResponse));
		const decodeStartedAt = performance.now();
		if (binaryEmbedResponse && embedResponse.format !== 'ARPC_MSGPACK_FLOAT32_LE_V1') throw new Error('EG2_BINARY_RESPONSE_BODY_REQUIRED');
		if (!binaryEmbedResponse && embedResponse.format !== 'JSON') throw new Error('EG2_JSON_RESPONSE_BODY_REQUIRED');
		const expectedInputSha256 = batchTexts.map((text) => sha256Hex(Buffer.from(text, 'utf8')));
		const { payload: embedPayload, vectors: batchVectors } = decodeEmbeddingHttpBodyV1({
			format: embedResponse.format,
			body: embedResponse.body,
			count: batchTexts.length,
			expectedTruncation: batchTruncation,
			expectedInputSha256,
			decodeMessagePack,
			expectedMaxTokens: maxTokens,
		});
		const responseDecodeMs = performance.now() - decodeStartedAt;
		sameWorker(embedPayload);
		gpuRun.embedRequests += 1;
		gpuRun.batchRequestIds.push(batchRequestId);
		gpuRun.embedResponseBytes += embedResponse.body.byteLength;
		gpuRun.embedResponseDecodeMs += responseDecodeMs;
		timingMs.embedResponseDecode += responseDecodeMs;
		counts.inferenceRequests += 1;
		counts.maxPaddedTokensObserved = Math.max(counts.maxPaddedTokensObserved, plan.paddedTokens);
		gpuRun.adaptiveBatchPlan ??= [];
		gpuRun.adaptiveBatchPlan.push({
			requestId: batchRequestId,
			startIndex: start,
			endIndex: end,
			rows: plan.count,
			maxEffectiveTokens: plan.maxEffectiveTokens,
			paddedTokens: plan.paddedTokens,
		});
		gpuRun.adaptiveBatchStats = {
			maxTokens,
			maxBatch: Math.min(batchSize, admittedWorkerIdentity.maxBatch),
			maxPaddedTokens: admittedWorkerIdentity.maxPaddedTokens,
			lastBatchRows: plan.count,
			lastBatchPaddedTokens: plan.paddedTokens,
		};
		saveGpuRun();
		if (cpuWorkerInstanceId !== null) {
			const cpuPayload = await time('cpuEmbed', () => postJson(`${referenceUrl}/embed`, { texts: batchTexts, dims: [768] }));
			if (cpuPayload.model_id !== referenceModelId || cpuPayload.instance_id !== cpuWorkerInstanceId) {
				throw new Error('EG2_CPU_COMPARISON_REFERENCE_CHANGED');
			}
			const cpuVectors = validateEmbeddingResponseV1(cpuPayload, batchTexts.length, batchTruncation, maxTokens);
			for (let i = 0; i < batchTexts.length; i++) {
				const cosine = Math.max(-1, Math.min(1, cosineV1(batchVectors[i], cpuVectors[i])));
				comparison.count++;
				comparison.minimumCosine = Math.min(comparison.minimumCosine, cosine);
				comparison.sumCosine += cosine;
				if (cosine < guards.config.parityMinCosine) {
					comparison.belowThreshold++;
					if (batchTruncation[i]) comparison.belowThresholdTruncated++;
					if (comparisonOutliers.length < 16) {
						comparisonOutliers.push({
							inputSha256: createHash('sha256').update(batchTexts[i], 'utf8').digest('hex'),
							tokenCount: batchTokenCounts[i],
							truncated: batchTruncation[i],
							cosine,
						});
					}
				}
			}
		} else {
			await time('sampledParity', () => guards.checkParity(batchIndex, batchTexts, batchVectors));
		}
		for (let i = 0; i < plan.count; i++) {
			vectors[start + i] = batchVectors[i];
			batchRequestIdByIndex[start + i] = batchRequestId;
		}
	}
	gpuRun.guards = guards.stats;
	saveGpuRun();
	return { tokenInfo, vectors, batchRequestIdByIndex };
}
type VerifiedSourceFile = { bytes: Buffer; sourceRevision: string };

// A validation pass supplies a per-pass cache, so multiple chunks from one file are hashed once.
// Apply transactions create a fresh cache at each revalidation boundary.
function readBoundSourceFile(relativePath: string, sourceId: string, cache: Map<string, VerifiedSourceFile>): VerifiedSourceFile {
	const absolutePath = path.resolve(repoRoot, relativePath);
	const relative = path.relative(repoRoot, absolutePath);
	if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
		throw new Error(`EG2_SOURCE_PATH_OUTSIDE_WORKSPACE id=${sourceId}`);
	}
	let file = cache.get(absolutePath);
	if (file === undefined) {
		const raw: Buffer = readContainedSourceBytesV1(repoRoot, relativePath);
		file = {
			bytes: raw,
			sourceRevision: `sha256:${createHash('sha256').update(raw).digest('hex')}`,
		};
		cache.set(absolutePath, file);
	}
	return file;
}

async function fetchRows(batch: any[], lock = false): Promise<Map<string, any>> {
	const ids = batch.map((entry) => entry.id);
	const admittedRev = applyWorkspaceAuthority?.status === 'TRUSTED' ? applyWorkspaceAuthority.workspaceRevision : '';
	const result = await client.query(
		`SELECT c.id::text AS id, c.chunk_id, c.relative_path, c.source_ref, c.domain, c.content_hash, c.content,
		        c.file_content_hash, c.content_hash_scope, c.content_hash_algorithm,
		        c.content_hash_length, c.content_hash_version, c.line_start, c.line_end,
		        c.workspace_revision, c.source_revision,
		        c.metadata->'source_span' AS stored_source_span,
		        (b.canonical_source_ref IS NOT NULL) AS binding_present,
		        b.canonical_source_ref AS binding_source_ref,
		        b.repo_id AS binding_repo_id,
		        b.producer_revision AS binding_producer_revision,
		        b.source_revision AS binding_source_revision,
		        b.workspace_revision AS binding_workspace_revision,
		        b.content_digest AS binding_content_digest,
		        b.byte_length AS binding_byte_length,
		        b.binding_checksum AS binding_checksum,
		        e.source_id IS NOT NULL AS row_present,
		        ${fp32StorageColumnAvailable ? 'e.embedding_fp32 IS NOT NULL' : 'FALSE'} AS target_present,
		        ${recipeColumnsAvailable ? 'e.input_sha256' : "to_jsonb(e)->>'input_sha256'"} AS input_sha256,
		        ${recipeColumnsAvailable ? 'e.input_truncated' : "to_jsonb(e)->>'input_truncated'"} AS input_truncated,
		        e.relative_path AS eg2_relative_path,
		        e.content_hash AS eg2_content_hash,
		        ${fp32StorageColumnAvailable ? 'vector_dims(e.embedding_fp32)' : 'NULL::integer'} AS vector_dim,
		        vector_dims(e.embedding) AS halfvec_dim,
		        ${fp32StorageColumnAvailable ? 'e.embedding_fp32::text' : 'NULL::text'} AS embedding_fp32_text,
		        encode(halfvec_send(e.embedding), 'hex') AS embedding_halfvec_wire_hex,
		        ${fp32StorageColumnAvailable ? '(e.embedding::vector(768) <=> e.embedding_fp32)::float8' : 'NULL::float8'} AS fp32_halfvec_cosine_distance,
		        ${fp32StorageColumnAvailable ? '(e.embedding::vector(768) <-> e.embedding_fp32)::float8' : 'NULL::float8'} AS fp32_halfvec_l2_distance
		   FROM codebase_chunk_index c
		   LEFT JOIN public.atlas_workspace_source_bindings b
		     ON b.repo_id = 'deeds-web-app' AND b.workspace_revision = $4 AND b.canonical_source_ref = ${eg2BindingSourceRefSqlV1('$4')}
		   LEFT JOIN codebase_chunk_eg2_embeddings e
		     ON e.source_id = c.id AND e.representation_id = $2 AND e.model_revision = $3
		  WHERE c.id = ANY($1::uuid[])
		  ${lock ? 'FOR SHARE OF c' : ''}`,
		[ids, representationId, modelRevision, admittedRev],
	);
	return new Map<string, any>(result.rows.map((row: any) => [String(row.id), row]));
}

// Run-level grant, loaded before the first validation. The write transaction passes a re-read grant.
let applyGrant: any = null;

async function validateBatch(batch: any[], rows: Map<string, any>, activeGrant: any = applyGrant) {
	const prepared: any[] = [];
	const nowIso = new Date().toISOString();
	const sourceCache = new Map<string, VerifiedSourceFile>();
	for (const entry of batch) {
		const row = rows.get(entry.id);
		if (!row) throw new Error(`EG2_SOURCE_ROW_MISSING id=${entry.id}`);
		const sourceRef = eg2EntrySourceRefV1(entry);
		if (applyWrites) {
			const resolvedSourceRef = resolveEg2BoundSourceRefV1({
				chunkId: row.chunk_id, relativePath: String(row.relative_path), bindingSourceRef: row.binding_source_ref,
			});
			if (resolvedSourceRef !== sourceRef) throw new Error(`EG2_BOUND_SOURCE_REF_MISMATCH id=${entry.id}`);
		}
		const sourceFile = readBoundSourceFile(sourceRef, entry.id, sourceCache);
		let bindingDerivedProof: any = null;
		if (applyWrites) {
			const formatted = encodeRetrievalDocument(String(row.content), titleForV1(row, sourceRef));
			const inputSha256 = createHash('sha256').update(formatted.formattedText, 'utf8').digest('hex');
			bindingDerivedProof = verifyEg2BindingDerivedChunkProvenanceV1({
				row: {
					relativePath: sourceRef,
					sourceRef: row.source_ref == null ? null : row.source_ref === row.relative_path ? sourceRef : String(row.source_ref),
					bindingSourceRef: row.binding_source_ref == null ? null : String(row.binding_source_ref),
					content: String(row.content),
					storedSourceSpan: row.stored_source_span ?? null,
					chunkId: row.chunk_id == null ? null : String(row.chunk_id),
					contentHash: row.content_hash == null ? null : String(row.content_hash),
					contentHashScope: row.content_hash_scope,
					contentHashAlgorithm: row.content_hash_algorithm,
					contentHashLength: row.content_hash_length,
					contentHashVersion: row.content_hash_version,
					fileContentHash: row.file_content_hash,
					lineStart: row.line_start == null ? null : Number(row.line_start),
					lineEnd: row.line_end == null ? null : Number(row.line_end),
					workspaceRevision: row.workspace_revision ?? null,
					sourceRevision: row.source_revision ?? null,
					bindingSourceRevision: row.binding_source_revision ?? null,
					bindingWorkspaceRevision: row.binding_workspace_revision ?? null,
					bindingContentDigest: row.binding_content_digest ?? null,
					bindingByteLength: row.binding_byte_length == null ? null : Number(row.binding_byte_length),
					bindingRepoId: row.binding_repo_id == null ? null : String(row.binding_repo_id),
					bindingProducerRevision: row.binding_producer_revision ?? null,
					bindingChecksum: row.binding_checksum ?? null,
					bindingPresent: Boolean(row.binding_present),
				},
				sourceBytes: sourceFile.bytes,
				trustedWorkspaceRevision: applyWorkspaceAuthority!.workspaceRevision!,
				manifestSha256: `sha256:${parsedManifest.manifestSha256}`,
				expectedInputSha256: entry.inputSha256,
				actualInputSha256: inputSha256,
			});
			const decision = evaluateEg2WriteAuthorityV1({
				workspaceAuthority: applyWorkspaceAuthority,
				grant: activeGrant,
				row: {
					bindingPresent: Boolean(row.binding_present),
					workspaceRevision: row.workspace_revision ?? null,
					sourceRevision: row.source_revision ?? null,
					bindingSourceRevision: row.binding_source_revision ?? null,
					bindingWorkspaceRevision: row.binding_workspace_revision ?? null,
					diskSourceRevision: sourceFile.sourceRevision,
					relativePath: sourceRef,
					contentHash: String(row.content_hash ?? ''),
					inputSha256,
					bindingDerivedProof,
				},
				taskId: applyTaskId!,
				requiredScope: EG2_WRITE_OPERATION_SCOPE_V1,
				now: nowIso,
				actorId: applyActorId,
			});
			if (!bindingDerivedProof.verified) {
				throw new Error(`EG2_BINDING_PROVENANCE_REFUSED id=${entry.id} reasons=${bindingDerivedProof.reasons.join(',')}`);
			}
			if (!decision.allowed) {
				throw new Error(`EG2_WRITE_AUTHORITY_REFUSED id=${entry.id} reasons=${decision.reasons.join(',')}`);
			}
		}
		const formatted = encodeRetrievalDocument(String(row.content), titleForV1(row, sourceRef));
		const inputSha256 = createHash('sha256').update(formatted.formattedText, 'utf8').digest('hex');
		validateManifestSourceRowV1(entry, row, inputSha256);
		let previousInputSha256: string | null = null;
		if (retitle) {
			const previous = encodeRetrievalDocument(String(row.content), sourceRef).formattedText;
			const previousSha256 = createHash('sha256').update(previous, 'utf8').digest('hex');
			if (eg2RetitleRowStateV1(entry, row, previousSha256) === 'REPLACEABLE') previousInputSha256 = previousSha256;
		}
		if (!previousInputSha256 && row.row_present && row.input_sha256 !== entry.inputSha256) {
			throw new Error(`EG2_EXISTING_RECIPE_INPUT_DIGEST_MISMATCH id=${entry.id}`);
		}
		if (row.row_present && !['true', 'false'].includes(String(row.input_truncated))) {
			throw new Error(`EG2_EXISTING_RECIPE_TRUNCATION_UNVERIFIED id=${entry.id}`);
		}
		if (row.row_present && (row.eg2_relative_path !== row.relative_path || row.eg2_content_hash !== row.content_hash)) {
			throw new Error(`EG2_EXISTING_ROW_SOURCE_METADATA_MISMATCH id=${entry.id}`);
		}
		if (row.target_present && row.vector_dim !== 768) {
			throw new Error(`EG2_EXISTING_RECIPE_DIMENSION_MISMATCH id=${entry.id}`);
		}
		if (row.row_present && row.halfvec_dim !== 768) {
			throw new Error(`EG2_EXISTING_HALFVEC_DIMENSION_MISMATCH id=${entry.id}`);
		}
		prepared.push({
			entry, text: formatted.formattedText, inputSha256,
			// A replaceable row is presented as not yet written, so the conflict handler writes it.
			row: previousInputSha256 ? { ...row, target_present: false, retitle_previous_sha256: previousInputSha256 } : row,
sourceRevision: sourceFile.sourceRevision,
			sourceFileSha256: sourceFile.sourceRevision.slice('sha256:'.length),
			bindingDerivedProof,
		});
	}
	return prepared;
}

let zeroWorkResult: { zeroWork: boolean; verifiedExisting: number; acceptanceStatus: string | null } = {
	zeroWork: false,
	verifiedExisting: 0,
	acceptanceStatus: null,
};

try {
	if (!applyWrites || entries.length === 0) await client.query('BEGIN READ ONLY');
	if (applyWrites) {
		applyGrant = await loadActiveActorWorkspaceGrantV1(client, {
			actorId: applyActorId!,
			workspaceRevision: applyWorkspaceAuthority!.workspaceRevision!,
			taskId: applyTaskId!,
			operationScope: EG2_WRITE_OPERATION_SCOPE_V1,
		});
		if (!applyGrant || applyGrant.status !== 'GRANTED') {
			throw new Error(`EG2_WRITE_AUTHORITY_REFUSED reason=${applyGrant ? `GRANT_NOT_ACTIVE:${applyGrant.status}` : 'GRANT_MISSING'}`);
		}
		if (applyParentPlan) assertEg2ParentGrantSourceCoverageV1({ grant: applyGrant, entries: applyParentPlan.sourceEntries });
	}
	if (entries.length === 0) {
		zeroWorkResult = await verifyZeroWorkResumeV1({
			manifestEntries: parsedManifest.entries,
			pendingEntries: entries,
			batchSize,
			verifyExistingBatch: async (batch: any[]) => {
				const rows = await fetchRows(batch);
				const checked = await validateBatch(batch, rows);
				const checkedById = new Map(checked.map((item: any) => [item.entry.id, item.row]));
				for (const entry of batch) {
					const row = checkedById.get(entry.id);
					verifyPersistedRecipeRowV1(entry, row);
					counts.alreadyPresent += 1;
				}
				counts.sourceMatched += checked.length;
				return batch.length;
			},
		});
	} else {
		if (checkWorker) await admitWorker();
		if (applyWrites) {
			const schema = await client.query(
				`SELECT pg_get_constraintdef(oid) AS pk
				   FROM pg_constraint
			  WHERE conrelid='public.codebase_chunk_eg2_embeddings'::regclass AND contype='p'`
			);
			const pk = String(schema.rows[0]?.pk ?? '');
			const requiredColumns = await client.query(
				`SELECT count(*)::int AS n FROM information_schema.columns
				  WHERE table_schema='public' AND table_name='codebase_chunk_eg2_embeddings'
				    AND column_name IN ('input_sha256','input_truncated','embedding_fp32')`,
			);
			if (!pk.includes('representation_id') || !pk.includes('model_revision') || requiredColumns.rows[0]?.n !== 3) {
				throw new Error(`EG2_FP32_CANONICAL_SCHEMA_REQUIRED: pk=${pk}; apply the reviewed FP32 canonical-vector migration first`);
			}

			// A checkpoint is only a hint. Read back the selected recipe rows first so an
			// all-existing run exits without starting the GPU worker or opening a GPU run.
			await client.query('BEGIN READ ONLY');
			try {
				const existingRows = new Map<string, any>();
				let allExisting = true;
				for (let offset = 0; offset < entries.length; offset += transactionBatchSize) {
					const batch = entries.slice(offset, offset + transactionBatchSize);
					const rows = await fetchRows(batch);
					const prepared = await validateBatch(batch, rows);
					for (const item of prepared) {
						if (!item.row.target_present) {
							allExisting = false;
							break;
						}
						existingRows.set(item.entry.id, item.row);
					}
					if (!allExisting) break;
				}
				if (allExisting) {
					zeroWorkResult = await verifyZeroWorkResumeV1({
						manifestEntries: entries,
						pendingEntries: [],
						batchSize,
						verifyExistingBatch: async (batch: any[]) => {
							for (const entry of batch) verifyPersistedRecipeRowV1(entry, existingRows.get(entry.id));
							return batch.length;
						},
					});
					counts.sourceMatched = entries.length;
					counts.alreadyPresent = entries.length;
					workEntries = [];
					if (applyParentPlan && entries.length > 0) {
						persistCheckpointAtomically({ ...identity,
							parentManifestSha256: applyParentPlan.parentSha256, childManifestSha256: applyParentPlan.child.manifestSha256, childIndex: applyParentPlan.childIndex,
							lastId: entries.at(-1)!.id, status: 'COMMITTED', verifiedRows: entries.length,
							updatedAt: new Date().toISOString() });
					}
				}
			} finally {
				await client.query('ROLLBACK');
			}
		}
	}

	for (let offset = 0; offset < workEntries.length; offset += transactionBatchSize) {
		const batch = workEntries.slice(offset, offset + transactionBatchSize);
		const rows = await time('pgRead', () => fetchRows(batch));
		const prepared = await time('sourceValidation', () => validateBatch(batch, rows, applyGrant));
		counts.sourceMatched += prepared.length;
		const needsEmbedding = prepared.filter((item) => !item.row.target_present);
		if (checkWorker) {
			const { tokenInfo } = await embedOnAdmittedWorker(prepared.map((item) => item.text));
			counts.truncated += tokenInfo.wouldTruncate.filter(Boolean).length;
			continue;
		}
		if (!applyWrites) {
			counts.alreadyPresent += prepared.length - needsEmbedding.length;
			continue;
		}
		if (needsEmbedding.length === 0) {
			counts.alreadyPresent += prepared.length;
		} else {
			const texts = requireNonEmptyEmbeddingBatchV1(needsEmbedding.map((item) => item.text), 'eg2-apply-batch');
			if (!workerIdentity) {
				if ('gpuRunPath' in checkpoint && checkpoint.gpuRunPath) assertPreviousRunAccepted(String(checkpoint.gpuRunPath));
				await admitWorker();
			}
			const { tokenInfo, vectors, batchRequestIdByIndex } = await embedOnAdmittedWorker(texts);
			counts.truncated += tokenInfo.wouldTruncate.filter(Boolean).length;
			assertEg2WorkerBatchVectorsV1(vectors, {
				inputSha256s: needsEmbedding.map((item) => item.entry.inputSha256),
				truncated: tokenInfo.wouldTruncate,
			});

			await client.query('BEGIN');
			try {
				const txGrant = await loadActiveActorWorkspaceGrantV1(client, {
					actorId: applyActorId!,
					workspaceRevision: applyWorkspaceAuthority!.workspaceRevision!,
					taskId: applyTaskId!,
					operationScope: EG2_WRITE_OPERATION_SCOPE_V1,
				});
				if (!txGrant || txGrant.status !== 'GRANTED') {
					throw new Error(`EG2_TX_AUTHORITY_REFUSED reason=${txGrant ? `GRANT_NOT_ACTIVE:${txGrant.status}` : 'GRANT_MISSING'}`);
				}
				if (applyParentPlan || applyParentSession) assertEg2ParentGrantSourceCoverageV1({ grant: txGrant, entries: (applyParentPlan ?? applyParentSession)!.sourceEntries });
				const vectorById = new Map(needsEmbedding.map((item, i) => [item.entry.id, vectors[i]]));
				const batchRequestIdById = new Map(needsEmbedding.map((item, i) => [item.entry.id, batchRequestIdByIndex[i]]));
				const truncationById = new Map(needsEmbedding.map((item, i) => [item.entry.id, tokenInfo.wouldTruncate[i]]));
				const newlyInsertedIds = new Set<string>();
				const rowProvenance: any[] = [];
				const persisted = await persistBatchWithConflictHandlingV1({
					items: needsEmbedding.map((item) => ({
						...item,
						expectedTruncated: truncationById.get(item.entry.id),
						expectedEmbedding: vectorById.get(item.entry.id),
					})),
					fetchFreshRows: async (items: any[]) => {
						const rows = await fetchRows(items.map((item) => item.entry), true);
						const fresh = await validateBatch(items.map((item) => item.entry), rows, txGrant);
						return new Map(fresh.map((item: any) => [item.entry.id, item.row]));
					},
					insertRow: async (item: any, current: any) => {
						if (current?.target_present) return 0;
						const vector = vectorById.get(item.entry.id);
						if (!isValidEmbeddingVectorV1(vector, 768)) throw new Error(`EG2_INVALID_EMBEDDING_VECTOR id=${item.entry.id}`);
						const literal = `[${vector.join(',')}]`;
						const result = current?.retitle_previous_sha256
							? await client.query(
							`UPDATE codebase_chunk_eg2_embeddings
							    SET embedding_fp32 = $4::vector(768), embedding = $4::halfvec(768), input_sha256 = $5, input_truncated = $6
							  WHERE source_id = $1 AND representation_id = $2 AND model_revision = $3
							    AND input_sha256 = $7 AND content_hash = $8`,
							[item.entry.id, representationId, modelRevision, literal, item.inputSha256, item.expectedTruncated,
							 current.retitle_previous_sha256, current.content_hash],
						)
							: await client.query(
							`INSERT INTO codebase_chunk_eg2_embeddings
							   (source_id, relative_path, domain, content_hash, representation_id, model_revision, embedding_fp32, embedding, input_sha256, input_truncated)
							 VALUES ($1, $2, $3, $4, $5, $6, $7::vector(768), $7::halfvec(768), $8, $9)
							 ON CONFLICT (source_id, representation_id, model_revision) DO UPDATE
							 SET embedding_fp32 = EXCLUDED.embedding_fp32
							 WHERE codebase_chunk_eg2_embeddings.embedding_fp32 IS NULL
							   AND codebase_chunk_eg2_embeddings.relative_path = EXCLUDED.relative_path
							   AND codebase_chunk_eg2_embeddings.content_hash = EXCLUDED.content_hash
							   AND codebase_chunk_eg2_embeddings.input_sha256 = EXCLUDED.input_sha256
							   AND codebase_chunk_eg2_embeddings.input_truncated = EXCLUDED.input_truncated
							   AND (codebase_chunk_eg2_embeddings.embedding <=> EXCLUDED.embedding) <= 1e-4`,
							[item.entry.id, current.relative_path, current.domain, current.content_hash,
							 representationId, modelRevision, literal, item.inputSha256, item.expectedTruncated],
						);
						const inserted = result.rowCount ?? 0;
						if (inserted > 1) throw new Error('EG2_INSERT_ROWCOUNT_INVALID');
						if (inserted === 1) newlyInsertedIds.add(item.entry.id);
						return inserted;
					},
					readbackBatch: async (items: any[]) => {
						const rows = await fetchRows(items.map((item) => item.entry), true);
						const checked = await validateBatch(items.map((item) => item.entry), rows, txGrant);
						return new Map(checked.map((item: any) => [item.entry.id, {
							__eg2VerifiedContextV1: true,
							row: item.row,
							bindingDerivedProof: item.bindingDerivedProof,
							sourceRevision: item.sourceRevision,
							sourceFileSha256: item.sourceFileSha256,
							inputSha256: item.inputSha256,
						}]));
					},
					onVerified: async (item: any, readbackRow: any, verifiedContext: any, disposition: string) => {
						const proof = verifiedContext?.bindingDerivedProof;
						if (!proof?.verified) throw new Error(`EG2_ROW_PROVENANCE_SOURCE_SPAN_MISSING id=${item.entry.id}`);
						const halfvecHex = String(readbackRow.embedding_halfvec_wire_hex ?? '');
						if (!/^(?:[a-f0-9]{2}){1540}$/i.test(halfvecHex)) throw new Error(`EG2_HALFVEC_WIRE_READBACK_INVALID id=${item.entry.id}`);
						let persistedFp32: unknown;
						try { persistedFp32 = JSON.parse(String(readbackRow.embedding_fp32_text)); }
						catch { throw new Error(`EG2_FP32_READBACK_INVALID id=${item.entry.id}`); }
						const expectedFp32 = item.expectedEmbedding;
						if (!isValidEmbeddingVectorV1(persistedFp32, 768) || !isValidEmbeddingVectorV1(expectedFp32, 768)) {
							throw new Error(`EG2_FP32_READBACK_INVALID id=${item.entry.id}`);
						}
						const persistedVector = persistedFp32 as number[];
						const expectedVector = expectedFp32 as number[];
						if (persistedVector.some((value, index) => Math.fround(value) !== Math.fround(expectedVector[index]))) {
							throw new Error(`EG2_FP32_READBACK_MISMATCH id=${item.entry.id}`);
						}
						const cosineDistance = Number(readbackRow.fp32_halfvec_cosine_distance);
						const l2Distance = Number(readbackRow.fp32_halfvec_l2_distance);
						if (!Number.isFinite(cosineDistance) || cosineDistance < -1 || cosineDistance > 2
							|| !Number.isFinite(l2Distance) || l2Distance < 0) {
							throw new Error(`EG2_FP32_HALFVEC_COMPARISON_READBACK_INVALID id=${item.entry.id}`);
						}
						// Conflicts and existing FP32 rows are fully readback-checked, but only
						// rows inserted by this transaction belong in its persistence receipt.
						if (!newlyInsertedIds.has(item.entry.id) || (disposition !== 'INSERTED' && disposition !== 'FP32_RECOVERED')) return;
						rowProvenance.push({
							batchRequestId: batchRequestIdById.get(item.entry.id),
							sourceId: item.entry.id,
							sourceRef: proof.sourceRef,
							chunkId: String(readbackRow.chunk_id ?? ''),
							sourceRevision: verifiedContext.sourceRevision,
							sourceFileSha256: verifiedContext.sourceFileSha256,
							chunkSha256: proof.chunkSha256,
							storedChunkHash: proof.storedChunkHash,
							bindingChecksum: proof.bindingChecksum,
							hashMatchedBy: proof.hashMatchedBy,
							sourceByteLength: proof.sourceByteLength,
							startByte: proof.startByte,
							endByte: proof.endByte,
							sourceSpanSha256: String(proof.sourceSpanSha256).replace(/^sha256:/i, ''),
							...(proof.spanNormalization ? {
								spanNormalization: proof.spanNormalization,
								normalizedSpanSha256: proof.normalizedSpanSha256,
							} : {}),
							inputSha256: verifiedContext.inputSha256,
							inputTruncated: Boolean(item.expectedTruncated),
							fp32Vector: vectorById.get(item.entry.id),
							halfvecSendBytes: Buffer.from(halfvecHex, 'hex'),
							precisionComparison: {
								policyRevision: 'atlas.eg2-fp32-halfvec-comparison-v1',
								status: 'DIAGNOSTIC_ONLY',
								cosineDistance,
								l2Distance,
							},
						});
					},
				});
				if (persisted.inserted !== rowProvenance.length) throw new Error('EG2_ROW_PROVENANCE_COUNT_MISMATCH');
				if (rowProvenance.length > 0) {
					const rowsByRequestId = new Map<string, any[]>();
					for (const row of rowProvenance) {
						if (typeof row.batchRequestId !== 'string') throw new Error('EG2_ROW_BATCH_REQUEST_ID_MISSING');
						const { batchRequestId: requestId, ...receiptRow } = row;
						const batchRows = rowsByRequestId.get(requestId) ?? [];
						batchRows.push(receiptRow);
						rowsByRequestId.set(requestId, batchRows);
					}
					const admittedWorker = workerIdentity;
					if (!admittedWorker) throw new Error('EG2_WORKER_NOT_ADMITTED');
					for (const [requestId, rows] of rowsByRequestId) {
						const executionReceipt = buildEg2BatchExecutionReceiptV1({
							runId: gpuRun.runId,
							batchRequestId: requestId,
							workerInstanceId: admittedWorker.instanceId,
							profilePrefix: admittedWorker.profilePrefix,
							modelArtifactSha256: admittedWorker.artifacts.model_file_sha256,
							tokenizerSha256: admittedWorker.artifacts.tokenizer_sha256,
							inputRecipe,
							admittedWorkspaceRevision: applyWorkspaceAuthority!.workspaceRevision!,
							manifestSha256: parsedManifest.manifestSha256,
							representationId,
							modelRevision,
							actorId: applyActorId!,
							taskId: applyTaskId!,
							rows,
						});
						await persistEg2BatchExecutionReceiptV1(client, executionReceipt);
						gpuRun.batchReceiptIds.push(executionReceipt.execution_id);
					}
				}
				counts.inserted += persisted.inserted;
				counts.alreadyPresent += persisted.alreadyPresent;
				for (const outcome of persisted.dispositions) {
					if (outcome.disposition in counts.recoveryDispositions) {
						counts.recoveryDispositions[outcome.disposition as keyof typeof counts.recoveryDispositions] += 1;
					}
				}
				await client.query(rehearse ? 'ROLLBACK' : 'COMMIT');
				gpuRun.insertedRows = rehearse ? 0 : counts.inserted;
				saveGpuRun();
			} catch (error) {
				await client.query('ROLLBACK');
				throw error;
			}
		}
		if (applyWrites && !rehearse) {
			const checkpointRecord = { ...identity,
				...(applyParentPlan ? { parentManifestSha256: applyParentPlan.parentSha256, childManifestSha256: applyParentPlan.child.manifestSha256, childIndex: applyParentPlan.childIndex,
					status: 'COMMITTED', verifiedRows: batch.length } : {}),
				lastId: batch.at(-1)!.id, ...(gpuRunPath ? { gpuRunPath } : {}), updatedAt: new Date().toISOString() };
			persistCheckpointAtomically(checkpointRecord);
		}
		if ((offset + batch.length) % 128 === 0 || offset + batch.length === workEntries.length) {
			const elapsed = Date.now() - startedAt;
			console.log(JSON.stringify({ progress: Math.min(offset + batch.length, entries.length), total: entries.length, elapsedMs: elapsed }));
		}
	}
	if (!applyWrites || entries.length === 0) await client.query('ROLLBACK');
	const receipt = {
		schema: 'atlas.eg2-challenger-index-batch.v2',
		// The EG2 table has no revision columns, so the receipt records what authorized an apply run.
		...(applyWrites ? { authorityBasis: 'ADMITTED_BINDING_BYTE_MATCH', admittedWorkspaceRevision: applyWorkspaceAuthority?.workspaceRevision ?? null, actorId: applyActorId } : {}),
		mode: rehearse ? 'REHEARSE_ROLLED_BACK' : applyWrites ? 'APPLY' : checkWorker ? 'CHECK_WORKER' : 'DRY_RUN',
				titleRecipe: retitle ? 'RELATIVE_PATH' : 'BOUND_SOURCE_REF',
		acceptanceStatus: zeroWorkResult.zeroWork
			? zeroWorkResult.acceptanceStatus
			: (gpuRun?.embedRequests > 0 ? 'PENDING_GPU_VERIFICATION' : 'NOT_APPLICABLE'),
		gpuRunPath: gpuRunPath ? path.relative(repoRoot, gpuRunPath) : null,
		recipe,
		generatedAt: new Date().toISOString(),
		manifestPath: path.relative(repoRoot, manifestPath),
		manifestSha256: parsedManifest.manifestSha256,
		...(applyParentPlan ? { parentManifestSha256: applyParentPlan.parentSha256, childIndex: applyParentPlan.childIndex,
			childManifestSha256: applyParentPlan.child.manifestSha256, childEntryCount: applyParentPlan.child.entryCount,
			parentEntryCount: applyParentPlan.parent.entryCount } : {}),
		...(applyParentSession ? { parentManifestSha256: applyParentSession.parentSha256, childStart: applyParentSession.childStart,
			childEnd: applyParentSession.childEnd, childCount: applyParentSession.childEnd - applyParentSession.childStart + 1,
			parentEntryCount: applyParentSession.parent.entryCount,
			conservation: assertEg2ParentConservationV1({
				totalRowsN: entries.length,
				qualifiedRowsNq: counts.inserted,
				pendingOrPresentNp: counts.alreadyPresent,
				refusedNf: entries.length - counts.sourceMatched,
			}) } : {}),
		table: 'codebase_chunk_eg2_embeddings',
		representationId,
		modelRevision,
		worker: workerIdentity,
		guards: gpuRun ? { config: guards.config, stats: guards.stats, referenceModelId } : null,
		baseModelId: EMBEDDINGGEMMA2_BASE_MODEL_ID,
		promptRevision: EMBEDDINGGEMMA2_CORPUS_PROMPT_REVISION_V1,
		batchSize,
		contextLimitTokens: maxTokens,
		adaptiveBatching: workerIdentity ? {
			maxBatch: Math.min(batchSize, workerIdentity.maxBatch),
			maxPaddedTokens: workerIdentity.maxPaddedTokens,
			orderPreserved: true,
		} : null,
		canonicalAuthority: false,
		writesPerformed: applyWrites && counts.inserted > 0,
		counts,
		timingMs,
		cpuComparison: cpuWorkerInstanceId === null ? null : {
			referenceModelId, cpuWorkerInstanceId, cpuModelSha256,
			count: comparison.count, threshold: guards.config.parityMinCosine,
			minimumCosine: comparison.count ? comparison.minimumCosine : null,
			meanCosine: comparison.count ? comparison.sumCosine / comparison.count : null,
			belowThreshold: comparison.belowThreshold,
			belowThresholdTruncated: comparison.belowThresholdTruncated,
			outliers: comparisonOutliers,
			status: comparison.count === counts.selected && comparison.count > 0 && comparison.belowThreshold === 0 ? 'PASS' : 'FAIL',
		},
		elapsedMs: Date.now() - startedAt,
	};
	const outDir = path.join(repoRoot, '.tmp', 'review');
	mkdirSync(outDir, { recursive: true });
	const out = path.join(outDir, `eg2-index-batch-${applyWrites ? 'apply' : checkWorker ? 'checkworker' : 'dryrun'}-${Date.now()}.json`);
	writeFileSync(out, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
	console.log(JSON.stringify({ ...receipt, receipt: path.relative(repoRoot, out) }, null, 2));
} finally {
	await client.end();
}

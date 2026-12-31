import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { resolveVerifiedEg2QueryV1 } from '$lib/server/atlas/execution/verified-eg2-query-provider-v1.js';
import { ENV } from '$lib/server/env.server.js';
import { json, type RequestHandler } from '@sveltejs/kit';
import { z } from 'zod';
import { requireAdmin } from '$lib/server/auth-utils.js';
import { pool } from '$lib/server/db/client.js';
import { runTaskToAceVerticalSliceV1 } from '$lib/server/atlas/openspec-board/task-to-ace-vertical-slice-v1.js';
import { PostgresActorWorkspaceGrantProviderV1 } from '$lib/server/atlas/authorization/postgres-actor-workspace-grant-provider-v1.js';
import { ActorWorkspaceGrantV1Schema, type ActorWorkspaceGrantV1 } from '$lib/server/atlas/authorization/actor-workspace-grant-v1.js';
import { findRepoRoot } from '$lib/server/atlas/admission/workspace-admission-panel-v1.js';
import { createLiveSourceFetchPortV1 } from '$lib/server/atlas/execution/live-source-fetch-port-v1.js';
import { spanChecksumOf, verifySourceExcerptV1 } from '$lib/server/atlas/execution/topk-evidence-fetch-v1.js';
import { createSearchRuntimeAgenticAdapterV1 } from '$lib/server/atlas/retrieval/search-runtime-agentic-adapter-v1.js';
import { readCanonicalEg2EvidenceV1 } from '$lib/server/atlas/openspec-board/canonical-eg2-evidence-reader-v1.js';
import { getGemma4Invoker } from '$lib/server/ace/gemma4-invocation.js';
import { countTokens } from '$lib/server/llm/token-budget.js';

const EG2_SEARCH_REPRESENTATION_ID = 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1';
const EG2_STORED_REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';

type TaskAceVerifiedExcerptV1 = {
	canonicalChunkId: string;
	sourceRef: string;
	sourceRevision: string;
	contentHash: string;
	byteSpan: [number, number];
	text: string;
};

/** Select only verified excerpts that fit the admitted manifest's actual prompt budget. */
export function selectTaskAceExcerptsWithinTokenBudgetV1(input: {
	systemPrompt: string;
	basePrompt: string;
	evidence: readonly TaskAceVerifiedExcerptV1[];
	tokenBudget: number;
	countTokens: (text: string) => number;
}): { chosen: TaskAceVerifiedExcerptV1[]; userPrompt: string; estimatedPromptTokens: number } {
	if (!Number.isSafeInteger(input.tokenBudget) || input.tokenBudget < 1) {
		throw new Error('TASK_ACE_TOKEN_BUDGET_INVALID');
	}
	const chosen: TaskAceVerifiedExcerptV1[] = [];
	for (const excerpt of input.evidence) {
		const candidate = [...chosen, excerpt];
		const candidatePrompt = `${input.basePrompt}\n\nAdmitted ACE evidence:\n${candidate.map((item) => JSON.stringify(item)).join('\n')}`;
		if (input.countTokens(`${input.systemPrompt}\n${candidatePrompt}`) <= input.tokenBudget) chosen.push(excerpt);
	}
	const userPrompt = `${input.basePrompt}\n\nAdmitted ACE evidence:\n${chosen.map((item) => JSON.stringify(item)).join('\n')}`;
	return {
		chosen,
		userPrompt,
		estimatedPromptTokens: input.countTokens(`${input.systemPrompt}\n${userPrompt}`),
	};
}

const BatchErrorFixRequestSchema = z.object({
	taskKey: z.string().trim().min(1),
	targetSourceRef: z.string().trim().min(1).optional(),
	workspaceId: z.string().uuid().optional(),
	repositoryId: z.string().trim().min(1).max(256).optional(),
	query: z.string().trim().min(1).max(4000).default('batch error-fix vertical slice'),
	synthesizeWithGemma4: z.boolean().default(true),
	requestId: z.string().trim().min(1).optional(),
	executionId: z.string().trim().min(1).optional(),
	errorSignature: z.string().trim().min(1).optional()
}).strict();

function blocked(status: string, blocker: string, verticalSlice: unknown = null) {
	return json({
		schema: 'atlas.admin-batch-error-fix-response.v1',
		status,
		blocker,
		verticalSlice,
		flow: null,
		completionAllowed: false,
		dispatchAuthorized: false,
		canonicalAuthority: false,
		writesPerformed: false
	});
}

function taskGrantCoversSource(input: {
	grant: ActorWorkspaceGrantV1 | null;
	actorId: string;
	workspaceId: string;
	repositoryId: string;
	workspaceRevision: string;
	sourceRef: string;
}): boolean {
	const parsed = ActorWorkspaceGrantV1Schema.safeParse(input.grant);
	if (!parsed.success) return false;
	const grant = parsed.data;
	return grant.status === 'GRANTED'
		&& grant.actorId === input.actorId
		&& grant.workspaceId === input.workspaceId
		&& grant.repositoryId === input.repositoryId
		&& grant.workspaceRevision === input.workspaceRevision
		&& (!grant.expiresAt || Date.parse(grant.expiresAt) > Date.now())
		&& (grant.permittedSourceRefs ?? []).includes(input.sourceRef);
}

export const POST: RequestHandler = async (event) => {
	// Admin authentication is necessary but does not replace a source-scoped workspace grant.
	const admin = requireAdmin(event);

	let rawBody: unknown;
	try {
		rawBody = await event.request.json();
	} catch {
		return json({ error: 'Invalid JSON payload' }, { status: 400 });
	}

	const parsed = BatchErrorFixRequestSchema.safeParse(rawBody);
	if (!parsed.success) {
		return json({ error: 'Invalid request payload', issues: parsed.error.issues }, { status: 400 });
	}

	const { taskKey, targetSourceRef, workspaceId, repositoryId, errorSignature } = parsed.data;
	if (!workspaceId || !repositoryId) {
		return blocked(
			'BLOCKED_WORKSPACE_GRANT_SCOPE_UNRESOLVED',
			'WORKSPACE_ID_AND_REPOSITORY_ID_REQUIRED_BEFORE_SOURCE_READ'
		);
	}

	const grantProvider = new PostgresActorWorkspaceGrantProviderV1(pool);
	const repoRoot = await findRepoRoot();
	if (!repoRoot) {
		return blocked('BLOCKED_SOURCE_READBACK', 'TRUSTED_REPOSITORY_ROOT_UNAVAILABLE');
	}
	let retrieval: unknown = null;
	let eg2Binding: {
		collectionName: string;
		representationId: string;
		representationRevision: number;
		embeddingModelId: string;
		embeddingModelRevision: string;
		projectionRevision: string;
	} | null = null;
	const verticalSlice = await runTaskToAceVerticalSliceV1({
		taskKey,
		targetSourceRef,
		errorSignature,
		representationId: EG2_STORED_REPRESENTATION_ID,
		repoRoot,
		readCanonicalEg2Evidence: (chunks) => readCanonicalEg2EvidenceV1(pool, chunks),
		...(ENV.ATLAS_DATA_ENVIRONMENT === 'workstation' && process.env.EG2_COMPILE_RECEIPT_PATH
			&& process.env.EG2_COMPILE_RECEIPT_SHA256 ? {
			resolveQualifiedEg2Query: async (representationRevision: string) => {
				const moduleUrl = pathToFileURL(path.join(repoRoot, 'scripts/atlas/lib/eg2-reembed-batch-v1.mjs')).href;
				const { recipeFromCompileReceiptV1 } = await import(/* @vite-ignore */ moduleUrl) as {
					recipeFromCompileReceiptV1: (bytes: Uint8Array, sha: string) => { modelRevision: string; contextModelSha256: string; tokenizerSha256: string };
				};
				const recipe = recipeFromCompileReceiptV1(await readFile(process.env.EG2_COMPILE_RECEIPT_PATH!), process.env.EG2_COMPILE_RECEIPT_SHA256!);
				const result = await resolveVerifiedEg2QueryV1(parsed.data.query, {
					environment: ENV.ATLAS_DATA_ENVIRONMENT, workerOrigin: ENV.EG2_VERIFIED_QUERY_WORKER_ORIGIN,
					receiptBytes: await readFile(`${repoRoot}/docs/reports/eg2-cpu-query-compat-receipt-v3.json`),
					documentModelRevision: recipe.modelRevision,
				});
				if (!result) throw new Error('QUALIFIED_EG2_QUERY_UNAVAILABLE');
				return { ...result, query: parsed.data.query, documentModelArtifactSha256: `sha256:${recipe.contextModelSha256}`,
					documentTokenizerSha256: `sha256:${recipe.tokenizerSha256}`,
					documentRepresentationRevision: representationRevision };
			},
		} : {}),
		authorizeSourceRead: async ({ taskId, sourceRef, workspaceRevision }) => {
			const grant = await grantProvider.getTaskScopedEvidenceReadGrant(
				String(admin.id),
				workspaceId,
				repositoryId,
				workspaceRevision,
				taskId
			);
			return taskGrantCoversSource({
				grant,
				actorId: String(admin.id),
				workspaceId,
				repositoryId,
				workspaceRevision,
				sourceRef,
			});
		},
		retrieveBeforeAce: async ({ taskId, chunks, ordinalMap, workspaceRevision, representationRevision, modelArtifactSha256, graphRevision, expectedQueryVectorSha256 }) => {
			if (!expectedQueryVectorSha256) throw new Error('QUALIFIED_QUERY_VECTOR_BINDING_REQUIRED');
			const grant = await grantProvider.getTaskScopedEvidenceReadGrant(
				String(admin.id), workspaceId, repositoryId, workspaceRevision, taskId
			);
			if (!chunks.length || !chunks.every((chunk) => taskGrantCoversSource({
				grant,
				actorId: String(admin.id),
				workspaceId,
				repositoryId,
				workspaceRevision,
				sourceRef: chunk.sourceRef,
			}))) throw new Error('TASK_TO_ACE_PRE_RETRIEVAL_GRANT_INVALID');
			const sourceRevisionByRef = new Map<string, string>();
			for (const chunk of chunks) {
				const previous = sourceRevisionByRef.get(chunk.sourceRef);
				if (previous && previous !== chunk.sourceRevision) throw new Error('TASK_TO_ACE_PRE_RETRIEVAL_SOURCE_REVISION_CONFLICT');
				sourceRevisionByRef.set(chunk.sourceRef, chunk.sourceRevision);
			}
			const byCanonicalId = new Map(chunks.map((chunk) => [chunk.canonicalChunkId, chunk]));
			const sourceFetchPort = createLiveSourceFetchPortV1({
				baseDirectories: [repoRoot],
				spanResolver: (pick) => {
					const candidate = ordinalMap.candidates[pick.ordinal];
					const chunk = candidate ? byCanonicalId.get(candidate.canonicalId) : undefined;
					if (!candidate || candidate.candidateOrdinal !== pick.ordinal || candidate.canonicalId !== pick.canonicalId
						|| !chunk || chunk.packetKey !== candidate.packetKey || chunk.sourceRef !== candidate.sourceRef
						|| chunk.sourceRevision !== candidate.sourceRevision || !chunk.sourceSpan) return null;
					return { sourceRef: chunk.sourceRef, unit: 'bytes' as const, start: chunk.sourceSpan.start, end: chunk.sourceSpan.end };
				},
			});
			const { discoverRegisteredEg2MrlTupleV1 } = await import('$lib/server/representations/representation-registry-service.js');
			eg2Binding = await discoverRegisteredEg2MrlTupleV1({
				workspaceRevision,
				representationId: EG2_SEARCH_REPRESENTATION_ID,
			});
			if (!eg2Binding) throw new Error('REGISTERED_EG2_SEARCH_REPRESENTATION_UNAVAILABLE');
			const searchAdapter = createSearchRuntimeAgenticAdapterV1({
				taskScope: { actorId: String(admin.id), workspaceId, repositoryId, workspaceRevision },
				grantProvider,
				ordinalMap,
				sourceFetchPort,
				representationRevision,
				candidateModelRevision: modelArtifactSha256,
				candidateRepresentationId: EG2_STORED_REPRESENTATION_ID,
				searchRuntimeRepresentationRevision: eg2Binding.representationRevision,
				searchRuntimeRepresentationId: eg2Binding.representationId,
				embeddingModelId: eg2Binding.embeddingModelId,
				embeddingModelRevision: eg2Binding.embeddingModelRevision,
				graphRevision,
			});
			retrieval = await searchAdapter.searchRuntimeFusedCandidates({
				taskId,
				query: parsed.data.query,
				expectedQueryVectorSha256,
				limit: 10,
				workspaceRevision,
				representationId: 'eg2_768',
				admittedSourceBindings: [...sourceRevisionByRef].map(([sourceRef, sourceRevision]) => ({ sourceRef, sourceRevision })),
			});
			const qualifiedHits = (retrieval as { hits?: Array<{ id: string; lanes?: string[] }> }).hits ?? [];
			if ((retrieval as { verifiedQueryVectorSha256?: string }).verifiedQueryVectorSha256 !== expectedQueryVectorSha256) {
				throw new Error('QUALIFIED_QUERY_VECTOR_RECEIPT_MISMATCH');
			}
			if (!qualifiedHits.some((hit) => hit.lanes?.includes('eg2'))) throw new Error('QUALIFIED_EG2_SEARCHRUNTIME_HITS_EMPTY');
			const featureLanesByCanonicalId: Record<string, Array<'semantic' | 'lexical' | 'ast'>> = {};
			for (const hit of qualifiedHits) {
				const lanes = new Set<'semantic' | 'lexical' | 'ast'>();
				for (const lane of hit.lanes ?? []) {
					if (lane === 'eg2') lanes.add('semantic');
					else if (lane === 'bm25' || lane === 'postgres_fts' || lane === 'bm42') lanes.add('lexical');
					else if (lane === 'ast_vec') lanes.add('ast');
				}
				if (lanes.size === 0) throw new Error('SEARCHRUNTIME_FEATURE_LANE_MAPPING_EMPTY');
				featureLanesByCanonicalId[hit.id] = [...lanes];
			}
			return {
				verifiedQueryVectorSha256: expectedQueryVectorSha256,
				selectedCanonicalChunkIds: qualifiedHits.map((hit) => hit.id),
				featureLanesByCanonicalId,
				receipt: {
					verifiedQueryVectorSha256: expectedQueryVectorSha256,
					representationId: eg2Binding.representationId,
					representationRevision: eg2Binding.representationRevision,
					projectionRevision: eg2Binding.projectionRevision,
					hitCount: qualifiedHits.length,
					hits: qualifiedHits,
					canonicalAuthority: false,
					writesPerformed: false,
				},
			};
		},
		pool
	});

	if (verticalSlice.status !== 'ADMITTED_AND_REPLAYED') {
		if (verticalSlice.status === 'BLOCKED_SOURCE_READ_AUTHORIZATION') {
			return blocked('BLOCKED_AUTHORIZATION', verticalSlice.blocker, verticalSlice);
		}
		return blocked('BLOCKED_VERTICAL_SLICE', verticalSlice.status, verticalSlice);
	}

	const primaryChunk = verticalSlice.provenChunks[0];
	const workspaceRevision = primaryChunk?.workspaceRevision;
	const taskStableKey = verticalSlice.taskIdentity?.stableKey;
	if (!workspaceId || !repositoryId || !workspaceRevision || !taskStableKey) {
		return blocked(
			'BLOCKED_WORKSPACE_GRANT_SCOPE_UNRESOLVED',
			'NO_SERVER_RESOLVED_ACTOR_WORKSPACE_SOURCE_GRANT_FOR_TASK',
			verticalSlice
		);
	}

	let grant;
	try {
		grant = await grantProvider.getTaskScopedEvidenceReadGrant(
			String(admin.id),
			workspaceId,
			repositoryId,
			workspaceRevision,
			taskStableKey
		);
	} catch {
		return blocked(
			'BLOCKED_AUTHORIZATION',
			'ATLAS_TASK_EVIDENCE_READ_GRANT_LOOKUP_FAILED',
			verticalSlice
		);
	}

	const allChunksPermitted = verticalSlice.provenChunks.length > 0
		&& verticalSlice.provenChunks.every((chunk) => taskGrantCoversSource({
			grant,
			actorId: String(admin.id),
			workspaceId,
			repositoryId,
			workspaceRevision,
			sourceRef: chunk.sourceRef,
		}));

	if (!allChunksPermitted) {
		return blocked(
			'BLOCKED_AUTHORIZATION',
			'NO_ACTIVE_ATLAS_TASK_EVIDENCE_READ_GRANT_FOR_TASK_SOURCES',
			verticalSlice
		);
	}

	// SearchRuntime retrieval now runs inside the vertical slice before ACE admission.
	// Keep the final response read-only and proposal-only.
	if (!verticalSlice.contextManifest || !verticalSlice.acpProposal) {
		return blocked(
			'BLOCKED_NUMERICAL_ARTIFACT',
			'ADMITTED_ACE_CONTEXT_OR_ACP_PROPOSAL_MISSING',
			verticalSlice
		);
	}

	if (!retrieval || !eg2Binding) return blocked('BLOCKED_RETRIEVAL', 'QUALIFIED_EG2_SEARCHRUNTIME_RETRIEVAL_MISSING', verticalSlice);

	const sourcePort = createLiveSourceFetchPortV1({ baseDirectories: [repoRoot] });
	const reviewCitations = [];
	const reviewHits = z.array(z.object({
		id: z.string(), sourceRef: z.string(), sourceRevision: z.string(),
		startByte: z.number().int(), endByte: z.number().int(),
		text: z.string(), spanChecksum: z.string(),
	})).max(10).safeParse((retrieval as { hits?: unknown }).hits);
	if (reviewHits.success) {
		for (const hit of reviewHits.data) {
			const chunk = verticalSlice.provenChunks.find((item) => item.canonicalChunkId === hit.id);
			if (!chunk || chunk.sourceRef !== hit.sourceRef || chunk.sourceRevision !== hit.sourceRevision
				|| chunk.sourceSpan?.unit !== 'bytes' || chunk.sourceSpan.start !== hit.startByte
				|| chunk.sourceSpan.end !== hit.endByte) continue;
			const bytes = sourcePort.readBytes(chunk.sourceRef);
			if (!bytes) continue;
			const exact = verifySourceExcerptV1(bytes, hit.sourceRevision, hit.startByte, hit.endByte);
			if ('error' in exact || exact.text !== hit.text
				|| spanChecksumOf({ sourceRevision: hit.sourceRevision, byteStart: hit.startByte,
					byteEnd: hit.endByte, text: exact.text }) !== hit.spanChecksum) continue;
			reviewCitations.push({ ...hit, spanSha256: exact.spanSha256 });
		}
	}

	let modelSynthesis: Record<string, unknown> | null = null;
	if (parsed.data.synthesizeWithGemma4) {
		const selectedChunks = verticalSlice.provenChunks;
		const rankedIds = new Map<string, number>();
		for (const hit of (retrieval as { hits?: Array<{ id: string; rank?: number }> }).hits ?? []) {
			rankedIds.set(hit.id, hit.rank ?? Number.MAX_SAFE_INTEGER);
		}
		const excerpts: TaskAceVerifiedExcerptV1[] = [];
		for (const chunk of [...selectedChunks].sort((a, b) =>
			(rankedIds.get(a.canonicalChunkId) ?? Number.MAX_SAFE_INTEGER)
				- (rankedIds.get(b.canonicalChunkId) ?? Number.MAX_SAFE_INTEGER))) {
			if (!chunk.sourceSpan || chunk.sourceSpan.unit !== 'bytes') continue;
			const bytes = sourcePort.readBytes(chunk.sourceRef);
			if (!bytes) continue;
			const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
			if (digest !== chunk.sourceRevision || chunk.sourceSpan.start < 0 || chunk.sourceSpan.end <= chunk.sourceSpan.start
				|| chunk.sourceSpan.end > bytes.byteLength) continue;
			let text: string;
			try {
				text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(chunk.sourceSpan.start, chunk.sourceSpan.end));
			} catch {
				continue;
			}
			excerpts.push({
				canonicalChunkId: chunk.canonicalChunkId,
				sourceRef: chunk.sourceRef,
				sourceRevision: chunk.sourceRevision,
				contentHash: chunk.contentHash,
				byteSpan: [chunk.sourceSpan.start, chunk.sourceSpan.end],
				text,
			});
		}

		const manifestIdentity = verticalSlice.contextManifest.identityInput;
		const manifestIdentityComplete = Boolean(
			verticalSlice.contextManifest.identityChecksum
			&& manifestIdentity.ordinalMapChecksum
			&& manifestIdentity.retrievalPolicyRevision
			&& manifestIdentity.acePlaybookRevision
			&& manifestIdentity.evidenceRevisions.sourceRevision
			&& manifestIdentity.evidenceRevisions.representationRevision
			&& manifestIdentity.evidenceRevisions.featureRevision
			&& verticalSlice.contextManifest.v1.requestId === `request:${taskStableKey}`
		);
		if (excerpts.length === 0 || !manifestIdentityComplete) {
			modelSynthesis = { status: 'BLOCKED_EXACT_ADMITTED_ACE_EVIDENCE_UNAVAILABLE' };
		} else {
			const systemPrompt = [
				'You are Gemma 4 assisting with a task-scoped engineering proposal.',
				'Use only the supplied admitted ACE evidence. Do not invent file contents, identities, test results, or scores.',
				'If evidence is insufficient, say so. Cite each claim with its sourceRef and byte span.',
				'Return a concise proposal only. Do not claim to have edited files or executed actions.',
			].join('\n');
			const basePrompt = `Task: ${taskStableKey}\nQuery: ${parsed.data.query}`;
			const { chosen, userPrompt, estimatedPromptTokens } = selectTaskAceExcerptsWithinTokenBudgetV1({
				systemPrompt,
				basePrompt,
				evidence: excerpts,
				tokenBudget: verticalSlice.contextManifest.v1.tokenBudget,
				countTokens,
			});
			if (chosen.length === 0) {
				modelSynthesis = { status: 'BLOCKED_ACE_PROMPT_BUDGET' };
			} else {
				const response = await getGemma4Invoker().invoke(systemPrompt, userPrompt);
				modelSynthesis = {
					status: response.finish_reason === 'error' ? 'FAILED' : 'GENERATED_PROPOSAL_ONLY',
					model: response.model,
					finishReason: response.finish_reason,
					content: response.content,
					inputEvidence: chosen.map(({ text: _text, ...identity }) => identity),
					estimatedPromptTokens,
					canonicalAuthority: false,
					writesPerformed: false,
				};
			}
		}
	}

	return json({
		schema: 'atlas.admin-batch-error-fix-response.v1',
		status: 'PROPOSAL_ONLY',
		blocker: null,
		retrievalMode: 'EG2_SEARCHRUNTIME_BEFORE_ACE',
		eg2Binding,
		taskId: taskStableKey,
		workspaceRevision,
		contextManifest: verticalSlice.contextManifest,
		proposal: verticalSlice.acpProposal,
		reviewEvidence: {
			producerRevision: verticalSlice.acpProposal.schema,
			proposalId: `sha256:${createHash('sha256').update(JSON.stringify([
				taskStableKey, workspaceRevision, verticalSlice.contextManifest.identityChecksum,
				verticalSlice.acpProposal.schema, verticalSlice.acpProposal.errorSignature,
				verticalSlice.acpProposal.recommendedFixActions,
			])).digest('hex')}`,
			citations: reviewCitations,
		},
		retrieval,
		modelSynthesis,
		flow: null,
		completionAllowed: false,
		dispatchAuthorized: false,
		canonicalAuthority: false,
		writesPerformed: false
	});
};

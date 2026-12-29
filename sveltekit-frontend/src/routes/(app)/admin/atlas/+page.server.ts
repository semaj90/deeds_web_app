import { loadOkfWorkboardSummaryV1 } from '$lib/server/atlas/docs/local-doc-captures-v1.js';
import type { PageServerLoad } from './$types';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findRepoRoot } from '$lib/server/atlas/docs/doc-intelligence-read-model.js';

async function installedDocsVersions(hits: Array<{product?:string|null}>) {
	const root = findRepoRoot();
	const result: Record<string,string> = {};
	for (const base of [join(root,'sveltekit-frontend'),root]) {
		const pkg = await readFile(join(base,'package.json'),'utf8').then(JSON.parse).catch(()=>null);
		for (const product of new Set(hits.map(h=>h.product))) {
			if (!product || !/^(?:@[\w-]+\/)?[\w-]+$/.test(product) || result[product]) continue;
			const name = product==='sveltekit'?'@sveltejs/kit':product;
			if (!Object.hasOwn({...pkg?.dependencies,...pkg?.devDependencies},name)) continue;
			const installed = await readFile(join(base,'node_modules',name,'package.json'),'utf8').then(JSON.parse).catch(()=>null);
			if (installed?.name===name && typeof installed.version==='string') result[product]=installed.version;
		}
	}
	return result;
}
import { redirect } from '@sveltejs/kit';
import { ENV } from '$lib/server/env.server.js';
import { LLM_MODEL_ID } from '$lib/server/llm/runtime-contract.js';
import { documentGovernanceSummaryV1Schema } from '$lib/types/document-governance-summary-v1.js';
import { loadRecentSvelteEslintRunReceiptsV1 } from '$lib/server/admin/svelte-eslint-run-receipt-v1.mjs';

export const load: PageServerLoad = async ({ locals, fetch, url }) => {
	if (!locals.user) throw redirect(303, '/login?redirect=/admin/atlas');

	const healthPromise = fetch('/api/admin/atlas/health')
		.then(async (r) => (r.ok ? await r.json() : null))
		.catch(() => null);

	const runtimeRegistryPromise = fetch('/api/admin/atlas/runtime-registry')
		.then(async (r) => (r.ok ? await r.json() : null))
		.catch(() => null);

	const documentGovernancePromise = fetch('/api/admin/atlas/document-governance')
		.then(async (r) => {
			if (!r.ok) return null;
			const parsed = documentGovernanceSummaryV1Schema.safeParse(await r.json());
			return parsed.success ? parsed.data : null;
		})
		.catch(() => null);

	// Documentation Corpus panel: read-only snapshot + optional GET search (?docq=), rendered server-side (works without JS).
	const docsQuery = (url.searchParams.get('docq') ?? '').trim().slice(0, 300);
	const docsProduct = (url.searchParams.get('docprod') ?? '').trim().slice(0, 100);
	const docsVersion = (url.searchParams.get('docver') ?? '').trim().slice(0, 100);
	const localDocsQuery = (url.searchParams.get('localDocq') ?? '').trim().slice(0, 120);
	const localDocsOffsetRaw = Number(url.searchParams.get('localDocOffset') ?? 0);
	const localDocsOffset = Number.isSafeInteger(localDocsOffsetRaw) && localDocsOffsetRaw >= 0 ? Math.min(localDocsOffsetRaw, 100_000) : 0;
	const localDocsManifestChecksum = url.searchParams.get('manifestChecksum') ?? '';
	const extractId = url.searchParams.get('extract');
	const extractQuery = extractId === null ? '' : '?extract=' + (/^[a-f0-9]{64}$/.test(extractId) ? extractId : 'invalid');
	const docsCorpusPromise = fetch('/api/admin/atlas/docs-corpus' + extractQuery)
		.then(async (r) => (r.ok ? await r.json() : null))
		.catch(() => null);
	const localDocsSnapshotPromise = fetch(`/api/admin/atlas/docs-corpus/local-snapshot?q=${encodeURIComponent(localDocsQuery)}&offset=${localDocsOffset}${localDocsManifestChecksum ? `&manifestChecksum=${encodeURIComponent(localDocsManifestChecksum)}` : ''}`)
		.then(async (r) => (r.ok ? await r.json() : null))
		.catch(() => null);
	const docsSearchPromise = docsQuery.length >= 2
		? fetch(`/api/admin/atlas/docs-corpus/search?q=${encodeURIComponent(docsQuery)}${docsProduct ? `&product=${encodeURIComponent(docsProduct)}` : ''}${docsVersion ? `&productVersion=${encodeURIComponent(docsVersion)}` : ''}`)
				.then(async (r) => (r.ok ? await r.json() : null))
				.catch(() => null)
		: Promise.resolve(null);

	const cacheStatsPromise = locals.user.role === 'admin'
		? fetch('/api/admin/cache-stats')
			.then(async (r) => (r.ok ? await r.json() : null))
			.catch(() => null)
		: Promise.resolve(null);

	const [health, runtimeRegistry, documentGovernance, cacheStats, docsCorpus, docsSearch, localDocsSnapshot] = await Promise.all([
		healthPromise,
		runtimeRegistryPromise,
		documentGovernancePromise,
		cacheStatsPromise,
		docsCorpusPromise,
		docsSearchPromise,
		localDocsSnapshotPromise
	]);

	const workflowTaskId = url.searchParams.get('taskId');
	const workflowQueueId = url.searchParams.get('queueId');
	const workflowLane = url.searchParams.get('lane');

	const workflowQuery = new URLSearchParams();
	if (workflowTaskId) workflowQuery.set('taskId', workflowTaskId);
	if (workflowQueueId) workflowQuery.set('queueId', workflowQueueId);
	if (workflowLane) workflowQuery.set('lane', workflowLane);

	const workflowStatusPromise = workflowQuery.toString()
		? fetch(`/api/tasks/packets/workflow?${workflowQuery.toString()}`)
				.then(async (r) => (r.ok ? await r.json() : null))
				.catch(() => null)
		: Promise.resolve(null);

	const workflowStatus = await workflowStatusPromise;
	const svelteEslintRunHistory = locals.user.role === 'admin'
		? await loadRecentSvelteEslintRunReceiptsV1(10)
		: [];

	return {
		health,
		runtimeRegistry,
		documentGovernance,
		cacheStats,
		docsCorpus,
		okfWorkboard: docsCorpus ? await loadOkfWorkboardSummaryV1() : null,
		docsSearch: docsSearch ? {...docsSearch,installedVersions:await installedDocsVersions(docsSearch.hits??[])} : null,
		localDocsSnapshot,
		docsQuery,
		localDocsQuery,
		localDocsOffset,
		docsProduct,
		docsVersion,
		workflowStatus: workflowStatus?.status ?? null,
		svelteEslintRunReceipt: svelteEslintRunHistory[0] ?? null,
		svelteEslintRunHistory,
		rotorquantModelPath: ENV.ROTORQUANT_MODEL_PATH ?? ENV.TURBO_MODEL_PATH ?? ENV.HFORF_MODEL_PATH ?? 'models/ornith-1_5-9b-ad-q5_k-q4_k/hforf.gguf',
		hforfModelPath: ENV.ROTORQUANT_MODEL_PATH ?? ENV.TURBO_MODEL_PATH ?? ENV.HFORF_MODEL_PATH ?? 'models/ornith-1_5-9b-ad-q5_k-q4_k/hforf.gguf',
		llmModelId: LLM_MODEL_ID,
		embeddingOnnxPath: 'models/embeddinggemma_300m_onnx/model.onnx',
		packetJepaPath: 'models/packet-jepa/packet-jepa.pt',
		embedModel: ENV.OLLAMA_EMBED_MODEL,
		graniteDoclingModel: ENV.GRANITE_DOCLING_MODEL,
		kvProfile: process.env.TURBO_PROFILE ?? 'stock'
	};
};

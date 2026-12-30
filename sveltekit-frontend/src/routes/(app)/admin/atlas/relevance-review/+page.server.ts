import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { error, fail, redirect } from '@sveltejs/kit';
import { z } from 'zod';
import type { Actions, PageServerLoad } from './$types';

const relativePacketDir = '.tmp/review/ldr403-1798488819978';
const manifestName = 'blind-review-manifest-v1.json';
const sheetName = 'blind-review-v1.md';
const poolName = 'blind-review-v1.ndjson';
const decisionName = 'human-judgments-v1.jsonl';

type Candidate = {
	candidateId: string;
	sourceRef: string;
	contentHash: string;
	relevanceGrade: number | null;
	confidence: number | null;
	judgmentSource: string | null;
	reviewerId: string | null;
	notes: string | null;
	evidenceRefs: Array<Record<string, unknown>>;
	excerpt?: string;
};
type Query = {
	evaluationQueryId: string;
	queryText: string;
	candidates: Candidate[];
};
type Decision = { grade: number; notes: string; savedAt: string };
const manifestSchema = z.object({
	schema: z.literal('atlas.ldr403.blind-review-manifest.v1'),
	snapshot: z.string(),
	replaySha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
	poolSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
	reviewSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
	queries: z.number().int().positive(),
	candidateJudgmentsPending: z.number().int().nonnegative(),
	absentPageQueries: z.number().int().nonnegative(),
	adversarial: z.string(),
	goldLabels: z.number().int().nonnegative(),
	trainingEligible: z.boolean(),
	productionAdmission: z.boolean()
}).strict();

const roots = () => {
	const cwd = process.cwd();
	return [cwd, path.resolve(cwd, '..'), path.resolve(cwd, '../..')];
};
const packetPath = (file: string) => {
	const root = roots().find((candidate) => existsSync(path.join(candidate, relativePacketDir, manifestName)));
	if (!root) throw new Error('BLIND_REVIEW_PACKET_UNAVAILABLE');
	return path.join(root, relativePacketDir, file);
};
const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

async function readPacket() {
	const [manifestBytes, sheetBytes, poolBytes, replayBytes] = await Promise.all([
		readFile(packetPath(manifestName)), readFile(packetPath(sheetName)), readFile(packetPath(poolName)), readFile(packetPath('admitted-ranking-replay-v1.json'))
	]);
	const manifest = manifestSchema.parse(JSON.parse(manifestBytes.toString('utf8')));
	if (
		manifest.schema !== 'atlas.ldr403.blind-review-manifest.v1' ||
		manifest.reviewSha256 !== `sha256:${sha256(sheetBytes)}` ||
		manifest.poolSha256 !== `sha256:${sha256(poolBytes)}` ||
		manifest.replaySha256 !== `sha256:${sha256(replayBytes)}` ||
		manifest.candidateJudgmentsPending !== 20 || manifest.goldLabels !== 0
	) throw new Error('BLIND_REVIEW_PACKET_DIGEST_MISMATCH');
	const groups = poolBytes.toString('utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
	const queries: Query[] = groups.map((group) => ({
		evaluationQueryId: String(group.evaluationQueryId ?? ''),
		queryText: String(group.queryText ?? ''),
		candidates: (Array.isArray(group.candidates) ? group.candidates : []).map((raw) => {
			const candidate = raw as Record<string, unknown>;
			return {
				candidateId: String(candidate.candidateId ?? ''),
				sourceRef: String(candidate.sourceRef ?? ''),
				contentHash: String(candidate.contentHash ?? ''),
				relevanceGrade: null, confidence: null, judgmentSource: null, reviewerId: null, notes: null,
				evidenceRefs: Array.isArray(candidate.evidenceRefs) ? candidate.evidenceRefs as Array<Record<string, unknown>> : []
			};
		})
	}));
	const sheet = sheetBytes.toString('utf8');
	let activeQuery = -1;
	let activeCandidate: Candidate | null = null;
	let quoteLines: string[] = [];
	const flush = () => {
		if (activeCandidate && activeQuery >= 0) activeCandidate.excerpt = quoteLines.join('\n').trim();
		quoteLines = [];
	};
	for (const line of sheet.split(/\r?\n/)) {
		if (line.startsWith('## ') && !line.startsWith('### ')) {
			flush(); activeCandidate = null;
			activeQuery = queries.findIndex((query) => query.queryText === line.slice(3).trim());
		} else if (line.startsWith('### ')) {
			flush();
			const id = line.slice(4).trim();
			activeCandidate = activeQuery >= 0 ? queries[activeQuery].candidates.find((c) => c.candidateId === id) ?? null : null;
		} else if (activeCandidate && (line.startsWith('> ') || line === '>')) {
			quoteLines.push(line === '>' ? '' : line.slice(2));
		}
	}
	flush();
	if (queries.reduce((sum, query) => sum + query.candidates.length, 0) !== 20 || queries.some((q) => q.candidates.some((c) => !('excerpt' in c)))) {
		throw new Error('BLIND_REVIEW_SHEET_ALIGNMENT_FAILED');
	}
	return { manifest, queries, datasetSha256: `sha256:${sha256(poolBytes)}` };
}

async function readDecisions(datasetSha256: string, reviewerId: string) {
	let lines: string[];
	try { lines = (await readFile(packetPath(decisionName), 'utf8')).split(/\r?\n/).filter(Boolean); }
	catch (cause) { if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw cause; }
	const latest: Record<string, Decision> = {};
	for (const line of lines) {
		const record = JSON.parse(line) as Record<string, unknown>;
		if (record.datasetSha256 !== datasetSha256 || record.reviewerId !== reviewerId) continue;
		latest[`${String(record.evaluationQueryId)}|${String(record.candidateId)}`] = {
			grade: Number(record.relevanceGrade), notes: String(record.notes ?? ''), savedAt: String(record.savedAt)
		};
	}
	return latest;
}

export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.user) throw redirect(303, '/login?redirect=/admin/atlas/relevance-review');
	if (locals.user.role !== 'admin') throw error(403, 'Admin only');
	try {
		const packet = await readPacket();
	const decisions = await readDecisions(packet.datasetSha256, locals.user.id);
	return { ...packet, decisions, pendingJudgments: Math.max(0, 20 - Object.keys(decisions).length), error: null };
	} catch {
		throw error(503, 'The frozen blind-review packet is unavailable or its digest check failed.');
	}
};

const judgmentSchema = z.object({
	evaluationQueryId: z.string().regex(/^sha256:[a-f0-9]{64}$/),
	candidateId: z.string().min(1).max(512),
	contentHash: z.string().regex(/^[a-f0-9]{64}$/),
	datasetSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
	relevanceGrade: z.coerce.number().int().min(0).max(3),
	notes: z.string().max(1000).default('')
}).strict();

export const actions: Actions = {
	judge: async (event) => {
		if (!event.locals.user) throw redirect(303, '/login?redirect=/admin/atlas/relevance-review');
		if (event.locals.user.role !== 'admin') throw error(403, 'Admin only');
		if (event.request.headers.get('origin') !== event.url.origin) return fail(403, { error: 'Same-origin review submission required.' });
		const form = await event.request.formData();
		const parsed = judgmentSchema.safeParse(Object.fromEntries(form));
		if (!parsed.success) return fail(400, { error: 'Invalid relevance judgment.' });
		try {
			const packet = await readPacket();
			const input = parsed.data;
			const query = packet.queries.find((item) => item.evaluationQueryId === input.evaluationQueryId);
			const candidate = query?.candidates.find((item) => item.candidateId === input.candidateId);
			if (input.datasetSha256 !== packet.datasetSha256 || !candidate || candidate.contentHash !== input.contentHash) {
				return fail(409, { error: 'Review packet changed; reload before submitting.' });
			}
			const savedAt = new Date().toISOString();
			const record = {
				schema: 'atlas.blind-relevance-human-judgment.v1', datasetSha256: packet.datasetSha256,
				evaluationQueryId: input.evaluationQueryId, candidateId: input.candidateId, contentHash: input.contentHash,
				relevanceGrade: input.relevanceGrade, notes: input.notes, judgmentSource: 'HUMAN_REVIEWED',
				reviewerId: event.locals.user.id, savedAt, canonicalAuthority: false, trainingEligible: false
			};
			const file = packetPath(decisionName);
			await mkdir(path.dirname(file), { recursive: true });
			await appendFile(file, `${JSON.stringify(record)}\n`, { encoding: 'utf8', flag: 'a' });
			return { saved: true, savedAt };
		} catch {
			return fail(503, { error: 'Could not save the review receipt.' });
		}
	}
};

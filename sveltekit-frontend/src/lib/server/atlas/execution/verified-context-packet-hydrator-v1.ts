import { createHash } from 'node:crypto';
import { AceContextPacketV1Schema, sanitizeContentViaNesLut } from '../agentic/hermes-adaptive-pipeline-v1.js';
import { PromptPlanV1Schema } from '../prefill/prompt-plan-v1.js';
import {
	consumeVerifiedContextTextV1,
	refuseVerifiedContextV1,
	verifyVerifiedContextMastraReadbackV1,
	type VerifiedContextRefusalV1,
	type VerifiedContextResponseV1,
} from './verified-context-service-v1.js';
import { z } from 'zod';

const MAX_CONTEXT_BLOB_BYTES = 96 * 1024;
const CitationIndexV1Schema = z.array(z.object({
	canonicalId: z.string().min(1),
	sourceRef: z.string().min(1),
	sourceRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
	byteStart: z.number().int().nonnegative(),
	byteEnd: z.number().int().positive(),
	spanChecksum: z.string().regex(/^[a-f0-9]{64}$/),
	evidenceRefs: z.array(z.string().min(1)).min(1),
}).strict().refine((row) => row.byteEnd > row.byteStart, 'INVALID_EVIDENCE_SPAN')).min(1).max(10);

export interface HydratedVerifiedContextPacketV1 {
	requestId: string;
	contextManifestChecksum: string;
	contextPacketDigest: string;
	promptPlanChecksum: string;
	systemPrompt: string;
	userQuery: string;
	modelRevision: string;
	maxInputTokens: number;
	reservedOutputTokens: number;
	contextLimitTokens: number;
	readback: Extract<VerifiedContextResponseV1, { status: 'ADMITTED' }>;
}

/**
 * Verify and hydrate the service-owned ACE packet for one immediate model call.
 * This is an in-memory handoff: it does not persist source text to Valkey, Redis,
 * PostgreSQL, or a model cache.
 */
export function hydrateVerifiedContextPacketForGemmaV1(
	result: VerifiedContextResponseV1,
	query: string,
	): HydratedVerifiedContextPacketV1 | { status: 'REFUSED'; result: VerifiedContextRefusalV1 } {
	const readback = verifyVerifiedContextMastraReadbackV1(result);
	if (readback.status !== 'ADMITTED') return { status: 'REFUSED', result: readback };

	let packet;
	let plan;
	try {
		packet = AceContextPacketV1Schema.parse(readback.aceContextPacket);
		plan = PromptPlanV1Schema.parse(readback.promptPlan);
	} catch {
		return {
			status: 'REFUSED',
			result: refuseVerifiedContextV1(readback.requestId, 'VERIFIED_CONTEXT_PACKET_HYDRATION_INVALID', 'IMMUTABLE_PACKET_HYDRATOR'),
		};
	}

	const digest = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
	const queries = plan.segments.filter(segment => segment.kind === 'USER_QUERY');
	if (!query.trim() || queries.length !== 1 || queries[0].contentChecksum !== digest(query)
		|| plan.requestId !== readback.requestId
		|| plan.contextManifestChecksum !== readback.contextManifestChecksum
		|| plan.checksumSha256 !== readback.promptPlanChecksum
		|| Buffer.byteLength(packet.contextBlob, 'utf8') > MAX_CONTEXT_BLOB_BYTES) {
		return {
			status: 'REFUSED',
			result: refuseVerifiedContextV1(readback.requestId, 'VERIFIED_CONTEXT_PACKET_HYDRATION_BINDING_MISMATCH', 'IMMUTABLE_PACKET_HYDRATOR'),
		};
	}

	const receipt = readback.receipt as Record<string, unknown>;
	const citationIndex = CitationIndexV1Schema.safeParse(receipt.sourceEvidence);
	if (!citationIndex.success) {
		return {
			status: 'REFUSED',
			result: refuseVerifiedContextV1(readback.requestId, 'VERIFIED_CONTEXT_CITATION_INDEX_INVALID', 'IMMUTABLE_PACKET_HYDRATOR'),
		};
	}

	const bound = consumeVerifiedContextTextV1(result);
	const evidence = plan.segments.filter(segment => segment.kind === 'EVIDENCE');
	const refs = new Set(citationIndex.data.flatMap(item => item.evidenceRefs));
	if (!bound || typeof receipt.modelRevision !== 'string' || !receipt.modelRevision.trim()
		|| digest(bound.system) !== plan.segments[0]?.contentChecksum
		|| digest(bound.instruction) !== plan.segments[1]?.contentChecksum
		|| refs.size !== evidence.length || bound.references.length !== evidence.length
		|| bound.references.some(({ ref, content }, i) => !refs.has(ref) || evidence[i].evidenceRefs[0] !== ref
			|| digest(content) !== evidence[i].contentChecksum)) {
		return { status: 'REFUSED', result: refuseVerifiedContextV1(readback.requestId, 'VERIFIED_CONTEXT_TEXT_BINDING_MISMATCH', 'IMMUTABLE_PACKET_HYDRATOR') };
	}
	const systemPrompt = [bound.system, bound.instruction, 'Cite sourceRef and byte ranges from the citation index.'].join('\n');
	const reference = JSON.stringify({ task: bound.taskText, citations: citationIndex.data, evidence: bound.references });
	if (Buffer.byteLength(reference, 'utf8') > MAX_CONTEXT_BLOB_BYTES) {
		return {
			status: 'REFUSED',
			result: refuseVerifiedContextV1(readback.requestId, 'VERIFIED_CONTEXT_MODEL_INPUT_BUDGET_EXCEEDED', 'IMMUTABLE_PACKET_HYDRATOR'),
		};
	}

	return {
		requestId: readback.requestId,
		contextManifestChecksum: readback.contextManifestChecksum,
		contextPacketDigest: readback.contextPacketDigest,
		promptPlanChecksum: readback.promptPlanChecksum,
		systemPrompt,
		userQuery: [sanitizeContentViaNesLut(reference).sanitized, query].join('\n\n'),
		modelRevision: receipt.modelRevision,
		maxInputTokens: plan.maxInputTokens,
		reservedOutputTokens: plan.reservedOutputTokens,
		contextLimitTokens: plan.contextLimitTokens,
		readback,
	};
}

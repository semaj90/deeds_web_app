import { createHash } from 'node:crypto';
import {
	buildDiagnosticAcePacketV1,
	type BuildDiagnosticAcePacketInputV1,
	type DiagnosticAcePacketV1,
} from './diagnostic-error-ace-bridge-v1.js';
import {
	buildPromptPlanV1,
	DEFAULT_MAX_INPUT_TOKENS,
	DEFAULT_RESERVED_OUTPUT_TOKENS,
	LLAMA_SERVER_CONTEXT_LIMIT_TOKENS,
	type PromptPlanV1,
} from '../prefill/prompt-plan-v1.js';

export interface DiagnosticRepairPromptBundleV1 {
	schema: 'atlas.ard01-diagnostic-repair-prompt-bundle.v1';
	authority: 'PROPOSAL_ONLY';
	canonicalAuthority: false;
	writesPerformed: false;
	packet: DiagnosticAcePacketV1;
	promptPlan: PromptPlanV1;
	promptSegmentContent: Array<{ ordinal: number; content: string }>;
}

const sha256Hex = (text: string): string =>
	createHash('sha256').update(text, 'utf8').digest('hex');

/** Conservative char/4 estimate matching online bounded prompt planning. */
const estimateTokens = (text: string): number =>
	Math.max(1, Math.ceil(Buffer.byteLength(text, 'utf8') / 4));

const stripSha256Prefix = (value: string): string =>
	value.startsWith('sha256:') ? value.slice(7) : value;

export function compileDiagnosticRepairPromptBundleV1(
	input: BuildDiagnosticAcePacketInputV1 & {
		requestId: string;
		tokenizerRevision?: string;
		promptTemplateRevision?: string;
		instructionRevision?: string;
		contextLimitTokens?: number;
		reservedOutputTokens?: number;
		maxInputTokens?: number;
	}
):
	| { ok: true; bundle: DiagnosticRepairPromptBundleV1 }
	| { ok: false; error: string } {
	const packetRes = buildDiagnosticAcePacketV1(input);
	if (!packetRes.ok) {
		return {
			ok: false,
			error: 'error' in packetRes ? packetRes.error : 'DIAGNOSTIC_ACE_PACKET_FAILED',
		};
	}
	const { packet } = packetRes;

	const systemText = [
		'You are a bounded Parent Atlas diagnostic triage assistant.',
		'Authority: PROPOSAL_ONLY. You cannot mutate files, databases, caches, or weights.',
		'Respond concisely with one JSON object containing keys: summary, targetPath, safeNextCommand, requiresHumanApproval (must be true).',
		'Never emit hidden thoughts, chain-of-thought, kv_cache, or tensor fields.',
	].join('\n');

	const evidenceLines = packet.admittedEvidence.map(
		(e, i) =>
			`[${i + 1}] chunkId=${e.chunkId} sourceRef=${e.sourceRef} score=${e.score}\n${e.snippet}`
	);
	const evidenceText = [
		`canonicalErrorKey: ${packet.canonicalErrorKey}`,
		`errorCode: ${packet.errorCode}`,
		`occurrences: ${packet.occurrences}`,
		`workspaceRevision: ${packet.workspaceRevision}`,
		`representationId: ${packet.representationId}`,
		`projectionRevision: ${packet.projectionRevision}`,
		`packetSha256: ${packet.packetSha256}`,
		'',
		'Admitted Evidence Spans:',
		...evidenceLines,
	].join('\n');

	const userText = [
		`Triage ${packet.errorCode} (${packet.canonicalErrorKey}) using only the admitted evidence spans.`,
		`Candidate proposals: ${packet.proposedActions.map((p) => `${p.proposalId} (${p.targetPath})`).join(', ')}.`,
		'Output strict JSON only.',
	].join('\n');

	const contents = [
		{
			ordinal: 0,
			kind: 'SYSTEM' as const,
			packetKey: null as string | null,
			evidenceRefs: [] as string[],
			content: systemText,
		},
		{
			ordinal: 1,
			kind: 'EVIDENCE' as const,
			packetKey: `ace:packet:${packet.canonicalErrorKey}`,
			evidenceRefs: packet.admittedEvidence.map((e) => e.sourceRef),
			content: evidenceText,
		},
		{
			ordinal: 2,
			kind: 'USER_QUERY' as const,
			packetKey: null as string | null,
			evidenceRefs: [] as string[],
			content: userText,
		},
	];

	const contextLimitTokens = input.contextLimitTokens ?? LLAMA_SERVER_CONTEXT_LIMIT_TOKENS;
	const reservedOutputTokens = input.reservedOutputTokens ?? DEFAULT_RESERVED_OUTPUT_TOKENS;
	const maxInputTokens = input.maxInputTokens ?? Math.min(DEFAULT_MAX_INPUT_TOKENS, contextLimitTokens - reservedOutputTokens);

	let promptPlan: PromptPlanV1;
	try {
		promptPlan = buildPromptPlanV1({
			requestId: input.requestId,
			contextManifestChecksum: stripSha256Prefix(packet.packetSha256),
			tokenizerRevision: input.tokenizerRevision ?? 'ornith-1.5-9b-tiktoken',
			promptTemplateRevision: input.promptTemplateRevision ?? 'ard01-tpl-v1',
			instructionRevision: input.instructionRevision ?? 'ard01-inst-v1',
			segments: contents.map((seg) => ({
				ordinal: seg.ordinal,
				kind: seg.kind,
				packetKey: seg.packetKey,
				evidenceRefs: seg.evidenceRefs,
				contentChecksum: sha256Hex(seg.content),
				tokenCount: estimateTokens(seg.content),
			})),
			contextLimitTokens,
			reservedOutputTokens,
			maxInputTokens,
		});
	} catch (err) {
		return {
			ok: false,
			error: `DIAGNOSTIC_PROMPT_PLAN_INVALID:${err instanceof Error ? err.message : String(err)}`,
		};
	}

	return {
		ok: true,
		bundle: {
			schema: 'atlas.ard01-diagnostic-repair-prompt-bundle.v1',
			authority: 'PROPOSAL_ONLY',
			canonicalAuthority: false,
			writesPerformed: false,
			packet,
			promptPlan,
			promptSegmentContent: contents.map((seg) => ({
				ordinal: seg.ordinal,
				content: seg.content,
			})),
		},
	};
}

const FORBIDDEN_OUTPUT_KEYS = ['hiddenThoughts', 'chainOfThought', 'kv_cache', 'tensor'] as const;

export function sanitizeDiagnosticSynthesisTextV1(rawText: string): {
	ok: boolean;
	sanitized: string;
	strippedFields: string[];
	parsed: Record<string, unknown> | null;
} {
	const strippedFields: string[] = [];
	const trimmed = rawText.trim();
	const jsonCandidate = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
	try {
		const obj = JSON.parse(jsonCandidate) as Record<string, unknown>;
		if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
			for (const key of FORBIDDEN_OUTPUT_KEYS) {
				if (key in obj) {
					delete obj[key];
					strippedFields.push(key);
				}
			}
			// Always enforce human approval boundary regardless of model output
			obj.requiresHumanApproval = true;
			return {
				ok: true,
				sanitized: JSON.stringify(obj),
				strippedFields,
				parsed: obj,
			};
		}
	} catch {
		// Fall through to raw text return (still without persistence)
	}
	return {
		ok: false,
		sanitized: trimmed,
		strippedFields,
		parsed: null,
	};
}

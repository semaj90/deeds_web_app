import { validateStory, type ActorSpec, type Story } from './engine.js';
import { validateGrounding } from './grounding-v1.js';

/** What the author of a story is allowed to cite: one authorized case and one frozen evidence snapshot. */
export interface EvidenceSnapshot {
	/** Digest of the frozen chunk set; a proposal built from another digest is stale. */
	digest: string;
	caseScope: string;
	/** chunk id -> the source revision the passage was read at. */
	chunks: ReadonlyMap<string, { revision: string; text: string }>;
}

/** `VERIFIED` needs a model verdict on every line; rule-only support is `RULE_SUPPORTED`. */
export type GroundingStatus = 'PROPOSED' | 'RULE_SUPPORTED' | 'VERIFIED' | 'REJECTED';

/** Reuses the existing `Story`; this wrapper only adds provenance and review state. A proposal never self-promotes. */
export interface GroundedStoryProposal {
	proposalId: string;
	sourceSnapshotDigest: string;
	caseScope: string;
	storyVersion: string;
	story: Story;
	groundingStatus: GroundingStatus;
}

export type SupportVerdict = 'SUPPORTED' | 'UNSUPPORTED' | 'UNKNOWN';
/** Decides whether a passage supports a line. Embedding similarity alone must not answer SUPPORTED. */
export type SupportVerifier = 'model' | 'rule';
export interface SupportJudgement {
	verdict: SupportVerdict;
	/** Which checker actually decided, so a model outage stays visible. */
	verifier: SupportVerifier;
}
export type SupportChecker = (line: string, passage: string) => SupportJudgement;
export type AsyncSupportChecker = (line: string, passage: string) => Promise<SupportJudgement>;

/** One judged dialogue line of a story batch. */
export interface LineJudgement {
	cueId: string;
	chunkId: string;
	sourceRevision: string;
	line: string;
	passage: string;
	verdict: SupportVerdict;
	verifier: SupportVerifier | null;
}

const firstSentence = (text: string, max = 240): string => {
	const clean = text.replace(/\s+/g, ' ').trim();
	const m = clean.match(/^.*?[.!?](\s|$)/);
	const s = (m ? m[0] : clean).trim();
	return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
const slug = (id: string) => id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'x';

export interface BuildInput {
	proposalId: string;
	storyId: string;
	title: string;
	actors: ActorSpec[];
	/** The actor who speaks the lines. */
	speakerActorId: string;
	snapshot: EvidenceSnapshot;
	/** Chunk ids to build from, in the order they should be spoken. */
	chunkIds: string[];
	startTick?: number;
	gapTicks?: number;
}

/**
 * Deterministic template fallback: one dialogue cue per chunk, the line being that chunk's first sentence, each cue
 * citing its chunk. Nothing is invented; a chunk the snapshot does not hold is skipped and reported by the validator
 * later, not papered over. Same input gives the same proposal.
 */
export function buildGroundedProposal(input: BuildInput): GroundedStoryProposal {
	const start = input.startTick ?? 60;
	const gap = input.gapTicks ?? 90;
	const cues: Story['cues'] = [{ id: 'phase-testimony', tick: start - 30, actorId: input.speakerActorId, kind: 'phase', value: 'testimony' }];
	input.chunkIds.forEach((chunkId, index) => {
		const chunk = input.snapshot.chunks.get(chunkId);
		if (!chunk) return;
		cues.push({
			id: `say-${String(index).padStart(3, '0')}-${slug(chunkId)}`,
			tick: start + index * gap,
			actorId: input.speakerActorId,
			kind: 'dialogue',
			value: firstSentence(chunk.text),
			requiredEvidence: chunkId
		});
	});
	cues.sort((a, b) => a.tick - b.tick || a.id.localeCompare(b.id));
	return {
		proposalId: input.proposalId,
		sourceSnapshotDigest: input.snapshot.digest,
		caseScope: input.snapshot.caseScope,
		storyVersion: '1',
		story: { version: 1, id: input.storyId, title: input.title, actors: input.actors, cues },
		groundingStatus: 'PROPOSED'
	};
}

export interface GroundingGates {
	structural: { ok: boolean; reasons: string[] };
	semantic: { ok: boolean; unsupported: string[]; unknown: string[] };
}

function structuralLines(proposal: GroundedStoryProposal, snapshot: EvidenceSnapshot): { structural: GroundingGates['structural']; lines: LineJudgement[] } {
	const reasons: string[] = [];
	if (!validateStory(proposal.story)) reasons.push('STORY_INVALID');
	if (proposal.sourceSnapshotDigest !== snapshot.digest) reasons.push('SNAPSHOT_DIGEST_MISMATCH');
	if (proposal.caseScope !== snapshot.caseScope) reasons.push('CASE_SCOPE_MISMATCH');
	const g = validateGrounding(proposal.story, snapshot.chunks.keys());
	if (g.missing.length) reasons.push(`UNCITED:${g.missing.join(',')}`);
	if (g.unknownChunk.length) reasons.push(`UNKNOWN_CHUNK:${g.unknownChunk.join(',')}`);
	const structural = { ok: reasons.length === 0, reasons };
	const lines: LineJudgement[] = [];
	if (structural.ok) {
		for (const cue of proposal.story.cues) {
			if (cue.kind !== 'dialogue') continue;
			const chunk = snapshot.chunks.get(cue.requiredEvidence!)!;
			lines.push({ cueId: cue.id, chunkId: cue.requiredEvidence!, sourceRevision: chunk.revision, line: cue.value, passage: chunk.text, verdict: 'UNKNOWN', verifier: null });
		}
	}
	return { structural, lines };
}

function summarize(structural: GroundingGates['structural'], lines: LineJudgement[]): { status: GroundingStatus; gates: GroundingGates; lines: LineJudgement[] } {
	const unsupported = lines.filter((l) => l.verdict === 'UNSUPPORTED').map((l) => l.cueId);
	const unknown = lines.filter((l) => l.verdict === 'UNKNOWN').map((l) => l.cueId);
	const semantic = { ok: structural.ok && unsupported.length === 0 && unknown.length === 0, unsupported, unknown };
	const status: GroundingStatus =
		!structural.ok || unsupported.length ? 'REJECTED'
		: !semantic.ok ? 'PROPOSED'
		: lines.every((l) => l.verifier === 'model') ? 'VERIFIED'
		: 'RULE_SUPPORTED';
	return { status, gates: { structural, semantic }, lines };
}

/**
 * Two separate gates. Structural: the story validates, the proposal was built from THIS snapshot and case, and every
 * dialogue cue cites a chunk the snapshot holds. Semantic: the cited passage supports the line, judged by `check`.
 * Without a checker every line is UNKNOWN, so the status stays PROPOSED: unverified is never reported as verified.
 */
export function evaluateGrounding(proposal: GroundedStoryProposal, snapshot: EvidenceSnapshot, check?: SupportChecker) {
	const { structural, lines } = structuralLines(proposal, snapshot);
	if (check) for (const line of lines) Object.assign(line, check(line.line, line.passage));
	return summarize(structural, lines);
}

/** Batch form for async/local-model checkers. Lines are judged one at a time: the local server has a single slot. */
export async function evaluateGroundingAsync(proposal: GroundedStoryProposal, snapshot: EvidenceSnapshot, checkAsync?: AsyncSupportChecker) {
	const { structural, lines } = structuralLines(proposal, snapshot);
	if (checkAsync) for (const line of lines) Object.assign(line, await checkAsync(line.line, line.passage));
	return summarize(structural, lines);
}

/** Bump when the checker prompt below changes, so offline DSPy runs never mix prompts. */
export const SUPPORT_PROMPT_REVISION = 'courtroom.support-prompt.v1';

/**
 * Judged lines as offline DSPy example records. They are model/rule predictions, not gold: `label` stays null and
 * nothing is training eligible until a reviewer labels it. They carry case evidence text, so keep them in case scope.
 */
export function toDspyExamplesV1(proposal: GroundedStoryProposal, lines: LineJudgement[]) {
	return lines.map((l) => ({
		schema: 'courtroom.support-example.v1' as const,
		caseScope: proposal.caseScope,
		snapshotDigest: proposal.sourceSnapshotDigest,
		chunkId: l.chunkId,
		sourceRevision: l.sourceRevision,
		promptRevision: SUPPORT_PROMPT_REVISION,
		inputs: { passage: l.passage, line: l.line },
		prediction: { verdict: l.verdict, verifier: l.verifier },
		label: null,
		reviewStatus: 'UNREVIEWED' as const,
		trainingEligible: false as const
	}));
}

const STOP_WORDS = new Set([
	'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from',
	'has', 'he', 'in', 'is', 'it', 'its', 'of', 'on', 'that', 'the',
	'to', 'was', 'were', 'will', 'with'
]);

const NEGATION_WORDS = new Set([
	'not', 'never', 'no', 'none', 'neither', 'nor', 'cannot', "can't",
	"didn't", "wasn't", "weren't", "isn't", "aren't", 'denies', 'denied'
]);

function extractTokens(text: string): string[] {
	return text
		.toLowerCase()
		.replace(/[^a-z0-9\s]/g, ' ')
		.split(/\s+/)
		.filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

function extractNumbersAndDates(text: string): string[] {
	const matches = text.match(/\b\d+(?:[.,]\d+)*(?:\$|%|st|nd|rd|th)?\b/gi);
	return matches ? matches.map((m) => m.toLowerCase().replace(/,/g, '')) : [];
}

/**
 * Deterministic rule-based semantic support checker.
 * Evaluates text containment, polarity/negation consistency, and numeric consistency.
 * Embedding similarity alone must not answer SUPPORTED.
 */
export function createRuleBasedSupportChecker(): SupportChecker {
	const verdictFor = (line: string, passage: string): SupportVerdict => {
		const normalize = (text: string) => text.toLowerCase().replace(/\u2019/g, "'").replace(/\s+/g, ' ').trim();
		const negated = (text: string) => text.split(/[^a-z']+/).some((w) => NEGATION_WORDS.has(w));
		const cleanLine = normalize(line);
		const cleanPassage = normalize(passage);

		if (!cleanLine || !cleanPassage) return 'UNKNOWN';

		const lineNegated = negated(cleanLine);
		const sentences = cleanPassage.split(/(?<=[.!?;])\s+/);

		// A verbatim match only counts if its sentence has the same polarity: a fragment can drop the "not".
		const quoting = sentences.filter((sentence) => sentence.includes(cleanLine));
		if (quoting.length) return quoting.some((sentence) => negated(sentence) === lineNegated) ? 'SUPPORTED' : 'UNSUPPORTED';

		// The closest sentence (two or more shared content words) says the opposite
		const lineTokens = extractTokens(line);
		const shared = (sentence: string) => { const tokens = new Set(extractTokens(sentence)); return lineTokens.filter((t) => tokens.has(t)).length; };
		const closest = sentences.reduce((best, sentence) => (shared(sentence) > shared(best) ? sentence : best), sentences[0]);
		const passageNegated = negated(closest);
		if (lineNegated !== passageNegated && shared(closest) >= 2) return 'UNSUPPORTED';

		// Check numbers and numeric dates
		const lineNumbers = extractNumbersAndDates(line);
		const passageNumbers = new Set(extractNumbersAndDates(passage));
		for (const num of lineNumbers) {
			if (!passageNumbers.has(num)) {
				// Line mentions specific figure or date absent from passage
				return 'UNSUPPORTED';
			}
		}

		// Check content token overlap
		const contentTokens = extractTokens(line);
		if (contentTokens.length === 0) return 'UNKNOWN';

		const pTokens = new Set(extractTokens(passage));
		const overlapCount = contentTokens.filter((t) => pTokens.has(t)).length;
		const overlapRatio = overlapCount / contentTokens.length;

		if (overlapRatio >= 0.85 && lineNegated === passageNegated) {
			return 'SUPPORTED';
		}

		return 'UNKNOWN';
	};
	return (line, passage) => ({ verdict: verdictFor(line, passage), verifier: 'rule' });
}

export interface OrnithSupportCheckerOptions {
	endpoint?: string;
	model?: string;
	timeoutMs?: number;
	fetchFn?: typeof fetch;
}

/**
 * Creates an Ornith 1.5 local-model (:8090) semantic support checker.
 * Falls back to the rule-based checker if the local endpoint is unreachable.
 */
export function createOrnithSupportChecker(
	options: OrnithSupportCheckerOptions = {}
): AsyncSupportChecker {
	const endpoint = options.endpoint ?? 'http://127.0.0.1:8090/v1/chat/completions';
	const model = options.model ?? 'ornith-1.5-9b';
	const timeoutMs = options.timeoutMs ?? 2500;
	const fetchImpl = options.fetchFn ?? fetch;
	const fallbackChecker = createRuleBasedSupportChecker();

	return async (line: string, passage: string): Promise<SupportJudgement> => {
		try {
			const prompt = `Analyze whether the following evidence passage strictly supports the spoken line.
Evidence passage:
"${passage}"

Spoken line:
"${line}"

Respond with ONLY a JSON object: {"verdict": "SUPPORTED" | "UNSUPPORTED" | "UNKNOWN"}`;

			const response = await fetchImpl(endpoint, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					model,
					messages: [
						{
							role: 'system',
							content: 'You are an evidence verification engine. Return valid JSON only with verdict.'
						},
						{ role: 'user', content: prompt }
					],
					temperature: 0.0,
					max_tokens: 64
				}),
				signal: AbortSignal.timeout(timeoutMs)
			});

			if (!response.ok) {
				return fallbackChecker(line, passage);
			}

			const data = (await response.json()) as any;
			const content = data?.choices?.[0]?.message?.content ?? '';
			const jsonMatch = content.match(/\{[\s\S]*\}/);
			if (jsonMatch) {
				const parsed = JSON.parse(jsonMatch[0]);
				if (parsed.verdict === 'SUPPORTED' || parsed.verdict === 'UNSUPPORTED' || parsed.verdict === 'UNKNOWN') {
					return { verdict: parsed.verdict, verifier: 'model' };
				}
			}
			return fallbackChecker(line, passage);
		} catch {
			return fallbackChecker(line, passage);
		}
	};
}

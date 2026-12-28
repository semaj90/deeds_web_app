import { z } from 'zod';
import { traceLLM } from '$lib/server/observability/langfuse.js';
import { LLAMA_SERVER_BASE_URL, getActiveLocalVlmModel } from '$lib/server/ai/local-llama-provider.js';

export type ExtractedPerson = {
	fullName: string;
	role: 'suspect' | 'victim' | 'witness' | 'other';
	riskLevel?: 'low' | 'medium' | 'high';
	notes?: string;
};

export type IntakeExtractionResult = {
	suggestedTitle: string | null;
	who?: string;
	what?: string;
	when?: string;
	where?: string;
	why?: string;
	how?: string;
	primaryStatute?: string | null;
	severityLevel?: number | null;
	persons: ExtractedPerson[];
};

const optionalTrimmedWField = (max: number) =>
	z
		.string()
		.trim()
		.max(max)
		.nullable()
		.optional()
		.transform((value) => (value && value.length > 0 ? value : undefined));

const extractedPersonSchema = z.object({
	fullName: z.string().trim().min(1).max(200),
	role: z.enum(['suspect', 'victim', 'witness', 'other']),
	riskLevel: z
		.enum(['low', 'medium', 'high'])
		.nullable()
		.optional()
		.transform((value) => value ?? undefined),
	notes: z
		.string()
		.trim()
		.max(2000)
		.nullable()
		.optional()
		.transform((value) => (value && value.length > 0 ? value : undefined)),
});

export const intakeExtractionResultSchema = z.object({
	suggestedTitle: z
		.string()
		.trim()
		.max(255)
		.nullable()
		.transform((value) => (value && value.length > 0 ? value : null)),
	who: optionalTrimmedWField(1000),
	what: optionalTrimmedWField(1000),
	when: optionalTrimmedWField(500),
	where: optionalTrimmedWField(500),
	why: optionalTrimmedWField(1000),
	how: optionalTrimmedWField(1000),
	primaryStatute: z
		.string()
		.trim()
		.max(255)
		.nullable()
		.optional()
		.transform((value) => (value === undefined ? undefined : value && value.length > 0 ? value : null)),
	severityLevel: z.number().int().min(1).max(5).nullable().optional(),
	persons: z.array(extractedPersonSchema).max(100).default([]),
});

function stripJsonCodeFence(raw: string): string {
	const trimmed = raw.trim();
	const fenced = trimmed.match(/^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i);
	return fenced ? fenced[1].trim() : trimmed;
}

/** Extract structured case intake JSON using whatever model llama-server (:8090/v1/models) has loaded. Export name kept for callers. */
export async function extractCaseStructureWithGemma(input: {
	narrative: string;
	who?: string;
	what?: string;
	when?: string;
	where?: string;
	why?: string;
	how?: string;
}): Promise<IntakeExtractionResult> {
	const { narrative, who, what, when, where, why, how } = input;
	const prompt = `You are a legal intake assistant for a prosecutor.

You will receive:
- A narrative of what happened
- Optional WHO / WHAT / WHEN / WHERE / WHY / HOW fields

Your task:
1. Suggest a concise case title (max ~120 characters).
2. Extract WHO / WHAT / WHEN / WHERE / WHY / HOW from the narrative. Fill in any missing fields.
3. Identify persons of interest with role for each: suspect, victim, witness, or other.
4. For each person, optionally estimate risk_level: low, medium, or high.
5. Optionally guess a primary statute label and severity (1-5) **only if obvious**.
6. Return STRICT JSON, no explanations, matching this TypeScript type:

type Result = {
 suggestedTitle: string | null;
 who?: string;
 what?: string;
 when?: string;
 where?: string;
 why?: string;
 how?: string;
 primaryStatute?: string | null;
 severityLevel?: number | null;
 persons: {
	fullName: string;
 role: "suspect" | "victim" | "witness" | "other";
 riskLevel?: "low" | "medium" | "high";
 notes?: string;
 }[];
};

If names are unknown, use placeholders like "Unknown Male #1" instead of fabricating full names.

DATA:
WHO: ${who ?? ''}
WHAT: ${what ?? ''}
WHEN: ${when ?? ''}
WHERE: ${where ?? ''}
WHY: ${why ?? ''}
HOW: ${how ?? ''}

NARRATIVE:
${narrative}
`;

	const activeModel = await getActiveLocalVlmModel(true);
	const data = await traceLLM('case-intake', { modelSource: 'llama-server-8090', model: activeModel, prompt: narrative.slice(0, 500) }, async (gen) => {
		const res = await fetch(`${LLAMA_SERVER_BASE_URL}/chat/completions`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				model: activeModel,
				messages: [
					{ role: 'system', content: 'You extract legal intake structure as strict JSON.' },
					{ role: 'user', content: prompt },
				],
				stream: false,
				temperature: 0.2,
				max_tokens: 2048,
			}),
			signal: AbortSignal.timeout(60_000),
		});

		if (!res.ok) {
			throw new Error(`llama-server (${activeModel}) intake extraction failed: ${res.status} ${res.statusText}`);
		}

		const d = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
		const content = d.choices?.[0]?.message?.content ?? '';
		gen.end({ output: content.slice(0, 1000) });
		return { response: content };
	});

	let rawParsed: unknown;
	try {
		rawParsed = JSON.parse(stripJsonCodeFence(data.response));
	} catch (err) {
		console.error(
			`Failed to parse llama-server (${activeModel}) intake JSON:`,
			err instanceof Error ? err.message : 'unknown'
		);
		throw new Error(`Could not parse intake JSON from llama-server (${activeModel})`);
	}

	const validated = intakeExtractionResultSchema.safeParse(rawParsed);
	if (!validated.success) {
		console.error(
			`Failed to validate llama-server (${activeModel}) intake JSON:`,
			validated.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
		);
		throw new Error(`Invalid intake JSON structure from llama-server (${activeModel})`);
	}

	const result: IntakeExtractionResult = {
		suggestedTitle: validated.data.suggestedTitle,
		persons: validated.data.persons.map((person) => {
			const cleanPerson: ExtractedPerson = {
				fullName: person.fullName,
				role: person.role,
			};
			if (person.riskLevel !== undefined) cleanPerson.riskLevel = person.riskLevel;
			if (person.notes !== undefined) cleanPerson.notes = person.notes;
			return cleanPerson;
		}),
	};

	if (validated.data.who !== undefined) result.who = validated.data.who;
	if (validated.data.what !== undefined) result.what = validated.data.what;
	if (validated.data.when !== undefined) result.when = validated.data.when;
	if (validated.data.where !== undefined) result.where = validated.data.where;
	if (validated.data.why !== undefined) result.why = validated.data.why;
	if (validated.data.how !== undefined) result.how = validated.data.how;
	if (validated.data.primaryStatute !== undefined) result.primaryStatute = validated.data.primaryStatute;
	if (validated.data.severityLevel !== undefined) result.severityLevel = validated.data.severityLevel;

	return result;
}

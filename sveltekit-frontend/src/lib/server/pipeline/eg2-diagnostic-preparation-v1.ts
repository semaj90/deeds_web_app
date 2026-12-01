import { createHash } from 'node:crypto';
import { decodeUtf8Strict, lspRangeToUtf8ByteRange, type LspRangeV1 } from '@deeds/parent-atlas/core/lsp-semantic-observation';
import { EMBEDDINGGEMMA2_ONNX_TEXT_RECIPES_V1 } from '$lib/server/evidence/embeddinggemma2-text-recipe-v1.js';
import { countEg2Tokens } from '$lib/server/eg2-token-counter.js';

export const EG2_DIAGNOSTIC_REPRESENTATION_ID_V1 = 'diagnostic_768_eg2_q8_v1' as const;
export const EG2_DIAGNOSTIC_INPUT_RECIPE_REVISION_V1 = 'atlas.eg2.diagnostic.code-message-span.v1' as const;
export const EG2_DIAGNOSTIC_TOKEN_LIMIT_V1 = 512 as const;

export type Eg2DiagnosticSeverityV1 = 'error' | 'warning' | 'info' | 'fatal';

export interface Eg2DiagnosticPreparationInputV1 {
	runId: string;
	taskId: string;
	sourceRef: string;
	sourceRevision: string;
	workspaceRevision: string;
	sourceBytes: Uint8Array;
	byteStart: number;
	byteEnd: number;
	errorCode: string | null;
	severity: Eg2DiagnosticSeverityV1;
	language: string;
	message: string;
	symbol?: string | null;
}

export type Eg2DiagnosticLspPreparationInputV1 = Omit<Eg2DiagnosticPreparationInputV1, 'byteStart' | 'byteEnd'> & {
	lspRange: LspRangeV1;
	positionEncoding: 'utf-8' | 'utf-16' | 'utf-32';
};

export interface Eg2DiagnosticPreparationV1 {
	schema: 'atlas.eg2.diagnostic-preparation.v1';
	status: 'PREPARED_NOT_ADMITTED';
	canonicalAuthority: false;
	writesPerformed: false;
	indexEligible: false;
	sourceBytesMatchDeclaredRevision: true;
	sourceBindingVerified: false;
	taskAuthorityVerified: false;
	modelArtifactVerified: false;
	representationId: typeof EG2_DIAGNOSTIC_REPRESENTATION_ID_V1;
	inputRecipeRevision: typeof EG2_DIAGNOSTIC_INPUT_RECIPE_REVISION_V1;
	documentRecipeRevision: string;
	runId: string;
	taskId: string;
	sourceRef: string;
	sourceRevision: string;
	workspaceRevision: string;
	byteStart: number;
	byteEnd: number;
	sourceSpanSha256: string;
	diagnosticSignature: string;
	occurrenceId: string;
	inputSha256: string;
	tokenCount: number;
	text: string;
}

const SHA256_REVISION = /^sha256:[a-f0-9]{64}$/;
const MAX_SOURCE_BYTES = 16 * 1024 * 1024;
const MAX_SOURCE_SPAN_BYTES = 4096;
const MAX_MESSAGE_CHARS = 2000;

function sha256(bytes: Uint8Array | string): string {
	return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

function requiredText(value: string, code: string, maxLength: number): string {
	if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxLength) {
		throw new Error(code);
	}
	return value.trim();
}

function validateSourceRef(sourceRef: string): string {
	const value = requiredText(sourceRef, 'EG2_DIAGNOSTIC_SOURCE_REF_INVALID', 2048);
	if (value.startsWith('/') || value.startsWith('\\') || /^[a-z]:/i.test(value) || value.includes('\\') || value.split('/').includes('..')) {
		throw new Error('EG2_DIAGNOSTIC_SOURCE_REF_INVALID');
	}
	return value;
}

/**
 * Build a deterministic EG2 document input from an exact diagnostic source span.
 * This is a preparation contract only: it does not load a model, generate a vector,
 * grant authority, or write to PostgreSQL, Qdrant, Redis/Valkey, or ACE.
 */
export function prepareEg2DiagnosticDocumentV1(input: Eg2DiagnosticPreparationInputV1): Eg2DiagnosticPreparationV1 {
	const runId = requiredText(input.runId, 'EG2_DIAGNOSTIC_RUN_ID_REQUIRED', 256);
	const taskId = requiredText(input.taskId, 'EG2_DIAGNOSTIC_TASK_ID_REQUIRED', 256);
	const sourceRef = validateSourceRef(input.sourceRef);
	if (!SHA256_REVISION.test(input.sourceRevision) || !SHA256_REVISION.test(input.workspaceRevision)) {
		throw new Error('EG2_DIAGNOSTIC_REVISION_INVALID');
	}
	// `instanceof` is realm-sensitive (for example, Vitest's jsdom realm), while
	// ArrayBuffer.isView preserves the required byte-buffer check across realms.
	if (!ArrayBuffer.isView(input.sourceBytes) || input.sourceBytes.BYTES_PER_ELEMENT !== 1
		|| input.sourceBytes.byteLength < 1 || input.sourceBytes.byteLength > MAX_SOURCE_BYTES) {
		throw new Error('EG2_DIAGNOSTIC_SOURCE_BYTES_INVALID');
	}
	if (sha256(input.sourceBytes) !== input.sourceRevision) throw new Error('EG2_DIAGNOSTIC_SOURCE_REVISION_MISMATCH');
	if (!Number.isSafeInteger(input.byteStart) || !Number.isSafeInteger(input.byteEnd)
		|| input.byteStart < 0 || input.byteEnd <= input.byteStart || input.byteEnd > input.sourceBytes.byteLength
		|| input.byteEnd - input.byteStart > MAX_SOURCE_SPAN_BYTES) {
		throw new Error('EG2_DIAGNOSTIC_SOURCE_SPAN_INVALID');
	}
	const decoder = new TextDecoder('utf-8', { fatal: true });
	try {
		decoder.decode(input.sourceBytes);
	} catch {
		throw new Error('EG2_DIAGNOSTIC_SOURCE_NOT_UTF8');
	}
	const spanBytes = input.sourceBytes.slice(input.byteStart, input.byteEnd);
	let sourceExcerpt: string;
	try {
		// Fatal decoding also rejects spans that start or end inside a UTF-8 code point.
		sourceExcerpt = decoder.decode(spanBytes);
	} catch {
		throw new Error('EG2_DIAGNOSTIC_SOURCE_SPAN_SPLITS_CODEPOINT');
	}
	const severity = input.severity;
	if (!['error', 'warning', 'info', 'fatal'].includes(severity)) throw new Error('EG2_DIAGNOSTIC_SEVERITY_INVALID');
	const language = requiredText(input.language, 'EG2_DIAGNOSTIC_LANGUAGE_REQUIRED', 64).toLowerCase();
	const message = requiredText(input.message, 'EG2_DIAGNOSTIC_MESSAGE_REQUIRED', MAX_MESSAGE_CHARS).replace(/\s+/g, ' ');
	const errorCode = input.errorCode === null ? 'unspecified' : requiredText(input.errorCode, 'EG2_DIAGNOSTIC_CODE_INVALID', 64);
	const symbol = input.symbol == null ? null : requiredText(input.symbol, 'EG2_DIAGNOSTIC_SYMBOL_INVALID', 512);
	const text = [
		`Diagnostic code: ${errorCode}`,
		`Severity: ${severity}`,
		`Language: ${language}`,
		`Source: ${sourceRef}`,
		...(symbol ? [`Symbol: ${symbol}`] : []),
		`Message: ${message}`,
		'Source excerpt:',
		sourceExcerpt,
	].join('\n');
	const documentRecipe = EMBEDDINGGEMMA2_ONNX_TEXT_RECIPES_V1.document;
	const tokenCount = countEg2Tokens(`${documentRecipe.prefix}${text}`);
	if (tokenCount > EG2_DIAGNOSTIC_TOKEN_LIMIT_V1) throw new Error('EG2_DIAGNOSTIC_INPUT_EXCEEDS_512_TOKENS');
	const diagnosticSignature = sha256(JSON.stringify([errorCode, severity, language, message]));
	const occurrenceId = sha256(JSON.stringify([
		runId,
		taskId,
		sourceRef,
		input.sourceRevision,
		input.byteStart,
		input.byteEnd,
		diagnosticSignature,
	]));
	return {
		schema: 'atlas.eg2.diagnostic-preparation.v1',
		status: 'PREPARED_NOT_ADMITTED',
		canonicalAuthority: false,
		writesPerformed: false,
		indexEligible: false,
		sourceBytesMatchDeclaredRevision: true,
		sourceBindingVerified: false,
		taskAuthorityVerified: false,
		modelArtifactVerified: false,
		representationId: EG2_DIAGNOSTIC_REPRESENTATION_ID_V1,
		inputRecipeRevision: EG2_DIAGNOSTIC_INPUT_RECIPE_REVISION_V1,
		documentRecipeRevision: documentRecipe.revision,
		runId,
		taskId,
		sourceRef,
		sourceRevision: input.sourceRevision,
		workspaceRevision: input.workspaceRevision,
		byteStart: input.byteStart,
		byteEnd: input.byteEnd,
		sourceSpanSha256: sha256(spanBytes),
		diagnosticSignature,
		occurrenceId,
		inputSha256: sha256(text),
		tokenCount,
		text,
	};
}

/** Convert negotiated LSP coordinates using the shared Parent Atlas codec, then apply the same
 * exact-byte/revision checks as the byte-range preparation owner. This does not admit or persist. */
export function prepareEg2DiagnosticDocumentFromLspV1(
	input: Eg2DiagnosticLspPreparationInputV1,
): Eg2DiagnosticPreparationV1 {
	if (sha256(input.sourceBytes) !== input.sourceRevision) {
		throw new Error('EG2_DIAGNOSTIC_SOURCE_REVISION_MISMATCH');
	}
	const sourceText = decodeUtf8Strict(input.sourceBytes);
	const byteRange = lspRangeToUtf8ByteRange(sourceText, input.lspRange, input.positionEncoding);
	return prepareEg2DiagnosticDocumentV1({
		...input,
		byteStart: byteRange.byte_start,
		byteEnd: byteRange.byte_end,
	});
}

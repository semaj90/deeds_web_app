/**
 * AST-Grep Extractor — real AST parsing via @ast-grep/napi
 *
 * Supports: TypeScript, TSX, JavaScript, JSX
 * Extracts: functions, classes, methods, arrow functions, imports,
 *           exported symbols, large-function complexity flags.
 *
 * Atlas note: byteStart/byteEnd retain ast-grep's source offsets so a later
 * structural-observation adapter can join deterministic matches back to
 * Consiliency chunk/node provenance without reconstructing offsets from lines.
 */

import { createHash } from 'node:crypto';
import type { SgNode } from '@ast-grep/napi';

export interface AstGrepObservationContextV1 {
	sourceRef: string;
	workspaceRevision: string;
	sourceRevision: string;
	providerRevision: string;
	producerRevision: string;
}

/** Legacy provenance accepted for compatibility with existing callers. */
export interface AstEvidenceProvenanceV1 {
	sourceRef: string;
	sourceRevision: string;
	providerRevision: string;
	graphRevision?: string;
}

type AstObservationInputV1 = AstGrepObservationContextV1 | AstEvidenceProvenanceV1;

export interface ExtractedFeature {
	type:
		| 'ast_function'
		| 'ast_class'
		| 'ast_method'
		| 'ast_arrow'
		| 'ast_import'
		| 'entity_person'
		| 'entity_org'
		| 'entity_location'
		| 'entity_statute'
		| 'entity_case';
	name: string;
	description: string;
	source: 'ast-grep' | 'langextract' | 'pattern';
	rawText?: string;
	lineNumber?: number;
	byteStart?: number;
	byteEnd?: number;
	ruleId?: string;
	captures?: Record<string, string>;
	confidence?: number;
	/** Revision-qualified provenance. Present when the caller supplies context. */
	sourceRef?: string;
	workspaceRevision?: string;
	sourceRevision?: string;
	providerRevision?: string;
	producerRevision?: string;
	provenance?: AstEvidenceProvenanceV1;
	evidenceKey?: string;
	lineageQualified?: boolean;
}

type SgLang = 'TypeScript' | 'Tsx' | 'JavaScript' | 'Jsx';

type FeatureCore = Omit<
	ExtractedFeature,
	| 'sourceRef'
	| 'workspaceRevision'
	| 'sourceRevision'
	| 'providerRevision'
	| 'producerRevision'
	| 'provenance'
	| 'evidenceKey'
	| 'lineageQualified'
>;

function detectLang(hint?: string): SgLang | null {
	const value = (hint ?? '').trim().toLowerCase();
	const extension = value.match(/\.[^./\\]+$/)?.[0];
	if (['tsx', 'typescriptreact'].includes(value) || extension === '.tsx') return 'Tsx';
	if (['jsx', 'javascriptreact'].includes(value) || extension === '.jsx') return 'Jsx';
	if (['javascript', 'js', '.js', '.mjs', '.cjs'].includes(value) || ['.js', '.mjs', '.cjs'].includes(extension ?? '')) {
		return 'JavaScript';
	}
	if (['typescript', 'ts', '.ts', '.mts', '.cts'].includes(value) || ['.ts', '.mts', '.cts'].includes(extension ?? '')) {
		return 'TypeScript';
	}
	return null;
}

function nodeRange(node: SgNode, sourceText: string): { lineNumber: number; byteStart: number; byteEnd: number } {
	const range = node.range();
	return {
		lineNumber: range.start.line + 1,
		byteStart: Buffer.byteLength(sourceText.slice(0, range.start.index), 'utf8'),
		byteEnd: Buffer.byteLength(sourceText.slice(0, range.end.index), 'utf8'),
	};
}

function firstLine(text: string, maxChars = 120): string {
	return text.split('\n')[0].slice(0, maxChars);
}

function stableEvidenceKey(feature: FeatureCore, context: AstGrepObservationContextV1): string {
	const payload = [
		'ast-grep',
		context.sourceRef,
		context.workspaceRevision,
		context.sourceRevision,
		context.providerRevision,
		context.producerRevision,
		feature.ruleId ?? feature.type,
		feature.name,
		feature.byteStart ?? -1,
		feature.byteEnd ?? -1,
	].join('\u001f');
	return `astgrep:${createHash('sha256').update(payload, 'utf8').digest('hex')}`;
}

function legacyEvidenceKey(
	provenance: AstEvidenceProvenanceV1,
	feature: Pick<ExtractedFeature, 'type' | 'name' | 'byteStart' | 'byteEnd'>,
): string | undefined {
	if (feature.byteStart === undefined || feature.byteEnd === undefined) return undefined;
	const value = [
		provenance.sourceRef,
		provenance.sourceRevision,
		provenance.providerRevision,
		feature.type,
		feature.name,
		feature.byteStart,
		feature.byteEnd,
	].join('\u001f');
	return `ast:${createHash('sha256').update(value, 'utf8').digest('hex')}`;
}

function isQualifiedContext(value: AstObservationInputV1): value is AstGrepObservationContextV1 {
	return 'workspaceRevision' in value && 'producerRevision' in value;
}

function qualifyFeature(
	feature: FeatureCore,
	context?: AstObservationInputV1,
): ExtractedFeature {
	if (!context) return { ...feature, lineageQualified: false };
	if (!isQualifiedContext(context)) {
		return {
			...feature,
			provenance: context,
			evidenceKey: legacyEvidenceKey(context, feature),
			lineageQualified: false,
		};
	}
	return {
		...feature,
		sourceRef: context.sourceRef,
		workspaceRevision: context.workspaceRevision,
		sourceRevision: context.sourceRevision,
		providerRevision: context.providerRevision,
		producerRevision: context.producerRevision,
		evidenceKey: stableEvidenceKey(feature, context),
		lineageQualified: true,
	};
}

/** Extract code structure using @ast-grep/napi real AST parsing. */
export async function extractAstFeatures(
	code: string,
	langHint?: string,
	context?: AstObservationInputV1,
): Promise<ExtractedFeature[]> {
	const lang = detectLang(langHint);
	if (lang === null) return [];
	const { parse } = await import('@ast-grep/napi');
	let root: ReturnType<typeof parse>;
	try {
		root = parse(lang, code);
	} catch {
		return [];
	}

	const features: ExtractedFeature[] = [];
	const seen = new Set<string>();

	for (const node of root.root().findAll({ rule: { kind: 'function_declaration' } })) {
		const nameNode = node.field('name');
		const name = nameNode?.text() ?? '<anon>';
		const range = nodeRange(node, code);
		const key = `fn:${name}:${range.byteStart}:${range.byteEnd}`;
		if (seen.has(key)) continue;
		seen.add(key);
		const sig = firstLine(node.text());
		const isExported = node.text().startsWith('export');
		features.push(qualifyFeature({
			type: 'ast_function',
			name,
			description: `${isExported ? 'Exported f' : 'F'}unction ${name}()`,
			source: 'ast-grep',
			rawText: sig,
			...range,
			ruleId: 'ast-grep:function-declaration',
			captures: { name },
			confidence: 0.95,
		}, context));
	}

	for (const node of root.root().findAll({ rule: { kind: 'lexical_declaration' } })) {
		const declarator = node.find({ rule: { kind: 'variable_declarator' } });
		if (!declarator) continue;
		const arrow = declarator.find({ rule: { kind: 'arrow_function' } });
		if (!arrow) continue;
		const name = declarator.child(0)?.text() ?? '<anon>';
		const range = nodeRange(node, code);
		const key = `arrow:${name}:${range.byteStart}:${range.byteEnd}`;
		if (seen.has(key)) continue;
		seen.add(key);
		features.push(qualifyFeature({
			type: 'ast_arrow',
			name,
			description: `Arrow function ${name}`,
			source: 'ast-grep',
			rawText: firstLine(node.text()),
			...range,
			ruleId: 'ast-grep:arrow-function-variable',
			captures: { name },
			confidence: 0.92,
		}, context));
	}

	for (const node of root.root().findAll({ rule: { kind: 'class_declaration' } })) {
		const nameNode = node.field('name');
		const name = nameNode?.text() ?? '<anon>';
		const range = nodeRange(node, code);
		const key = `cls:${name}:${range.byteStart}:${range.byteEnd}`;
		if (seen.has(key)) continue;
		seen.add(key);
		const isExported = node.text().startsWith('export');
		features.push(qualifyFeature({
			type: 'ast_class',
			name,
			description: `${isExported ? 'Exported c' : 'C'}lass ${name}`,
			source: 'ast-grep',
			rawText: firstLine(node.text()),
			...range,
			ruleId: 'ast-grep:class-declaration',
			captures: { name },
			confidence: 0.95,
		}, context));

		for (const method of node.findAll({ rule: { kind: 'method_definition' } })) {
			const mName = method.field('name')?.text() ?? '<anon>';
			if (['constructor', 'get', 'set'].includes(mName)) continue;
			const methodRange = nodeRange(method, code);
			const mKey = `method:${name}.${mName}:${methodRange.byteStart}:${methodRange.byteEnd}`;
			if (seen.has(mKey)) continue;
			seen.add(mKey);
			features.push(qualifyFeature({
				type: 'ast_method',
				name: `${name}.${mName}`,
				description: `Method ${mName}() on class ${name}`,
				source: 'ast-grep',
				rawText: firstLine(method.text()),
				...methodRange,
				ruleId: 'ast-grep:method-definition',
				captures: { class: name, method: mName },
				confidence: 0.93,
			}, context));
		}
	}

	return features;
}

/** Parse code for external dependencies (import/require statements). */
export async function extractDependencyFeatures(
	code: string,
	context?: AstObservationInputV1,
): Promise<ExtractedFeature[]> {
	const { parse } = await import('@ast-grep/napi');
	let root: ReturnType<typeof parse>;
	try {
		root = parse('TypeScript', code);
	} catch {
		return [];
	}

	const features: ExtractedFeature[] = [];
	const seen = new Set<string>();
	for (const node of root.root().findAll({ rule: { kind: 'import_statement' } })) {
		const spec = node.find({ rule: { kind: 'string_fragment' } });
		const moduleName = spec?.text() ?? node.text().match(/['\"]([^'\"]+)['\"]/)?.[1] ?? '';
		if (!moduleName || seen.has(moduleName)) continue;
		seen.add(moduleName);
		const range = nodeRange(node, code);
		features.push(qualifyFeature({
			type: 'ast_import',
			name: moduleName,
			description: `Import: ${moduleName}`,
			source: 'ast-grep',
			...range,
			ruleId: 'ast-grep:import-statement',
			captures: { module: moduleName },
			confidence: 0.98,
		}, context));
	}
	return features;
}

/** Detect large functions as complexity/risk indicators. */
export async function extractComplexityFeatures(
	code: string,
	context?: AstObservationInputV1,
): Promise<ExtractedFeature[]> {
	const { parse } = await import('@ast-grep/napi');
	let root: ReturnType<typeof parse>;
	try {
		root = parse('TypeScript', code);
	} catch {
		return [];
	}

	const features: ExtractedFeature[] = [];
	for (const node of root.root().findAll({ rule: { kind: 'function_declaration' } })) {
		const fnText = node.text();
		const lineCount = fnText.split('\n').length;
		if (lineCount <= 50) continue;
		const name = node.field('name')?.text() ?? '<anon>';
		const range = nodeRange(node, code);
		features.push(qualifyFeature({
			type: 'ast_function',
			name,
			description: `Large function ${name}() (~${lineCount} lines) — potential complexity concern`,
			source: 'ast-grep',
			...range,
			ruleId: 'ast-grep:large-function',
			captures: { name, line_count: String(lineCount) },
			confidence: 0.85,
		}, context));
	}
	return features;
}

export type StaticBehaviorKindV1 =
	| 'network_io'
	| 'db_read_write'
	| 'fs_io'
	| 'gpu_declaration'
	| 'async_event';

export interface StaticBehaviorObservationV1 {
	observationKind: 'STATIC_OBSERVATION';
	executed: false;
	behaviorKind: StaticBehaviorKindV1;
	symbolOrCallee: string;
	ruleId: string;
	lineNumber: number;
	byteStart: number;
	byteEnd: number;
	rawTextSha256: string;
	sourceRef?: string;
	workspaceRevision?: string;
	sourceRevision?: string;
	providerRevision?: string;
}

const STATIC_BEHAVIOR_RULES: Array<{
	kind: StaticBehaviorKindV1;
	ruleId: string;
	pattern: RegExp;
}> = [
	{ kind: 'network_io', ruleId: 'ast-grep:static-network-io', pattern: /\b(?:fetch|WebSocket|http\.request|https\.request)\b/ },
	{ kind: 'db_read_write', ruleId: 'ast-grep:static-db-io', pattern: /\b(?:db\.(?:select|insert|update|delete|execute)|pool\.query|client\.query)\b/ },
	{ kind: 'fs_io', ruleId: 'ast-grep:static-fs-io', pattern: /\b(?:readFile|writeFile|readFileSync|writeFileSync|fs\.(?:read|write|mkdir|stat))\b/ },
	{ kind: 'gpu_declaration', ruleId: 'ast-grep:static-gpu-decl', pattern: /\b(?:NvTensorRTRTXExecutionProvider|CUDAExecutionProvider|DmlExecutionProvider|torch\.cuda)\b/ },
	{ kind: 'async_event', ruleId: 'ast-grep:static-async-event', pattern: /\b(?:addEventListener|Promise\.(?:all|allSettled|race)|async\s+function)\b/ },
];

/**
 * Extract typed static behavior observations from AST call/string/function nodes.
 * Explicitly marks `observationKind: 'STATIC_OBSERVATION'` and `executed: false`
 * so static syntax or imports are never mistaken for observed runtime execution.
 */
export async function extractStaticBehaviorObservationsV1(
	code: string,
	language?: string,
	context?: AstObservationInputV1,
): Promise<StaticBehaviorObservationV1[]> {
	const lang = detectLang(language);
	if (!lang) return [];
	const { parse } = await import('@ast-grep/napi');
	let root: ReturnType<typeof parse>;
	try {
		root = parse(lang, code);
	} catch {
		return [];
	}

	const observations: StaticBehaviorObservationV1[] = [];
	const seen = new Set<string>();
	const nodes = [
		...root.root().findAll({ rule: { kind: 'call_expression' } }),
		...root.root().findAll({ rule: { kind: 'function_declaration' } }),
		...root.root().findAll({ rule: { kind: 'string_fragment' } }),
	];

	for (const node of nodes) {
		const text = node.text();
		for (const rule of STATIC_BEHAVIOR_RULES) {
			const match = text.match(rule.pattern);
			if (!match) continue;
			const range = nodeRange(node, code);
			const dedupKey = `${rule.kind}:${range.byteStart}:${range.byteEnd}`;
			if (seen.has(dedupKey)) continue;
			seen.add(dedupKey);
			observations.push({
				observationKind: 'STATIC_OBSERVATION',
				executed: false,
				behaviorKind: rule.kind,
				symbolOrCallee: match[0],
				ruleId: rule.ruleId,
				...range,
				rawTextSha256: `sha256:${createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')}`,
				...(context ? {
					sourceRef: context.sourceRef,
					sourceRevision: context.sourceRevision,
					providerRevision: context.providerRevision,
					...('workspaceRevision' in context ? { workspaceRevision: context.workspaceRevision } : {}),
				} : {}),
			});
		}
	}
	return observations;
}

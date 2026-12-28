#!/usr/bin/env node
/**
 * Three.js 0.186.1 / @types/three 0.186.0 read-only spec-registry and local callsite tuple indexer.
 *
 * Reuses `scriptOnly` and `verifySpans` from `webgpu-code-spec-tuples-v1.mjs` and `sha256` from
 * `webgpu-spec-index-v1.mjs`. Uses the TypeScript Compiler Checker (not regex name matching) to:
 *   1. Index exported symbols, signatures, and key-value parameter lists from local @types/three.
 *   2. Resolve Three.js usages across `sveltekit-frontend/src/` with exact UTF-8 byte spans.
 *   3. Tag `renderer` strictly (`webgl` vs `webgpu` vs `shared`) so GLSL/ShaderMaterial and
 *      three/webgpu + TSL queries never conflate the two pipelines.
 *   4. Provide deterministic query key/value slot extraction and an uncalibrated HMM-style
 *      `DETERMINISTIC_RULE_PRIOR` transition template.
 *
 * Proposal only: zero database writes, zero network fetches, canonicalAuthority = false.
 *
 * Usage (repo root):
 *   node scripts/atlas/threejs-spec-tuples-v1.mjs
 *   node scripts/atlas/threejs-spec-tuples-v1.mjs --out=data/doc-ingest-pipeline/threejs-specs
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { scriptOnly } from './webgpu-code-spec-tuples-v1.mjs';
import { sha256 } from './webgpu-spec-index-v1.mjs';

export const SCHEMA = 'atlas.threejs-spec-tuples.v1';
export const UPSTREAM_REPO = 'https://github.com/mrdoob/three.js';
export const UPSTREAM_TAG = 'r186';

const THREE_HINT = /from\s+['"]three(?:\/[^'"]+)?['"]|import\s*\(\s*['"]three(?:\/[^'"]+)?['"]\s*\)|\bTHREE\.[A-Z_a-z]|shader-cache-manager/;
const BUILD_ARTIFACTS = ['three.core.js', 'three.module.js', 'three.tsl.js', 'three.webgpu.js', 'three.webgpu.nodes.js'];
const WEBGPU_DECL_RE = /\/(Three\.WebGPU|Three\.TSL|three\.webgpu|three\.tsl|nodes\/)/i;
const WEBGL_DECL_RE = /\/(WebGL|ShaderMaterial|RawShaderMaterial|GLSL|renderers\/webgl)/i;
const WEBGPU_NAME_RE = /^(WebGPU|TSL|NodeMaterial|MeshBasicNodeMaterial|MeshStandardNodeMaterial|MeshPhysicalNodeMaterial|SpriteNodeMaterial|LineBasicNodeMaterial|PointsNodeMaterial|StorageBuffer|ComputeNode|ShaderNode|UniformNode|TextureNode)/;
const WEBGL_NAME_RE = /^(WebGL|ShaderMaterial|RawShaderMaterial|ShaderChunk|ShaderLib|GLSL)/;

const RUNES = `
declare function $state<T>(value: T): T; declare function $state<T>(): T | undefined;
declare namespace $state { function raw<T>(value: T): T; function raw<T>(): T | undefined; function snapshot<T>(value: T): T; }
declare function $derived<T>(value: T): T; declare namespace $derived { function by<T>(fn: () => T): T; }
declare function $props(): any; declare function $effect(fn: () => unknown): void; declare function $bindable<T>(value?: T): T;
`;

/** Uncalibrated deterministic HMM-style transition prior (NOT a trained statistical HMM). */
export const DETERMINISTIC_RULE_PRIOR = {
	kind: 'DETERMINISTIC_RULE_PRIOR',
	calibrated: false,
	modelBacked: false,
	states: ['QUERY', 'SPEC_MEMBER', 'LOCAL_CALLSITE', 'PRECOMPILE_CACHE_CHECK', 'TEST_RECEIPT'],
	transitions: {
		QUERY: { SPEC_MEMBER: 0.75, LOCAL_CALLSITE: 0.25 },
		SPEC_MEMBER: { LOCAL_CALLSITE: 0.7, PRECOMPILE_CACHE_CHECK: 0.2, TEST_RECEIPT: 0.1 },
		LOCAL_CALLSITE: { PRECOMPILE_CACHE_CHECK: 0.55, TEST_RECEIPT: 0.3, SPEC_MEMBER: 0.15 },
		PRECOMPILE_CACHE_CHECK: { TEST_RECEIPT: 0.8, LOCAL_CALLSITE: 0.2 },
		TEST_RECEIPT: { QUERY: 1.0 },
	},
};

function atomicWriteJson(filePath, payload) {
	mkdirSync(dirname(filePath), { recursive: true });
	const tmp = `${filePath}.tmp`;
	writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
	renameSync(tmp, tmp.slice(0, -4));
}

function normSlash(value) {
	return value.replaceAll('\\', '/');
}

function boundText(value, maxLen = 240) {
	const collapsed = String(value ?? '').replace(/\s+/g, ' ').trim();
	return collapsed.length > maxLen ? `${collapsed.slice(0, maxLen - 3)}...` : collapsed;
}

/** Classify a declaration path + symbol name into `webgpu`, `webgl`, or `shared`. */
export function classifyRenderer({ declarationFile = '', owner = '', member = '', sourceText = '' } = {}) {
	const file = normSlash(declarationFile);
	if (WEBGPU_DECL_RE.test(file) || WEBGPU_NAME_RE.test(owner) || WEBGPU_NAME_RE.test(member)) {
		return 'webgpu';
	}
	if (WEBGL_DECL_RE.test(file) || WEBGL_NAME_RE.test(owner) || WEBGL_NAME_RE.test(member)) {
		return 'webgl';
	}
	if (sourceText) {
		if (/from\s+['"]three\/(?:webgpu|tsl)['"]|shader-cache-manager/i.test(sourceText)) return 'webgpu';
		if (/retro-shader|ShaderMaterial|RawShaderMaterial|WebGLRenderer|WebGL2RenderingContext/i.test(sourceText)) return 'webgl';
	}
	return 'shared';
}

/** Extract structured key/value slots from a natural-language Three.js query. */
export function extractThreeQuerySlots(query) {
	const text = String(query ?? '');
	const lower = text.toLowerCase();
	let renderer = 'unspecified';
	const mentionsWebgpu = /\b(webgpu|wgsl|tsl|webgpurenderer|nodematerial|shader-cache-manager|computepipeline|renderpipeline)\b/i.test(text);
	const mentionsWebgl = /\b(webgl|webgl2|glsl|shadermaterial|rawshadermaterial|retro-shader|fragmentshader|vertexshader|webglrenderer)\b/i.test(text);
	if (mentionsWebgpu && mentionsWebgl) renderer = 'mixed';
	else if (mentionsWebgpu) renderer = 'webgpu';
	else if (mentionsWebgl) renderer = 'webgl';

	const classes = [...new Set([...text.matchAll(/\b(?:THREE\.)?([A-Z][A-Za-z0-9]+(?:Renderer|Material|Geometry|Buffer|Texture|Shader|Camera|Scene|Mesh|Light|Vector[234]|Matrix[34]|Node|Target|Loader|Pass|Helper|Line|Points|Group|Object3D))\b/g)].map((m) => m[1]))];
	const uniforms = [...new Set([...text.matchAll(/\b(u[A-Z][A-Za-z0-9_]*)\b/g)].map((m) => m[1]))];
	const methods = [...new Set([...text.matchAll(/\b(compileAsync|compile|setPixelRatio|setSize|render|dispose|update|getProgram|warmRetroLook|clone|copy|fromBufferAttribute|setAttribute|needsUpdate|uniforms)\b/g)].map((m) => m[1]))];
	const terms = [...new Set(lower.split(/[^a-z0-9_]+/).filter((tok) => tok.length >= 2 && !/^(the|and|for|with|how|what|does|this|that|from|into|are|use|can|you|in|to|of|on|is|it|a|an)$/.test(tok)))];
	return { renderer, classes, methods, uniforms, terms };
}

function collectDtsFiles(rootDir) {
	const out = [];
	const walk = (current) => {
		for (const entry of readdirSync(current, { withFileTypes: true })) {
			const full = join(current, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (entry.name.endsWith('.d.ts')) out.push(normSlash(full));
		}
	};
	if (existsSync(rootDir)) walk(rootDir);
	out.sort();
	return out;
}

function enclosingSymbol(ts, node) {
	const names = [];
	for (let current = node.parent; current; current = current.parent) {
		if ((ts.isFunctionDeclaration(current) || ts.isMethodDeclaration(current) || ts.isClassDeclaration(current)) && current.name) {
			names.unshift(current.name.getText());
		} else if (ts.isVariableDeclaration(current) && current.initializer && (ts.isArrowFunction(current.initializer) || ts.isFunctionExpression(current.initializer))) {
			names.unshift(current.name.getText());
		}
	}
	return names.join('.') || '<module>';
}

function extractParams(ts, paramList, sourceFile) {
	return (paramList ?? []).map((p) => ({
		name: boundText(p.name.getText(sourceFile), 64),
		type: p.type ? boundText(p.type.getText(sourceFile), 96) : 'any',
		optional: Boolean(p.questionToken || p.initializer),
	}));
}

function threeDeclarationInfo(ts, checker, rawSymbol, typesRootNorm) {
	if (!rawSymbol) return null;
	const symbol = (rawSymbol.flags & ts.SymbolFlags.Alias) ? checker.getAliasedSymbol(rawSymbol) : rawSymbol;
	for (const decl of symbol?.declarations ?? []) {
		const file = normSlash(decl.getSourceFile().fileName);
		if (!file.startsWith(typesRootNorm)) continue;
		const relFile = file.slice(typesRootNorm.length + 1);
		let owner = '';
		let member = '';
		if (ts.isClassDeclaration(decl) || ts.isInterfaceDeclaration(decl) || ts.isEnumDeclaration(decl) || ts.isTypeAliasDeclaration(decl) || ts.isFunctionDeclaration(decl) || ts.isVariableDeclaration(decl)) {
			const selfName = decl.name?.getText?.() ?? symbol.getName();
			let parentOwner = '';
			for (let cur = decl.parent; cur; cur = cur.parent) {
				if (ts.isModuleDeclaration(cur) && cur.name) {
					parentOwner = cur.name.getText();
					break;
				}
			}
			owner = parentOwner || selfName;
			member = parentOwner ? selfName : '';
		} else {
			member = decl.name?.getText?.() ?? symbol.getName();
			for (let cur = decl.parent; cur; cur = cur.parent) {
				if ((ts.isClassDeclaration(cur) || ts.isInterfaceDeclaration(cur) || ts.isEnumDeclaration(cur) || ts.isTypeLiteralNode(cur)) && cur.name) {
					owner = cur.name.getText();
					break;
				}
			}
			if (!owner) owner = symbol.getName();
		}
		if (owner) {
			return { relFile, owner, member, renderer: classifyRenderer({ declarationFile: relFile, owner, member }) };
		}
	}
	return null;
}

/** Build the complete exported spec registry from local `@types/three/src/` `.d.ts` files. */
export function buildSpecRegistry({ frontend, typesVersion = '0.186.0' }) {
	const require = createRequire(join(frontend, 'package.json'));
	const ts = require('typescript');
	const typesPkgPath = require.resolve('@types/three/package.json');
	const typesRootNorm = normSlash(dirname(typesPkgPath));
	const srcDtsFiles = collectDtsFiles(join(dirname(typesPkgPath), 'src'));
	const fileHashes = new Map();
	for (const full of srcDtsFiles) {
		fileHashes.set(full, sha256(readFileSync(full)));
	}

	const entries = [];
	const memberIdSet = new Set();
	const seenKey = new Set();

	const options = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		skipLibCheck: true,
		noEmit: true,
		types: [],
	};
	const program = ts.createProgram(srcDtsFiles, options);

	const addEntry = (record) => {
		const key = `${record.owner}|${record.member}|${record.kind}|${record.declarationFile}`;
		if (seenKey.has(key)) return;
		seenKey.add(key);
		const memberKey = record.member ? `${record.owner}.${record.member}` : record.owner;
		const memberId = `three:${typesVersion}:${memberKey}`;
		entries.push({ memberId, ...record });
		memberIdSet.add(memberId);
	};

	const hasExport = (node) =>
		Boolean(node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword || m.kind === ts.SyntaxKind.DeclareKeyword));

	for (const full of srcDtsFiles) {
		const sf = program.getSourceFile(full);
		if (!sf) continue;
		const relFile = full.slice(typesRootNorm.length + 1);
		const fileSha = fileHashes.get(full);
		const docUrl = `${UPSTREAM_REPO}/blob/${UPSTREAM_TAG}/src/${relFile.replace(/^src\//, '').replace(/\.d\.ts$/, '.js')}`;

		const visitTop = (node) => {
			if (ts.isClassDeclaration(node) && node.name && hasExport(node)) {
				const owner = node.name.text;
				const renderer = classifyRenderer({ declarationFile: relFile, owner });
				addEntry({
					owner,
					member: '',
					kind: 'class',
					signature: boundText(`class ${owner}${node.heritageClauses ? ' ' + node.heritageClauses.map((h) => h.getText(sf)).join(' ') : ''}`),
					params: [],
					renderer,
					declarationFile: relFile,
					sourceSha256: fileSha,
					docUrl,
				});
				for (const m of node.members) {
					if (ts.isConstructorDeclaration(m)) {
						addEntry({
							owner,
							member: 'constructor',
							kind: 'constructor',
							signature: boundText(`new ${owner}(${m.parameters.map((p) => p.getText(sf)).join(', ')})`),
							params: extractParams(ts, m.parameters, sf),
							renderer,
							declarationFile: relFile,
							sourceSha256: fileSha,
							docUrl,
						});
					} else if (ts.isMethodDeclaration(m) && m.name && !m.name.getText(sf).startsWith('[')) {
						const member = m.name.getText(sf);
						addEntry({
							owner,
							member,
							kind: 'method',
							signature: boundText(`${member}(${m.parameters.map((p) => p.getText(sf)).join(', ')})${m.type ? ': ' + m.type.getText(sf) : ''}`),
							params: extractParams(ts, m.parameters, sf),
							renderer: classifyRenderer({ declarationFile: relFile, owner, member }),
							declarationFile: relFile,
							sourceSha256: fileSha,
							docUrl,
						});
					} else if ((ts.isPropertyDeclaration(m) || ts.isGetAccessorDeclaration(m) || ts.isSetAccessorDeclaration(m)) && m.name && !m.name.getText(sf).startsWith('[')) {
						const member = m.name.getText(sf);
						addEntry({
							owner,
							member,
							kind: 'property',
							signature: boundText(`${member}${m.type ? ': ' + m.type.getText(sf) : ''}`),
							params: [],
							renderer: classifyRenderer({ declarationFile: relFile, owner, member }),
							declarationFile: relFile,
							sourceSha256: fileSha,
							docUrl,
						});
					}
				}
			} else if (ts.isInterfaceDeclaration(node) && node.name && hasExport(node)) {
				const owner = node.name.text;
				const renderer = classifyRenderer({ declarationFile: relFile, owner });
				addEntry({
					owner,
					member: '',
					kind: 'interface',
					signature: boundText(`interface ${owner}`),
					params: [],
					renderer,
					declarationFile: relFile,
					sourceSha256: fileSha,
					docUrl,
				});
				for (const m of node.members) {
					if ((ts.isPropertySignature(m) || ts.isMethodSignature(m)) && m.name && !m.name.getText(sf).startsWith('[')) {
						const member = m.name.getText(sf);
						const isMethod = ts.isMethodSignature(m);
						addEntry({
							owner,
							member,
							kind: isMethod ? 'method' : 'property',
							signature: boundText(isMethod ? `${member}(${m.parameters.map((p) => p.getText(sf)).join(', ')})${m.type ? ': ' + m.type.getText(sf) : ''}` : `${member}${m.questionToken ? '?' : ''}${m.type ? ': ' + m.type.getText(sf) : ''}`),
							params: isMethod ? extractParams(ts, m.parameters, sf) : [],
							renderer: classifyRenderer({ declarationFile: relFile, owner, member }),
							declarationFile: relFile,
							sourceSha256: fileSha,
							docUrl,
						});
					}
				}
			} else if (ts.isFunctionDeclaration(node) && node.name && hasExport(node)) {
				const member = node.name.text;
				const owner = relFile.includes('TSL') || relFile.includes('nodes/') ? 'TSL' : 'THREE';
				addEntry({
					owner,
					member,
					kind: 'function',
					signature: boundText(`function ${member}(${node.parameters.map((p) => p.getText(sf)).join(', ')})${node.type ? ': ' + node.type.getText(sf) : ''}`),
					params: extractParams(ts, node.parameters, sf),
					renderer: classifyRenderer({ declarationFile: relFile, owner, member }),
					declarationFile: relFile,
					sourceSha256: fileSha,
					docUrl,
				});
			} else if (ts.isEnumDeclaration(node) && node.name && hasExport(node)) {
				const owner = node.name.text;
				addEntry({
					owner,
					member: '',
					kind: 'enum',
					signature: boundText(`enum ${owner}`),
					params: [],
					renderer: classifyRenderer({ declarationFile: relFile, owner }),
					declarationFile: relFile,
					sourceSha256: fileSha,
					docUrl,
				});
			} else if (ts.isVariableStatement(node) && hasExport(node)) {
				for (const d of node.declarationList.declarations) {
					if (!ts.isIdentifier(d.name)) continue;
					const member = d.name.text;
					const owner = relFile.includes('TSL') || relFile.includes('nodes/') ? 'TSL' : 'THREE';
					addEntry({
						owner,
						member,
						kind: 'const',
						signature: boundText(`const ${member}${d.type ? ': ' + d.type.getText(sf) : ''}`),
						params: [],
						renderer: classifyRenderer({ declarationFile: relFile, owner, member }),
						declarationFile: relFile,
						sourceSha256: fileSha,
						docUrl,
					});
				}
			} else if (ts.isTypeAliasDeclaration(node) && node.name && hasExport(node)) {
				const owner = node.name.text;
				addEntry({
					owner,
					member: '',
					kind: 'type',
					signature: boundText(`type ${owner} = ${node.type.getText(sf)}`),
					params: [],
					renderer: classifyRenderer({ declarationFile: relFile, owner }),
					declarationFile: relFile,
					sourceSha256: fileSha,
					docUrl,
				});
			}
		};

		ts.forEachChild(sf, visitTop);
	}

	entries.sort((a, b) => a.memberId.localeCompare(b.memberId) || a.kind.localeCompare(b.kind));
	return { entries, dtsFileCount: srcDtsFiles.length, typesRootNorm };
}

/** Independent readback: each tuple's UTF-8 byte span must still contain the symbol token. */
export function verifyThreeSpans(tuples, files) {
	const bytes = new Map(files.map((file) => [file.path, file.bytes]));
	return tuples.filter((t) => {
		const slice = bytes.get(t.file)?.subarray(t.startByte, t.endByte).toString('utf8') ?? '';
		const token = t.object.includes('.') ? t.object.split('.').pop() : t.object;
		return Boolean(token) && (t.predicate === 'imports' ? /three/.test(slice) : slice.includes(token));
	}).length;
}

export function collectThreeFiles(root, directory) {
	const found = [];
	const walk = (current) => {
		for (const entry of readdirSync(current, { withFileTypes: true })) {
			const full = join(current, entry.name);
			if (entry.isDirectory()) {
				if (!/^(node_modules|\..*|build|dist)$/.test(entry.name)) walk(full);
			} else if (/\.(ts|svelte)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
				const bytes = readFileSync(full);
				if (THREE_HINT.test(bytes.toString('utf8'))) {
					found.push({ path: normSlash(relative(root, full)), bytes });
				}
			}
		}
	};
	walk(resolve(root, directory));
	found.sort((a, b) => a.path.localeCompare(b.path));
	return found;
}

/** Extract TypeScript-checker-resolved Three.js usage tuples with exact UTF-8 byte spans. */
export function extractThreeTuples({ root, frontend, files, typesVersion = '0.186.0' }) {
	const require = createRequire(join(frontend, 'package.json'));
	const ts = require('typescript');
	const typesPkgPath = require.resolve('@types/three/package.json');
	const typesRootNorm = normSlash(dirname(typesPkgPath));
	const threeIndex = normSlash(join(dirname(typesPkgPath), 'index.d.ts'));

	const virtual = new Map();
	const sources = new Map();
	for (const file of files) {
		const text = file.bytes.toString('utf8');
		let name = normSlash(resolve(root, file.path));
		if (name.endsWith('.svelte')) {
			name = `${name}.ts`;
			virtual.set(name, scriptOnly(text));
		} else {
			virtual.set(name, text);
		}
		const fileRenderer = classifyRenderer({ declarationFile: file.path, sourceText: text });
		sources.set(name, { ...file, text, fileRenderer });
	}
	const runes = normSlash(join(frontend, '__threejs_tuples_runes__.d.ts'));
	virtual.set(runes, RUNES);

	const options = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
		types: [],
		noEmit: true,
		skipLibCheck: true,
		strict: false,
		allowImportingTsExtensions: true,
		baseUrl: frontend,
		paths: { $lib: ['src/lib'], '$lib/*': ['src/lib/*'] },
	};
	const host = ts.createCompilerHost(options, true);
	const base = { read: host.readFile.bind(host), exists: host.fileExists.bind(host), source: host.getSourceFile.bind(host) };
	host.readFile = (name) => virtual.get(name) ?? base.read(name);
	host.fileExists = (name) => virtual.has(name) || base.exists(name);
	host.getSourceFile = (name, version, ...rest) =>
		virtual.has(name) ? ts.createSourceFile(name, virtual.get(name), version, true, ts.ScriptKind.TS) : base.source(name, version, ...rest);

	const program = ts.createProgram([...virtual.keys(), threeIndex], options, host);
	const checker = program.getTypeChecker();

	const tuples = [];
	const unresolvedRefs = [];

	for (const [name, source] of sources) {
		const tree = program.getSourceFile(name);
		if (!tree) continue;
		const revision = sha256(source.bytes);
		const byteAt = (pos) => Buffer.byteLength(source.text.slice(0, pos), 'utf8');
		const isTest = /\.(spec|test)\.ts$|\/tests?\//.test(source.path);

		const pushTuple = ({ node, predicate, info, fallbackOwner, fallbackMember }) => {
			const owner = info?.owner ?? fallbackOwner;
			const rawMember = info?.member ?? fallbackMember ?? '';
			const member = rawMember === '__index' && fallbackMember ? fallbackMember : rawMember;
			const object = member ? `${owner}.${member}` : owner;
			// Prefer explicit symbol renderer when webgpu/webgl; otherwise inherit file renderer.
			const renderer = info?.renderer && info.renderer !== 'shared' ? info.renderer : source.fileRenderer;
			const enclosing = enclosingSymbol(ts, node);
			tuples.push({
				subject: `${source.path}#${enclosing}`,
				predicate,
				object,
				file: source.path,
				symbol: enclosing,
				startByte: byteAt(node.getStart(tree)),
				endByte: byteAt(node.end),
				sourceRevision: revision,
				specMemberId: `three:${typesVersion}:${object}`,
				declarationFile: info?.relFile ?? null,
				renderer,
				isTest,
				authority: 'PROPOSAL_ONLY',
			});
		};

		const visit = (node) => {
			if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
				const spec = node.moduleSpecifier.text;
				if (spec === 'three' || spec.startsWith('three/')) {
					const renderer = /three\/(?:webgpu|tsl)/.test(spec) ? 'webgpu' : source.fileRenderer;
					tuples.push({
						subject: `${source.path}#<module>`,
						predicate: 'imports',
						object: spec,
						file: source.path,
						symbol: '<module>',
						startByte: byteAt(node.getStart(tree)),
						endByte: byteAt(node.end),
						sourceRevision: revision,
						specMemberId: `three:${typesVersion}:module:${spec}`,
						declarationFile: null,
						renderer,
						isTest,
						authority: 'PROPOSAL_ONLY',
					});
				}
			} else if (ts.isNewExpression(node)) {
				const expr = node.expression;
				const symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(expr) ? expr.name : expr);
				const info = threeDeclarationInfo(ts, checker, symbol, typesRootNorm);
				if (info) {
					pushTuple({ node: expr, predicate: 'constructs', info });
				}
			} else if (ts.isPropertyAccessExpression(node)) {
				const memberName = node.name.text;
				const symbol = checker.getSymbolAtLocation(node.name);
				const info = threeDeclarationInfo(ts, checker, symbol, typesRootNorm);
				const parent = node.parent;
				if (info) {
					// Skip double-emitting the constructor target already handled by NewExpression.
					if (!(ts.isNewExpression(parent) && parent.expression === node)) {
						const predicate = ts.isCallExpression(parent) && parent.expression === node ? 'calls'
							: ts.isBinaryExpression(parent) && parent.left === node && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken ? 'writes'
								: 'reads';
						pushTuple({ node, predicate, info, fallbackMember: memberName });
					}
				} else if (!symbol && ts.isIdentifier(node.expression) && node.expression.text === 'THREE') {
					unresolvedRefs.push({ file: source.path, ref: `THREE.${memberName}`, startByte: byteAt(node.getStart(tree)) });
				}
			} else if ((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && ts.isObjectLiteralExpression(node.parent) && node.name && ts.isIdentifier(node.name)) {
				const contextual = checker.getContextualType(node.parent);
				if (contextual) {
					const types = contextual.isUnion() ? contextual.types : [contextual];
					for (const t of types) {
						const prop = t.getProperty(node.name.text);
						const info = threeDeclarationInfo(ts, checker, prop, typesRootNorm);
						if (info) {
							pushTuple({ node, predicate: 'sets', info, fallbackMember: node.name.text });
							break;
						}
					}
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(tree);
	}

	tuples.sort((a, b) => a.file.localeCompare(b.file) || a.startByte - b.startByte || a.predicate.localeCompare(b.predicate));
	return { tuples, unresolvedRefs };
}

function countBy(items, keyFn) {
	const counts = new Map();
	for (const item of items) {
		const k = keyFn(item);
		counts.set(k, (counts.get(k) ?? 0) + 1);
	}
	return Object.fromEntries([...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}

export function buildThreeReport({ root, frontend, files }) {
	const threePkg = JSON.parse(readFileSync(join(frontend, 'node_modules/three/package.json'), 'utf8'));
	const typesPkg = JSON.parse(readFileSync(join(frontend, 'node_modules/@types/three/package.json'), 'utf8'));
	const threeBuildDir = join(frontend, 'node_modules/three/build');
	const buildArtifacts = BUILD_ARTIFACTS.map((name) => {
		const full = join(threeBuildDir, name);
		if (!existsSync(full)) return { name, present: false, bytes: 0, sha256: null };
		const buf = readFileSync(full);
		return { name, present: true, bytes: buf.length, sha256: sha256(buf) };
	});

	const registry = buildSpecRegistry({ frontend, typesVersion: typesPkg.version });
	const { tuples, unresolvedRefs } = extractThreeTuples({ root, frontend, files, typesVersion: typesPkg.version });
	const spansVerified = verifyThreeSpans(tuples, files);

	const registryPayload = {
		schema: `${SCHEMA}.registry`,
		authority: 'PROPOSAL_ONLY',
		canonicalAuthority: false,
		databaseWrites: false,
		upstreamRepo: UPSTREAM_REPO,
		upstreamTag: UPSTREAM_TAG,
		threeVersion: threePkg.version,
		typesVersion: typesPkg.version,
		dtsFileCount: registry.dtsFileCount,
		memberCount: registry.entries.length,
		rendererCounts: countBy(registry.entries, (e) => e.renderer),
		kindCounts: countBy(registry.entries, (e) => e.kind),
		members: registry.entries,
	};

	const tuplesPayload = {
		schema: `${SCHEMA}.tuples`,
		authority: 'PROPOSAL_ONLY',
		canonicalAuthority: false,
		databaseWrites: false,
		threeVersion: threePkg.version,
		typesVersion: typesPkg.version,
		filesScanned: files.length,
		filesWithTuples: new Set(tuples.map((t) => t.file)).size,
		tupleCount: tuples.length,
		spansVerified,
		unresolvedRefCount: unresolvedRefs.length,
		rendererCounts: countBy(tuples, (t) => t.renderer),
		predicateCounts: countBy(tuples, (t) => t.predicate),
		tuples,
		unresolvedRefs,
	};

	const registryJson = `${JSON.stringify(registryPayload, null, 2)}\n`;
	const tuplesJson = `${JSON.stringify(tuplesPayload, null, 2)}\n`;

	const manifest = {
		schema: SCHEMA,
		authority: 'PROPOSAL_ONLY',
		canonicalAuthority: false,
		databaseWrites: false,
		generatedAt: new Date().toISOString(),
		package: {
			threeVersion: threePkg.version,
			typesVersion: typesPkg.version,
			versionMismatch: threePkg.version !== typesPkg.version,
			upstreamRepo: UPSTREAM_REPO,
			upstreamTag: UPSTREAM_TAG,
			buildArtifacts,
		},
		coverage: {
			dtsFilesIndexed: registry.dtsFileCount,
			specMembers: registry.entries.length,
			specRendererCounts: registryPayload.rendererCounts,
			specKindCounts: registryPayload.kindCounts,
			filesScanned: files.length,
			filesWithTuples: tuplesPayload.filesWithTuples,
			tuples: tuples.length,
			spansVerified,
			allSpansVerified: spansVerified === tuples.length,
			unresolvedRefs: unresolvedRefs.length,
			tupleRendererCounts: tuplesPayload.rendererCounts,
			tuplePredicateCounts: tuplesPayload.predicateCounts,
			topOwners: Object.entries(countBy(tuples.filter((t) => t.predicate !== 'imports'), (t) => t.object.split('.')[0])).slice(0, 20),
			topMembers: Object.entries(countBy(tuples.filter((t) => t.predicate !== 'imports'), (t) => t.object)).slice(0, 25),
		},
		files: {
			'spec-registry.json': { bytes: Buffer.byteLength(registryJson, 'utf8'), sha256: sha256(Buffer.from(registryJson, 'utf8')) },
			'code-tuples.json': { bytes: Buffer.byteLength(tuplesJson, 'utf8'), sha256: sha256(Buffer.from(tuplesJson, 'utf8')) },
		},
		hmmTransitionPrior: DETERMINISTIC_RULE_PRIOR,
	};

	return { registryPayload, tuplesPayload, manifest };
}

function main() {
	const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
	const arg = (name, fallback) => process.argv.find((v) => v.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
	const frontend = resolve(root, 'sveltekit-frontend');
	const outDir = resolve(root, arg('out', 'data/doc-ingest-pipeline/threejs-specs'));
	const files = collectThreeFiles(root, arg('src', 'sveltekit-frontend/src'));
	const { registryPayload, tuplesPayload, manifest } = buildThreeReport({ root, frontend, files });

	atomicWriteJson(join(outDir, 'spec-registry.json'), registryPayload);
	atomicWriteJson(join(outDir, 'code-tuples.json'), tuplesPayload);
	atomicWriteJson(join(outDir, 'manifest.json'), manifest);

	console.log(JSON.stringify({ outDir: normSlash(relative(root, outDir)), package: { threeVersion: manifest.package.threeVersion, typesVersion: manifest.package.typesVersion, versionMismatch: manifest.package.versionMismatch }, coverage: manifest.coverage }, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();

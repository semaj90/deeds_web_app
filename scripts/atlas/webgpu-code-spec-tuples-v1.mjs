#!/usr/bin/env node
/**
 * Code to W3C WebGPU spec tuples, resolved by the TypeScript type checker, not by name matching.
 * `device.createBuffer()` counts only when the checker says the member is GPUDevice.createBuffer;
 * `gl.createBuffer()` resolves to WebGL and is ignored. Every tuple carries exact UTF-8 byte offsets,
 * the file's sha256 and the spec anchor that defines the member. Proposal only: no model, no database.
 *
 * Usage (repo root): node scripts/atlas/webgpu-code-spec-tuples-v1.mjs
 */
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SPEC_URL, idSections, loadSpec, sha256 } from './webgpu-spec-index-v1.mjs';

export const SCHEMA = 'atlas.webgpu-code-spec-tuples.v1';
const GPU_HINT = /navigator\.gpu|\bGPU(Device|Buffer|Adapter|Queue|Texture|ShaderStage|BufferUsage|TextureUsage|MapMode|CanvasContext|CommandEncoder|ComputePipeline|RenderPipeline|ShaderModule|BindGroup)|\b(createShaderModule|createComputePipeline|createRenderPipeline|dispatchWorkgroups|requestAdapter|mapAsync|getMappedRange)\b/;
const MEMBER_TYPES = new Set(['method', 'attribute', 'dict-member', 'const']);
const RUNES = `
declare function $state<T>(value: T): T; declare function $state<T>(): T | undefined;
declare namespace $state { function raw<T>(value: T): T; function raw<T>(): T | undefined; function snapshot<T>(value: T): T; }
declare function $derived<T>(value: T): T; declare namespace $derived { function by<T>(fn: () => T): T; }
declare function $props(): any; declare function $effect(fn: () => unknown): void; declare function $bindable<T>(value?: T): T;
`;

/** Spec members keyed by element id, e.g. dom-gpudevice-createbuffer. */
export function specMembers(html) {
	const members = new Map();
	for (const [tag] of html.matchAll(/<dfn\b[^>]*>/gi)) {
		const read = (name) => {
			const hit = tag.match(new RegExp(`\\s${name}=(?:"([^"]*)"|([^\\s>]+))`, 'i'));
			return hit ? (hit[1] ?? hit[2]) : null;
		};
		const id = read('id');
		const owner = read('data-dfn-for');
		if (!id?.startsWith('dom-') || !/^(GPU|NavigatorGPU)/.test(owner ?? '') || !MEMBER_TYPES.has(read('data-dfn-type'))) continue;
		members.set(id, { id, owner });
	}
	return members;
}

/** Keep only <script> contents of a Svelte file, blanking the rest so every offset stays the same. */
export function scriptOnly(text) {
	const keep = [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => {
		const start = m.index + m[0].indexOf('>') + 1;
		return [start, start + m[1].length];
	});
	const out = text.split('');
	let range = 0;
	for (let i = 0; i < out.length; i += 1) {
		while (range < keep.length && i >= keep[range][1]) range += 1;
		const inside = range < keep.length && i >= keep[range][0];
		if (!inside && out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
	}
	return out.join('');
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

/** GPU interface names that declare this symbol, only when declared by the WebGPU type definitions. */
function gpuOwners(ts, symbol) {
	const owners = new Set();
	for (const declaration of symbol?.declarations ?? []) {
		const file = declaration.getSourceFile().fileName.replaceAll('\\', '/');
		if (!file.includes('@webgpu/types') && !/\/lib\.dom[^/]*\.d\.ts$/.test(file)) continue;
		for (let current = declaration.parent; current; current = current.parent) {
			const named = ts.isInterfaceDeclaration(current) || ts.isClassDeclaration(current) || ts.isVariableDeclaration(current);
			if (!named) continue;
			const name = current.name?.getText();
			if (name && /^(GPU|NavigatorGPU)/.test(name)) owners.add(name);
			break;
		}
	}
	return [...owners];
}

/**
 * @param files [{ path (repo-relative), bytes (Buffer) }]
 * @param frontend absolute path of the SvelteKit app (for $lib and node_modules)
 */
export function extractTuples({ root, frontend, files, members }) {
	const require = createRequire(join(frontend, 'package.json'));
	const ts = require('typescript');
	const gpuTypes = require.resolve('@webgpu/types/dist/index.d.ts').replaceAll('\\', '/');
	const memberNames = new Set([...members.keys()].map((id) => id.split('-').slice(2).join('-')));

	const virtual = new Map();
	const sources = new Map();
	for (const file of files) {
		const text = file.bytes.toString('utf8');
		let name = resolve(root, file.path).replaceAll('\\', '/');
		if (name.endsWith('.svelte')) {
			name = `${name}.ts`;
			virtual.set(name, scriptOnly(text));
		} else virtual.set(name, text);
		sources.set(name, { ...file, text });
	}
	const runes = join(frontend, '__webgpu_tuples_runes__.d.ts').replaceAll('\\', '/');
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
	const program = ts.createProgram([...virtual.keys(), gpuTypes], options, host);
	const checker = program.getTypeChecker();

	const tuples = [];
	const untyped = [];
	const notInSpec = new Map();
	for (const [name, source] of sources) {
		const tree = program.getSourceFile(name);
		if (!tree) continue;
		const revision = sha256(source.bytes);
		const byteAt = (position) => Buffer.byteLength(source.text.slice(0, position), 'utf8');
		const emit = (node, symbol, predicate, memberName) => {
			const owners = gpuOwners(ts, symbol);
			if (!owners.length) return false;
			const member = owners.map((owner) => members.get(`dom-${owner.toLowerCase()}-${memberName.toLowerCase()}`)).find(Boolean);
			if (!member) {
				const key = `${owners[0]}.${memberName}`;
				notInSpec.set(key, (notInSpec.get(key) ?? 0) + 1);
				return true;
			}
			const enclosing = enclosingSymbol(ts, node);
			tuples.push({
				subject: `${source.path}#${enclosing}`,
				predicate,
				object: `${member.owner}.${memberName}`,
				file: source.path,
				symbol: enclosing,
				startByte: byteAt(node.getStart(tree)),
				endByte: byteAt(node.end),
				sourceRevision: revision,
				specAnchor: member.id,
				authority: 'PROPOSAL_ONLY',
			});
			return true;
		};
		const visit = (node) => {
			if (ts.isPropertyAccessExpression(node)) {
				const memberName = node.name.text;
				const symbol = checker.getSymbolAtLocation(node.name);
				const parent = node.parent;
				const predicate = ts.isCallExpression(parent) && parent.expression === node ? 'calls'
					: ts.isBinaryExpression(parent) && parent.left === node && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken ? 'writes'
						: 'reads';
				if (!emit(node, symbol, predicate, memberName) && !symbol && memberNames.has(memberName.toLowerCase())) {
					untyped.push({ file: source.path, member: memberName, startByte: byteAt(node.getStart(tree)) });
				}
			} else if ((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && ts.isObjectLiteralExpression(node.parent) && node.name && ts.isIdentifier(node.name)) {
				const contextual = checker.getContextualType(node.parent);
				if (contextual) {
					const types = contextual.isUnion() ? contextual.types : [contextual];
					const symbol = types.map((type) => type.getProperty(node.name.text)).find((found) => gpuOwners(ts, found).length);
					if (symbol) emit(node, symbol, 'sets', node.name.text);
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(tree);
	}
	tuples.sort((a, b) => a.file.localeCompare(b.file) || a.startByte - b.startByte);
	return { tuples, untyped, notInSpec: [...notInSpec].map(([member, uses]) => ({ member, uses })) };
}

/** Independent readback: each tuple's byte span in the file must still name the member. */
export function verifySpans(tuples, files) {
	const bytes = new Map(files.map((file) => [file.path, file.bytes]));
	return tuples.filter((t) => bytes.get(t.file)?.subarray(t.startByte, t.endByte).toString('utf8').includes(t.object.split('.').pop())).length;
}

export function collectFiles(root, directory) {
	const found = [];
	const walk = (current) => {
		for (const entry of readdirSync(current, { withFileTypes: true })) {
			const path = join(current, entry.name);
			if (entry.isDirectory()) {
				if (!/^(node_modules|\..*|build|dist)$/.test(entry.name)) walk(path);
			} else if (/\.(ts|svelte)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
				const bytes = readFileSync(path);
				if (GPU_HINT.test(bytes.toString('utf8'))) found.push({ path: relative(root, path).replaceAll('\\', '/'), bytes });
			}
		}
	};
	walk(resolve(root, directory));
	return found;
}

export function buildReport({ root, frontend, files, htmlPath }) {
	const raw = readFileSync(resolve(root, htmlPath));
	const sections = loadSpec(root, htmlPath);
	const members = specMembers(raw.toString('utf8'));
	const owner = idSections(raw, sections);
	const { tuples, untyped, notInSpec } = extractTuples({ root, frontend, files, members });
	const bySection = new Map();
	let unmappedAnchors = 0;
	for (const tuple of tuples) {
		const section = owner.get(tuple.specAnchor);
		tuple.sectionTitleId = section?.title_id ?? null;
		tuple.specUrl = `${SPEC_URL}#${tuple.specAnchor}`;
		tuple.isTest = /\.(spec|test)\.ts$|\/tests?\//.test(tuple.file);
		if (!section) {
			unmappedAnchors += 1;
			continue;
		}
		if (!bySection.has(section.title_id)) {
			bySection.set(section.title_id, { titleId: section.title_id, anchor: section.anchor, heading: section.heading, url: section.source_url, uses: 0, members: new Set(), files: new Set() });
		}
		const row = bySection.get(section.title_id);
		row.uses += 1;
		row.members.add(tuple.object);
		row.files.add(tuple.file);
	}
	return {
		schema: SCHEMA,
		authority: 'PROPOSAL_ONLY',
		databaseWrites: false,
		generatedAt: new Date().toISOString(),
		spec: { url: SPEC_URL, documentDate: sections[0]?.document_date ?? null, sourceSha256: sections[0]?.source_sha256 ?? null },
		coverage: {
			specMembers: members.size,
			usedMembers: new Set(tuples.map((t) => t.specAnchor)).size,
			sections: sections.length,
			sectionsTouched: bySection.size,
			filesScanned: files.length,
			filesWithTuples: new Set(tuples.map((t) => t.file)).size,
			tuples: tuples.length,
			spansVerified: verifySpans(tuples, files),
			unmappedAnchors,
			untypedNameHits: untyped.length,
		},
		sections: [...bySection.values()]
			.map((row) => ({ ...row, members: [...row.members].sort(), files: [...row.files].sort() }))
			.sort((a, b) => b.uses - a.uses),
		tuples,
		untyped,
		typedButNotInSpec: notInSpec,
	};
}

function main() {
	const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
	const arg = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
	const frontend = resolve(root, 'sveltekit-frontend');
	const report = buildReport({
		root,
		frontend,
		files: collectFiles(root, arg('src', 'sveltekit-frontend/src')),
		htmlPath: arg('html', '.tmp/atlas/w3c-webgpu/webgpu.html'),
	});
	const out = resolve(root, arg('out', '.tmp/atlas/webgpu-code-spec-tuples-v1.json'));
	mkdirSync(dirname(out), { recursive: true });
	writeFileSync(`${out}.tmp`, JSON.stringify(report, null, 1));
	renameSync(`${out}.tmp`, out);
	console.log(JSON.stringify({ out: relative(root, out).replaceAll('\\', '/'), ...report.coverage }, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();

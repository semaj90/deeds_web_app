/**
 * Capture outputs from the production deterministic keyword owner into a separate
 * local evaluation dataset. This does not call the recommendation API, a model,
 * PostgreSQL, Valkey, or any other service.
 */
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractRecommendationKeywords } from '../../sveltekit-frontend/src/lib/server/ml/recommendation-keywords.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const reviewRoot = path.join(repoRoot, '.tmp', 'review');
const sourceOwnerPath = path.join(repoRoot, 'sveltekit-frontend', 'src', 'lib', 'server', 'ml', 'recommendation-keywords.ts');

function sha256(bytes: Uint8Array): string {
	return createHash('sha256').update(bytes).digest('hex');
}

function reviewPath(value: string | undefined, flag: string): string {
	if (!value) throw new Error(`ARG_REQUIRED:${flag}`);
	const resolved = path.resolve(repoRoot, value);
	const relative = path.relative(reviewRoot, resolved);
	if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`PATH_MUST_BE_UNDER_TMP_REVIEW:${flag}`);
	return resolved;
}

function argsOf(argv: string[]): Record<string, string> {
	const args: Record<string, string> = {};
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		if (!arg.startsWith('--')) throw new Error(`UNKNOWN_ARGUMENT:${arg}`);
		const key = arg.slice(2);
		const value = argv[++index];
		if (!value || value.startsWith('--') || args[key]) throw new Error(`ARG_VALUE_INVALID:${key}`);
		args[key] = value;
	}
	return args;
}

function main(): void {
	const args = argsOf(process.argv.slice(2));
	const datasetPath = reviewPath(args.dataset, '--dataset');
	const outputPath = reviewPath(args['out-dataset'], '--out-dataset');
	const receiptPath = reviewPath(args.out, '--out');
	if (outputPath === datasetPath || receiptPath === datasetPath || receiptPath === outputPath) {
		throw new Error('INPUT_OUTPUT_PATHS_MUST_BE_DISTINCT');
	}
	if (existsSync(outputPath) || existsSync(receiptPath)) throw new Error('OUTPUT_PATH_EXISTS_REFUSING_OVERWRITE');
	const sourceBytes = readFileSync(datasetPath);
	if (sourceBytes.byteLength > 2_000_000) throw new Error('DATASET_TOO_LARGE');
	const rows = sourceBytes.toString('utf8').split(/\r?\n/u).filter((line) => line.trim()).map((line, index) => {
		try {
			return JSON.parse(line) as Record<string, unknown>;
		} catch {
			throw new Error(`DATASET_JSON_INVALID:line=${index + 1}`);
		}
	});
	if (rows.length < 1 || rows.length > 1_000) throw new Error('DATASET_ROW_COUNT_INVALID');
	const projected = rows.map((row, index) => {
		if (typeof row.id !== 'string' || typeof row.query !== 'string' || row.query.length > 2_000) {
			throw new Error(`DATASET_ROW_INVALID:index=${index}`);
		}
		const keywords = extractRecommendationKeywords(row.query);
		for (const keyword of keywords) {
			if (row.query.slice(keyword.start, keyword.end) !== keyword.text) {
				throw new Error(`EXTRACTOR_SPAN_INVALID:index=${index}`);
			}
		}
		return { ...row, rule_keywords: keywords.map((keyword) => keyword.text) };
	});
	const outputBytes = Buffer.from(`${projected.map((row) => JSON.stringify(row)).join('\n')}\n`, 'utf8');
	const ownerBytes = readFileSync(sourceOwnerPath);
	const receipt = {
		schema: 'atlas.recommendation-keyword-capture.v1',
		mode: 'READ_ONLY_APP_EXTRACTOR_CAPTURE',
		canonicalAuthority: false,
		datastoreWritesPerformed: false,
		localArtifactsWritten: [path.relative(repoRoot, outputPath)],
		datasetSha256: `sha256:${sha256(sourceBytes)}`,
		extractorPath: path.relative(repoRoot, sourceOwnerPath).replaceAll(path.sep, '/'),
		extractorSha256: `sha256:${sha256(ownerBytes)}`,
		outputDatasetSha256: `sha256:${sha256(outputBytes)}`,
		rowCount: projected.length,
		rowsWithKeywords: projected.filter((row) => Array.isArray(row.rule_keywords) && row.rule_keywords.length > 0).length,
		predictionSource: 'sveltekit-frontend/src/lib/server/ml/recommendation-keywords.ts',
		modelsInvoked: false,
		servicesContacted: false,
	};
	const receiptBytes = Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
	const outputFd = openSync(outputPath, 'wx');
	try { writeFileSync(outputFd, outputBytes); } finally { closeSync(outputFd); }
	const receiptFd = openSync(receiptPath, 'wx');
	try { writeFileSync(receiptFd, receiptBytes); } finally { closeSync(receiptFd); }
	process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
}

try {
	main();
} catch (error) {
	const message = error instanceof Error ? error.message : 'UNKNOWN_ERROR';
	process.stderr.write(`${message}\n`);
	process.exitCode = 1;
}

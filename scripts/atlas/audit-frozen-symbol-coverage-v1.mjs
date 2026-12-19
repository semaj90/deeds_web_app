import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { auditFrozenSymbolCoverageV1 } from './lib/frozen-symbol-coverage-audit-v1.mjs';

const root = path.resolve(process.argv[2] ?? '.tmp/review/frozen-symbol-oak-corpus-2026-12-12');
const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
if (manifest.artifacts?.ndjson !== 'frozen-symbol-oak-corpus.ndjson') throw new Error('CORPUS_ARTIFACT_PATH_INVALID');
const report = auditFrozenSymbolCoverageV1(manifest, await readFile(path.join(root, manifest.artifacts.ndjson)));
const output = path.resolve('.tmp/review/goal-frozen-symbol-coverage-v1.json');
await writeFile(output, JSON.stringify(report, null, 2), 'utf8');
console.log(JSON.stringify({ output, counts: report.counts, domains: report.domains, splits: report.splits }, null, 2));

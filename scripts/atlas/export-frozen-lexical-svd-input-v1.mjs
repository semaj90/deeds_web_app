import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { evaluateFrozenSymbolLexicalStructuralV1, tokenizeFrozenCodeV1 } from './lib/frozen-symbol-lexical-structural-eval-v1.mjs';

const [release, output] = process.argv.slice(2);
if (!release || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('INVALID_ARGUMENTS');
const result = await evaluateFrozenSymbolLexicalStructuralV1(release);
const queries = readFileSync(join(release, 'queries.jsonl'), 'utf8').trim().split(/\r?\n/).map(JSON.parse);
const payload = {
  schema: 'atlas.frozen-lexical-svd-input.v1', releaseManifestSha256: result.releaseManifestSha256,
  workspaceRevision: result.workspaceRevision, ordinalMapChecksum: result.ordinalMapChecksum,
  csr: result.csr, queries: queries.map(q => ({ caseId: q.caseId, tokens: tokenizeFrozenCodeV1(q.query),
    positiveCandidateIds: q.positiveCandidateIds })), authority: result.authority,
};
const bytes = JSON.stringify(payload);
writeFileSync(output, bytes, { flag: 'wx' });
console.log(JSON.stringify({ output, sha256: createHash('sha256').update(bytes).digest('hex') }));

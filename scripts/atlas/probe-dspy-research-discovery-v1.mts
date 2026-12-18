import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadRuntimeEnv } from '../../sveltekit-frontend/src/lib/server/config/load-runtime-env.js';

const output = process.argv[2];
if (!output || !/^\.tmp\/review\/[a-zA-Z0-9._-]+\.json$/.test(output)) throw new Error('SCRATCH_OUTPUT_REQUIRED');
loadRuntimeEnv({ cwd: process.cwd(), mode: 'development' });
const { webSearch } = await import('../../sveltekit-frontend/src/lib/server/retrieval/web-search.js');
const hash = (s: string | Buffer) => 'sha256:' + createHash('sha256').update(s).digest('hex');
const queries = ['DSPy 3.5.0 release stanfordnlp', 'DSPy 3.5 RLM GEPA JSONAdapter site:dspy.ai'];
const searches = [];
for (const query of queries) {
  const response = await webSearch(query, 5);
  const results = response.results.slice(0, 5).flatMap(row => {
    try {
      const url = new URL(row.url);
      if (url.protocol !== 'https:' || url.username || url.password) return [];
      const official = url.hostname === 'dspy.ai' && url.pathname.startsWith('/3.5.0/')
        || url.hostname === 'github.com' && url.pathname.startsWith('/stanfordnlp/dspy/')
        || url.hostname === 'pypi.org' && url.pathname.startsWith('/project/dspy/');
      return [{ url: url.href, title: row.title.slice(0, 200), officialDiscovery: official,
        snippetSha256: hash(row.snippet), authority: 'DISCOVERY_ONLY' }];
    } catch { return []; }
  });
  searches.push({ querySha256: hash(query), provider: response.provider, results });
}
const config = readFileSync('.okf/docs/dspy/corpus-3.5.0.json');
writeFileSync(output, JSON.stringify({ schema: 'atlas.dspy-research-discovery.v1', version: '3.5.0',
  configSha256: hash(config), searches, canonicalAuthority: false, writesPerformed: false,
  limitations: ['Search results are discovery only', 'LDR is not started by this probe'] }, null, 2), { flag: 'wx' });
console.log(JSON.stringify(searches.map(s => ({ provider: s.provider, results: s.results.length,
  official: s.results.filter(r => r.officialDiscovery).length }))));

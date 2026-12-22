import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
// These are routing proposals to existing taxonomy IDs, reviewed separately.
const routes = [
  [/postgres|pgvector|drizzle|qdrant|redis|valkey/, 'database'],
  [/svelte|bits-ui|typescript/, 'frontend'],
  [/tree-sitter|ast-grep|llvm|rust|simdjson/, 'compiler'],
  [/rapids|cuda|cudnn|cutlass/, 'gpu'],
  [/langgraph|langchain|networkx|neo4j/, 'graph'],
  [/dspy|gepa|pytorch|onnx|numpy|embedding|polars|arrow/, 'machine-learning'],
  [/retrieval|bm25|parade/, 'retrieval'],
  [/mcp|firecrawl|beautifulsoup|fastapi|pydantic|grpc|mastra/, 'api']
];

export function buildMasterDocTaxonomyIndexV1({ catalog, apiCatalog, taxonomy, catalogBytes, apiBytes, taxonomyBytes, npmLocks = [], pythonInventory = null }) {
  if (catalog.schema !== 'atlas.library-docs-source-manifest.v1' || catalog.canonicalAuthority !== false ||
      catalog.rules?.officialSourcesOnly !== true || apiCatalog.schema !== 'atlas.library-api-doc-catalog.v1')
    throw new Error('MASTER_CATALOG_SCHEMA_INVALID');
  const ids = new Set([...taxonomy.matchAll(/^\s*- group_id: ([a-z0-9.-]+)\s*$/gm)].map(m => m[1]));
  const api = new Map(apiCatalog.sources.map(s => [s.id, s]));
  const seen = new Set();
  const sources = catalog.sources.map(source => {
    if (!source.id || seen.has(source.id) || !Array.isArray(source.urls) || !source.urls.length)
      throw new Error('MASTER_SOURCE_INVALID');
    seen.add(source.id);
    const urls = [...new Set(source.urls)].map(raw => {
      const url = new URL(raw);
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('MASTER_HTTPS_REQUIRED');
      return url.href;
    });
    const matching = api.get(source.id);
    const domain = routes.find(([pattern]) => pattern.test(source.id))?.[1] ?? null;
    if (domain && !ids.has(domain)) throw new Error('MASTER_TAXONOMY_UNKNOWN:' + domain);
    const packages = matching?.packages ?? [];
    const lockEvidence = packages.flatMap(name => npmLocks.flatMap(({ path, lock, digest }) => {
      const entry = lock.packages?.['node_modules/' + name];
      return typeof entry?.version === 'string' ? [{ package: name, version: entry.version,
        lockPath: path, lockDigest: digest, authority: 'LOCKFILE_ONLY' }] : [];
    }));
    const pythonEvidence = packages.flatMap(name => {
      const entry = pythonInventory?.packages?.find(p => p.package === name && p.status === 'INSTALLED_METADATA');
      return entry?.version ? [{ package: name, version: entry.version,
        runtime: pythonInventory.python, authority: 'RUNTIME_METADATA_ONLY' }] : [];
    });
    return { sourceId: source.id, urls, packages, lockEvidence, pythonEvidence,
      domainProposal: domain, versionQualification: 'UNVERIFIED', installedVersion: null,
      sourceRevision: 'sha256:' + sha(JSON.stringify({ source, api: matching ?? null })),
      acquisition: { preferred: 'DIRECT_OR_BEAUTIFULSOUP', fallback: 'FIRECRAWL_V2_EXPLICIT',
        maximumPages: 5, maximumDepth: 0 }, authority: false };
  }).sort((a,b) => a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0);
  const body = { schema: 'atlas.master-doc-taxonomy-index.v1', status: 'PROPOSAL_ONLY',
    canonicalAuthority: false, inputs: { catalog: 'sha256:' + sha(catalogBytes),
      apiCatalog: 'sha256:' + sha(apiBytes), taxonomy: 'sha256:' + sha(taxonomyBytes) }, sources };
  return { ...body, checksum: 'sha256:' + sha(JSON.stringify(body)) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = process.argv[2];
  if (!output) throw new Error('OUTPUT_REQUIRED');
  const [catalogBytes, apiBytes, taxonomyBytes] = await Promise.all([
    readFile('docs/.okf/dev/library-docs-manifest-v1.json'),
    readFile('docs/.okf/dev/library-api-doc-catalog-v1.json'),
    readFile('.okf/domains/atlas-domain-taxonomy.yaml')
  ]);
  const npmLocks = await Promise.all(['package-lock.json', 'sveltekit-frontend/package-lock.json'].map(async path => {
    const bytes = await readFile(path);
    return { path, lock: JSON.parse(bytes), digest: 'sha256:' + sha(bytes) };
  }));
  const pythonInventory = process.argv[3] ? JSON.parse(await readFile(process.argv[3])) : null;
  if (pythonInventory && (pythonInventory.schema !== 'atlas.python-doc-package-inventory.v1' ||
      pythonInventory.catalogDigest !== 'sha256:' + sha(apiBytes))) throw new Error('PYTHON_INVENTORY_CATALOG_MISMATCH');
  const result = buildMasterDocTaxonomyIndexV1({ catalog: JSON.parse(catalogBytes),
    apiCatalog: JSON.parse(apiBytes), taxonomy: taxonomyBytes.toString('utf8'),
    catalogBytes, apiBytes, taxonomyBytes, npmLocks, pythonInventory });
  await writeFile(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ sources: result.sources.length, checksum: result.checksum }));
}

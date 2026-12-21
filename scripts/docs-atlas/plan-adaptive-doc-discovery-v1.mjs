import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildEngineeringAcquisitionManifestV1 } from './build-engineering-acquisition-manifest.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const words = value => new Set(String(value).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9]+/g) ?? []);

// Plans only from locally captured URLs. Acquisition and admission remain separate.
export function planAdaptiveDocDiscoveryV1({ source, candidates, symbols = [], terms = [], maxPages = 5, task = null }) {
  if (!source?.id || !Array.isArray(source.urls) || !source.urls.length ||
      !Array.isArray(candidates) || !Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 32)
    throw new Error('INVALID_DISCOVERY_INPUT');
  const roots = source.urls.map(value => {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('INVALID_SOURCE_ROOT');
    return url;
  });
  if (task && (typeof task.taskId !== 'string' || !task.taskId.trim() ||
      typeof task.taskRevision !== 'string' || !task.taskRevision.trim()))
    throw new Error('TASK_IDENTITY_REQUIRED');
  const query = words([...symbols, ...terms].join(' '));
  const accepted = new Map();
  let rejected = 0;
  for (const candidate of [...source.urls, ...candidates]) {
    let url;
    try { url = new URL(candidate); } catch { rejected++; continue; }
    if (url.protocol !== 'https:' || url.username || url.password ||
        !roots.some(root => root.hostname === url.hostname && root.port === url.port)) {
      rejected++; continue;
    }
    url.hash = '';
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch { rejected++; continue; }
    const tokens = words(pathname.replace(/[\/_-]/g, ' '));
    const matched = [...query].filter(word => tokens.has(word)).sort();
    accepted.set(url.href, { url: url.href, score: matched.length, matched });
  }
  const pages = [...accepted.values()].sort((a, b) => b.score - a.score || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0)).slice(0, maxPages);
  const body = { schema: 'atlas.adaptive-doc-discovery-plan.v1', sourceId: source.id, task,
    status: 'PROPOSAL_ONLY', authority: false, versionQualification: 'UNVERIFIED',
    pages, rejected, maxPages, writesPerformed: false };
  return { ...body, checksum: 'sha256:' + hash(JSON.stringify(body)) };
}

async function main(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!['--catalog', '--source', '--map', '--query', '--output', '--limit',
      '--acquisition-output', '--output-root', '--task-id', '--task-revision',
      '--inventory', '--inventory-source'].includes(args[i]) || !args[i+1])
      throw new Error('INVALID_ARGUMENTS');
    options[args[i].slice(2)] = args[i+1];
  }
  if (!options.catalog || !options.source || !options.map || !options.output) throw new Error('CATALOG_SOURCE_MAP_OUTPUT_REQUIRED');
  const catalog = JSON.parse(await readFile(options.catalog, 'utf8'));
  if (catalog.schema !== 'atlas.library-docs-source-manifest.v1' || catalog.canonicalAuthority !== false ||
      catalog.rules?.officialSourcesOnly !== true) throw new Error('UNQUALIFIED_CATALOG');
  const source = catalog.sources.find(s => s.id === options.source);
  if (!source) throw new Error('UNKNOWN_SOURCE');
  const map = JSON.parse(await readFile(options.map, 'utf8'));
  if (!Array.isArray(map.links)) throw new Error('INVALID_SAVED_MAP');
  let candidates = map.links.map(l => l.url);
  if (Boolean(options.inventory) !== Boolean(options['inventory-source'])) throw new Error('INVENTORY_SOURCE_REQUIRED');
  if (options.inventory) {
    const inventory = JSON.parse(await readFile(options.inventory, 'utf8'));
    const entry = inventory.sources?.find(s => s.source_id === options['inventory-source']);
    if (!entry || !Array.isArray(entry.pages)) throw new Error('INVENTORY_SOURCE_NOT_FOUND');
    candidates = [...candidates, ...entry.pages];
  }
  if (Boolean(options['task-id']) !== Boolean(options['task-revision'])) throw new Error('TASK_IDENTITY_REQUIRED');
  const task = options['task-id'] ? { taskId: options['task-id'], taskRevision: options['task-revision'] } : null;
  const plan = planAdaptiveDocDiscoveryV1({ source, candidates, task,
    terms: [options.query ?? ''], maxPages: Number(options.limit ?? 5) });
  if (Boolean(options['acquisition-output']) !== Boolean(options['output-root']))
    throw new Error('ACQUISITION_OUTPUT_AND_ROOT_REQUIRED_TOGETHER');
  if (options['acquisition-output']) {
    // The existing acquisition owner validates the catalog and constructs the
    // bounded pipeline manifest. No fetch or embedding is performed here.
    const selected = { ...source, urls: plan.pages.map(page => page.url) };
    const manifest = buildEngineeringAcquisitionManifestV1(
      { ...catalog, revision: catalog.revision + ':' + plan.checksum, sources: [selected] },
      { outputRoot: options['output-root'], maximumPagesPerSource: plan.maxPages,
        sourceIds: [source.id], fetcher: 'BEAUTIFULSOUP_HTTP' }
    );
    await writeFile(resolve(options['acquisition-output']), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  }
  await writeFile(resolve(options.output), JSON.stringify(plan, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ status: plan.status, pages: plan.pages.length, checksum: plan.checksum }));
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });

import { writeFileSync, realpathSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  inspectGraphArtifacts, readOwnershipIndex, readStatus, readTrackedInventory, searchDailySources,
} from './lib/graphify-daily-discovery-v1.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const help = `Daily Graphify discovery (local, read-only; JSON to stdout)
  node scripts/atlas/graphify-daily-discovery-v1.mjs status [--valkey]
    status reads the last lifecycle receipt, the newest admission audit, host RAM/VRAM and (with --valkey) read-only
    SCAN counts of centroid/bitfrost/gpu/ace keys. It starts nothing and writes nothing.
  node scripts/atlas/graphify-daily-discovery-v1.mjs cpu-maintenance
    runs bounded local inventory/hash checks; external sync and graph/GPU projection remain explicitly deferred or blocked.
  node scripts/atlas/graphify-daily-discovery-v1.mjs [inspect] [--sizes] [--hash-graphs]
  node scripts/atlas/graphify-daily-discovery-v1.mjs search --query ContextManifest [--limit 20] [--include-untracked]
    [--owner parent-atlas-retrieval-lineage-dag-convergence]
    [--receipt docs/reports/example.json]
  Optional: --output docs/reports/<new-name>.json (exclusive local report creation)
  inspect counts tracked paths; --sizes measures file metadata; --hash-graphs streams graphs <=64 MiB.
  search reads the existing ownership registry and bounded rg source matches.
  No daily refresh, service access, model import, GPU job, or task-state update is invoked.`;

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help')) { console.log(help); return; }
  const mode = args[0] && !args[0].startsWith('--') ? args.shift() : 'inspect';
  if (!['inspect', 'search', 'status', 'cpu-maintenance'].includes(mode)) throw new Error('MODE_MUST_BE_INSPECT_SEARCH_OR_STATUS');
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (flag === '--valkey') {
      if (mode !== 'status' || options.valkey) throw new Error('INVALID_STATUS_OPTION');
      options.valkey = true;
    } else if (flag === '--include-untracked') {
      if (mode !== 'search' || options.includeUntracked) throw new Error('INVALID_SEARCH_OPTION');
      options.includeUntracked = true;
    } else if (flag === '--hash-graphs' || flag === '--sizes') {
      const key = flag === '--sizes' ? 'measureSizes' : 'hashGraphs';
      if (mode !== 'inspect' || options[key]) throw new Error('INVALID_INSPECT_OPTION');
      options[key] = true;
    } else if (['--query', '--limit', '--owner', '--receipt', '--output'].includes(flag)) {
      const key = flag.slice(2);
      if (options[key] !== undefined || args[index + 1] === undefined) throw new Error('DUPLICATE_OR_MISSING_OPTION');
      options[key] = args[++index];
    } else throw new Error(`UNKNOWN_OPTION: ${flag}`);
  }
  if (mode === 'inspect' && ['query', 'limit', 'owner', 'receipt'].some((key) => key in options)) {
    throw new Error('SEARCH_OPTIONS_REQUIRE_SEARCH_MODE');
  }
  let body;
  if (mode === 'cpu-maintenance') {
    if (Object.keys(options).length) throw new Error('CPU_MAINTENANCE_TAKES_NO_OPTIONS');
    const digest = (value) => createHash('sha256').update(value).digest('hex');
    const stages = [];
    const record = (stage, status, details = {}) => stages.push({ stage, status, ...details });

    try {
      const command = process.platform === 'win32' ? 'cmd.exe' : 'openspec';
      const args = process.platform === 'win32' ? ['/d', '/s', '/c', 'openspec list --json'] : ['list', '--json'];
      const raw = execFileSync(command, args, { cwd: root, encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024 });
      const inventory = JSON.parse(raw);
      const changes = Array.isArray(inventory) ? inventory : (inventory.changes ?? inventory.items ?? []);
      record('openspec_inventory', 'COMPLETED', { observedItems: changes.length, outputSha256: digest(raw) });
    } catch (error) {
      record('openspec_inventory', 'BLOCKED', { reason: `OPENSPEC_INVENTORY_FAILED:${error.status ?? error.code ?? 'unknown'}` });
    }

    try {
      const manifestBytes = readFileSync(path.join(root, 'docs/.okf/dev/manifest.json'));
      const manifest = JSON.parse(manifestBytes.toString('utf8'));
      const sources = Array.isArray(manifest.sources) ? manifest.sources : [];
      const ids = sources.map((source) => source.source_id).filter((id) => typeof id === 'string');
      const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index);
      record('documentation_manifest', duplicateIds.length ? 'BLOCKED' : 'COMPLETED', {
        sourceCount: sources.length, uniqueSourceIds: new Set(ids).size, duplicateSourceIds: [...new Set(duplicateIds)],
        manifestSha256: digest(manifestBytes),
      });
    } catch (error) {
      record('documentation_manifest', 'BLOCKED', { reason: `MANIFEST_VALIDATION_FAILED:${error.code ?? error.name}` });
    }

    try {
      const ontologyPath = path.join(root, '.okf/ontologies/atlas-domain-and-language-terms-v1.obo');
      const ontologyBytes = readFileSync(ontologyPath);
      const terms = [...ontologyBytes.toString('utf8').matchAll(/^id:\s+(\S+)/gm)].map((match) => match[1]);
      record('obo_catalog', 'COMPLETED', { termCount: terms.length, uniqueTermCount: new Set(terms).size, ontologySha256: digest(ontologyBytes) });
    } catch (error) {
      record('obo_catalog', 'BLOCKED', { reason: `ONTOLOGY_CATALOG_FAILED:${error.code ?? error.name}` });
    }

    const status = readStatus(root, {});
    record('workspace_projection_admission', status.recommendationReady ? 'COMPLETED' : 'BLOCKED_SOURCE_AUTHORITY', {
      recommendationReady: status.recommendationReady,
      workspaceRevision: status.workspaceRevision ?? status.workspace?.workspaceRevision ?? status.lifecycle?.workspaceRevision ?? null,
      admissionVerdict: status.admission?.overallVerdict ?? null,
      blockers: status.recommendationBlockers ?? [],
    });
    record('kanban_synchronization', 'DEFERRED_AUTHORIZATION', { writesPerformed: false });
    record('graph_pagerank', 'BLOCKED_SOURCE_AUTHORITY', { executed: false, reason: 'No current admitted graph snapshot was established.' });
    record('gpu_projection', 'DEFERRED_GPU', { executed: false });
    const completed = stages.every((item) => item.status === 'COMPLETED');
    const report = {
      schema: 'atlas.graphify.cpu-maintenance.v1', observedAt: new Date().toISOString(), mode,
      status: completed ? 'CPU_MAINTENANCE_COMPLETED' : 'CPU_MAINTENANCE_PARTIAL', fullDailyRunCompleted: false,
      stages, canonicalAuthority: false, sourceWritesPerformed: false, datastoreWritesPerformed: false,
      gpuExecutionPerformed: false, taskStateChanged: false, productionAdmission: false,
    };
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }
  if (mode === 'status') {
    const status = readStatus(root, options);
    const report = {
      schema: 'atlas.graphify-daily-status.v1', observedAt: new Date().toISOString(), mode: 'status',
      status: status.recommendationReady ? 'READY' : 'BLOCKED', canonicalAuthority: false,
      sourceWritesPerformed: false, datastoreWritesPerformed: false, localArtifactWritesPerformed: false,
      promotionAuthorized: false, ...status,
    };
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }
  if (mode === 'inspect') {
    const { trackedPaths, summary } = readTrackedInventory(root, options);
    body = { inventory: summary, ownership: readOwnershipIndex(root),
      graphs: await inspectGraphArtifacts(root, trackedPaths, options) };
  } else {
    const search = await searchDailySources(root, {
      ...options, limit: options.limit === undefined ? 20 : Number(options.limit),
    });
    body = { ownership: readOwnershipIndex(root, options.query, 20), search };
  }
  const report = {
    schema: 'atlas.graphify-daily-discovery.v1', observedAt: new Date().toISOString(), mode,
    status: body.search?.status === 'SEARCH_FAILED' ? 'SEARCH_FAILED' : 'DIAGNOSTIC_COMPLETE',
    canonicalAuthority: false, sourceWritesPerformed: false, datastoreWritesPerformed: false,
    localArtifactWritesPerformed: Boolean(options.output), promotionAuthorized: false, ...body,
  };
  const json = `${JSON.stringify(report, null, 2)}\n`;
  if (options.output) {
    if (!/^docs\/reports\/[a-zA-Z0-9][a-zA-Z0-9._-]*\.json$/.test(options.output)) {
      throw new Error('OUTPUT_MUST_BE_NEW_REPORT_JSON');
    }
    const parent = realpathSync(path.join(root, 'docs/reports'));
    const relative = path.relative(realpathSync(root), parent);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('OUTPUT_OUTSIDE_WORKSPACE');
    writeFileSync(path.join(parent, path.basename(options.output)), json, { encoding: 'utf8', flag: 'wx' });
  }
  process.stdout.write(json);
  if (report.status === 'SEARCH_FAILED') process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(`${JSON.stringify({ status: 'DISCOVERY_FAILED', error: error.message })}\n`);
  process.exitCode = 1;
});

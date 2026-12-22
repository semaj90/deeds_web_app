import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const sha = b => createHash('sha256').update(b).digest('hex');
const packageRoot = 'packages/atlas-orchestrator';
const manifest = JSON.parse(readFileSync(packageRoot + '/package.json', 'utf8'));
const names = ['@mastra/core', '@langchain/langgraph', 'langchain', 'deepagents'];
const packages = names.map(name => {
  const path = packageRoot + '/node_modules/' + name + '/package.json';
  return { name, declared: manifest.dependencies?.[name] ?? null,
    installed: existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).version : null };
});
const paths = [
  packageRoot + '/src/tools/verified-context-tool.ts',
  packageRoot + '/src/models/prompt-plan-agent.ts',
  'sveltekit-frontend/src/lib/server/atlas/atlas-mastra-adapter.ts',
  'sveltekit-frontend/src/lib/server/atlas/workspace/lineage-review-graph-v1.ts',
  'scripts/atlas/okf-openwiki-deep-agent-probe-v1.mjs',
];
const report = { schema: 'atlas.wave35.agent-framework-owners.v1', packages,
  owners: paths.map(path => ({ path, sha256: sha(readFileSync(path)) })),
  note: 'Installed package versions and source presence only. Live MCP and authorized dispatch require separate proof.',
  productionAdmission: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-agent-framework-owners-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(packages));

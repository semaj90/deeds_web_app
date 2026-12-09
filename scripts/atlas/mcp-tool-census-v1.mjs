#!/usr/bin/env node
// Read-only MCP tool census + embeddinggemma:latest reference audit.
//
// Scans source only. Never imports, starts or calls any server, and writes nothing except a
// NEW receipt file at --output (refuses to overwrite an existing file).
//
// Usage (from repo root):
//   node scripts/atlas/mcp-tool-census-v1.mjs --output docs/reports/mcp-tool-census-v1-<date>.json

import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';

const ROOT = process.cwd();
const MCP_DIRS = ['sveltekit-frontend/src/mcp', 'sveltekit-frontend/src/lib/server/mcp'];
const AUDIT_DIRS = ['sveltekit-frontend/src', 'packages/parent-atlas/src', 'packages/atlas-core/src', 'scripts/atlas'];
const SKIP = /node_modules|[\\/]dist[\\/]|\.svelte-kit|[\\/]build[\\/]/;
const EXT = /\.(ts|mts|mjs|js|svelte)$/;

const outIdx = process.argv.indexOf('--output');
const OUTPUT = outIdx >= 0 ? process.argv[outIdx + 1] : null;
if (!OUTPUT) {
  console.error('--output <new file path> is required');
  process.exit(2);
}
if (existsSync(OUTPUT)) {
  console.error(`refusing to overwrite existing file: ${OUTPUT}`);
  process.exit(2);
}

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (SKIP.test(p)) continue;
    const st = statSync(p);
    if (st.isDirectory()) yield* walk(p);
    else if (EXT.test(name)) yield p;
  }
}

const rel = (p) => relative(ROOT, p).split(sep).join('/');
const sha = (s) => createHash('sha256').update(s).digest('hex');

// 1. Declared tool names: server.registerTool('name', ...) with the name on the same or next line.
const REGISTER = /registerTool\s*\(\s*['"`]([A-Za-z0-9_.\-]+)['"`]/g;
// 2. Tool-definition objects: name: 'dotted.or_snake_name' (used by registries and arrays).
const DEF_NAME = /\bname:\s*['"`]([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)['"`]/g;

const declared = new Map(); // name -> [{file,line,pattern}]
const addDecl = (name, file, text, idx, pattern) => {
  const line = text.slice(0, idx).split('\n').length;
  if (!declared.has(name)) declared.set(name, []);
  declared.get(name).push({ file: rel(file), line, pattern });
};

for (const d of MCP_DIRS) {
  for (const file of walk(join(ROOT, d))) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(REGISTER)) addDecl(m[1], file, text, m.index, 'registerTool');
    if (!/\.spec\.|\.test\./.test(file)) {
      for (const m of text.matchAll(DEF_NAME)) addDecl(m[1], file, text, m.index, 'name-literal');
    }
  }
}

// 3. embeddinggemma:latest references across audit dirs, classified by path role.
const EG1 = /embeddinggemma:latest/g;
const egRefs = [];
for (const d of AUDIT_DIRS) {
  for (const file of walk(join(ROOT, d))) {
    const text = readFileSync(file, 'utf8');
    if (!text.includes('embeddinggemma:latest')) continue;
    const role = /\.(spec|test)\.|\.test\.mjs$/.test(file)
      ? 'TEST_FIXTURE'
      : /\/mcp\//.test(rel(file)) || /src\/mcp/.test(rel(file))
        ? 'MCP_RUNTIME'
        : 'OTHER';
    text.split('\n').forEach((ln, i) => {
      if (EG1.test(ln)) egRefs.push({ file: rel(file), line: i + 1, role, snippet: ln.trim().slice(0, 140) });
      EG1.lastIndex = 0;
    });
  }
}

const byName = [...declared.entries()].sort(([a], [b]) => a.localeCompare(b));
const duplicates = byName.filter(([, v]) => v.length > 1).map(([name, v]) => ({ name, count: v.length, locations: v }));
const roleCounts = egRefs.reduce((acc, r) => ((acc[r.role] = (acc[r.role] ?? 0) + 1), acc), {});

const receipt = {
  schema: 'atlas.mcp-tool-census.v1',
  generatedAt: new Date().toISOString(),
  readOnly: true,
  canonicalAuthority: false,
  scannedDirs: { mcp: MCP_DIRS, eg1Audit: AUDIT_DIRS },
  toolNames: {
    uniqueDeclaredNames: byName.length,
    duplicateNames: duplicates.length,
    byPattern: {
      registerTool: byName.filter(([, v]) => v.some((x) => x.pattern === 'registerTool')).length,
      nameLiteralOnly: byName.filter(([, v]) => v.every((x) => x.pattern === 'name-literal')).length,
    },
    names: byName.map(([name, v]) => ({ name, declarations: v.length, firstLocation: v[0] })),
    duplicates,
  },
  embeddinggemmaLatest: {
    totalRefs: egRefs.length,
    byRole: roleCounts,
    refs: egRefs,
    policy: 'CLASSIFY_ONLY: do not remove until the Ollama EG1 -> EG2 cutover gates pass (CLAUDE.md, Ollama Phase-Out).',
  },
  limits: [
    'Static source scan; does not prove which tools the running :8788 process exposes.',
    'name-literal pattern can match non-tool objects with dotted names; treat it as candidates.',
    'Does not classify tools; classification is a separate, reviewed step.',
  ],
};
receipt.integrity = { bodySha256: sha(JSON.stringify({ ...receipt, integrity: undefined })) };

writeFileSync(OUTPUT, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({
  output: OUTPUT,
  uniqueDeclaredNames: receipt.toolNames.uniqueDeclaredNames,
  duplicateNames: receipt.toolNames.duplicateNames,
  registerTool: receipt.toolNames.byPattern.registerTool,
  embeddinggemmaLatestRefs: receipt.embeddinggemmaLatest.totalRefs,
  byRole: roleCounts,
}, null, 2));

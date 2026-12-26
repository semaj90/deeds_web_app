#!/usr/bin/env node
// Read-only inventory of script files sitting directly in .tmp/, .tmp/atlas/ and .tmp/review/.
// Groups and similarities are filename/text heuristics, not proof of what a script does.
// Never executes, moves or deletes an inventoried file. The only write is the optional --out file.

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCAN_DIRS = ['.tmp', '.tmp/atlas', '.tmp/review'];
const EXTENSIONS = /\.(py|mjs|mts|cjs|ps1)$/i; // .sql, .ts and .js are excluded
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const SIMILARITY_FLOOR = 0.5;
const GENERIC_TOKENS = new Set(['v1', 'v2', 'v3', 'py', 'mjs', 'mts', 'cjs', 'ps1', 'atlas', 'tmp', 'the', 'a']);
const VERB_GROUPS = {
  'check': ['audit', 'verify', 'check', 'inspect', 'probe', 'census', 'diag', 'query', 'count', 'read', 'list', 'find', 'show'],
  'build output': ['build', 'generate', 'gen', 'make', 'export', 'prepare', 'summarize', 'report', 'create', 'compile'],
  'edit files': ['fix', 'patch', 'update', 'add', 'rename', 'edit', 'apply', 'replace', 'refactor', 'rewrite', 'move'],
  'trial': ['test', 'smoke', 'bench', 'benchmark', 'prove'],
  'run or ingest': ['run', 'ingest', 'load', 'backfill', 'seed', 'embed', 'index', 'project', 'start', 'launch'],
};
const GROUP_BY_VERB = new Map(
  Object.entries(VERB_GROUPS).flatMap(([group, verbs]) => verbs.map((verb) => [verb, group])),
);
const WRITE_LIKE = /\b(INSERT INTO|UPDATE [a-z_]+ SET|DELETE FROM|ALTER TABLE|DROP TABLE|CREATE TABLE|\.upsert\(|writeFileSync|write_text|Set-Content|Out-File)/i;

function tokens(name) {
  return new Set(
    name.toLowerCase().split(/[-_.]+/).filter((t) => t && !GENERIC_TOKENS.has(t) && !/^\d+$/.test(t)),
  );
}

function groupOf(name) {
  const first = name.toLowerCase().replace(/^[_.]+/, '').split(/[-_.]/)[0];
  return GROUP_BY_VERB.get(first) ?? 'other';
}

// Names of regular (non-symlink) files directly in a real directory; [] when it is missing.
async function listFiles(dir) {
  try {
    if (!(await lstat(dir)).isDirectory()) return [];
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isFile()).map((e) => e.name);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return [];
    throw error;
  }
}

// Hashes the whole file as a stream; keeps at most MAX_TEXT_BYTES for the text heuristic.
async function inspect(path) {
  const hash = createHash('sha256');
  const head = [];
  let kept = 0;
  let size = 0;
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
    size += chunk.length;
    if (kept < MAX_TEXT_BYTES) {
      const part = chunk.subarray(0, MAX_TEXT_BYTES - kept);
      head.push(part);
      kept += part.length;
    }
  }
  return {
    sha256: hash.digest('hex'),
    writeLike: WRITE_LIKE.test(Buffer.concat(head).toString('utf8')),
    partial: size > kept,
  };
}

// Case-insensitive order, so the first of several equally similar names matches NTFS listing order.
const byUpperName = (a, b) => (a.toUpperCase() < b.toUpperCase() ? -1 : a.toUpperCase() > b.toUpperCase() ? 1 : 0);

export async function buildTmpScriptInventory({ repoRoot, sampleLimit = 10 } = {}) {
  if (!Number.isInteger(sampleLimit) || sampleLimit < 0) {
    throw new TypeError('sampleLimit must be a non-negative integer');
  }
  const root = resolve(repoRoot ?? join(import.meta.dirname, '..', '..'));

  const reference = (await listFiles(join(root, 'scripts', 'atlas')))
    .filter((name) => !name.startsWith('.') && !name.includes('.test.'))
    .sort(byUpperName)
    .map((name) => ({ name, tokens: tokens(name) }));

  const similarTo = (name) => {
    const own = tokens(name);
    let best = 0;
    let match = null;
    for (const candidate of reference) {
      let shared = 0;
      for (const token of own) if (candidate.tokens.has(token)) shared += 1;
      const union = own.size + candidate.tokens.size - shared;
      const score = union ? shared / union : 0;
      if (score > best) {
        best = score;
        match = candidate.name;
      }
    }
    return best >= SIMILARITY_FLOOR ? `scripts/atlas/${match}` : null;
  };

  const groups = new Map();
  const hashes = new Map();
  const similar = [];
  let total = 0;
  let writeLikeTotal = 0;
  let truncated = false;

  // .tmp itself must be a real directory, otherwise its subdirectories would be reached through a link.
  const tmpIsReal = await lstat(join(root, '.tmp')).then((s) => s.isDirectory(), () => false);
  for (const dir of tmpIsReal ? SCAN_DIRS : []) {
    const names = (await listFiles(join(root, dir))).filter((name) => EXTENSIONS.test(name)).sort();
    for (const name of names) {
      const file = `${dir}/${name}`;
      const info = await inspect(join(root, dir, name));
      const match = similarTo(name);
      const group = groupOf(name);
      const row = groups.get(group) ?? { group, files: 0, similarName: 0, writeLike: 0 };
      groups.set(group, row);
      total += 1;
      row.files += 1;
      if (match) {
        row.similarName += 1;
        similar.push({ file, similarTo: match });
      }
      if (info.writeLike) {
        row.writeLike += 1;
        writeLikeTotal += 1;
      }
      if (info.partial) truncated = true;
      if (!hashes.has(info.sha256)) hashes.set(info.sha256, []);
      hashes.get(info.sha256).push(file);
    }
  }

  const allSets = [...hashes].filter(([, files]) => files.length > 1);
  if (
    similar.length > sampleLimit ||
    allSets.length > sampleLimit ||
    allSets.some(([, files]) => files.length > sampleLimit)
  ) {
    truncated = true;
  }

  return {
    schema: 'atlas.tmp-script-inventory.v1',
    total,
    groups: [...groups.values()].sort((a, b) => b.files - a.files || a.group.localeCompare(b.group)),
    similarNameTotal: similar.length,
    similarNameSamples: similar.slice(0, sampleLimit),
    writeLikeTotal,
    duplicateSets: allSets
      .slice(0, sampleLimit)
      .map(([sha256, files]) => ({ sha256, files: files.slice(0, sampleLimit) })),
    truncated,
    heuristicsOnly: true,
    readOnly: true,
    writesPerformed: false,
    canonicalAuthority: false,
  };
}

async function main(argv) {
  let out = null;
  if (argv.length === 2 && argv[0] === '--out' && argv[1]) out = argv[1];
  else if (argv.length !== 0) throw new Error('usage: audit-tmp-script-inventory-v1.mjs [--out <path>]');
  const json = `${JSON.stringify(await buildTmpScriptInventory(), null, 2)}\n`;
  process.stdout.write(json);
  if (out) await writeFile(out, json, { flag: 'wx' });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}

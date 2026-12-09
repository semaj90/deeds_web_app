import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function readSubmodulePaths(cwd) {
  if (!cwd) return [];
  const gitmodulesPath = path.join(cwd, '.gitmodules');
  if (!fs.existsSync(gitmodulesPath)) return [];
  const content = fs.readFileSync(gitmodulesPath, 'utf8');
  const results = [];
  for (const line of content.split(/\r?\n/)) {
    const match = /^\s*path\s*=\s*(.+?)\s*$/.exec(line);
    if (match) {
      results.push(match[1].replaceAll('\\', '/').replace(/\/+$/, ''));
    }
  }
  return results.sort((a, b) => b.length - a.length);
}

function runCheckIgnoreBatches(run, paths, cwd, batchSize, maxBuffer, ignoredSet, prefix = '') {
  for (let i = 0; i < paths.length; i += batchSize) {
    const batch = paths.slice(i, i + batchSize);
    const result = run('git', ['check-ignore', '-z', '--stdin'], {
      cwd,
      input: `${batch.join('\0')}\0`,
      encoding: 'utf8',
      maxBuffer,
    });

    if (result.error || (result.status !== 0 && result.status !== 1)) {
      throw new Error(`GIT_IGNORE_QUERY_FAILED:${result.error?.message ?? result.status}:${result.stderr ?? ''}`);
    }

    for (const ignoredPath of String(result.stdout ?? '').split('\0').filter(Boolean)) {
      ignoredSet.add(prefix ? `${prefix}/${ignoredPath}` : ignoredPath);
    }
  }
}

export function filterGitIgnoredFiles(relativePaths, options = {}) {
  const paths = relativePaths.map((value) => String(value).replaceAll('\\', '/')).filter(Boolean);
  if (paths.length === 0) return { included: [], ignored: [] };

  const run = options.spawnSync ?? spawnSync;
  const batchSize = options.batchSize ?? 500;
  const maxBuffer = options.maxBuffer ?? 16 * 1024 * 1024;
  const ignoredSet = new Set();

  const submodules = options.skipSubmoduleLookup ? [] : readSubmodulePaths(options.cwd);
  const rootPaths = [];
  const bySubmodule = new Map();

  for (const filePath of paths) {
    const sub = submodules.find((s) => filePath === s || filePath.startsWith(`${s}/`));
    if (sub) {
      if (!bySubmodule.has(sub)) bySubmodule.set(sub, []);
      bySubmodule.get(sub).push(filePath.slice(sub.length + 1));
    } else {
      rootPaths.push(filePath);
    }
  }

  if (rootPaths.length > 0) {
    runCheckIgnoreBatches(run, rootPaths, options.cwd, batchSize, maxBuffer, ignoredSet);
  }

  for (const [sub, subPaths] of bySubmodule.entries()) {
    const subCwd = path.join(options.cwd, sub);
    if (fs.existsSync(path.join(subCwd, '.git'))) {
      runCheckIgnoreBatches(run, subPaths.filter(Boolean), subCwd, batchSize, maxBuffer, ignoredSet, sub);
    }
  }

  return {
    included: paths.filter((filePath) => !ignoredSet.has(filePath)),
    ignored: paths.filter((filePath) => ignoredSet.has(filePath)),
  };
}

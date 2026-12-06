import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { createEvidence } from '../schemas/evidence.js';
import { buildToolResponse, type McpToolResponse } from '../schemas/tool-results.js';

export interface ScopedSearchInput {
  runId: string;
  workspaceRoot: string;
  scopeDir: string;
  query: string;
  maxMatches?: number;
}

export interface ScopedSearchMatch {
  file: string;
  line: number;
  preview: string;
}

export interface ScopedSearchResult {
  scopeDir: string;
  query: string;
  matches: ScopedSearchMatch[];
  truncated: boolean;
}

const FORBIDDEN_UNBOUNDED_SCOPES = new Set(['', '.', '/', '\\']);

export function scopedSearch(input: ScopedSearchInput): McpToolResponse<ScopedSearchResult> {
  const normalizedScope = input.scopeDir.trim();
  if (FORBIDDEN_UNBOUNDED_SCOPES.has(normalizedScope)) {
    const evidence = createEvidence({
      runId: input.runId,
      toolName: 'atlas_scoped_search',
      targetPath: input.scopeDir,
      verified: false,
      failureState: 'SEARCH_SCOPE_INVALID',
      stderrExcerpt: 'Unbounded repository-wide search is forbidden. Provide a narrow scopeDir.',
    });
    return buildToolResponse(
      false,
      { scopeDir: input.scopeDir, query: input.query, matches: [], truncated: false },
      evidence,
      true
    );
  }

  const root = resolve(input.workspaceRoot);
  const targetDir = resolve(root, normalizedScope);
  const rel = relative(root, targetDir);

  if (rel.startsWith('..') || !existsSync(targetDir)) {
    const evidence = createEvidence({
      runId: input.runId,
      toolName: 'atlas_scoped_search',
      targetPath: input.scopeDir,
      verified: false,
      failureState: 'SEARCH_SCOPE_INVALID',
      stderrExcerpt: `Scope directory does not exist or escapes workspace: ${input.scopeDir}`,
    });
    return buildToolResponse(
      false,
      { scopeDir: input.scopeDir, query: input.query, matches: [], truncated: false },
      evidence,
      true
    );
  }

  const maxMatches = Math.min(input.maxMatches ?? 25, 50);
  const matches: ScopedSearchMatch[] = [];
  let truncated = false;

  const walk = (dir: string): void => {
    if (truncated) return;
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules' || entry === '.git' || entry === 'dist') continue;
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full);
      } else if (st.isFile() && st.size <= 512_000) {
        const content = readFileSync(full, 'utf8');
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].includes(input.query)) {
            matches.push({
              file: relative(root, full).replace(/\\/g, '/'),
              line: i + 1,
              preview: lines[i].trim().slice(0, 200),
            });
            if (matches.length >= maxMatches) {
              truncated = true;
              return;
            }
          }
        }
      }
    }
  };

  if (statSync(targetDir).isFile()) {
    const content = readFileSync(targetDir, 'utf8');
    content.split(/\r?\n/).forEach((lineText, idx) => {
      if (!truncated && lineText.includes(input.query)) {
        matches.push({
          file: relative(root, targetDir).replace(/\\/g, '/'),
          line: idx + 1,
          preview: lineText.trim().slice(0, 200),
        });
        if (matches.length >= maxMatches) truncated = true;
      }
    });
  } else {
    walk(targetDir);
  }

  const evidence = createEvidence({
    runId: input.runId,
    toolName: 'atlas_scoped_search',
    targetPath: input.scopeDir,
    verified: true,
    metadata: { match_count: matches.length, truncated },
  });

  return buildToolResponse(
    true,
    { scopeDir: input.scopeDir, query: input.query, matches, truncated },
    evidence,
    false
  );
}

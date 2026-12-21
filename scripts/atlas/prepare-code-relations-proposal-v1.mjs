#!/usr/bin/env node
/**
 * Read-only code_relations_v1 cohort proposal builder from fresh :8095 Tree-sitter AST output.
 *
 * Reuses `scripts/atlas/lib/filter-raw-calls-v1.mjs` (`filterAstGraphCallsV1`),
 * verifies every file's live disk SHA-256 matches the AST node's `sourceHash`,
 * maps edges strictly to the live `public.code_relations_v1` column contract,
 * and NEVER executes any database write.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT } from './connection-config.mjs';
import { filterAstGraphCallsV1 } from './lib/filter-raw-calls-v1.mjs';

const DEFAULT_INPUT = path.join(REPO_ROOT, '.tmp', 'atlas', 'ast-graph-8095.json');
const DEFAULT_OUTPUT = path.join(REPO_ROOT, '.tmp', 'review', 'code-relations-proposal-8095-20261220.json');

const sha256Hex = (buf) => createHash('sha256').update(buf).digest('hex');

const IMPORT_SPEC_RE = /from\s+['"]([^'"]+)['"]/;
const NAMED_IMPORT_RE = /import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]/;
const DEFAULT_IMPORT_RE = /import\s+([A-Za-z_][A-Za-z0-9_]*)\s+from\s+['"]([^'"]+)['"]/;

function parseImportBindings(statement) {
  const bindings = [];
  const named = statement.match(NAMED_IMPORT_RE);
  if (named) {
    const spec = named[2];
    for (const part of named[1].split(',')) {
      const cleaned = part.replace(/^\s*type\s+/, '').trim();
      if (!cleaned) continue;
      const [exportedRaw, localRaw] = cleaned.split(/\s+as\s+/);
      const exportedName = exportedRaw?.trim();
      const localName = (localRaw ?? exportedRaw)?.trim();
      if (exportedName && localName) bindings.push({ localName, exportedName, specifier: spec });
    }
    return bindings;
  }
  const def = statement.match(DEFAULT_IMPORT_RE);
  if (def && def[1] && def[2]) {
    bindings.push({ localName: def[1], exportedName: 'default', specifier: def[2] });
  }
  return bindings;
}

function resolveImportPath(sourceFile, specifier, knownFiles) {
  let candidateBase = null;
  if (specifier.startsWith('$lib/')) {
    candidateBase = `sveltekit-frontend/src/lib/${specifier.slice(5)}`;
  } else if (specifier.startsWith('./') || specifier.startsWith('../')) {
    candidateBase = path.posix.normalize(path.posix.join(path.posix.dirname(sourceFile), specifier));
  } else {
    return null;
  }
  const attempts = [candidateBase];
  if (candidateBase.endsWith('.js')) attempts.push(candidateBase.slice(0, -3) + '.ts');
  else if (!/\.[a-z]+$/i.test(candidateBase)) attempts.push(`${candidateBase}.ts`, `${candidateBase}/index.ts`);
  for (const a of attempts) {
    if (knownFiles.has(a)) return a;
  }
  return attempts[attempts.length - 1] ?? candidateBase;
}

export function buildCodeRelationsProposalV1(graph, options = {}) {
  const verifyFileHash = options.verifyFileHash ?? (() => ({ matched: null, actualSha256: null }));
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const edges = Array.isArray(graph?.edges) ? graph.edges : [];

  // Map file -> recorded sourceHash (first non-empty; mark ambiguous if conflicting)
  const fileHashes = new Map();
  const ambiguousFiles = new Set();
  const sameFileDefines = new Map();
  for (const node of nodes) {
    if (!node?.file) continue;
    if (typeof node.name === 'string' && node.name.trim()) {
      if (!sameFileDefines.has(node.file)) sameFileDefines.set(node.file, new Set());
      sameFileDefines.get(node.file).add(node.name.trim());
    }
    if (!node?.sourceHash) continue;
    if (fileHashes.has(node.file) && fileHashes.get(node.file) !== node.sourceHash) {
      ambiguousFiles.add(node.file);
    } else {
      fileHashes.set(node.file, node.sourceHash);
    }
  }

  const exportsByFile = new Map();
  const importsByFile = new Map();
  for (const edge of edges) {
    if (!edge?.file || typeof edge.targetNode !== 'string') continue;
    if (edge.type === 'EXPORTS' && edge.targetNode.trim()) {
      if (!exportsByFile.has(edge.file)) exportsByFile.set(edge.file, new Set());
      exportsByFile.get(edge.file).add(edge.targetNode.trim());
    } else if (edge.type === 'IMPORTS') {
      const bindings = parseImportBindings(edge.targetNode);
      if (bindings.length > 0) {
        if (!importsByFile.has(edge.file)) importsByFile.set(edge.file, new Map());
        const fileMap = importsByFile.get(edge.file);
        for (const b of bindings) fileMap.set(b.localName, b);
      }
    }
  }

  const diskStatus = new Map();
  const staleFiles = [];
  for (const [file, recordedHash] of fileHashes.entries()) {
    if (ambiguousFiles.has(file)) {
      diskStatus.set(file, { status: 'AMBIGUOUS_SOURCE_HASH', recordedHash, actualSha256: null });
      staleFiles.push(file);
      continue;
    }
    const verified = verifyFileHash(file, recordedHash);
    if (verified.matched === true) {
      diskStatus.set(file, { status: 'MATCHED', recordedHash, actualSha256: verified.actualSha256 });
    } else {
      diskStatus.set(file, {
        status: verified.matched === false ? 'STALE_SOURCE_HASH' : 'UNVERIFIED',
        recordedHash,
        actualSha256: verified.actualSha256,
      });
      if (verified.matched === false) staleFiles.push(file);
    }
  }

  const knownFiles = new Set(fileHashes.keys());
  const filteredCalls = filterAstGraphCallsV1(graph);
  const candidateRows = [];
  const seenKeys = new Set();
  let droppedStale = 0;
  let droppedInvalid = 0;
  let droppedDuplicates = 0;
  const resolutionCounts = {
    SAME_FILE_DEFINE: 0,
    CROSS_FILE_IMPORT_EXPORT: 0,
    IMPORT_TARGET_OUTSIDE_COHORT: 0,
    UNRESOLVED: 0,
  };

  const pushRow = (edge, relationType, targetFile, targetSymbol, weight, resolution = null) => {
    const sourceFile = typeof edge?.file === 'string' ? edge.file.trim() : '';
    if (!sourceFile || (!targetFile && !targetSymbol)) {
      droppedInvalid += 1;
      return;
    }
    const disk = diskStatus.get(sourceFile);
    if (disk && (disk.status === 'STALE_SOURCE_HASH' || disk.status === 'AMBIGUOUS_SOURCE_HASH')) {
      droppedStale += 1;
      return;
    }
    const dedupeKey = `${sourceFile}|${targetFile ?? ''}|${targetSymbol ?? ''}|${relationType}`;
    if (seenKeys.has(dedupeKey)) {
      droppedDuplicates += 1;
      return;
    }
    seenKeys.add(dedupeKey);
    const resInfo = resolution ?? { symbolResolved: false, resolutionKind: 'NOT_APPLICABLE' };
    candidateRows.push({
      source_file: sourceFile,
      target_file: targetFile ?? null,
      source_symbol: typeof edge.sourceNode === 'string' ? edge.sourceNode : null,
      target_symbol: targetSymbol ?? null,
      relation_type: relationType,
      source_kind: 'tree_sitter_8095_proposal',
      weight,
      metadata: {
        proposalOnly: true,
        symbolResolved: resInfo.symbolResolved,
        resolutionKind: resInfo.resolutionKind,
        edgeKey: edge.edgeKey ?? null,
        startLine: Number.isInteger(edge.startLine) ? edge.startLine : null,
        startCol: Number.isInteger(edge.startCol) ? edge.startCol : null,
        sourceHash: disk?.recordedHash ?? null,
        diskSha256Status: disk?.status ?? 'UNKNOWN',
        generator: graph?.generator ?? null,
      },
    });
  };

  for (const edge of filteredCalls.keptCalls) {
    const sym = edge.targetNode?.trim() || null;
    let targetFile = null;
    let resInfo = { symbolResolved: false, resolutionKind: 'UNRESOLVED' };
    if (sym && edge.file) {
      const localDefs = sameFileDefines.get(edge.file);
      const localImports = importsByFile.get(edge.file);
      if (localDefs?.has(sym)) {
        targetFile = edge.file;
        resInfo = { symbolResolved: true, resolutionKind: 'SAME_FILE_DEFINE' };
      } else if (localImports?.has(sym)) {
        const imp = localImports.get(sym);
        const resolved = resolveImportPath(edge.file, imp.specifier, knownFiles);
        targetFile = resolved;
        const targetDisk = resolved ? diskStatus.get(resolved) : null;
        if (
          resolved
          && targetDisk?.status === 'MATCHED'
          && exportsByFile.get(resolved)?.has(imp.exportedName)
        ) {
          resInfo = { symbolResolved: true, resolutionKind: 'CROSS_FILE_IMPORT_EXPORT' };
        } else {
          resInfo = { symbolResolved: false, resolutionKind: 'IMPORT_TARGET_OUTSIDE_COHORT' };
        }
      }
    }
    resolutionCounts[resInfo.resolutionKind] += 1;
    pushRow(edge, 'CALLS', targetFile, sym, 1.0, resInfo);
  }

  for (const edge of edges) {
    if (edge?.type === 'IMPORTS' && typeof edge.targetNode === 'string') {
      const m = edge.targetNode.match(IMPORT_SPEC_RE);
      if (m && m[1]) {
        const resolved = resolveImportPath(edge.file, m[1], knownFiles);
        pushRow(edge, 'IMPORTS', resolved ?? m[1], null, 1.0);
      }
    } else if (edge?.type === 'DEFINES' && typeof edge.targetNode === 'string' && edge.targetNode.trim()) {
      pushRow(edge, 'DEFINES', edge.file ?? null, edge.targetNode.trim(), 0.8);
    } else if (edge?.type === 'EXPORTS' && typeof edge.targetNode === 'string' && edge.targetNode.trim()) {
      pushRow(edge, 'EXPORTS', edge.file ?? null, edge.targetNode.trim(), 0.8);
    }
  }

  const byRelation = {};
  for (const row of candidateRows) {
    byRelation[row.relation_type] = (byRelation[row.relation_type] ?? 0) + 1;
  }

  return {
    schema: 'atlas.code-relations-proposal.v1',
    status: staleFiles.length === 0 ? 'PROPOSAL_READY_FOR_REVIEW' : 'PROPOSAL_HAS_STALE_FILES',
    inputGenerator: graph?.generator ?? null,
    inputGeneratedAt: graph?.generatedAt ?? null,
    filesChecked: fileHashes.size,
    staleFiles: staleFiles.sort(),
    rawCallsCount: filteredCalls.rawCallsCount,
    filteredNoiseCallsCount: filteredCalls.filteredNoiseCount,
    keptCallsRawCount: filteredCalls.keptCallsCount,
    callResolutionCounts: resolutionCounts,
    droppedStale,
    droppedInvalid,
    droppedDuplicates,
    proposalRowCount: candidateRows.length,
    byRelation,
    rows: candidateRows,
    canonicalAuthority: false,
    writesPerformed: false,
    proposalOnly: true,
    note: 'Locally resolved CALLS match verified same-file DEFINES or cross-file IMPORT/EXPORT pairs inside the scanned cohort; full TypeScript/LSP resolution and explicit operator admission are still required before writing public.code_relations_v1.',
  };
}

function main() {
  const inputPath = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_INPUT;
  const outputPath = process.argv[3] ? path.resolve(process.argv[3]) : DEFAULT_OUTPUT;
  const graph = JSON.parse(fs.readFileSync(inputPath, 'utf8'));

  const proposal = buildCodeRelationsProposalV1(graph, {
    verifyFileHash: (relFile, recordedHash) => {
      const absPath = path.resolve(REPO_ROOT, relFile);
      if (!absPath.startsWith(REPO_ROOT + path.sep) || !fs.existsSync(absPath)) {
        return { matched: false, actualSha256: null };
      }
      const actualSha256 = sha256Hex(fs.readFileSync(absPath));
      return { matched: actualSha256 === recordedHash, actualSha256 };
    },
  });

  const payloadJson = JSON.stringify(proposal, null, 2);
  proposal.proposalSha256 = `sha256:${sha256Hex(payloadJson)}`;

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(proposal, null, 2) + '\n', 'utf8');

  console.log(JSON.stringify({
    outputPath,
    status: proposal.status,
    filesChecked: proposal.filesChecked,
    staleFilesCount: proposal.staleFiles.length,
    rawCallsCount: proposal.rawCallsCount,
    filteredNoiseCallsCount: proposal.filteredNoiseCallsCount,
    droppedStale: proposal.droppedStale,
    droppedDuplicates: proposal.droppedDuplicates,
    proposalRowCount: proposal.proposalRowCount,
    byRelation: proposal.byRelation,
    callResolutionCounts: proposal.callResolutionCounts,
    resolvedSample: proposal.rows.filter((r) => r.relation_type === 'CALLS' && r.metadata.symbolResolved).slice(0, 5),
    proposalSha256: proposal.proposalSha256,
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}

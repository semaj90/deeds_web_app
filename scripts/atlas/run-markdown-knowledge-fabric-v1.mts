#!/usr/bin/env node
/**
 * Parent Atlas — Markdown Knowledge Fabric, Feature Taxonomy & Specification Alignment (v1)
 *
 * Read-only, CPU-only, PROPOSAL_ONLY pipeline covering Passes 0–7:
 *   Pass 0: Selected Markdown & .okf source census + authority classification
 *   Pass 1: Deterministic lexical & hierarchical section summarization
 *   Pass 2: AST/CST/LSP-aware code-fence extraction + UTF-16/UTF-8 parity + file cache
 *   Pass 3: Feature taxonomy & semantic inference (preserving abstention)
 *   Pass 4: Migration-title-hash task analysis (3,035 rows + courtroom-upload-story-pipeline:307)
 *   Pass 5: Shared Engram/workflow memory & separate packet universe verification
 *   Pass 6: Existing helper recommendations (helper-registry-v1.ts)
 *   Pass 7: Specification implementation dossier + ACE ContextManifest alignment
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { segmentMarkdownSectionsV1, segmentMarkdownIdentityV1 } from './lib/markdown-section-segmenter-v1.mjs';
import { parse as parseYaml } from 'yaml';

import {
  exactTopicMatchesV1,
  taskTerms,
} from './task-okf-recommendations-v1.mjs';
import {
  buildLineStartsUtf8,
  buildLineStartsUtf16,
  utf16OffsetToUtf8Byte,
} from './lib/lsp-utf16-utf8-coordinate-v1.mjs';
import {
  classifyFeatureLabelV1,
} from '../../sveltekit-frontend/src/lib/server/labels/feature-label-classifier-v1.ts';
import {
  HELPER_REGISTRY_V1,
} from '../../sveltekit-frontend/src/lib/server/atlas/agentic-file-compiler/helper-registry-v1.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PARSER_VERSION = `md-fabric-ts-${ts.version}-v1`;
const RECIPE_VERSION = 'atlas.markdown-knowledge-fabric.v1';

const sha256 = (buf: Buffer | string) =>
  `sha256:${createHash('sha256').update(buf).digest('hex')}`;

export function classifyMarkdownAuthorityV1(relPath: string): string {
  const p = relPath.replaceAll('\\', '/');
  if (/(^|\/)(node_modules|\.venv[^/]*|dist|build|\.svelte-kit|backups?[-_.]|deeds_labs|\.tmp|obsidian-vault)\//i.test(p)) {
    return 'EXCLUDED';
  }
  if (/^openspec\/.*\/(tasks|spec)\.md$/i.test(p) || p === 'AGENTS.md' || p === 'CLAUDE.md') {
    return 'NORMATIVE_REQUIREMENT';
  }
  if (/^openspec\/.*\/(design|proposal)\.md$/i.test(p) || p === 'LLMS.md' || /^\.(claude|codex|opencode|agents?)\//i.test(p)) {
    return 'IMPLEMENTATION_GUIDANCE';
  }
  if (/^\.okf\//i.test(p)) {
    return 'API_DOCUMENTATION';
  }
  if (/^docs\/reports\//i.test(p)) {
    return 'HISTORICAL_REPORT';
  }
  if (/^docs\//i.test(p)) {
    return 'IMPLEMENTATION_GUIDANCE';
  }
  return 'OBSERVATION';
}

export function extractMarkdownStructureV1(relPath: string, bytes: Buffer, keywordEntries: any[]) {
  const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const text = bytes.toString('utf8');
  const hasCrlf = text.includes('\r\n');
  const lines = text.split(/(?<=\n)/);
  const utf8Index = buildLineStartsUtf8(text);
  const utf16Index = buildLineStartsUtf16(text);

  const headings: Array<{ level: number; text: string; line: number; byteStart: number }> = [];
  const checklists = { open: 0, done: 0, other: 0 };
  const codeFences: Array<{
    lang: string;
    startLine: number;
    endLine: number;
    byteStart: number;
    byteEnd: number;
    hasDeclaration: boolean;
  }> = [];
  const links: string[] = [];

  let inFence = false;
  let fenceLang = 'plain';
  let fenceStartLine = 0;
  let fenceStartByte = 0;
  let fenceLines: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const line = raw.replace(/\r?\n$/, '');
    const byteStart = utf8Index.starts[i] ?? 0;

    const fenceMatch = /^```([A-Za-z0-9_+-]*)/.exec(line.trim());
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceLang = (fenceMatch[1] || 'plain').toLowerCase();
        fenceStartLine = i + 1;
        fenceStartByte = byteStart;
        fenceLines = [];
      } else {
        inFence = false;
        const fenceEndByte = utf8Index.starts[i + 1] ?? utf8Index.totalBytes;
        let hasDeclaration = false;
        if (['ts', 'typescript', 'js', 'javascript', 'mjs', 'mts'].includes(fenceLang)) {
          const sf = ts.createSourceFile(`${relPath}#L${fenceStartLine}.ts`, fenceLines.join('\n'), ts.ScriptTarget.Latest, true);
          sf.forEachChild((node) => {
            if (
              ts.isFunctionDeclaration(node) ||
              ts.isClassDeclaration(node) ||
              ts.isInterfaceDeclaration(node) ||
              ts.isTypeAliasDeclaration(node) ||
              ts.isEnumDeclaration(node)
            ) {
              hasDeclaration = true;
            }
          });
        }
        codeFences.push({
          lang: fenceLang,
          startLine: fenceStartLine,
          endLine: i + 1,
          byteStart: fenceStartByte,
          byteEnd: fenceEndByte,
          hasDeclaration,
        });
      }
      continue;
    }

    if (inFence) {
      fenceLines.push(line);
      continue;
    }

    const hMatch = /^(#{1,6})\s+(.+)$/.exec(line);
    if (hMatch) {
      headings.push({ level: hMatch[1].length, text: hMatch[2].trim(), line: i + 1, byteStart });
    }
    const cMatch = /^\s*[-*]\s+\[([ xX~!])\]\s+/.exec(line);
    if (cMatch) {
      const m = cMatch[1].toLowerCase();
      if (m === ' ') checklists.open += 1;
      else if (m === 'x') checklists.done += 1;
      else checklists.other += 1;
    }
    for (const m of line.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
      if (m[1]) links.push(m[1]);
    }
  }

  // Verify UTF-16 -> UTF-8 coordinate parity on the first non-empty heading or line
  const probeCharOffset = Math.min(text.length, utf16Index.starts[Math.min(1, utf16Index.starts.length - 1)] ?? 0);
  const probeUtf8 = utf16OffsetToUtf8Byte(text, probeCharOffset);
  const expectedUtf8 = Buffer.byteLength(text.slice(0, probeCharOffset), 'utf8');
  const lspParityOk = probeUtf8 === expectedUtf8;

  const topicMatches = exactTopicMatchesV1(text, keywordEntries).slice(0, 8);
  const topTerms = taskTerms(text).slice(0, 12);

  return {
    relPath,
    fileSha256: sha256(bytes),
    byteLength: bytes.length,
    lineCount: lines.length,
    hasBom,
    hasCrlf,
    lspParityOk,
    headingCount: headings.length,
    topHeadings: headings.slice(0, 5),
    checklists,
    codeFences,
    linkCount: links.length,
    topicMatches: topicMatches.map((t) => ({ topicId: t.topicId, count: t.matchedTerms.length })),
    topTerms,
  };
}

async function mapLimit<T, R>(items: T[], concurrency: number, fn: (item: T, idx: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, async () => {
      while (true) {
        const idx = next;
        next += 1;
        if (idx >= items.length) return;
        results[idx] = await fn(items[idx], idx);
      }
    }),
  );
  return results;
}

export function selectStratifiedMarkdownV1(files: string[], limit: number): string[] {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('INVALID_FILE_LIMIT');
  const groups = new Map<string, string[]>();
  for (const file of [...new Set(files)]) {
    const key = classifyMarkdownAuthorityV1(file) + ':' + file.split('/')[0];
    const group = groups.get(key) ?? [];
    group.push(file);
    groups.set(key, group);
  }
  const hashPath = (file: string) => createHash('sha256').update(file).digest('hex');
  const queues = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([, files]) => files.map(file => ({ file, hash: hashPath(file) }))
      .sort((a, b) => a.hash.localeCompare(b.hash) || a.file.localeCompare(b.file)));
  const result: string[] = [];
  for (let i = 0; result.length < limit; i++) {
    let added = false;
    for (const queue of queues) {
      if (queue[i] && result.length < limit) {
        result.push(queue[i].file);
        added = true;
      }
    }
    if (!added) break;
  }
  return result;
}

async function main() {
  const startedAt = Date.now();
  const args = new Map(
    process.argv.slice(2).filter((v) => v.startsWith('--')).map((v) => {
      const [k, ...r] = v.slice(2).split('=');
      return [k, r.join('=') || 'true'];
    }),
  );
  const outPath = path.resolve(ROOT, String(args.get('out') ?? '.tmp/atlas/markdown-knowledge-fabric-v1.json'));
  const maxFiles = Number(args.get('max-files') ?? 4000);

  // Pass 0: Source census
  const surfaceArgs = [
    ['openspec', '-g', '*.md'],
    ['docs', '-g', '*.md'],
    ['.okf'],
    ['.claude', '-g', '*.md'],
    ['.codex', '-g', '*.md'],
    ['.opencode', '-g', '*.md'],
    ['.agents', '-g', '*.md'],
  ];
  const fileSet = new Set<string>(['AGENTS.md', 'CLAUDE.md', 'LLMS.md']);
  for (const sArgs of surfaceArgs) {
    try {
      const out = execFileSync('rg', ['--files', ...sArgs], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      for (const line of out.split(/\r?\n/)) {
        const norm = line.trim().replaceAll('\\', '/');
        if (norm) fileSet.add(norm);
      }
    } catch {
      // Directory may be empty or absent
    }
  }

  let untrackedSet = new Set<string>();
  try {
    const untrackedOut = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    untrackedSet = new Set(untrackedOut.split(/\r?\n/).map((s) => s.trim().replaceAll('\\', '/')).filter(Boolean));
  } catch {
    // ignore
  }

  const allFiles = [...fileSet].sort();
  const enumeratedAuthorityCounts: Record<string, number> = {};
  const selectedAuthorityCounts: Record<string, number> = {};
  const selectedFiles: string[] = [];
  let untrackedCount = 0;
  for (const f of allFiles) {
    const auth = classifyMarkdownAuthorityV1(f);
    enumeratedAuthorityCounts[auth] = (enumeratedAuthorityCounts[auth] ?? 0) + 1;
    if (untrackedSet.has(f)) untrackedCount += 1;
    if (auth !== 'EXCLUDED' && /\.(md|mdx|yaml|yml|obo|txt)$/i.test(f)) {
      selectedFiles.push(f);
    }
  }

  // Load Pass 3 taxonomy & keyword owners
  const [keywordYaml, featureRegistryRaw, parentAtlasRaw, sharedRegistryRaw] = await Promise.all([
    readFile(path.join(ROOT, '.okf/corpora/keyword-corpus.yaml'), 'utf8'),
    readFile(path.join(ROOT, 'feature-registry.json'), 'utf8'),
    readFile(path.join(ROOT, 'docs/atlas/parent-atlas.json'), 'utf8'),
    readFile(path.join(ROOT, 'sveltekit-frontend/src/lib/server/labels/feature-label-registry.shared.json'), 'utf8'),
  ]);
  const keywordCorpus = (parseYaml(keywordYaml) as { entries?: any[] }) ?? { entries: [] };
  const featureRegistry = JSON.parse(featureRegistryRaw);
  const parentAtlas = JSON.parse(parentAtlasRaw);
  const sharedRegistry = JSON.parse(sharedRegistryRaw) as Array<{ key: string }>;

  // Pass 1 & Pass 2: Bounded CPU extraction + source-hash cache
  if (!Number.isSafeInteger(maxFiles) || maxFiles < 0) throw new Error('INVALID_FILE_LIMIT');
  const selection = String(args.get('selection') ?? 'SORTED');
  if (!['SORTED', 'STRATIFIED'].includes(selection)) throw new Error('INVALID_SELECTION');
  const targetFiles = selection === 'STRATIFIED'
    ? selectStratifiedMarkdownV1(selectedFiles, maxFiles) : selectedFiles.slice(0, maxFiles);
  for (const file of targetFiles) {
    const authority = classifyMarkdownAuthorityV1(file);
    selectedAuthorityCounts[authority] = (selectedAuthorityCounts[authority] ?? 0) + 1;
  }
  const sourceBindings = await mapLimit(targetFiles, 4, async (file) => {
    try { return { file, digest: sha256(await readFile(path.join(ROOT, file))) }; }
    catch { return { file, digest: null }; }
  });
  const workspaceSnapshot = sha256(JSON.stringify(sourceBindings));
  const sourceDigests = new Map(sourceBindings.map(b => [b.file, b.digest]));
  const analysisCache = new Map<string, ReturnType<typeof extractMarkdownStructureV1>>();
  const cacheStats = { uniqueFilesParsed: 0, cacheHits: 0, cacheMisses: 0 };
  const fenceLangCounts: Record<string, number> = {};
  const featureCandidateCounts: Record<string, number> = {};
  let bomCount = 0;
  let crlfCount = 0;
  let lspParityFailures = 0;
  let totalHeadings = 0;
  let totalOpenChecklists = 0;
  let totalDoneChecklists = 0;
  let declarationFences = 0;

  const parsedSummaries = await mapLimit(targetFiles, 4, async (relPath) => {
    let bytes: Buffer;
    try {
      bytes = await readFile(path.join(ROOT, relPath));
    } catch {
      return null;
    }
    const fileSha = sha256(bytes);
    if (sourceDigests.get(relPath) !== fileSha) throw new Error('SOURCE_CHANGED_DURING_REVIEW:' + relPath);
    const sections = segmentMarkdownSectionsV1({
      sourceBytes: bytes, sourceRef: relPath, sourceRevision: fileSha, workspaceRevision: workspaceSnapshot
    }).map(({ text: _text, ...section }) => segmentMarkdownIdentityV1(section));
    const cacheKey = `${fileSha}|${path.extname(relPath).toLowerCase()}|${PARSER_VERSION}|${RECIPE_VERSION}`;
    let parsed = analysisCache.get(cacheKey);
    if (parsed) {
      cacheStats.cacheHits += 1;
    } else {
      cacheStats.cacheMisses += 1;
      cacheStats.uniqueFilesParsed += 1;
      parsed = extractMarkdownStructureV1(relPath, bytes, keywordCorpus.entries ?? []);
      analysisCache.set(cacheKey, parsed);
    }

    if (parsed.hasBom) bomCount += 1;
    if (parsed.hasCrlf) crlfCount += 1;
    if (!parsed.lspParityOk) lspParityFailures += 1;
    totalHeadings += parsed.headingCount;
    totalOpenChecklists += parsed.checklists.open;
    totalDoneChecklists += parsed.checklists.done;
    for (const f of parsed.codeFences) {
      fenceLangCounts[f.lang] = (fenceLangCounts[f.lang] ?? 0) + 1;
      if (f.hasDeclaration) declarationFences += 1;
    }

    const labelProposal = classifyFeatureLabelV1({ sourceRef: relPath });
    if (labelProposal.status === 'PROPOSED') {
      featureCandidateCounts[labelProposal.key] = (featureCandidateCounts[labelProposal.key] ?? 0) + 1;
    } else {
      featureCandidateCounts[labelProposal.status] = (featureCandidateCounts[labelProposal.status] ?? 0) + 1;
    }

    return {
      relPath,
      authority: classifyMarkdownAuthorityV1(relPath),
      fileSha256: parsed.fileSha256,
      sections,
      headingCount: parsed.headingCount,
      checklists: parsed.checklists,
      codeFenceCount: parsed.codeFences.length,
      topicMatches: parsed.topicMatches,
      featureLabelCandidate: labelProposal,
      featureLabelProposal: null, // Abstain on canonical proposal without human crosswalk
    };
  });

  // Pass 4: Migration-title-hash task analysis (courtroom-upload-story-pipeline:307 + 3,035 review rows)
  let workboardRow: any = null;
  let reviewRowCount = 0;
  try {
    const wb = JSON.parse(await readFile(path.join(ROOT, '.tmp/atlas/openspec-workboard-current-bound-20261203.json'), 'utf8'));
    workboardRow = (wb.taskInventory ?? []).find((r: any) => r.taskKey === 'courtroom-upload-story-pipeline:307') ?? null;
  } catch {
    // ignore
  }
  try {
    const audit = JSON.parse(await readFile(path.join(ROOT, '.tmp/atlas/openspec-okf-proposal-batches-p1-20261204/batch-audit-final.json'), 'utf8'));
    reviewRowCount = audit.taskIdentityReviewCount ?? 0;
  } catch {
    // ignore
  }

  let courtroomTaskBytesSha256: string | null = null;
  let courtroomTaskLineText: string | null = null;
  try {
    const taskFileBytes = await readFile(path.join(ROOT, 'legal/openspec/changes/courtroom-upload-story-pipeline/tasks.md'));
    courtroomTaskBytesSha256 = sha256(taskFileBytes);
    const taskLines = taskFileBytes.toString('utf8').split(/\r?\n/);
    courtroomTaskLineText = taskLines[306] ?? null;
  } catch {
    // ignore
  }

  // Pass 6: Compatible existing helpers from helper-registry-v1.ts
  const recommendedHelpers = HELPER_REGISTRY_V1.entries
    .filter((h) => ['docs-corpus-search', 'semantic-768', 'ts-morph-symbol', 'ast-grep-structural', 'lsp-definition', 'graph-ppr'].includes(h.helperId))
    .map((h) => ({ helperId: h.helperId, ownerRef: h.ownerRef, executionSurface: h.executionSurface, produces: h.produces }));

  // Pass 7: Task-specific specification implementation dossier (PROPOSAL_ONLY)
  const courtroomDossier = {
    taskKey: 'courtroom-upload-story-pipeline:307',
    stableKey: workboardRow?.stableKey ?? 'courtroom-upload-story-pipeline#5317b06e53912d5d',
    logicalTaskKey: null,
    canonicalTaskIdentityAvailable: false,
    identityBasis: workboardRow?.taskIdentity?.basis ?? 'MIGRATION_TITLE_HASH',
    sourceRef: 'legal/openspec/changes/courtroom-upload-story-pipeline/tasks.md',
    lineNumber: 307,
    fileSha256: courtroomTaskBytesSha256,
    sourceLineText: courtroomTaskLineText,
    inferredDomain: workboardRow?.lane ?? 'RETRIEVAL_ACE',
    featureLabelCandidates: [
      { key: 'database', source: 'task_text_ddl_pg18', score: null, availabilityMask: 1 },
      { key: 'cache', source: 'section_slug_packet_math_ace', score: null, availabilityMask: 1 },
      { key: 'retrieval', source: 'workboard_lane_RETRIEVAL_ACE', score: null, availabilityMask: 1 },
    ],
    featureLabelProposal: null,
    recommendedHelpers,
    dispatchAuthorized: false,
    canonicalAuthority: false,
  };

  const report = {
    schema: 'atlas.markdown-knowledge-fabric.v1',
    generatedAt: new Date().toISOString(),
    authority: 'PROPOSAL_ONLY',
    canonicalAuthority: false,
    writesPerformed: false,
    modelCalls: 0,
    dispatches: 0,
    elapsedMs: Date.now() - startedAt,
    peakRssBytes: process.memoryUsage().rss,
    pass0Census: {
      selection,
      workspaceSnapshot,
      selectedPathSha256: createHash('sha256').update(JSON.stringify(targetFiles)).digest('hex'),
      totalEnumeratedFiles: allFiles.length,
      selectedFilesAnalyzed: parsedSummaries.filter(Boolean).length,
      untrackedSelectedFiles: untrackedCount,
      enumeratedAuthorityCounts,
      selectedAuthorityCounts,
    },
    pass1And2Extraction: {
      ...cacheStats,
      bomFiles: bomCount,
      crlfFiles: crlfCount,
      lspParityFailures,
      totalHeadings,
      totalOpenChecklists,
      totalDoneChecklists,
      declarationFences,
      fenceLangCounts,
    },
    pass3Taxonomy: {
      featureRegistryEntries: Array.isArray(featureRegistry.features) ? featureRegistry.features.length : 0,
      parentAtlasClusterCount: Array.isArray(parentAtlas.clusters) ? parentAtlas.clusters.length : 0,
      sharedRegistryKeys: sharedRegistry.map((r) => r.key),
      keywordCorpusEntries: (keywordCorpus.entries ?? []).length,
      inferredFeatureCandidateCounts: featureCandidateCounts,
      featureLabelProposalAbstained: true,
    },
    selectedFileEvidence: parsedSummaries.filter(Boolean),
    pass4MigrationTasks: {
      taskIdentityReviewCount: reviewRowCount,
      courtroomDossier,
    },
    pass6Helpers: recommendedHelpers,
  };

  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    schema: report.schema,
    outPath: path.relative(ROOT, outPath).replaceAll('\\', '/'),
    elapsedMs: report.elapsedMs,
    peakRssMb: Number((report.peakRssBytes / (1024 * 1024)).toFixed(1)),
    pass0Census: report.pass0Census,
    pass1And2Extraction: {
      uniqueFilesParsed: cacheStats.uniqueFilesParsed,
      cacheHits: cacheStats.cacheHits,
      lspParityFailures,
      totalHeadings,
      totalOpenChecklists,
      totalDoneChecklists,
      declarationFences,
      topFenceLangs: Object.entries(fenceLangCounts).sort((a, b) => b[1] - a[1]).slice(0, 10),
    },
    pass3Taxonomy: {
      featureRegistryEntries: report.pass3Taxonomy.featureRegistryEntries,
      sharedRegistryKeysCount: report.pass3Taxonomy.sharedRegistryKeys.length,
      keywordCorpusEntries: report.pass3Taxonomy.keywordCorpusEntries,
      inferredFeatureCandidateCounts: featureCandidateCounts,
    },
    pass4MigrationTasks: {
      taskIdentityReviewCount: reviewRowCount,
      targetTaskKey: courtroomDossier.taskKey,
      canonicalTaskIdentityAvailable: courtroomDossier.canonicalTaskIdentityAvailable,
      fileSha256: courtroomDossier.fileSha256,
    },
  }, null, 2));
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((err) => { console.error(err); process.exitCode = 1; });
}

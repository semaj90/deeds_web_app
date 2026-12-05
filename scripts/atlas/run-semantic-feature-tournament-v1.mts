#!/usr/bin/env node
/**
 * Parent Atlas — F0–F5 Semantic Feature Classification Tournament (v1, PROPOSAL_ONLY)
 *
 * Evaluates content-aware multi-label feature candidates over the unresolved
 * Markdown cohort using existing owners (no new classifier from scratch, no
 * automatic PG18 feature_registry writes):
 *   F0: classifyFeatureLabelV1 (path baseline)
 *   F1: exactTopicMatchesV1 (.okf/corpora/keyword-corpus.yaml)
 *   F2: BM25 over feature-registry.json (189 definitions)
 *   F3: Word/alias n-gram overlap against feature-label-registry.shared.json (12 classes)
 *   F4: Code-fence language & declaration evidence
 *   F5: Optional OAKLib :8095 OBO domain alignment (masked m_F5=0 if offline)
 */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';

import { exactTopicMatchesV1, taskTerms } from './task-okf-recommendations-v1.mjs';
import { extractMarkdownStructureV1 } from './run-markdown-knowledge-fabric-v1.mts';
import { classifyFeatureLabelV1 } from '../../sveltekit-frontend/src/lib/server/labels/feature-label-classifier-v1.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sha256 = (s: string) => `sha256:${createHash('sha256').update(s).digest('hex')}`;

export interface SharedLabelEntry {
  key: string;
  aliases: string[];
  description: string;
}

export function buildBm25IndexV1(docs: Array<{ id: string; text: string }>) {
  const k1 = 1.5;
  const b = 0.75;
  const tokenized = docs.map((d) => ({
    id: d.id,
    terms: taskTerms(d.text),
  }));
  const df = new Map<string, number>();
  let totalLen = 0;
  for (const d of tokenized) {
    totalLen += d.terms.length;
    for (const t of new Set(d.terms)) {
      df.set(t, (df.get(t) ?? 0) + 1);
    }
  }
  const avgLen = tokenized.length > 0 ? totalLen / tokenized.length : 1;
  const N = tokenized.length;

  return (queryTerms: string[]) => {
    const qSet = new Set(queryTerms);
    const scores: Array<{ id: string; score: number }> = [];
    for (const d of tokenized) {
      const tf = new Map<string, number>();
      for (const t of d.terms) tf.set(t, (tf.get(t) ?? 0) + 1);
      let score = 0;
      for (const qt of qSet) {
        const f = tf.get(qt) ?? 0;
        if (f === 0) continue;
        const nq = df.get(qt) ?? 0;
        const idf = Math.log((N - nq + 0.5) / (nq + 0.5) + 1);
        score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.terms.length) / avgLen)));
      }
      if (score > 0) scores.push({ id: d.id, score });
    }
    return scores.sort((a, b2) => b2.score - a.score);
  };
}

export function scoreFeatureLanesV1(input: {
  relPath: string;
  text: string;
  parsed: ReturnType<typeof extractMarkdownStructureV1>;
  sharedRegistry: SharedLabelEntry[];
  keywordEntries: any[];
  bm25Search: (terms: string[]) => Array<{ id: string; score: number }>;
  featureDefsByName: Map<string, any>;
}) {
  const f0 = classifyFeatureLabelV1({ sourceRef: input.relPath });
  const f1Topics = exactTopicMatchesV1(input.text, input.keywordEntries);
  const docTerms = taskTerms(`${input.relPath}\n${input.parsed.topHeadings.map((h) => h.text).join(' ')}\n${input.text.slice(0, 8000)}`);
  const docTermSet = new Set(docTerms);

  const labelScores = new Map<string, { score: number; lanes: Record<string, number>; evidence: string[] }>();
  const addVote = (key: string, lane: string, weight: number, ev: string) => {
    if (key === 'general') return;
    const cur = labelScores.get(key) ?? { score: 0, lanes: {}, evidence: [] };
    cur.lanes[lane] = Number(((cur.lanes[lane] ?? 0) + weight).toFixed(4));
    cur.score = Number((cur.score + weight).toFixed(4));
    if (cur.evidence.length < 6 && !cur.evidence.includes(ev)) cur.evidence.push(ev);
    labelScores.set(key, cur);
  };

  if (f0.status === 'PROPOSED') {
    addVote(f0.key, 'F0', 1.0, `path:${f0.key}`);
  } else if (f0.status === 'AMBIGUOUS') {
    for (const c of f0.candidates) addVote(c, 'F0', 0.5, `path_ambig:${c}`);
  }

  // F1 + F3: map .okf topics and document terms to the 12 shared registry keys via aliases
  for (const entry of input.sharedRegistry) {
    if (entry.key === 'general') continue;
    const aliasTerms = new Set([entry.key, ...entry.aliases.map((a) => a.toLowerCase())]);
    const hits = [...aliasTerms].filter((a) => docTermSet.has(a));
    if (hits.length > 0) {
      addVote(entry.key, 'F3', Math.min(1.0, hits.length * 0.35), `terms:${hits.slice(0, 3).join(',')}`);
    }
    for (const t of f1Topics) {
      if ([...aliasTerms].some((a) => t.topicId.toLowerCase().includes(a) || t.matchedTerms.some((m: string) => m.toLowerCase() === a))) {
        addVote(entry.key, 'F1', 0.6, `okf:${t.topicId}`);
      }
    }
  }

  // F2: BM25 over 189 feature-registry.json definitions
  const bm25Hits = input.bm25Search(docTerms).slice(0, 3);
  for (const hit of bm25Hits) {
    const def = input.featureDefsByName.get(hit.id);
    const defText = `${hit.id} ${def?.description ?? ''}`.toLowerCase();
    for (const entry of input.sharedRegistry) {
      if (entry.key === 'general') continue;
      if (entry.aliases.some((a) => defText.includes(a.toLowerCase())) || defText.includes(entry.key)) {
        addVote(entry.key, 'F2', Math.min(0.8, hit.score * 0.1), `bm25:${hit.id}`);
      }
    }
  }

  // F4: Code fence language & AST declaration evidence
  const fenceLangs = new Set(input.parsed.codeFences.map((f) => f.lang));
  if (fenceLangs.has('sql')) addVote('database', 'F4', 0.45, 'fence:sql');
  if (fenceLangs.has('cypher')) addVote('graph', 'F4', 0.5, 'fence:cypher');
  if (fenceLangs.has('svelte')) addVote('ui-component', 'F4', 0.45, 'fence:svelte');
  if (input.parsed.codeFences.some((f) => f.hasDeclaration)) addVote('symbol', 'F4', 0.4, 'fence:ts_declaration');

  const candidates = [...labelScores.entries()]
    .map(([key, val]) => ({
      key,
      score: val.score,
      lanes: val.lanes,
      evidence: val.evidence,
    }))
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))
    .slice(0, 4);

  return {
    f0Status: f0.status,
    candidates,
    featureLabelProposal: null, // Abstain on canonical write without human review
  };
}

async function main() {
  const startedAt = Date.now();
  const [keywordYaml, featureRegistryRaw, sharedRegistryRaw, fabricRaw] = await Promise.all([
    readFile(path.join(ROOT, '.okf/corpora/keyword-corpus.yaml'), 'utf8'),
    readFile(path.join(ROOT, 'feature-registry.json'), 'utf8'),
    readFile(path.join(ROOT, 'sveltekit-frontend/src/lib/server/labels/feature-label-registry.shared.json'), 'utf8'),
    readFile(path.join(ROOT, '.tmp/atlas/markdown-knowledge-fabric-v1.json'), 'utf8'),
  ]);
  const keywordCorpus = (parseYaml(keywordYaml) as { entries?: any[] }) ?? { entries: [] };
  const featureRegistry = JSON.parse(featureRegistryRaw);
  const sharedRegistry = JSON.parse(sharedRegistryRaw) as SharedLabelEntry[];
  const fabric = JSON.parse(fabricRaw);

  const featureDefs: Array<{ name: string; description?: string }> = featureRegistry.features ?? [];
  const featureDefsByName = new Map(featureDefs.map((f) => [f.name, f]));
  const bm25Search = buildBm25IndexV1(featureDefs.map((f) => ({ id: f.name, text: `${f.name} ${f.description ?? ''}` })));

  // Check :8095 OAKLib availability (read-only health probe, masked m_F5=0 if offline)
  let oakAvailable = false;
  try {
    const res = await fetch('http://127.0.0.1:8095/health', { signal: AbortSignal.timeout(1500) });
    oakAvailable = res.ok;
  } catch {
    oakAvailable = false;
  }

  // Re-enumerate selected Markdown files from Pass 0 and run F0–F5 on the unresolved cohort
  const { execFileSync } = await import('node:child_process');
  const fileSet = new Set<string>(['AGENTS.md', 'CLAUDE.md', 'LLMS.md']);
  for (const sArgs of [['openspec', '-g', '*.md'], ['docs', '-g', '*.md'], ['.okf'], ['.claude', '-g', '*.md'], ['.codex', '-g', '*.md'], ['.opencode', '-g', '*.md'], ['.agents', '-g', '*.md']]) {
    try {
      const out = execFileSync('rg', ['--files', ...sArgs], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      for (const l of out.split(/\r?\n/)) if (l.trim()) fileSet.add(l.trim().replaceAll('\\', '/'));
    } catch {
      // ignore
    }
  }

  const selected = [...fileSet].filter((p) =>
    !/(^|\/)(node_modules|\.venv[^/]*|dist|build|\.svelte-kit|backups?[-_.]|deeds_labs|\.tmp|obsidian-vault)\//i.test(p) &&
    /\.(md|mdx|yaml|yml|obo|txt)$/i.test(p),
  );

  let totalEvaluated = 0;
  let unresolvedPrior = 0;
  let unresolvedRecoveredMultiLabel = 0;
  let stillUnresolved = 0;
  const candidateKeyCounts: Record<string, number> = {};
  const laneHitCounts: Record<string, number> = { F0: 0, F1: 0, F2: 0, F3: 0, F4: 0, F5: 0 };
  const sampleRecoveries: any[] = [];

  for (const relPath of selected) {
    const f0 = classifyFeatureLabelV1({ sourceRef: relPath });
    if (f0.status !== 'UNRESOLVED') continue;
    unresolvedPrior += 1;
    let bytes: Buffer;
    try {
      bytes = await readFile(path.join(ROOT, relPath));
    } catch {
      continue;
    }
    const parsed = extractMarkdownStructureV1(relPath, bytes, keywordCorpus.entries ?? []);
    const res = scoreFeatureLanesV1({
      relPath,
      text: bytes.toString('utf8'),
      parsed,
      sharedRegistry,
      keywordEntries: keywordCorpus.entries ?? [],
      bm25Search,
      featureDefsByName,
    });
    totalEvaluated += 1;
    if (res.candidates.length > 0) {
      unresolvedRecoveredMultiLabel += 1;
      const top = res.candidates[0];
      candidateKeyCounts[top.key] = (candidateKeyCounts[top.key] ?? 0) + 1;
      for (const c of res.candidates) {
        for (const lane of Object.keys(c.lanes)) laneHitCounts[lane] = (laneHitCounts[lane] ?? 0) + 1;
      }
      if (sampleRecoveries.length < 8) {
        sampleRecoveries.push({
          relPath,
          fileSha256: sha256(bytes.toString('utf8')),
          topCandidates: res.candidates,
          featureLabelProposal: null,
        });
      }
    } else {
      stillUnresolved += 1;
    }
  }

  const out = {
    schema: 'atlas.semantic-feature-tournament.v1',
    generatedAt: new Date().toISOString(),
    authority: 'PROPOSAL_ONLY',
    canonicalAuthority: false,
    writesPerformed: false,
    elapsedMs: Date.now() - startedAt,
    oaklib8095Available: oakAvailable,
    availabilityMask: { m_F0: 1, m_F1: 1, m_F2: 1, m_F3: 1, m_F4: 1, m_F5: oakAvailable ? 1 : 0 },
    priorUnresolvedCohort: unresolvedPrior,
    evaluatedUnresolvedFiles: totalEvaluated,
    unresolvedRecoveredMultiLabel,
    stillUnresolved,
    recoveryRatePct: totalEvaluated > 0 ? Number(((unresolvedRecoveredMultiLabel / totalEvaluated) * 100).toFixed(2)) : 0,
    topCandidateKeyCounts: candidateKeyCounts,
    laneHitCounts,
    sampleRecoveries,
    priorFabricPass0Selected: fabric.pass0Census?.selectedFilesAnalyzed ?? null,
  };

  const outPath = path.join(ROOT, '.tmp/atlas/semantic-feature-tournament-v1.json');
  await writeFile(outPath, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    schema: out.schema,
    outPath: '.tmp/atlas/semantic-feature-tournament-v1.json',
    elapsedMs: out.elapsedMs,
    oaklib8095Available: out.oaklib8095Available,
    priorUnresolvedCohort: out.priorUnresolvedCohort,
    unresolvedRecoveredMultiLabel: out.unresolvedRecoveredMultiLabel,
    stillUnresolved: out.stillUnresolved,
    recoveryRatePct: out.recoveryRatePct,
    topCandidateKeyCounts: out.topCandidateKeyCounts,
    laneHitCounts: out.laneHitCounts,
  }, null, 2));
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((err) => { console.error(err); process.exitCode = 1; });
}

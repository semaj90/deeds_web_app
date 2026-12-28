#!/usr/bin/env node
// EXPERIMENT, proposal only: "files like this one also use X", with a leave-one-out check against popularity.
// Reads the type-checked tuple report; writes one JSON file under .tmp. No database, no ranking authority.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_FILE_RE = /\.(spec|test)\.ts$|\/tests?\//;

export function fileMembers(tuples) {
  const files = new Map();
  for (const t of tuples) {
    const file = t.file ?? t.subject.split('#')[0];
    if (t.isTest || TEST_FILE_RE.test(file)) continue;
    if (!files.has(file)) files.set(file, new Set());
    files.get(file).add(t.object);
  }
  return files;
}

function weights(files) {
  const df = new Map();
  for (const members of files.values()) for (const m of members) df.set(m, (df.get(m) ?? 0) + 1);
  return { df, idf: new Map([...df].map(([m, n]) => [m, Math.log(1 + files.size / n)])) };
}

/** Members the file does not use, scored by IDF-weighted cosine to the files that do. */
export function recommend(files, target, have, k = 5) {
  const { df, idf } = weights(new Map([...files].filter(([f]) => f !== target)));
  const norm = (set) => Math.sqrt([...set].reduce((sum, m) => sum + (idf.get(m) ?? 0) ** 2, 0));
  const scores = new Map();
  for (const [file, members] of files) {
    if (file === target) continue;
    const dot = [...have].reduce((sum, m) => sum + (members.has(m) ? idf.get(m) ** 2 : 0), 0);
    if (!dot) continue;
    const similarity = dot / (norm(have) * norm(members));
    for (const m of members) if (!have.has(m)) {
      const row = scores.get(m) ?? { member: m, score: 0, because: [] };
      row.score += similarity;
      row.because.push({ file, similarity });
      scores.set(m, row);
    }
  }
  const cosine = [...scores.values()].sort((a, b) => b.score - a.score || a.member.localeCompare(b.member)).slice(0, k)
    .map((r) => ({ ...r, because: r.because.sort((a, b) => b.similarity - a.similarity).slice(0, 3).map((b) => b.file) }));
  const popular = [...df].filter(([m]) => !have.has(m)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, k).map(([m]) => m);
  return { cosine, popular };
}

/** Hide one member of one file at a time and see whether it comes back in the top k. */
export function leaveOneOut(files, k = 5) {
  let trials = 0, cosineHits = 0, popularHits = 0, skippedFiles = 0;
  for (const [file, members] of files) {
    if (members.size < 3) {
      skippedFiles += 1;
      continue;
    }
    for (const hidden of members) {
      const have = new Set([...members].filter((m) => m !== hidden));
      const out = recommend(files, file, have, k);
      trials += 1;
      cosineHits += out.cosine.some((r) => r.member === hidden) ? 1 : 0;
      popularHits += out.popular.includes(hidden) ? 1 : 0;
    }
  }
  return {
    k,
    trials,
    skippedFiles,
    cosineHits,
    popularHits,
    cosineHitRate: trials ? Number((cosineHits / trials).toFixed(4)) : null,
    popularHitRate: trials ? Number((popularHits / trials).toFixed(4)) : null,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const inputPath = '.tmp/atlas/webgpu-code-spec-tuples-v1.json';
  const outputPath = '.tmp/atlas/webgpu-member-recommendation-v1.json';
  const { tuples, spec } = JSON.parse(readFileSync(inputPath, 'utf8'));
  const files = fileMembers(tuples);
  const report = {
    schema: 'atlas.webgpu-member-recommendation.v1',
    authority: 'PROPOSAL_ONLY',
    generatedAt: new Date().toISOString(),
    inputPath,
    spec: spec ?? null,
    files: files.size,
    evaluation: leaveOneOut(files),
    recommendations: [...files].map(([file, members]) => ({ file, suggested: recommend(files, file, members).cosine })),
  };
  mkdirSync(dirname(outputPath), { recursive: true });
  const tmpPath = `${outputPath}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(report, null, 1));
  renameSync(tmpPath, outputPath);
  console.log(JSON.stringify({ files: report.files, evaluation: report.evaluation }));
  for (const row of report.recommendations.filter((r) => r.suggested.some((s) => /errorscope|devicelost|\.lost|destroy/i.test(s.member))).slice(0, 4)) {
    console.log(row.file, '->', row.suggested.map((s) => s.member).join(', '));
  }
}

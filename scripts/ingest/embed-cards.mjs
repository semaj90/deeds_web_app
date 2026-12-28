#!/usr/bin/env node
import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
dotenv.config();

const ROOT = process.cwd();
const CARDS_DIR = path.join(ROOT, '.opencode', 'cards');
const OUT_DIR = path.join(ROOT, '.opencode', 'embeddings');

await fs.mkdir(OUT_DIR, { recursive: true });

async function fetchEmbedding(text) {
  const eg2Url = (process.env.EG2_EMBED_URL ?? 'http://127.0.0.1:8094').replace(/\/$/, '');
  const res = await fetch(`${eg2Url}/embed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ texts: [text], dims: [768], normalize: true }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`EG2 embed HTTP ${res.status}: ${await res.text()}`);
  const payload = await res.json();
  const modelId = String(payload?.model_id ?? '');
  if (!modelId.toLowerCase().includes('embeddinggemma2')) {
    throw new Error(`Expected EmbeddingGemma 2 model_id, got ${JSON.stringify(modelId)}`);
  }
  const vec = payload?.embeddings?.['768']?.[0];
  if (!Array.isArray(vec) || vec.length !== 768 || !vec.every((x) => typeof x === 'number' && Number.isFinite(x))) {
    throw new Error(`EG2 vector invalid: expected 768 finite floats`);
  }
  return vec;
}

async function pool(tasks, limit) {
  const results = [];
  const executing = new Set();
  for (const task of tasks) {
    const p = Promise.resolve().then(() => task());
    results.push(p);
    executing.add(p);
    const clean = () => executing.delete(p);
    p.then(clean, clean);
    if (executing.size >= limit) {
      await Promise.race(executing);
    }
  }
  return Promise.all(results);
}

async function run() {
  const files = await fs.readdir(CARDS_DIR).catch(() => []);
  let count = 0;
  // Prefer SIMD-accelerated batch parsing via simd-bridge worker pool if available.
  let useSimd = false;
  let WorkerPool = null;
  try {
    WorkerPool = await import('../../simd-bridge/worker-pool.js');
    useSimd = true;
  } catch (e) {
    useSimd = false;
  }

  const tasks = [];

  if (useSimd) {
    const wp = new WorkerPool.default(path.join(process.cwd(), 'simd-bridge', 'worker.js'));
    const jsonFiles = files.filter((f) => /\.json$/.test(f)).map((f) => path.join(CARDS_DIR, f));
    const batchSize = 128;
    for (let i = 0; i < jsonFiles.length; i += batchSize) {
      const batch = jsonFiles.slice(i, i + batchSize);
      // Read contents locally to avoid worker file I/O
      const contents = await Promise.all(batch.map((p) => fs.readFile(p, 'utf8')));
      const res = await wp.exec({ type: 'parse', contents });
      
      if (!res || !res.success) {
        console.warn('SIMD worker batch failed:', res && res.error);
        // fallback to sequential parse for this batch
        for (const p of batch) {
          tasks.push(async () => {
            const j = JSON.parse(await fs.readFile(p, 'utf8'));
            const vec = await fetchEmbedding(j.text);
            const out = { id: j.id, vector: vec, metadata: { title: j.title, source: j.source } };
            await fs.writeFile(path.join(OUT_DIR, `${j.id}.json`), JSON.stringify(out));
            count++;
          });
        }
      } else {
        const parsed = res.result || [];
        for (let k = 0; k < parsed.length; k++) {
          const j = parsed[k];
          const obj = typeof j === 'string' ? JSON.parse(j) : j;
          tasks.push(async () => {
            const vec = await fetchEmbedding(obj.text);
            const out = {
              id: obj.id,
              vector: vec,
              metadata: { title: obj.title, source: obj.source },
            };
            await fs.writeFile(path.join(OUT_DIR, `${obj.id}.json`), JSON.stringify(out));
            count++;
          });
        }
      }
    }
    wp.destroy();
  } else {
    for (const f of files) {
      if (!/\.json$/.test(f)) continue;
      const p = path.join(CARDS_DIR, f);
      tasks.push(async () => {
        const j = JSON.parse(await fs.readFile(p, 'utf8'));
        const vec = await fetchEmbedding(j.text);
        const out = { id: j.id, vector: vec, metadata: { title: j.title, source: j.source } };
        await fs.writeFile(path.join(OUT_DIR, `${j.id}.json`), JSON.stringify(out));
        count++;
      });
    }
  }

  // Run embeddings requests in parallel (pool size 10)
  console.log(`Processing ${tasks.length} cards for embedding...`);
  await pool(tasks, 10);
  console.log('Embedded', count, 'cards ->', OUT_DIR);
}

run().catch(e => { console.error(e); process.exit(1); });

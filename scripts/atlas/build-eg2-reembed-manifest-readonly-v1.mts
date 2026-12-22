/**
 * EG2-RE-01: list the chunks eligible for the EG2 re-embed. Read-only; no embedding, no datastore writes.
 * Eligible = the exact indexed path still contains the chunk text (line endings normalised).
 * The only path mapping is the write guard's: a `card:` chunk whose stored src/ path is absent may match
 * under sveltekit-frontend/, and is emitted with an explicit boundSourceRef. This is a disk-text match, not source-revision or workspace-currentness proof.
 * Run from the repo root: npx tsx scripts/atlas/build-eg2-reembed-manifest-readonly-v1.mts
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { eg2MappedSourceRefCandidateV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import * as representation from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.ts';

const shared: typeof representation = (representation as any).default ?? representation;
const ROOT = process.cwd();
const LOCAL_TOKENIZER_PYTHON = path.join(ROOT, '.venv-eg2-gpu/Scripts/python.exe');
const TOKENIZER_FILE = path.join(ROOT, 'models/embeddinggemma2/onnx-trt-rtx/tokenizer.json');
const EP_CONTEXT_RECEIPT = path.resolve(
  ROOT,
  process.env.ATLAS_EG2_EP_CONTEXT_RECEIPT ?? 'models/embeddinggemma2/onnx-trt-rtx/ep-context-20261127/receipt.json',
);
const MAX_CHARS = 8000;
const MAX_TOKENS = 512;
const missingOnly = process.argv.includes('--missing-only');
const shardSizeArg = process.argv.find((a) => a.startsWith('--shard-size='));
const shardSize = shardSizeArg ? Math.max(1, Math.min(5000, Number(shardSizeArg.slice('--shard-size='.length)))) : 5000;
const stamp = new Date().toISOString().replace(/[-:.]/g, '');
const OUT = path.join(ROOT, '.tmp/review', `eg2-reembed-manifest-${stamp}`);

type Row = { id: string; chunkId: string | null; path: string; hash: string | null; content: string };
type Entry = {
  id: string; relativePath: string; boundSourceRef?: string; chunkContentHash: string | null; inputSha256: string;
  inputChars: number; exceedsServerCharLimit: boolean; tokens: number | null; truncatedAt512: boolean | null;
};

const lf = (text: string) => text.replace(/\r\n/g, '\n');
const files = new Map<string, string | null>();
function hasUnpairedSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

async function countTokensWithPinnedTokenizer(texts: string[], expectedSha256: string): Promise<{
  tokenCounts: number[];
  tokenizerSha256: string;
  tokenizersVersion: string;
}> {
  const actualSha256 = createHash('sha256').update(fs.readFileSync(TOKENIZER_FILE)).digest('hex');
  if (actualSha256 !== expectedSha256) throw new Error('EG2_LOCAL_TOKENIZER_RECEIPT_HASH_MISMATCH');
  if (!fs.statSync(LOCAL_TOKENIZER_PYTHON, { throwIfNoEntry: false })?.isFile()) {
    throw new Error('EG2_PINNED_TOKENIZER_PYTHON_MISSING');
  }

  const py = String.raw`
import base64, hashlib, json, sys
from tokenizers import Tokenizer
path, expected = sys.argv[1], sys.argv[2]
digest = hashlib.sha256(open(path, 'rb').read()).hexdigest()
if digest != expected:
    raise SystemExit('EG2_LOCAL_TOKENIZER_RECEIPT_HASH_MISMATCH')
tokenizer = Tokenizer.from_file(path)
tokenizer.no_truncation()
import tokenizers
print(json.dumps({'meta': True, 'sha256': digest, 'version': tokenizers.__version__}), flush=True)
for index, line in enumerate(sys.stdin):
    text = base64.b64decode(line.strip(), validate=True).decode('utf-8', 'strict')
    if not isinstance(text, str):
        raise TypeError(f'EG2_TOKENIZER_INPUT_NOT_STRING:{index}:{type(text).__name__}:{repr(text)[:160]}')
    try:
        count = len(tokenizer.encode(text).ids)
    except Exception as error:
        raise RuntimeError(f'EG2_TOKENIZER_INPUT_FAILED:{index}:{type(error).__name__}:{repr(text[:160])}') from error
    print(json.dumps({'tokens': count}), flush=True)
`;
  const worker = spawn(LOCAL_TOKENIZER_PYTHON, ['-c', py, TOKENIZER_FILE, expectedSha256], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  let writeError: string | null = null;
  worker.stderr?.setEncoding('utf8');
  worker.stderr?.on('data', (chunk: string) => { stderr += chunk; });
  const closed = new Promise<number | null>((resolve) => worker.once('close', resolve));
  const tokenCounts: number[] = [];
  let meta: { sha256: string; version: string } | null = null;
  const readOutput = (async () => {
    for await (const line of readline.createInterface({ input: worker.stdout!, crlfDelay: Infinity })) {
      const record = JSON.parse(line) as { meta?: boolean; sha256?: string; version?: string; tokens?: number };
      if (record.meta) {
        meta = { sha256: String(record.sha256), version: String(record.version) };
      } else if (Number.isSafeInteger(record.tokens) && record.tokens! >= 0) {
        tokenCounts.push(record.tokens!);
      } else {
        throw new Error('EG2_LOCAL_TOKENIZER_INVALID_RESPONSE');
      }
    }
  })();
  for (const text of texts) {
    try {
      const encoded = Buffer.from(text, 'utf8').toString('base64');
      if (!worker.stdin!.write(`${encoded}\n`)) await once(worker.stdin!, 'drain');
    } catch (error) {
      writeError = error instanceof Error ? `${error.name}:${error.message}` : String(error);
      break;
    }
  }
  if (!worker.stdin!.destroyed) worker.stdin!.end();
  const [exitCode] = await Promise.all([
    closed,
    readOutput,
  ]);
  if (writeError || exitCode !== 0) {
    throw new Error(`EG2_LOCAL_TOKENIZER_FAILED:${exitCode}:${writeError ?? ''}:${stderr.slice(-2000)}`);
  }
  if (!meta || meta.sha256 !== expectedSha256 || tokenCounts.length !== texts.length) {
    throw new Error(`EG2_LOCAL_TOKENIZER_COUNT_MISMATCH:${tokenCounts.length}/${texts.length}`);
  }
  return { tokenCounts, tokenizerSha256: meta.sha256, tokenizersVersion: meta.version };
}

function readExact(relative: string): string | null {
  let text = files.get(relative);
  if (text === undefined) {
    const full = path.resolve(ROOT, relative);
    text = null;
    if (full.startsWith(ROOT + path.sep)) {
      try { text = lf(fs.readFileSync(full, 'utf8')); } catch { /* absent or unreadable */ }
    }
    files.set(relative, text);
  }
  return text;
}

async function main() {
  // Validate the exact model/tokenizer receipt before opening the database read.
  const compileReceipt = JSON.parse(fs.readFileSync(EP_CONTEXT_RECEIPT, 'utf8')) as {
    schema?: string; status?: string; tokenizerSha256?: string; writesPerformed?: boolean;
  };
  if (compileReceipt.schema !== 'atlas.eg2-rtx-ep-context.v1' || compileReceipt.status !== 'PASS' ||
      compileReceipt.writesPerformed !== false || !/^[a-f0-9]{64}$/.test(compileReceipt.tokenizerSha256 ?? '')) {
    throw new Error('EG2_EP_CONTEXT_TOKENIZER_RECEIPT_UNVERIFIED');
  }
  const tokenizerSha256 = createHash('sha256').update(fs.readFileSync(TOKENIZER_FILE)).digest('hex');
  if (tokenizerSha256 !== compileReceipt.tokenizerSha256) {
    throw new Error('EG2_LOCAL_TOKENIZER_RECEIPT_HASH_MISMATCH');
  }
  if (!fs.statSync(LOCAL_TOKENIZER_PYTHON, { throwIfNoEntry: false })?.isFile()) {
    throw new Error('EG2_PINNED_TOKENIZER_PYTHON_MISSING');
  }
  fs.mkdirSync(OUT, { recursive: true });
  const retitle = process.argv.includes('--retitle-relative-path');
  // Exactly the rows whose stored input was titled with the sveltekit-frontend/ source ref.
  const retitleWhere = `EXISTS (SELECT 1 FROM codebase_chunk_eg2_embeddings e
        WHERE e.source_id = c.id AND e.representation_id = 'semantic_768_eg2_trt_rtx_v1'
          AND e.input_sha256 = encode(sha256(convert_to('title: sveltekit-frontend/' || c.relative_path || ' | text: ' || btrim(c.content, E' \\t\\r\\n'), 'UTF8')), 'hex'))`;
  const whereClause = retitle ? retitleWhere : missingOnly
    ? `c.content IS NOT NULL AND btrim(c.content) <> '' AND NOT EXISTS (
        SELECT 1 FROM codebase_chunk_eg2_embeddings e
        WHERE e.source_id = c.id AND e.representation_id = 'semantic_768_eg2_trt_rtx_v1'
      )`
    : `c.content IS NOT NULL AND btrim(c.content) <> ''`;
  const sql = `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
    SELECT json_build_object('id', c.id, 'chunkId', c.chunk_id, 'path', c.relative_path, 'hash', c.content_hash, 'content', c.content)
      FROM codebase_chunk_index c WHERE ${whereClause} ORDER BY c.id;
    COMMIT;`;
  const child = spawn('docker', ['exec', 'legal-ai-postgres', 'psql', '-U', 'legal_admin', '-d', 'legal_ai_db', '-qAt', '-v', 'ON_ERROR_STOP=1', '--set=FETCH_COUNT=2000', '-c', sql], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = new Promise<number | null>((resolve) => child.once('close', resolve));

  const eligible: Entry[] = [];
  const texts: string[] = [];
  const elsewhere: { id: string; relativePath: string; chunkContentHash: string | null }[] = [];
  const invalidUnicode: { id: string; relativePath: string; chunkContentHash: string | null; inputSha256: string }[] = [];
  const indexed = new Set<string>();
  const counts = { rows: 0, blankContent: 0, eligible: 0, invalidUnicodeInput: 0, textNotFound: 0, fileAbsent: 0, absentButMatchesUnderFrontend: 0, recipeMismatch: 0 };

  for await (const line of readline.createInterface({ input: child.stdout!, crlfDelay: Infinity })) {
    if (!line.startsWith('{')) continue;
    const row = JSON.parse(line) as Row;
    counts.rows += 1;
    indexed.add(`${row.path}\0${row.hash}`);
    const needle = lf(row.content).trim();
    if (!needle) { counts.blankContent += 1; continue; } // SQL btrim keeps newline/tab-only rows
    let file = readExact(row.path);
    let boundSourceRef: string | null = null;
    if (file === null) {
      counts.fileAbsent += 1;
      const frontend = readExact(`sveltekit-frontend/${row.path}`);
      if (!frontend?.includes(needle)) continue;
      counts.absentButMatchesUnderFrontend += 1;
      boundSourceRef = eg2MappedSourceRefCandidateV1(row.chunkId, row.path);
      if (boundSourceRef === null) {
        elsewhere.push({ id: row.id, relativePath: row.path, chunkContentHash: row.hash });
        continue;
      }
      file = frontend;
    }
    if (!file.includes(needle)) { counts.textNotFound += 1; continue; }
    const sourceRef = boundSourceRef ?? row.path;
    const title = retitle ? row.path : sourceRef;
    const formatted = shared.encodeRetrievalDocument(row.content, title);
    if (typeof formatted.formattedText !== 'string') throw new Error('EG2_FORMATTED_INPUT_NOT_STRING');
    if (formatted.formattedText !== `title: ${title} | text: ${row.content.trim()}`) counts.recipeMismatch += 1;
    const inputSha256 = createHash('sha256').update(formatted.formattedText, 'utf8').digest('hex');
    if (hasUnpairedSurrogate(formatted.formattedText)) {
      counts.invalidUnicodeInput += 1;
      invalidUnicode.push({ id: row.id, relativePath: row.path, chunkContentHash: row.hash, inputSha256 });
      continue;
    }
    counts.eligible += 1;
    eligible.push({
      id: row.id, relativePath: row.path, ...(boundSourceRef ? { boundSourceRef } : {}), chunkContentHash: row.hash,
      inputSha256,
      inputChars: formatted.formattedText.length,
      exceedsServerCharLimit: formatted.formattedText.length > MAX_CHARS,
      tokens: null, truncatedAt512: null,
    });
    texts.push(formatted.formattedText);
  }
  const code = await exited;
  if (code !== 0) throw new Error(`PSQL_EXIT_${code}`);
  console.log(`[manifest] ${JSON.stringify(counts)}`);

  // Count without truncation using the tokenizer bytes pinned by the EPContext compile receipt.
  const tokenized = await countTokensWithPinnedTokenizer(texts, compileReceipt.tokenizerSha256!);
  tokenized.tokenCounts.forEach((n, i) => {
    eligible[i].tokens = n;
    eligible[i].truncatedAt512 = n > 512;
  });
  const tokenizer: Record<string, unknown> = {
    status: 'COUNTED',
    implementation: 'tokenizers.Tokenizer.from_file; no_truncation',
    pythonPath: path.relative(ROOT, LOCAL_TOKENIZER_PYTHON),
    tokenizerPath: path.relative(ROOT, TOKENIZER_FILE),
    tokenizerSha256: tokenized.tokenizerSha256,
    tokenizersVersion: tokenized.tokenizersVersion,
    compileReceipt: path.relative(ROOT, EP_CONTEXT_RECEIPT),
    maxTokens: MAX_TOKENS,
    truncatedAt512Semantics: 'full token count > 512',
  };

  const write = (name: string, rows: unknown[]) => {
    const body = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
    fs.writeFileSync(path.join(OUT, name), body);
    return { name, rows: rows.length, sha256: createHash('sha256').update(body).digest('hex') };
  };
  const shardsDir = path.join(OUT, 'shards');
  fs.mkdirSync(shardsDir, { recursive: true });
  const shards: { shardIndex: number; name: string; rows: number; sha256: string }[] = [];
  for (let i = 0; i < eligible.length; i += shardSize) {
    const shardIndex = Math.floor(i / shardSize);
    const slice = eligible.slice(i, i + shardSize);
    const body = slice.map((r) => JSON.stringify(r)).join('\n') + '\n';
    const name = `shards/shard-${String(shardIndex).padStart(3, '0')}.ndjson`;
    fs.writeFileSync(path.join(OUT, name), body);
    shards.push({
      shardIndex,
      name,
      rows: slice.length,
      sha256: createHash('sha256').update(body).digest('hex'),
    });
  }
  const receipt = {
    schema: 'atlas.eg2-reembed-manifest.v1',
    generatedAt: new Date().toISOString(),
    command: 'npx tsx scripts/atlas/build-eg2-reembed-manifest-readonly-v1.mts',
    missingOnly,
    titleRecipe: retitle ? 'RELATIVE_PATH' : 'BOUND_SOURCE_REF',
    shardSize,
    shardCount: shards.length,
    shards,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    scriptSha256: createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'scripts/atlas/build-eg2-reembed-manifest-readonly-v1.mts'))).digest('hex'),
    canonicalAuthority: false,
    writesPerformed: false,
    eligibilityRule: 'exact indexed path contains trimmed chunk text, CRLF normalised; card: rows with an absent src/ path match under sveltekit-frontend/ and carry boundSourceRef',
    notProven: ['source revision', 'workspace currentness', 'chunk boundaries still match the current parser', 'coverage of files not in the index'],
    promptRevision: shared.EMBEDDINGGEMMA_PROMPT_REVISION_V1,
    counts: {
      ...counts,
      eligibleFiles: new Set(eligible.map((e) => e.relativePath)).size,
      exceedsServerCharLimit: eligible.filter((e) => e.exceedsServerCharLimit).length,
      truncatedAt512: tokenizer.status === 'COUNTED' ? eligible.filter((e) => e.truncatedAt512).length : null,
      excludedElsewhereAlsoIndexedUnderFrontend: elsewhere.filter((e) => indexed.has(`sveltekit-frontend/${e.relativePath}\0${e.chunkContentHash}`)).length,
    },
    tokenizer,
    artifacts: [
      write('eligible.ndjson', eligible),
      write('excluded-matches-under-frontend.ndjson', elsewhere),
      write('excluded-invalid-unicode.ndjson', invalidUnicode),
    ],
  };
  fs.writeFileSync(path.join(OUT, 'receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`);
  console.log(JSON.stringify(receipt, null, 2));
  console.log(`[manifest] receipt ${path.join(OUT, 'receipt.json')}`);
}

main().catch((error) => { console.error(error); process.exit(1); });

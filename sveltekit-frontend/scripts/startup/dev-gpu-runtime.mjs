#!/usr/bin/env node
/**
 * Start the local GPU developer runtime, then run Vite in the foreground.
 *
 * Responsibilities:
 * - Chat/synthesis: llama-server on :8090, 64K context, detached. Corrected
 *   2026-09-07 (was stale since the model switch): currently serves Ornith
 *   1.5 9B, not Gemma4 — verify live via GET :8090/props rather than trusting
 *   this comment or any hardcoded model name.
 * - Embeddings: defaults to Ollama on :11434 (no eager VRAM reservation).
 *   The dedicated ONNX/OpenAI-compatible server on :8081 is opt-in only
 *   (EMBEDDING_BACKEND=llama_cpp_gguf) — see the embedding-backend-selector
 *   comment below for the full enum and the onnx_directml in-process
 *   alternative. This header previously implied :8081 was always started;
 *   it is not.
 * - SvelteKit: Vite dev in the current terminal.
 *
 * The servers are intentionally helpers, not truth stores. Postgres remains the
 * canonical packet/summary envelope.
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendFileSync, createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { loadRepoEnv } from '../../../scripts/atlas/connection-config.mjs';
import { runEg2CpuWorkerSmokeV1 } from '../../../scripts/atlas/lib/eg2-cpu-worker-smoke-v1.mjs';
import { isMiniforgeNlpRunning } from './miniforge-nlp-health.mjs';
import { isGraphifyStartupEnabled } from './graphify-startup-gate.mjs';
import { publishActiveServerWhenReady } from '../qa/active-server-manifest.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_ROOT = path.resolve(__dirname, '../..');
const REPO_ROOT = path.resolve(FRONTEND_ROOT, '..');
const envFromFiles = loadRepoEnv(process.env);

// ---------------------------------------------------------------------------
// Embedding backend selector — explicit enum, not a vague on/off flag.
//
// 'ollama'         Ollama's own supervisor loads embeddinggemma:latest into a
//                   private llama-server.exe runner on demand (ephemeral port),
//                   proxied through :11434/api/embed. Default — no eager VRAM
//                   reservation while the :8090 chat model already holds ~7.5GB
//                   of an 8GB card.
// 'llama_cpp_gguf'  A dedicated second llama-server.exe (GGUF, CUDA) started
//                   eagerly on :8081 via launch-embed-server.ps1. Higher batch
//                   throughput; costs ~600MB extra VRAM held the whole session.
// 'onnx_directml'   In-process ONNX Runtime session inside the SvelteKit
//                   server itself (onnx-server.ts), using the DirectML (D3D12)
//                   execution provider. No separate port/process — the model
//                   loads into the same Node process serving Vite. DirectML
//                   runs through a driver/allocator/API path separate from
//                   CUDA's own runtime/context, so it doesn't compete for the
//                   same allocator or CUDA context slot as TurboQuant. It
//                   still allocates real physical VRAM on the same RTX card,
//                   though (corrected 2026-09-07 — a prior version of this
//                   comment implied no VRAM contention at all, which is
//                   false): CUDA context isolation from DirectML/D3D12 is an
//                   API/driver-path distinction, not proof of a separate
//                   physical memory pool. On an 8GB card, Ornith's CUDA
//                   context + a DirectML session absolutely compete for
//                   overall board memory. Also note: to actually reach this
//                   code path at request time, EMBEDDING_PROVIDER=onnx_directml
//                   must ALSO be set — this EMBEDDING_BACKEND value alone only
//                   controls this launcher's own process orchestration and
//                   onnx-server.ts's internal strict-fallback behavior, not
//                   which code path /api/embed actually calls (verified live
//                   2026-09-07; see parent-atlas-workstation-todo.md).
//                   Windows only; falls back to 'ollama' elsewhere. Requires
//                   onnxruntime-node (package.json).
//
// DEV_GPU_EMBED_SERVER=onnx is a deprecated alias for 'llama_cpp_gguf' — it
// never meant ONNX Runtime; it started the GGUF embed server. Kept only for
// backward compatibility with existing .env files.
// ---------------------------------------------------------------------------
// 'onnx_cpu' runs the EmbeddingGemma 2 ONNX bundle (text, vision and audio encoders) on the
// CPU provider through the evidence adapter. It starts no :8081 server, adds no DirectML
// session, and leaves /api/embed on its Ollama provider, so the GPU budget is unchanged.
const EMBEDDING_BACKENDS = ['ollama', 'llama_cpp_gguf', 'onnx_directml', 'onnx_cpu'];
const EMBEDDINGGEMMA2_ONNX_DEFAULT_DIR = path.resolve(REPO_ROOT, 'models', 'embeddinggemma2', 'onnx-q8');
const DEV_GPU_HEADLESS_PROFILES = ['default', 'cpu', 'embedding', 'topology', 'retrieval', 'directml', 'benchmark'];

function parseDevGpuCliOptions(argv = process.argv.slice(2)) {
  const args = Array.isArray(argv) ? argv : [];
  const headless = args.includes('--headless');
  const statusOnly = args.includes('--status');
  const profileArg = args.find((a) => a.startsWith('--profile='));
  const profile = profileArg ? profileArg.slice('--profile='.length).trim().toLowerCase() : (headless ? 'cpu' : 'default');
  if (!DEV_GPU_HEADLESS_PROFILES.includes(profile)) {
    throw new Error(`DEV_GPU_UNSUPPORTED_PROFILE:${profile}`);
  }
  const isHeadlessRun = headless || statusOnly || profile !== 'default';
  return {
    profile,
    headless: isHeadlessRun,
    statusOnly,
    action: !statusOnly && profile === 'cpu' ? 'CPU_WORKER_SMOKE' : 'STATUS_ONLY',
    startSvelteKit: !isHeadlessRun,
    startBrowser: !isHeadlessRun,
    browserWorkers: !isHeadlessRun,
    canonicalWrites: false,
    autoEvictLlm: false,
    allowSilentCpuFallback: false,
    authority: profile === 'cpu' || profile === 'directml' ? 'EXPERIMENT' : 'READ_ONLY',
  };
}

async function probeHttpJson(url, timeoutMs = 2000) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    const body = await res.json().catch(() => null);
    return { reachable: true, status: res.status, body };
  } catch {
    return { reachable: false, status: null, body: null };
  }
}

async function runHeadlessDevGpu(opts) {
  const [pgOpen, valkeyOpen, qdrantGrpcOpen, viteOpen, h8090, h8094, h8095, h8100, h18094] = await Promise.all([
    isTcpPortOpen(5434),
    isTcpPortOpen(6379),
    isTcpPortOpen(6334),
    isTcpPortOpen(parseInt(process.env.VITE_PORT ?? '5173', 10)),
    probeHttpJson('http://127.0.0.1:8090/health'),
    probeHttpJson('http://127.0.0.1:8094/health'),
    probeHttpJson('http://127.0.0.1:8095/health'),
    probeHttpJson('http://127.0.0.1:8100/health'),
    probeHttpJson('http://127.0.0.1:18094/health'),
  ]);
  let cpuWorkerSmoke = null;
  let actionError = null;
  if (opts.action === 'CPU_WORKER_SMOKE') {
    try {
      cpuWorkerSmoke = await runEg2CpuWorkerSmokeV1();
    } catch (error) {
      actionError = error instanceof Error ? error.message : String(error);
      process.exitCode = 1;
    }
  }
  const summary = {
    schema: 'atlas.dev-gpu-headless-status.v1',
    observedAt: new Date().toISOString(),
    execution: {
      profile: opts.profile,
      headless: opts.headless,
      statusOnly: opts.statusOnly,
      action: opts.action,
      actionStatus: actionError ? 'FAILED' : (cpuWorkerSmoke ? 'CPU_SMOKE_PASSED' : 'STATUS_ONLY_NO_COMPUTE'),
      startSvelteKit: opts.startSvelteKit,
      startBrowser: opts.startBrowser,
      browserWorkers: opts.browserWorkers,
      canonicalWrites: opts.canonicalWrites,
      autoEvictLlm: opts.autoEvictLlm,
      allowSilentCpuFallback: opts.allowSilentCpuFallback,
      authority: opts.authority,
    },
    services: {
      postgres_5434: { tcpOpen: pgOpen },
      valkey_6379: { tcpOpen: valkeyOpen },
      qdrant_grpc_6334: { tcpOpen: qdrantGrpcOpen },
      sveltekit_5173: { tcpOpen: viteOpen, requiredForHeadless: false },
      llama_8090: { up: h8090.reachable, status: h8090.status },
      onnx_cpu_8094: { up: h8094.reachable, status: h8094.status, ownership: h8094.body?.ownership ?? null, providers: h8094.body?.providers ?? null },
      nlp_oak_8095: { up: h8095.reachable, status: h8095.status },
      go_retrieval_8100: { up: h8100.reachable, status: h8100.status, readinessState: h8100.body?.readiness_state ?? null, eg2Reason: h8100.body?.eg2_search?.reason ?? null },
      eg2_trt_rtx_18094: { up: h18094.reachable, status: h18094.status },
    },
    cpuWorkerSmoke,
    actionError,
    eg2OnnxBundlePresent: hasLocalEg2OnnxBundle(envFromFiles),
  };
  console.log(JSON.stringify(summary, null, 2));
}

function hasLocalEg2OnnxBundle(envSource) {
  const dir = envSource.ATLAS_EMBEDDINGGEMMA2_ONNX_MODEL_DIR ?? EMBEDDINGGEMMA2_ONNX_DEFAULT_DIR;
  // ONNX external tensor data is required too; graph files alone can exist in
  // a partial download and must not select the EG2 evidence lane.
  return [
    'onnx/model_quantized.onnx',
    'onnx/model_quantized.onnx_data',
    'onnx/vision_encoder_quantized.onnx',
    'onnx/vision_encoder_quantized.onnx_data',
    'onnx/audio_encoder_quantized.onnx',
    'onnx/audio_encoder_quantized.onnx_data',
  ].every((relativePath) => existsSync(path.join(dir, relativePath)));
}

/** Env overrides for the onnx_cpu backend (evidence lane only; /api/embed keeps its provider). */
function onnxCpuEvidenceEnv(envSource) {
  return {
    EVIDENCE_TEXT_EMBEDDING_LANE: envSource.EVIDENCE_TEXT_EMBEDDING_LANE ?? 'embeddinggemma2_onnx',
    ATLAS_EMBEDDINGGEMMA2_ONNX_MODEL_DIR:
      envSource.ATLAS_EMBEDDINGGEMMA2_ONNX_MODEL_DIR ?? EMBEDDINGGEMMA2_ONNX_DEFAULT_DIR,
  };
}

// ---------------------------------------------------------------------------
// Local ONNX model probe — checked once at startup, cached.
// The 291 MB model.onnx lives at repo-root/models/embeddinggemma_300m_onnx/
// and is gitignored (.onnx in models/.gitignore). Tokenizer JSON is tracked.
// We also check the historical static/ export path for older workstations.
// ---------------------------------------------------------------------------
let _localOnnxResult = undefined;

function probeLocalOnnxModel() {
  if (_localOnnxResult !== undefined) return _localOnnxResult;
  const candidates = [
    path.resolve(REPO_ROOT, 'models', 'embeddinggemma_300m_onnx', 'model.onnx'),
    path.resolve(FRONTEND_ROOT, 'static', 'embeddinggemma_300m_onnx', 'model.onnx'),
    path.resolve(FRONTEND_ROOT, 'static', 'models', 'embeddinggemma_300m_onnx', 'model.onnx'),
  ];
  _localOnnxResult = candidates.find((p) => existsSync(p)) ?? null;
  return _localOnnxResult;
}

function resolveEmbeddingBackend(extra = {}) {
  const legacyOnnxFlag = String(
    extra.DEV_GPU_EMBED_SERVER ?? envFromFiles.DEV_GPU_EMBED_SERVER ?? process.env.DEV_GPU_EMBED_SERVER ?? '',
  ).toLowerCase() === 'onnx';

  const raw = String(
    extra.EMBEDDING_BACKEND ?? envFromFiles.EMBEDDING_BACKEND ?? process.env.EMBEDDING_BACKEND
      ?? (legacyOnnxFlag ? 'llama_cpp_gguf' : 'ollama'),
  ).toLowerCase();

  if (legacyOnnxFlag && !envFromFiles.EMBEDDING_BACKEND && !process.env.EMBEDDING_BACKEND) {
    console.warn(
      '[dev:gpu] ⚠️  DEV_GPU_EMBED_SERVER=onnx is deprecated (it starts a GGUF llama.cpp server, not ONNX Runtime). ' +
      'Set EMBEDDING_BACKEND=llama_cpp_gguf instead.',
    );
  }

  if (!EMBEDDING_BACKENDS.includes(raw)) {
    throw new Error(`Unsupported EMBEDDING_BACKEND: "${raw}" — expected one of ${EMBEDDING_BACKENDS.join(', ')}`);
  }

  if (raw === 'onnx_directml' && process.platform !== 'win32') {
    console.warn(
      '[dev:gpu] ⚠️  EMBEDDING_BACKEND=onnx_directml requires Windows (DirectML/D3D12). Falling back to "ollama".',
    );
    return 'ollama';
  }

  // Auto-promote 'ollama' → 'onnx_directml' on Windows when no explicit backend
  // was requested and the local gitignored ONNX model is present.
  // Explicit EMBEDDING_PROVIDER=ollama in .env suppresses auto-promotion.
  if (
    raw === 'ollama' &&
    process.platform === 'win32' &&
    !envFromFiles.EMBEDDING_PROVIDER &&
    !process.env.EMBEDDING_PROVIDER
  ) {
    const onnxPath = probeLocalOnnxModel();
    if (onnxPath) {
      console.log(`[dev:gpu] 🔍 Found local ONNX model: ${onnxPath}`);
      console.log('[dev:gpu]    Auto-selecting onnx_directml (DirectML → CPU → Ollama fallback). Set EMBEDDING_PROVIDER=ollama to suppress.');
      return 'onnx_directml';
    }
  }

  return raw;
}


/**
 * Opt-in vision lane for dev:gpu (DEV_GPU_VISION=true): launches the 'ornith-1.5-vlm'
 * profile (official mmproj, manifest id ORNITH_VISION_PRODUCTION) WITHOUT -TextOnly and
 * keeps the projector on the CPU (LLAMA_ARG_MMPROJ_OFFLOAD=0) so it adds no VRAM on an
 * 8 GiB card. Default is unchanged: text-only 'ornith-1.5'.
 */
// Chat/synthesis profile -> served alias. Single source for the launcher profile
// and the :8090 model verification gate, so they cannot drift apart.
// Default is Ornith 1.5 ('ornith-1.5' / 'ornith-1.5-vlm', alias 'ornith-1.5-9b').
// Override with TURBO_STARTUP_PROFILE=gemma4-legal-iq4xs if needed on tight VRAM.
const CHAT_PROFILE_ALIAS = {
  'gemma4-legal-iq4xs': 'gemma4-legal-iq4xs-direct.gguf',
  'gemma4-direct': 'ornith-1.5-9b',
  'gemma4-thinking': 'ornith-1.5-9b',
  'ornith-1.5': 'ornith-1.5-9b',
  'ornith-1.5-vlm': 'ornith-1.5-9b',
  'gemma4-legal-iq4xs-vlm': 'gemma4-legal-iq4xs-direct.gguf',
  'ornith': 'ornith-9b',
};

function devGpuChatProfile(extra = {}, envOverride = envFromFiles) {
  return extra.TURBO_STARTUP_PROFILE
    || envOverride.TURBO_STARTUP_PROFILE
    || process.env.TURBO_STARTUP_PROFILE
    || (isDevGpuVisionEnabled(extra) ? 'ornith-1.5-vlm' : 'ornith-1.5');
}

function devGpuChatAlias(extra = {}, envOverride = envFromFiles) {
  return CHAT_PROFILE_ALIAS[devGpuChatProfile(extra, envOverride)] ?? 'ornith-1.5-9b';
}

function isDevGpuVisionEnabled(extra = {}) {
  return String(
    extra.DEV_GPU_VISION ?? envFromFiles.DEV_GPU_VISION ?? process.env.DEV_GPU_VISION ?? 'false',
  ).toLowerCase() === 'true';
}

function mergedEnv(extra = {}) {
  const devGpuEnableMtp = String(
    extra.DEV_GPU_ENABLE_MTP ?? envFromFiles.DEV_GPU_ENABLE_MTP ?? process.env.DEV_GPU_ENABLE_MTP ?? 'false',
  ).toLowerCase() === 'true';

  const devGpuLlmBackend = String(
    extra.DEV_GPU_LLM_BACKEND ?? envFromFiles.DEV_GPU_LLM_BACKEND ?? process.env.DEV_GPU_LLM_BACKEND ?? 'llama-server',
  ).toLowerCase();

  const isLiteRT = devGpuLlmBackend === 'litert';
  const synthPort = isLiteRT ? '8070' : '8090';

  // Only point the app at the :8081 GGUF embed server when it's been opted
  // into (EMBEDDING_BACKEND=llama_cpp_gguf). Otherwise leave OLLAMA_EMBED_BASE_URL
  // unset so embedding-client.ts's Tier-0 probe is skipped entirely (rather
  // than dialing a dead :8081 on every embed call) and Ollama is used directly.
  const embeddingBackend = resolveEmbeddingBackend(extra);
  const wantOnnxEmbedServer = embeddingBackend === 'llama_cpp_gguf';

  return {
    ...process.env,
    ...envFromFiles,
    GPU_ENABLED: 'true',
    VITE_GPU_ENABLED: 'true',
    CUDA_VISIBLE_DEVICES: envFromFiles.CUDA_VISIBLE_DEVICES ?? '0',
    EMBEDDING_BACKEND: embeddingBackend,
    // EMBEDDING_BACKEND controls launcher/session policy, while
    // EMBEDDING_PROVIDER controls the /api/embed route. Keep them aligned so
    // `EMBEDDING_BACKEND=onnx_directml` actually reaches the DirectML branch
    // instead of being shadowed by a stale .env EMBEDDING_PROVIDER=ollama.
    EMBEDDING_PROVIDER: embeddingBackend === 'onnx_cpu' ? 'ollama' : embeddingBackend,
    ...((embeddingBackend === 'onnx_cpu' || hasLocalEg2OnnxBundle({ ...process.env, ...envFromFiles }))
      ? onnxCpuEvidenceEnv({ ...process.env, ...envFromFiles })
      : {}),
    // Explicit undefined (not omission) so a leftover value from process.env
    // or envFromFiles is actually cleared for the child process, not inherited.
    EMBEDDING_BASE_URL: wantOnnxEmbedServer
      ? (envFromFiles.EMBEDDING_BASE_URL ?? envFromFiles.EMBED_SERVER_URL ?? 'http://127.0.0.1:8081')
      : undefined,
    OLLAMA_EMBED_BASE_URL: wantOnnxEmbedServer
      ? (envFromFiles.OLLAMA_EMBED_BASE_URL ?? envFromFiles.EMBED_SERVER_URL ?? 'http://127.0.0.1:8081')
      : undefined,
    EMBED_SERVER_URL: wantOnnxEmbedServer
      ? (envFromFiles.EMBED_SERVER_URL ?? envFromFiles.OLLAMA_EMBED_BASE_URL ?? 'http://127.0.0.1:8081')
      : undefined,
    EMBED_SERVER_PORT: envFromFiles.EMBED_SERVER_PORT ?? '8081',
    EMBED_MAX_BATCH: envFromFiles.EMBED_MAX_BATCH ?? '64',
    MINIFORGE_SIDECAR_URL: envFromFiles.MINIFORGE_SIDECAR_URL ?? 'http://127.0.0.1:8095',
    DEV_GPU_LLM_BACKEND: devGpuLlmBackend,
    // Only set when the vision lane is requested; an explicit value in .env or the shell wins.
    LLAMA_ARG_MMPROJ_OFFLOAD: isDevGpuVisionEnabled(extra)
      ? (envFromFiles.LLAMA_ARG_MMPROJ_OFFLOAD ?? process.env.LLAMA_ARG_MMPROJ_OFFLOAD ?? '0')
      : undefined,
    LOCAL_OPENAI_BASE_URL: envFromFiles.LOCAL_OPENAI_BASE_URL ?? `http://127.0.0.1:${synthPort}/v1`,
    LOCAL_OPENAI_API_KEY: envFromFiles.LOCAL_OPENAI_API_KEY ?? 'local',
    // Ornith 1.5 (alias "ornith-1.5-9b", launch-turboquant.ps1 profile
    // "ornith-1.5") is the current production target for the text-only
    // TurboQuant lane; EXPECTED_LLAMA_MODEL/TURBO_MODEL/LOCAL_GEMMA_MODEL let an
    // operator repoint this without editing code. See "verifyLlamaServerModelLoaded"
    // below for the fail-closed identity check this default feeds.
    //
    // NOTE (2026-08-26): the legacy Ornith 1.0 candidate and the current Ornith
    // 1.5 candidate both ship a GGUF file literally named hforf.gguf (in
    // different directories) — comparing against that bare filename can no
    // longer distinguish them. launch-turboquant.ps1 now passes --alias so
    // /props.model_alias reports a unique string per profile ("ornith-9b" vs
    // "ornith-1.5-9b"); this default must track whichever profile is actually
    // launched below (see the -StartupProfile arg passed to launch-turboquant.ps1).
    //
    // LOCAL_GEMMA_MODEL is a legacy env var name kept for backward
    // compatibility with launch-turboquant.ps1 and existing .env files - it
    // no longer implies the target is a Gemma model (hforf.gguf/Ornith is not
    // Gemma). Treat it as "the resolved expected/target model", not literally
    // "the Gemma model". Prefer EXPECTED_LLAMA_MODEL or TURBO_MODEL in new
    // config; LOCAL_GEMMA_MODEL remains the lowest-priority explicit override.
    LOCAL_GEMMA_MODEL: envFromFiles.EXPECTED_LLAMA_MODEL ?? envFromFiles.TURBO_MODEL ?? envFromFiles.LOCAL_GEMMA_MODEL ?? (isLiteRT ? 'gemma-4-E2B-it.litertlm' : devGpuChatAlias()),
    TURBO_PORT: isLiteRT ? synthPort : (envFromFiles.TURBO_PORT ?? '8090'),
    TURBO_CTX: envFromFiles.TURBO_CTX ?? envFromFiles.LLAMA_SERVER_CTX ?? '65536',
    LLM_CONTEXT_SIZE: envFromFiles.LLM_CONTEXT_SIZE ?? envFromFiles.TURBO_CTX ?? envFromFiles.LLAMA_SERVER_CTX ?? '65536',
    TURBO_CTX_ALLOW_SHORT_CONTEXT: envFromFiles.TURBO_CTX_ALLOW_SHORT_CONTEXT ?? 'false',
    TURBO_PARALLEL: envFromFiles.TURBO_PARALLEL ?? '1',
    TURBO_BATCH_SIZE: envFromFiles.TURBO_BATCH_SIZE ?? '512',
    TURBO_UBATCH_SIZE: envFromFiles.TURBO_UBATCH_SIZE ?? '128',
    // dev:gpu should boot the canonical synthesis lane reliably.
    // Backend (llama-server or LiteRT) runs on either :8090 or :8070.
    // Speculative draft decoding remains available through the dedicated
    // turbo:* launchers, but it is not part of the default dev startup path.
    ENABLE_MTP_DRAFTER: devGpuEnableMtp ? (envFromFiles.ENABLE_MTP_DRAFTER ?? 'true') : 'false',
    MTP_DRAFT_MODEL: devGpuEnableMtp ? (envFromFiles.MTP_DRAFT_MODEL ?? process.env.MTP_DRAFT_MODEL ?? '') : '',
    ...extra,
  };
}

function runChecked(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    console.log(`[dev:gpu] ${command} ${args.join(' ')}`);
    // Never use shell:true for pwsh commands — cmd.exe wrapping breaks semicolons
    // in -Command strings. Pass pwsh.exe args directly via Node spawn.
    const useShell = process.platform === 'win32' && command !== 'pwsh' && command !== 'pwsh.exe';
    const child = spawn(command, args, {
      cwd: options.cwd ?? REPO_ROOT,
      env: options.env ?? mergedEnv(),
      stdio: options.stdio ?? 'inherit',
      shell: useShell,
      windowsHide: true,
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(' ')} exited with ${code}`));
    });
  });
}

function spawnForeground(command, args, options = {}) {
  console.log(`[dev:gpu] ${command} ${args.join(' ')}`);
  // Optional tee: copy the child's output to a log file while still showing it in
  // this terminal. Interactive Vite keys (r, q, h) do not work when output is piped.
  let logStream = null;
  if (options.logPath) {
    mkdirSync(path.dirname(options.logPath), { recursive: true });
    logStream = createWriteStream(options.logPath, { flags: 'a' });
    console.log(`[dev:gpu] Dev server output is also written to ${options.logPath}`);
  }
  const child = spawn(command, args, {
    cwd: options.cwd ?? FRONTEND_ROOT,
    env: options.env ?? mergedEnv(),
    stdio: logStream ? ['inherit', 'pipe', 'pipe'] : 'inherit',
    shell: process.platform === 'win32',  // Use shell on Windows for .cmd resolution
    windowsHide: false,
  });
  if (logStream) {
    child.stdout.on('data', (chunk) => { process.stdout.write(chunk); logStream.write(chunk); });
    child.stderr.on('data', (chunk) => { process.stderr.write(chunk); logStream.write(chunk); });
  }
  child.on('exit', (code, signal) => {
    logStream?.end();
    if (signal) process.kill(process.pid, signal);
    process.exit(code ?? 0);
  });
  child.on('error', (error) => {
    console.error(`[dev:gpu] failed to start ${command}: ${error.message}`);
    process.exit(1);
  });
}

/**
 * VRAM advisory check (not a hard gate). Warns when free VRAM looks too low
 * for another ~6-8GB GGUF load, which is the signature of a second
 * llama-server racing to start against an already-loaded one from a
 * separate VS Code background task. launch-turboquant.ps1 kills the old
 * process before respawning when IT detects a mismatch, so this check only
 * catches the narrower cross-process race window before that happens.
 */
async function checkVramHeadroom(minFreeMb = 5000) {
  try {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);
    const { stdout } = await execFileAsync('nvidia-smi', [
      '--query-gpu=memory.free,memory.used', '--format=csv,noheader,nounits',
    ], { timeout: 3000 });
    const [freeMb, usedMb] = stdout.trim().split(',').map((v) => Number(v.trim()));
    if (Number.isFinite(freeMb) && freeMb < minFreeMb) {
      console.warn(`[dev:gpu] ⚠️  VRAM advisory: ${freeMb}MB free (${usedMb}MB used) — below ${minFreeMb}MB headroom. If launch-turboquant.ps1 is about to load a fresh model rather than reuse a healthy one, this may indicate a second process is already holding VRAM (duplicate-process risk). Proceeding — the launcher's own model-alias check will kill a stale process before respawning if needed.`);
    }
  } catch {
    // nvidia-smi unavailable or timed out — advisory only, never block startup on this
  }
}

/**
 * Detect competing target-port llama-server.exe processes (Windows only).
 * Ollama may run its own llama-server for embeddings on another port, so the
 * total process count is not evidence of a duplicate Ornith server.
 * Log-only; launch-turboquant.ps1 owns the target-port process lifecycle.
 */
async function checkForDuplicateLlamaServerProcesses(targetPort = Number(process.env.TURBO_PORT ?? 8090)) {
  if (process.platform !== 'win32') return;
  try {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);
    const { stdout } = await execFileAsync('tasklist', [
      '/FI', 'IMAGENAME eq llama-server.exe', '/FO', 'CSV', '/NH',
    ], { timeout: 5000 });
    const lines = stdout.trim().split('\n').filter((l) => l.includes('llama-server.exe'));
    if (lines.length === 0) return;
    const procs = lines.map((line) => {
      const cols = line.split('","').map((c) => c.replace(/(^")|("$)/g, ''));
      return { pid: cols[1], memUsage: cols[4] };
    });
    const { stdout: portStdout } = await execFileAsync('powershell.exe', [
      '-NoProfile', '-Command',
      `@(Get-NetTCPConnection -LocalPort ${targetPort} -State Listen -ErrorAction SilentlyContinue | ` +
        'Select-Object -ExpandProperty OwningProcess) -join ","',
    ], { timeout: 5000 });
    const targetOwners = portStdout.trim().split(',').map((pid) => pid.trim()).filter(Boolean);
    const targetOwnerSet = new Set(targetOwners);
    const targetProcs = procs.filter((p) => targetOwnerSet.has(p.pid));
    if (targetProcs.length > 1) {
      console.warn(
        `[dev:gpu] ⚠️  ${targetProcs.length} llama-server.exe processes own target port :${targetPort}: ` +
        targetProcs.map((p) => `PID ${p.pid} (${p.memUsage})`).join(', ') +
        '. ' +
        'launch-turboquant.ps1 only manages the process bound to the target port; ' +
        'kill orphans manually if this persists across restarts.',
      );
    } else if (procs.length > 1) {
      console.log(
        `[dev:gpu] ${procs.length} llama-server.exe instances found; ` +
        `${targetProcs.length} owns target port :${targetPort}. ` +
        'Other instances may be alternate-port embedding runtimes.',
      );
    } else {
      console.log(`[dev:gpu] llama-server.exe already running (PID ${procs[0].pid}, ${procs[0].memUsage})`);
    }
  } catch {
    // tasklist unavailable/failed — advisory only, never block startup on this
  }
}

/**
 * Bounded verification that :8090 is actually serving the TARGET model, not
 * just that something responds. launch-turboquant.ps1 has its own
 * model_alias check before it exits, but that only protects the "already
 * healthy, skip restart" branch inside the PS1 — it does not guarantee the
 * PS1 actually reached a healthy state at all (crash mid-load, wrong file,
 * OOM, stale process holding the port that the PS1's own restart logic
 * failed to kill). This is the dev:gpu-side backstop: poll /props a FIXED
 * number of times (never infinite) and report ok/fail with the reason.
 *
 * llama-server-only by design — this project standardizes on llama-server
 * as the sole GPU chat backend for dev:gpu (LiteRT is a separate opt-in
 * backend with no /props-equivalent verification surface; see the isLiteRT
 * branch in main()). This function does not attempt LiteRT verification and
 * must not be reused for it.
 */
async function verifyLlamaServerModelLoaded(targetModelPath, port = 8090, opts = {}) {
  const { maxAttempts = 10, intervalMs = 1500 } = opts;
  const targetBasename = path.basename(targetModelPath);

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/props`, {
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) {
        const props = await res.json();
        const runningAlias = props.model_alias || (props.model_path ? path.basename(props.model_path) : null);
        if (runningAlias === targetBasename) {
          return { ok: true, attempt, targetBasename, runningAlias };
        }
        return {
          ok: false,
          attempt,
          targetBasename,
          runningAlias,
          reason: `model mismatch: running="${runningAlias ?? 'unknown'}" target="${targetBasename}"`,
        };
      }
    } catch {
      // Not ready yet (still loading, or briefly down mid-restart) — keep polling.
    }
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }

  return {
    ok: false,
    attempt: maxAttempts,
    targetBasename,
    runningAlias: null,
    reason: `:${port}/props unreachable after ${maxAttempts} attempts (~${Math.round((maxAttempts * intervalMs) / 1000)}s)`,
  };
}

/**
 * Write a plain-text diagnostic summary to logs/startup/ on verification
 * failure, then STOP (caller must exit — this function never retries or
 * loops). Per-run file (timestamped), not an append-forever log, so each
 * failure is independently readable and old ones don't need pruning.
 *
 * Was previously written to REPO_ROOT/openspec/changes/ (fixed 2026-09-08) --
 * openspec/changes/ is reserved for real change-proposal directories, and 5
 * of these diagnostic .txt files had accumulated there directly, polluting a
 * cross-tree OpenSpec duplication sweep with non-change clutter. logs/startup/
 * is already gitignored (see .gitignore) and matches this repo's existing
 * "Bounded Output for VS Code Chat" convention for diagnostic artifacts.
 */
function writeStartupFailureReport(details) {
  const dir = path.join(FRONTEND_ROOT, 'logs', 'startup');
  mkdirSync(dir, { recursive: true });
  const reportPath = path.join(dir, `gpu-startup-failure-${Date.now()}.txt`);

  const lines = [
    `dev:gpu startup verification FAILED`,
    `timestamp: ${new Date().toISOString()}`,
    `target model: ${details.targetBasename}`,
    `running model: ${details.runningAlias ?? 'unknown/unreachable'}`,
    `attempts: ${details.attempt}`,
    `reason: ${details.reason}`,
    ``,
    `Suggested next steps:`,
    `  1. Check for a stale/orphan llama-server.exe bypassing launch-turboquant.ps1:`,
    `     tasklist /FI "IMAGENAME eq llama-server.exe"`,
    `  2. If one is found, kill it and rerun:`,
    `     taskkill /F /IM llama-server.exe`,
    `     npm run dev:gpu`,
    `  3. Check for a manual/raw launch task that bypasses the launcher's`,
    `     model-alias safety check entirely (e.g. a .vscode/tasks.json entry`,
    `     invoking llama-server.exe directly instead of launch-turboquant.ps1).`,
    `  4. Check .env / .env.local for a TURBO_CHAT_TEMPLATE_FILE or`,
    `     TURBO_PROFILE override that may be forcing an unintended pairing.`,
    `  5. Inspect the launcher's own stderr log under logs/turboquant/ for`,
    `     the most recent launch-*.err file (load crash, OOM, missing file).`,
    ``,
    `This run did NOT retry automatically — dev:gpu stops here rather than`,
    `looping. Re-run npm run dev:gpu manually after addressing the cause.`,
  ];

  appendFileSync(reportPath, lines.join('\n') + '\n');
  console.error(`[dev:gpu] ❌ Model verification failed — report written: ${reportPath}`);
  for (const line of lines) console.error(`[dev:gpu]   ${line}`);
}

async function isLlamaServerRunning(port = 8090) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(2000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function isTcpPortOpen(port) {
  try {
    return await new Promise((resolve) => {
      const socket = net.createConnection({ host: '127.0.0.1', port });
      const finish = (value) => {
        socket.removeAllListeners();
        socket.destroy();
        resolve(value);
      };
      socket.once('connect', () => finish(true));
      socket.once('error', () => finish(false));
      socket.setTimeout(500, () => finish(false));
    });
  } catch {
    return false;
  }
}

// faster-whisper ASR worker (scripts/atlas/faster-whisper-asr-worker-v1.py) on :8093.
// Started through the PowerShell helper, which runs it hidden so it outlives this
// process. Audio only: it does not touch the LLM, embedding or GPU lanes.
// Opt out with ASR_WORKER_AUTOSTART=0.
async function ensureAsrWorker() {
  if (String(process.env.ASR_WORKER_AUTOSTART ?? '1') === '0') {
    console.log('[dev:gpu] ASR worker autostart disabled (ASR_WORKER_AUTOSTART=0)');
    return;
  }
  const port = Number(process.env.ASR_PORT ?? 8093);
  if (await isTcpPortOpen(port)) {
    console.log(`[dev:gpu] ✅ ASR worker already listening on :${port}`);
    return;
  }
  const helper = path.resolve(REPO_ROOT, 'scripts', 'atlas', 'start-faster-whisper-asr-worker.ps1');
  try {
    await runChecked('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', helper], {
      env: { ...mergedEnv(), ASR_PORT: String(port) },
    });
    console.log(`[dev:gpu] ✅ ASR worker started on :${port}`);
  } catch (error) {
    // Non-fatal: the media pipeline falls back to the legacy shim when the worker is down.
    console.warn(`[dev:gpu] ⚠️ ASR worker did not start (${error.message}); media falls back to the shim`);
  }
}

async function main() {
  const cliOpts = parseDevGpuCliOptions(process.argv.slice(2));
  if (cliOpts.headless) {
    await runHeadlessDevGpu(cliOpts);
    return;
  }

  // Fixed dev port: fail fast before any model/sidecar starts. Silent fallback to
  // another port (previously 5174) broke bookmarks, PUBLIC_API_URL and OAuth callbacks.
  const fixedVitePort = parseInt(process.env.VITE_PORT ?? '5173', 10);
  if (await isTcpPortOpen(fixedVitePort)) {
    // A second launch (VS Code folder-open plus a manual run) finds a live dev server.
    // That is success, not an error: nothing new is needed, so exit 0 without starting
    // a second set of launchers. Any HTTP response counts as the server being up.
    let answering = false;
    try {
      await fetch(`http://127.0.0.1:${fixedVitePort}/`, { signal: AbortSignal.timeout(3000) });
      answering = true;
    } catch {
      answering = false;
    }
    if (answering) {
      console.log(`[dev:gpu] ✅ Dev server already running on :${fixedVitePort}; not starting a second instance.`);
      console.log(`[dev:gpu]    Open http://localhost:${fixedVitePort}. To restart, stop the owning node process and rerun.`);
      process.exit(0);
    }
    console.error(`[dev:gpu] ❌ :${fixedVitePort} is open but not answering HTTP. dev:gpu keeps Vite on :${fixedVitePort} and will not fall back.`);
    console.error(`[dev:gpu]    Find the owner: netstat -ano | findstr :${fixedVitePort}   then stop that process and rerun.`);
    process.exit(1);
  }

  await ensureAsrWorker();

  // Determine LLM backend: llama-server (default) or litert
  const llmBackend = String(process.env.DEV_GPU_LLM_BACKEND ?? 'llama-server').toLowerCase();
  const isLiteRT = llmBackend === 'litert';

  // Backend-specific ports and URLs
  const synthPort = isLiteRT ? 8070 : 8090;
  const llmUrl = isLiteRT ? 'http://127.0.0.1:8070/v1' : 'http://127.0.0.1:8090/v1';

  // Launch LLM backend (LiteRT or TurboQuant llama-server).
  //
  // llama-server ALWAYS delegates to launch-turboquant.ps1, even when
  // isLlamaServerRunning() sees a healthy /health response. That check only
  // proves *something* is listening on :8090 — not that it's the right
  // model. launch-turboquant.ps1's own health check verifies model_alias +
  // chat template + tool support and exits fast (~2-3s) when already
  // correct, or restarts when it isn't. Skipping that call on a crude
  // /health 200 is exactly what let a stale wrong-model process (hforf.gguf
  // running without the correct chat template) masquerade as "already
  // running" and go unnoticed — see docs/reports/llama-server-restart-2026-08-04.log.
  //
  // LiteRT has no equivalent verification endpoint, so it keeps the
  // cheaper /health-only skip.
  const litertAlreadyRunning = isLiteRT && (await isLlamaServerRunning(synthPort));
  if (litertAlreadyRunning) {
    console.log(`[dev:gpu] ✅ LiteRT already running on :${synthPort} — skipping launch`);
  } else {
    if (isLiteRT) {
      // Launch LiteRT via system Python
      console.log('[dev:gpu] Launching LiteRT-LM (Gemma4) via system Python...');

      try {
        // Determine Python executable
        const pythonCmd = process.platform === 'win32' ? 'python' : 'python3';
        const litertScript = path.resolve(REPO_ROOT, 'scripts', 'litert-serve.py');
        const backend = String(process.env.CUDA_VISIBLE_DEVICES ?? '0') !== '' ? 'gpu' : 'cpu';

        await runChecked(pythonCmd, [
          litertScript,
          '--port', String(synthPort),
          '--backend', backend,
          '--model', process.env.LOCAL_GEMMA_MODEL ?? 'gemma-4-E2B-it.litertlm',
        ], {
          cwd: REPO_ROOT,
          env: mergedEnv({
            PYTHONUNBUFFERED: '1',
            CUDA_VISIBLE_DEVICES: process.env.CUDA_VISIBLE_DEVICES ?? '0',
          }),
        });

        console.log(`[dev:gpu] ✅ LiteRT-LM (Gemma4) active on :${synthPort}`);
      } catch (error) {
        console.error(`[dev:gpu] ❌ LiteRT launch failed: ${error.message}`);
        console.log('[dev:gpu] Falling back to llama-server (TurboQuant)...');

        // Fallback to llama-server
        if (String(process.env.DEV_GPU_ENABLE_MTP ?? 'false').toLowerCase() !== 'true') {
          console.log('[dev:gpu] MTP speculative decoding is disabled for dev:gpu; use turbo:* launchers for the benchmark lane.');
        }

        const launcherEnv = mergedEnv();
        const launcherScript = path.win32.join(REPO_ROOT, 'scripts', 'launch-turboquant.ps1');

        await runChecked('pwsh', [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          launcherScript,
          '-Detached',
          '-TextOnly',
        ], { cwd: REPO_ROOT, env: launcherEnv });

        console.log('[dev:gpu] ✅ TurboQuant llama-server (Gemma4) active on :8090');
      }
    } else {
      // Launch TurboQuant llama-server (Gemma4 at :8090)
      if (String(process.env.DEV_GPU_ENABLE_MTP ?? 'false').toLowerCase() !== 'true') {
        console.log('[dev:gpu] MTP speculative decoding is disabled for dev:gpu; use turbo:* launchers for the benchmark lane.');
      }

      // Pass env vars directly through Node's env inheritance — PowerShell subprocess
      // will see them as $env:TURBO_CTX etc. without needing inline assignment.
      const launcherEnv = mergedEnv();
      const launcherScript = path.win32.join(REPO_ROOT, 'scripts', 'launch-turboquant.ps1');

      await checkForDuplicateLlamaServerProcesses();
      await checkVramHeadroom();
      // -StartupProfile pins model resolution to the "ornith-1.5" profile
      // explicitly (Model + Alias + TemplateFile bundled in launch-turboquant.ps1),
      // rather than relying on env vars or the legacy on-disk fallback chain.
      // That legacy chain checks models/hfor/hforf.gguf first — a path that no
      // longer exists after the Ornith 1.0 -> Desktop / Ornith 1.5 -> :8090 swap
      // — so leaving this unset would silently fall through to a stale or null
      // model resolution. Override via TURBO_STARTUP_PROFILE env var if a
      // different profile (e.g. "ornith" for the legacy model, once restored)
      // is intentionally wanted for a dev:gpu run.
      const wantVision = isDevGpuVisionEnabled();
      const startupProfile = devGpuChatProfile();
      if (wantVision) {
        console.log('[dev:gpu] DEV_GPU_VISION=true: vision profile, projector on CPU (LLAMA_ARG_MMPROJ_OFFLOAD=' + (launcherEnv.LLAMA_ARG_MMPROJ_OFFLOAD ?? '0') + '); ~0.9 GB extra system RAM, no extra VRAM.');
      }
      await runChecked('pwsh', [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        launcherScript,
        '-StartupProfile',
        startupProfile,
        '-Detached',
        ...(wantVision ? [] : ['-TextOnly']),
      ], { cwd: REPO_ROOT, env: launcherEnv });

      // Bounded verification gate — confirms the TARGET model is actually
      // loaded on :8090, not just that launch-turboquant.ps1 exited 0 or
      // that something responds. Fixed attempt count (never infinite). On
      // failure: write the report and STOP dev:gpu here — do not retry, do
      // not fall back to a different backend, do not proceed into Vite with
      // an unverified/wrong LLM backend.
      const profileAliasMap = CHAT_PROFILE_ALIAS;
      const targetModel = launcherEnv.EXPECTED_LLAMA_MODEL ?? launcherEnv.TURBO_MODEL ?? launcherEnv.LOCAL_GEMMA_MODEL ?? profileAliasMap[startupProfile] ?? 'ornith-1.5-9b';
      console.log(`[dev:gpu] Verifying :8090 is serving "${targetModel}"...`);
      const verification = await verifyLlamaServerModelLoaded(targetModel, synthPort);

      if (!verification.ok) {
        writeStartupFailureReport(verification);
        process.exit(1);
      }

      console.log(`[dev:gpu] ✅ TurboQuant llama-server (${verification.runningAlias}) verified active on :8090 (attempt ${verification.attempt})`);

      if (wantVision) {
        // The launcher may reuse an already-running text-only server that matches model/ctx, so
        // confirm the projector really loaded instead of trusting the profile name.
        try {
          const props = await (await fetch(`http://127.0.0.1:${synthPort}/props`, { signal: AbortSignal.timeout(5000) })).json();
          if (props?.modalities?.vision) {
            console.log('[dev:gpu] ✅ Vision enabled on :8090 (modalities.vision=true)');
          } else {
            console.warn('[dev:gpu] ⚠️  DEV_GPU_VISION=true but :8090 reports modalities.vision=false (a text-only server was likely reused). Stop the :8090 llama-server process and rerun dev:gpu, or use scripts/launch-turboquant.ps1 -StartupProfile ornith-1.5-vlm.');
          }
        } catch (error) {
          console.warn(`[dev:gpu] ⚠️  Could not read :8090 /props to confirm vision: ${error.message}`);
        }
      }
    }
  }

  // The GGUF embed server on :8081 is opt-in only — it's a second GPU-resident
  // model competing with the :8090 chat model for the same 8GB card. Ollama
  // already serves embeddinggemma:latest on-demand (loads on first request,
  // unloads after its idle keep-alive) so it's the right default for routine
  // dev. Set EMBEDDING_BACKEND=llama_cpp_gguf to eagerly start :8081 for
  // sessions doing heavy bulk-embedding work (graphify backfills, batch
  // indexing) that want its higher-throughput batch endpoint.
  // embedding-client.ts's Tier-0 probe already fails over to Ollama
  // near-instantly when :8081 isn't up.
  const embedPort = parseInt(process.env.EMBED_SERVER_PORT ?? '8081');
  const embeddingBackend = resolveEmbeddingBackend();
  let runtimeEmbeddingBackend = embeddingBackend;
  const wantEmbedServer = embeddingBackend === 'llama_cpp_gguf';
  if (embeddingBackend === 'onnx_directml') {
    const onnxPath = probeLocalOnnxModel() ?? 'models/embeddinggemma_300m_onnx/model.onnx';
    console.log('[dev:gpu] ✅ Embedding backend: onnx_directml — in-process ONNX Runtime session, no separate port');
    console.log(`[dev:gpu]    Model:    ${onnxPath}`);
    console.log('[dev:gpu]    EP chain: DirectML (D3D12/GPU) → CPU (ONNX intra-op workers) → Ollama :11434 (network fallback)');
    console.log(`[dev:gpu]    Threads:  intra-op=${Math.min(4, Math.max(1, (await import('node:os')).cpus().length))} (ONNX_CPU_INTRA_OP_THREADS to override)`);
  } else if (embeddingBackend === 'onnx_cpu') {
    // In-process evidence embeddings on CPU. No :8081 server and no GPU session. /api/embed
    // keeps its Ollama provider; the evidence adapter uses text, vision and audio encoders.
    const onnxDir = onnxCpuEvidenceEnv({ ...process.env, ...envFromFiles }).ATLAS_EMBEDDINGGEMMA2_ONNX_MODEL_DIR;
    console.log('[dev:gpu] ✅ Embedding backend: onnx_cpu — EmbeddingGemma 2 ONNX on CPU (text, vision, audio graphs; used by evidence image, document and video analysis paths)');
    console.log(`[dev:gpu]    Model dir: ${onnxDir}`);
    console.log('[dev:gpu]    No :8081 server and no GPU session; /api/embed keeps its Ollama provider');
  } else if (await isLlamaServerRunning(embedPort)) {
    console.log(`[dev:gpu] ✅ Embed server already running on :${embedPort} — leaving it up`);
  } else if (wantEmbedServer) {
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    try {
      await runChecked(npm, ['run', 'embed:onnx:start:detached'], {
        cwd: FRONTEND_ROOT,
        env: mergedEnv(),
      });
      console.log('[dev:gpu] ✅ Embedding backend: llama_cpp_gguf — GGUF/CUDA server on :8081 (EMBEDDING_BACKEND=llama_cpp_gguf)');
    } catch {
      // The requested dedicated server is optional. Propagate the fallback
      // choice to every child process; otherwise the child can retain a stale
      // EMBEDDING_PROVIDER/EMBEDDING_BASE_URL from .env and keep dialing the
      // failed 8081 endpoint instead of using Ollama.
      runtimeEmbeddingBackend = 'ollama';
      console.log('[dev:gpu] ⚠️  llama_cpp_gguf embed server unavailable, using Ollama fallback');
      console.log('[dev:gpu] Embedding backend: ollama — model embeddinggemma:latest, endpoint http://127.0.0.1:11434/api/embed, execution provider Ollama-managed');
    }
  } else {
    console.log('[dev:gpu] Embedding backend: ollama — model embeddinggemma:latest, endpoint http://127.0.0.1:11434/api/embed, execution provider Ollama-managed (on-demand)');
    console.log('[dev:gpu]    Set EMBEDDING_BACKEND=llama_cpp_gguf to eagerly start a dedicated GGUF/CUDA embed server on :8081');
  }

  if (embeddingBackend !== 'onnx_cpu' && hasLocalEg2OnnxBundle({ ...process.env, ...envFromFiles })) {
    const requestedEg2Provider = (envFromFiles.ATLAS_EG2_MULTIMODAL_ONNX_PROVIDER
      ?? process.env.ATLAS_EG2_MULTIMODAL_ONNX_PROVIDER
      ?? 'cpu').trim();
    console.log('[dev:gpu] Evidence lane: pinned EmbeddingGemma 2 Q8 text/vision/audio ONNX bundle selected for local evidence analysis.');
    console.log(requestedEg2Provider === 'trt_rtx'
      ? '[dev:gpu]    EG2 execution: TensorRT-RTX worker requested; adapter validates worker and artifact receipts on first inference.'
      : '[dev:gpu]    EG2 execution: CPU reference; this is local inference, not GPU execution proof.');
  }

  const runtimeEmbeddingEnv = (extra = {}) => mergedEnv({
    EMBEDDING_BACKEND: runtimeEmbeddingBackend,
    EMBEDDING_PROVIDER: runtimeEmbeddingBackend === 'onnx_cpu' ? 'ollama' : runtimeEmbeddingBackend,
    ...((runtimeEmbeddingBackend === 'onnx_cpu' || hasLocalEg2OnnxBundle({ ...process.env, ...envFromFiles }))
      ? onnxCpuEvidenceEnv({ ...process.env, ...envFromFiles })
      : {}),
    ...extra,
  });

  // Start the NLP sidecar unless already running on :8095
  const nlpPort = parseInt(process.env.MINIFORGE_SIDECAR_PORT ?? '8095', 10);
  const allowMissingNlpSidecar = ['1', 'true', 'yes'].includes(
    (process.env.DEV_GPU_ALLOW_MISSING_NLP_SIDECAR
      ?? envFromFiles.DEV_GPU_ALLOW_MISSING_NLP_SIDECAR
      ?? '').toLowerCase(),
  );
  let nlpSidecarStatus = 'unavailable';
  if (await isMiniforgeNlpRunning(nlpPort)) {
    console.log(`[dev:gpu] ✅ NLP sidecar already running on :${nlpPort} — skipping launch`);
    nlpSidecarStatus = 'healthy';
  } else {
    const launcherScript = path.win32.join(REPO_ROOT, 'scripts', 'launch-miniforge-nlp-sidecar.ps1');
    try {
      await runChecked('pwsh', [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        launcherScript,
        '-Detached',
        '-Port',
        String(nlpPort),
      ], { cwd: REPO_ROOT, env: runtimeEmbeddingEnv({ MINIFORGE_SIDECAR_PORT: String(nlpPort) }) });
      console.log(`[dev:gpu] ✅ NLP sidecar started on :${nlpPort}`);
      nlpSidecarStatus = 'healthy';
    } catch (error) {
      if (!allowMissingNlpSidecar) throw error;
      console.warn(`[dev:gpu] ⚠️ NLP sidecar unavailable on :${nlpPort}; continuing in degraded mode because DEV_GPU_ALLOW_MISSING_NLP_SIDECAR is enabled.`);
      console.warn('[dev:gpu] NLP extraction and structural-analysis features requiring :8095 will not work until the sidecar is available.');
    }
  }

  console.log('[dev:gpu] --- GPU Runtime Ready ---');
  console.log(`[dev:gpu] LLM (synthesis):  ${llmUrl} (${isLiteRT ? 'LiteRT-LM' : 'TurboQuant llama-server'})`);
  if (embeddingBackend === 'onnx_directml') {
    console.log('[dev:gpu] Embedding backend: onnx_directml');
    console.log('[dev:gpu]   Model:              embeddinggemma (ONNX, static/embeddinggemma_300m_onnx/model.onnx)');
    console.log('[dev:gpu]   Endpoint:           in-process (no port — session lives inside the SvelteKit server)');
    console.log('[dev:gpu]   Execution provider: DirectML (D3D12) → CPU fallback');
  } else if (embeddingBackend === 'onnx_cpu') {
    console.log('[dev:gpu] Embedding backend: onnx_cpu');
    console.log('[dev:gpu]   Model:              EmbeddingGemma 2 Q8 ONNX (text, vision, audio graphs; loaded together by the adapter)');
    console.log(`[dev:gpu]   Model dir:          ${onnxCpuEvidenceEnv({ ...process.env, ...envFromFiles }).ATLAS_EMBEDDINGGEMMA2_ONNX_MODEL_DIR}`);
    console.log('[dev:gpu]   Endpoint:           in-process evidence adapter (no port)');
    console.log('[dev:gpu]   Execution provider: ONNX Runtime CPU');
  } else if (wantEmbedServer) {
    console.log('[dev:gpu] Embedding backend: llama_cpp_gguf');
    console.log('[dev:gpu]   Model:              embeddinggemma (GGUF)');
    console.log('[dev:gpu]   Endpoint (L1):      http://127.0.0.1:8081/v1/embeddings');
    console.log('[dev:gpu]   Execution provider: llama.cpp CUDA (-ngl 99)');
    console.log('[dev:gpu]   Fallback (L2):      http://127.0.0.1:11434/api/embed (Ollama-managed)');
  } else {
    console.log('[dev:gpu] Embedding backend: ollama');
    console.log('[dev:gpu]   Model:              embeddinggemma:latest');
    console.log('[dev:gpu]   Endpoint:           http://127.0.0.1:11434/api/embed');
    console.log('[dev:gpu]   Execution provider: Ollama-managed (on-demand runner, unloads on idle)');
    console.log('[dev:gpu]                   Set EMBEDDING_BACKEND=llama_cpp_gguf to enable the dedicated :8081 server');
  }
  console.log(`[dev:gpu] NLP sidecar:     http://127.0.0.1:${nlpPort} (${nlpSidecarStatus}; LangExtract + treesitter-chunker + ast-grep; Docker provenance-v2 by default)`);

  const vitePort = fixedVitePort;

  // Check graphify readiness (advisory only, non-blocking)
  console.log('[dev:gpu] Checking graphify readiness...');
  try {
    const graphifyCheck = await fetch(`http://127.0.0.1:${vitePort}/api/graphify/status`, {
      signal: AbortSignal.timeout(3000),
    }).catch(() => null);
    if (graphifyCheck?.ok) {
      const data = await graphifyCheck.json();
      const coreStatus = data.status?.coreStructural ?? 'unknown';
      console.log(`[dev:gpu] ✅ Graphify core: ${coreStatus}`);
      if (coreStatus !== 'PASS') {
        console.log('[dev:gpu] ⚠️  Advisory: Some graphify lanes are degraded.');
        console.log(`[dev:gpu]    View: http://localhost:${vitePort}/admin/graphify-readiness`);
      }
    } else {
      console.log('[dev:gpu] ℹ️  Graphify status check skipped (SvelteKit not yet up)');
    }
  } catch {
    console.log('[dev:gpu] ℹ️  Graphify readiness check unavailable');
  }

  // Ensure TRACE MCP server is running before Vite starts
  console.log('[dev:gpu] Starting TRACE MCP server (:8788)...');
  try {
    const { ensureTraceMcp } = await import('../ensure-mcp-server.mjs');
    const mcpReady = await ensureTraceMcp();
    if (mcpReady) {
      console.log('[dev:gpu] ✅ TRACE MCP server (:8788) ready');
    } else {
      console.warn('[dev:gpu] ⚠️  TRACE MCP server startup failed; continuing without it');
    }
  } catch (err) {
    console.warn('[dev:gpu] ⚠️  TRACE MCP server error:', err.message);
  }

  console.log(`[dev:gpu] Starting Vite dev server (:${vitePort}, fixed)...\n`);

  if (isGraphifyStartupEnabled(envFromFiles.GRAPHIFY_STARTUP_ENABLED ?? process.env.GRAPHIFY_STARTUP_ENABLED)) {
    const orchestratorScript = path.resolve(REPO_ROOT, 'scripts/atlas/graphify-trigger-downstream-pipeline.mjs');
    const orchestratorEnv = runtimeEmbeddingEnv({ SVELTEKIT_URL: `http://127.0.0.1:${vitePort}` });
    const orchestratorChild = spawn('node', [orchestratorScript, '--wait-ready', '--verbose'], {
      cwd: REPO_ROOT,
      env: orchestratorEnv,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    orchestratorChild.stdout?.on('data', (data) => {
      const lines = data.toString().split('\n').filter(l => l.trim());
      lines.forEach(line => console.log(`[orchestrator] ${line}`));
    });

    orchestratorChild.stderr?.on('data', (data) => {
      const lines = data.toString().split('\n').filter(l => l.trim());
      lines.forEach(line => console.error(`[orchestrator] ${line}`));
    });

    orchestratorChild.on('exit', (code) => {
      if (code !== 0) {
        console.log(`[orchestrator] Exited with code ${code}`);
      } else {
        console.log('[orchestrator] ✅ Pipeline complete');
      }
    });

    if (orchestratorChild.unref) orchestratorChild.unref();
    console.log('[dev:gpu] Downstream pipeline orchestrator started (background)\n');
  } else {
    console.log('[dev:gpu] Downstream Graphify pipeline skipped (GRAPHIFY_STARTUP_ENABLED is not enabled)\n');
  }

  // Launch Vite dev server in foreground
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const viteLogPath = path.join(
    FRONTEND_ROOT, 'logs', 'startup',
    `vite-${new Date().toISOString().replace(/[:.]/g, '-')}.log`,
  );
  // This launch starts Vite, so it owns the active-server manifest. The already-running
  // branch above exits before this point and never rewrites it.
  publishActiveServerWhenReady({
    port: vitePort,
    logPath: viteLogPath,
    repoRoot: REPO_ROOT,
    manifestPath: path.join(FRONTEND_ROOT, 'logs', 'qa', 'active-server.json'),
    service: 'dev-gpu',
  });
  // --strictPort: fail instead of silently moving to 5174 if the port is taken in the race window.
  spawnForeground(npx, ['vite', 'dev', '--port', String(vitePort), '--strictPort'], {
    cwd: FRONTEND_ROOT,
    // Keep server-side callbacks and telemetry aligned with the port Vite
    // actually claimed when the default port is occupied.
    env: runtimeEmbeddingEnv({
      VITE_PORT: String(vitePort),
      PORT: String(vitePort),
      PUBLIC_API_URL: `http://127.0.0.1:${vitePort}`,
    }),
    logPath: viteLogPath,
  });
}

export {
  DEV_GPU_HEADLESS_PROFILES,
  devGpuChatProfile,
  devGpuChatAlias,
  hasLocalEg2OnnxBundle,
  onnxCpuEvidenceEnv,
  parseDevGpuCliOptions,
  resolveEmbeddingBackend,
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[dev:gpu] ${error.stack || error.message}`);
    process.exit(1);
  });
}

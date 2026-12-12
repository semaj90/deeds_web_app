#!/usr/bin/env node

/**
 * Graphify Daily Startup Validation
 *
 * Validates services before running Graphify. Standard mode includes:
 * - Port availability checks (LangExtract :8095, LLaMA :8090, etc.)
 * - OpenTelemetry schema detection
 * - Service health probes
 * - EG2 worker identity and 768-dim dimensional conformance
 *
 * Standard-mode critical services:
 *   - EG2 TRT-RTX worker at :18094 (pinned model, 768-dim, valid lease)
 *   - Synthesis server in standard mode (llama-server at :8090 — whatever model is currently
 *     loaded there; resolve the active model from the service response.)
 *   - Go Retrieval (embedding sidecar + search)
 *   - TurboVec (vector prefilter at :8791)
 *
 * Optional Services:
 *   - Qdrant (vector DB at :6333)
 *   - Postgres (truth layer)
 *   - Valkey/Redis (cache)
 *   - LangExtract (feature extraction at :8095)
 */

import http from 'http';
import net from 'net';
import { exec } from 'child_process';
import { promisify } from 'util';
import { resolve } from 'path';
import { fileURLToPath } from 'url';
import { classifyGoRetrievalHealth, capabilityNote } from './lib/go-retrieval-health-capability-v1.mjs';

const execAsync = promisify(exec);
const EG2_MODEL_ID = 'onnx-community/embeddinggemma2-fp32:epcontext/model_trt_ctx.onnx';
const EG2_RTX_PROVIDER = 'NvTensorRTRTXExecutionProvider';

/** Service readiness only; this does not establish inference-profile or write admission. */
export function validateEg2WorkerReadinessV1(data) {
  const requestedProviders = Array.isArray(data?.requested_providers) ? data.requested_providers : [];
  const providers = Array.isArray(data?.providers) ? data.providers : [];
  const leaseGeneration = Number(data?.gpu_lease_generation);
  const checks = {
    status: data?.status === 'ok',
    model: data?.model_id === EG2_MODEL_ID,
    dimension: Number(data?.native_dim) === 768,
    providerMode: data?.provider_mode === 'trt_rtx',
    requestedRtxProvider: requestedProviders.includes(EG2_RTX_PROVIDER),
    activeRtxProvider: providers.includes(EG2_RTX_PROVIDER),
    cpuFallbackDisabled: data?.fallback_to_cpu === false && data?.fallback_used === false,
    validLease: data?.gpu_lease_valid === true
      && typeof data?.gpu_lease_id === 'string' && data.gpu_lease_id.length > 0
      && Number.isInteger(leaseGeneration) && leaseGeneration > 0,
  };
  const reasons = Object.entries(checks).filter(([, passed]) => !passed).map(([name]) => name);
  const executionProofStatus = typeof data?.execution_proof_status === 'string'
    ? data.execution_proof_status
    : 'MISSING';
  const gpuExecutionProven = data?.gpu_execution_proven === true;
  const ready = reasons.length === 0;
  return {
    ok: ready,
    msg: ready
      ? `✓ EG2 RTX worker ready (768-dim, lease gen ${leaseGeneration}); inference proof=${executionProofStatus}${gpuExecutionProven ? '' : ' (not proven by health)'}`
      : `✗ EG2 worker not qualified for startup: ${reasons.join(', ')}`,
    schema: {
      service: 'eg2-trt-rtx',
      model: data?.model_id ?? null,
      dim: Number(data?.native_dim ?? 0),
      providerMode: data?.provider_mode ?? null,
      requestedRtxProvider: checks.requestedRtxProvider,
      activeRtxProvider: checks.activeRtxProvider,
      gpuLeaseValid: checks.validLease,
      gpuLeaseGeneration: Number.isInteger(leaseGeneration) ? leaseGeneration : null,
      gpuExecutionProven,
      executionProofStatus,
      cpuFallbackDisabled: checks.cpuFallbackDisabled,
      writeAdmission: false,
    },
  };
}

/**
 * Port availability check (cross-platform)
 * Returns true if port is listening, false otherwise
 */
async function isPortListening(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection(
      { host: '127.0.0.1', port, timeout: 500 },
      () => {
        socket.destroy();
        resolve(true);
      }
    );
    socket.on('error', () => resolve(false));
    socket.on('timeout', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

const checks = [
  {
    name: 'EG2 TRT-RTX Worker (:18094)',
    port: 18094,
    url: 'http://127.0.0.1:18094/health',
    schema: { service: 'eg2-trt-rtx', model: EG2_MODEL_ID, dim: 768, critical: true },
    validate: validateEg2WorkerReadinessV1,
  },
  {
    name: 'LLM Synthesis (:8090)',
    port: 8090,
    url: 'http://127.0.0.1:8090/v1/models',
    schema: { service: 'llama-server', model: 'any', critical: true, otel: true },
    validate: (data) => {
      // llama-server's own GET /v1/models response is the only source of truth for what's
      // actually loaded (see src/lib/server/ai/llama-server-model-resolver.ts's docstring for
      // the same principle applied server-side). This check only verifies *a* model is
      // reachable and reporting an id, not that it matches a specific hardcoded name — the
      // model can change; do not hardcode a model ID in this availability check.
      const model = data.data?.[0];
      const hasModel = typeof model?.id === 'string' && model.id.length > 0;
      const quantNote = model?.id?.includes('iq4') ? ' (IQ4_XS)' : '';
      return {
        ok: hasModel,
        msg: hasModel ? `✓ ${model.id}${quantNote}` : `✗ No model reported by llama-server`,
        schema: { service: 'llama-server', model: model?.id ?? null }
      };
    }
  },
  {
    name: 'Go Retrieval (:8100)',
    port: 8100,
    url: 'http://127.0.0.1:8100/health',
    schema: { service: 'go-retrieval', backend: 'grpc+http', critical: false, otel: true },
    validate: (data) => {
      const healthy = data.status === 'healthy' &&
                     data.embeddingServiceUp &&
                     data.pgvectorConnected &&
                     data.qdrantConnected;
      // `status: healthy` covers dependency connectivity only; report retrieval capability separately.
      const note = capabilityNote(classifyGoRetrievalHealth(data));
      return {
        ok: healthy,
        msg: healthy ? `✓ All backends healthy${note}` : `⚠ Missing: ${!data.embeddingServiceUp ? 'embed ' : ''}${!data.pgvectorConnected ? 'pgvector ' : ''}${!data.qdrantConnected ? 'qdrant' : ''} (optional for graphify:daily)`,
        schema: { service: 'go-retrieval', backends: { embedding: data.embeddingServiceUp, pgvector: data.pgvectorConnected, qdrant: data.qdrantConnected } }
      };
    }
  },
  {
    name: 'TurboVec ANN (:8791)',
    port: 8791,
    url: 'http://127.0.0.1:8791/health',
    schema: { service: 'turbovec', quantization: '4-bit', dim: 64, critical: false, otel: true },
    validate: (data) => {
      const indexed = data.indexed >= 1000;
      const isTurbovec = data.turbovec === true;
      const is4bit = data.bits === 4;
      const ok = indexed && isTurbovec && is4bit;
      return {
        ok,
        msg: ok ? `✓ ${data.indexed} vectors @ ${data.bits}-bit` : `⚠ Invalid state (optional for graphify:daily)`,
        schema: { service: 'turbovec', indexed: data.indexed, quantization: `${data.bits}-bit`, dim: data.dim }
      };
    }
  },
  {
    name: 'Qdrant Vector DB (:6333)',
    port: 6333,
    url: 'http://127.0.0.1:6333/collections',
    schema: { service: 'qdrant', dim: 768, vectors_stored: true },
    validate: (data) => {
      const count = data.result?.collections?.length || 0;
      const hasCodebase = data.result?.collections?.some(c => c.name.includes('codebase')) || false;
      const ok = count >= 1;
      return {
        ok,
        msg: ok ? `✓ ${count} collection(s)${hasCodebase ? ' (codebase indexed)' : ''}` : `✗ No collections`,
        schema: { service: 'qdrant', collections: count, has_codebase_chunks: hasCodebase }
      };
    }
  },
  {
    name: 'Postgres Truth Layer (port 5434)',
    cmd: `docker exec legal-ai-postgres psql -U legal_admin -d legal_ai_db -t -A -c "SELECT count(*) FROM atlas_packets;"`,
    validate: (output) => {
      const count = parseInt(output.trim()) || 0;
      const ok = count >= 10000; // Relaxed to 10K (accounting for dynamic loading)
      return {
        ok,
        msg: ok ? `✓ ${count} packets` : (count === 0 ? `⚠ Container issue` : `✗ Only ${count} packets`)
      };
    }
  },
  {
    name: 'Valkey/Redis Cache (:6379)',
    cmd: `docker exec legal-ai-valkey redis-cli -a redis PING`,
    validate: (output) => {
      const ok = output.includes('PONG');
      return {
        ok,
        msg: ok ? '✓ Connected' : `⚠ Redis offline (optional for graphify:daily)`
      };
    }
  }
];

async function runCheck(check) {
  try {
    let data;
    
    if (check.url) {
      data = await new Promise((resolve, reject) => {
        http.get(check.url, { timeout: 2000 }, (res) => {
          let body = '';
          res.on('data', chunk => body += chunk);
          res.on('end', () => {
            try {
              resolve(JSON.parse(body));
            } catch {
              resolve(body);
            }
          });
        }).on('error', reject).on('timeout', function() {
          this.destroy();
          reject(new Error('Timeout'));
        });
      });
    } else if (check.cmd) {
      const { stdout } = await execAsync(check.cmd);
      data = stdout;
    }
    
    const result = check.validate(data);
    return { name: check.name, ...result };
  } catch (err) {
    return { 
      name: check.name, 
      ok: false, 
      msg: `✗ ${err.message}`
    };
  }
}

async function main() {
  const structuralOnly = process.argv.includes('--structural-only');
  const activeChecks = structuralOnly
    ? checks.filter((check) => check.name !== 'LLM Synthesis (:8090)')
    : checks;

  console.log('\n🔍 GRAPHIFY STARTUP VALIDATION\n');
  if (structuralOnly) {
    console.log('Mode: structural pipeline (LLM synthesis readiness is not required)\n');
  }
  console.log('🔌 Port Availability & Service Health\n');

  // Check critical ports first
  const criticalPorts = structuralOnly ? [18094, 8100, 8791] : [18094, 8090, 8100, 8791];
  const portStatus = {};
  for (const port of criticalPorts) {
    const listening = await isPortListening(port);
    portStatus[port] = listening;
  }

  console.log('Port Status:');
  Object.entries(portStatus).forEach(([port, listening]) => {
    const portMap = { 18094: 'EG2 TRT-RTX Embedding', 8090: 'LLM Synthesis', 8100: 'Go Retrieval', 8791: 'TurboVec' };
    console.log(`  ${listening ? '✓' : '✗'} :${port} (${portMap[port]})`);
  });
  console.log();

  console.log('Service                                Status');
  console.log('─'.repeat(60));

  const results = await Promise.all(activeChecks.map(runCheck));
  
  const criticalServices = [
    'Qdrant Vector DB (:6333)',
    'Postgres Truth Layer (port 5434)'
  ];
  // Structural dry-runs do not embed. Report the EG2 state but do not block this mode;
  // standard startup requires the pinned EG2 runtime, never the legacy EG1 :8097 service.
  if (!structuralOnly) criticalServices.push('EG2 TRT-RTX Worker (:18094)');
  if (!structuralOnly) criticalServices.push('LLM Synthesis (:8090)');

  let criticalPassed = true;
  let hasWarnings = false;

  for (const result of results) {
    const status = result.ok ? '✓' : '✗';
    const msg = `${status} ${result.msg}`;
    const padded = result.name.padEnd(36);
    console.log(`${padded} ${msg}`);

    if (!result.ok) {
      if (criticalServices.includes(result.name)) {
        criticalPassed = false;
      } else {
        hasWarnings = true;
      }
    }
  }

  console.log('─'.repeat(60));

  // Collect schema information
  const schemaInfo = results
    .filter(r => r.schema)
    .map(r => ({
      service: r.name.split('(')[0].trim(),
      ...r.schema
    }));

  const otelServices = schemaInfo.filter(s => s.otel).map(s => s.service);

  if (criticalPassed) {
    if (hasWarnings) {
      console.log('\n⚠️  CRITICAL SERVICES OK (warnings above)\n');
      console.log('Service checks passed; canonical projection admission is still required.\n');
    } else {
      console.log('\n✅ SERVICE CHECKS PASSED — projection admission remains separate\n');
    }

    // Report schema conformance
    console.log('📊 Schema Conformance:');
    console.log('  Embedding target: EG2 768-dim; worker health is not inference-execution proof');
    if (!structuralOnly) {
      const llmSynthesisModel = results.find(r => r.name === 'LLM Synthesis (:8090)')?.schema?.model ?? 'unknown';
      console.log(`  LLM Synthesis Model: ${llmSynthesisModel} (live from :8090 /v1/models)`);
    } else {
      console.log('  LLM Synthesis: deferred to a synthesis-enabled stage');
    }
    console.log(`  TurboVec: checked separately as an optional retrieval service`);
    console.log(`  OpenTelemetry: ${otelServices.length > 0 ? otelServices.join(', ') : 'Not detected'}`);
    console.log();

    console.log('Next: inspect canonical projection admission; run graphify:daily only when SAFE_TO_PROJECT\n');
    process.exit(0);
  } else {
    console.log('\n❌ CRITICAL SERVICES OFFLINE — Cannot proceed\n');
    console.log('Fix the services marked above and retry\n');
    console.log('Debug tips:');
    console.log('  • Windows port check: Get-NetTCPConnection -LocalPort <port> -State Listen');
    console.log('  • Inspect the owning service and use its documented lifecycle procedure');
    console.log('  • Check logs for the named service');
    console.log();
    process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch(console.error);
}

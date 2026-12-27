// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';

vi.mock('$lib/server/env.server.js', () => ({
  ENV: {
    MINIFORGE_SIDECAR_URL: 'http://127.0.0.1:9997',
    LANGEXTRACT_URL: '',
  },
}));

describe('NLP size-limit receipt (P9-03)', () => {
  it('reports SIZE_LIMIT_EXCEEDED only when text is longer than the limit', async () => {
    const { sizeLimitReceipt } = await import('./miniforge-nlp-sidecar.js');
    expect(sizeLimitReceipt('abc', 3)).toEqual({ reason: null, maxChars: 3, originalChars: 3 });
    expect(sizeLimitReceipt('abcd', 3)).toEqual({ reason: 'SIZE_LIMIT_EXCEEDED', maxChars: 3, originalChars: 4 });
  });

  it('counts characters, not UTF-16 units, to match the sidecar slicing', async () => {
    const { sizeLimitReceipt } = await import('./miniforge-nlp-sidecar.js');
    // one astral code point is one character for Python but two UTF-16 units for JS .length
    expect(sizeLimitReceipt('\u{1F600}\u{1F600}', 2)).toEqual({ reason: null, maxChars: 2, originalChars: 2 });
  });
});

describe('miniforge-nlp-sidecar', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('exports a client factory', async () => {
    const mod = await import('./miniforge-nlp-sidecar.js');
    expect(typeof mod.createMiniforgeNlpSidecarClient).toBe('function');
  });

  it('builds health and analyze requests against the miniforge base url', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any, init?: any) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(JSON.stringify({
          status: 'ok',
          model: 'miniforge-nlp-sidecar',
          contract: 'provenance-v2',
          runtimeSourceBindings: {
            modules: {
              miniforge_nlp_sidecar_v2: `sha256:${'1'.repeat(64)}`,
              miniforge_nlp_sidecar: `sha256:${'2'.repeat(64)}`,
            },
            groundedExtractionAdapter: {
              acceptsSpanDiagnostics: true,
              acceptsExecutionReceipt: true,
            },
          },
          capabilities: { spacy: true, spacy_pos: false },
          capabilityDetails: { spacy_model: { installed: false, loaded: false, pos_ready: false } },
        }), { status: 200 });
      }
      if (url.endsWith('/analyze')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        expect(body.passes).toEqual(['structural', 'semantic', 'sequence']);
        expect(body.grounded_extraction_required).toBe(true);
        expect(body.source_revision).toBe('sha256:source-rev-1');
        expect(body.workspace_revision).toBe('sha256:workspace-rev-1');
        expect(body.source_namespace).toBe('src');
        expect(body.tree_node_id).toBe('tree:hello');
        return new Response(JSON.stringify({
          document_id: 'doc-1',
          provider_revision: 'parent-atlas-nlp-sidecar:analysis-v1|ast-grep=0.44.0',
          source_type: 'codebase',
          extraction_mode: 'full',
          entities: [],
          relationships: [],
          concepts: ['tree-sitter'],
          chunks: [],
          features: [],
          metadata: {
            grounded_execution: {
              requested: true,
              requestBinding: {
                sourceRef: 'src/example.ts',
                sourceRevision: 'sha256:source-rev-1',
                workspaceRevision: 'sha256:workspace-rev-1',
                packetKey: 'packet:1',
                status: 'SUPPLIED',
              },
              executorAttempted: true,
              executorCompleted: true,
              resultCount: 1,
              inputChecksum: 'a'.repeat(64),
              providerRevision: 'parent-atlas-nlp-sidecar:analysis-v1',
            },
          },
          capabilities: { spacy: true, langextract: true, tree_sitter: true, ast_grep: true, torch: false, classification_helper: true },
          classification_proposal: {
            schema: 'atlas.nlp-classification-proposal.v1',
            sourceRef: 'src/example.ts',
            sourceRevision: 'sha256:source-rev-1',
            workspaceRevision: 'sha256:workspace-rev-1',
            canonicalAuthority: false,
            writesPerformed: false,
          },
          pass_results: [],
          control5: null,
          experiment_feature_matrix: null,
          event_hypergraph: {
            events: [],
            ontology_event_tuples: [],
            event_breadth_features: null,
            recommendation_feature_rows: [],
            recommendation_judgment: null,
          },
          processing_time_ms: 5,
        }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const { createMiniforgeNlpSidecarClient } = await import('./miniforge-nlp-sidecar.js');
    const client = createMiniforgeNlpSidecarClient();

    const health = await client.health();
    expect(health.ready).toBe(true);
    expect(health.capabilities?.spacy).toBe(true);
    expect(health.capabilities?.spacy_pos).toBe(false);
    expect(health.capabilityDetails?.spacy_model?.pos_ready).toBe(false);

    const analysis = await client.analyze({
      text: 'export function hello() { return 1; }',
      sourceType: 'codebase',
      extractionMode: 'full',
      documentId: 'doc-1',
      packetKey: 'packet:1',
      sourceRef: 'src/example.ts',
      sourceRevision: 'sha256:source-rev-1',
      workspaceRevision: 'sha256:workspace-rev-1',
      sourceNamespace: 'src',
      treeNodeId: 'tree:hello',
      passes: ['structural', 'semantic', 'sequence'],
      groundedExtractionRequired: true,
    });

    expect(analysis.document_id).toBe('doc-1');
    expect(analysis.provider_revision).toContain('parent-atlas-nlp-sidecar:analysis-v1');
    expect(Array.isArray(analysis.entities)).toBe(true);
    expect(analysis.event_hypergraph?.events).toEqual([]);
    expect(analysis.event_hypergraph?.recommendation_feature_rows).toEqual([]);
    expect(analysis.capabilities.classification_helper).toBe(true);
    expect(analysis.classification_proposal?.sourceRevision).toBe('sha256:source-rev-1');
    expect(analysis.classification_proposal?.canonicalAuthority).toBe(false);
    expect(analysis.groundedExecutionObservation).toMatchObject({
      requestBinding: {
        sourceRef: 'src/example.ts',
        sourceRevision: 'sha256:source-rev-1',
        workspaceRevision: 'sha256:workspace-rev-1',
        packetKey: 'packet:1',
        status: 'SUPPLIED',
      },
      requestBindingMatchesRequest: true,
    });
    const mismatchedBindingAnalysis = await client.analyze({
      text: 'export function hello() { return 1; }',
      sourceType: 'codebase',
      documentId: 'doc-1',
      packetKey: 'packet:1',
      sourceRef: 'src/different.ts',
      sourceRevision: 'sha256:source-rev-1',
      workspaceRevision: 'sha256:workspace-rev-1',
      sourceNamespace: 'src',
      treeNodeId: 'tree:hello',
      passes: ['structural', 'semantic', 'sequence'],
      groundedExtractionRequired: true,
    });
    expect(mismatchedBindingAnalysis.groundedExecutionObservation?.requestBindingMatchesRequest).toBe(false);
    expect(fetchSpy).toHaveBeenCalled();
  });

  it('rejects grounded analysis before POST when runtime source binding is absent', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any) => {
      expect(String(input)).toBe('http://127.0.0.1:9997/health');
      return new Response(JSON.stringify({ status: 'ok', model: 'old-sidecar' }), { status: 200 });
    });
    const { createMiniforgeNlpSidecarClient, MiniforgeNlpRuntimeBindingUnavailableError } = await import('./miniforge-nlp-sidecar.js');
    const client = createMiniforgeNlpSidecarClient();

    await expect(client.analyze({ text: 'const x = 1;', groundedExtractionRequired: true }))
      .rejects.toBeInstanceOf(MiniforgeNlpRuntimeBindingUnavailableError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects grounded extraction before POST when the adapter signature is incompatible', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any) => {
      expect(String(input)).toBe('http://127.0.0.1:9997/health');
      return new Response(JSON.stringify({
        contract: 'provenance-v2',
        runtimeSourceBindings: {
          modules: {
            miniforge_nlp_sidecar_v2: `sha256:${'1'.repeat(64)}`,
            miniforge_nlp_sidecar: `sha256:${'2'.repeat(64)}`,
          },
          groundedExtractionAdapter: {
            acceptsSpanDiagnostics: false,
            acceptsExecutionReceipt: true,
          },
        },
      }), { status: 200 });
    });
    const { createMiniforgeNlpSidecarClient, MiniforgeNlpRuntimeBindingUnavailableError } = await import('./miniforge-nlp-sidecar.js');
    const client = createMiniforgeNlpSidecarClient();

    await expect(client.extract({ text: 'const x = 1;', groundedExtractionRequired: true }))
      .rejects.toBeInstanceOf(MiniforgeNlpRuntimeBindingUnavailableError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('normalizes sidecar pass evidence and compiles one noncanonical matrix only with explicit lineage', async () => {
    const now = '2026-09-23T12:00:00.000Z';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
      document_id: 'doc-fixture',
      source_type: 'codebase',
      extraction_mode: 'full',
      entities: [], relationships: [], concepts: [], chunks: [], features: [],
      metadata: {},
      capabilities: { spacy: false, langextract: false, tree_sitter: true, ast_grep: true, torch: false },
      pass_results: [{
        request_id: 'request-fixture',
        packet_key: 'packet-fixture',
        source_ref: 'src/fixture.ts',
        source_revision: 'sha256:source-fixture',
        workspace_revision: 'sha256:workspace-fixture',
        family: 'structural',
        pass_name: 'treesitter_chunk',
        pass_revision: 'treesitter_chunk-v1',
        backend: 'tree-sitter',
        backend_version: '1',
        device: 'cpu',
        input_hash: 'sha256:input-fixture',
        output_hash: 'sha256:output-fixture',
        started_at: now,
        completed_at: now,
        status: 'succeeded',
        features: { ast_units: 2 },
        artifacts: {}, evidence: [], warnings: [],
      }],
      // A Python-side matrix is deliberately ignored; TS is the sole compiler.
      experiment_feature_matrix: { candidate_id: 'untrusted-python-matrix' },
      control5: { structural_confidence: 0.99 },
    }), { status: 200 }));

    const { createMiniforgeNlpSidecarClient } = await import('./miniforge-nlp-sidecar.js');
    const client = createMiniforgeNlpSidecarClient();
    const aligned = await client.analyze({
      text: 'export const fixture = 1;', documentId: 'request-fixture',
      packetKey: 'packet-fixture', sourceRef: 'src/fixture.ts',
      sourceRevision: 'sha256:source-fixture', workspaceRevision: 'sha256:workspace-fixture',
    });

    expect(aligned.pass_results).toHaveLength(1);
    expect(aligned.experiment_feature_matrix).toMatchObject({
      packetKey: 'packet-fixture', sourceRef: 'src/fixture.ts',
      sourceRevision: 'sha256:source-fixture', workspaceRevision: 'sha256:workspace-fixture',
      canonicalAuthority: false, ast_match: null,
    });
    expect(aligned.control5?.structural_confidence).toBeNull();
    expect(aligned.metadata.experiment_feature_matrix_status).toBe('COMPILED');

    const mismatched = await client.analyze({
      text: 'export const fixture = 1;', documentId: 'request-fixture',
      packetKey: 'packet-fixture', sourceRef: 'src/fixture.ts',
      sourceRevision: 'sha256:source-fixture', workspaceRevision: 'sha256:other-workspace',
    });
    expect(mismatched.experiment_feature_matrix).toBeNull();
    expect(mismatched.control5).toBeNull();
    expect(mismatched.metadata.experiment_feature_matrix_status).toBe('SKIPPED_LINEAGE_MISMATCH');

    const unqualified = await client.analyze({
      text: 'export const fixture = 1;', documentId: 'request-fixture',
      sourceRef: 'src/fixture.ts', sourceRevision: 'sha256:source-fixture',
      workspaceRevision: 'sha256:workspace-fixture',
    });
    expect(unqualified.experiment_feature_matrix).toBeNull();
    expect(unqualified.control5).toBeNull();
    expect(unqualified.metadata.experiment_feature_matrix_status)
      .toBe('SKIPPED_MISSING_EXPLICIT_LINEAGE');
  });

  it('preserves classifier probability maps as pass artifacts while keeping features numeric', async () => {
    const now = '2026-11-02T01:00:00.000Z';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
      document_id: 'classifier-fixture',
      source_type: 'codebase', extraction_mode: 'full',
      entities: [], relationships: [], concepts: [], chunks: [], features: [], metadata: {},
      capabilities: { spacy: false, langextract: false, tree_sitter: false, ast_grep: false, torch: false },
      pass_results: [{
        request_id: 'classifier-fixture', packet_key: 'packet-fixture',
        source_ref: 'src/fixture.ts', source_revision: 'sha256:source-fixture',
        workspace_revision: 'sha256:workspace-fixture', family: 'classify',
        pass_name: 'domain_classifier', pass_revision: 'model-revision-3',
        backend: 'sklearn-lr', backend_version: '1.7.2', device: 'cpu',
        input_hash: 'sha256:input', output_hash: 'sha256:output',
        started_at: now, completed_at: now, status: 'succeeded',
        features: { logistic_regression_domain_probability: 0.81, cluster_diversity: 0.5 },
        artifacts: {
          label: 'software', logistic_regression_label: 'software', model_revision: 'model-revision-3',
          logistic_regression_domain_probabilities: { software: 0.81, legal: 0.19 },
        },
        evidence: [], warnings: [],
      }],
    }), { status: 200 }));

    const { createMiniforgeNlpSidecarClient } = await import('./miniforge-nlp-sidecar.js');
    const result = await createMiniforgeNlpSidecarClient().analyze({
      text: 'fixture', documentId: 'classifier-fixture', packetKey: 'packet-fixture',
      sourceRef: 'src/fixture.ts', sourceRevision: 'sha256:source-fixture',
      workspaceRevision: 'sha256:workspace-fixture',
    });

    expect(result.pass_results).toHaveLength(1);
    expect(result.pass_results?.[0].features.logistic_regression_domain_probability).toBe(0.81);
    expect(result.pass_results?.[0].artifacts.logistic_regression_domain_probabilities)
      .toEqual({ software: 0.81, legal: 0.19 });
  });

  it('rejects an AST evidence payload whose scan is partial (fail closed)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
      schema: 'atlas.ast.evidence.v1',
      engine: 'treesitter-chunker',
      engine_version: '0.1.0',
      language: 'typescript',
      file_path: 'src/example.ts',
      source_revision: 'rev-1',
      chunks: [],
      edges: [],
      diagnostics: [],
      scan_completeness: 'PARTIAL_AST_FAILED',
      scan_failure: 'RuntimeError: chunker exploded',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));

    const { createMiniforgeNlpSidecarClient } = await import('./miniforge-nlp-sidecar.js');
    const client = createMiniforgeNlpSidecarClient();
    await expect(client.astChunk({
      source: 'export function hello() {}',
      language: 'typescript',
      filePath: 'src/example.ts',
      sourceRevision: 'rev-1',
    } as any)).rejects.toThrow(/scan incomplete: PARTIAL_AST_FAILED.*chunker exploded/);
  });

  it('validates the atlas structural evidence endpoint without promoting upstream ids', async () => {
    const source = 'export function hello() { return 1; }';
    const token = 'hello';
    const tokenStart = new TextEncoder().encode(source.slice(0, source.indexOf(token))).byteLength;
    const tokenBytes = new TextEncoder().encode(token);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any) => {
      expect(String(input)).toBe('http://127.0.0.1:9997/ast/chunk');
      return new Response(JSON.stringify({
        schema: 'atlas.ast.evidence.v1',
        engine: 'treesitter-chunker',
        engine_version: '0.1.0',
        language: 'typescript',
        file_path: 'src/example.ts',
        source_ref: 'repo:root/src/example.ts',
        source_revision: 'rev-1',
        workspace_revision: 'sha256:' + 'a'.repeat(64),
        scan_completeness: 'COMPLETE',
        scan_failure: null,
        chunks: [{
          upstream_chunk_id: 'upstream-only',
          upstream_node_id: 'upstream-node-only',
          node_type: 'function_declaration',
          kind: 'function',
          name: 'hello',
          cst_parser_engine: 'tree-sitter-language-pack',
          cst_parser_version: '0.9.0',
          cst_token_span_status: 'COMPLETE',
          cst_token_spans: [{
            node_type: 'identifier',
            byte_start: tokenStart,
            byte_end: tokenStart + tokenBytes.byteLength,
            is_named: true,
            text_sha256: createHash('sha256').update(tokenBytes).digest('hex'),
          }],
          start_byte: 0,
          end_byte: 32,
          start_line: 1,
          start_column: 0,
          end_line: 1,
          end_column: 32,
          calls: [],
          imports: [],
          exports: [],
        }],
        provenance_bindings: [{
          schema: 'atlas.ast-chunk-provenance-binding.v1',
          status: 'INCOMPLETE_BINDING',
          source_ref: 'repo:root/src/example.ts',
          source_revision: 'rev-1',
          source_sha256: createHash('sha256').update(source).digest('hex'),
          workspace_revision: 'sha256:' + 'a'.repeat(64),
          workspace_revision_status: 'CALLER_SUPPLIED_NOT_ADMITTED',
          node_id: 'upstream-node-only',
          parser_engine: 'treesitter-chunker',
          parser_version: '0.1.0',
          byte_start: 0,
          byte_end: 32,
          node_type: 'function_declaration',
          provenance_digest: null,
          cst_parser_engine: 'tree-sitter-language-pack',
          cst_parser_version: '0.9.0',
          missing_fields: ['verifiedSourceRevision'],
        }],
        edges: [{
          from_evidence_key: 'example:hello',
          to_evidence_key: 'world',
          type: 'CALLS',
          evidence_start_line: 1,
          evidence_start_column: 0,
          evidence_end_line: 1,
          evidence_end_column: 32,
          resolved: false,
          resolution: 'unresolved',
          occurrence_positions: [[1, 7], [3, 4]],
        }],
        diagnostics: [],
      }), { status: 200 });
    });

    const { createMiniforgeNlpSidecarClient } = await import('./miniforge-nlp-sidecar.js');
    const client = createMiniforgeNlpSidecarClient();
    const evidence = await client.astChunk({
      source,
      language: 'typescript',
      filePath: 'src/example.ts',
      sourceRevision: 'rev-1',
      sourceRef: 'repo:root/src/example.ts',
      workspaceRevision: 'sha256:' + 'a'.repeat(64),
    });

    expect(evidence.schema).toBe('atlas.ast.evidence.v1');
    expect(evidence.source_ref).toBe('repo:root/src/example.ts');
    expect(evidence.workspace_revision).toBe('sha256:' + 'a'.repeat(64));
    expect(evidence.chunks[0]?.upstream_chunk_id).toBe('upstream-only');
    expect(evidence.chunks[0]?.upstream_node_id).toBe('upstream-node-only');
    expect(evidence.chunks[0]?.kind).toBe('function');
    expect(evidence.chunks[0]?.cst_token_span_status).toBe('COMPLETE');
    expect(evidence.chunks[0]?.cst_parser_engine).toBe('tree-sitter-language-pack');
    expect(evidence.chunks[0]?.cst_token_spans?.[0]?.node_type).toBe('identifier');
    expect(evidence.provenance_bindings?.[0]?.node_id).toBe('upstream-node-only');
    expect(evidence.provenance_bindings?.[0]?.status).toBe('INCOMPLETE_BINDING');
    expect(evidence.edges[0]?.type).toBe('CALLS');
    expect(evidence.edges[0]?.resolved).toBe(false);
    expect(evidence.edges[0]?.occurrence_positions).toEqual([[1, 7], [3, 4]]);
  });

  it('rejects absent or mismatched parser source identity instead of echoing request values', async () => {
    const response = (overrides: Record<string, unknown>) => new Response(JSON.stringify({
      schema: 'atlas.ast.evidence.v1',
      scan_completeness: 'COMPLETE',
      file_path: 'src/example.ts',
      source_ref: 'repo:root/src/example.ts',
      source_revision: 'rev-1',
      workspace_revision: 'sha256:' + 'a'.repeat(64),
      chunks: [],
      edges: [],
      diagnostics: [],
      ...overrides,
    }), { status: 200 });
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response({ source_revision: 'stale-rev' }))
      .mockResolvedValueOnce(response({ file_path: undefined }))
      .mockResolvedValueOnce(response({ source_ref: 'repo:other/src/example.ts' }))
      .mockResolvedValueOnce(response({ workspace_revision: 'sha256:' + 'b'.repeat(64) }));

    const { createMiniforgeNlpSidecarClient } = await import('./miniforge-nlp-sidecar.js');
    const client = createMiniforgeNlpSidecarClient();
    const request = {
      source: 'const value = 1;', language: 'typescript', filePath: 'src/example.ts', sourceRevision: 'rev-1',
      sourceRef: 'repo:root/src/example.ts', workspaceRevision: 'sha256:' + 'a'.repeat(64),
    };

    await expect(client.astChunk(request)).rejects.toThrow(/source_revision does not match/);
    await expect(client.astChunk(request)).rejects.toThrow(/file_path does not match/);
    await expect(client.astChunk(request)).rejects.toThrow(/source_ref does not match/);
    await expect(client.astChunk(request)).rejects.toThrow(/workspace_revision does not match/);
  });

  it('preserves byte-bound parser observations and treats ERROR or MISSING nodes as recovered syntax', async () => {
    const source = 'const λ = "😀";\r\n';
    const { createMiniforgeNlpSidecarClient } = await import('./miniforge-nlp-sidecar.js');
    for (const counts of [{ root_has_error: true, error_node_count: 1, missing_node_count: 0 },
      { root_has_error: false, error_node_count: 0, missing_node_count: 1 }]) {
      const observation = {
        schema: 'atlas.ast.parser-observation.v1',
        source_sha256: createHash('sha256').update(source).digest('hex'),
        utf8_byte_length: new TextEncoder().encode(source).byteLength,
        ...counts,
      };
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({
        schema: 'atlas.ast.evidence.v1', scan_completeness: 'COMPLETE',
        file_path: 'src/example.ts', source_revision: 'rev-1', syntax_status: 'CLEAN',
        chunks: [], edges: [], diagnostics: [], parser_observation: observation,
      }), { status: 200 }));
      const result = await createMiniforgeNlpSidecarClient().astChunk({
        source, language: 'typescript', filePath: 'src/example.ts', sourceRevision: 'rev-1',
      });
      expect(result.parser_observation).toEqual(observation);
      expect(result.syntax_status).toBe('RECOVERED_WITH_ERRORS');
      expect(result.scan_completeness).toBe('COMPLETE');
    }
  });

  it('rejects malformed or source-mismatched parser observations', async () => {
    const source = 'const λ = "😀";\r\n';
    const observation = {
      schema: 'atlas.ast.parser-observation.v1',
      source_sha256: createHash('sha256').update(source).digest('hex'),
      utf8_byte_length: new TextEncoder().encode(source).byteLength,
      root_has_error: false, error_node_count: 0, missing_node_count: 0,
    };
    const { createMiniforgeNlpSidecarClient } = await import('./miniforge-nlp-sidecar.js');
    for (const change of [{ source_sha256: '0'.repeat(64) }, { utf8_byte_length: source.length },
      { error_node_count: -1 }, { missing_node_count: 0.5 }, { root_has_error: 'false' }]) {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({
        schema: 'atlas.ast.evidence.v1', scan_completeness: 'COMPLETE',
        file_path: 'src/example.ts', source_revision: 'rev-1', chunks: [],
        parser_observation: { ...observation, ...change },
      }), { status: 200 }));
      await expect(createMiniforgeNlpSidecarClient().astChunk({
        source, language: 'typescript', filePath: 'src/example.ts', sourceRevision: 'rev-1',
      })).rejects.toThrow();
    }
  });

  it('does not invent parser counters when an older response lacks the observation', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({
      schema: 'atlas.ast.evidence.v1', scan_completeness: 'COMPLETE',
      file_path: 'src/example.ts', source_revision: 'rev-1', chunks: [],
    }), { status: 200 }));
    const { createMiniforgeNlpSidecarClient } = await import('./miniforge-nlp-sidecar.js');
    const result = await createMiniforgeNlpSidecarClient().astChunk({
      source: '', language: 'typescript', filePath: 'src/example.ts', sourceRevision: 'rev-1',
    });
    expect(result.parser_observation).toBeUndefined();
  });

  it('preserves native declarator signature and ancestry evidence when the sidecar provides it', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({
      schema: 'atlas.ast.evidence.v1',
      scan_completeness: 'COMPLETE',
      engine: 'treesitter-chunker',
      engine_version: '4',
      language: 'typescript',
      file_path: 'src/example.ts',
      source_revision: 'rev-1',
      syntax_status: 'CLEAN',
      chunks: [{
        upstream_node_id: 'native-node-1', node_type: 'function_declaration', kind: 'function', name: 'resolve',
        start_byte: 0, end_byte: 40, start_line: 1, start_column: 0, end_line: 1, end_column: 40,
        calls: [], imports: [], exports: [], signature_text: 'function resolve() ',
        syntax_ancestry: [{ node_type: 'program', start_byte: 0, end_byte: 40 }],
      }],
      edges: [], diagnostics: [],
    }), { status: 200 }));

    const { createMiniforgeNlpSidecarClient } = await import('./miniforge-nlp-sidecar.js');
    const result = await createMiniforgeNlpSidecarClient().astChunk({
      source: 'function resolve() { return true; }', language: 'typescript',
      filePath: 'src/example.ts', sourceRevision: 'rev-1',
    });

    expect(result.chunks[0]?.signature_text).toBe('function resolve() ');
    expect(result.chunks[0]?.syntax_ancestry).toEqual([{ node_type: 'program', start_byte: 0, end_byte: 40 }]);
  });

  it('rejects malformed occurrence coordinates instead of dropping span evidence', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({
      schema: 'atlas.ast.evidence.v1',
      scan_completeness: 'COMPLETE',
      file_path: 'src/example.ts',
      source_revision: 'rev-1',
      chunks: [],
      edges: [{
        from_evidence_key: 'example:hello',
        to_evidence_key: 'world',
        type: 'CALLS',
        evidence_start_line: 1,
        evidence_start_column: 0,
        evidence_end_line: 1,
        evidence_end_column: 8,
        occurrence_positions: [[0, 1]],
      }],
    }), { status: 200 }));

    const { createMiniforgeNlpSidecarClient } = await import('./miniforge-nlp-sidecar.js');
    const client = createMiniforgeNlpSidecarClient();
    await expect(client.astChunk({
      source: 'hello();',
      language: 'typescript',
      filePath: 'src/example.ts',
      sourceRevision: 'rev-1',
    })).rejects.toThrow(/invalid occurrence_positions/);
  });

  it('preserves exact UTF-8 call spans and rejects spans outside source bytes', async () => {
    const source = "const résumé = path.join('a');";
    const start = new TextEncoder().encode('const résumé = ').length;
    const end = new TextEncoder().encode(source).length;
    const response = (span: [number, number]) => new Response(JSON.stringify({
      schema: 'atlas.ast.evidence.v1',
      scan_completeness: 'COMPLETE',
      file_path: 'src/example.ts',
      source_revision: 'rev-1',
      chunks: [],
      edges: [{
        from_evidence_key: 'caller', to_evidence_key: 'path.join', type: 'CALLS',
        evidence_start_line: 1, evidence_start_column: 0,
        evidence_end_line: 1, evidence_end_column: end,
        resolved: false, resolution: 'unresolved_target',
        occurrence_byte_spans: [span],
      }],
      diagnostics: [],
    }), { status: 200 });

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response([start, end]))
      .mockResolvedValueOnce(response([start, end + 1]));
    const { createMiniforgeNlpSidecarClient } = await import('./miniforge-nlp-sidecar.js');
    const client = createMiniforgeNlpSidecarClient();
    const request = { source, language: 'typescript', filePath: 'src/example.ts', sourceRevision: 'rev-1' };
    const evidence = await client.astChunk(request);
    expect(evidence.edges[0]?.occurrence_byte_spans).toEqual([[start, end]]);
    await expect(client.astChunk(request)).rejects.toThrow(/invalid occurrence_byte_spans/);
  });

  it('rejects call spans that split a UTF-8 code point', async () => {
    const source = 'const résumé = invoke();';
    const sourceBytes = new TextEncoder().encode(source);
    const accentByte = sourceBytes.indexOf(0xc3);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({
      schema: 'atlas.ast.evidence.v1',
      scan_completeness: 'COMPLETE',
      file_path: 'src/example.ts',
      source_revision: 'rev-1',
      chunks: [],
      edges: [{
        from_evidence_key: 'caller', to_evidence_key: 'invoke', type: 'CALLS',
        evidence_start_line: 1, evidence_start_column: 0,
        evidence_end_line: 1, evidence_end_column: sourceBytes.length,
        resolved: false, resolution: 'unresolved_target',
        occurrence_byte_spans: [[accentByte + 1, accentByte + 2]],
      }],
    }), { status: 200 }));
    const { createMiniforgeNlpSidecarClient } = await import('./miniforge-nlp-sidecar.js');
    const client = createMiniforgeNlpSidecarClient();
    await expect(client.astChunk({
      source, language: 'typescript', filePath: 'src/example.ts', sourceRevision: 'rev-1',
    })).rejects.toThrow(/non-UTF-8-aligned occurrence_byte_spans/);
  });

  it('calls the read-only POS endpoint and preserves UTF-8 token byte offsets', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any, init?: any) => {
      expect(String(input)).toBe('http://127.0.0.1:9997/pos');
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({ text: 'Trace the parser.' });
      return new Response(JSON.stringify({
        source: 'spacy',
        coordinate_basis: 'UTF8_BYTES',
        token_assertions: [{ text: 'parser', lemma: 'parser', pos: 'NOUN', tag: 'NN', dependency: 'obj', start_byte: 10, end_byte: 16 }],
        noun_phrase_spans: [],
        dependency_edges: [],
      }), { status: 200 });
    });

    const { createMiniforgeNlpSidecarClient } = await import('./miniforge-nlp-sidecar.js');
    const result = await createMiniforgeNlpSidecarClient().pos('Trace the parser.');
    expect(result.source).toBe('spacy');
    expect(result.token_assertions[0]).toMatchObject({ text: 'parser', start_byte: 10, end_byte: 16 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

#!/usr/bin/env node
/**
 * Derive local, byte-grounded GPU/import observations from a reviewed-later
 * mapping draft. This is a proposal report only: no DB, sidecar, model, or
 * network access; it never emits canonical sourceRef or OntologyLinkedTupleV1.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const inputPath = path.resolve(root, process.argv[2] ?? '.tmp/review/import-to-ontology-id-draft-20261206.json');
const outputPath = path.resolve(root, process.argv[3] ?? '.tmp/review/derived-gpu-import-ontology-observations-v1.json');
const ontologyPath = path.join(root, '.okf/ontologies/atlas-domain-and-language-terms-v1.obo');

function assertWithinRoot(candidate, label) {
  if (candidate !== root && !candidate.startsWith(`${root}${path.sep}`)) {
    throw new Error(`${label}_PATH_ESCAPES_REPOSITORY`);
  }
}

assertWithinRoot(inputPath, 'INPUT');
assertWithinRoot(outputPath, 'OUTPUT');
const input = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
const ontologyText = fs.readFileSync(ontologyPath, 'utf8');
const ontologyBytes = fs.readFileSync(ontologyPath);
const ontologyIds = new Set([...ontologyText.matchAll(/^id:\s*(\S+)/gm)].map((match) => match[1]));

const directImportMatchers = {
  cupy: /^\s*(?:import\s+cupy\b|from\s+cupy(?:\.|\s))/,
  'cuvs.neighbors.cagra': /^\s*(?:from\s+cuvs\.neighbors\s+import\s+cagra\b|import\s+cuvs\.neighbors\.cagra\b)/,
  'cudf / cugraph': /^\s*(?:import\s+(cudf|cugraph)\b|from\s+(cudf|cugraph)\b)/,
  torch: /^\s*(?:import\s+torch\b|from\s+torch(?:\.|\s))/,
  onnxruntime: /^\s*(?:import\s+onnxruntime\b|from\s+onnxruntime(?:\.|\s))/,
};

function sourceLines(bytes) {
  const lines = [];
  let start = 0;
  for (let i = 0; i <= bytes.length; i += 1) {
    if (i !== bytes.length && bytes[i] !== 0x0a) continue;
    let end = i;
    if (end > start && bytes[end - 1] === 0x0d) end -= 1;
    lines.push({
      line: lines.length + 1,
      startByte: start,
      endByte: end,
      text: new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(start, end)),
    });
    start = i + 1;
  }
  return lines;
}

const observations = [];
const skipped = [];
for (const mapping of input.mappings ?? []) {
  const matcher = directImportMatchers[mapping.importPattern];
  if (!matcher || !Array.isArray(mapping.observedFiles)) {
    skipped.push({ importPattern: mapping.importPattern, reason: 'NO_LOCAL_SOURCE_PATHS_OR_SUPPORTED_IMPORT_RULE' });
    continue;
  }
  for (const relativePath of mapping.observedFiles) {
    const absolutePath = path.resolve(root, relativePath);
    assertWithinRoot(absolutePath, 'SOURCE');
    if (!fs.existsSync(absolutePath) || !fs.statSync(absolutePath).isFile()) {
      skipped.push({ importPattern: mapping.importPattern, filePath: relativePath, reason: 'SOURCE_FILE_MISSING' });
      continue;
    }
    const bytes = fs.readFileSync(absolutePath);
    const lines = sourceLines(bytes);
    const decoded = bytes.toString('utf8');
    const imports = lines.filter((line) => matcher.test(line.text));
    if (imports.length === 0) {
      skipped.push({ importPattern: mapping.importPattern, filePath: relativePath, reason: 'DECLARED_IMPORT_NOT_FOUND' });
      continue;
    }

    for (const line of imports) {
      const match = line.text.match(matcher);
      const importedModule = mapping.importPattern === 'cudf / cugraph' ? match?.[1] : mapping.importPattern;
      let candidates = [...(mapping.ontologyIds ?? [])];
      let rationale = 'EXACT_IMPORT_LINE_MATCH';

      if (mapping.importPattern === 'torch') {
        candidates = candidates.filter((id) => id !== 'ATLASDOM:gpu');
        rationale = 'GENERIC_TORCH_IMPORT_SUPPORTS_ML_CANDIDATE_ONLY';
        if (/\btorch\.cuda\b|\bdevice\s*=\s*["']cuda["']|\bdevice\s*==\s*["']cuda["']/.test(decoded)) {
          candidates = [...(mapping.ontologyIds ?? [])];
          rationale = 'TORCH_IMPORT_PLUS_EXPLICIT_CUDA_API_USE';
        }
      } else if (mapping.importPattern === 'onnxruntime') {
        candidates = candidates.filter((id) => id !== 'ATLASDOM:gpu');
        rationale = 'ONNXRUNTIME_IMPORT_SUPPORTS_ML_CANDIDATE_ONLY';
        if (/CUDAExecutionProvider|TensorrtExecutionProvider/.test(decoded)) {
          candidates = [...(mapping.ontologyIds ?? [])];
          rationale = 'ONNXRUNTIME_IMPORT_PLUS_EXPLICIT_CUDA_OR_TENSORRT_PROVIDER';
        }
      } else if (mapping.importPattern === 'cudf / cugraph' && importedModule === 'cudf') {
        candidates = candidates.filter((id) => id !== 'ATLASDOM:graph');
        rationale = 'CUDF_IMPORT_GPU_DATAFRAME_CANDIDATE';
      } else if (mapping.importPattern === 'cudf / cugraph' && importedModule === 'cugraph') {
        rationale = 'CUGRAPH_IMPORT_GRAPH_AND_GPU_CANDIDATE';
      } else if (mapping.importPattern === 'cuvs.neighbors.cagra') {
        rationale = 'CUVS_CAGRA_IMPORT_RETRIEVAL_AND_GRAPH_CANDIDATE';
      } else if (mapping.importPattern === 'cupy') {
        rationale = 'CUPY_IMPORT_GPU_ARRAY_CANDIDATE';
      }

      const presentCandidates = candidates.filter((id) => ontologyIds.has(id));
      const invalidCandidates = candidates.filter((id) => !ontologyIds.has(id));
      observations.push({
        schema: 'atlas.local-import-ontology-observation.v1',
        status: 'PROPOSAL_ONLY_UNQUALIFIED',
        filePath: relativePath.replaceAll('\\', '/'),
        sourceRef: null,
        sourceRevision: null,
        workspaceRevision: null,
        packetKey: null,
        symbolVersionId: null,
        localFileSha256: `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`,
        importPattern: mapping.importPattern,
        importedModule,
        surfaceText: line.text,
        evidenceSpan: { unit: 'utf8_byte_half_open', start: line.startByte, end: line.endByte, lineStart: line.line, lineEnd: line.line },
        candidateOntologyIds: presentCandidates,
        unresolvedOntologyIds: invalidCandidates,
        ontologyMappingReview: mapping.reviewStatus ?? 'UNSPECIFIED',
        mappingBasis: rationale,
        evidenceState: 'GATED',
        confidence: null,
        sourceBindingStatus: 'NOT_RESOLVED',
        canonicalAuthority: false,
        writeApproved: false,
      });
    }
  }
}

const report = {
  schema: 'atlas.gpu-import-ontology-observation-report.v1',
  generatedAt: new Date().toISOString(),
  status: 'PROPOSAL_ONLY',
  inputPath: path.relative(root, inputPath).replaceAll('\\', '/'),
  ontologyPath: path.relative(root, ontologyPath).replaceAll('\\', '/'),
  ontologyRevision: `sha256:${crypto.createHash('sha256').update(ontologyBytes).digest('hex')}`,
  sourceBindingResolved: false,
  canonicalAuthority: false,
  databaseWritesPerformed: false,
  tupleRowsCreated: false,
  counts: {
    observations: observations.length,
    files: new Set(observations.map((item) => item.filePath)).size,
    sourceQualified: 0,
    ontologyMappingsReviewed: observations.filter((item) => item.ontologyMappingReview === 'REVIEWED').length,
    skipped: skipped.length,
  },
  observations,
  skipped,
  nextGate: 'Resolve each file locator through the existing source-binding owner; verify source/workspace revisions and exact chunk/symbol lineage; review ontology mappings before converting any observation into an OntologyLinkedTupleV1 proposal.',
};

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ ...report, observations: `[${observations.length} observations]`, skipped: `[${skipped.length} skipped]`, outputPath: path.relative(root, outputPath).replaceAll('\\', '/') }, null, 2));

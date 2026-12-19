import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertCandidateOrdinalMapIntegrityV1, candidateOrdinalMapV1Schema } from '../../sveltekit-frontend/src/lib/server/atlas/features/canonical-candidate-v1.js';
import { crosswalkGraphCandidateSourcesV1 } from './lib/graph-candidate-source-crosswalk-v1.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const [artifactArg, mapArg, outputArg] = process.argv.slice(2);
if (!artifactArg || !mapArg || !outputArg) throw new Error('ARTIFACT_MAP_OUTPUT_REQUIRED');
const output = resolve(root, outputArg);
if (dirname(output) !== resolve(root, '.tmp/review')) throw new Error('SCRATCH_OUTPUT_REQUIRED');
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const artifact = resolve(root, artifactArg);
const python = process.env.ATLAS_PYTHON ?? (existsSync(resolve(root, '.venv/Scripts/python.exe'))
  ? resolve(root, '.venv/Scripts/python.exe') : resolve(root, '.venv/bin/python'));
const verified = JSON.parse(execFileSync(python, ['-c',
  'import sys,json; sys.path.insert(0,"python"); from pathlib import Path; from atlas_graph_runtime.dependency_lookup_cli_v1 import _load_verified_snapshot; m,n,_,_=_load_verified_snapshot(Path(sys.argv[1])); print(json.dumps({"manifest":m,"nodes":n}))',
  artifact], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }));
const manifest = verified.manifest;
if (manifest.canonicalAuthority !== false || manifest.writesPerformed !== false ||
    !['atlas.graph-projection-artifact.v1', 'atlas.current-structural-graph-artifact-v1'].includes(manifest.schema))
  throw new Error('GRAPH_DIAGNOSTIC_MANIFEST_REQUIRED');
const nodes = verified.nodes;
const candidateMap = candidateOrdinalMapV1Schema.parse(read(resolve(root, mapArg)));
assertCandidateOrdinalMapIntegrityV1(candidateMap);
const rows = crosswalkGraphCandidateSourcesV1({ manifest, nodes, candidateMap });
const body = {
  schema: 'atlas.graph-candidate-source-crosswalk.v1', status: 'DIAGNOSTIC_SOURCE_JOIN_ONLY',
  graphRevision: manifest.graphRevision, workspaceRevision: manifest.workspaceRevision,
  candidateSnapshotRevision: candidateMap.candidateSnapshotRevision,
  candidateOrdinalMapChecksum: candidateMap.ordinalMapChecksum,
  matched: rows.filter((row: { candidateOrdinal: number | null }) => row.candidateOrdinal !== null).length,
  graphRevisionMatched: rows.filter((row: { graphRevisionMatches: boolean }) => row.graphRevisionMatches).length,
  distinctPackets: new Set(rows.map((row: { packetKey: string | null }) => row.packetKey).filter(Boolean)).size,
  graphBindingStatus: rows.every((row: { candidateOrdinal: number | null; graphRevisionMatches: boolean }) =>
    row.candidateOrdinal !== null && row.graphRevisionMatches)
    ? 'SOURCE_AND_GRAPH_REVISION_MATCH_DIAGNOSTIC' : 'BLOCKED_GRAPH_REVISION_BINDING',
  rows, graphArtifactIntegrityVerified: true, retrievalAdmission: false, writesPerformed: false,
};
const bytes = JSON.stringify(body, null, 2) + '\n';
writeFileSync(output, bytes, { flag: 'wx' });
console.log(JSON.stringify({ matched: body.matched, nodes: rows.length, sha256: createHash('sha256').update(bytes).digest('hex') }));

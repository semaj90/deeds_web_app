#!/usr/bin/env node
/**
 * Stage 1-4 Live Read-Only Verifier (v1)
 *
 * Checks live capabilities across:
 *  - Stage 1: :8095 oaklib + POS
 *  - Stage 2: PG18 uuidv7(), jsonb_strip_nulls(..., true), tuple & receipt tables
 *  - Stage 3: Neo4j edition + CALL gds.list() core procedures + HyperEdge/SOM counts
 *  - Stage 4: Neo4j Community vs Enterprise Arrow Flight path
 */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const root = process.cwd();
const outPath = path.resolve(root, '.tmp/atlas/stages-1-4-live-probe-v1.json');

function loadNeo4jPassword() {
  const env = [
    fs.existsSync(path.join(root, '.env')) ? fs.readFileSync(path.join(root, '.env'), 'utf8') : '',
    fs.existsSync(path.join(root, 'sveltekit-frontend/.env'))
      ? fs.readFileSync(path.join(root, 'sveltekit-frontend/.env'), 'utf8')
      : '',
  ].join('\n');
  const line = env.split(/\r?\n/).find((l) => l.startsWith('NEO4J_PASSWORD=')) ?? 'NEO4J_PASSWORD=password';
  return line.split('=')[1].trim();
}

async function probeStage1() {
  const oakHealth = await fetch('http://127.0.0.1:8095/oak/health', { signal: AbortSignal.timeout(5000) }).then((r) =>
    r.json()
  );
  return {
    ok: Boolean(oakHealth?.available),
    oaklibVersion: oakHealth?.oaklibVersion ?? null,
    adapterType: oakHealth?.adapterType ?? null,
    mode: oakHealth?.mode ?? null,
    frozenFunctions: oakHealth?.frozenFunctions ?? [],
  };
}

async function probeStage2() {
  const databaseUrl = process.env.ATLAS_DATABASE_URL ?? 'postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db';
  const pool = new pg.Pool({ connectionString: databaseUrl });
  try {
    const [ver, uuid7, stripNulls, counts] = await Promise.all([
      pool.query('SELECT version()'),
      pool.query('SELECT uuidv7()::text AS sample_uuidv7'),
      pool.query(`SELECT jsonb_strip_nulls('{"arr":[1,null,2],"x":null}'::jsonb, true) AS stripped`),
      pool.query(`
        SELECT
          (SELECT count(*)::int FROM atlas_ontology_linked_tuples) AS tuples,
          (SELECT count(*)::int FROM atlas_algorithm_execution_receipts) AS receipts
      `),
    ]);
    return {
      ok: true,
      pgVersion: ver.rows[0].version,
      nativeUuidv7Supported: Boolean(uuid7.rows[0].sample_uuidv7),
      jsonbStripNullsArraySupported: JSON.stringify(stripNulls.rows[0].stripped) === JSON.stringify({ arr: [1, 2] }),
      atlasOntologyLinkedTuples: counts.rows[0].tuples,
      atlasAlgorithmExecutionReceipts: counts.rows[0].receipts,
    };
  } finally {
    await pool.end();
  }
}

async function probeStage3And4() {
  const pw = loadNeo4jPassword();
  const res = await fetch('http://127.0.0.1:7474/db/neo4j/tx/commit', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Basic ${Buffer.from(`neo4j:${pw}`).toString('base64')}`,
    },
    body: JSON.stringify({
      statements: [
        { statement: 'CALL dbms.components() YIELD name, versions, edition RETURN name, versions, edition' },
        {
          statement: `CALL gds.list() YIELD name
            WITH collect(name) AS allNames
            RETURN size(allNames) AS totalProcs,
              [p IN [
                'gds.pageRank.stream',
                'gds.kmeans.stream',
                'gds.knn.stream',
                'gds.louvain.stream',
                'gds.leiden.stream',
                'gds.hits.stream',
                'gds.fastRP.stream'
              ] WHERE p IN allNames] AS coreStreamProcsPresent`,
        },
        {
          statement: `MATCH (n)
            WITH count(n) AS totalNodes
            OPTIONAL MATCH (h:HyperEdge)
            WITH totalNodes, count(h) AS hyperEdges
            OPTIONAL MATCH ()-[s:SOM_GRID_ADJACENT]->()
            RETURN totalNodes, hyperEdges, count(s) AS somGridEdges`,
        },
      ],
    }),
    signal: AbortSignal.timeout(8000),
  });
  const data = await res.json();
  if (Array.isArray(data.errors) && data.errors.length > 0) {
    return { ok: false, errors: data.errors };
  }
  const comp = data.results[0].data[0].row;
  const gds = data.results[1].data[0].row;
  const counts = data.results[2].data[0].row;
  const edition = comp[2];
  return {
    ok: true,
    neo4jName: comp[0],
    neo4jVersions: comp[1],
    neo4jEdition: edition,
    gdsProcedureCount: gds[0],
    coreStreamProcsPresent: gds[1],
    graphCounts: {
      totalNodes: counts[0],
      hyperEdges: counts[1],
      somGridEdges: counts[2],
    },
    stage4TensorTransportMode:
      edition === 'enterprise'
        ? 'ARROW_FLIGHT_AVAILABLE'
        : 'COMMUNITY_SCALAR_STREAM_PLUS_CANDIDATE_ORDINAL_MAP_V1',
  };
}

const [stage1, stage2, stage3_4] = await Promise.all([probeStage1(), probeStage2(), probeStage3And4()]);
const report = {
  schema: 'atlas.stages-1-4-live-probe.v1',
  generatedAt: new Date().toISOString(),
  canonicalAuthority: false,
  writesPerformed: false,
  stage1,
  stage2,
  stage3_4,
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(report, null, 2));

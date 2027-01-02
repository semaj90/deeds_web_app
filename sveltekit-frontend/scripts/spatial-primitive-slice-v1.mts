/* One evidence image -> Depth Anything (CPU) -> relief mesh -> BVH/BSP checks -> XYZ10 artifact -> PostgreSQL
 * readback. Default is a rehearsal: the row is inserted, read back and ROLLED BACK. `--apply` commits it.
 * The evidence file is only read. Model outputs go to a temporary directory.
 *
 *   npx tsx scripts/spatial-primitive-slice-v1.mts [--evidence <uuid>] [--apply]
 */
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRuntimeEnv } from '../src/lib/server/config/load-runtime-env.js';
import { produceSpatialPrimitiveV1 } from '../src/lib/server/spatial/spatial-primitive-producer-v1.js';
import { decodeSpatialArtifactV1, type SpatialBoundsV1 } from '../src/lib/spatial/spatial-primitive-v1.js';

loadRuntimeEnv();
// Imported after the environment loads: the storage client reads its settings at import time.
const { getFileFromSeaweed } = await import('../src/lib/server/storage/seaweed.js');
const apply = process.argv.includes('--apply');
const flag = process.argv.indexOf('--evidence');
const wanted = flag === -1 ? null : (process.argv[flag + 1] ?? '');
const isUuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
if (wanted !== null && !isUuid.test(wanted)) throw new Error('EVIDENCE_ID_INVALID');
// A write must name its evidence: without it the query would pick the largest image of any case.
if (apply && !wanted) throw new Error('APPLY_REQUIRES_EVIDENCE_ID');
const sha = (b: Uint8Array) => `sha256:${createHash('sha256').update(b).digest('hex')}`;

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
	const { rows } = await client.query(
		`SELECT id, case_id, hash, coalesce(file_path, file_url) AS location FROM evidence
		  WHERE deleted_at IS NULL AND mime_type LIKE 'image/%' AND hash IS NOT NULL
		    AND coalesce(file_path, file_url) ~ '^seaweed(fs)?://'
		    AND ($1::uuid IS NULL OR id = $1::uuid)
		  ORDER BY file_size DESC NULLS LAST LIMIT 1`,
		[wanted]
	);
	const evidence = rows[0];
	if (!evidence) throw new Error('NO_ELIGIBLE_IMAGE_EVIDENCE');
	const location = /^seaweed(?:fs)?:\/\/([^/]+)\/(.+)$/.exec(evidence.location);
	if (!location) throw new Error('NO_OBJECT_LOCATION');

	const bytes = Buffer.from(
		await getFileFromSeaweed({ bucket: location[1]!, objectKey: location[2]!, maximumBytes: 50 * 1024 * 1024 })
	);
	const sourceRevision = sha(bytes);
	if (sourceRevision !== `sha256:${String(evidence.hash).toLowerCase().replace(/^sha256:/, '')}`) throw new Error('SOURCE_REVISION_MISMATCH');

	const t0 = Date.now();
	const built = await produceSpatialPrimitiveV1({
		evidenceId: evidence.id,
		caseId: evidence.case_id,
		bucket: location[1]!,
		sourceBytes: bytes,
		sourceRevision,
		script: fileURLToPath(new URL('../../python/atlas_depth_anything_v1.py', import.meta.url))
	});
	const produceSeconds = (Date.now() - t0) / 1000;
	const d = built.descriptor;

	await client.query('BEGIN');
	const inserted = await client.query(
		`INSERT INTO spatial_primitives_v1 (evidence_id, source_revision, world_revision, coordinate_frame,
		   geometry_class, model_id, model_revision, depth_sha256, parameter_revision, parameters, bounds,
		   vertex_count, triangle_count, artifact, artifact_sha256)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
		 ON CONFLICT ON CONSTRAINT spatial_primitives_v1_identity_uq DO NOTHING`,
		[d.evidenceId, d.sourceRevision, d.worldRevision, d.coordinateFrame, d.geometryClass, d.modelId,
			d.modelRevision, d.depthSha256, d.parameterRevision, d.parameters, d.bounds, d.vertexCount,
			d.triangleCount, Buffer.from(built.artifact), d.artifactSha256]
	);
	const back = await client.query(
		`SELECT artifact, bounds, artifact_sha256 FROM spatial_primitives_v1
		  WHERE evidence_id = $1 AND source_revision = $2 AND parameter_revision = $3 AND artifact_sha256 = $4`,
		[d.evidenceId, d.sourceRevision, d.parameterRevision, d.artifactSha256]
	);
	const row = back.rows[0];
	if (!row || sha(row.artifact) !== d.artifactSha256) throw new Error('SPATIAL_READBACK_MISMATCH');
	const decoded = decodeSpatialArtifactV1(row.artifact, row.bounds as SpatialBoundsV1);
	await client.query(apply ? 'COMMIT' : 'ROLLBACK');

	console.log(
		JSON.stringify(
			{
				mode: apply ? 'APPLIED' : 'REHEARSAL_ROLLED_BACK',
				rowsInserted: inserted.rowCount,
				evidenceId: d.evidenceId,
				sourceRevision,
				artifactSha256: d.artifactSha256,
				artifactBytes: d.artifactBytes,
				vertices: d.vertexCount,
				triangles: d.triangleCount,
				readbackVertices: decoded.positions.length / 3,
				checks: built.checks,
				depthSha256: d.depthSha256,
				produceSecondsCpuIncludingModelLoad: produceSeconds
			},
			null,
			2
		)
	);
} finally {
	await client.end();
}

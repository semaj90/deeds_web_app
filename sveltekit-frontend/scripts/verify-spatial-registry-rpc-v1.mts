/**
 * Read-only live check: the newest spatial primitive through the vertex view, the TypeScript decoder and a
 * real loopback gRPC call. Run from sveltekit-frontend: npx tsx scripts/verify-spatial-registry-rpc-v1.mts
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import pg from 'pg';
import { loadRuntimeEnv } from '../src/lib/server/config/load-runtime-env.js';
import { spatialPacketHandlerV1 } from '../src/lib/server/spatial/spatial-retrieval-packet-v1.js';
import { decodeSpatialArtifactV1 } from '../src/lib/spatial/spatial-primitive-v1.js';

loadRuntimeEnv();
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
await client.query('BEGIN READ ONLY');
const row = (await client.query('SELECT * FROM spatial_primitives_v1 ORDER BY created_at DESC LIMIT 1')).rows[0];
if (!row) throw new Error('NO_SPATIAL_PRIMITIVE_ROW');
const view = (await client.query('SELECT ordinal, x, y, z FROM spatial_primitive_vertices_v1 WHERE primitive_id = $1 ORDER BY ordinal', [row.id])).rows;
await client.query('ROLLBACK');
await client.end();

const decoded = decodeSpatialArtifactV1(new Uint8Array(row.artifact), row.bounds);
let maxViewError = 0;
view.forEach((v, i) => [v.x, v.y, v.z].forEach((value, a) => (maxViewError = Math.max(maxViewError, Math.abs(value - decoded.positions[i * 3 + a]!)))));

const definition = protoLoader.loadSync(fileURLToPath(new URL('../../proto/active/spatial_registry.proto', import.meta.url)), { keepCase: true, longs: Number });
const Service = (grpc.loadPackageDefinition(definition) as any).atlas.spatial.v1.SpatialRegistryService;
const server = new grpc.Server();
server.addService(Service.service, {
	GetSpatialPacket: spatialPacketHandlerV1(async (id) =>
		id !== row.id ? null : {
			primitiveId: row.id, evidenceId: row.evidence_id, sourceRevision: row.source_revision, worldRevision: row.world_revision,
			coordinateFrame: row.coordinate_frame, geometryClass: row.geometry_class, modelId: row.model_id, modelRevision: row.model_revision,
			parameterRevision: row.parameter_revision, artifactSha256: row.artifact_sha256, vertexCount: row.vertex_count,
			triangleCount: row.triangle_count, bounds: row.bounds, artifact: new Uint8Array(row.artifact)
		})
});
const port = await new Promise<number>((resolve, reject) =>
	server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
const rpc = new Service(`127.0.0.1:${port}`, grpc.credentials.createInsecure());
const call = (request: object) => new Promise<any>((resolve, reject) => rpc.GetSpatialPacket(request, (e: any, r: any) => (e ? reject(e) : resolve(r))));

const words: Buffer[] = [];
let packet = '';
for (let first = 0; first < row.vertex_count; ) {
	const page = await call({ primitive_id: row.id, first_ordinal: first, vertex_limit: 1000 });
	words.push(page.vertex_words_le);
	packet = page.packet_json;
	first += page.vertex_count;
}
const missing = await call({ primitive_id: '00000000-0000-4000-8000-000000000000', first_ordinal: 0, vertex_limit: 1 }).catch((e) => e.code);
rpc.close();
server.forceShutdown();

const obo = readFileSync(new URL('../../.okf/ontologies/proposals/atlas-spatial-terms-v1.obo', import.meta.url), 'utf8');
const tuples = JSON.parse(packet).tuples as Array<{ conceptIds: string[] }>;
const result = {
	primitiveId: row.id,
	viewRows: view.length,
	vertexCount: row.vertex_count,
	maxViewVsDecoderError: maxViewError,
	grpcBytesEqualArtifact: Buffer.concat(words).equals(row.artifact.subarray(8, 8 + row.vertex_count * 4)),
	tuples: tuples.length,
	undefinedConcepts: tuples.flatMap((t) => t.conceptIds).filter((id) => !obo.includes(`id: ${id}\n`.replace('\n', obo.includes('\r\n') ? '\r\n' : '\n'))),
	unknownIdStatus: missing,
	packetJsonBytes: Buffer.byteLength(packet)
};
console.log(JSON.stringify(result, null, 2));
if (result.viewRows !== row.vertex_count || maxViewError > 1e-6 || !result.grpcBytesEqualArtifact || result.undefinedConcepts.length || missing !== grpc.status.NOT_FOUND) process.exit(1);

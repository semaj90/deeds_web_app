/**
 * MAP-02: provider-neutral source-to-map compiler contract.
 *
 * Turns caller-supplied road, building-footprint, water and landmark geometry into a
 * deterministic, source-revision-bound reference map in local metres (x east, y north).
 * It is reference geometry only: it carries no evidence ids, observations or reviewer
 * placements, and it asserts nothing about a case.
 *
 * Pure module: no I/O, provider, renderer or database. Source hashes are declared by the
 * caller; this module binds to them but cannot verify the provider's bytes.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { triangulateSimplePolygonV1 } from '$lib/splat/polygon-prism-validation-v1.js';
import { stableStringifySceneDocumentV1 } from '$lib/splat/scene-document-v1.js';

export const MAP_SOURCE_INPUT_SCHEMA_V1 = 'atlas.map-source-input.v1' as const;
export const MAP_ARTIFACT_SCHEMA_V1 = 'atlas.map-artifact.v1' as const;
export const MAP_COMPILER_REVISION_V1 = 'atlas-source-to-map-v1' as const;

export const MAP_LIMITS_V1 = Object.freeze({
	maxSources: 16,
	maxFeatures: 2_000,
	/** Ring limit is owned by triangulateSimplePolygonV1. */
	maxRingVertices: 256,
	maxLineVertices: 4_096,
	maxTotalVertices: 100_000,
	maxAbsLocalMeters: 10_000,
	maxToleranceMeters: 50,
	minCellSizeMeters: 10,
	maxCellSizeMeters: 5_000,
	maxCellsPerFeature: 1_024,
	maxCellReferences: 100_000
});

const WGS84_RADIUS_M = 6_378_137;
const revision = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/);
const text = z.string().trim().min(1).max(512);
const coordinate = z.tuple([z.number().finite(), z.number().finite()]);

const featureKind = z.enum(['road', 'building_footprint', 'water', 'landmark']);
export type MapFeatureKindV1 = z.infer<typeof featureKind>;

const geometrySchema = z.discriminatedUnion('type', [
	z.object({ type: z.literal('Point'), coordinates: coordinate }).strict(),
	z.object({ type: z.literal('LineString'), coordinates: z.array(coordinate).min(2).max(MAP_LIMITS_V1.maxLineVertices) }).strict(),
	/** One hole-free ring. A repeated closing vertex is accepted and dropped. */
	z.object({ type: z.literal('Polygon'), coordinates: z.array(coordinate).min(3).max(MAP_LIMITS_V1.maxRingVertices + 1) }).strict()
]);

const ALLOWED_GEOMETRY: Record<MapFeatureKindV1, readonly string[]> = {
	road: ['LineString'],
	building_footprint: ['Polygon'],
	water: ['LineString', 'Polygon'],
	landmark: ['Point', 'Polygon']
};

export const mapSourceDeclarationV1Schema = z.object({
	sourceId: id,
	sourceRevision: revision,
	provider: text,
	datasetVersion: text,
	retrievedAt: z.string().datetime(),
	license: text,
	attribution: text
}).strict();

export const mapCompilerInputV1Schema = z.object({
	schema: z.literal(MAP_SOURCE_INPUT_SCHEMA_V1),
	projection: z.discriminatedUnion('kind', [
		z.object({ kind: z.literal('LOCAL_METERS') }).strict(),
		z.object({
			kind: z.literal('WGS84_LOCAL_EQUIRECTANGULAR'),
			originLonLat: z.tuple([z.number().min(-180).max(180), z.number().min(-85).max(85)])
		}).strict()
	]),
	simplificationToleranceMeters: z.number().min(0).max(MAP_LIMITS_V1.maxToleranceMeters),
	cellSizeMeters: z.number().int().min(MAP_LIMITS_V1.minCellSizeMeters).max(MAP_LIMITS_V1.maxCellSizeMeters),
	sources: z.array(mapSourceDeclarationV1Schema).min(1).max(MAP_LIMITS_V1.maxSources),
	features: z.array(z.object({
		featureId: id,
		sourceId: id,
		kind: featureKind,
		name: text.optional(),
		geometry: geometrySchema
	}).strict()).min(1).max(MAP_LIMITS_V1.maxFeatures)
}).strict();

export type MapCompilerInputV1 = z.infer<typeof mapCompilerInputV1Schema>;
export type MapPointV1 = [number, number];

export interface MapFeatureV1 {
	featureId: string;
	sourceId: string;
	kind: MapFeatureKindV1;
	name: string | null;
	geometryType: 'Point' | 'LineString' | 'Polygon';
	/** Local metres at millimetre precision. Polygon rings are CCW and not closed. */
	points: MapPointV1[];
	bounds: [number, number, number, number];
}

export interface MapArtifactV1 {
	schema: typeof MAP_ARTIFACT_SCHEMA_V1;
	compilerRevision: typeof MAP_COMPILER_REVISION_V1;
	geometryClass: 'REFERENCE_MAP_GEOMETRY';
	canonicalAuthority: false;
	units: 'meters';
	axes: 'X_EAST_Y_NORTH';
	projection: MapCompilerInputV1['projection'];
	simplificationToleranceMeters: number;
	cellSizeMeters: number;
	/** Extent of the compiled geometry: [minX, minY, maxX, maxY]. */
	bounds: [number, number, number, number];
	sources: MapCompilerInputV1['sources'];
	features: MapFeatureV1[];
	/** Features are listed per covered cell (by bounds); geometry is not clipped. */
	cells: { cellKey: string; featureIds: string[] }[];
	artifactSha256: string;
}

/** Current revision of every source, as resolved by the trusted caller. */
export type CurrentMapSourcesV1 = Readonly<Record<string, string>>;

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const comparePoint = (a: MapPointV1, b: MapPointV1) => a[0] - b[0] || a[1] - b[1];
const samePoint = (a: MapPointV1, b: MapPointV1) => a[0] === b[0] && a[1] === b[1];
const millimetres = (value: number) => Math.round(value * 1_000) / 1_000 + 0;

function project(point: readonly number[], projection: MapCompilerInputV1['projection']): MapPointV1 {
	let [x, y] = point as [number, number];
	if (projection.kind === 'WGS84_LOCAL_EQUIRECTANGULAR') {
		if (Math.abs(x) > 180 || Math.abs(y) > 85) throw new RangeError('MAP_COORDINATE_OUTSIDE_WGS84_BOUNDS');
		const [lon, lat] = projection.originLonLat;
		const radians = Math.PI / 180;
		x = (x - lon) * radians * WGS84_RADIUS_M * Math.cos(lat * radians);
		y = (y - lat) * radians * WGS84_RADIUS_M;
	}
	if (Math.abs(x) > MAP_LIMITS_V1.maxAbsLocalMeters || Math.abs(y) > MAP_LIMITS_V1.maxAbsLocalMeters) {
		throw new RangeError('MAP_COORDINATE_OUTSIDE_LOCAL_EXTENT');
	}
	return [millimetres(x), millimetres(y)];
}

function distanceToSegment(p: MapPointV1, a: MapPointV1, b: MapPointV1): number {
	const dx = b[0] - a[0];
	const dy = b[1] - a[1];
	const lengthSquared = dx * dx + dy * dy;
	const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSquared));
	return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Iterative Douglas-Peucker. Endpoints are always kept. */
function simplifyLine(points: MapPointV1[], tolerance: number): MapPointV1[] {
	if (tolerance === 0 || points.length <= 2) return points;
	const keep = new Set([0, points.length - 1]);
	const stack: [number, number][] = [[0, points.length - 1]];
	while (stack.length) {
		const [first, last] = stack.pop()!;
		let farthest = -1;
		let distance = tolerance;
		for (let i = first + 1; i < last; i++) {
			const candidate = distanceToSegment(points[i]!, points[first]!, points[last]!);
			if (candidate > distance) {
				distance = candidate;
				farthest = i;
			}
		}
		if (farthest < 0) continue;
		keep.add(farthest);
		stack.push([first, farthest], [farthest, last]);
	}
	return points.filter((_, index) => keep.has(index));
}

/** CCW winding and lowest vertex first, so the start vertex and direction do not change the hash. */
function canonicalRing(ring: MapPointV1[]): MapPointV1[] {
	let twiceArea = 0;
	for (let i = 0; i < ring.length; i++) {
		const a = ring[i]!;
		const b = ring[(i + 1) % ring.length]!;
		twiceArea += a[0] * b[1] - b[0] * a[1];
	}
	const ordered = twiceArea < 0 ? [...ring].reverse() : ring;
	let start = 0;
	for (let i = 1; i < ordered.length; i++) if (comparePoint(ordered[i]!, ordered[start]!) < 0) start = i;
	return [...ordered.slice(start), ...ordered.slice(0, start)];
}

function compileRing(points: MapPointV1[], tolerance: number): MapPointV1[] {
	const open = points.length > 1 && samePoint(points[0]!, points.at(-1)!) ? points.slice(0, -1) : points;
	triangulateSimplePolygonV1(open); // validates the source ring before anything is removed
	const ring = canonicalRing(open);
	if (tolerance === 0) return ring;
	let far = 1;
	for (let i = 2; i < ring.length; i++) {
		if (Math.hypot(ring[i]![0] - ring[0]![0], ring[i]![1] - ring[0]![1]) >
			Math.hypot(ring[far]![0] - ring[0]![0], ring[far]![1] - ring[0]![1])) far = i;
	}
	const simplified = [
		...simplifyLine(ring.slice(0, far + 1), tolerance).slice(0, -1),
		...simplifyLine([...ring.slice(far), ring[0]!], tolerance).slice(0, -1)
	];
	triangulateSimplePolygonV1(simplified); // fails closed if the tolerance collapses or folds the ring
	return canonicalRing(simplified);
}

function boundsOf(points: readonly MapPointV1[]): [number, number, number, number] {
	const bounds: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
	for (const [x, y] of points) {
		bounds[0] = Math.min(bounds[0], x);
		bounds[1] = Math.min(bounds[1], y);
		bounds[2] = Math.max(bounds[2], x);
		bounds[3] = Math.max(bounds[3], y);
	}
	return bounds;
}

function hashArtifact(body: Omit<MapArtifactV1, 'artifactSha256'>): string {
	return `sha256:${createHash('sha256').update(stableStringifySceneDocumentV1(body)).digest('hex')}`;
}

function assertSourcesCurrent(sources: MapCompilerInputV1['sources'], current: CurrentMapSourcesV1): void {
	for (const source of sources) {
		if (!Object.hasOwn(current, source.sourceId) || current[source.sourceId] !== source.sourceRevision) {
			throw new Error(`MAP_SOURCE_REVISION_MISMATCH:${source.sourceId}`);
		}
	}
}

/** Compile bounded source geometry. Any invalid feature rejects the whole artifact. */
export function compileMapArtifactV1(input: unknown, currentSources: CurrentMapSourcesV1): MapArtifactV1 {
	const parsed = mapCompilerInputV1Schema.parse(input);
	const sources = [...parsed.sources].sort((a, b) => compareText(a.sourceId, b.sourceId));
	const sourceIds = new Set(sources.map((source) => source.sourceId));
	if (sourceIds.size !== sources.length) throw new Error('MAP_DUPLICATE_SOURCE_ID');
	assertSourcesCurrent(sources, currentSources);

	const featureIds = new Set<string>();
	const usedSources = new Set<string>();
	let totalVertices = 0;
	const features = parsed.features.map((feature): MapFeatureV1 => {
		if (featureIds.has(feature.featureId)) throw new Error(`MAP_DUPLICATE_FEATURE_ID:${feature.featureId}`);
		featureIds.add(feature.featureId);
		if (!sourceIds.has(feature.sourceId)) throw new Error(`MAP_UNKNOWN_SOURCE:${feature.featureId}`);
		usedSources.add(feature.sourceId);
		const { geometry } = feature;
		if (!ALLOWED_GEOMETRY[feature.kind].includes(geometry.type)) throw new Error(`MAP_GEOMETRY_KIND_MISMATCH:${feature.featureId}`);

		const raw = geometry.type === 'Point' ? [geometry.coordinates] : geometry.coordinates;
		totalVertices += raw.length;
		if (totalVertices > MAP_LIMITS_V1.maxTotalVertices) throw new RangeError('MAP_VERTEX_BUDGET_EXCEEDED');
		let points = raw.map((point) => project(point as [number, number], parsed.projection));
		if (geometry.type === 'LineString') {
			points = points.filter((point, index) => index === 0 || !samePoint(point, points[index - 1]!));
			if (points.length < 2) throw new RangeError(`MAP_DEGENERATE_LINE:${feature.featureId}`);
			points = simplifyLine(points, parsed.simplificationToleranceMeters);
		} else if (geometry.type === 'Polygon') {
			points = compileRing(points, parsed.simplificationToleranceMeters);
		}
		return {
			featureId: feature.featureId,
			sourceId: feature.sourceId,
			kind: feature.kind,
			name: feature.name ?? null,
			geometryType: geometry.type,
			points,
			bounds: boundsOf(points)
		};
	}).sort((a, b) => compareText(a.featureId, b.featureId));
	if (usedSources.size !== sources.length) throw new Error('MAP_UNUSED_SOURCE');

	const cells = new Map<string, string[]>();
	let cellReferences = 0;
	const size = parsed.cellSizeMeters;
	for (const feature of features) {
		const [minX, minY, maxX, maxY] = feature.bounds.map((value) => Math.floor(value / size) + 0) as [number, number, number, number];
		const count = (maxX - minX + 1) * (maxY - minY + 1);
		cellReferences += count;
		if (count > MAP_LIMITS_V1.maxCellsPerFeature || cellReferences > MAP_LIMITS_V1.maxCellReferences) {
			throw new RangeError('MAP_CELL_BUDGET_EXCEEDED');
		}
		for (let x = minX; x <= maxX; x++) {
			for (let y = minY; y <= maxY; y++) {
				const key = `cell:${size}:${x}:${y}`;
				const members = cells.get(key);
				if (members) members.push(feature.featureId);
				else cells.set(key, [feature.featureId]);
			}
		}
	}

	const body: Omit<MapArtifactV1, 'artifactSha256'> = {
		schema: MAP_ARTIFACT_SCHEMA_V1,
		compilerRevision: MAP_COMPILER_REVISION_V1,
		geometryClass: 'REFERENCE_MAP_GEOMETRY',
		canonicalAuthority: false,
		units: 'meters',
		axes: 'X_EAST_Y_NORTH',
		projection: parsed.projection,
		simplificationToleranceMeters: parsed.simplificationToleranceMeters,
		cellSizeMeters: size,
		bounds: boundsOf(features.flatMap((feature) => [
			[feature.bounds[0], feature.bounds[1]] as MapPointV1,
			[feature.bounds[2], feature.bounds[3]] as MapPointV1
		])),
		sources,
		features,
		cells: [...cells].sort(([a], [b]) => compareText(a, b)).map(([cellKey, ids]) => ({ cellKey, featureIds: ids }))
	};
	return { ...body, artifactSha256: hashArtifact(body) };
}

/** Readback gate: rejects a changed artifact or one built from superseded source revisions. */
export function assertMapArtifactCurrentV1(artifact: MapArtifactV1, currentSources: CurrentMapSourcesV1): void {
	const { artifactSha256, ...body } = artifact;
	if (body.schema !== MAP_ARTIFACT_SCHEMA_V1 || body.compilerRevision !== MAP_COMPILER_REVISION_V1) {
		throw new Error('MAP_ARTIFACT_REVISION_UNSUPPORTED');
	}
	if (hashArtifact(body) !== artifactSha256) throw new Error('MAP_ARTIFACT_HASH_MISMATCH');
	assertSourcesCurrent(body.sources, currentSources);
}

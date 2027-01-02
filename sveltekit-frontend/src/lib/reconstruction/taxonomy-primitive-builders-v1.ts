/**
 * Pure parametric 3D blockout recipe registry covering every visualizable `pa:*` taxonomy
 * concept (`space.*`, `geometry.*`, `object.*`, `actor.*`, `material.surface`) plus all 6
 * `WORLD_SCENE_ENVIRONMENTS_V1`.
 *
 * Authority: strictly `ILLUSTRATIVE_BLOCKOUT_NOT_MEASURED` low-poly preview recipes — zero
 * DOM/WebGL imports so coverage audits and Vitest run purely on CPU.
 */

export type TaxonomyPartShapeV1 =
	| 'box'
	| 'cylinder'
	| 'cone'
	| 'sphere'
	| 'icosphere'
	| 'plane'
	| 'torus'
	| 'capsule'
	| 'wedge'
	| 'arch';

export interface TaxonomyPartV1 {
	readonly shape: TaxonomyPartShapeV1;
	readonly pos: readonly [number, number, number];
	readonly size: readonly [number, number, number]; // box: w,h,d | cyl/cone: rTop,rBot,h | sphere/ico: r,segs,detail | torus: R,tube,segs | plane: w,h,0 | capsule: r,len,0
	readonly rot?: readonly [number, number, number];
	readonly color: string;
	readonly glass?: boolean;
	readonly emissive?: string;
	readonly doubleSide?: boolean;
	readonly wireframe?: boolean;
}

export type TaxonomyCoverageStatusV1 =
	| 'dedicated'
	| 'shared_family'
	| 'material_swatch'
	| 'not_geometric';

export type TaxonomyFxHintV1 = 'none' | 'snow' | 'rain' | 'fire' | 'ocean';

export interface TaxonomyPreviewRecipeV1 {
	readonly id: string;
	readonly status: TaxonomyCoverageStatusV1;
	readonly family: string;
	readonly label: string;
	readonly estimatedTris: number;
	readonly defaultFx: TaxonomyFxHintV1;
	readonly parts: readonly TaxonomyPartV1[];
	readonly gapNote: string | null;
}

const P = (
	shape: TaxonomyPartShapeV1,
	pos: readonly [number, number, number],
	size: readonly [number, number, number],
	color: string,
	extra?: Partial<Pick<TaxonomyPartV1, 'rot' | 'glass' | 'emissive' | 'doubleSide' | 'wireframe'>>
): TaxonomyPartV1 => ({ shape, pos, size, color, ...extra });

const B = (x: number, y: number, z: number, w: number, h: number, d: number, color: string, extra?: Partial<Pick<TaxonomyPartV1, 'rot' | 'glass' | 'emissive' | 'wireframe'>>) =>
	P('box', [x, y, z], [w, h, d], color, extra);

const C = (x: number, y: number, z: number, rt: number, rb: number, h: number, color: string, rot?: readonly [number, number, number]) =>
	P('cylinder', [x, y, z], [rt, rb, h], color, rot ? { rot } : undefined);

const S = (x: number, y: number, z: number, r: number, color: string, extra?: Partial<Pick<TaxonomyPartV1, 'emissive' | 'glass' | 'wireframe'>>) =>
	P('sphere', [x, y, z], [r, 12, 8], color, extra);

function estimatePartTris(part: TaxonomyPartV1): number {
	switch (part.shape) {
		case 'box':
			return 12;
		case 'plane':
			return part.doubleSide ? 4 : 2;
		case 'cylinder':
		case 'cone':
			return 32;
		case 'sphere':
			return 160;
		case 'icosphere':
			return 80;
		case 'torus':
			return 128;
		case 'capsule':
			return 96;
		case 'wedge':
			return 8;
		case 'arch':
			return 96;
	}
}

export function estimateRecipeTrisV1(parts: readonly TaxonomyPartV1[]): number {
	let total = 0;
	for (const p of parts) total += estimatePartTris(p);
	return total;
}

const MATERIAL_SWATCHES: Readonly<Record<string, { color: string; glass?: boolean; shape?: 'box' | 'sphere' | 'plane'; fx?: TaxonomyFxHintV1 }>> = {
	wood: { color: '#8f643e' },
	concrete: { color: '#8f918d' },
	brick: { color: '#9c4a3c' },
	plaster: { color: '#e6dfd1' },
	tile: { color: '#c4cdd1' },
	glass: { color: '#88c9f2', glass: true },
	stone: { color: '#78736c' },
	carpet: { color: '#7a3430' },
	fabric: { color: '#5c728c' },
	leather: { color: '#5c3a24' },
	metal: { color: '#a8b0b8' },
	plastic: { color: '#d4863b' },
	skin: { color: '#d9ad8b' },
	hair: { color: '#3b2b20' },
	water: { color: '#2b6f9c', glass: true, shape: 'plane', fx: 'ocean' },
	sand: { color: '#d9c08c' }
};

function makeWheel(x: number, y: number, z: number, r = 0.22, w = 0.14): TaxonomyPartV1 {
	return C(x, y, z, r, r, w, '#24211d', [Math.PI / 2, 0, 0]);
}

function makeTreeParts(x = 0, z = 0, scale = 1): TaxonomyPartV1[] {
	return [
		C(x, -0.25 * scale, z, 0.08 * scale, 0.13 * scale, 0.9 * scale, '#5e4028'),
		P('icosphere', [x, 0.35 * scale, z], [0.46 * scale, 0, 0], '#477540'),
		P('icosphere', [x - 0.18 * scale, 0.18 * scale, z + 0.1 * scale], [0.3 * scale, 0, 0], '#3c6637')
	];
}

function makePersonParts(pose: 'standing' | 'sitting' | 'kneeling' | 'lying' | 'crouching' | 'idle' = 'standing'): TaxonomyPartV1[] {
	if (pose === 'lying') {
		return [
			B(0, -0.5, -0.1, 0.42, 0.22, 0.62, '#4a627a'),
			S(0, -0.42, -0.58, 0.16, '#d9ad8b'),
			B(-0.11, -0.52, 0.46, 0.14, 0.16, 0.52, '#3a414a'),
			B(0.11, -0.52, 0.46, 0.14, 0.16, 0.52, '#3a414a')
		];
	}
	const dy = pose === 'kneeling' ? -0.26 : pose === 'crouching' ? -0.18 : pose === 'sitting' ? -0.14 : 0;
	const parts: TaxonomyPartV1[] = [
		S(0, 0.56 + dy, 0, 0.15, '#d9ad8b'), // head
		B(0, 0.16 + dy, 0, 0.42, 0.52, 0.22, '#4a627a'), // torso
		B(-0.29, 0.16 + dy, pose === 'crouching' ? 0.08 : 0, 0.12, 0.44, 0.12, '#4a627a'),
		B(0.29, 0.16 + dy, pose === 'crouching' ? 0.08 : 0, 0.12, 0.44, 0.12, '#4a627a')
	];
	if (pose === 'sitting') {
		parts.push(
			B(-0.11, -0.16 + dy, 0.2, 0.14, 0.14, 0.44, '#3a414a'),
			B(0.11, -0.16 + dy, 0.2, 0.14, 0.14, 0.44, '#3a414a'),
			B(-0.11, -0.36 + dy, 0.36, 0.12, 0.36, 0.12, '#3a414a'),
			B(0.11, -0.36 + dy, 0.36, 0.12, 0.36, 0.12, '#3a414a')
		);
	} else {
		const legH = pose === 'kneeling' ? 0.32 : pose === 'crouching' ? 0.38 : 0.56;
		parts.push(
			B(-0.11, -0.36 + dy + (0.56 - legH) / 2, 0, 0.14, legH, 0.14, '#3a414a'),
			B(0.11, -0.36 + dy + (0.56 - legH) / 2, 0, 0.14, legH, 0.14, '#3a414a')
		);
	}
	return parts;
}

/** Anonymous, illustrative facial blockout; never an identity or forensic likeness claim. */
function makeGeneratedHeadParts(): TaxonomyPartV1[] {
	return [
		S(0, 0.08, 0, 0.48, '#d9ad8b'),
		S(-0.145, 0.19, -0.425, 0.055, '#3b2b20'),
		S(0.145, 0.19, -0.425, 0.055, '#3b2b20'),
		S(0, 0.035, -0.475, 0.052, '#c89b79'),
		C(0, -0.105, -0.432, 0.014, 0.014, 0.14, '#7a3430', [0, 0, Math.PI / 2])
	];
}

function makeRoomShell(floorColor: string, wallColor: string, w = 2.0, d = 1.8): TaxonomyPartV1[] {
	return [
		B(0, -0.6, 0, w, 0.08, d, floorColor),
		B(0, 0.04, -d / 2 + 0.04, w, 1.24, 0.08, wallColor),
		B(-w / 2 + 0.04, 0.04, 0, 0.08, 1.24, d, wallColor)
	];
}

function makeCarParts(bodyColor = '#b03a2e', length = 1.6, height = 0.32): TaxonomyPartV1[] {
	return [
		B(0, -0.25, 0, length, height, 0.78, bodyColor),
		B(-0.08, 0.05, 0, length * 0.55, 0.3, 0.7, bodyColor),
		B(length * 0.2, 0.05, 0, 0.06, 0.24, 0.64, '#88c9f2', { glass: true }),
		B(-length * 0.36, 0.05, 0, 0.06, 0.24, 0.64, '#88c9f2', { glass: true }),
		makeWheel(-length * 0.32, -0.4, -0.41, 0.2, 0.12),
		makeWheel(length * 0.32, -0.4, -0.41, 0.2, 0.12),
		makeWheel(-length * 0.32, -0.4, 0.41, 0.2, 0.12),
		makeWheel(length * 0.32, -0.4, 0.41, 0.2, 0.12)
	];
}

function makeBuildingParts(w: number, h: number, d: number, wallColor: string, roofColor: string, flat = false): TaxonomyPartV1[] {
	const parts: TaxonomyPartV1[] = [
		B(0, -0.6, 0, w + 0.6, 0.06, d + 0.6, '#7a756c'),
		B(0, -0.57 + h / 2, 0, w, h, d, wallColor),
		B(0, -0.57 + 0.32, d / 2 + 0.01, 0.32, 0.64, 0.04, '#5a3f2d')
	];
	for (const wx of [-w * 0.3, w * 0.3]) {
		parts.push(B(wx, -0.57 + h * 0.62, d / 2 + 0.01, 0.28, 0.26, 0.04, '#88c9f2', { glass: true }));
	}
	if (flat) {
		parts.push(B(0, -0.57 + h + 0.06, 0, w + 0.08, 0.12, d + 0.08, roofColor));
	} else {
		parts.push(P('cone', [0, -0.57 + h + 0.26, 0], [0.02, Math.max(w, d) * 0.68, 0.52], roofColor, { rot: [0, Math.PI / 4, 0] }));
	}
	return parts;
}

function makeTableParts(w = 1.2, h = 0.62, d = 0.72, topColor = '#8f643e'): TaxonomyPartV1[] {
	const parts: TaxonomyPartV1[] = [B(0, h - 0.35, 0, w, 0.08, d, topColor)];
	for (const lx of [-w / 2 + 0.08, w / 2 - 0.08]) {
		for (const lz of [-d / 2 + 0.08, d / 2 - 0.08]) {
			parts.push(B(lx, -0.35 + h / 2 - 0.04, lz, 0.07, h, 0.07, '#5a3f2d'));
		}
	}
	return parts;
}

function makeChairParts(color = '#7a5234'): TaxonomyPartV1[] {
	return [
		B(0, -0.1, 0, 0.52, 0.08, 0.5, color),
		B(0, 0.26, -0.22, 0.52, 0.66, 0.07, color),
		B(-0.2, -0.38, -0.19, 0.06, 0.52, 0.06, '#4f3524'),
		B(0.2, -0.38, -0.19, 0.06, 0.52, 0.06, '#4f3524'),
		B(-0.2, -0.38, 0.19, 0.06, 0.52, 0.06, '#4f3524'),
		B(0.2, -0.38, 0.19, 0.06, 0.52, 0.06, '#4f3524')
	];
}

function makeSofaParts(color = '#5c728c'): TaxonomyPartV1[] {
	return [
		B(0, -0.28, 0, 1.5, 0.3, 0.68, color),
		B(0, 0.05, -0.26, 1.5, 0.42, 0.16, color),
		B(-0.68, -0.08, 0, 0.16, 0.32, 0.68, color),
		B(0.68, -0.08, 0, 0.16, 0.32, 0.68, color)
	];
}

function makeBedParts(): TaxonomyPartV1[] {
	return [
		B(0, -0.4, 0, 1.0, 0.22, 1.38, '#6b4f3a'),
		B(0, -0.24, 0, 0.94, 0.14, 1.32, '#f5f1e8'),
		B(0, -0.21, 0.24, 0.95, 0.16, 0.78, '#3a5f7d'),
		B(0, -0.12, -0.45, 0.68, 0.11, 0.28, '#faf8f3'),
		B(0, -0.04, -0.68, 1.02, 0.62, 0.08, '#5a3f2d')
	];
}

function recipe(
	id: string,
	status: TaxonomyCoverageStatusV1,
	family: string,
	label: string,
	parts: TaxonomyPartV1[],
	gapNote: string | null = null,
	defaultFx: TaxonomyFxHintV1 = 'none'
): TaxonomyPreviewRecipeV1 {
	return {
		id,
		status,
		family,
		label,
		estimatedTris: estimateRecipeTrisV1(parts),
		defaultFx,
		parts,
		gapNote
	};
}

/**
 * Pure non-geometric prefixes (provenance, workflows, telemetry, abstract rules).
 * Explicitly reported as `not_geometric` in coverage audits rather than faked with cubes.
 */
const NON_GEOMETRIC_NAMESPACES = new Set([
	'observation',
	'event',
	'provenance',
	'render',
	'workflow',
	'scene-context',
	'safety'
]);

const NON_GEOMETRIC_SUBPATHS = new Set([
	'geometry.representation',
	'geometry.shape-operation',
	'geometry.precision',
	'space.floor',
	'space.navigation',
	'actor.role',
	'material.render',
	'material.light-color',
	'material.color-model'
]);

const VISUAL_ROOT_NAMESPACES = new Set(['space', 'geometry', 'object', 'actor', 'material']);

const VISUAL_SUBPATHS = new Set([
	'space.site',
	'space.building',
	'space.room',
	'space.outdoor-zone',
	'space.structure',
	'geometry.primitive',
	'geometry.composite',
	'object.furniture',
	'object.fixture',
	'object.appliance',
	'object.personal-item',
	'object.transport',
	'object.landscape',
	'object.evidence-proxy',
	'actor.representation',
	'actor.component',
	'actor.pose',
	'material.surface'
]);

const WORLD_ENV_IDS_V1 = new Set([
	'street_intersection',
	'gas_station',
	'residential_interior',
	'courtyard',
	'courtroom',
	'beach_shore'
]);

/** Build a deterministic low-poly preview recipe for any `pa:*` ontology concept or world environment. */
export function buildTaxonomyPrimitiveRecipeV1(id: string): TaxonomyPreviewRecipeV1 {
	// 1. World Scene Environments (6 canonical environments in WORLD_SCENE_ENVIRONMENTS_V1; accepts both `env:<id>` and bare `<id>`)
	if (id.startsWith('env:') || WORLD_ENV_IDS_V1.has(id)) {
		const envId = id.startsWith('env:') ? id.slice(4) : id;
		switch (envId) {
			case 'street_intersection':
				return recipe(id, 'dedicated', 'environment', 'Street Intersection', [
					B(0, -0.6, 0, 2.4, 0.06, 2.4, '#363432'),
					B(0, -0.56, 0, 0.72, 0.02, 2.4, '#4d4a46'),
					B(0, -0.56, 0, 2.4, 0.02, 0.72, '#4d4a46'),
					...[-0.24, 0, 0.24].map((x) => B(x, -0.54, -0.52, 0.1, 0.015, 0.36, '#efeae0')),
					C(0.7, -0.1, 0.7, 0.035, 0.045, 0.96, '#2d2d2d'),
					S(0.7, 0.42, 0.7, 0.08, '#ffe3a3', { emissive: '#ffcf70' })
				], 'Illustrative blockout (not measured road geometry).');
			case 'gas_station':
				return recipe(id, 'dedicated', 'environment', 'Gas Station', [
					B(0, -0.6, 0, 2.4, 0.06, 2.0, '#3a3836'),
					B(0, 0.26, 0, 1.8, 0.14, 1.1, '#d8d2c6'),
					C(-0.65, -0.18, 0, 0.07, 0.07, 0.84, '#7a756c'),
					C(0.65, -0.18, 0, 0.07, 0.07, 0.84, '#7a756c'),
					B(-0.22, -0.35, 0, 0.22, 0.48, 0.18, '#b03a2e'),
					B(0.22, -0.35, 0, 0.22, 0.48, 0.18, '#b03a2e'),
					B(0, 0.18, 0, 0.3, 0.04, 0.16, '#fff4cf', { emissive: '#ffe082' }),
					...makeCarParts('#a83226', 0.95, 0.2).map((p) => ({ ...p, pos: [p.pos[0], p.pos[1] + 0.02, p.pos[2] + 0.68] as [number, number, number] }))
				], 'Illustrative gas-station canopy + pump blockout.');
			case 'residential_interior':
				return recipe(id, 'dedicated', 'environment', 'Residential Interior', [
					...makeRoomShell('#b39a7d', '#ebe4d6', 2.2, 1.9),
					...makeBedParts().map((p) => ({ ...p, pos: [p.pos[0] * 0.72 - 0.5, p.pos[1] - 0.08, p.pos[2] * 0.72 - 0.1] as [number, number, number], size: [p.size[0] * 0.72, p.size[1] * 0.72, p.size[2] * 0.72] as [number, number, number] })),
					...makeSofaParts('#4d647d').map((p) => ({ ...p, pos: [p.pos[0] * 0.55 + 0.48, p.pos[1] - 0.12, p.pos[2] * 0.55 + 0.3] as [number, number, number], size: [p.size[0] * 0.55, p.size[1] * 0.55, p.size[2] * 0.55] as [number, number, number] }))
				], 'Illustrative cutaway interior blockout.');
			case 'courtyard':
				return recipe(id, 'dedicated', 'environment', 'Courtyard', [
					B(0, -0.6, 0, 2.3, 0.06, 2.3, '#c8bfa9'),
					B(0, -0.56, 0, 0.78, 0.03, 0.78, '#7a756c'),
					C(0, -0.44, 0, 0.28, 0.32, 0.22, '#2b6f9c'),
					...makeTreeParts(-0.78, -0.78, 0.85),
					...makeTreeParts(0.78, -0.78, 0.78),
					B(0.58, -0.44, 0.65, 0.65, 0.12, 0.24, '#7a5234')
				]);
			case 'courtroom':
				return recipe(id, 'dedicated', 'environment', 'Courtroom', [
					...makeRoomShell('#7d5e42', '#e4d8c5', 2.4, 2.0),
					B(0, -0.26, -0.55, 1.35, 0.62, 0.45, '#593923'), // judge bench
					B(-0.55, -0.4, 0.28, 0.7, 0.34, 0.32, '#6b472b'), // counsel table L
					B(0.55, -0.4, 0.28, 0.7, 0.34, 0.32, '#6b472b'), // counsel table R
					B(-0.92, -0.34, -0.1, 0.24, 0.46, 0.85, '#613f26') // jury box
				], 'Illustrative courtroom layout blockout.');
			case 'beach_shore':
				return recipe(id, 'dedicated', 'environment', 'Beach Shore', [
					B(0, -0.58, 0.55, 2.4, 0.08, 1.3, '#d9c08c'),
					B(0, -0.6, -0.65, 2.4, 0.06, 1.2, '#2a6f9c', { glass: true }),
					C(-0.45, -0.16, 0.5, 0.03, 0.03, 0.85, '#d4d0c8'),
					P('cone', [-0.45, 0.28, 0.5], [0.02, 0.56, 0.24], '#b83c2c'),
					P('icosphere', [0.7, -0.46, 0.45], [0.22, 0, 0], '#78736c')
				], null, 'ocean');
		}
	}

	if (!id.startsWith('pa:')) {
		return recipe(id, 'not_geometric', 'unknown', id, [], 'Non-taxonomy ID.');
	}

	const path = id.slice(3);
	const parts = path.split('.');
	const ns = parts[0] ?? '';
	const sub = parts.length >= 2 ? `${parts[0]}.${parts[1]}` : ns;
	const leaf = parts.slice(2).join('.');

	if (NON_GEOMETRIC_NAMESPACES.has(ns) || NON_GEOMETRIC_SUBPATHS.has(sub)) {
		return recipe(
			id,
			'not_geometric',
			sub,
			path,
			[],
			`Abstract/metadata concept (${sub}) — intentionally has no 3D mesh.`
		);
	}

	// Namespace roots (`pa:space`, `pa:geometry`, `pa:object`, `pa:actor`, `pa:material`, or `pa:space.room`)
	if (!leaf) {
		const isKnownRoot = parts.length === 1 ? VISUAL_ROOT_NAMESPACES.has(ns) : VISUAL_SUBPATHS.has(sub);
		if (!isKnownRoot) {
			return recipe(id, 'not_geometric', sub, path, [], `Unknown/non-visual taxonomy ID (${id}).`);
		}
		return recipe(
			id,
			'shared_family',
			sub,
			`${path} (group)`,
			[B(0, -0.1, 0, 1.0, 0.72, 1.0, '#8d7b68', { wireframe: true }), B(0, -0.1, 0, 0.42, 0.42, 0.42, '#67140f')],
			`Abstract namespace root (${path}); inspect child leaves for dedicated shapes.`
		);
	}

	// material.surface.*
	if (sub === 'material.surface') {
		const sw = MATERIAL_SWATCHES[leaf] ?? { color: '#9c9384' };
		const shape = sw.shape ?? (leaf === 'skin' || leaf === 'hair' ? 'sphere' : 'box');
		return recipe(
			id,
			'material_swatch',
			sub,
			`${leaf} surface swatch`,
			[
				shape === 'plane'
					? P('plane', [0, -0.1, 0], [1.6, 1.6, 0], sw.color, { rot: [-Math.PI / 2, 0, 0], glass: sw.glass, doubleSide: true })
					: shape === 'sphere'
						? S(0, 0, 0, 0.62, sw.color, { glass: sw.glass })
						: B(0, 0, 0, 1.0, 1.0, 1.0, sw.color, { glass: sw.glass })
			],
			'Flat color/alpha swatch only — PBR normal/roughness/albedo maps not yet baked.',
			sw.fx ?? 'none'
		);
	}

	// geometry.primitive.*
	if (sub === 'geometry.primitive') {
		switch (leaf) {
			case 'box': return recipe(id, 'dedicated', sub, 'Box', [B(0, 0, 0, 1.0, 1.0, 1.0, '#8d7b68')]);
			case 'sphere': return recipe(id, 'dedicated', sub, 'Sphere', [S(0, 0, 0, 0.64, '#8d7b68')]);
			case 'cylinder': return recipe(id, 'dedicated', sub, 'Cylinder', [C(0, 0, 0, 0.48, 0.48, 1.2, '#8d7b68')]);
			case 'cone': return recipe(id, 'dedicated', sub, 'Cone', [P('cone', [0, 0, 0], [0.02, 0.58, 1.25], '#8d7b68')]);
			case 'torus': return recipe(id, 'dedicated', sub, 'Torus', [P('torus', [0, 0, 0], [0.56, 0.16, 16], '#8d7b68')]);
			case 'plane': return recipe(id, 'dedicated', sub, 'Plane', [P('plane', [0, 0, 0], [1.5, 1.5, 0], '#8d7b68', { rot: [-Math.PI / 2, 0, 0], doubleSide: true })]);
			case 'circle': return recipe(id, 'dedicated', sub, 'Circle Disc', [C(0, 0, 0, 0.72, 0.72, 0.04, '#8d7b68')]);
			case 'rectangle': return recipe(id, 'dedicated', sub, 'Rectangle', [B(0, 0, 0, 1.5, 0.06, 0.9, '#8d7b68')]);
			case 'line': return recipe(id, 'dedicated', sub, 'Line Segment', [C(0, 0, 0, 0.04, 0.04, 1.8, '#d4a64a', [0, 0, Math.PI / 2])]);
			case 'capsule': return recipe(id, 'dedicated', sub, 'Capsule', [P('capsule', [0, 0, 0], [0.36, 0.65, 0], '#8d7b68')]);
			case 'polygon-prism': return recipe(id, 'dedicated', sub, 'Polygon Prism', [C(0, 0, 0, 0.55, 0.55, 1.1, '#8d7b68')]);
			case 'triangle': return recipe(id, 'dedicated', sub, 'Triangle Prism', [P('wedge', [0, 0, 0], [1.1, 0.08, 1.1], '#8d7b68')]);
			case 'polygon': return recipe(id, 'dedicated', sub, 'Polygon Extrusion', [C(0, 0, 0, 0.68, 0.68, 0.12, '#8d7b68')]);
		}
	}

	// geometry.composite.* & object.furniture.*
	if (sub === 'geometry.composite' || sub === 'object.furniture') {
		switch (leaf) {
			case 'table': return recipe(id, 'dedicated', sub, 'Table', makeTableParts());
			case 'desk': return recipe(id, 'dedicated', sub, 'Desk', [...makeTableParts(1.35, 0.66, 0.68, '#7a5234'), B(0.45, -0.05, 0, 0.36, 0.48, 0.62, '#5a3f2d')]);
			case 'chair': return recipe(id, 'dedicated', sub, 'Chair', makeChairParts());
			case 'stool': return recipe(id, 'dedicated', sub, 'Stool', [C(0, 0.06, 0, 0.28, 0.28, 0.08, '#8f643e'), C(-0.16, -0.25, -0.16, 0.04, 0.03, 0.58, '#4f3524'), C(0.16, -0.25, -0.16, 0.04, 0.03, 0.58, '#4f3524'), C(0, -0.25, 0.2, 0.04, 0.03, 0.58, '#4f3524')]);
			case 'sofa': return recipe(id, 'dedicated', sub, 'Sofa', makeSofaParts());
			case 'bed': return recipe(id, 'dedicated', sub, 'Bed', makeBedParts());
			case 'cabinet':
			case 'dresser': return recipe(id, 'dedicated', sub, leaf === 'dresser' ? 'Dresser' : 'Cabinet', [B(0, -0.08, 0, 1.0, 0.92, 0.5, '#7a5234'), B(0, 0.14, 0.26, 0.86, 0.2, 0.03, '#5a3f2d'), B(0, -0.12, 0.26, 0.86, 0.2, 0.03, '#5a3f2d'), B(0, -0.38, 0.26, 0.86, 0.2, 0.03, '#5a3f2d')]);
			case 'shelf':
			case 'bookcase': return recipe(id, 'dedicated', sub, leaf === 'bookcase' ? 'Bookcase' : 'Shelf', [B(-0.46, 0, 0, 0.06, 1.32, 0.36, '#6b472b'), B(0.46, 0, 0, 0.06, 1.32, 0.36, '#6b472b'), B(0, 0.62, 0, 0.96, 0.06, 0.36, '#6b472b'), B(0, 0.2, 0, 0.92, 0.05, 0.34, '#7d5637'), B(0, -0.22, 0, 0.92, 0.05, 0.34, '#7d5637'), B(0, -0.62, 0, 0.96, 0.06, 0.36, '#6b472b')]);
			case 'bench': return recipe(id, 'dedicated', sub, 'Bench', [B(0, -0.14, 0, 1.4, 0.08, 0.42, '#7a5234'), B(-0.56, -0.38, 0, 0.08, 0.42, 0.36, '#2f2d2a'), B(0.56, -0.38, 0, 0.08, 0.42, 0.36, '#2f2d2a')]);
			case 'nightstand': return recipe(id, 'dedicated', sub, 'Nightstand', [B(0, -0.3, 0, 0.48, 0.48, 0.44, '#6b472b'), B(0, -0.2, 0.23, 0.38, 0.14, 0.03, '#4f3524'), C(0, 0.08, 0, 0.12, 0.16, 0.22, '#ffe3a3', undefined)]);
			case 'counter': return recipe(id, 'dedicated', sub, 'Counter', [B(0, -0.18, 0, 1.6, 0.72, 0.62, '#d8d0c2'), B(0, 0.22, 0, 1.66, 0.08, 0.68, '#55524e')]);
			case 'lamp': return recipe(id, 'dedicated', sub, 'Lamp', [C(0, -0.5, 0, 0.18, 0.22, 0.06, '#3c3834'), C(0, -0.1, 0, 0.03, 0.03, 0.78, '#4a4540'), P('cone', [0, 0.36, 0], [0.16, 0.28, 0.32], '#f2e0b6', { emissive: '#ffdf8c' })]);
			case 'door-frame': return recipe(id, 'dedicated', sub, 'Door Frame', [B(-0.46, 0, 0, 0.1, 1.45, 0.14, '#5a3f2d'), B(0.46, 0, 0, 0.1, 1.45, 0.14, '#5a3f2d'), B(0, 0.68, 0, 1.02, 0.1, 0.14, '#5a3f2d')]);
			case 'staircase': return recipe(id, 'dedicated', sub, 'Staircase', [0, 1, 2, 3, 4, 5].map((i) => B(0, -0.5 + i * 0.2, 0.65 - i * 0.25, 1.1, 0.14, 0.28, '#b8ab96')));
			case 'person-proxy': return recipe(id, 'shared_family', sub, 'Person Proxy', makePersonParts('standing'), 'Proxy silhouette only; use rigged GLB actor for animation.');
			case 'vehicle-proxy': return recipe(id, 'shared_family', sub, 'Vehicle Proxy', makeCarParts('#7a8794'), 'Generic low-poly vehicle proxy.');
			case 'beach-umbrella': return recipe(id, 'dedicated', sub, 'Beach Umbrella', [C(0, -0.15, 0, 0.035, 0.035, 1.1, '#d8d4cc'), P('cone', [0, 0.42, 0], [0.02, 0.85, 0.34], '#c43e2e')]);
		}
	}

	// object.fixture.*
	if (sub === 'object.fixture') {
		switch (leaf) {
			case 'sink': return recipe(id, 'dedicated', sub, 'Sink', [B(0, -0.05, 0, 0.68, 0.22, 0.48, '#e8e6e1'), C(0, -0.36, 0, 0.12, 0.16, 0.48, '#dcd9d2'), C(0, 0.14, -0.18, 0.03, 0.03, 0.18, '#b0b8c0')]);
			case 'toilet': return recipe(id, 'dedicated', sub, 'Toilet', [C(0, -0.38, 0.1, 0.22, 0.18, 0.36, '#efede8'), B(0, 0.06, -0.22, 0.44, 0.56, 0.24, '#e6e3dd'), B(0, -0.18, 0.12, 0.44, 0.06, 0.48, '#faf8f3')]);
			case 'bathtub': return recipe(id, 'dedicated', sub, 'Bathtub', [B(0, -0.3, 0, 1.45, 0.48, 0.72, '#efede8'), B(0, -0.12, 0, 1.28, 0.22, 0.56, '#8ac6eb', { glass: true })]);
			case 'shower': return recipe(id, 'dedicated', sub, 'Shower Stall', [B(0, -0.58, 0, 0.96, 0.08, 0.96, '#d8d5ce'), B(-0.44, 0.06, 0, 0.08, 1.24, 0.96, '#dce6ea'), B(0, 0.06, -0.44, 0.96, 1.24, 0.08, '#88c9f2', { glass: true }), C(0.32, 0.45, -0.32, 0.03, 0.03, 0.28, '#aeb6be')]);
			case 'faucet': return recipe(id, 'dedicated', sub, 'Faucet', [C(-0.1, -0.1, -0.1, 0.04, 0.05, 0.26, '#b0b8c0'), C(0.08, 0.02, 0.02, 0.03, 0.03, 0.34, '#c0c8d0', [Math.PI / 2, 0, 0])]);
			case 'switch':
			case 'outlet': return recipe(id, 'dedicated', sub, leaf === 'switch' ? 'Wall Switch' : 'Power Outlet', [B(0, 0, 0, 0.45, 0.7, 0.06, '#efeae0'), B(0, leaf === 'switch' ? 0.04 : -0.1, 0.05, 0.14, 0.22, 0.06, leaf === 'switch' ? '#c8c0b4' : '#3a3632')]);
			case 'light-fixture': return recipe(id, 'dedicated', sub, 'Light Fixture', [C(0, 0.38, 0, 0.16, 0.2, 0.08, '#4a4540'), S(0, 0.18, 0, 0.18, '#ffe3a3', { emissive: '#ffcf66' })]);
			case 'radiator':
			case 'heater': return recipe(id, 'dedicated', sub, leaf === 'radiator' ? 'Radiator' : 'Heater', [-0.4, -0.2, 0, 0.2, 0.4].map((x) => B(x, -0.1, 0, 0.12, 0.72, 0.22, '#dbd6ce')));
		}
	}

	// object.appliance.*
	if (sub === 'object.appliance') {
		switch (leaf) {
			case 'oven':
			case 'stove': return recipe(id, 'dedicated', sub, leaf === 'oven' ? 'Oven' : 'Stove', [B(0, -0.14, 0, 0.78, 0.82, 0.68, '#d4d0c8'), B(0, -0.18, 0.35, 0.56, 0.42, 0.04, '#242220'), C(-0.2, 0.3, -0.15, 0.11, 0.11, 0.04, '#2a2826'), C(0.2, 0.3, -0.15, 0.11, 0.11, 0.04, '#2a2826'), C(-0.2, 0.3, 0.15, 0.11, 0.11, 0.04, '#2a2826'), C(0.2, 0.3, 0.15, 0.11, 0.11, 0.04, '#2a2826')]);
			case 'refrigerator': return recipe(id, 'dedicated', sub, 'Refrigerator', [B(0, 0, 0, 0.78, 1.48, 0.72, '#e3e5e6'), B(0, 0.36, 0.37, 0.74, 0.62, 0.04, '#d3d7da'), B(0, -0.32, 0.37, 0.74, 0.74, 0.04, '#d3d7da')]);
			case 'microwave': return recipe(id, 'dedicated', sub, 'Microwave', [B(0, 0, 0, 0.85, 0.48, 0.52, '#d8d5ce'), B(-0.1, 0, 0.27, 0.52, 0.34, 0.03, '#222426')]);
			case 'kettle': return recipe(id, 'shared_family', sub, 'Kettle', [C(0, -0.1, 0, 0.2, 0.26, 0.44, '#aeb6be'), P('cone', [0, 0.18, 0], [0.04, 0.2, 0.12], '#8a929a'), B(0.24, -0.02, 0, 0.1, 0.26, 0.06, '#2f2d2a')], 'Simplified low-poly kettle blockout.');
			case 'dishwasher':
			case 'washer':
			case 'dryer': return recipe(id, 'dedicated', sub, leaf[0]!.toUpperCase() + leaf.slice(1), [B(0, -0.06, 0, 0.76, 0.86, 0.68, '#e6e4df'), leaf === 'dishwasher' ? B(0, 0.26, 0.35, 0.66, 0.12, 0.03, '#525252') : C(0, -0.08, 0.35, 0.24, 0.24, 0.06, '#2b3238', [Math.PI / 2, 0, 0])]);
			case 'television': return recipe(id, 'dedicated', sub, 'Television', [B(0, 0.08, 0, 1.48, 0.86, 0.08, '#1e1d1c'), B(0, -0.44, 0, 0.5, 0.06, 0.28, '#383633'), B(0, -0.38, 0, 0.14, 0.18, 0.12, '#383633')]);
			case 'computer': return recipe(id, 'dedicated', sub, 'Computer Workstation', [B(0, 0.18, -0.12, 0.92, 0.56, 0.06, '#252629'), B(0, -0.18, -0.12, 0.12, 0.22, 0.1, '#44464a'), B(0, -0.32, 0.18, 0.62, 0.04, 0.22, '#3b3d40'), B(0.68, 0.02, -0.05, 0.28, 0.68, 0.52, '#2b2d30')]);
		}
	}

	// object.personal-item.*
	if (sub === 'object.personal-item') {
		switch (leaf) {
			case 'plate': return recipe(id, 'dedicated', sub, 'Plate', [C(0, -0.1, 0, 0.58, 0.44, 0.08, '#f0ece4')]);
			case 'cup':
			case 'glass': return recipe(id, 'dedicated', sub, leaf === 'glass' ? 'Drinking Glass' : 'Cup', [C(0, 0, 0, 0.22, 0.18, 0.52, leaf === 'glass' ? '#88c9f2' : '#f0ece4', undefined)]);
			case 'bottle': return recipe(id, 'dedicated', sub, 'Bottle', [C(0, -0.14, 0, 0.2, 0.22, 0.64, '#3a7a5c'), C(0, 0.3, 0, 0.08, 0.12, 0.28, '#3a7a5c')]);
			case 'knife':
			case 'fork':
			case 'spoon': return recipe(id, 'shared_family', sub, leaf[0]!.toUpperCase() + leaf.slice(1), [B(-0.35, 0, 0, 0.55, 0.06, 0.1, '#5a3f2d'), B(0.28, 0, 0, 0.72, 0.03, leaf === 'spoon' ? 0.18 : 0.11, '#b8c0c8')], 'Utensil silhouette proxy (no sculpted tines/bowl).');
			case 'phone': return recipe(id, 'dedicated', sub, 'Phone', [B(0, 0, 0, 0.42, 0.84, 0.06, '#232426'), B(0, 0.02, 0.035, 0.36, 0.7, 0.01, '#4c7ea8', { glass: true })]);
			case 'wallet': return recipe(id, 'dedicated', sub, 'Wallet', [B(0, 0, 0, 0.68, 0.44, 0.12, '#5c3a24')]);
			case 'bag': return recipe(id, 'dedicated', sub, 'Bag', [B(0, -0.1, 0, 0.72, 0.62, 0.32, '#4a3d33'), P('torus', [0, 0.26, 0], [0.22, 0.04, 10], '#332920')]);
			case 'key': return recipe(id, 'dedicated', sub, 'Key', [P('torus', [-0.36, 0, 0], [0.2, 0.05, 10], '#d4a64a'), B(0.18, 0, 0, 0.76, 0.07, 0.05, '#d4a64a'), B(0.42, -0.09, 0, 0.12, 0.14, 0.05, '#d4a64a')]);
			case 'shoes': return recipe(id, 'shared_family', sub, 'Shoes Pair', [B(-0.26, -0.25, 0.08, 0.28, 0.2, 0.64, '#3a3430'), B(0.26, -0.25, 0.08, 0.28, 0.2, 0.64, '#3a3430')], 'Blockout footwear proxy.');
			case 'hat': return recipe(id, 'dedicated', sub, 'Hat', [C(0, -0.12, 0, 0.62, 0.62, 0.05, '#3b322b'), C(0, 0.1, 0, 0.28, 0.34, 0.38, '#4a3f36')]);
		}
	}

	// object.transport.*
	if (sub === 'object.transport') {
		switch (leaf) {
			case 'car': return recipe(id, 'dedicated', sub, 'Car', makeCarParts('#b03a2e'));
			case 'bus': return recipe(id, 'dedicated', sub, 'Bus', [B(0, 0, 0, 2.0, 0.78, 0.78, '#d49a2a'), B(0, 0.12, 0.4, 1.72, 0.28, 0.04, '#88c9f2', { glass: true }), makeWheel(-0.68, -0.4, -0.41, 0.22, 0.14), makeWheel(0.68, -0.4, -0.41, 0.22, 0.14), makeWheel(-0.68, -0.4, 0.41, 0.22, 0.14), makeWheel(0.68, -0.4, 0.41, 0.22, 0.14)]);
			case 'truck': return recipe(id, 'dedicated', sub, 'Truck', [B(0.58, -0.08, 0, 0.64, 0.56, 0.78, '#b03a2e'), B(-0.36, 0.02, 0, 1.2, 0.78, 0.84, '#d8d4cc'), makeWheel(-0.66, -0.4, -0.43, 0.22, 0.14), makeWheel(0.6, -0.4, -0.43, 0.22, 0.14), makeWheel(-0.66, -0.4, 0.43, 0.22, 0.14), makeWheel(0.6, -0.4, 0.43, 0.22, 0.14)]);
			case 'motorcycle':
			case 'scooter':
			case 'bicycle': return recipe(id, 'shared_family', sub, leaf[0]!.toUpperCase() + leaf.slice(1), [makeWheel(-0.56, -0.32, 0, 0.28, 0.1), makeWheel(0.56, -0.32, 0, 0.28, 0.1), B(0, -0.06, 0, 0.92, leaf === 'motorcycle' ? 0.34 : 0.14, 0.14, '#5a6a7a'), C(0.42, 0.16, 0, 0.04, 0.04, 0.48, '#2d2d2d')], 'Two-wheel vehicle proxy (no spokes/chain/handlebars detail).');
			case 'boat': return recipe(id, 'shared_family', sub, 'Boat', [B(0, -0.18, 0, 1.75, 0.26, 0.68, '#d8d4cc'), B(0, 0.08, -0.1, 0.72, 0.3, 0.56, '#3f5f82'), P('cone', [1.0, -0.18, 0], [0.02, 0.38, 0.52], '#d8d4cc', { rot: [0, 0, -Math.PI / 2] })], 'Low-poly hull blockout (no curved lofted keel).');
		}
	}

	// object.landscape.*
	if (sub === 'object.landscape') {
		switch (leaf) {
			case 'tree': return recipe(id, 'dedicated', sub, 'Tree', makeTreeParts(0, 0, 1.15));
			case 'shrub': return recipe(id, 'dedicated', sub, 'Shrub', [P('icosphere', [-0.22, -0.15, 0], [0.36, 0, 0], '#3c6637'), P('icosphere', [0.22, -0.18, 0.1], [0.32, 0, 0], '#477540'), P('icosphere', [0, -0.05, -0.12], [0.34, 0, 0], '#4f8245')]);
			case 'grass': return recipe(id, 'dedicated', sub, 'Grass Patch', [B(0, -0.5, 0, 1.6, 0.08, 1.6, '#4d7c3f'), ...[-0.4, 0, 0.4].map((x) => P('plane', [x, -0.25, 0], [0.55, 0.48, 0], '#5a9148', { doubleSide: true }))]);
			case 'rock': return recipe(id, 'dedicated', sub, 'Rock', [P('icosphere', [0, -0.1, 0], [0.62, 0, 0], '#78736c')]);
			case 'sand': return recipe(id, 'dedicated', sub, 'Sand Mound', [B(0, -0.45, 0, 1.8, 0.18, 1.4, '#d9c08c')]);
			case 'water': return recipe(id, 'dedicated', sub, 'Water Surface', [P('plane', [0, -0.2, 0], [1.9, 1.9, 0], '#2a6f9c', { rot: [-Math.PI / 2, 0, 0], glass: true, doubleSide: true })], null, 'ocean');
			case 'lamp-post': return recipe(id, 'dedicated', sub, 'Lamp Post', [C(0, -0.05, 0, 0.05, 0.07, 1.35, '#2f2d2a'), S(0, 0.68, 0, 0.14, '#ffe3a3', { emissive: '#ffcf66' })]);
			case 'trash-bin': return recipe(id, 'dedicated', sub, 'Trash Bin', [C(0, -0.08, 0, 0.32, 0.26, 0.78, '#4a5258'), C(0, 0.34, 0, 0.35, 0.35, 0.08, '#363b40')]);
			case 'fire-pit': return recipe(id, 'dedicated', sub, 'Fire Pit', [C(0, -0.4, 0, 0.52, 0.56, 0.12, '#3a3530')], null, 'fire');
		}
	}

	// object.evidence-proxy.*
	if (sub === 'object.evidence-proxy') {
		switch (leaf) {
			case 'marker': return recipe(id, 'dedicated', sub, 'Evidence Marker', [P('wedge', [0, -0.1, 0], [0.62, 0.58, 0.52], '#e6b822')]);
			case 'footprint-card': return recipe(id, 'dedicated', sub, 'Footprint Card', [B(0, -0.45, 0, 0.72, 0.03, 1.25, '#faf8f3'), C(0, -0.42, 0.16, 0.18, 0.16, 0.02, '#4a433d'), C(0, -0.42, -0.22, 0.14, 0.13, 0.02, '#4a433d')]);
			case 'measurement-line': return recipe(id, 'dedicated', sub, 'Measurement Line', [C(0, 0, 0, 0.03, 0.03, 1.8, '#e6b822', [0, 0, Math.PI / 2]), B(-0.9, 0, 0, 0.04, 0.28, 0.04, '#e6b822'), B(0.9, 0, 0, 0.04, 0.28, 0.04, '#e6b822')]);
			case 'bounding-box': return recipe(id, 'dedicated', sub, 'Bounding Box', [B(0, 0, 0, 1.15, 1.15, 1.15, '#d4a64a', { wireframe: true })]);
			case 'annotation-pin': return recipe(id, 'dedicated', sub, 'Annotation Pin', [C(0, -0.2, 0, 0.03, 0.03, 0.85, '#b83c2c'), S(0, 0.34, 0, 0.22, '#67140f', { emissive: '#b83c2c' })]);
			case 'trajectory-line': return recipe(id, 'dedicated', sub, 'Trajectory Line', [C(0, 0, 0, 0.03, 0.03, 2.0, '#c43e2e', [0, 0, -Math.PI / 3]), P('cone', [0.866, 0.5, 0], [0.01, 0.12, 0.24], '#c43e2e', { rot: [0, 0, -Math.PI / 3] })]);
		}
	}

	// actor.representation.*, actor.pose.*, actor.component.*
	if (sub === 'actor.representation') {
		if (leaf === 'generated-head') return recipe(id, 'dedicated', sub, 'Generated Head Proxy', makeGeneratedHeadParts(), 'Anonymous illustrative blockout only; not an identity likeness or forensic conclusion.');
		if (leaf === 'portrait-card' || leaf === 'sprite') return recipe(id, 'dedicated', sub, leaf === 'sprite' ? 'Sprite Card' : 'Portrait Card', [P('plane', [0, 0, 0], [1.1, 1.35, 0], '#c9c1b2', { doubleSide: true }), S(0, 0.18, 0.02, 0.2, '#8d7b68')]);
		return recipe(id, 'shared_family', sub, leaf, makePersonParts('standing'), 'Generic humanoid proxy — load GLB actor/rig for skeletal animation.');
	}
	if (sub === 'actor.pose') {
		const validPose = ['standing', 'sitting', 'kneeling', 'lying', 'crouching', 'idle'].includes(leaf)
			? (leaf as 'standing' | 'sitting' | 'kneeling' | 'lying' | 'crouching' | 'idle')
			: 'standing';
		return recipe(id, 'dedicated', sub, `Pose: ${leaf}`, makePersonParts(validPose), 'Static blockout pose only — no keyframe rig yet.');
	}
	if (sub === 'actor.component') {
		if (leaf === 'head') return recipe(id, 'dedicated', sub, 'Head', [S(0, 0, 0, 0.48, '#d9ad8b')]);
		if (leaf === 'torso') return recipe(id, 'dedicated', sub, 'Torso', [B(0, 0, 0, 0.72, 0.92, 0.38, '#4a627a')]);
		if (leaf === 'hair-card') return recipe(id, 'dedicated', sub, 'Hair Card', [P('plane', [0, 0, 0], [0.8, 1.1, 0], '#3b2b20', { doubleSide: true })], 'Alpha-card placeholder — hair strand atlas missing.');
		if (leaf === 'clothing') return recipe(id, 'shared_family', sub, 'Clothing', [B(0, 0, 0, 0.76, 0.88, 0.36, '#67140f'), B(-0.5, 0.18, 0, 0.28, 0.46, 0.24, '#67140f'), B(0.5, 0.18, 0, 0.28, 0.46, 0.24, '#67140f')], 'Generic torso garment blockout.');
		if (leaf.includes('arm') || leaf.includes('leg')) return recipe(id, 'dedicated', sub, leaf, [P('capsule', [0, 0, 0], [0.18, 0.85, 0], leaf.includes('leg') ? '#3a414a' : '#d9ad8b')]);
		if (leaf.includes('hand') || leaf.includes('foot')) return recipe(id, 'dedicated', sub, leaf, [B(0, 0, 0, 0.36, 0.18, 0.56, leaf.includes('foot') ? '#3a3430' : '#d9ad8b')]);
		return recipe(id, 'shared_family', sub, leaf, [S(0, 0, 0, 0.34, '#d9ad8b')], 'Simplified anatomical proxy.');
	}

	// space.structure.*
	if (sub === 'space.structure') {
		switch (leaf) {
			case 'wall': return recipe(id, 'dedicated', sub, 'Wall', [B(0, 0, 0, 1.8, 1.2, 0.14, '#e5ddce')]);
			case 'floor-slab': return recipe(id, 'dedicated', sub, 'Floor Slab', [B(0, -0.45, 0, 2.0, 0.16, 2.0, '#9a9690')]);
			case 'ceiling': return recipe(id, 'dedicated', sub, 'Ceiling', [B(0, 0.45, 0, 2.0, 0.12, 2.0, '#f0ece4')]);
			case 'roof': return recipe(id, 'dedicated', sub, 'Roof', [P('cone', [0, 0.05, 0], [0.02, 1.35, 0.85], '#7a3c2f', { rot: [0, Math.PI / 4, 0] })]);
			case 'door': return recipe(id, 'dedicated', sub, 'Door', [B(0, 0, 0, 0.85, 1.48, 0.08, '#6b472b'), S(0.32, -0.05, 0.08, 0.05, '#d4a64a')]);
			case 'window': return recipe(id, 'dedicated', sub, 'Window', [B(0, 0, 0, 1.15, 0.92, 0.06, '#88c9f2', { glass: true }), B(0, 0.48, 0, 1.22, 0.08, 0.12, '#4a4540'), B(0, -0.48, 0, 1.22, 0.08, 0.12, '#4a4540')]);
			case 'doorway': return recipe(id, 'dedicated', sub, 'Doorway', [B(-0.55, 0, 0, 0.25, 1.42, 0.18, '#e5ddce'), B(0.55, 0, 0, 0.25, 1.42, 0.18, '#e5ddce'), B(0, 0.62, 0, 1.35, 0.22, 0.18, '#e5ddce')]);
			case 'stair': return recipe(id, 'dedicated', sub, 'Stair', [0, 1, 2, 3, 4].map((i) => B(0, -0.45 + i * 0.22, 0.55 - i * 0.28, 1.1, 0.16, 0.3, '#b8ab96')));
			case 'railing': return recipe(id, 'dedicated', sub, 'Railing', [B(0, 0.36, 0, 1.8, 0.08, 0.08, '#5a4332'), ...[-0.8, -0.4, 0, 0.4, 0.8].map((x) => B(x, -0.05, 0, 0.06, 0.82, 0.06, '#4a3728'))]);
			case 'pillar': return recipe(id, 'dedicated', sub, 'Pillar', [C(0, 0, 0, 0.22, 0.24, 1.5, '#d6d0c4'), B(0, -0.78, 0, 0.58, 0.12, 0.58, '#c5bfb2'), B(0, 0.78, 0, 0.58, 0.12, 0.58, '#c5bfb2')]);
			case 'fence': return recipe(id, 'dedicated', sub, 'Fence', [B(0, 0.16, 0, 1.8, 0.08, 0.06, '#7a5234'), B(0, -0.18, 0, 1.8, 0.08, 0.06, '#7a5234'), ...[-0.75, -0.25, 0.25, 0.75].map((x) => B(x, 0, 0, 0.14, 0.88, 0.05, '#8f643e'))]);
			case 'gate': return recipe(id, 'dedicated', sub, 'Gate', [B(-0.78, 0, 0, 0.14, 1.15, 0.14, '#3a3632'), B(0.78, 0, 0, 0.14, 1.15, 0.14, '#3a3632'), B(0, 0.12, 0, 1.4, 0.76, 0.06, '#5a4332', { wireframe: true })]);
			case 'canopy': return recipe(id, 'dedicated', sub, 'Canopy', [B(0, 0.36, 0, 1.9, 0.12, 1.2, '#d8d2c6'), C(-0.75, -0.12, 0, 0.07, 0.07, 0.96, '#7a756c'), C(0.75, -0.12, 0, 0.07, 0.07, 0.96, '#7a756c')]);
		}
	}

	// space.room.*
	if (sub === 'space.room') {
		const isWet = ['bathroom', 'laundry', 'utility'].includes(leaf);
		const isOutdoor = ['balcony', 'terrace'].includes(leaf);
		const shell = isOutdoor
			? [B(0, -0.6, 0, 2.0, 0.08, 1.4, '#b8b0a2'), B(0, -0.12, -0.66, 2.0, 0.92, 0.08, '#d8d0c4'), B(0, -0.12, 0.66, 2.0, 0.45, 0.06, '#4a4540', { wireframe: true })]
			: makeRoomShell(isWet ? '#b9c4c8' : '#b39a7d', isWet ? '#e2e9ec' : '#efe8dc');
		const extra: TaxonomyPartV1[] =
			leaf === 'kitchen'
				? [B(-0.3, -0.24, -0.58, 1.35, 0.62, 0.52, '#d8d0c2'), B(-0.7, 0.02, -0.1, 0.48, 1.12, 0.48, '#e6e8ea')]
				: leaf === 'bathroom'
					? [B(-0.55, -0.35, -0.4, 0.85, 0.4, 0.5, '#efede8'), B(0.45, -0.28, -0.5, 0.36, 0.52, 0.36, '#efede8')]
					: leaf === 'living-room'
						? makeSofaParts('#4d647d').map((p) => ({ ...p, pos: [p.pos[0] * 0.72, p.pos[1] - 0.14, p.pos[2] * 0.72 - 0.1] as [number, number, number], size: [p.size[0] * 0.72, p.size[1] * 0.72, p.size[2] * 0.72] as [number, number, number] }))
						: leaf === 'dining-room' || leaf === 'study'
							? makeTableParts(0.95, 0.52, 0.62).map((p) => ({ ...p, pos: [p.pos[0], p.pos[1] - 0.12, p.pos[2]] as [number, number, number] }))
							: leaf === 'bedroom' || leaf === 'nursery'
								? makeBedParts().map((p) => ({ ...p, pos: [p.pos[0] * 0.78 - 0.32, p.pos[1] - 0.05, p.pos[2] * 0.78] as [number, number, number], size: [p.size[0] * 0.78, p.size[1] * 0.78, p.size[2] * 0.78] as [number, number, number] }))
								: [B(0, -0.54, 0.15, 0.9, 0.04, 0.75, '#7a3430')];
		return recipe(
			id,
			leaf === 'bedroom' || leaf === 'kitchen' || leaf === 'bathroom' || leaf === 'living-room' ? 'dedicated' : 'shared_family',
			sub,
			`Room: ${leaf}`,
			[...shell, ...extra],
			leaf === 'bedroom' ? null : `Cutaway blockout for ${leaf} (dedicated furnishings pending).`
		);
	}

	// space.building.*
	if (sub === 'space.building') {
		if (['warehouse', 'office', 'courthouse', 'shop', 'restaurant', 'garage', 'hotel', 'motel'].includes(leaf)) {
			const h = leaf === 'office' || leaf === 'hotel' ? 1.45 : leaf === 'courthouse' ? 1.15 : 0.88;
			const wall = leaf === 'courthouse' ? '#e6dfd1' : leaf === 'warehouse' ? '#8c9296' : '#cfc5b4';
			return recipe(
				id,
				leaf === 'courthouse' || leaf === 'warehouse' || leaf === 'office' ? 'dedicated' : 'shared_family',
				sub,
				`Building: ${leaf}`,
				makeBuildingParts(leaf === 'warehouse' ? 1.55 : 1.15, h, 1.05, wall, '#5a554e', true),
				`Exterior shell blockout for ${leaf}.`
			);
		}
		return recipe(
			id,
			leaf === 'house' ? 'dedicated' : 'shared_family',
			sub,
			`Building: ${leaf}`,
			makeBuildingParts(1.15, leaf === 'apartment' || leaf === 'condominium' ? 1.35 : 0.82, 0.95, '#e5ddce', '#7a3c2f', leaf === 'apartment'),
			`Low-poly residential massing proxy for ${leaf}.`
		);
	}

	// space.outdoor-zone.*
	if (sub === 'space.outdoor-zone') {
		const isWet = ['pool', 'shore', 'pier'].includes(leaf);
		const color =
			leaf === 'yard' || leaf === 'garden' ? '#4d7c3f'
			: leaf === 'sand-dune' || leaf === 'shore' ? '#d9c08c'
			: leaf === 'pool' ? '#2d84b8'
			: '#4d4a46';
		const parts: TaxonomyPartV1[] = [B(0, -0.58, 0, 2.2, 0.08, 2.0, color)];
		if (leaf === 'garden') parts.push(...makeTreeParts(-0.6, -0.5, 0.8), ...makeTreeParts(0.6, 0.4, 0.65));
		else if (leaf === 'crosswalk' || leaf === 'intersection') parts.push(...[-0.5, -0.15, 0.2, 0.55].map((x) => B(x, -0.53, 0, 0.16, 0.02, 0.9, '#efeae0')));
		else if (leaf === 'parking-lot') parts.push(B(-0.55, -0.53, 0, 0.05, 0.02, 1.5, '#efeae0'), B(0.55, -0.53, 0, 0.05, 0.02, 1.5, '#efeae0'));
		else if (leaf === 'pier') parts.push(B(0, -0.35, 0, 0.95, 0.08, 1.9, '#8f643e'), C(-0.4, -0.48, -0.7, 0.06, 0.06, 0.35, '#5a3f2d'), C(0.4, -0.48, -0.7, 0.06, 0.06, 0.35, '#5a3f2d'));
		else if (leaf === 'pool') parts.push(B(0, -0.5, 0, 1.65, 0.12, 1.25, '#3aa3de', { glass: true }));
		else if (leaf === 'alley') parts.push(B(-0.98, 0, 0, 0.16, 1.15, 2.0, '#7a756c'), B(0.98, 0, 0, 0.16, 1.15, 2.0, '#7a756c'));
		return recipe(id, isWet || leaf === 'alley' || leaf === 'crosswalk' ? 'dedicated' : 'shared_family', sub, `Zone: ${leaf}`, parts, `Low-poly outdoor zone tile for ${leaf}.`, isWet ? 'ocean' : 'none');
	}

	// space.site.*
	if (sub === 'space.site') {
		const isBeach = leaf === 'beach' || leaf === 'waterfront';
		const isForest = leaf === 'forest' || leaf === 'park';
		const parts: TaxonomyPartV1[] = [B(0, -0.58, 0, 2.2, 0.08, 2.2, isBeach ? '#d9c08c' : isForest ? '#4d7c3f' : leaf === 'underground' ? '#36322f' : '#8a867e')];
		if (isForest) parts.push(...makeTreeParts(-0.6, -0.5, 0.8), ...makeTreeParts(0.5, -0.4, 0.95), ...makeTreeParts(0, 0.55, 0.72));
		else if (leaf === 'urban' || leaf === 'industrial') parts.push(B(-0.55, -0.05, -0.3, 0.65, 1.0, 0.65, '#929699'), B(0.45, -0.25, 0.2, 0.75, 0.6, 0.65, '#7a756c'));
		else if (isBeach) parts.push(B(0, -0.55, -0.65, 2.2, 0.06, 0.9, '#2a6f9c', { glass: true }));
		else parts.push(B(-0.4, -0.28, -0.2, 0.65, 0.52, 0.58, '#dfd7c8'));
		return recipe(id, 'shared_family', sub, `Site: ${leaf}`, parts, `Macro site massing proxy for ${leaf}.`, isBeach ? 'ocean' : 'none');
	}

	return recipe(id, 'not_geometric', sub, path, [], `Unhandled taxonomy leaf (${id}).`);
}

export interface TaxonomyCoverageReportV1 {
	readonly totalConcepts: number;
	readonly countsByStatus: Readonly<Record<TaxonomyCoverageStatusV1, number>>;
	readonly previewableCount: number;
	readonly coveragePct: number;
	readonly unhandledIds: readonly string[];
	readonly gapsBySubpath: Readonly<Record<string, { total: number; nonGeometric: number; sharedOrSwatch: number }>>;
}

export function auditTaxonomyCoverageV1(
	concepts: ReadonlyArray<{ readonly id: string }>
): TaxonomyCoverageReportV1 {
	const counts: Record<TaxonomyCoverageStatusV1, number> = {
		dedicated: 0,
		shared_family: 0,
		material_swatch: 0,
		not_geometric: 0
	};
	const unhandledIds: string[] = [];
	const gapsBySubpath: Record<string, { total: number; nonGeometric: number; sharedOrSwatch: number }> = {};

	for (const c of concepts) {
		const r = buildTaxonomyPrimitiveRecipeV1(c.id);
		counts[r.status] += 1;
		const bucket = (gapsBySubpath[r.family] ??= { total: 0, nonGeometric: 0, sharedOrSwatch: 0 });
		bucket.total += 1;
		if (r.status === 'not_geometric') {
			bucket.nonGeometric += 1;
			if (r.gapNote?.startsWith('Unhandled')) unhandledIds.push(c.id);
		} else if (r.status === 'shared_family' || r.status === 'material_swatch') {
			bucket.sharedOrSwatch += 1;
		}
	}
	const previewableCount = counts.dedicated + counts.shared_family + counts.material_swatch;
	return {
		totalConcepts: concepts.length,
		countsByStatus: counts,
		previewableCount,
		coveragePct: concepts.length > 0 ? Number(((previewableCount / concepts.length) * 100).toFixed(1)) : 0,
		unhandledIds,
		gapsBySubpath
	};
}

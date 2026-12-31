/**
 * Labels that tie a model (whole, or triangle runs) to scene-ontology concept IDs.
 * Kept beside the model and bound to its exact bytes; the model is never edited.
 * The catalog is a proposed vocabulary, so these labels carry no canonical authority.
 */
import { z } from 'zod';
import catalog from '$lib/splat/scene-ontology/scene-ontology-catalog-v1.json';

const knownConcepts = new Set(catalog.concepts.map((concept) => concept.id));

const shared = {
	conceptId: z.string().refine((id) => knownConcepts.has(id), 'not in the scene ontology catalog'),
	status: z.enum(['PROPOSED', 'REVIEWED']),
	producer: z.string().min(1)
};

export const meshConceptLabelsSchemaV1 = z
	.object({
		schema: z.literal('atlas.mesh-concept-labels.v1'),
		canonicalAuthority: z.literal(false),
		modelSha256: z.string().regex(/^sha256:[0-9a-f]{64}$/),
		note: z.string().optional(),
		labels: z.array(
			z.discriminatedUnion('scope', [
				z.object({ scope: z.literal('mesh'), ...shared }).strict(),
				z
					.object({
						scope: z.literal('triangles'),
						...shared,
						primitive: z.number().int().min(0),
						/** [first triangle, count] in the file's index order. */
						triangleRanges: z.array(z.tuple([z.number().int().min(0), z.number().int().min(1)])).min(1)
					})
					.strict()
			])
		)
	})
	.strict();

export type MeshConceptLabelsV1 = z.infer<typeof meshConceptLabelsSchemaV1>;

/** Concept of one triangle: its part label if it has one, else the whole-mesh label. */
export function conceptForTriangleV1(
	labels: MeshConceptLabelsV1,
	primitive: number,
	triangle: number
): string | null {
	let whole: string | null = null;
	for (const label of labels.labels) {
		if (label.scope === 'mesh') whole = label.conceptId;
		else if (
			label.primitive === primitive &&
			label.triangleRanges.some(([start, count]) => triangle >= start && triangle < start + count)
		)
			return label.conceptId;
	}
	return whole;
}

/** Which part (index into `concepts`, or -1) each triangle of one primitive belongs to. */
export function partIndexPerTriangleV1(
	labels: MeshConceptLabelsV1,
	concepts: string[],
	primitive: number,
	triangleCount: number
): Int16Array {
	const parts = new Int16Array(triangleCount).fill(-1);
	for (const label of labels.labels) {
		if (label.scope !== 'triangles' || label.primitive !== primitive) continue;
		const part = concepts.indexOf(label.conceptId);
		for (const [start, count] of label.triangleRanges)
			parts.fill(part, start, Math.min(start + count, triangleCount));
	}
	return parts;
}

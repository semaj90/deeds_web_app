import { describe, expect, it, vi } from 'vitest';
import {
  assessEg2Turbo8ProjectionBindingV1,
	resolveEg2MrlProjectionBinding,
	resolveEg2Turbo8ProjectionBindingV1,
} from './representation-registry-service.js';

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock('$lib/server/db/client', () => ({ db: { execute } }));

describe('EG2 MRL projection mapping', () => {
  const scope = {
    workspaceRevision: `sha256:${'a'.repeat(64)}`,
    representationId: 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1',
    representationRevision: 3,
    embeddingModelId: 'eg2-fixture',
    embeddingModelRevision: 'eg2-fixture-recipe',
  };
  const projectionRevision = `sha256:${'b'.repeat(64)}`;
  const binding = {
    schema: 'atlas.eg2-mrl-projection-binding.v1',
    representationRevision: 3,
    projectionRevision,
    embeddingModelId: scope.embeddingModelId,
    embeddingModelRevision: scope.embeddingModelRevision,
  };
  const row = (vector_name: string, override?: Partial<typeof binding>) => ({
    vector_name, binding: { ...binding, ...override },
  });

  it('resolves the same verified tuple on both dense vectors', async () => {
    execute.mockResolvedValueOnce({ rows: [row('eg2_256'), row('eg2_768')] });
    await expect(resolveEg2MrlProjectionBinding(scope)).resolves.toEqual({ projectionRevision });
  });

  it.each([
    [],
    [row('eg2_768')],
    [row('eg2_256'), row('eg2_768', { representationRevision: 2 })],
    [row('eg2_256'), row('eg2_768', { embeddingModelRevision: 'other-recipe' })],
    [row('eg2_256'), row('eg2_768', { projectionRevision: `sha256:${'c'.repeat(64)}` })],
  ].map((rows) => ({ rows })))('rejects unresolved or conflicting bindings %#', async ({ rows }) => {
    execute.mockResolvedValueOnce({ rows });
    await expect(resolveEg2MrlProjectionBinding(scope)).resolves.toBeNull();
  });
});

describe('EG2 Turbo8 MRL512 projection mapping', () => {
	const scope = {
		workspaceRevision: `sha256:${'a'.repeat(64)}`,
		representationId: 'semantic_768_eg2_trt_rtx_v1',
		representationRevision: 3,
		embeddingModelId: 'google/embeddinggemma-2',
		embeddingModelRevision: 'embeddinggemma2.corpus-document.path-title-512.v1',
	};
	const projectionRevision = 'sha256:1207d5abc9aee7b9553cdbf050c87287203df71de08047cc45b5ff2bebe2ddce';
	const binding = {
		schema: 'atlas.eg2-turbo8-projection-binding.v1',
		projectionRevision,
		representationRevision: `sha256:${'e'.repeat(64)}`,
		embeddingModelId: scope.embeddingModelId,
		embeddingModelRevision: scope.embeddingModelRevision,
		modelRevision: `eg2-trt-epcontext@sha256:${'1'.repeat(64)}`,
		mrlTransformRevision: 'eg2-mrl-prefix-l2-f32-v1',
		mrlParentRepresentationId: 'semantic_768_eg2_trt_rtx_v1',
		projectionInputOwner: 'public.codebase_chunk_eg2_embeddings.embedding_fp32',
		projectionInputPrecision: 'FP32',
	};
	const rows = (overrides: { projectionRevision?: string } = {}) => [
		{
			collection_name: 'codebase_chunks_eg2_768_turbo8', dimensions: 768,
			representation_id: scope.representationId,
			binding: { ...binding, ...overrides },
		},
		{
			collection_name: 'codebase_chunks_eg2_mrl512_turbo8', dimensions: 512,
			representation_id: `${scope.representationId}_mrl512`,
			binding: { ...binding, representationRevision: `sha256:${'f'.repeat(64)}`, ...overrides },
		},
	];

	it('reports missing historical lineage without admitting the mapping', () => {
		const historical = rows().map(row => ({ ...row, binding: {
			schema: binding.schema, datatype: 'turbo8', modelRevision: binding.modelRevision,
			pointsCountObserved: 15404, qualifiedRevisionPoints: 12135, nullRevisionPoints: 3269,
		} }));
		const assessment = assessEg2Turbo8ProjectionBindingV1(scope, historical);
		expect(assessment.projectionRevision).toBeNull();
		expect(assessment.invalidFields).toContain('0.binding.projectionInputPrecision');
		expect(assessment.invalidFields).toContain('0.binding.projectionRevision');
	});

	it('resolves only a matching 512/768 Turbo8 pair with one explicit revision', async () => {
		execute.mockResolvedValueOnce({ rows: rows() });
		await expect(resolveEg2Turbo8ProjectionBindingV1(scope)).resolves.toEqual({ projectionRevision, representationIdentityRevision: rows()[0]!.binding.representationRevision });
	});

	it('qualifies the side-by-side pair only for its exact workspace', async () => {
		const suffix = scope.workspaceRevision.slice(7, 15);
		const workspaceRows = rows().map(row => ({ ...row, collection_name: `${row.collection_name}_${suffix}` }));
		execute.mockResolvedValueOnce({ rows: workspaceRows });
		await expect(resolveEg2Turbo8ProjectionBindingV1(scope)).resolves.toEqual({
			projectionRevision, representationIdentityRevision: workspaceRows[0]!.binding.representationRevision,
		});
		const staleWorkspace = { ...scope, workspaceRevision: `sha256:${'0'.repeat(64)}` };
		expect(assessEg2Turbo8ProjectionBindingV1(staleWorkspace, workspaceRows).projectionRevision).toBeNull();
		expect(assessEg2Turbo8ProjectionBindingV1(scope, [workspaceRows[0], rows()[1]]).projectionRevision).toBeNull();
		expect(assessEg2Turbo8ProjectionBindingV1(scope, [...workspaceRows, ...rows()]).projectionRevision).toBeNull();
	});
	it('rejects unknown paired recipes and colliding representation identities', () => {
		const wrongRecipe = rows({ projectionRevision: `sha256:${'b'.repeat(64)}` });
		expect(assessEg2Turbo8ProjectionBindingV1(scope, wrongRecipe).projectionRevision).toBeNull();
		const collision = rows();
		collision[1]!.binding.representationRevision = collision[0]!.binding.representationRevision;
		expect(assessEg2Turbo8ProjectionBindingV1(scope, collision).projectionRevision).toBeNull();
		const recipeAsRepresentation = rows();
		recipeAsRepresentation[1]!.binding.representationRevision = projectionRevision;
		expect(assessEg2Turbo8ProjectionBindingV1(scope, recipeAsRepresentation).projectionRevision).toBeNull();
	});

	// Same keys as eg2_turbo8_binding_v1 in scripts/atlas/register-eg2-turbo8-qdrant-mappings-v1.mjs
	it('resolves the binding shape the registration script writes', async () => {
		const written = rows().map((row) => ({
			...row,
			binding: { ...row.binding, datatype: 'turbo8', pointsCountObserved: 10, qualifiedRevisionPoints: 8, nullRevisionPoints: 2 },
		}));
		execute.mockResolvedValueOnce({ rows: written });
		await expect(resolveEg2Turbo8ProjectionBindingV1(scope)).resolves.toEqual({ projectionRevision, representationIdentityRevision: written.find(row => row.collection_name === 'codebase_chunks_eg2_768_turbo8')!.binding.representationRevision });
	});

	describe('actual registration-script output', () => {
		const produced = async (check: Record<string, unknown> = {}, override: Record<string, unknown> = {}) => {
			const mod = await import('../../../../../scripts/atlas/lib/eg2-turbo8-projection-input-contract-v1.mjs');
			const sample = rows()[0]!.binding as Record<string, unknown>;
			const binding = mod.buildEg2Turbo8BindingV1(
				{
					projectionRevisions: [sample.projectionRevision],
					representationRevisions: [sample.representationRevision],
					sampleModelRevision: sample.modelRevision,
					pointsCount: 10, qualifiedRevisionPoints: 8, nullRevisionPoints: 2,
					...check,
				},
				{ upstream_model_id: sample.embeddingModelId, prompt_template_revision: sample.embeddingModelRevision },
			);
			// JSON round trip, as jsonb storage does
			return JSON.parse(JSON.stringify({ ...binding, ...override }));
		};
		const resolveWith = async (first: unknown, second: unknown = first) => {
			const [a, b] = rows();
			execute.mockResolvedValueOnce({ rows: [{ ...a!, binding: first }, { ...b!, binding: second }] });
			return resolveEg2Turbo8ProjectionBindingV1(scope);
		};

		it('resolves distinct collection digests sharing the registered projection recipe', async () => {
			const prefix = await produced({ representationRevisions: [rows()[1]!.binding.representationRevision] });
			await expect(resolveWith(await produced(), prefix)).resolves.toEqual({ projectionRevision,
				representationIdentityRevision: rows()[0]!.binding.representationRevision });
		});
		it.each([3, '3', 'sha256:bad', null])('refuses a non-digest collection revision %s', async revision => {
			await expect(resolveWith(await produced(), await produced({representationRevisions:[revision]}))).resolves.toBeNull();
		});
		it('refuses stale models, invalid packet revisions and missing scope', async () => {
			await expect(resolveWith(await produced(),await produced({sampleModelRevision:
				`eg2-trt-epcontext@sha256:${'2'.repeat(64)}`}))).resolves.toBeNull();
			for (const invalid of [{representationRevision:0},{representationRevision:2**31},
				{workspaceRevision:'unscoped'},{embeddingModelRevision:'another-recipe'}]) {
				expect(assessEg2Turbo8ProjectionBindingV1({...scope,...invalid},rows()).projectionRevision).toBeNull();
			}
		});
		it('refuses a missing representation revision', async () => {
			await expect(resolveWith(await produced({ representationRevisions: [] }))).resolves.toBeNull();
		});
		it('refuses non-FP32 input provenance', async () => {
			await expect(resolveWith(await produced({}, { projectionInputPrecision: 'halfvec' }))).resolves.toBeNull();
		});
		it('refuses mismatched projection generations across the pair', async () => {
			const other = await produced({ projectionRevisions: [`sha256:${'d'.repeat(64)}`] });
			await expect(resolveWith(await produced(), other)).resolves.toBeNull();
		});
	});

	it('still rejects an undeclared binding key', async () => {
		const unknown = rows().map((row) => ({ ...row, binding: { ...row.binding, unexpected: true } }));
		execute.mockResolvedValueOnce({ rows: unknown });
		await expect(resolveEg2Turbo8ProjectionBindingV1(scope)).resolves.toBeNull();
	});

	it('rejects the existing mapping shape when its MRL transform revision is absent', async () => {
		const missingRevision = rows().map((row) => ({
			...row,
			binding: { ...row.binding, mrlTransformRevision: undefined },
		}));
		execute.mockResolvedValueOnce({ rows: missingRevision });
		await expect(resolveEg2Turbo8ProjectionBindingV1(scope)).resolves.toBeNull();
	});

	it('rejects mismatched revisions or dimensions', async () => {
		const mismatch = rows();
		mismatch[1]!.binding.projectionRevision = `sha256:${'c'.repeat(64)}`;
		execute.mockResolvedValueOnce({ rows: mismatch });
		await expect(resolveEg2Turbo8ProjectionBindingV1(scope)).resolves.toBeNull();
	});

	it('rejects mismatched MRL transform revisions across the 512/768 pair', async () => {
		const mismatch = rows();
		mismatch[1]!.binding.mrlTransformRevision = 'eg2-mrl-prefix-l2-f32-v0';
		execute.mockResolvedValueOnce({ rows: mismatch });
		await expect(resolveEg2Turbo8ProjectionBindingV1(scope)).resolves.toBeNull();
	});

	it('rejects an MRL512 point bound to a different parent representation', async () => {
		const mismatch = rows();
		mismatch[1]!.binding.mrlParentRepresentationId = 'semantic_768_eg2_cpu_q8_v1';
		execute.mockResolvedValueOnce({ rows: mismatch });
		await expect(resolveEg2Turbo8ProjectionBindingV1(scope)).resolves.toBeNull();
	});

	it.each([
		['missing FP32 input owner', { projectionInputOwner: undefined, projectionInputPrecision: 'FP32' }],
		['wrong input precision', { projectionInputOwner: 'public.codebase_chunk_eg2_embeddings.embedding_fp32', projectionInputPrecision: 'FP16' }],
	])('rejects a Turbo8 mapping without qualified FP32 projection input: %s', async (_label, input) => {
		const unqualified = rows().map((row) => ({
			...row,
			binding: { ...row.binding, ...input },
		}));
		execute.mockResolvedValueOnce({ rows: unqualified });
		await expect(resolveEg2Turbo8ProjectionBindingV1(scope)).resolves.toBeNull();
	});
});

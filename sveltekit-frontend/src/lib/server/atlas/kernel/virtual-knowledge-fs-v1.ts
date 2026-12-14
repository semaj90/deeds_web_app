import path from 'node:path';
import { z } from 'zod';

export type VirtualKnowledgeAccess = 'read_only' | 'append_proposal' | 'scratch_rw';

export interface VirtualKnowledgeMountV1 {
  readonly virtualPrefix: string;
  readonly owner: string;
  readonly access: VirtualKnowledgeAccess;
  readonly canonicalAuthority: false;
}

export const VIRTUAL_KNOWLEDGE_MOUNTS_V1: readonly VirtualKnowledgeMountV1[] = [
  { virtualPrefix: '/knowledge/okf/', owner: 'okf_corpus_registry', access: 'read_only', canonicalAuthority: false },
  { virtualPrefix: '/knowledge/docs/', owner: 'versioned_docs_index', access: 'read_only', canonicalAuthority: false },
  { virtualPrefix: '/knowledge/symbols/', owner: 'atlas_symbol_versions', access: 'read_only', canonicalAuthority: false },
  { virtualPrefix: '/knowledge/ontology/', owner: 'oaklib_obo_registry', access: 'read_only', canonicalAuthority: false },
  { virtualPrefix: '/knowledge/graphs/', owner: 'hypergraph_rag_projections', access: 'read_only', canonicalAuthority: false },
  { virtualPrefix: '/knowledge/tasks/', owner: 'openspec_workboard', access: 'read_only', canonicalAuthority: false },
  { virtualPrefix: '/knowledge/receipts/', owner: 'execution_receipt_ledger', access: 'read_only', canonicalAuthority: false },
  { virtualPrefix: '/research/scratch/', owner: 'deep_circuit_scratch', access: 'scratch_rw', canonicalAuthority: false },
  { virtualPrefix: '/learning/proposals/', owner: 'learning_proposal_queue', access: 'append_proposal', canonicalAuthority: false },
  { virtualPrefix: '/learning/reviewed/', owner: 'reviewed_gold_examples', access: 'read_only', canonicalAuthority: false },
] as const;

export const SchemaAwareKnowledgeRecordV1Schema = z.object({
  schema: z.literal('atlas.schema-aware-knowledge-record.v1'),
  type: z.enum(['implementation', 'concept', 'receipt', 'proposal']),
  title: z.string().min(1).max(300),
  xAtlas: z.object({
    sourceRevision: z.string().min(1),
    workspaceRevision: z.string().min(1),
    symbolVersionId: z.string().min(1).nullable(),
    representationId: z.string().min(1),
    featureLabel: z.string().min(1),
    domainClass: z.string().min(1),
    ontologyStatus: z.enum(['PROPOSED', 'ADMITTED', 'REJECTED']),
    canonicalAuthority: z.literal(false),
  }).strict(),
}).strict();
export type SchemaAwareKnowledgeRecordV1 = z.infer<typeof SchemaAwareKnowledgeRecordV1Schema>;

export function resolveVirtualKnowledgeRouteV1(
  virtualPath: string,
  operation: 'read' | 'write',
): { mount: VirtualKnowledgeMountV1; relativePath: string } {
  if (!virtualPath.startsWith('/') || virtualPath.includes('\\') || virtualPath.includes('\0')) {
    throw new Error(`VIRTUAL_PATH_INVALID:${virtualPath}`);
  }
  const normalized = path.posix.normalize(virtualPath);
  if (normalized.split('/').some((seg) => seg === '..')) {
    throw new Error(`VIRTUAL_PATH_ESCAPE:${virtualPath}`);
  }
  const mount = VIRTUAL_KNOWLEDGE_MOUNTS_V1.find(
    (m) => normalized === m.virtualPrefix.slice(0, -1) || normalized.startsWith(m.virtualPrefix),
  );
  if (!mount) {
    throw new Error(`UNREGISTERED_VIRTUAL_MOUNT:${normalized}`);
  }
  if (operation === 'write' && mount.access === 'read_only') {
    throw new Error(`READ_ONLY_KNOWLEDGE_MOUNT:${mount.virtualPrefix}`);
  }
  const relativePath = normalized.slice(mount.virtualPrefix.length).replace(/^\/+/, '');
  return { mount, relativePath };
}

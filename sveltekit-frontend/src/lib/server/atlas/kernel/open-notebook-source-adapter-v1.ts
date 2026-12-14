import { z } from 'zod';
import {
  resolveVirtualKnowledgeRouteV1,
  SchemaAwareKnowledgeRecordV1Schema,
  type SchemaAwareKnowledgeRecordV1,
} from './virtual-knowledge-fs-v1.js';

export const OpenNotebookSourceExportV1Schema = z.object({
  schema: z.literal('atlas.open-notebook-source-export.v1'),
  notebookId: z.string().min(1).max(128),
  sourceId: z.string().min(1).max(255),
  title: z.string().min(1).max(300),
  virtualPath: z.string().min(1),
  contentType: z.enum(['text/markdown', 'application/json']),
  metadata: z.object({
    sourceRevision: z.string().min(1),
    workspaceRevision: z.string().min(1),
    representationId: z.string().min(1),
    ontologyStatus: z.enum(['PROPOSED', 'ADMITTED', 'REJECTED']),
  }).strict(),
  readOnly: z.literal(true),
  canonicalRegistry: z.literal('postgresql'),
  canonicalAuthority: z.literal(false),
}).strict();
export type OpenNotebookSourceExportV1 = z.infer<typeof OpenNotebookSourceExportV1Schema>;

export function exportOkfRecordToOpenNotebookSourceV1(input: {
  notebookId: string;
  virtualPath: string;
  record: SchemaAwareKnowledgeRecordV1;
}): OpenNotebookSourceExportV1 {
  const parsed = SchemaAwareKnowledgeRecordV1Schema.parse(input.record);
  const resolved = resolveVirtualKnowledgeRouteV1(input.virtualPath, 'read');
  if (resolved.mount.access !== 'read_only') {
    throw new Error(`OPEN_NOTEBOOK_EXPORT_REQUIRES_READ_ONLY_MOUNT:${resolved.mount.virtualPrefix}`);
  }
  return OpenNotebookSourceExportV1Schema.parse({
    schema: 'atlas.open-notebook-source-export.v1',
    notebookId: input.notebookId,
    sourceId: `${resolved.mount.owner}:${resolved.relativePath}`,
    title: parsed.title,
    virtualPath: input.virtualPath,
    contentType: 'text/markdown',
    metadata: {
      sourceRevision: parsed.xAtlas.sourceRevision,
      workspaceRevision: parsed.xAtlas.workspaceRevision,
      representationId: parsed.xAtlas.representationId,
      ontologyStatus: parsed.xAtlas.ontologyStatus,
    },
    readOnly: true,
    canonicalRegistry: 'postgresql',
    canonicalAuthority: false,
  });
}

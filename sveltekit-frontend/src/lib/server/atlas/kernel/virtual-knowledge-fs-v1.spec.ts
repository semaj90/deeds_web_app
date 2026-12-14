import { describe, expect, it } from 'vitest';
import {
  resolveVirtualKnowledgeRouteV1,
  SchemaAwareKnowledgeRecordV1Schema,
  VIRTUAL_KNOWLEDGE_MOUNTS_V1,
} from './virtual-knowledge-fs-v1.js';

describe('PASS 4: Virtual Knowledge Filesystem & .okf Schema-Aware Records', () => {
  it('registers all 10 virtual mounts with canonicalAuthority=false', () => {
    expect(VIRTUAL_KNOWLEDGE_MOUNTS_V1).toHaveLength(10);
    expect(VIRTUAL_KNOWLEDGE_MOUNTS_V1.every((m) => m.canonicalAuthority === false)).toBe(true);
  });

  it('allows reads on /knowledge/okf/ and rejects writes or path traversal', () => {
    const readRes = resolveVirtualKnowledgeRouteV1('/knowledge/okf/retrieval/eg2.md', 'read');
    expect(readRes.mount.owner).toBe('okf_corpus_registry');
    expect(readRes.relativePath).toBe('retrieval/eg2.md');

    expect(() => resolveVirtualKnowledgeRouteV1('/knowledge/okf/retrieval/eg2.md', 'write')).toThrow(
      /READ_ONLY_KNOWLEDGE_MOUNT/,
    );
    expect(() => resolveVirtualKnowledgeRouteV1('/learning/reviewed/gold.jsonl', 'write')).toThrow(
      /READ_ONLY_KNOWLEDGE_MOUNT/,
    );
    expect(() => resolveVirtualKnowledgeRouteV1('/knowledge/okf/../../etc/passwd', 'read')).toThrow(
      /UNREGISTERED_VIRTUAL_MOUNT|VIRTUAL_PATH_ESCAPE/,
    );
  });

  it('allows writes only on scratch and proposal mounts and validates schema-aware .okf records', () => {
    expect(resolveVirtualKnowledgeRouteV1('/research/scratch/notes.md', 'write').mount.access).toBe('scratch_rw');
    expect(resolveVirtualKnowledgeRouteV1('/learning/proposals/eg2-pair.json', 'write').mount.access).toBe(
      'append_proposal',
    );

    const record = SchemaAwareKnowledgeRecordV1Schema.parse({
      schema: 'atlas.schema-aware-knowledge-record.v1',
      type: 'implementation',
      title: 'EG2 semantic candidate retrieval',
      xAtlas: {
        sourceRevision: 'git:7bb104e58f1',
        workspaceRevision: 'ws:2026-12-13',
        symbolVersionId: 'sym:1234',
        representationId: 'semantic_768_eg2_cpu_q8',
        featureLabel: 'semantic_retrieval',
        domainClass: 'retrieval',
        ontologyStatus: 'PROPOSED',
        canonicalAuthority: false,
      },
    });
    expect(record.xAtlas.canonicalAuthority).toBe(false);
  });
});

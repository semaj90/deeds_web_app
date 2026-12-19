import { createAtlasRuntimeContext } from '../atlas-runtime-context.js';
import type { SearchRuntimeConfig } from '../../retrieval/search-runtime.js';
import type { SemanticAstCanonicalBindingV1 } from './go-semantic-ast-candidates-v1.js';

type Source = NonNullable<SearchRuntimeConfig['semanticAstSource']>;

/** A server-owned resolver must independently establish packet admission and read source bytes. */
export interface AdmittedSemanticAstBindingV1 extends SemanticAstCanonicalBindingV1 {
  threadId: string;
  resourceId: string;
}

export function createGoSemanticAstSourceV1(ports: {
  resolveBindings: (input: Parameters<Source>[0]) => Promise<readonly AdmittedSemanticAstBindingV1[]>;
  fetchPackets?: typeof import('../go-retrieval-grpc-client.js').getSemanticAstFromGoV1;
}): Source {
  return async (input) => {
    input.signal?.throwIfAborted();
    const bindings = await ports.resolveBindings(input);
    input.signal?.throwIfAborted();
    if (bindings.length > 64) throw new Error('GO_AST_BINDING_LIMIT_EXCEEDED');
    const allowed = new Set(input.grant.allowedSourceRefs);
    const seen = new Set<string>();
    for (const b of bindings) {
      if (!allowed.has(b.sourceRef) || b.workspaceId !== input.grant.workspaceId ||
          b.workspaceRevision !== input.grant.workspaceRevision || input.sourceRevisionByRef[b.sourceRef] !== b.sourceRevision ||
          !b.packetRevision || !b.threadId || !b.resourceId || seen.has(b.treeNodeId)) throw new Error('GO_AST_BINDING_SCOPE_MISMATCH');
      seen.add(b.treeNodeId);
    }
    if (!bindings.length) return null;
    const fetch = ports.fetchPackets ?? (await import('../go-retrieval-grpc-client.js')).getSemanticAstFromGoV1;
    const groups = new Map<string, AdmittedSemanticAstBindingV1[]>();
    for (const b of bindings) {
      const key = JSON.stringify([b.packetKey, b.packetRevision, b.sourceRef, b.sourceRevision, b.threadId, b.resourceId]);
      groups.set(key, [...(groups.get(key) ?? []), b]);
    }
    const packets: NonNullable<Awaited<ReturnType<Source>>>['packets'] = [];
    for (const group of groups.values()) {
      input.signal?.throwIfAborted();
      const b = group[0];
      const runtime = createAtlasRuntimeContext({ runId: input.runId, threadId: b.threadId, resourceId: b.resourceId,
        workspaceId: b.workspaceId, workspaceRevision: b.workspaceRevision, packetKey: b.packetKey,
        packetRevision: b.packetRevision, sourceRevision: b.sourceRevision });
      const result = await fetch(runtime, b.sourceRef, { signal: input.signal, limit: 64 });
      const wanted = new Set(group.map(x => x.treeNodeId));
      packets.push(...result.packets.filter(p => wanted.has(p.treeNodeId)));
    }
    if (packets.length !== bindings.length) throw new Error('GO_AST_BINDING_READBACK_INCOMPLETE');
    return { packets, bindings };
  };
}

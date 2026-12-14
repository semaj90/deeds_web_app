export interface TokenFeatureMap {
  tokenizerRevision: string;
  nativeTokenId: number;
  byteStart: number;
  byteEnd: number;
  sourceRef?: string;
  sourceRevision?: string;
  tokenPosition?: number;
  mappingRevision?: string;
  featureSchemaRevision?: string;
  engramKey?: number;
  astKind?: number;
  ontologyId?: number;
  domainId?: number;
  featureId?: string;
  packetKey?: string;
  entropy: number | null;
  surprisal: number | null;
}

export function assertTokenFeatureMap(row: TokenFeatureMap): void {
  if (!row.tokenizerRevision) throw new Error('tokenizerRevision required');
  if (!Number.isInteger(row.nativeTokenId) || row.nativeTokenId < 0) throw new Error('nativeTokenId must be uint-like');
  if (!Number.isInteger(row.byteStart) || !Number.isInteger(row.byteEnd) || row.byteStart < 0 || row.byteEnd < row.byteStart) {
    throw new Error('invalid byte span');
  }
  if (row.tokenPosition !== undefined && (!Number.isInteger(row.tokenPosition) || row.tokenPosition < 0)) {
    throw new Error('tokenPosition must be non-negative integer');
  }
  if (row.entropy !== null && (!Number.isFinite(row.entropy) || row.entropy < 0)) throw new Error('entropy must be finite/non-negative or null');
  if (row.surprisal !== null && (!Number.isFinite(row.surprisal) || row.surprisal < 0)) throw new Error('surprisal must be finite/non-negative or null');
}

/** Atlas remapping is parallel metadata. It never rewrites model-facing token ids. */
export function remapKey(row: TokenFeatureMap): string {
  return JSON.stringify([
    row.tokenizerRevision,
    row.sourceRef ?? null,
    row.sourceRevision ?? null,
    row.mappingRevision ?? null,
    row.featureSchemaRevision ?? null,
    row.tokenPosition ?? null,
    row.nativeTokenId,
    row.byteStart,
    row.byteEnd,
    row.engramKey ?? null,
    row.astKind ?? null,
    row.ontologyId ?? null,
    row.domainId ?? null,
    row.featureId ?? null,
    row.packetKey ?? null,
  ]);
}

import { ENV } from '$lib/server/env.server.js';
import { validateExternalUrl } from '$lib/server/security/url-validator.js';

export interface WebEvidenceSidecarDocument {
  url: string;
  title: string;
  text: string;
  sourceRevision: string;
  documentChecksum: string;
  /** True when 8095 cut the page to the chunk limit, or did not say. */
  truncated: boolean;
  provider: string;
  extractedAt: string;
  canonicalAuthority: false;
  writesPerformed: false;
}

export interface WebTaxonomyProposalV1 {
  schema: 'atlas.nlp-classification-proposal.v1';
  sourceRef: string;
  sourceRevision: string;
  domain: string;
  ontologyLabels: string[];
  ontologyAdmission: Record<string, unknown>;
  mappingRevision: string | null;
  canonicalAuthority: false;
  writesPerformed: false;
}

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

function stringValue(record: UnknownRecord, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function booleanValue(record: UnknownRecord, ...keys: string[]): boolean | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'boolean') return value;
  }
  return null;
}

function collectText(record: UnknownRecord): string {
  const direct = stringValue(record, 'text', 'content', 'markdown');
  if (direct) return direct;

  const chunks = record.chunks;
  if (!Array.isArray(chunks)) return '';

  return chunks
    .map((chunk) => {
      if (typeof chunk === 'string') return chunk;
      const item = asRecord(chunk);
      return item ? stringValue(item, 'text', 'content', 'markdown') ?? '' : '';
    })
    .filter(Boolean)
    .join('\n\n');
}

function getSidecarBaseUrl(): string {
  return (
    ENV.NLP_SIDECAR_URL?.trim() ||
    ENV.MINIFORGE_SIDECAR_URL?.trim() ||
    ENV.LANGEXTRACT_URL?.trim() ||
    'http://127.0.0.1:8095'
  ).replace(/\/$/, '');
}

/**
 * Read-only acquisition through the bounded Pydantic/FastAPI web-evidence route.
 *
 * This is not an evidence-promotion boundary. The adapter rejects any response
 * that claims canonical authority or reports writes, and requires the Python
 * sidecar to provide a content-derived source revision before the result is
 * admitted to the TypeScript LDR pipeline.
 */
export async function fetchWebEvidenceFromSidecar(
  url: string,
  options: {
    maximumChunks?: number;
    maximumChars?: number;
    overlapChars?: number;
    provider?: 'beautifulsoup' | 'firecrawl';
  } = {}
): Promise<WebEvidenceSidecarDocument | null> {
  const urlCheck = validateExternalUrl(url);
  if (!urlCheck.valid) {
    throw new Error(urlCheck.error ?? 'invalid_url');
  }

  const body: Record<string, unknown> = {
    url,
    maximum_chunks: Math.max(1, Math.min(options.maximumChunks ?? 8, 40)),
  };
  if (options.maximumChars !== undefined) body.maximum_chars = options.maximumChars;
  if (options.overlapChars !== undefined) body.overlap_chars = options.overlapChars;
  if (options.provider) {
    body.provider = options.provider === 'firecrawl' ? 'FIRECRAWL_V2' : 'BEAUTIFULSOUP_HTTP';
  }

  let response: Response;
  try {
    response = await fetch(`${getSidecarBaseUrl()}/evidence/web`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return null;
  }

  if (!response.ok) return null;

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    return null;
  }

  const record = asRecord(parsed);
  if (!record) return null;

  if (stringValue(record, 'schema') !== 'atlas.external-web-evidence.v1') return null;
  const sourceRevision = stringValue(record, 'source_revision', 'sourceRevision');
  const documentChecksum = stringValue(record, 'document_checksum', 'documentChecksum');
  const canonicalAuthority = booleanValue(record, 'canonical_authority', 'canonicalAuthority');
  const writesPerformed = booleanValue(record, 'writes_performed', 'writesPerformed');
  const text = collectText(record);

  if (
    !sourceRevision ||
    !/^sha256:[a-f0-9]{64}$/i.test(sourceRevision) ||
    !documentChecksum ||
    !/^[a-f0-9]{64}$/i.test(documentChecksum) ||
    sourceRevision.toLowerCase() !== `sha256:${documentChecksum.toLowerCase()}` ||
    canonicalAuthority !== false ||
    writesPerformed !== false ||
    !text.trim()
  ) {
    return null;
  }

  return {
    url: stringValue(record, 'source_url', 'sourceUrl', 'url', 'source_ref', 'sourceRef') ?? url,
    title: stringValue(record, 'title') ?? 'Untitled',
    text,
    sourceRevision,
    documentChecksum,
    truncated: booleanValue(record, 'truncated') !== false,
    provider: stringValue(record, 'fetcher', 'provider', 'source') ?? 'unknown',
    extractedAt:
      stringValue(record, 'extracted_at', 'extractedAt', 'fetched_at', 'fetchedAt') ??
      new Date().toISOString(),
    canonicalAuthority: false,
    writesPerformed: false,
  };
}

/**
 * Run the existing 8095 domain/OBO classifier against an acquired page.
 * Its output is metadata enrichment only: it must remain a proposal and must
 * match the acquired source URL and checksum-bound revision exactly.
 */
export async function classifyWebEvidenceProposalV1(
  evidence: Pick<WebEvidenceSidecarDocument, 'url' | 'title' | 'text' | 'sourceRevision'>,
): Promise<WebTaxonomyProposalV1 | null> {
  const urlCheck = validateExternalUrl(evidence.url);
  if (!urlCheck.valid || !/^sha256:[a-f0-9]{64}$/i.test(evidence.sourceRevision)) return null;

  let response: Response;
  try {
    response = await fetch(`${getSidecarBaseUrl()}/classify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: evidence.text,
        sourceRef: evidence.url,
        sourceRevision: evidence.sourceRevision,
        sourceNamespace: 'external-web',
        title: evidence.title,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    return null;
  }
  const record = asRecord(parsed);
  const admission = record ? asRecord(record.ontologyAdmission) : null;
  const sourceRef = record ? stringValue(record, 'sourceRef', 'source_ref') : null;
  const sourceRevision = record ? stringValue(record, 'sourceRevision', 'source_revision') : null;
  const labels = record?.ontologyLabels;
  if (
    !record ||
    record.schema !== 'atlas.nlp-classification-proposal.v1' ||
    sourceRef !== evidence.url ||
    sourceRevision !== evidence.sourceRevision ||
    record.canonicalAuthority !== false ||
    record.writesPerformed !== false ||
    typeof record.domain !== 'string' ||
    !Array.isArray(labels) ||
    !labels.every((label) => typeof label === 'string') ||
    !admission
  ) return null;

  return {
    schema: 'atlas.nlp-classification-proposal.v1',
    sourceRef,
    sourceRevision,
    domain: record.domain,
    ontologyLabels: labels as string[],
    ontologyAdmission: admission,
    mappingRevision: stringValue(admission, 'mappingRevision', 'mapping_revision'),
    canonicalAuthority: false,
    writesPerformed: false,
  };
}

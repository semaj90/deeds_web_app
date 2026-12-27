import pg from 'pg';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const sha = value => createHash('sha256').update(value).digest('hex');

const sourceManifestBytes = readFileSync('docs/.okf/dev/manifest.json');
const sourceManifest = JSON.parse(sourceManifestBytes);
const taxonomyIndexBytes = readFileSync('docs/.okf/dev/master-doc-taxonomy-index-v1.json');
const taxonomyIndex = JSON.parse(taxonomyIndexBytes);
const normalizeUrl = value => {
  const url = new URL(value);
  url.hash = '';
  url.hostname = url.hostname.toLowerCase();
  if ((url.protocol === 'https:' && url.port === '443') || (url.protocol === 'http:' && url.port === '80')) url.port = '';
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString();
};
const urlsFrom = (rows, key) => rows.flatMap(row => Array.isArray(row[key]) ? row[key] : []).filter(x => typeof x === 'string');
const declaredUrls = urlsFrom(sourceManifest.sources ?? [], 'pages');
const taxonomyUrls = urlsFrom(taxonomyIndex.sources ?? [], 'urls');
const unique = values => [...new Set(values)];
const registryUrlSet = new Set(declaredUrls);
const normalizedRegistryUrlSet = new Set(declaredUrls.map(normalizeUrl));
const rawRoot = path.resolve('docs/.okf/dev/raw');
const libraryRunsRoot = path.resolve('docs/.okf/library-docs/runs');
const libraryCaptures = [];
function walkLibrary(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) walkLibrary(filePath);
    else if (entry.isFile() && entry.name.endsWith('.json')) {
      const row = JSON.parse(readFileSync(filePath, 'utf8'));
      if (typeof row.source_id === 'string' && typeof row.resolved_url === 'string' && typeof row.markdown_path === 'string') {
        libraryCaptures.push({ ...row, metadataFile: filePath });
      }
    }
  }
}
if (existsSync(libraryRunsRoot)) walkLibrary(libraryRunsRoot);
const normalizeWs = value => {
  let inFence = false;
  return value.replace(/\r\n?/g, '\n').split('\n').map(line => {
    if (line.startsWith('```')) { inFence = !inFence; return line; }
    return inFence ? line : line.replace(/[ \t]+/g, ' ');
  }).join('\n').trim();
};
const localRawPages = [];
function walkRaw(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) walkRaw(filePath);
    else if (entry.isFile() && entry.name.endsWith('.json')) {
      const row = JSON.parse(readFileSync(filePath, 'utf8'));
      if (typeof row.source_id === 'string' && typeof row.url === 'string') localRawPages.push({ ...row, metadataFile: filePath });
    }
  }
}
walkRaw(rawRoot);
const registeredSourceIds = new Set((sourceManifest.sources ?? []).map(source => source.source_id).filter(x => typeof x === 'string'));
const localRawSourceIds = new Set(localRawPages.map(row => row.source_id));
const localRawUrlSet = new Set(localRawPages.map(row => row.url));
let localMarkdownChecksumVerified = 0, localMarkdownMissing = 0, localMarkdownMismatch = 0, localMarkdownPathRefused = 0;
for (const row of localRawPages) {
  const target = typeof row.markdown_path === 'string' ? path.resolve(row.markdown_path) : null;
  const rel = target ? path.relative(rawRoot, target) : '';
  if (!target || rel.startsWith('..') || path.isAbsolute(rel)) { localMarkdownPathRefused++; continue; }
  if (!existsSync(target)) { localMarkdownMissing++; continue; }
  const expected = String(row.content_hash ?? '').replace(/^sha256:/, '');
  const actual = sha(readFileSync(target));
  if (/^[a-f0-9]{64}$/.test(expected) && actual === expected) localMarkdownChecksumVerified++;
  else localMarkdownMismatch++;
}
const localRawCoverage = {
  metadataPages: localRawPages.length,
  distinctSourceIds: localRawSourceIds.size,
  distinctUrls: localRawUrlSet.size,
  exactManifestUrlMatches: [...localRawUrlSet].filter(url => registryUrlSet.has(url)).length,
  manifestSourcesWithRawPages: [...registeredSourceIds].filter(id => localRawSourceIds.has(id)).length,
  manifestSourcesWithoutRawPages: [...registeredSourceIds].filter(id => !localRawSourceIds.has(id)).sort(),
  rawSourceIdsNotInManifest: [...localRawSourceIds].filter(id => !registeredSourceIds.has(id)).sort(),
  markdownChecksumVerified: localMarkdownChecksumVerified,
  markdownMissing: localMarkdownMissing,
  markdownChecksumMismatch: localMarkdownMismatch,
  markdownPathRefused: localMarkdownPathRefused,
};

const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, statement_timeout: 15000 });
try {
  await db.connect();
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw Error('READ_ONLY_DATABASE_REQUIRED');
  const counts = (await db.query(`SELECT count(*)::text AS chunks,
    count(*) FILTER (WHERE content_embedding IS NULL)::text AS null_embeddings,
    count(*) FILTER (WHERE coalesce(cardinality(symbols),0)=0)::text AS empty_symbols,
    count(*) FILTER (WHERE coalesce(cardinality(api_signatures),0)=0)::text AS empty_api_signatures,
    count(*) FILTER (WHERE coalesce(cardinality(concept_ids),0)=0)::text AS empty_concepts,
    count(*) FILTER (WHERE coalesce(cardinality(domain_tags),0)=0)::text AS empty_domain_tags,
    count(*) FILTER (WHERE start_byte IS NULL OR end_byte IS NULL OR end_byte<=start_byte)::text AS invalid_spans
    FROM public.atlas_external_doc_chunks`)).rows[0];
  const entityRelatedColumns = (await db.query(`SELECT table_schema, table_name, ordinal_position, column_name, data_type
    FROM information_schema.columns
    WHERE table_schema NOT IN ('pg_catalog','information_schema')
      AND (table_name ~* '(entity|mention|external_doc|ontology|tuple)'
        OR column_name ~* '(entity|mention|chunk_id|page_id)')
    ORDER BY table_schema COLLATE "C", table_name COLLATE "C", ordinal_position`)).rows;
  const entityRelatedForeignKeys = (await db.query(`SELECT ns.nspname AS table_schema, rel.relname AS table_name,
      con.conname AS constraint_name, att.attname AS column_name,
      refns.nspname AS referenced_schema, refrel.relname AS referenced_table,
      refatt.attname AS referenced_column
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid=con.conrelid
    JOIN pg_namespace ns ON ns.oid=rel.relnamespace
    JOIN pg_class refrel ON refrel.oid=con.confrelid
    JOIN pg_namespace refns ON refns.oid=refrel.relnamespace
    JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum,ord) ON true
    JOIN LATERAL unnest(con.confkey) WITH ORDINALITY AS fk(attnum,ord) ON fk.ord=k.ord
    JOIN pg_attribute att ON att.attrelid=rel.oid AND att.attnum=k.attnum
    JOIN pg_attribute refatt ON refatt.attrelid=refrel.oid AND refatt.attnum=fk.attnum
    WHERE con.contype='f' AND ns.nspname NOT IN ('pg_catalog','information_schema')
      AND (rel.relname ~* '(entity|mention|external_doc|ontology|tuple)'
        OR refrel.relname IN ('atlas_external_doc_pages','atlas_external_doc_chunks')
        OR att.attname ~* '(entity|mention|chunk_id|page_id)')
    ORDER BY ns.nspname COLLATE "C", rel.relname COLLATE "C", con.conname COLLATE "C", k.ord`)).rows;
  const persistedBySource = (await db.query(`SELECT p.provider, p.product, p.product_version,
      p.source_authority, count(DISTINCT p.id)::text AS pages, count(*)::text AS chunks,
      count(*) FILTER (WHERE c.content_embedding IS NOT NULL)::text AS embedded_chunks,
      count(*) FILTER (WHERE c.content_embedding IS NULL)::text AS null_embedding_chunks,
      count(*) FILTER (WHERE coalesce(cardinality(c.symbols),0)>0)::text AS chunks_with_symbols,
      count(*) FILTER (WHERE coalesce(cardinality(c.api_signatures),0)>0)::text AS chunks_with_api_signatures,
      count(*) FILTER (WHERE coalesce(cardinality(c.concept_ids),0)>0)::text AS chunks_with_concepts,
      count(*) FILTER (WHERE coalesce(cardinality(c.ontology_classes),0)>0)::text AS chunks_with_ontology_classes,
      count(*) FILTER (WHERE coalesce(cardinality(c.domain_tags),0)>0)::text AS chunks_with_domain_tags,
      count(*) FILTER (WHERE c.start_byte IS NOT NULL AND c.end_byte>c.start_byte)::text AS chunks_with_ordered_byte_spans
    FROM public.atlas_external_doc_chunks c
    JOIN public.atlas_external_doc_pages p ON p.id=c.page_id
    GROUP BY p.provider,p.product,p.product_version,p.source_authority
    ORDER BY p.provider COLLATE "C",p.product COLLATE "C",p.product_version COLLATE "C",p.source_authority COLLATE "C"`)).rows;
  const persistedPages = (await db.query(`SELECT DISTINCT url
    FROM public.atlas_external_doc_pages ORDER BY url`)).rows;
  const persistedPageRows = (await db.query(`SELECT p.id::text AS page_id, p.provider, p.product,
      p.product_version, p.source_authority, p.url, p.title, p.fetcher, p.crawl_revision,
      p.parser_revision, p.content_hash, p.evidence_revision,
      count(c.id)::text AS chunks,
      count(c.id) FILTER (WHERE coalesce(cardinality(c.symbols),0)>0)::text AS chunks_with_symbols,
      count(c.id) FILTER (WHERE coalesce(cardinality(c.api_signatures),0)>0)::text AS chunks_with_api_signatures,
      count(c.id) FILTER (WHERE coalesce(cardinality(c.concept_ids),0)>0)::text AS chunks_with_concepts,
      count(c.id) FILTER (WHERE coalesce(cardinality(c.domain_tags),0)>0)::text AS chunks_with_domain_tags,
      count(c.id) FILTER (WHERE coalesce(cardinality(c.ontology_classes),0)>0)::text AS chunks_with_ontology_classes,
      count(c.id) FILTER (WHERE c.start_byte IS NOT NULL AND c.end_byte>c.start_byte)::text AS chunks_with_ordered_byte_spans,
      count(c.id) FILTER (WHERE c.content_embedding IS NOT NULL)::text AS chunks_with_embedding
    FROM public.atlas_external_doc_pages p
    LEFT JOIN public.atlas_external_doc_chunks c ON c.page_id=p.id
    GROUP BY p.id
    ORDER BY p.url COLLATE "C"`)).rows;
  const libraryPageUrls = unique(libraryCaptures.map(row => row.resolved_url));
  const libraryChunkRows = libraryPageUrls.length
      ? (await db.query(`SELECT p.id::text AS page_id, p.url, p.content_hash AS page_content_hash,
        p.evidence_revision AS page_evidence_revision, c.chunk_id, c.ordinal, c.start_byte, c.end_byte,
        c.chunk_checksum, c.evidence_revision AS chunk_evidence_revision, c.text,
        c.content_embedding IS NOT NULL AS has_embedding,
        coalesce(cardinality(c.symbols),0)>0 AS has_symbols,
        coalesce(cardinality(c.api_signatures),0)>0 AS has_api_signatures,
        coalesce(cardinality(c.concept_ids),0)>0 AS has_concepts,
        coalesce(cardinality(c.domain_tags),0)>0 AS has_domain_tags,
        coalesce(cardinality(c.ontology_classes),0)>0 AS has_ontology_classes
      FROM public.atlas_external_doc_pages p
      JOIN public.atlas_external_doc_chunks c ON c.page_id=p.id
      WHERE p.url=ANY($1::text[])
      ORDER BY p.url COLLATE "C", c.ordinal`, [libraryPageUrls])).rows
    : [];
  const persistedUrlSet = new Set(persistedPages.map(row => row.url));
  const normalizedPersistedUrlSet = new Set(persistedPages.map(row => normalizeUrl(row.url)));
  const persistedPageByNormalizedUrl = new Map(persistedPageRows.map(row => [normalizeUrl(row.url), row]));
  const rawPageCrosswalk = localRawPages.map(row => {
    const target = typeof row.markdown_path === 'string' ? path.resolve(row.markdown_path) : null;
    const relative = target ? path.relative(rawRoot, target) : '';
    const safe = !!target && !relative.startsWith('..') && !path.isAbsolute(relative);
    const exists = safe && existsSync(target);
    const actualContentSha256 = exists ? sha(readFileSync(target)) : null;
    const persisted = persistedPageByNormalizedUrl.get(normalizeUrl(row.url)) ?? null;
    return {
      sourceId: row.source_id,
      sourceRef: row.source_ref ?? null,
      url: row.url,
      title: row.title ?? null,
      metadataPath: path.relative(process.cwd(), row.metadataFile).replaceAll('\\', '/'),
      markdownPath: row.markdown_path ?? null,
      markdownPathSafe: safe,
      markdownExists: exists,
      declaredContentSha256: String(row.content_hash ?? '').replace(/^sha256:/, ''),
      actualContentSha256,
      contentChecksumMatch: !!actualContentSha256 && actualContentSha256 === String(row.content_hash ?? '').replace(/^sha256:/, ''),
      pgPage: persisted,
    };
  });
  const chunksByPage = new Map();
  for (const row of libraryChunkRows) {
    const key = `${normalizeUrl(row.url)}\u0000${row.page_id}`;
    if (!chunksByPage.has(key)) chunksByPage.set(key, []);
    chunksByPage.get(key).push(row);
  }
  const libraryCaptureCrosswalk = libraryCaptures.map(row => {
    const target = path.resolve(row.markdown_path);
    const relative = path.relative(libraryRunsRoot, target);
    const safe = !relative.startsWith('..') && !path.isAbsolute(relative);
    const rawBytes = safe && existsSync(target) ? readFileSync(target) : null;
    const normalizedBytes = rawBytes ? Buffer.from(normalizeWs(rawBytes.toString('utf8')), 'utf8') : null;
    const computedHash = normalizedBytes ? sha(normalizedBytes) : null;
    const matchingPages = persistedPageRows.filter(page => normalizeUrl(page.url) === normalizeUrl(row.resolved_url));
    const pageResults = matchingPages.map(page => {
      const pageKey = `${normalizeUrl(page.url)}\u0000${page.page_id}`;
      const chunks = chunksByPage.get(pageKey) ?? [];
      const fullPageMatch = !!normalizedBytes && computedHash === String(page.content_hash).replace(/^sha256:/, '');
      const checks = chunks.map(chunk => {
        const span = normalizedBytes && Number.isInteger(chunk.start_byte) && Number.isInteger(chunk.end_byte)
          ? normalizedBytes.subarray(chunk.start_byte, chunk.end_byte) : null;
        const expected = Buffer.from(chunk.text, 'utf8');
        const checksumMatch = sha(expected) === String(chunk.chunk_checksum).replace(/^sha256:/, '');
        const exactSpan = !!span && span.equals(expected);
        return { chunkId: chunk.chunk_id, ordinal: Number(chunk.ordinal), startByte: chunk.start_byte, endByte: chunk.end_byte,
          chunkEvidenceRevision: chunk.chunk_evidence_revision, checksumMatch, exactSpan,
          fieldAvailability: { embedding: chunk.has_embedding, symbols: chunk.has_symbols,
            apiSignatures: chunk.has_api_signatures, concepts: chunk.has_concepts,
            domainTags: chunk.has_domain_tags, ontologyClasses: chunk.has_ontology_classes },
          sourceQualified: fullPageMatch && checksumMatch && exactSpan };
      });
      return { pageId: page.page_id, provider: page.provider, product: page.product, productVersion: page.product_version,
        sourceAuthority: page.source_authority, pageContentHash: page.content_hash, pageEvidenceRevision: page.evidence_revision,
        fullPageHashMatch: fullPageMatch, chunks: chunks.length, chunkChecksumsMatch: checks.filter(item => item.checksumMatch).length,
        exactByteSpans: checks.filter(item => item.exactSpan).length, sourceQualifiedChunks: checks.filter(item => item.sourceQualified).length,
        chunkResults: checks };
    });
    return { sourceId: row.source_id, sourceRevision: row.source_revision ?? null, url: row.resolved_url,
      metadataPath: path.relative(process.cwd(), row.metadataFile).replaceAll('\\', '/'),
      markdownPath: row.markdown_path, markdownPathSafe: safe, markdownExists: !!rawBytes,
      producerRevision: 'parent-atlas-okf-pipeline-r1', declaredNormalizedChecksum: String(row.normalized_checksum ?? '').replace(/^sha256:/, ''),
      computedNormalizedChecksum: computedHash, normalizedChecksumMatch: !!computedHash && computedHash === String(row.normalized_checksum ?? '').replace(/^sha256:/, ''),
      pgPages: pageResults };
  });
  const qualifiedChunkBindings = libraryCaptureCrosswalk.flatMap(capture => capture.pgPages.flatMap(page =>
    page.chunkResults.filter(chunk => chunk.sourceQualified).map(chunk => ({
      chunkId: chunk.chunkId, chunkEvidenceRevision: chunk.chunkEvidenceRevision,
    }))));
  const qualifiedFieldRows = libraryCaptureCrosswalk.flatMap(capture => capture.pgPages.flatMap(page =>
    page.chunkResults.filter(chunk => chunk.sourceQualified)));
  const sourceQualifiedFieldCoverage = {
    denominator: qualifiedFieldRows.length,
    fields: Object.fromEntries(['embedding','symbols','apiSignatures','concepts','domainTags','ontologyClasses'].map(field => {
      const present = qualifiedFieldRows.filter(chunk => chunk.fieldAvailability[field]).length;
      return [field, { present, missing: qualifiedFieldRows.length - present }];
    })),
  };
  const externalDocAnalysisCoverage = (await db.query(`WITH cohort AS (
      SELECT DISTINCT value->>'chunkId' AS chunk_id, value->>'chunkEvidenceRevision' AS chunk_evidence_revision
      FROM jsonb_array_elements($1::jsonb) AS value
    ), matched AS (
      SELECT a.analysis_id, a.chunk_id, a.analysis_type, a.producer_id, a.producer_revision,
        a.canonical_authority, a.entities, a.relations
      FROM cohort c JOIN public.atlas_external_doc_analyses a
        ON a.chunk_id=c.chunk_id AND a.chunk_evidence_revision=c.chunk_evidence_revision
    ), producer_groups AS (
      SELECT analysis_type, producer_id, producer_revision, count(*)::text AS rows
      FROM matched GROUP BY analysis_type, producer_id, producer_revision
    )
    SELECT (SELECT count(*) FROM cohort)::text AS qualified_chunks,
      count(*)::text AS matching_analysis_rows,
      count(DISTINCT chunk_id)::text AS chunks_with_analysis,
      count(*) FILTER (WHERE jsonb_typeof(entities)='array' AND jsonb_array_length(entities)>0)::text AS rows_with_entities,
      count(DISTINCT chunk_id) FILTER (WHERE jsonb_typeof(entities)='array' AND jsonb_array_length(entities)>0)::text AS chunks_with_entities,
      count(*) FILTER (WHERE jsonb_typeof(relations)='array' AND jsonb_array_length(relations)>0)::text AS rows_with_relations,
      count(*) FILTER (WHERE canonical_authority IS TRUE)::text AS rows_marked_canonical_authority,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('analysisType',analysis_type,'producerId',producer_id,
        'producerRevision',producer_revision,'rows',rows) ORDER BY analysis_type,producer_id,producer_revision),'[]'::jsonb)
       FROM producer_groups) AS producer_groups
    FROM matched`,
    [JSON.stringify(qualifiedChunkBindings)])).rows[0];
  const rawNormalizedUrlSet = new Set(localRawPages.map(row => normalizeUrl(row.url)));
  const exactMatchedUrls = unique(declaredUrls).filter(url => persistedUrlSet.has(url));
  const normalizedMatchedUrls = unique(declaredUrls).filter(url => normalizedPersistedUrlSet.has(normalizeUrl(url)));
  const registryUrlCoverage = {
    sourceManifest: { sha256: `sha256:${sha(sourceManifestBytes)}`, sources: sourceManifest.sources?.length ?? 0, declaredUrlEntries: declaredUrls.length,
      distinctUrls: unique(declaredUrls).length },
    masterTaxonomyIndex: { sha256: `sha256:${sha(taxonomyIndexBytes)}`, sources: taxonomyIndex.sources?.length ?? 0, declaredUrlEntries: taxonomyUrls.length,
      distinctUrls: unique(taxonomyUrls).length },
    persistedPg18: { distinctPageUrls: persistedPages.length, distinctProviderProductVersionGroups: persistedBySource.length },
    sourceManifestExactUrlMatches: exactMatchedUrls.length,
    sourceManifestNormalizedUrlMatches: unique(normalizedMatchedUrls).length,
    sourceManifestUnmatchedUrlCount: unique(declaredUrls).filter(url => !normalizedPersistedUrlSet.has(normalizeUrl(url))).length,
    persistedPageUrlsNotInSourceManifestCount: unique(persistedPages.map(row => row.url)).filter(url => !normalizedRegistryUrlSet.has(normalizeUrl(url))).length,
    unmatchedManifestUrlSamples: unique(declaredUrls).filter(url => !normalizedPersistedUrlSet.has(normalizeUrl(url))).slice(0, 20),
    unregisteredPersistedUrlSamples: unique(persistedPages.map(row => row.url)).filter(url => !normalizedRegistryUrlSet.has(normalizeUrl(url))).slice(0, 20),
    rawCaptureToPg18ExactNormalizedMatches: rawPageCrosswalk.filter(row => row.pgPage).length,
    rawCaptureWithoutPg18ExactNormalizedMatch: rawPageCrosswalk.filter(row => !row.pgPage).length,
    pg18PagesWithoutRawCaptureExactNormalizedMatch: persistedPageRows.filter(row => !rawNormalizedUrlSet.has(normalizeUrl(row.url))).length,
    libraryRunCapturePages: libraryCaptureCrosswalk.length,
    libraryRunCapturesMatchingPg18Url: libraryCaptureCrosswalk.filter(row => row.pgPages.length > 0).length,
    libraryRunPgPagesWithExactContentHash: libraryCaptureCrosswalk.reduce((count, row) => count + row.pgPages.filter(page => page.fullPageHashMatch).length, 0),
    libraryRunSourceQualifiedChunks: libraryCaptureCrosswalk.reduce((count, row) => count + row.pgPages.reduce((sum, page) => sum + page.sourceQualifiedChunks, 0), 0),
  };
  await db.query('ROLLBACK');
  console.log(JSON.stringify({ schema: 'atlas.wave35.external-doc-coverage.v1', readOnly: true, counts, entityRelatedColumns, entityRelatedForeignKeys, externalDocAnalysisCoverage, sourceQualifiedFieldCoverage, registryUrlCoverage, localRawCoverage, persistedBySource, rawPageCrosswalk, libraryCaptureCrosswalk,
    note: 'Per-source counts describe persisted PG18 page/chunk rows only; they do not establish the .okf expected-source denominator or source-text extractability. Array presence does not verify symbol or ontology correctness. Entity coverage is not a chunk column and requires its separate owner join.',
    writesPerformed: false, productionAdmission: false }, null, 2));
} finally { await db.end(); }

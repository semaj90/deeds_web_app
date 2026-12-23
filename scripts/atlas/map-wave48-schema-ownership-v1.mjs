import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const [input, output] = process.argv.slice(2);
if (!input || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('INPUT_AND_SCRATCH_OUTPUT_REQUIRED');
const bytes = readFileSync(input);
const catalog = JSON.parse(bytes);
if (catalog.schema !== 'atlas.wave48.relational-catalog.v1') throw Error('CATALOG_SCHEMA');
const contracts = [
  ['source authority', 'atlas_workspace_source_bindings', ['repo_id','workspace_revision','canonical_source_ref','source_revision','content_digest','binding_checksum']],
  ['declaration', 'atlas_ast_nodes', ['tree_node_id','source_revision','start_byte','end_byte','parser_version','grammar_version']],
  ['symbol', 'atlas_symbol_registry', ['stable_symbol_id','canonical_key','symbol_kind','registry_revision']],
  ['symbol version', 'atlas_symbol_versions', ['symbol_version_id','stable_symbol_id','source_revision','workspace_revision','byte_start','byte_end','signature_normalized']],
  ['packet membership', 'atlas_packet_chunk_lineage', ['packet_key','canonical_chunk_id','source_revision','membership_status','lineage_producer_revision','evidence_refs']],
  ['packet', 'atlas_packets', ['packet_key','source_ref','workspace_revision','source_revision','lineage_binding_checksum']],
  ['ontology proposal', 'atlas_ontology_linked_tuples', ['tuple_id','participants','evidence_refs','evidence_span','relation_revision','evidence_state']],
  ['query feature observation', 'atlas_observation_feature_rows', ['packet_key','query_sha256','query_vector_sha256','feature_abi_revision','feature_mask_u16','feature_values','feature_provenance','ordinal_epoch','ordinal_map_sha256']],
  ['embedding', 'codebase_chunk_eg2_embeddings', ['source_id','model_revision','representation_id','input_sha256','embedding_fp32']],
  ['document evidence', 'atlas_external_doc_chunks', ['page_id','chunk_id','start_byte','end_byte','chunk_checksum','api_signatures','symbols']],
  ['document version', 'atlas_external_doc_pages', ['product_version','content_hash','evidence_revision','parser_revision']],
  ['binary projection', 'packet_binary_registry', ['packet_key','payload_format','binary_payload','payload_hash']],
  ['packet identity', 'atlas_packet_identity_registry_v1', ['packet_key','repository_id','source_ref','key_recipe_revision']]
];
const owners = contracts.map(([role, table, required]) => {
  const columns = catalog.columns.filter(c => c.table_name === table);
  const present = new Set(columns.map(c => c.column_name));
  return { role, table, fields: required.map(name => ({ name, catalog: columns.find(c => c.column_name === name) ?? null })),
    missingFields: required.filter(name => !present.has(name)),
    indexes: catalog.indexes.filter(i => i.table_name === table),
    constraints: catalog.constraints.filter(c => c.table_name === table) };
});
const report = { schema: 'atlas.wave48.schema-ownership.v1',
  catalogSha256: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
  owners, interpretation: [
    'Catalog presence does not establish populated or qualified lineage.',
    'Query-dependent feature observations require query and ordinal identities; static packet metadata is not a substitute.',
    'No migration proposed until a missing required contract is demonstrated. No SQL executed.'
  ], persistentWrites: false, productionAdmission: false, trainingEligible: false };
writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ output, owners: owners.length, missing: owners.flatMap(o => o.missingFields.map(f => o.table + '.' + f)) }));

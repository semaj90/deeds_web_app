import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';
import { createFeatureLabelV1 } from '../contracts/feature-label-v1.js';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import { buildContextManifestV2 } from '../graph/context-manifest-v2.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import { remapKey } from '../tensors/token-feature-map.js';
import { buildFeatureLabelGroundedContextV1 } from './feature-label-grounded-context-v1.js';

const digest = (value: string | Buffer) => `sha256:${createHash('sha256').update(value).digest('hex')}`;

describe('Svelte documentation to implementation ACE fixture', () => {
	it('joins captured $derived guidance and a local Svelte AST observation without claiming canonical admission', () => {
		const repoRoot = resolve(process.cwd(), '..');
		const docsRef = 'docs/.okf/pinned/svelte5-runes/raw/svelte.dev-docs-svelte-derived.md';
		const codeRef = 'sveltekit-frontend/src/lib/machines/AIAssistantMachineComponent.svelte';
		const docsBytes = readFileSync(resolve(repoRoot, docsRef));
		const codeBytes = readFileSync(resolve(repoRoot, codeRef));
		const docsText = docsBytes.toString('utf8');
		const codeText = codeBytes.toString('utf8');
		const docsRevision = digest(docsBytes);
		const codeRevision = digest(codeBytes);
		const workspaceRevision = digest(`fixture-workspace:${docsRevision}:${codeRevision}`);
		const featureSchemaRevision = digest('feature-label-registry-fixture-v1');
		const graphRevision = digest('advisory-graph-fixture-v1');
		const docsPacketKey = 'packet:fixture:svelte-derived-docs';
		const codePacketKey = 'packet:fixture:svelte-derived-component';
		const docsApiQuote = '`$derived(...)`';
		const docsQuoteStart = Buffer.from(docsBytes).indexOf(Buffer.from(docsApiQuote));
		const codeApiQuote = '$derived(snapshot.context)';
		const codeQuoteStart = Buffer.from(codeBytes).indexOf(Buffer.from(codeApiQuote));
		expect(docsQuoteStart).toBeGreaterThanOrEqual(0);
		expect(codeQuoteStart).toBeGreaterThanOrEqual(0);

		const svelteAst = parse(codeText, { filename: codeRef }) as any;
		const scriptNodes = svelteAst.instance.content.body;
		const derivedDeclaration = scriptNodes.find((node) => node.type === 'VariableDeclaration'
			&& node.declarations?.some((declaration) => declaration.id?.name === 'ctx' && declaration.init?.callee?.name === '$derived'));
		const derivedCall = derivedDeclaration?.declarations?.find((declaration) => declaration.id?.name === 'ctx')?.init;
		const searchFunction = scriptNodes.find((node) => node.type === 'FunctionDeclaration' && node.id?.name === 'handleSearch');
		expect(derivedCall).toBeDefined();
		expect(searchFunction).toBeDefined();
		const derivedStart = Buffer.byteLength(codeText.slice(0, derivedCall.start), 'utf8');
		const derivedEnd = Buffer.byteLength(codeText.slice(0, derivedCall.end), 'utf8');
		const functionStart = Buffer.byteLength(codeText.slice(0, searchFunction.start), 'utf8');
		const functionEnd = Buffer.byteLength(codeText.slice(0, searchFunction.end), 'utf8');
		const codeDerivedQuote = codeBytes.subarray(derivedStart, derivedEnd).toString('utf8');
		const codeFunctionText = codeBytes.subarray(functionStart, functionEnd).toString('utf8');
		expect(codeDerivedQuote).toBe(codeApiQuote);
		expect(codeFunctionText.startsWith('function handleSearch')).toBe(true);

		const docsEvidenceRef = `${docsRef}#bytes:${docsQuoteStart}-${docsQuoteStart + Buffer.byteLength(docsApiQuote)}`;
		const codeDerivedEvidenceRef = `${codeRef}#bytes:${derivedStart}-${derivedEnd}`;
		const codeFunctionEvidenceRef = `${codeRef}#bytes:${functionStart}-${functionEnd}`;
		const docsEvidence = {
			evidenceRef: docsEvidenceRef, packetKey: docsPacketKey, sourceRef: docsRef,
			sourceRevision: docsRevision, workspaceRevision,
			byteStart: docsQuoteStart, byteEnd: docsQuoteStart + Buffer.byteLength(docsApiQuote),
			evidenceText: docsApiQuote, evidenceSha256: digest(docsApiQuote), currentByteReadback: 'VERIFIED_MATCH' as const,
		};
		const codeDerivedEvidence = {
			evidenceRef: codeDerivedEvidenceRef, packetKey: codePacketKey, sourceRef: codeRef,
			sourceRevision: codeRevision, workspaceRevision,
			byteStart: derivedStart, byteEnd: derivedEnd,
			evidenceText: codeDerivedQuote, evidenceSha256: digest(codeDerivedQuote), currentByteReadback: 'VERIFIED_MATCH' as const,
		};
		const codeFunctionEvidence = {
			evidenceRef: codeFunctionEvidenceRef, packetKey: codePacketKey, sourceRef: codeRef,
			sourceRevision: codeRevision, workspaceRevision,
			byteStart: functionStart, byteEnd: functionEnd,
			evidenceText: codeFunctionText, evidenceSha256: digest(codeFunctionText), currentByteReadback: 'VERIFIED_MATCH' as const,
		};
		const candidates = [
			{ canonicalId: docsPacketKey, packetKey: docsPacketKey, sourceRef: docsRef, sourceRevision: docsRevision, workspaceRevision, treeNodeId: null, symbolVersionId: null, graphRevision, semanticRevision: null, degradedIdentity: true, evidenceRefs: [docsEvidenceRef] },
			{ canonicalId: codePacketKey, packetKey: codePacketKey, sourceRef: codeRef, sourceRevision: codeRevision, workspaceRevision, treeNodeId: null, symbolVersionId: 'symbol-version:fixture:handleSearch', graphRevision, semanticRevision: null, degradedIdentity: true, evidenceRefs: [codeDerivedEvidenceRef, codeFunctionEvidenceRef] },
		];
		const ordinalMap = materializeCandidateOrdinalMap({
			candidateSnapshotRevision: digest('fixture-candidate-snapshot'), workspaceRevision,
			producerRevision: 'svelte-doc-implementation-fixture-v1', candidates,
		});
		const sourceRevision = digest(`${docsRevision}:${codeRevision}`);
		const bindings = [{ sourceRef: docsRef, sourceRevision: docsRevision }, { sourceRef: codeRef, sourceRevision: codeRevision }];
		const manifest = buildContextManifestV2({
			schema: 'atlas.context-manifest.v1', requestId: 'fixture-svelte-doc-implementation', snapshotId: 'fixture-svelte-doc-snapshot',
			graphRevision, query: '$derived Svelte reactive value implementation', candidateBucket: 2, candidateCount: 2,
			tokenBudget: 512, selectedNodeKeys: [docsPacketKey, codePacketKey], evidenceRefs: [docsEvidenceRef, codeDerivedEvidenceRef, codeFunctionEvidenceRef],
			producerRevision: 'svelte-doc-context-fixture-v1',
		}, {
			selectedOrdinalSetChecksum: digest('fixture-selected-ordinals'),
			evidenceRevisions: { sourceRevision, representationRevision: digest('fixture-lexical'), featureRevision: featureSchemaRevision, ontologyRevision: digest('fixture-ontology'), modelRevision: digest('fixture-model'), promptTemplateRevision: digest('fixture-prompt') },
			ordinalMapChecksum: ordinalMap.ordinalMapChecksum, retrievalPolicyRevision: 'fixture-searchruntime-policy-v1', acePlaybookRevision: 'fixture-ace-v1',
			sourceRevisionBindings: bindings,
			sourceRevisionBindingsChecksum: canonicalSha256V1({ schema: 'atlas.context-manifest-source-revision-bindings.v1', bindings }),
		});
		const featureLabel = createFeatureLabelV1({
			canonicalId: 'symbol-version:fixture:handleSearch', featureName: 'AST_FUNCTION_DEFINED', value: true, status: 'REVIEWED',
			evidence: { type: 'ast_observation', ref: codeFunctionEvidenceRef, sourceContentSha256: codeRevision.slice('sha256:'.length), metadata: { parser: 'svelte/compiler', observation: 'FunctionDeclaration:handleSearch', fixtureOnly: true } },
		});
		const tokenMap = [{
			tokenId: 7001, tokenText: 'handleSearch', tokenizerRevision: 'fixture-tokenizer-v1', featureName: 'AST_FUNCTION_DEFINED', featureId: 1,
			featureSchemaRevision, mappingRevision: digest('fixture-token-feature-map'), status: 'REVIEWED' as const, evidenceRef: codeFunctionEvidenceRef,
		}];
		const handleSearchIndex = codeText.indexOf('handleSearch');
		const handleSearchStart = Buffer.byteLength(codeText.slice(0, handleSearchIndex), 'utf8');
		const tokenRemap = remapKey({
			tokenizerRevision: 'fixture-tokenizer-v1', sourceRef: codeRef, sourceRevision: codeRevision, tokenPosition: 0,
			nativeTokenId: 7001, byteStart: handleSearchStart, byteEnd: handleSearchStart + Buffer.byteLength('handleSearch'),
			mappingRevision: digest('fixture-token-feature-map'), featureSchemaRevision, featureId: 'AST_FUNCTION_DEFINED', packetKey: codePacketKey,
			astKind: 1, ontologyId: null, domainId: null, engramKey: null, entropy: null, surprisal: null,
		});
		const result = buildFeatureLabelGroundedContextV1({
			manifest, ordinalMap, workspaceRevision, featureSchemaRevision, tokenFeatureMap: tokenMap,
			sources: [docsEvidence, codeDerivedEvidence, codeFunctionEvidence], featureLabels: [featureLabel],
			domainConcepts: [{ conceptId: 'ATLASLANG:SvelteDerivedValue', label: 'Svelte derived reactive value', status: 'PROPOSED', evidenceRef: docsEvidenceRef }],
			graphSignals: [{ kind: 'HYPERGRAPH', status: 'RESOLVED', graphRevision, candidateOrdinal: ordinalMap.candidates.find((candidate) => candidate.packetKey === codePacketKey)!.candidateOrdinal, packetKey: codePacketKey, evidenceRefs: [docsEvidenceRef, codeDerivedEvidenceRef, codeFunctionEvidenceRef], advisoryOnly: true }],
			claims: [
				{ claimId: 'doc-derived-api', text: 'Svelte documents the $derived rune.', supportQuote: docsApiQuote, evidenceRef: docsEvidenceRef },
				{ claimId: 'component-derived-use', text: 'The component uses $derived with snapshot.context.', supportQuote: codeApiQuote, evidenceRef: codeDerivedEvidenceRef },
			],
		});

		expect(result.status).toBe('PROPOSAL_ONLY');
		expect(result.candidates).toHaveLength(2);
		expect(result.candidates.find((candidate) => candidate.packetKey === docsPacketKey)?.domainConcepts[0]).toMatchObject({ conceptId: 'ATLASLANG:SvelteDerivedValue', status: 'PROPOSED' });
		expect(result.candidates.find((candidate) => candidate.packetKey === codePacketKey)).toMatchObject({ featureLabels: [expect.objectContaining({ featureName: 'AST_FUNCTION_DEFINED' })], advisorySignals: [expect.objectContaining({ kind: 'HYPERGRAPH' })] });
		expect(result.featureTokenMap[0]).toMatchObject({ tokenId: 7001, featureName: 'AST_FUNCTION_DEFINED' });
		expect(tokenRemap).toContain(codeRevision);
		expect(result.grounding).toMatchObject({ totalClaims: 2, supportedClaims: 2, unsupportedClaims: 0 });
		expect(result).toMatchObject({ canonicalAuthority: false, writesPerformed: false, hiddenThoughtsPersisted: false, kvCachePersisted: false });
	});
});

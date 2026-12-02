import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { appendTaskAttemptReceipt } from '../openspec-board/receipt-store.js';
import {
	buildDspyRepairExampleEnvelopeV1,
	dispatchConflictFreeWorkboardBatchV1,
	runAgenticWorkboardGateV1,
	runEndToEndBatchErrorFixFlowV1,
	runWorkboardAndPromotionLoopV1,
	type KanbanAcePacketInputV1
} from './agentic-workboard-runner-v1.js';
import { createHash } from 'node:crypto';
import { buildCandidateOrdinalBitsetSelectionV1 } from '../features/candidate-ordinal-bitset-selection-v1.js';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import { CANDIDATE_SCALAR_FEATURES, materializeCandidateFeatureColumnar } from '../features/candidate-feature-columnar-v1.js';
import { materializeCandidateFeatureSnapshot } from '../features/candidate-feature-snapshot-v1.js';
import { TILE_CHANNEL_CANONICAL_INDEX } from '../execution/atlas-feature-matrix-4x6-v1.js';
import { LiveSourceFetchPortV1 } from '../execution/live-source-fetch-port-v1.js';

describe('AgenticWorkboardRunnerV1 (ACE Packet + Subprompt + GPU Guard + FSM)', () => {
	it('wires crime-scene-kanban-ace-packet-v1.json through Subprompt, GPU lease, and FSM acceptance', () => {
		const packetPath = resolve(
			process.cwd(),
			'../docs/reports/crime-scene-kanban-ace-packet-v1.json'
		);
		const acePacket = JSON.parse(readFileSync(packetPath, 'utf8')) as KanbanAcePacketInputV1;
		const firstTaskId = acePacket.ContextBlob.prefillTasks[0]!.taskId;

		const result = runAgenticWorkboardGateV1({
			requestId: 'req-workboard-1',
			executionId: 'exec-workboard-1',
			acePacket,
			gpuRequest: { workerId: 'cpu-or-small-mlp', requiredMiB: 512, freeVramMiB: 1348 },
			subpromptResponse: {
				requestId: 'req-workboard-1',
				contextManifestChecksum: `sha256:${acePacket.packetSha256}`,
				citedEvidenceIds: [firstTaskId],
				proposalPayload: { targetTaskId: firstTaskId }
			},
			proposedNextActionId: 'run_focused_playwright_verify'
		});

		expect(result.planReceipt.toState).toBe('PLAN_VALIDATED');
		expect(result.planReceipt.canonicalAuthority).toBe(false);
		expect(result.planReceipt.writesPerformed).toBe(false);
		expect(result.gpuLease?.admitted).toBe(true);
		expect(result.admittedActionId).toBe('run_focused_playwright_verify');
	});

	it('blocks on GPU_RESIDENCY_BUDGET_EXCEEDED or unallowed task citations', () => {
		const packetPath = resolve(
			process.cwd(),
			'../docs/reports/crime-scene-kanban-ace-packet-v1.json'
		);
		const acePacket = JSON.parse(readFileSync(packetPath, 'utf8')) as KanbanAcePacketInputV1;

		expect(() =>
			runAgenticWorkboardGateV1({
				requestId: 'req-fail-vram',
				executionId: 'exec-fail-vram',
				acePacket,
				gpuRequest: { workerId: 'heavy-cutile', requiredMiB: 2048, freeVramMiB: 1348 },
				subpromptResponse: {
					requestId: 'req-fail-vram',
					contextManifestChecksum: `sha256:${acePacket.packetSha256}`,
					citedEvidenceIds: [],
					proposalPayload: {}
				},
				proposedNextActionId: 'run_focused_playwright_verify'
			})
		).toThrow(/GPU_RESIDENCY_BUDGET_EXCEEDED/);

		expect(() =>
			runAgenticWorkboardGateV1({
				requestId: 'req-fail-cite',
				executionId: 'exec-fail-cite',
				acePacket,
				subpromptResponse: {
					requestId: 'req-fail-cite',
					contextManifestChecksum: `sha256:${acePacket.packetSha256}`,
					citedEvidenceIds: ['UNLISTED-FAKE-TASK'],
					proposalPayload: {}
				},
				proposedNextActionId: 'run_focused_playwright_verify'
			})
		).toThrow(/SUBPROMPT_UNALLOWED_EVIDENCE_ID/);
	});

	it('validates dspy-workboard-subprompt.okf.json and emits atlas.agentic-repair-example.v1 envelope', () => {
		const okf = JSON.parse(
			readFileSync(
				resolve(process.cwd(), '../docs/contracts/dspy-workboard-subprompt.okf.json'),
				'utf8'
			)
		) as {
			schema: string;
			exampleSchema: string;
			rules: { canonical_authority: boolean; auto_promote_allowed: boolean };
		};
		expect(okf.schema).toBe('atlas.dspy_workboard_subprompt.v1');
		expect(okf.exampleSchema).toBe('atlas.agentic-repair-example.v1');
		expect(okf.rules.canonical_authority).toBe(false);
		expect(okf.rules.auto_promote_allowed).toBe(false);

		const env = buildDspyRepairExampleEnvelopeV1({
			taskId: 'CASE-SCENE-LIVE-03-video-clock',
			canonicalId: 'openspec:crime-scene-reconstruction:CASE-SCENE-LIVE-03',
			packetKey: 'packet:demo001',
			sourceRevision: `sha256:${'a'.repeat(64)}`,
			workspaceRevision: `sha256:${'b'.repeat(64)}`,
			filePath: 'src/lib/components/reconstruction/SceneRuntimeRecipeCanvas.svelte',
			startByte: 0,
			endByte: 120,
			errorMessage: 'captionScope undefined',
			candidateIds: ['cand-1'],
			validatorId: 'svelte-check-native'
		});
		expect(env.schema).toBe('atlas.agentic-repair-example.v1');
		expect(env.sourceRefs[0]?.locator.filePath).toContain('SceneRuntimeRecipeCanvas.svelte');
	});

	it('executes full closed-loop workboard + OaK judge + GEPA held-out promotion receipt', () => {
		const packetPath = resolve(
			process.cwd(),
			'../docs/reports/crime-scene-kanban-ace-packet-v1.json'
		);
		const acePacket = JSON.parse(readFileSync(packetPath, 'utf8')) as KanbanAcePacketInputV1;
		const firstTaskId = acePacket.ContextBlob.prefillTasks[0]!.taskId;

		const { workboard, promotion } = runWorkboardAndPromotionLoopV1({
			workboard: {
				requestId: 'req-loop-1',
				executionId: 'exec-loop-1',
				acePacket,
				subpromptResponse: {
					requestId: 'req-loop-1',
					contextManifestChecksum: `sha256:${acePacket.packetSha256}`,
					citedEvidenceIds: [firstTaskId],
					proposalPayload: { targetTaskId: firstTaskId }
				},
				proposedNextActionId: 'run_focused_playwright_verify'
			},
			split: {
				splitId: 'split-workboard-1',
				trainIds: ['t1'],
				validationIds: ['v1'],
				heldOutTestIds: ['h1']
			},
			receipts: {
				candidateChecksum: acePacket.packetSha256,
				svelteCheckErrors: 0,
				vitestPassed: 12,
				vitestFailed: 0,
				retrievalPromotionStatus: 'PROVEN',
				heldOutPassRate: 0.95,
				baselineHeldOutPassRate: 0.9
			},
			consumedCandidateChecksums: new Set(),
			humanReview: { reviewerId: 'james', approved: true }
		});

		expect(workboard.planReceipt.toState).toBe('PLAN_VALIDATED');
		expect(promotion.approved).toBe(true);
		expect(promotion.receiptChecksum).toMatch(/^[0-9a-f]{64}$/);
	});

	it('dispatches conflict-free Kanban prefill batch to A2A payload, worker gates, and verifies post-patch Vitest receipt', () => {
		const packetPath = resolve(
			process.cwd(),
			'../docs/reports/crime-scene-kanban-ace-packet-v1.json'
		);
		const acePacket = JSON.parse(readFileSync(packetPath, 'utf8')) as KanbanAcePacketInputV1;
		const firstTwo = acePacket.ContextBlob.prefillTasks.slice(0, 2);
		const rows = firstTwo.map((t, idx) => ({
			changeId: 'crime-scene-reconstruction',
			taskId: t.taskId,
			canonicalTaskKey: `crime-scene-reconstruction:${t.taskId}:${idx + 1}`,
			status: 'pending' as const,
			title: t.taskId,
			priorityScore: t.quickHitScore,
			lane: 'prefill',
			sourceRef: t.sourceRef
		}));
		const ownedFilesByKey: Record<string, string[]> = {
			[rows[0]!.canonicalTaskKey]: ['src/lib/a.ts'],
			[rows[1]!.canonicalTaskKey]: ['src/lib/b.ts']
		};
		const vitestStdout = JSON.stringify({
			numTotalTests: 1,
			numPassedTests: 1,
			numFailedTests: 0,
			testResults: [
				{
					name: 'src/lib/a.spec.ts',
					status: 'passed',
					assertionResults: [{ title: 'passes', status: 'passed', failureMessages: [] }]
				}
			]
		});
		const stdoutHash = `sha256:${createHash('sha256').update(vitestStdout, 'utf8').digest('hex')}`;

		const result = dispatchConflictFreeWorkboardBatchV1({
			requestId: 'req-batch-1',
			executionId: 'exec-batch-1',
			acePacket,
			rows,
			ownedFilesByKey,
			workspaceRevision: 'rev-1',
			postPatchExecutionEvent: {
				toolEventId: 'tool-vitest-1',
				command: 'npx vitest run src/lib/a.spec.ts --reporter=json',
				exitCode: 0,
				timedOut: false,
				rawStdout: vitestStdout,
				stdoutHash,
				workspaceRevision: 'rev-1',
				isSimulated: false
			}
		});

		expect(result.canonicalAuthority).toBe(false);
		expect(result.writesPerformed).toBe(false);
		expect(result.partition.disjointVerified).toBe(true);
		expect(result.a2aPayload.params.metadata.skill).toBe('agentic-conflict-free-batch-proposal');
		expect(result.workerGates.length).toBeGreaterThan(0);
		expect(result.receiptOutcome?.qualified).toBe(true);
		expect(result.receiptOutcome?.verificationStatus).toBe('VERIFIED_PASS');
	});

		const spanText = 'Verified batch error-fix source span.';
	const spanBytes = new TextEncoder().encode(spanText);
	const ganBufferFixture = new Uint8Array(32).fill(7);

	type E2EFlowInput = Parameters<typeof runEndToEndBatchErrorFixFlowV1>[0];
	const runE2EFixture = async (mutate: (input: E2EFlowInput) => E2EFlowInput = (input) => input) => {
		const packetPath = resolve(
			process.cwd(),
			'../docs/reports/crime-scene-kanban-ace-packet-v1.json'
		);
		const acePacket = JSON.parse(readFileSync(packetPath, 'utf8')) as KanbanAcePacketInputV1;
		const workspaceRevision = 'sha256:' + 'a'.repeat(64);
		const sourceRef = 'src/app.d.ts';
		const sourceBytes = readFileSync(resolve(process.cwd(), sourceRef));
		const sourceRevision = `sha256:${createHash('sha256').update(sourceBytes).digest('hex')}`;

		const ordinalMap = materializeCandidateOrdinalMap({
			candidateSnapshotRevision: 'snapshot:e2e-flow:v1',
			workspaceRevision,
			producerRevision: 'producer:e2e-flow:v1',
			candidates: [
				{
					canonicalId: 'canon:e2e-0',
					packetKey: 'packet:e2e-0',
					sourceRef,
					treeNodeId: 'tree:e2e-0',
					symbolVersionId: 'symbol:e2e-0',
					workspaceRevision,
					sourceRevision,
					graphRevision: 'graph:v1',
					semanticRevision: 'semantic:768:v1',
					degradedIdentity: false,
					evidenceRefs: ['ev:e2e-0']
				}
			]
		});
		const featureRows = ordinalMap.candidates.map((c, ordinal) => {
			const scalar: Record<string, number | null> = {};
			CANDIDATE_SCALAR_FEATURES.forEach((feat, idx) => {
				scalar[feat] = feat.startsWith('crossEncoder') ? null : (ordinal + 1) * 0.1 + idx * 0.05;
			});
			return {
				schema: 'atlas.candidate-feature-row.v1' as const,
				candidateOrdinal: ordinal,
				canonicalId: c.canonicalId,
				packetKey: c.packetKey,
				sourceRef: c.sourceRef,
				treeNodeId: c.treeNodeId,
				symbolVersionId: c.symbolVersionId,
				workspaceRevision: c.workspaceRevision,
				sourceRevision: c.sourceRevision,
				graphRevision: c.graphRevision,
				semanticRevision: c.semanticRevision,
				featureRevision: 'feature:e2e-flow:v1',
				...scalar,
				crossEncoderAvailable: false,
				laneMask: ['semantic' as const],
				degradedIdentity: c.degradedIdentity,
				evidenceRefs: c.evidenceRefs
			};
		});
		const snapshot = materializeCandidateFeatureSnapshot({
			ordinalMap,
			featureRevision: 'feature:e2e-flow:v1',
			producerRevision: 'producer:e2e-flow:v1',
			rows: featureRows as any
		});
		const columnar = materializeCandidateFeatureColumnar({
			snapshot,
			producerRevision: 'producer:e2e-flow:v1'
		});
		const inputArtifactManifest = {
			schema: 'atlas.tensor-artifact-manifest.v1' as const,
			artifactId: 'artifact:e2e-flow:v1',
			artifactKind: 'CANDIDATE_FEATURE_MATRIX' as const,
			artifactFormat: 'ARROW_IPC' as const,
			artifactUri: 'atlas-artifact://fixtures/e2e-flow.arrow',
			artifactChecksum: `sha256:${'9'.repeat(64)}`,
			candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
			ordinalMapChecksum: ordinalMap.ordinalMapChecksum,
			featureSchemaRevision: snapshot.featureRevision,
			representationId: 'semantic_768' as const,
			representationRevision: 'representation:v1',
			shape: [ordinalMap.rowCount, CANDIDATE_SCALAR_FEATURES.length],
			byteLength: ordinalMap.rowCount * CANDIDATE_SCALAR_FEATURES.length * 4,
			rowCount: ordinalMap.rowCount,
			columnCount: CANDIDATE_SCALAR_FEATURES.length,
			dtype: 'float32' as const,
			producerId: 'producer:e2e-flow:v1',
			producerRevision: 'producer:e2e-flow:v1',
			canonicalAuthority: false as const
		};

		const vitestStdout = JSON.stringify({
			success: true,
			numTotalTests: 1,
			numPassedTests: 1,
			numFailedTests: 0,
			testResults: [
				{
					name: 'src/lib/a.spec.ts',
					status: 'passed',
					assertionResults: [{ title: 'passes', status: 'passed' }]
				}
			]
		});

		return runEndToEndBatchErrorFixFlowV1(
			mutate({
			requestId: 'req-e2e-flow-1',
			executionId: 'exec-e2e-flow-1',
			computeBridge: {
				search: {
					requestId: 'req-e2e-flow-1',
					queryDigest: 'query:e2e-flow-1',
					workspaceRevision,
					snapshotRevision: ordinalMap.candidateSnapshotRevision,
					graphRevision: 'graph:v1',
					taxonomyRevision: 'taxonomy:v1',
					featureSchemaRevision: 'feature-schema:v1',
					evidenceRevision: 'evidence:v1',
					producerRevision: 'producer:e2e-flow:v1',
					tokenBudget: 4000,
					retrievalPolicyRevision: 'retrieval-policy:v1',
					acePlaybookRevision: 'ace-playbook:v1',
					representationRevision: 'representation:v1',
					ordinalMap,
					columnar,
					snapshot,
					weights: TILE_CHANNEL_CANONICAL_INDEX.map(() => 0.5),
					k: 1,
					sourceFetchPort: new LiveSourceFetchPortV1({
						spanResolver: () => ({ sourceRef, unit: 'bytes', start: 0, end: 32 })
					}),
					graphifyLifecycle: 'COMPLETED'
				},
				selection: buildCandidateOrdinalBitsetSelectionV1({
					ordinalMap,
					selectedOrdinals: [0]
				}),
				inputArtifactManifest,
				operation: 'EXACT_TOPK',
				executorHint: 'CPU'
			},
			taskScope: {
				taskId: acePacket.ContextBlob.prefillTasks[0]!.taskId,
				actorId: 'actor:5',
				authenticated: true,
				expectedWorkspaceRevision: workspaceRevision,
				expectedRepresentationRevision: 'eg2-rtx-v1'
			},
			query: 'batch error-fix source span',
			spansByPacketKey: {
				'packet:e2e-0': {
					symbolId: 'sym:e2e-0',
					spanStartByte: 0,
					spanEndByte: spanBytes.byteLength,
					expectedSpanSha256: createHash('sha256').update(spanBytes).digest('hex'),
					resolvedBytes: spanBytes
				}
			},
			ganBufferView: ganBufferFixture,
			ganBufferProvenance: {
				artifactSha256: `sha256:${createHash('sha256').update(ganBufferFixture).digest('hex')}`,
				candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
				ordinalMapChecksum: ordinalMap.ordinalMapChecksum,
				workspaceRevision,
				representationRevision: 'representation:v1',
				byteLength: ganBufferFixture.byteLength
			},
			somEntries: [{ kmeansClusterId: 2, somBmuId: 7, candidateOrdinal: 0, sourceIndex: 0 }],
			somAssignmentProvenance: {
				candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
				ordinalMapChecksum: ordinalMap.ordinalMapChecksum,
				workspaceRevision,
				featureRevision: snapshot.featureRevision,
				artifactSha256: `sha256:${'1'.repeat(64)}`
			},
			acePacket,
			rows: acePacket.ContextBlob.prefillTasks.slice(0, 2).map((t, i) => ({
				taskId: t.taskId,
				title: t.taskId,
				priorityScore: 10 - i,
				dependsOn: []
			})),
			ownedFilesByKey: Object.fromEntries(
				acePacket.ContextBlob.prefillTasks.slice(0, 2).map((t, i) => [t.taskId, [`src/f${i}.ts`]])
			),
			workspaceRevision,
			postPatchExecutionEvent: {
				toolEventId: 'tool-vitest-e2e',
				command: 'npx vitest run src/lib/a.spec.ts --reporter=json',
				exitCode: 0,
				timedOut: false,
				rawStdout: vitestStdout,
				stdoutHash: createHash('sha256').update(vitestStdout).digest('hex'),
				workspaceRevision,
				isSimulated: false
			}
			})
		);
	};

	it('executes end-to-end batch error-fixing flow as DESCRIPTOR_VALIDATED with completionAllowed=false without trusted receipt & review', async () => {
		const flow = await runE2EFixture();
		expect(flow.status).toBe('PROPOSAL_READY');
		expect(flow.proofStage).toBe('DESCRIPTOR_VALIDATED');
		expect(flow.recommendationSource).toBe('deterministic_blocker_table_v1');
		expect(flow.ganHook?.state).toBe('WIRED');
		expect(flow.evidenceBrief?.items[0]?.sentence).toBe(spanText);
		expect(flow.completionAllowed).toBe(false);
		expect(flow.hmmPolicyStatus).toBe('NOT_EVALUATED_NO_VERIFIED_OBSERVATIONS');
		expect(flow.hmmPolicyChallenger).toBeNull();
		expect(flow.recommendations?.some((r) => r.startsWith('EXECUTION_RECEIPT_UNVERIFIED'))).toBe(true);
	});

	it('blocks completion when somAssignmentProvenance is stale or ganBufferView is missing without fabricating HMM evidence', async () => {
		const staleSomFlow = await runE2EFixture((input) => ({
			...input,
			somAssignmentProvenance: {
				...input.somAssignmentProvenance!,
				featureRevision: 'feature:stale-rev'
			}
		}));
		expect(staleSomFlow.status).toBe('BLOCKED_COMPLETION_RULES');
		expect(staleSomFlow.proofStage).toBe('BLOCKED');
		expect(staleSomFlow.completionAllowed).toBe(false);
		expect(staleSomFlow.hmmPolicyStatus).toBe('NOT_EVALUATED_NO_VERIFIED_OBSERVATIONS');
		expect(staleSomFlow.hmmPolicyChallenger).toBeNull();
		expect(staleSomFlow.recommendations?.some((r) => r.startsWith('SOM_ASSIGNMENT_PROVENANCE_MISMATCH'))).toBe(true);

		const missingBufferFlow = await runE2EFixture((input) => ({
			...input,
			ganBufferView: undefined
		}));
		expect(missingBufferFlow.status).toBe('BLOCKED_COMPLETION_RULES');
		expect(missingBufferFlow.completionAllowed).toBe(false);
		expect(missingBufferFlow.recommendations?.some((r) => r.startsWith('MISSING_PAYLOAD_BUFFER'))).toBe(true);
	});

	it('does not treat caller booleans or advisory TaskAttemptReceiptV1 as live execution proof', async () => {
		const packetPath = resolve(
			process.cwd(),
			'../docs/reports/crime-scene-kanban-ace-packet-v1.json'
		);
		const acePacket = JSON.parse(readFileSync(packetPath, 'utf8')) as KanbanAcePacketInputV1;
		const admittedTaskId = acePacket.ContextBlob.prefillTasks[0]!.taskId;
		const tempDir = mkdtempSync(join(tmpdir(), 'atlas-receipt-'));
		try {
			await appendTaskAttemptReceipt(
				{
					schema: 'atlas.task-attempt-receipt.v1',
					logicalTaskKey: admittedTaskId,
					taskRevision: 'sha256:' + 'b'.repeat(64),
					result: 'COMPLETED',
					blockerClass: 'NONE',
					validationsPassed: ['npx vitest run src/lib/a.spec.ts']
				},
				tempDir
			);

			const flow = await runE2EFixture((input) => ({
				...input,
				proofMode: 'LIVE',
				independentReviewAccepted: true,
				trustedAttemptReceipt: {
					taskRevision: 'sha256:' + 'b'.repeat(64),
					reportDirectory: tempDir
				}
			}));

			expect(flow.status).toBe('PROPOSAL_READY');
			expect(flow.proofStage).toBe('DESCRIPTOR_VALIDATED');
			expect(flow.ganHook?.state).toBe('WIRED');
		expect(flow.attemptReceiptAssessment.verified).toBe(false);
		expect(flow.attemptReceiptAssessment.reason).toBe('TASK_ATTEMPT_RECEIPT_ADVISORY_ONLY');
			expect(flow.completionAllowed).toBe(false);
			expect(flow.recommendations?.some((r) => r.startsWith('LIVE_PROOF_OWNER_MISSING'))).toBe(true);
		} finally {
			rmSync(tempDir, { recursive: true, force: true });
		}
	});

	it('blocks completion when taskId is missing or unauthenticated', async () => {
		const missingFlow = await runE2EFixture((input) => ({ ...input, taskScope: { ...input.taskScope, taskId: '' } }));
		expect(missingFlow.status).toBe('BLOCKED_COMPLETION_RULES');
		expect(missingFlow.proofStage).toBe('BLOCKED');
		expect(missingFlow.completionAllowed).toBe(false);
		expect(missingFlow.dispatch).toBeNull();
		expect(missingFlow.recommendations?.some((r) => r.startsWith('MISSING_TASK_ID'))).toBe(true);

		const unauthFlow = await runE2EFixture((input) => ({
			...input,
			taskScope: { ...input.taskScope, authenticated: false }
		}));
		expect(unauthFlow.status).toBe('BLOCKED_COMPLETION_RULES');
		expect(unauthFlow.completionAllowed).toBe(false);
		expect(unauthFlow.recommendations?.some((r) => r.startsWith('BLOCKED_TASK_NOT_CURRENT'))).toBe(true);
	});

	it('blocks completion when taskId is not an admitted prefill task', async () => {
		const flow = await runE2EFixture((input) => ({
			...input,
			taskScope: { ...input.taskScope, taskId: 'task:not-admitted' }
		}));
		expect(flow.status).toBe('BLOCKED_COMPLETION_RULES');
		expect(flow.completionAllowed).toBe(false);
		expect(flow.recommendations?.some((r) => r.startsWith('AMBIGUOUS_TASK_ID'))).toBe(true);
	});

	it('blocks completion when SOM keys are missing', async () => {
		const flow = await runE2EFixture((input) => ({ ...input, somEntries: undefined }));
		expect(flow.status).toBe('BLOCKED_COMPLETION_RULES');
		expect(flow.bridgeResult).toBeNull();
		expect(flow.completionAllowed).toBe(false);
		expect(flow.recommendations?.some((r) => r.startsWith('MISSING_SOM_ASSIGNMENTS'))).toBe(true);
	});

	it('rejects a nonempty caller buffer without a digest and matching revision descriptor', async () => {
		const flow = await runE2EFixture((input) => ({
			...input,
			ganBufferProvenance: undefined
		}));
		expect(flow.status).toBe('BLOCKED_COMPLETION_RULES');
		expect(flow.bridgeResult).toBeNull();
		expect(flow.dispatch).toBeNull();
		expect(flow.recommendations?.some((r) => r.startsWith('GAN_BUFFER_PROVENANCE_MISSING_OR_MISMATCHED'))).toBe(true);
	});

	it('accepts zero-valued SOM keys and nonempty all-zero buffers, but refuses forged execution receipts', async () => {
		const flow = await runE2EFixture((input) => ({
			...input,
			somEntries: [{ kmeansClusterId: 0, somBmuId: 0, candidateOrdinal: 0, sourceIndex: 0 }],
			somAssignmentProvenance: {
				candidateSnapshotRevision: input.computeBridge.search.ordinalMap.candidateSnapshotRevision,
				ordinalMapChecksum: input.computeBridge.search.ordinalMap.ordinalMapChecksum,
				workspaceRevision: input.workspaceRevision,
				featureRevision: input.computeBridge.search.snapshot.featureRevision,
				artifactSha256: `sha256:${'2'.repeat(64)}`
			},
			ganBufferView: new Uint8Array(32),
			ganBufferProvenance: {
				artifactSha256: `sha256:${createHash('sha256').update(new Uint8Array(32)).digest('hex')}`,
				candidateSnapshotRevision: input.computeBridge.search.ordinalMap.candidateSnapshotRevision,
				ordinalMapChecksum: input.computeBridge.search.ordinalMap.ordinalMapChecksum,
				workspaceRevision: input.workspaceRevision,
				representationRevision: input.computeBridge.search.representationRevision,
				byteLength: 32
			},
			proofMode: 'LIVE',
			trustedAttemptReceipt: {
				taskRevision: 'sha256:' + 'f'.repeat(64)
			}
		}));
		expect(flow.status).toBe('PROPOSAL_READY');
		expect(flow.proofStage).toBe('DESCRIPTOR_VALIDATED');
		expect(flow.attemptReceiptAssessment.verified).toBe(false);
		expect(flow.completionAllowed).toBe(false);
		expect(flow.hmmPolicyStatus).toBe('NOT_EVALUATED_NO_VERIFIED_OBSERVATIONS');
		expect(flow.hmmPolicyChallenger).toBeNull();
		expect(flow.recommendations?.some((r) => r.startsWith('EXECUTION_RECEIPT_UNVERIFIED'))).toBe(true);
	});

	it('blocks completion when somAssignmentProvenance is stale or ganBufferView is missing without fabricating HMM evidence', async () => {
		const staleSomFlow = await runE2EFixture((input) => ({
			...input,
			somAssignmentProvenance: {
				...input.somAssignmentProvenance!,
				featureRevision: 'feature:stale-rev'
			}
		}));
		expect(staleSomFlow.status).toBe('BLOCKED_COMPLETION_RULES');
		expect(staleSomFlow.proofStage).toBe('BLOCKED');
		expect(staleSomFlow.completionAllowed).toBe(false);
		expect(staleSomFlow.hmmPolicyStatus).toBe('NOT_EVALUATED_NO_VERIFIED_OBSERVATIONS');
		expect(staleSomFlow.hmmPolicyChallenger).toBeNull();
		expect(staleSomFlow.recommendations?.some((r) => r.startsWith('SOM_ASSIGNMENT_PROVENANCE_MISMATCH'))).toBe(true);

		const missingBufferFlow = await runE2EFixture((input) => ({
			...input,
			ganBufferView: undefined
		}));
		expect(missingBufferFlow.status).toBe('BLOCKED_COMPLETION_RULES');
		expect(missingBufferFlow.completionAllowed).toBe(false);
		expect(missingBufferFlow.recommendations?.some((r) => r.startsWith('MISSING_PAYLOAD_BUFFER'))).toBe(true);

		const emptyBufferFlow = await runE2EFixture((input) => ({
			...input,
			ganBufferView: new Uint8Array(0)
		}));
		expect(emptyBufferFlow.status).toBe('BLOCKED_COMPLETION_RULES');
		expect(emptyBufferFlow.recommendations?.some((r) => r.startsWith('MISSING_PAYLOAD_BUFFER'))).toBe(true);
	});

});

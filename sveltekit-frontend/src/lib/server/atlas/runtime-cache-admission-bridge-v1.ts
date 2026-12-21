/**
 * Isolated orchestration bridge connecting existing Parent Atlas owners:
 * - `evaluateRuntimeCacheAdmissionV1` (`$lib/runtime-cache/runtime-cache-admission-v1.js`)
 * - `compileOrdinalEpochGateV1` (`./workspace/ordinal-epoch-replay-v1.js`)
 * - `redactAttributesV1` (`$lib/server/observability/telemetry-redaction-v1.js`)
 * - `RuntimeCacheTelemetryCollector` (`./runtime-cache-telemetry.js`, optional injectable sink)
 *
 * Pure admission/telemetry wiring: creates no competing cache, tracer, or canonical authority.
 * Performs zero live Valkey/PG18/Qdrant writes unless a caller explicitly injects a sink.
 */

import {
	evaluateRuntimeCacheAdmissionV1,
	type RuntimeCacheAdmissionEntryV1,
	type RuntimeCacheAdmissionResultV1,
	type RuntimeCacheIdentityV1,
} from '$lib/runtime-cache/runtime-cache-admission-v1.js';
import {
	redactAttributesV1,
	type RedactingSpanExporterV1,
} from '$lib/server/observability/telemetry-redaction-v1.js';
import {
	compileOrdinalEpochGateV1,
	type OrdinalEpochReplayV1,
} from './workspace/ordinal-epoch-replay-v1.js';

export type RuntimeCacheTelemetrySinkV1 = {
	recordCacheHit(cacheLayer: 'browser-l1' | 'valkey-hot' | 'valkey-warm', latencyMs: number): Promise<void>;
	recordCacheMiss(cacheLayer: string): Promise<void>;
	recordValidationGate(passed: boolean): Promise<void>;
};

export type OrdinalEpochCheckInputV1 = {
	state: OrdinalEpochReplayV1;
	current: Parameters<typeof compileOrdinalEpochGateV1>[1];
};

export type AdmittedRuntimeCacheLookupInputV1 = {
	requestId: string;
	route: string;
	method?: string;
	currentAuthorized: boolean;
	requestIdentity: RuntimeCacheIdentityV1;
	lookupEntry: (key: string) => Promise<RuntimeCacheAdmissionEntryV1 | null>;
	ordinalGate?: OrdinalEpochCheckInputV1;
	telemetry?: RuntimeCacheTelemetrySinkV1;
	spanExporter?: Pick<RedactingSpanExporterV1, 'export'>;
	/** Optional untrusted extra attributes to prove OBS-06 redaction strips non-allowlisted keys. */
	rawSpanAttributes?: Record<string, unknown>;
};

export type AdmittedRuntimeCacheRouteResponseV1 = {
	schema: 'atlas.runtime-cache-admission-response.v1';
	httpStatus: number;
	decision: RuntimeCacheAdmissionResultV1['decision'];
	reason: string;
	keyDigest: string;
	candidateHintOnly: boolean;
	reusable: boolean;
	sealedProposalSha256: string | null;
	telemetryAttributes: Record<string, string | number | boolean>;
	elapsedMs: number;
	canonicalAuthority: false;
	writesPerformed: false;
	productionAdmission: false;
	trainingEligible: false;
};

function emitRedactedSpan(
	spanExporter: Pick<RedactingSpanExporterV1, 'export'> | undefined,
	name: string,
	rawAttributes: Record<string, unknown>,
	durationMs: number,
): Record<string, string | number | boolean> {
	const redacted = redactAttributesV1(rawAttributes);
	if (spanExporter) {
		spanExporter.export(
			[
				{
					name,
					attributes: rawAttributes,
					events: [{ name: 'internal-detail-must-be-dropped' }],
					durationMs,
				},
			],
			() => {},
		);
	}
	return redacted;
}

export async function resolveAdmittedRuntimeCacheV1(
	input: AdmittedRuntimeCacheLookupInputV1,
): Promise<AdmittedRuntimeCacheRouteResponseV1> {
	const t0 = performance.now();
	const method = input.method ?? 'POST';

	if (!input.currentAuthorized) {
		const admission = await evaluateRuntimeCacheAdmissionV1(input.requestIdentity, null, false);
		const elapsedMs = Number((performance.now() - t0).toFixed(3));
		await input.telemetry?.recordValidationGate(false);
		await input.telemetry?.recordCacheMiss('valkey-hot');
		const telemetryAttributes = emitRedactedSpan(
			input.spanExporter,
			'atlas.runtime_cache.admission',
			{
				...input.rawSpanAttributes,
				'http.route': input.route,
				'http.request.method': method,
				'http.response.status_code': 403,
				'atlas.workflow': 'runtime-cache-admission',
				'atlas.service_health': 'NOT_MEASURED',
				'atlas.execution_status': 'FAILED',
				'atlas.evidence_validity': 'NOT_VERIFIED',
				'atlas.canonical_admission': 'NOT_ADMITTED',
				'atlas.first_failing_boundary': 'AUTHORIZATION',
				'parent_atlas.request_id': input.requestId,
				'parent_atlas.refusal_code': admission.reason,
				'parent_atlas.writes_performed': false,
			},
			elapsedMs,
		);
		return {
			schema: 'atlas.runtime-cache-admission-response.v1',
			httpStatus: 403,
			decision: 'REJECTED',
			reason: admission.reason,
			keyDigest: admission.keyDigest,
			candidateHintOnly: false,
			reusable: false,
			sealedProposalSha256: null,
			telemetryAttributes,
			elapsedMs,
			canonicalAuthority: false,
			writesPerformed: false,
			productionAdmission: false,
			trainingEligible: false,
		};
	}

	if (input.ordinalGate) {
		try {
			compileOrdinalEpochGateV1(input.ordinalGate.state, input.ordinalGate.current);
		} catch (err) {
			const admission = await evaluateRuntimeCacheAdmissionV1(input.requestIdentity, null, true);
			const reason = err instanceof Error && err.message ? err.message : 'ORDINAL_EPOCH_STALE';
			const elapsedMs = Number((performance.now() - t0).toFixed(3));
			await input.telemetry?.recordValidationGate(false);
			await input.telemetry?.recordCacheMiss('valkey-hot');
			const telemetryAttributes = emitRedactedSpan(
				input.spanExporter,
				'atlas.runtime_cache.admission',
				{
					...input.rawSpanAttributes,
					'http.route': input.route,
					'http.request.method': method,
					'http.response.status_code': 200,
					'atlas.workflow': 'runtime-cache-admission',
					'atlas.service_health': 'NOT_MEASURED',
					'atlas.execution_status': 'FAILED',
					'atlas.evidence_validity': 'NOT_VERIFIED',
					'atlas.canonical_admission': 'NOT_ADMITTED',
					'atlas.first_failing_boundary': 'ORDINAL_EPOCH_FENCE',
					'parent_atlas.request_id': input.requestId,
					'parent_atlas.refusal_code': reason,
					'parent_atlas.writes_performed': false,
				},
				elapsedMs,
			);
			return {
				schema: 'atlas.runtime-cache-admission-response.v1',
				httpStatus: 200,
				decision: 'REJECTED',
				reason,
				keyDigest: admission.keyDigest,
				candidateHintOnly: false,
				reusable: false,
				sealedProposalSha256: null,
				telemetryAttributes,
				elapsedMs,
				canonicalAuthority: false,
				writesPerformed: false,
				productionAdmission: false,
				trainingEligible: false,
			};
		}
	}

	const probe = await evaluateRuntimeCacheAdmissionV1(input.requestIdentity, null, true);
	const cached = await input.lookupEntry(probe.keyDigest);
	const admission = await evaluateRuntimeCacheAdmissionV1(input.requestIdentity, cached, true);
	const elapsedMs = Number((performance.now() - t0).toFixed(3));

	const isExact = admission.decision === 'EXACT_HIT';
	const isNear = admission.decision === 'NEAR_HIT';
	const passedGate = isExact || isNear;

	await input.telemetry?.recordValidationGate(passedGate);
	if (isExact) {
		await input.telemetry?.recordCacheHit('valkey-hot', elapsedMs);
	} else {
		await input.telemetry?.recordCacheMiss('valkey-hot');
	}

	const sealedProposalSha256 = isExact && cached ? cached.sealedProposalSha256 : null;
	const telemetryAttributes = emitRedactedSpan(
		input.spanExporter,
		'atlas.runtime_cache.admission',
		{
			...input.rawSpanAttributes,
			'http.route': input.route,
			'http.request.method': method,
			'http.response.status_code': 200,
			'atlas.workflow': 'runtime-cache-admission',
			'atlas.service_health': 'NOT_MEASURED',
			'atlas.execution_status': 'SUCCEEDED',
			'atlas.evidence_validity': isExact ? 'DIGEST_VERIFIED' : 'NOT_VERIFIED',
			'atlas.canonical_admission': 'NOT_ADMITTED',
			'atlas.receipt_digest': sealedProposalSha256 ?? undefined,
			'atlas.first_failing_boundary': admission.decision === 'REJECTED' ? admission.reason : undefined,
			'parent_atlas.request_id': input.requestId,
			'parent_atlas.refusal_code': admission.decision === 'EXACT_HIT' ? undefined : admission.reason,
			'parent_atlas.writes_performed': false,
		},
		elapsedMs,
	);

	return {
		schema: 'atlas.runtime-cache-admission-response.v1',
		httpStatus: 200,
		decision: admission.decision,
		reason: admission.reason,
		keyDigest: admission.keyDigest,
		candidateHintOnly: admission.candidateHintOnly,
		reusable: admission.reusable,
		sealedProposalSha256,
		telemetryAttributes,
		elapsedMs,
		canonicalAuthority: false,
		writesPerformed: false,
		productionAdmission: false,
		trainingEligible: false,
	};
}

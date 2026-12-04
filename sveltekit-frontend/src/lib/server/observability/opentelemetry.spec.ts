// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	createCompactSummaryMetricExporterV1,
	ensureOpenTelemetry,
	isOpenTelemetryEnabled,
	resetOpenTelemetryForTests,
	resolveMetricsExporterMode,
	resolveOtlpHeaders,
	resolveOtlpMetricsUrl,
	resolveOtlpTracesUrl,
	resolveTracesExporterMode,
} from './opentelemetry.js';

const KEYS = [
	'OTEL_ENABLED',
	'OTEL_SDK_DISABLED',
	'OTEL_EXPORT_ENABLED',
	'OTEL_EXPORTER_OTLP_ENDPOINT',
	'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT',
	'OTEL_EXPORTER_OTLP_METRICS_ENDPOINT',
	'OTEL_EXPORTER_OTLP_HEADERS',
	'OTEL_EXPORTER_OTLP_TRACES_HEADERS',
	'OTEL_TRACES_EXPORTER',
	'OTEL_METRICS_EXPORTER',
	'LANGFUSE_PUBLIC_KEY',
	'LANGFUSE_SECRET_KEY',
];

beforeEach(() => {
	for (const key of KEYS) delete process.env[key];
	resetOpenTelemetryForTests();
});

afterEach(() => {
	for (const key of KEYS) delete process.env[key];
	resetOpenTelemetryForTests();
});

describe('OpenTelemetry startup configuration', () => {
	it('stays disabled by default: no telemetry environment means no SDK and no exporter', async () => {
		expect(isOpenTelemetryEnabled()).toBe(false);
		expect(resolveOtlpTracesUrl()).toBeNull();
		await expect(ensureOpenTelemetry()).resolves.toEqual({ started: false, sdk: null });
	});

	it('honors the standard SDK disable switch even when an exporter is configured', async () => {
		process.env.OTEL_SDK_DISABLED = 'true';
		process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT = 'http://127.0.0.1:4318/v1/traces';
		expect(isOpenTelemetryEnabled()).toBe(false);
		await expect(ensureOpenTelemetry()).resolves.toEqual({ started: false, sdk: null });
	});

	it('uses an explicit traces endpoint unchanged', () => {
		process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT = 'http://127.0.0.1:3030/api/public/otel/v1/traces';
		expect(resolveOtlpTracesUrl()).toBe('http://127.0.0.1:3030/api/public/otel/v1/traces');
	});

	it('resolves a base endpoint to /v1/traces and drops trailing slashes', () => {
		process.env.OTEL_EXPORTER_OTLP_ENDPOINT = 'http://127.0.0.1:4318/';
		expect(resolveOtlpTracesUrl()).toBe('http://127.0.0.1:4318/v1/traces');
	});

	it('prefers the explicit traces endpoint over the base endpoint', () => {
		process.env.OTEL_EXPORTER_OTLP_ENDPOINT = 'http://127.0.0.1:4318';
		process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT = 'http://127.0.0.1:3030/api/public/otel/v1/traces';
		expect(resolveOtlpTracesUrl()).toBe('http://127.0.0.1:3030/api/public/otel/v1/traces');
	});

	it('explicit console mode overrides a configured endpoint', () => {
		process.env.OTEL_EXPORTER_OTLP_ENDPOINT = 'http://127.0.0.1:4318';
		process.env.OTEL_TRACES_EXPORTER = 'console';
		expect(resolveOtlpTracesUrl()).toBeNull();
	});

	it('never defaults to a remote host when only the enable flag is set', () => {
		process.env.OTEL_ENABLED = 'true';
		expect(isOpenTelemetryEnabled()).toBe(true);
		expect(resolveOtlpTracesUrl()).toBeNull();
	});

	it('an unreachable configured endpoint does not prevent SDK initialization', async () => {
		process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT = 'http://127.0.0.1:1/unreachable';
		const result = await ensureOpenTelemetry();
		expect(result.started).toBe(true);
		expect(result.sdk).not.toBeNull();
	});

	it('returns empty headers when no headers or Langfuse credentials are set', () => {
		expect(resolveOtlpHeaders()).toEqual({});
	});

	it('resolves Langfuse Basic Auth header when public and secret keys are provided', () => {
		process.env.LANGFUSE_PUBLIC_KEY = 'pk-test';
		process.env.LANGFUSE_SECRET_KEY = 'sk-test';
		const expectedAuth = `Basic ${Buffer.from('pk-test:sk-test').toString('base64')}`;
		expect(resolveOtlpHeaders()).toEqual({ Authorization: expectedAuth });
	});

	it('prefers explicit OTEL_EXPORTER_OTLP_HEADERS over default Langfuse auth if authorization header is provided', () => {
		process.env.LANGFUSE_PUBLIC_KEY = 'pk-test';
		process.env.LANGFUSE_SECRET_KEY = 'sk-test';
		process.env.OTEL_EXPORTER_OTLP_HEADERS = 'Authorization=Bearer custom-token,X-Custom=123';
		expect(resolveOtlpHeaders()).toEqual({
			Authorization: 'Bearer custom-token',
			'X-Custom': '123',
		});
	});

	it('defaults metrics exporter to summary (never verbose console) and honors none/console/otlp', () => {
		expect(resolveMetricsExporterMode()).toBe('summary');
		expect(resolveOtlpMetricsUrl()).toBeNull();

		process.env.OTEL_METRICS_EXPORTER = 'none';
		expect(resolveMetricsExporterMode()).toBe('none');

		process.env.OTEL_METRICS_EXPORTER = 'console';
		expect(resolveMetricsExporterMode()).toBe('console');

		delete process.env.OTEL_METRICS_EXPORTER;
		process.env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT = 'http://127.0.0.1:4318/v1/metrics';
		expect(resolveMetricsExporterMode()).toBe('otlp');
		expect(resolveOtlpMetricsUrl()).toBe('http://127.0.0.1:4318/v1/metrics');

		process.env.OTEL_TRACES_EXPORTER = 'none';
		expect(resolveTracesExporterMode()).toBe('none');
		expect(resolveOtlpTracesUrl()).toBeNull();
	});

	it('emits a single compact JSON summary line without full metric descriptors or bucket arrays', () => {
		const lines: string[] = [];
		const exporter = createCompactSummaryMetricExporterV1((line) => lines.push(line));
		let callbackCode = -1;
		exporter.export(
			{
				scopeMetrics: [
					{
						metrics: [
							{ descriptor: { name: 'nodejs.eventloop.utilization' }, dataPoints: [{ value: 0.003578 }] },
							{ descriptor: { name: 'http.server.duration' }, dataPoints: [{ value: 12.4, buckets: [1, 2, 3] }] },
						],
					},
				],
			},
			(res) => {
				callbackCode = res.code;
			}
		);
		expect(callbackCode).toBe(0);
		expect(lines).toHaveLength(1);
		const parsed = JSON.parse(lines[0]);
		expect(parsed.schema).toBe('atlas.otel-metrics-summary.v1');
		expect(parsed.metricCount).toBe(2);
		expect(parsed.highlights['nodejs.eventloop.utilization']).toBe(0.0036);
		expect(lines[0]).not.toContain('buckets');
	});
});

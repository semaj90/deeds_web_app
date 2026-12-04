import { performance } from 'node:perf_hooks';
import { RedactingSpanExporterV1 } from './telemetry-redaction-v1.js';

export type MetricsExporterMode = 'none' | 'summary' | 'console' | 'otlp';
export type TracesExporterMode = 'none' | 'console' | 'otlp';

type OpenTelemetryState = {
	sdk: any | null;
	started: boolean;
	initPromise: Promise<{ started: boolean; sdk: any | null }> | null;
};

// Shared across module instances. The Vite config and the SSR hooks each load this module, and a
// module-local state would start a second NodeSDK in the same process.
const STATE_KEY = Symbol.for('deeds-web-app.opentelemetry.state');
const globalState = globalThis as typeof globalThis & { [STATE_KEY]?: OpenTelemetryState };
const state: OpenTelemetryState = (globalState[STATE_KEY] ??= {
	sdk: null,
	started: false,
	initPromise: null,
});

function isTruthy(value: string | undefined): boolean {
	return typeof value === 'string' && /^(1|true|yes|on)$/i.test(value.trim());
}

export function isOpenTelemetryEnabled(): boolean {
	if (isTruthy(process.env.OTEL_SDK_DISABLED)) return false;
	return (
		isTruthy(process.env.OTEL_ENABLED) ||
		isTruthy(process.env.OTEL_EXPORT_ENABLED) ||
		Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT) ||
		Boolean(process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT) ||
		Boolean(process.env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT)
	);
}

/** OTLP/HTTP traces URL when configured; otherwise null (console exporter). Never defaults to a remote host. */
export function resolveOtlpTracesUrl(): string | null {
	// Explicit console or none mode wins over any configured endpoint.
	const mode = process.env.OTEL_TRACES_EXPORTER?.trim().toLowerCase();
	if (mode === 'console' || mode === 'none') return null;
	const explicit = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim();
	if (explicit) return explicit;
	const base = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
	return base ? `${base.replace(/\/+$/, '')}/v1/traces` : null;
}

export function resolveTracesExporterMode(): TracesExporterMode {
	const explicit = process.env.OTEL_TRACES_EXPORTER?.trim().toLowerCase();
	if (explicit === 'none') return 'none';
	if (explicit === 'console') return 'console';
	return resolveOtlpTracesUrl() ? 'otlp' : 'console';
}

/** OTLP/HTTP metrics URL when configured; otherwise null. Never defaults to a remote host. */
export function resolveOtlpMetricsUrl(): string | null {
	const mode = process.env.OTEL_METRICS_EXPORTER?.trim().toLowerCase();
	if (mode === 'none' || mode === 'summary' || mode === 'console') return null;
	const explicit = process.env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT?.trim();
	if (explicit) return explicit;
	const base = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
	return base ? `${base.replace(/\/+$/, '')}/v1/metrics` : null;
}

/**
 * Resolves the metrics exporter mode.
 * Defaults to compact `summary` (never verbose `console`) unless explicitly opted in.
 */
export function resolveMetricsExporterMode(): MetricsExporterMode {
	const explicit = process.env.OTEL_METRICS_EXPORTER?.trim().toLowerCase();
	if (explicit === 'none' || explicit === 'summary' || explicit === 'console' || explicit === 'otlp') {
		if (explicit === 'otlp' && !resolveOtlpMetricsUrl()) {
			return 'summary';
		}
		return explicit;
	}
	return resolveOtlpMetricsUrl() ? 'otlp' : 'summary';
}

export function createCompactSummaryMetricExporterV1(
	emit: (line: string) => void = (line) => console.log(line)
) {
	let prevElu = performance.eventLoopUtilization();
	return {
		export(resourceMetrics: any, resultCallback: (result: { code: number }) => void) {
			try {
				const mem = process.memoryUsage();
				const nextElu = performance.eventLoopUtilization(prevElu);
				prevElu = performance.eventLoopUtilization();

				let scopeCount = 0;
				let metricCount = 0;
				const compactHighlights: Record<string, number> = {};

				const scopeMetrics = Array.isArray(resourceMetrics?.scopeMetrics) ? resourceMetrics.scopeMetrics : [];
				scopeCount = scopeMetrics.length;
				for (const sm of scopeMetrics) {
					const metricsList = Array.isArray(sm?.metrics) ? sm.metrics : [];
					for (const m of metricsList) {
						metricCount++;
						const name = typeof m?.descriptor?.name === 'string' ? m.descriptor.name : '';
						const firstPoint = Array.isArray(m?.dataPoints) ? m.dataPoints[0] : null;
						const val = typeof firstPoint?.value === 'number' ? firstPoint.value : null;
						if (
							val !== null &&
							Object.keys(compactHighlights).length < 8 &&
							(name.includes('eventloop') || name.includes('heap') || name.includes('cpu') || name.includes('mcp'))
						) {
							compactHighlights[name] = Number(val.toFixed(4));
						}
					}
				}

				emit(
					JSON.stringify({
						schema: 'atlas.otel-metrics-summary.v1',
						ts: new Date().toISOString(),
						rssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
						heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
						heapTotalMb: Number((mem.heapTotal / (1024 * 1024)).toFixed(1)),
						eluUtilization: Number(nextElu.utilization.toFixed(4)),
						eluActiveMs: Number(nextElu.active.toFixed(1)),
						eluIdleMs: Number(nextElu.idle.toFixed(1)),
						scopeCount,
						metricCount,
						highlights: compactHighlights,
					})
				);
				resultCallback({ code: 0 });
			} catch {
				resultCallback({ code: 1 });
			}
		},
		async forceFlush(): Promise<void> {},
		async shutdown(): Promise<void> {},
	};
}

/**
 * Resolves OTLP HTTP headers.
 * Respects OTEL_EXPORTER_OTLP_TRACES_HEADERS / OTEL_EXPORTER_OTLP_HEADERS,
 * and falls back to Langfuse Basic Auth when Langfuse credentials are configured.
 */
export function resolveOtlpHeaders(): Record<string, string> {
	const headers: Record<string, string> = {};
	const raw = process.env.OTEL_EXPORTER_OTLP_TRACES_HEADERS?.trim() || process.env.OTEL_EXPORTER_OTLP_HEADERS?.trim();
	if (raw) {
		for (const item of raw.split(',')) {
			const idx = item.indexOf('=');
			if (idx > 0) {
				const key = item.slice(0, idx).trim();
				const val = item.slice(idx + 1).trim();
				if (key) headers[key] = val;
			}
		}
	}
	if (!headers['Authorization'] && !headers['authorization']) {
		const pk = process.env.LANGFUSE_PUBLIC_KEY?.trim();
		const sk = process.env.LANGFUSE_SECRET_KEY?.trim();
		if (pk && sk) {
			const auth = Buffer.from(`${pk}:${sk}`).toString('base64');
			headers['Authorization'] = `Basic ${auth}`;
		}
	}
	return headers;
}

export async function ensureOpenTelemetry(): Promise<{ started: boolean; sdk: any | null }> {
	if (state.started) {
		return { started: true, sdk: state.sdk };
	}

	if (!isOpenTelemetryEnabled()) {
		return { started: false, sdk: null };
	}

	if (!state.initPromise) {
		state.initPromise = (async () => {
			try {
				const [{ NodeSDK }, { getNodeAutoInstrumentations }, traceBase, metrics] = await Promise.all([
					import('@opentelemetry/sdk-node'),
					import('@opentelemetry/auto-instrumentations-node'),
					import('@opentelemetry/sdk-trace-base'),
					import('@opentelemetry/sdk-metrics'),
				]);

				const otlpTracesUrl = resolveOtlpTracesUrl();
				const tracesMode = resolveTracesExporterMode();
				const otlpHeaders = resolveOtlpHeaders();
				let traceExporter: any = undefined;
				if (tracesMode === 'otlp' && otlpTracesUrl) {
					const innerTraceExporter = new (await import('@opentelemetry/exporter-trace-otlp-http')).OTLPTraceExporter({
						url: otlpTracesUrl,
						headers: Object.keys(otlpHeaders).length > 0 ? otlpHeaders : undefined,
					});
					// OBS-06: only allowlisted attributes leave the process (see telemetry-redaction-v1.ts).
					traceExporter = new RedactingSpanExporterV1(innerTraceExporter as any);
				} else if (tracesMode === 'console') {
					traceExporter = new RedactingSpanExporterV1(new traceBase.ConsoleSpanExporter() as any);
				}

				const metricsMode = resolveMetricsExporterMode();
				const exportIntervalMillis = Math.max(
					5_000,
					Number(process.env.OTEL_METRIC_EXPORT_INTERVAL_MS ?? 30_000) || 30_000
				);
				let metricReader: any = undefined;
				let effectiveMetricsMode: MetricsExporterMode = metricsMode;

				if (metricsMode === 'console') {
					metricReader = new metrics.PeriodicExportingMetricReader({
						exporter: new metrics.ConsoleMetricExporter(),
						exportIntervalMillis,
					});
				} else if (metricsMode === 'otlp') {
					const metricsUrl = resolveOtlpMetricsUrl();
					try {
						const otlpMetricsPkg = '@opentelemetry/exporter-metrics-otlp-http';
						const mod: any = await import(/* @vite-ignore */ otlpMetricsPkg);
						metricReader = new metrics.PeriodicExportingMetricReader({
							exporter: new mod.OTLPMetricExporter({
								url: metricsUrl,
								headers: Object.keys(otlpHeaders).length > 0 ? otlpHeaders : undefined,
							}),
							exportIntervalMillis,
						});
					} catch {
						effectiveMetricsMode = 'summary';
						metricReader = new metrics.PeriodicExportingMetricReader({
							exporter: createCompactSummaryMetricExporterV1() as any,
							exportIntervalMillis,
						});
					}
				} else if (metricsMode === 'summary') {
					metricReader = new metrics.PeriodicExportingMetricReader({
						exporter: createCompactSummaryMetricExporterV1() as any,
						exportIntervalMillis,
					});
				}

				const sdk = new NodeSDK({
					serviceName: process.env.OTEL_SERVICE_NAME ?? 'deeds-web-app',
					...(traceExporter ? { traceExporter } : {}),
					...(metricReader ? { metricReader } : {}),
					instrumentations: [getNodeAutoInstrumentations()],
				} as any);

				await sdk.start();
				state.sdk = sdk;
				state.started = true;
				console.log(
					`[OpenTelemetry] SDK started for ${process.env.OTEL_SERVICE_NAME ?? 'deeds-web-app'} (${process.env.PUBLIC_API_URL ?? 'unset'}) traces=${tracesMode === 'otlp' ? otlpTracesUrl : tracesMode} metrics=${effectiveMetricsMode}`
				);
				return { started: true, sdk };
			} catch (err) {
				console.warn('[OpenTelemetry] SDK init failed (non-fatal):', err instanceof Error ? err.message : String(err));
				state.sdk = null;
				state.started = false;
				return { started: false, sdk: null };
			}
		})();
	}

	return state.initPromise;
}

export async function shutdownOpenTelemetry(): Promise<void> {
	if (!state.sdk) return;
	try {
		await state.sdk.shutdown?.();
	} catch (err) {
		console.warn('[OpenTelemetry] SDK shutdown failed (non-fatal):', err instanceof Error ? err.message : String(err));
	} finally {
		state.sdk = null;
		state.started = false;
		state.initPromise = null;
	}
}

export function resetOpenTelemetryForTests(): void {
	Object.assign(state, { sdk: null, started: false, initPromise: null });
}

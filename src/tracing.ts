export type TraceExporterType = 'console' | 'otlp' | 'noop';

export interface TracingConfig {
  enabled: boolean;
  serviceName: string;
  sampleRate: number;
  exporter: TraceExporterType;
}

export interface TraceContext {
  traceId: string;
  spanId: string;
  sampled: boolean;
}

export function configureTracing(
  config: Partial<TracingConfig> = {},
): TracingConfig {
  const rate = config.sampleRate ?? 0.1;
  if (rate < 0 || rate > 1) {
    throw new RangeError('sampleRate must be between 0 and 1.');
  }
  return {
    enabled: config.enabled ?? true,
    serviceName: config.serviceName ?? '@sorowill/sdk',
    sampleRate: rate,
    exporter: config.exporter ?? 'otlp',
  };
}

export function shouldSampleTrace(
  config: TracingConfig,
  randomValue = Math.random(),
): boolean {
  if (!config.enabled || config.exporter === 'noop') return false;
  return randomValue < config.sampleRate;
}

export function injectTraceContext(
  headers: Record<string, string>,
  ctx: TraceContext,
): Record<string, string> {
  const flags = ctx.sampled ? '01' : '00';
  return {
    ...headers,
    traceparent: `00-${ctx.traceId}-${ctx.spanId}-${flags}`,
  };
}

export function extractTraceContext(
  headers: Record<string, string | undefined>,
): TraceContext | null {
  const raw = headers.traceparent ?? headers.Traceparent;
  if (!raw) return null;
  const parts = raw.split('-');
  if (parts.length !== 4) return null;
  return {
    traceId: parts[1]!,
    spanId: parts[2]!,
    sampled: parts[3] === '01',
  };
}

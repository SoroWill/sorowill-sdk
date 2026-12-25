import { describe, expect, it } from 'vitest';
import { configureTracing, extractTraceContext, injectTraceContext, shouldSampleTrace } from './tracing';

describe('tracing', () => {
  it('configureTracing applies defaults and validates sampleRate', () => {
    expect(configureTracing()).toEqual({
      enabled: true,
      serviceName: '@sorowill/sdk',
      sampleRate: 0.1,
      exporter: 'otlp',
    });
    expect(configureTracing({ enabled: false, serviceName: 'svc', sampleRate: 0.5, exporter: 'console' })).toEqual({
      enabled: false,
      serviceName: 'svc',
      sampleRate: 0.5,
      exporter: 'console',
    });
    expect(() => configureTracing({ sampleRate: -0.1 })).toThrow(RangeError);
    expect(() => configureTracing({ sampleRate: 1.1 })).toThrow(RangeError);
  });

  it('shouldSampleTrace respects enabled, exporter, and sampleRate', () => {
    const config = configureTracing({ sampleRate: 0.5 });
    expect(shouldSampleTrace(config, 0.4)).toBe(true);
    expect(shouldSampleTrace(config, 0.6)).toBe(false);
    expect(shouldSampleTrace({ ...config, enabled: false }, 0.1)).toBe(false);
    expect(shouldSampleTrace({ ...config, exporter: 'noop' }, 0.1)).toBe(false);
  });

  it('injectTraceContext adds a traceparent header', () => {
    const headers = injectTraceContext({ a: 'b' }, { traceId: 't1', spanId: 's1', sampled: true });
    expect(headers).toEqual({ a: 'b', traceparent: '00-t1-s1-01' });
    expect(injectTraceContext({}, { traceId: 't1', spanId: 's1', sampled: false }).traceparent).toBe(
      '00-t1-s1-00',
    );
  });

  it('extractTraceContext parses a valid header and rejects malformed/missing ones', () => {
    expect(extractTraceContext({ traceparent: '00-t1-s1-01' })).toEqual({
      traceId: 't1',
      spanId: 's1',
      sampled: true,
    });
    expect(extractTraceContext({ Traceparent: '00-t2-s2-00' })).toEqual({
      traceId: 't2',
      spanId: 's2',
      sampled: false,
    });
    expect(extractTraceContext({})).toBeNull();
    expect(extractTraceContext({ traceparent: 'malformed' })).toBeNull();
  });
});

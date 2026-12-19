import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DebugLogger } from '../src/debugLogger';

describe('Logging configuration (#906)', () => {
  let logSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    process.env['NODE_ENV'] = 'test';
    delete process.env['SOROWILL_DEBUG'];
    delete process.env['SOROWILL_LOG_LEVEL'];
  });

  afterEach(() => {
    logSpy.mockRestore();
    warnSpy.mockRestore();
    delete process.env['SOROWILL_DEBUG'];
    delete process.env['SOROWILL_LOG_LEVEL'];
    delete process.env['NODE_ENV'];
  });

  it('routes entries to the configured structured output and preserves JSON formatting', () => {
    const logger = new DebugLogger(true);
    logger.logOperationBuild('createWill', 'will-1', { retry: 2 });

    expect(warnSpy).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledTimes(1);
    const output = logSpy.mock.calls[0]![0] as string;
    expect(() => JSON.parse(output)).not.toThrow();
    expect(JSON.parse(output)).toEqual(
      expect.objectContaining({
        level: 'operation-build',
        method: 'createWill',
        willId: 'will-1',
        details: { retry: 2 },
      }),
    );
  });

  it('does not send output to any console method when disabled', () => {
    const logger = new DebugLogger(false);
    logger.logOperationBuild('createWill');
    logger.logError('createWill', undefined, 'failed');

    expect(logSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });
});

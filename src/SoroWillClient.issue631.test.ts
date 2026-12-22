import { describe, it, expect } from 'vitest';
import { SoroWillClient } from './SoroWillClient';

/**
 * Strategy pattern support (#977)
 *
 * Verifies that a strategy can be selected at construction time,
 * switched at runtime, and that algorithm details stay encapsulated
 * behind the strategy interface.
 */
describe('SoroWillClient strategy pattern', () => {
  const strategyA = {
    name: 'strategy-a',
    execute: (input: unknown) => ({ strategy: 'strategy-a', input }),
  };

  const strategyB = {
    name: 'strategy-b',
    execute: (input: unknown) => ({ strategy: 'strategy-b', input }),
  };

  it('selects a strategy at construction time', () => {
    const client = new SoroWillClient({ strategy: strategyA });
    expect(client.getStrategy()).toBe(strategyA);
    expect(client.getStrategy().name).toBe('strategy-a');
  });

  it('switches strategies at runtime', () => {
    const client = new SoroWillClient({ strategy: strategyA });
    expect(client.getStrategy()).toBe(strategyA);

    client.setStrategy(strategyB);
    expect(client.getStrategy()).toBe(strategyB);
    expect(client.getStrategy().name).toBe('strategy-b');
  });

  it('encapsulates algorithm behavior behind the strategy interface', () => {
    const client = new SoroWillClient({ strategy: strategyA });
    const resultA = client.executeStrategy('payload');
    expect(resultA).toEqual({ strategy: 'strategy-a', input: 'payload' });

    client.setStrategy(strategyB);
    const resultB = client.executeStrategy('payload');
    expect(resultB).toEqual({ strategy: 'strategy-b', input: 'payload' });
  });

  it('rejects switching to an invalid strategy', () => {
    const client = new SoroWillClient({ strategy: strategyA });
    expect(() => client.setStrategy(undefined as never)).toThrow();
    expect(client.getStrategy()).toBe(strategyA);
  });
});

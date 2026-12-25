import { describe, expect, it, vi } from 'vitest';
import { StateMachine, StateMachineDefinition } from './stateMachine';

type SdkState = 'idle' | 'connecting' | 'connected' | 'error';
type SdkEvent = 'connect' | 'connected' | 'fail' | 'disconnect' | 'reset';

const definition: StateMachineDefinition<SdkState, SdkEvent> = {
  initialState: 'idle',
  states: ['idle', 'connecting', 'connected', 'error'],
  transitions: [
    { from: 'idle', event: 'connect', to: 'connecting' },
    { from: 'connecting', event: 'connected', to: 'connected' },
    { from: 'connecting', event: 'fail', to: 'error' },
    { from: 'connected', event: 'disconnect', to: 'idle' },
    { from: '*', event: 'reset', to: 'idle' },
  ],
};

describe('StateMachine', () => {
  it('starts in the initial state', () => {
    const machine = new StateMachine(definition);
    expect(machine.state).toBe('idle');
  });

  it('throws when initial state is not defined', () => {
    expect(
      () =>
        new StateMachine({
          initialState: 'unknown' as SdkState,
          states: ['idle'],
          transitions: [],
        })
    ).toThrow();
  });

  it('transitions between states on events', () => {
    const machine = new StateMachine(definition);
    expect(machine.send('connect')).toBe('connecting');
    expect(machine.send('connected')).toBe('connected');
    expect(machine.send('disconnect')).toBe('idle');
  });

  it('supports wildcard transitions from any state', () => {
    const machine = new StateMachine(definition);
    machine.send('connect');
    machine.send('connected');
    expect(machine.send('reset')).toBe('idle');
  });

  it('reports whether an event can be handled', () => {
    const machine = new StateMachine(definition);
    expect(machine.can('connect')).toBe(true);
    expect(machine.can('disconnect')).toBe(false);
  });

  it('throws on invalid transitions', () => {
    const machine = new StateMachine(definition);
    expect(() => machine.send('disconnect')).toThrow();
  });

  it('notifies listeners on state changes', () => {
    const machine = new StateMachine(definition);
    const listener = vi.fn();
    const unsubscribe = machine.onChange(listener);

    machine.send('connect');
    expect(listener).toHaveBeenCalledWith({ from: 'idle', event: 'connect', to: 'connecting' });

    unsubscribe();
    machine.send('connected');
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

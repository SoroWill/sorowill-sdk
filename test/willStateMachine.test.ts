import { describe, it, expect } from 'vitest';
import {
  WILL_STATES,
  WILL_STATE_TRANSITIONS,
  isWillState,
  isTerminalWillState,
  getValidNextStates,
  canTransitionWill,
  assertValidWillTransition,
} from '../src/willStateMachine';
import { InvalidWillStateTransitionError } from '../src/errors';
import { WillStatus } from '../src/types';

describe('isWillState', () => {
  it('accepts every known WillStatus', () => {
    for (const state of WILL_STATES) {
      expect(isWillState(state)).toBe(true);
    }
  });

  it('rejects unknown strings and non-strings', () => {
    expect(isWillState('Bogus')).toBe(false);
    expect(isWillState(123)).toBe(false);
    expect(isWillState(undefined)).toBe(false);
  });
});

describe('isTerminalWillState', () => {
  it('identifies Released, Cancelled, and Settled as terminal', () => {
    expect(isTerminalWillState(WillStatus.Released)).toBe(false);
    expect(isTerminalWillState(WillStatus.Cancelled)).toBe(false);
    expect(isTerminalWillState(WillStatus.Settled)).toBe(true);
  });

  it('identifies non-terminal states', () => {
    expect(isTerminalWillState(WillStatus.PendingConfirmation)).toBe(false);
    expect(isTerminalWillState(WillStatus.Active)).toBe(false);
    expect(isTerminalWillState(WillStatus.Suspended)).toBe(false);
    expect(isTerminalWillState(WillStatus.Triggered)).toBe(false);
  });
});

describe('getValidNextStates', () => {
  it('returns the transition table entry for each state', () => {
    for (const state of WILL_STATES) {
      expect(getValidNextStates(state)).toBe(WILL_STATE_TRANSITIONS[state]);
    }
  });
});

describe('canTransitionWill', () => {
  it('allows every documented transition', () => {
    for (const from of WILL_STATES) {
      for (const to of WILL_STATE_TRANSITIONS[from]) {
        expect(canTransitionWill(from, to)).toBe(true);
      }
    }
  });

  it('rejects a transition not listed for the source state', () => {
    expect(canTransitionWill(WillStatus.Settled, WillStatus.Active)).toBe(false);
    expect(canTransitionWill(WillStatus.PendingConfirmation, WillStatus.Triggered)).toBe(false);
  });

  it('rejects an unknown from/to state', () => {
    expect(canTransitionWill('Bogus' as WillStatus, WillStatus.Active)).toBe(false);
    expect(canTransitionWill(WillStatus.Active, 'Bogus' as WillStatus)).toBe(false);
  });
});

describe('assertValidWillTransition', () => {
  it('does not throw for a valid transition', () => {
    expect(() => assertValidWillTransition(WillStatus.Active, WillStatus.Triggered)).not.toThrow();
  });

  it('throws InvalidWillStateTransitionError for an invalid transition', () => {
    expect(() => assertValidWillTransition(WillStatus.Settled, WillStatus.Active)).toThrow(
      InvalidWillStateTransitionError,
    );
  });
});

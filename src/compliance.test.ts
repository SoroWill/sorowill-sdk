import { describe, expect, it } from 'vitest';
import { KycError, KycWorkflow, SanctionsScreen, screenTransaction } from './compliance';

describe('KycWorkflow', () => {
  it('walks the happy path to approved and tracks history', () => {
    const now = 0;
    const kyc = new KycWorkflow('subj', { now: () => now });
    expect(kyc.status).toBe('not_started');
    kyc.submit();
    kyc.startReview();
    kyc.approve('looks good');
    expect(kyc.status).toBe('approved');
    expect(kyc.isApproved).toBe(true);
    expect(kyc.history()).toEqual([
      { status: 'submitted', at: 0 },
      { status: 'in_review', at: 0 },
      { status: 'approved', at: 0, note: 'looks good' },
    ]);
  });

  it('rejects invalid transitions', () => {
    const kyc = new KycWorkflow('subj');
    expect(() => kyc.startReview()).toThrow(KycError);
  });

  it('can be rejected and resubmitted', () => {
    const kyc = new KycWorkflow('subj');
    kyc.submit();
    kyc.reject('missing docs');
    expect(kyc.status).toBe('rejected');
    kyc.submit();
    expect(kyc.status).toBe('submitted');
  });

  it('reports an approval as in_review again once it expires', () => {
    let now = 0;
    const kyc = new KycWorkflow('subj', { validitySeconds: 100, now: () => now });
    kyc.submit();
    kyc.startReview();
    kyc.approve();
    expect(kyc.status).toBe('approved');
    now = 100;
    expect(kyc.status).toBe('in_review');
    expect(kyc.isApproved).toBe(false);
  });
});

describe('screenTransaction', () => {
  const rules = {
    largeAmount: 10_000n,
    maxTransactionsPerWindow: 2,
    velocityWindowSeconds: 3600,
    structuringMarginBps: 500,
    structuringCount: 2,
  };

  it('raises large_amount for a transaction at or above the threshold', () => {
    const tx = { id: 't1', subjectId: 's', amount: 10_000n, at: 1000 };
    const alerts = screenTransaction(tx, [], rules);
    expect(alerts.map((a) => a.rule)).toContain('large_amount');
  });

  it('raises velocity when too many transactions occur within the window', () => {
    const history = [
      { id: 'h1', subjectId: 's', amount: 1n, at: 900 },
      { id: 'h2', subjectId: 's', amount: 1n, at: 950 },
    ];
    const tx = { id: 't1', subjectId: 's', amount: 1n, at: 1000 };
    const alerts = screenTransaction(tx, history, rules);
    expect(alerts.map((a) => a.rule)).toContain('velocity');
  });

  it('raises structuring for repeated near-threshold amounts', () => {
    const history = [{ id: 'h1', subjectId: 's', amount: 9_800n, at: 900 }];
    const tx = { id: 't1', subjectId: 's', amount: 9_900n, at: 1000 };
    const alerts = screenTransaction(tx, history, { ...rules, maxTransactionsPerWindow: 99 });
    expect(alerts.map((a) => a.rule)).toContain('structuring');
  });

  it('raises no alerts for an unremarkable transaction', () => {
    const tx = { id: 't1', subjectId: 's', amount: 10n, at: 1000 };
    expect(screenTransaction(tx, [], rules)).toEqual([]);
  });
});

describe('SanctionsScreen', () => {
  it('matches an exact normalized name regardless of accents, case, or word order', () => {
    const screen = new SanctionsScreen([{ id: 'e1', name: 'José García' }]);
    expect(screen.screen('garcia jose')).toEqual([{ entryId: 'e1', matchedName: 'jose garcia', score: 1 }]);
  });

  it('matches aliases and returns nothing below the threshold', () => {
    const screen = new SanctionsScreen([{ id: 'e1', name: 'John Doe', aliases: ['J. Doe'] }], 0.99);
    expect(screen.screen('j doe')).toEqual([{ entryId: 'e1', matchedName: 'j doe', score: 1 }]);
    expect(screen.screen('completely different name')).toEqual([]);
  });

  it('returns no matches for an empty normalized query', () => {
    const screen = new SanctionsScreen([{ id: 'e1', name: 'John Doe' }]);
    expect(screen.screen('!!!')).toEqual([]);
  });

  it('replaceList swaps the sanctions list and sorts matches by score', () => {
    const screen = new SanctionsScreen([{ id: 'e1', name: 'Alice' }], 0.5);
    screen.replaceList([
      { id: 'e2', name: 'Alice' },
      { id: 'e3', name: 'Alicia' },
    ]);
    const matches = screen.screen('alice');
    expect(matches[0]).toEqual({ entryId: 'e2', matchedName: 'alice', score: 1 });
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0]!.score).toBeGreaterThanOrEqual(matches[matches.length - 1]!.score);
  });
});

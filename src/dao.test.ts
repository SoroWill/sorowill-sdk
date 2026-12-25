import { describe, expect, it } from 'vitest';
import { Dao, DaoError } from './dao';

function makeDao(now = { t: 0 }) {
  return new Dao({
    members: { alice: 60n, bob: 30n, carol: 10n },
    quorumBps: 2000,
    approvalBps: 5000,
    votingPeriodSeconds: 100,
    now: () => now.t,
  });
}

describe('Dao', () => {
  it('tracks treasury deposits and total member weight', () => {
    const dao = makeDao();
    expect(dao.totalWeight()).toBe(100n);
    dao.deposit(50n);
    expect(dao.treasury).toBe(50n);
    expect(() => dao.deposit(0n)).toThrow(DaoError);
  });

  it('creates proposals and validates inputs', () => {
    const dao = makeDao();
    const proposal = dao.createProposal('alice', 'Upgrade', 'desc');
    expect(proposal.status).toBe('active');
    expect(dao.getProposal(proposal.id)).toEqual(proposal);
    expect(() => dao.createProposal('stranger', 'x', 'y')).toThrow(DaoError);
    expect(() => dao.createProposal('alice', '  ', 'y')).toThrow(DaoError);
    expect(() => dao.createProposal('alice', 'x', 'y', { recipient: 'r', amount: 0n })).toThrow(DaoError);
    expect(() => dao.getProposal(999)).toThrow(DaoError);
  });

  it('counts votes and rejects double voting, non-members, and closed voting', () => {
    const now = { t: 0 };
    const dao = makeDao(now);
    const proposal = dao.createProposal('alice', 'x', 'y');
    dao.vote(proposal.id, 'alice', 'for');
    dao.vote(proposal.id, 'bob', 'against');
    expect(proposal.tally).toEqual({ for: 60n, against: 30n, abstain: 0n });
    expect(() => dao.vote(proposal.id, 'alice', 'for')).toThrow(DaoError);
    expect(() => dao.vote(proposal.id, 'stranger', 'for')).toThrow(DaoError);

    now.t = 101;
    expect(() => dao.vote(proposal.id, 'carol', 'for')).toThrow(DaoError);
  });

  it('finalize passes a proposal that meets quorum and approval', () => {
    const now = { t: 0 };
    const dao = makeDao(now);
    const proposal = dao.createProposal('alice', 'x', 'y');
    dao.vote(proposal.id, 'alice', 'for');
    expect(() => dao.finalize(proposal.id)).toThrow(DaoError);
    now.t = 100;
    expect(dao.finalize(proposal.id)).toBe('passed');
    expect(dao.finalize(proposal.id)).toBe('passed');
  });

  it('finalize rejects when approval threshold is not met', () => {
    const now = { t: 0 };
    const dao = makeDao(now);
    const proposal = dao.createProposal('alice', 'x', 'y');
    dao.vote(proposal.id, 'alice', 'against');
    dao.vote(proposal.id, 'bob', 'for');
    now.t = 100;
    expect(dao.finalize(proposal.id)).toBe('rejected');
  });

  it('finalize expires a proposal that does not reach quorum', () => {
    const now = { t: 0 };
    const dao = makeDao(now);
    const proposal = dao.createProposal('alice', 'x', 'y');
    dao.vote(proposal.id, 'carol', 'for');
    now.t = 100;
    expect(dao.finalize(proposal.id)).toBe('expired');
  });

  it('execute pays out a passed proposal spend and rejects otherwise', () => {
    const now = { t: 0 };
    const dao = makeDao(now);
    dao.deposit(100n);
    const proposal = dao.createProposal('alice', 'x', 'y', { recipient: 'alice', amount: 40n });
    dao.vote(proposal.id, 'alice', 'for');
    now.t = 100;
    dao.finalize(proposal.id);
    dao.execute(proposal.id);
    expect(dao.treasury).toBe(60n);
    expect(dao.getProposal(proposal.id).status).toBe('executed');
    expect(() => dao.execute(proposal.id)).toThrow(DaoError);
  });

  it('execute throws when the treasury lacks funds', () => {
    const now = { t: 0 };
    const dao = makeDao(now);
    const proposal = dao.createProposal('alice', 'x', 'y', { recipient: 'alice', amount: 40n });
    dao.vote(proposal.id, 'alice', 'for');
    now.t = 100;
    dao.finalize(proposal.id);
    expect(() => dao.execute(proposal.id)).toThrow(DaoError);
  });
});

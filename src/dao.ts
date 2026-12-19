/**
 * DAO governance primitives (#873).
 *
 * An in-process model of the three things the issue lists:
 * - **Voting mechanism**: weighted votes (one vote per member per proposal),
 *   with quorum and approval-threshold rules.
 * - **Proposal system**: create, vote, finalise; proposals move through
 *   `active` -> `passed` / `rejected` / `expired` -> `executed`.
 * - **Treasury management**: deposits, and spending that is only allowed
 *   through a passed proposal.
 *
 * It is a reference model for building UIs and for testing governance rules;
 * binding decisions must still be enforced by the on-chain contract.
 * Time is injected through `now()` so behaviour is deterministic.
 */

export type ProposalStatus = 'active' | 'passed' | 'rejected' | 'expired' | 'executed';
export type VoteChoice = 'for' | 'against' | 'abstain';

export interface SpendAction {
  recipient: string;
  amount: bigint;
}

export interface Proposal {
  id: number;
  title: string;
  description: string;
  proposer: string;
  createdAt: number;
  /** Seconds since epoch after which voting is closed. */
  endsAt: number;
  status: ProposalStatus;
  /** Optional treasury spend executed if the proposal passes. */
  spend?: SpendAction;
  tally: { for: bigint; against: bigint; abstain: bigint };
}

export interface DaoOptions {
  /** Voting weight per member address. */
  members: Record<string, bigint>;
  /** Minimum share of total weight that must vote, in basis points. Default 2000 (20%). */
  quorumBps?: number;
  /** Share of for-vs-against weight needed to pass, in basis points. Default 5000 (>50%). */
  approvalBps?: number;
  /** Voting period in seconds. Default 7 days. */
  votingPeriodSeconds?: number;
  now?: () => number;
}

export class DaoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DaoError';
  }
}

export class Dao {
  private readonly members: Map<string, bigint>;
  private readonly proposals = new Map<number, Proposal>();
  private readonly votes = new Map<number, Map<string, VoteChoice>>();
  private readonly quorumBps: bigint;
  private readonly approvalBps: bigint;
  private readonly votingPeriod: number;
  private readonly now: () => number;
  private nextId = 1;
  private treasuryBalance = 0n;

  constructor(options: DaoOptions) {
    this.members = new Map(Object.entries(options.members));
    this.quorumBps = BigInt(options.quorumBps ?? 2000);
    this.approvalBps = BigInt(options.approvalBps ?? 5000);
    this.votingPeriod = options.votingPeriodSeconds ?? 7 * 24 * 3600;
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000));
  }

  get treasury(): bigint {
    return this.treasuryBalance;
  }

  totalWeight(): bigint {
    let total = 0n;
    for (const w of this.members.values()) total += w;
    return total;
  }

  deposit(amount: bigint): void {
    if (amount <= 0n) throw new DaoError('Deposit must be positive');
    this.treasuryBalance += amount;
  }

  createProposal(proposer: string, title: string, description: string, spend?: SpendAction): Proposal {
    if (!this.members.has(proposer)) throw new DaoError('Only members can create proposals');
    if (!title.trim()) throw new DaoError('Title is required');
    if (spend && spend.amount <= 0n) throw new DaoError('Spend amount must be positive');
    const createdAt = this.now();
    const proposal: Proposal = {
      id: this.nextId++,
      title,
      description,
      proposer,
      createdAt,
      endsAt: createdAt + this.votingPeriod,
      status: 'active',
      tally: { for: 0n, against: 0n, abstain: 0n },
    };
    if (spend) proposal.spend = { ...spend };
    this.proposals.set(proposal.id, proposal);
    this.votes.set(proposal.id, new Map());
    return proposal;
  }

  getProposal(id: number): Proposal {
    const proposal = this.proposals.get(id);
    if (!proposal) throw new DaoError(`Unknown proposal: ${id}`);
    return proposal;
  }

  vote(id: number, voter: string, choice: VoteChoice): void {
    const proposal = this.getProposal(id);
    const weight = this.members.get(voter);
    if (weight === undefined) throw new DaoError('Only members can vote');
    if (proposal.status !== 'active' || this.now() >= proposal.endsAt) throw new DaoError('Voting is closed');
    const cast = this.votes.get(id) as Map<string, VoteChoice>;
    if (cast.has(voter)) throw new DaoError('Member has already voted');
    cast.set(voter, choice);
    proposal.tally[choice] += weight;
  }

  /** Closes voting once the period has ended and sets the final status. */
  finalize(id: number): ProposalStatus {
    const proposal = this.getProposal(id);
    if (proposal.status !== 'active') return proposal.status;
    if (this.now() < proposal.endsAt) throw new DaoError('Voting period has not ended');
    const { for: yes, against, abstain } = proposal.tally;
    const turnout = yes + against + abstain;
    const quorumMet = turnout * 10_000n >= this.totalWeight() * this.quorumBps;
    const decisive = yes + against;
    const approved = decisive > 0n && yes * 10_000n > decisive * this.approvalBps;
    proposal.status = quorumMet ? (approved ? 'passed' : 'rejected') : 'expired';
    return proposal.status;
  }

  /** Executes a passed proposal; pays out its treasury spend if it has one. */
  execute(id: number): void {
    const proposal = this.getProposal(id);
    if (proposal.status !== 'passed') throw new DaoError('Only passed proposals can be executed');
    if (proposal.spend) {
      if (proposal.spend.amount > this.treasuryBalance) throw new DaoError('Insufficient treasury funds');
      this.treasuryBalance -= proposal.spend.amount;
    }
    proposal.status = 'executed';
  }
}

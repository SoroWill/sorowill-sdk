/**
 * AML/KYC compliance tools (#876).
 *
 * - **KYC workflow**: {@link KycWorkflow} is a state machine for a customer
 *   verification case (`not_started` -> `submitted` -> `in_review` ->
 *   `approved` / `rejected`; approvals expire).
 * - **AML checks**: {@link screenTransaction} evaluates a transaction against
 *   configurable rules (large amount, velocity, structuring near the
 *   threshold) and returns the alerts raised.
 * - **Sanctions screening**: {@link SanctionsScreen} matches names against a
 *   list the caller supplies. No list is bundled: sanctions lists change and
 *   must come from an authoritative, current source.
 *
 * These are decision-support helpers. Thresholds are configuration, not legal
 * advice, and the checks do not replace a compliance programme.
 */

export type KycStatus = 'not_started' | 'submitted' | 'in_review' | 'approved' | 'rejected';

export class KycError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KycError';
  }
}

const KYC_TRANSITIONS: Record<KycStatus, readonly KycStatus[]> = {
  not_started: ['submitted'],
  submitted: ['in_review', 'rejected'],
  in_review: ['approved', 'rejected'],
  approved: ['in_review'],
  rejected: ['submitted'],
};

export interface KycEvent {
  status: KycStatus;
  at: number;
  note?: string;
}

export class KycWorkflow {
  private current: KycStatus = 'not_started';
  private approvedAt: number | undefined;
  private readonly log: KycEvent[] = [];

  constructor(
    readonly subjectId: string,
    private readonly options: { validitySeconds?: number; now?: () => number } = {},
  ) {}

  private now(): number {
    return this.options.now?.() ?? Math.floor(Date.now() / 1000);
  }

  /** Current status; an approval older than `validitySeconds` reports as `in_review` (re-verification needed). */
  get status(): KycStatus {
    const validity = this.options.validitySeconds;
    if (this.current === 'approved' && validity !== undefined && this.approvedAt !== undefined && this.now() - this.approvedAt >= validity) {
      return 'in_review';
    }
    return this.current;
  }

  get isApproved(): boolean {
    return this.status === 'approved';
  }

  history(): readonly KycEvent[] {
    return this.log;
  }

  transition(to: KycStatus, note?: string): void {
    const from = this.status;
    if (!KYC_TRANSITIONS[from].includes(to)) throw new KycError(`Cannot move KYC from ${from} to ${to}`);
    this.current = to;
    const at = this.now();
    if (to === 'approved') this.approvedAt = at;
    this.log.push(note === undefined ? { status: to, at } : { status: to, at, note });
  }

  submit(): void { this.transition('submitted'); }
  startReview(): void { this.transition('in_review'); }
  approve(note?: string): void { this.transition('approved', note); }
  reject(note?: string): void { this.transition('rejected', note); }
}

// --- AML ----------------------------------------------------------------------

export interface AmlTransaction {
  id: string;
  /** Customer or account identifier. */
  subjectId: string;
  /** Smallest-unit amount, normalised to one reporting currency by the caller. */
  amount: bigint;
  /** Unix seconds. */
  at: number;
}

export interface AmlRules {
  /** Amounts at or above this raise `large_amount`. */
  largeAmount: bigint;
  /** More than this many transactions within `velocityWindowSeconds` raise `velocity`. */
  maxTransactionsPerWindow: number;
  velocityWindowSeconds: number;
  /** Amounts within `structuringMarginBps` below `largeAmount`, repeated, raise `structuring`. */
  structuringMarginBps: number;
  /** How many near-threshold transactions in the window raise `structuring`. */
  structuringCount: number;
}

export interface AmlAlert {
  rule: 'large_amount' | 'velocity' | 'structuring';
  transactionId: string;
  detail: string;
}

/**
 * Checks `tx` against `history` (the subject's earlier transactions). `history`
 * may include `tx` itself; it is ignored by ID.
 */
export function screenTransaction(tx: AmlTransaction, history: readonly AmlTransaction[], rules: AmlRules): AmlAlert[] {
  const alerts: AmlAlert[] = [];
  if (tx.amount >= rules.largeAmount) {
    alerts.push({ rule: 'large_amount', transactionId: tx.id, detail: 'amount is at or above the reporting threshold' });
  }
  const windowStart = tx.at - rules.velocityWindowSeconds;
  const recent = history.filter((h) => h.id !== tx.id && h.subjectId === tx.subjectId && h.at >= windowStart && h.at <= tx.at);
  if (recent.length + 1 > rules.maxTransactionsPerWindow) {
    alerts.push({ rule: 'velocity', transactionId: tx.id, detail: `${recent.length + 1} transactions within the velocity window` });
  }
  const floor = rules.largeAmount - (rules.largeAmount * BigInt(rules.structuringMarginBps)) / 10_000n;
  const nearThreshold = (a: bigint): boolean => a >= floor && a < rules.largeAmount;
  if (nearThreshold(tx.amount) && recent.filter((h) => nearThreshold(h.amount)).length + 1 >= rules.structuringCount) {
    alerts.push({ rule: 'structuring', transactionId: tx.id, detail: 'repeated amounts just below the reporting threshold' });
  }
  return alerts;
}

// --- Sanctions ----------------------------------------------------------------

export interface SanctionsEntry {
  id: string;
  name: string;
  aliases?: string[];
}

export interface SanctionsMatch {
  entryId: string;
  matchedName: string;
  /** 1 for an exact normalised match, lower for fuzzy matches. */
  score: number;
}

function normalizeName(name: string): string {
  return name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

function levenshtein(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0] as number;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = row[j] as number;
      row[j] = Math.min(temp + 1, (row[j - 1] as number) + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = temp;
    }
  }
  return row[b.length] as number;
}

export class SanctionsScreen {
  private entries: Array<{ id: string; names: string[] }> = [];

  /** @param threshold Minimum score (0..1) to report. Default 0.85. */
  constructor(
    list: readonly SanctionsEntry[],
    private readonly threshold = 0.85,
  ) {
    this.replaceList(list);
  }

  /** Swaps in a fresh list (lists must be refreshed from the authoritative source regularly). */
  replaceList(list: readonly SanctionsEntry[]): void {
    this.entries = list.map((e) => ({ id: e.id, names: [e.name, ...(e.aliases ?? [])].map(normalizeName) }));
  }

  /** Returns matches for `name`, best first. Word order is ignored. */
  screen(name: string): SanctionsMatch[] {
    const sortWords = (s: string): string => s.split(' ').sort().join(' ');
    const query = sortWords(normalizeName(name));
    if (!query) return [];
    const matches: SanctionsMatch[] = [];
    for (const entry of this.entries) {
      let best = 0;
      let bestName = '';
      for (const candidate of entry.names) {
        const c = sortWords(candidate);
        const score = c === query ? 1 : 1 - levenshtein(c, query) / Math.max(c.length, query.length);
        if (score > best) {
          best = score;
          bestName = candidate;
        }
      }
      if (best >= this.threshold) matches.push({ entryId: entry.id, matchedName: bestName, score: best });
    }
    return matches.sort((a, b) => b.score - a.score);
  }
}

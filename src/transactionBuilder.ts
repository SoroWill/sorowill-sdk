/**
 * Fluent builder for complex, multi-operation SoroWill transactions (#843).
 *
 * The builder only collects and validates a description of the transaction
 * (a {@link TransactionPlan}); turning the plan into XDR and signing it stays
 * with `SoroWillClient`. This keeps the builder free of network access and
 * easy to reuse.
 */

export interface PlannedOperation {
  /** Soroban contract ID (`C...`) the operation targets. */
  contractId: string;
  /** Contract method to invoke. */
  method: string;
  /** Arguments for the method, in call order. */
  args: unknown[];
}

export type PlanMemo =
  | { type: 'text'; value: string }
  | { type: 'id'; value: string }
  | { type: 'hash'; value: string };

export interface TransactionPlan {
  source: string;
  operations: PlannedOperation[];
  /** Fee in stroops. */
  fee: number;
  /** Seconds the transaction stays valid for. */
  timeoutSeconds: number;
  memo?: PlanMemo;
}

export class TransactionBuilderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransactionBuilderError';
  }
}

export const DEFAULT_BUILDER_FEE = 100;
export const DEFAULT_BUILDER_TIMEOUT_SECONDS = 300;
/** Stellar limits a transaction to 100 operations. */
export const MAX_BUILDER_OPERATIONS = 100;

const CONTRACT_ID = /^C[A-Z2-7]{55}$/;
const ACCOUNT_ID = /^G[A-Z2-7]{55}$/;

export class TransactionPlanBuilder {
  private sourceAccount: string | undefined;
  private ops: PlannedOperation[] = [];
  private feeStroops = DEFAULT_BUILDER_FEE;
  private timeout = DEFAULT_BUILDER_TIMEOUT_SECONDS;
  private memoValue: PlanMemo | undefined;

  /** Account that pays for and sequences the transaction (`G...`). */
  source(account: string): this {
    this.sourceAccount = account;
    return this;
  }

  /** Appends a contract invocation. */
  invoke(contractId: string, method: string, ...args: unknown[]): this {
    this.ops.push({ contractId, method, args });
    return this;
  }

  /** Per-transaction fee in stroops. */
  fee(stroops: number): this {
    this.feeStroops = stroops;
    return this;
  }

  timeoutSecs(seconds: number): this {
    this.timeout = seconds;
    return this;
  }

  memoText(value: string): this {
    this.memoValue = { type: 'text', value };
    return this;
  }

  memoId(value: string): this {
    this.memoValue = { type: 'id', value };
    return this;
  }

  memoHash(hexValue: string): this {
    this.memoValue = { type: 'hash', value: hexValue };
    return this;
  }

  /** Returns every problem with the current state; empty when valid. */
  validate(): string[] {
    const problems: string[] = [];
    if (!this.sourceAccount || !ACCOUNT_ID.test(this.sourceAccount)) {
      problems.push('source must be a valid Stellar account ID (G...)');
    }
    if (this.ops.length === 0) problems.push('at least one operation is required');
    if (this.ops.length > MAX_BUILDER_OPERATIONS) {
      problems.push(`a transaction holds at most ${MAX_BUILDER_OPERATIONS} operations`);
    }
    this.ops.forEach((op, i) => {
      if (!CONTRACT_ID.test(op.contractId)) {
        problems.push(`operation ${i}: contractId must be a valid contract ID (C...)`);
      }
      if (!op.method) problems.push(`operation ${i}: method is required`);
    });
    if (!Number.isInteger(this.feeStroops) || this.feeStroops < DEFAULT_BUILDER_FEE) {
      problems.push(`fee must be an integer of at least ${DEFAULT_BUILDER_FEE} stroops`);
    }
    if (!Number.isInteger(this.timeout) || this.timeout <= 0) {
      problems.push('timeout must be a positive whole number of seconds');
    }
    const memo = this.memoValue;
    if (memo?.type === 'text' && new TextEncoder().encode(memo.value).length > 28) {
      problems.push('text memo must be at most 28 bytes');
    }
    if (memo?.type === 'id' && !/^\d{1,20}$/.test(memo.value)) {
      problems.push('id memo must be an unsigned integer string');
    }
    if (memo?.type === 'hash' && !/^[0-9a-fA-F]{64}$/.test(memo.value)) {
      problems.push('hash memo must be 32 bytes of hex');
    }
    return problems;
  }

  /** Validates and returns an immutable plan. Throws {@link TransactionBuilderError}. */
  build(): TransactionPlan {
    const problems = this.validate();
    if (problems.length > 0) {
      throw new TransactionBuilderError(`Invalid transaction: ${problems.join('; ')}`);
    }
    const plan: TransactionPlan = {
      source: this.sourceAccount as string,
      operations: this.ops.map((op) => ({ ...op, args: [...op.args] })),
      fee: this.feeStroops,
      timeoutSeconds: this.timeout,
    };
    if (this.memoValue) plan.memo = { ...this.memoValue };
    return Object.freeze(plan);
  }
}

/** Starts a new fluent builder. */
export function transactionBuilder(): TransactionPlanBuilder {
  return new TransactionPlanBuilder();
}

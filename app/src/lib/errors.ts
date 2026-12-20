// Contract error codes → plain language, and friendly messages for network / Friendbot / balance errors.
import { BackupError } from "./backup.ts";

export interface CodeInfo {
  readonly code: number;
  readonly title: string;
  readonly detail: string;
}

export const CONTRACT_ERRORS: Record<number, CodeInfo> = {
  3221: { code: 3221, title: "Spending limit exceeded", detail: "The amount is more than the budget left in the current window (OpenZeppelin spending limit policy)." },
  15: { code: 15, title: "Recipient not on the allowlist", detail: "The agent may only pay the recipients the owner listed (Halyard allowlist policy)." },
  13: { code: 13, title: "Muxed or invalid recipient", detail: "Muxed M / W addresses are refused so the allowlist cannot be bypassed (Halyard allowlist policy)." },
  3000: { code: 3000, title: "No such rule: agent revoked", detail: "The agent's rule no longer exists on the account (OpenZeppelin smart account)." },
  3223: { code: 3223, title: "Not allowed by the spending limit policy", detail: "The spending limit policy refused this call." },
  3002: { code: 3002, title: "Unvalidated context", detail: "No rule of the account authorizes this call." },
};

export interface PaymentContext {
  /** The recipient is not on the rule's allowlist (or the rule is gone). */
  readonly notListed: boolean;
  /** The amount is above the remaining budget. */
  readonly overLimit: boolean;
  /** The agent rule's valid_until ledger has passed. */
  readonly expired?: boolean;
}

export const RULE_EXPIRED: CodeInfo = {
  code: 3002,
  title: "Agent rule expired",
  detail: "The rule's valid_until ledger has passed, so the OpenZeppelin smart account no longer accepts it (UnvalidatedContext).",
};

/**
 * Human-readable reason for a rejected agent payment. When both policies would refuse the payment,
 * which one reports first depends on policy order, so the message names both.
 */
export function describeRejection(codes: readonly number[], ctx?: PaymentContext): CodeInfo {
  const policyCode = codes.find((c) => c === 3221 || c === 15);
  if (policyCode !== undefined && ctx?.notListed && ctx.overLimit) {
    return {
      code: policyCode,
      title: "Rejected by a policy (limit or allowlist)",
      detail: `Both the spending limit and the allowlist refuse this payment; the first policy to run reported ${policyCode} (${CONTRACT_ERRORS[policyCode].title.toLowerCase()}).`,
    };
  }
  if (ctx?.expired && codes.includes(3002)) return RULE_EXPIRED;
  for (const c of [3000, 13, 15, 3221, 3223, 3002]) {
    if (codes.includes(c)) return CONTRACT_ERRORS[c];
  }
  if (codes.length) return { code: codes[0], title: `Contract error ${codes[0]}`, detail: "The account rejected the call." };
  return { code: 0, title: "Rejected", detail: "The transaction failed without a contract error code." };
}

/** Turns any thrown error into a sentence a user can act on. */
export function humanError(e: unknown): string {
  if (e instanceof BackupError) return e.message;
  const msg = e instanceof Error ? e.message : String(e);
  if (/friendbot/i.test(msg)) {
    if (/429|rate|too many/i.test(msg)) return "Friendbot (the testnet faucet) is rate-limiting requests. Wait a minute and try again.";
    return `Friendbot (the testnet faucet) did not fund the account. Try again in a minute. (${trim(msg)})`;
  }
  if (/failed to fetch|networkerror|network error|load failed|ECONNREFUSED|ENOTFOUND|timeout|fetch failed/i.test(msg)) {
    return "The Stellar testnet RPC cannot be reached. Check your connection; the testnet may also be down or being reset.";
  }
  if (/txInsufficientBalance|insufficient|underfunded|Contract, #10\)/i.test(msg)) {
    return "Not enough XLM for this transaction and its fee (an account keeps a 1 XLM minimum reserve).";
  }
  if (/txBadSeq/i.test(msg)) return "Sequence number clash with another transaction from the same account. Try again.";
  return trim(msg);
}

function trim(s: string): string {
  const first = s.split("\n")[0];
  return first.length > 300 ? `${first.slice(0, 300)}…` : first;
}

// Contract error codes → plain language, and friendly messages for network / Friendbot / balance errors.
import type { RefusalSource } from "../../../packages/client/src/refusals.ts";
import { errorText } from "../../../packages/client/src/tx.ts";
import { BackupError } from "./backup.ts";

export interface CodeInfo {
  readonly code: number;
  readonly title: string;
  readonly detail: string;
}

export const CONTRACT_ERRORS: Record<number, CodeInfo> = {
  3221: { code: 3221, title: "Spending limit exceeded", detail: "The amount is more than the budget left in the current window (OpenZeppelin spending limit policy)." },
  111: { code: 111, title: "Above the per-payment cap", detail: "A single payment may not be larger than the cap the owner set on the rule (Halyard max-payment policy)." },
  110: { code: 110, title: "Invalid amount", detail: "The max-payment policy accepts only positive amounts (Halyard max-payment policy)." },
  15: { code: 15, title: "Recipient not on the allowlist", detail: "The agent may only pay the recipients the owner listed (Halyard allowlist policy)." },
  13: { code: 13, title: "Muxed or invalid recipient", detail: "Muxed M / W addresses are refused so the allowlist cannot be bypassed (Halyard allowlist policy)." },
  3000: { code: 3000, title: "No such rule: agent revoked", detail: "The agent's rule no longer exists on the account (OpenZeppelin smart account)." },
  3223: { code: 3223, title: "Not allowed by the spending limit policy", detail: "The spending limit policy refused this call." },
  3002: { code: 3002, title: "Unvalidated context", detail: "No rule of the account authorizes this call." },
};

/** The token contract's own codes. They overlap with the policies' numbers (13 is also the allowlist's). */
const TOKEN_ERRORS: Record<number, CodeInfo> = {
  10: { code: 10, title: "The vault's balance is too low", detail: "The vault does not hold enough of this token for the payment (error of the token contract, not of a policy)." },
  13: { code: 13, title: "The recipient has no trustline", detail: "The recipient must add a trustline for this token first (error of the token contract, not of a policy)." },
};

export interface PaymentContext {
  /** The recipient is not on the rule's allowlist (or the rule is gone). */
  readonly notListed: boolean;
  /** The amount is above the remaining budget. */
  readonly overLimit: boolean;
  /** The agent rule's valid_until ledger has passed. */
  readonly expired?: boolean;
  /** The amount is above the rule's per-payment cap (max-payment policy). */
  readonly overMax?: boolean;
}

const POLICY_NAMES: Record<number, string> = { 3221: "limit", 15: "allowlist", 111: "per-payment cap" };

export const RULE_EXPIRED: CodeInfo = {
  code: 3002,
  title: "Agent rule expired",
  detail: "The rule's valid_until ledger has passed, so the OpenZeppelin smart account no longer accepts it (UnvalidatedContext).",
};

/**
 * Human-readable reason for a rejected agent payment. When more than one policy would refuse the payment,
 * which one reports first depends on policy order, so the message names all of them. `source` is the contract that
 * raised the first code (`explainRefusal`): a token error is described as the token's.
 */
export function describeRejection(codes: readonly number[], ctx?: PaymentContext, source?: RefusalSource): CodeInfo {
  if (source === "token" && codes.length) {
    return TOKEN_ERRORS[codes[0]] ?? { code: codes[0], title: `Token error ${codes[0]}`, detail: "The token contract refused the transfer." };
  }
  const policyCode = codes.find((c) => c === 3221 || c === 15 || c === 111);
  const refusing = [ctx?.overLimit && 3221, ctx?.notListed && 15, ctx?.overMax && 111].filter((c): c is number => typeof c === "number");
  if (policyCode !== undefined && refusing.length > 1) {
    const names = refusing.map((c) => POLICY_NAMES[c]);
    const list = names.length === 2 ? `${names[0]} or ${names[1]}` : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
    const p = refusing.map((c) => (c === 3221 ? "the spending limit" : c === 15 ? "the allowlist" : "the per-payment cap"));
    const who = p.length === 2 ? `Both ${p[0]} and ${p[1]} refuse` : `${p[0][0].toUpperCase()}${p[0].slice(1)}, ${p[1]} and ${p[2]} all refuse`;
    return {
      code: policyCode,
      title: `Rejected by a policy (${list})`,
      detail: `${who} this payment; the first policy to run reported ${policyCode} (${CONTRACT_ERRORS[policyCode].title.toLowerCase()}).`,
    };
  }
  if (ctx?.expired && codes.includes(3002)) return RULE_EXPIRED;
  for (const c of [3000, 13, 15, 111, 110, 3221, 3223, 3002]) {
    if (codes.includes(c)) return CONTRACT_ERRORS[c];
  }
  if (codes.length) return { code: codes[0], title: `Contract error ${codes[0]}`, detail: "The account rejected the call." };
  return { code: 0, title: "Rejected", detail: "The transaction failed without a contract error code." };
}

/** The network did not take the transaction because of its fee or load. */
export const NETWORK_BUSY = "The test network is busy and did not take the transaction at this fee. Try again in a minute.";

/** The payment was sent, but its result is not known yet: neither paid nor refused. */
export const NO_ANSWER: CodeInfo = {
  code: 0,
  title: "No answer yet",
  detail: "The payment was sent, but the network did not confirm it in time. It can still go through for a few minutes: open the transaction before you pay again.",
};

/** The network did not take the payment (`txResult`), so there is no decision of the vault. */
export function notSent(txResult: string): CodeInfo {
  const why = humanError(txResult);
  return { code: 0, title: "Not sent", detail: `${why === txResult ? `The network did not accept the transaction (${txResult}).` : why} It never reached the vault, and no money moved.` };
}

/** Turns any thrown error into a sentence a user can act on. */
export function humanError(e: unknown): string {
  if (e instanceof BackupError) return e.message;
  const msg = errorText(e);
  if (/friendbot/i.test(msg)) {
    if (/429|rate|too many/i.test(msg)) return "Friendbot (the testnet faucet) is rate-limiting requests. Wait a minute and try again.";
    return `Friendbot (the testnet faucet) did not fund the account. Try again in a minute. (${trim(msg)})`;
  }
  if (/failed to fetch|networkerror|network error|load failed|ECONNREFUSED|ENOTFOUND|timeout|fetch failed/i.test(msg)) {
    return "The Stellar testnet RPC cannot be reached. Check your connection; the testnet may also be down or being reset.";
  }
  if (/txInsufficientFee|TRY_AGAIN_LATER/.test(msg)) return NETWORK_BUSY;
  if (/\bNOT_FOUND\b/.test(msg)) return "The test network did not confirm this step in time. It may be busy; try again in a minute.";
  if (/txInsufficientBalance|insufficient|underfunded|Contract, #10\)/i.test(msg)) {
    return "Not enough XLM for this transaction and its fee (an account keeps a 1 XLM minimum reserve).";
  }
  if (/txBadSeq/i.test(msg)) return "Sequence number clash with another transaction from the same account. Try again.";
  if (/exceeds the maximum uint32/.test(msg)) return "Testnet's storage price is so high right now that this step would cost more than a Stellar transaction may pay (about 429 test XLM). Nothing was sent. Please try again later.";
  if (/^RPC error/.test(msg)) return `The Stellar testnet RPC answered with an error. Try again in a moment. (${trim(msg)})`;
  return trim(msg);
}

function trim(s: string): string {
  const first = s.split("\n")[0];
  return first.length > 300 ? `${first.slice(0, 300)}…` : first;
}

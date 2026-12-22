// Which contract refused an agent payment, and why. Error numbers overlap between contracts (the token's 13 is "no
// trustline", the allowlist's 13 is "muxed recipient"), so a code means something only together with the contract that
// raised it.
import type { HalyardContracts } from "./halyard.ts";
import type { ContractError } from "./tx.ts";

export type RefusalSource = "allowlist" | "spending limit" | "per-payment cap" | "vault" | "token" | "unknown";

export interface Refusal {
  readonly source: RefusalSource;
  readonly code: number | null;
  /** Name of the contract error, e.g. "RecipientNotAllowed", or null if it is not a known one. */
  readonly name: string | null;
  readonly reason: string;
}

type Known = Record<number, readonly [name: string, reason: string]>;

const KNOWN: Record<Exclude<RefusalSource, "unknown">, Known> = {
  allowlist: {
    13: ["MuxedOrInvalidRecipient", "muxed (M / W) recipient addresses are refused"],
    15: ["RecipientNotAllowed", "the recipient is not on the list of addresses the owner allowed"],
  },
  "spending limit": {
    3221: ["SpendingLimitExceeded", "the amount is more than what is left of the budget in the current time window"],
    3223: ["NotAllowed", "the spending limit policy does not allow this call"],
    3224: ["HistoryCapacityExceeded", "too many payments in the current time window"],
  },
  "per-payment cap": {
    110: ["InvalidAmount", "the amount must be more than 0"],
    111: ["MaxPaymentExceeded", "the amount is more than the owner allows for a single payment"],
  },
  vault: {
    3000: ["ContextRuleNotFound", "the agent's rule no longer exists: the owner revoked it"],
    3002: ["UnvalidatedContext", "no active rule allows this agent to make this call (wrong token, or the rule expired)"],
  },
  token: {
    10: ["BalanceError", "the vault does not hold enough of this token"],
    13: ["TrustlineMissingError", "the recipient has no trustline for this token"],
  },
};

/**
 * Explains the first contract error of a refused payment by the contract that raised it. `codes` is the fallback when
 * the RPC returned only error text: the code is reported, without guessing whose it is.
 */
export function explainRefusal(errors: readonly ContractError[], contracts: HalyardContracts, token = contracts.token, codes: readonly number[] = []): Refusal {
  const first = errors[0];
  if (!first) return { source: "unknown", code: codes[0] ?? null, name: null, reason: "the network refused the call and did not say which contract did" };
  const sources: [string | undefined, Exclude<RefusalSource, "unknown">][] = [
    [contracts.allowlistPolicy, "allowlist"],
    [contracts.spendingLimitPolicy, "spending limit"],
    [contracts.maxPaymentPolicy, "per-payment cap"],
    [contracts.account, "vault"],
    [token, "token"],
  ];
  const source = sources.find(([id]) => id !== undefined && id === first.contract)?.[1] ?? "unknown";
  const known = source === "unknown" ? undefined : KNOWN[source][first.code];
  return { source, code: first.code, name: known?.[0] ?? null, reason: known?.[1] ?? "no description for this contract error" };
}

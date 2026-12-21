// The optional "Max per payment" field of the panel's agent rule form (max-payment policy).
import { xlm } from "../../../packages/client/src/index.ts";

/** Blank = no cap (null); otherwise the cap in stroops. Throws a RangeError for anything else. */
export function parseMaxPerPayment(text: string): bigint | null {
  const t = text.trim();
  if (t === "") return null;
  try {
    return xlm(t);
  } catch {
    throw new RangeError("enter a positive XLM amount with at most 7 decimals, or leave it blank");
  }
}

/**
 * A warning when the cap cannot bind: a single payment is already limited by the budget per window, so a cap above
 * it never refuses anything the spending limit would allow. null when there is nothing to warn about.
 */
export function maxPerPaymentWarning(limit: bigint | null, cap: bigint | null): string | null {
  if (limit === null || cap === null) return null;
  if (cap > limit) return "The cap is larger than the budget per window, so it never applies: no single payment can exceed the budget anyway. Lower it, or leave the field blank.";
  return null;
}

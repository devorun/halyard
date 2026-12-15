// Recipient checks for the agent rule. The allowlist policy stores plain G (account) and
// C (contract) addresses; muxed M and W addresses are rejected on-chain with error 13, and the
// panel refuses them before anything is signed.
import { StrKey } from "@stellar/stellar-sdk";

export const MAX_RECIPIENTS = 20;

export type AddressKind = "account" | "contract" | "muxed-account" | "muxed-contract" | "invalid";

export function addressKind(a: string): AddressKind {
  const s = a.trim();
  if (StrKey.isValidEd25519PublicKey(s)) return "account";
  if (StrKey.isValidContract(s)) return "contract";
  if (StrKey.isValidMed25519PublicKey(s)) return "muxed-account";
  if (StrKey.isValidMuxedContract(s)) return "muxed-contract";
  return "invalid";
}

/** Any address the SAC accepts as `to` (G, C, M or W), for free-form agent payments. */
export function isTransferRecipient(a: string): boolean {
  return addressKind(a) !== "invalid";
}

export interface RecipientCheck {
  readonly recipients: string[];
  readonly errors: string[];
}

/** Parses the allowlist textarea: one address per line or comma-separated. */
export function parseRecipients(text: string): RecipientCheck {
  const items = text
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const recipients: string[] = [];
  const errors: string[] = [];
  for (const a of items) {
    const kind = addressKind(a);
    const short = `${a.slice(0, 6)}…${a.slice(-4)}`;
    if (kind === "muxed-account" || kind === "muxed-contract") {
      errors.push(`${short}: muxed ${kind === "muxed-account" ? "M" : "W"} addresses are not allowed; use the base G or C address`);
    } else if (kind === "invalid") {
      errors.push(`${short}: not a valid G or C address`);
    } else if (recipients.includes(a)) {
      errors.push(`${short}: listed twice`);
    } else {
      recipients.push(a);
    }
  }
  if (recipients.length === 0 && errors.length === 0) errors.push("add at least one recipient");
  if (recipients.length > MAX_RECIPIENTS) errors.push(`at most ${MAX_RECIPIENTS} recipients (got ${recipients.length})`);
  return { recipients, errors };
}

export const shortAddress = (a: string) => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-6)}` : a);

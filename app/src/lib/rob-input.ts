// Input checks of the "Try to rob this vault" form. Pure: nothing here stores, logs or sends what was typed.
import { StrKey } from "@stellar/stellar-sdk";
import { formatXlm, xlm } from "../../../packages/client/src/index.ts";
import { addressKind } from "./address.ts";

export const SECRET_WARNING =
  "That looked like a secret key, so we deleted it. It was not saved or sent. Never paste a secret key into a website. A public address starts with G.";

/**
 * True if the text holds something shaped like a Stellar secret key (S and base32 characters). No address starts with
 * S, so the start of one is enough: a key that is typed by hand is caught before it is complete.
 */
export function looksLikeSecretKey(text: string): boolean {
  const s = text.replace(/\s+/g, "").toUpperCase();
  if (/^S[A-Z2-7]{7,}/.test(s) || /(^|[^A-Z2-7])S[A-Z2-7]{55}(?![A-Z2-7])/i.test(text)) return true;
  // Glued to other text: only a real key (its checksum fits) counts, so that an M address is not mistaken for one.
  for (let i = s.indexOf("S"); i !== -1; i = s.indexOf("S", i + 1)) if (StrKey.isValidEd25519SecretSeed(s.slice(i, i + 56))) return true;
  return false;
}

export type Checked<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

const no = (message: string) => ({ ok: false, message }) as const;

export function checkAddress(text: string): Checked<string> {
  const s = text.trim();
  if (!s) return no("Paste a Stellar address, or press “Generate a random address for me”.");
  switch (addressKind(s)) {
    case "account":
    case "contract":
      return { ok: true, value: s };
    case "muxed-account":
      return no("This is an M address (an account with an ID inside). Use the plain address that starts with G.");
    case "muxed-contract":
      return no("This is a W address (a contract with an ID inside). Use the plain address that starts with C.");
    default:
      return no("This is not a valid Stellar address. It starts with G and has 56 characters; one may be missing or wrong.");
  }
}

/**
 * The network opens a new account only from 1 XLM up. A smaller payment to an address that does not exist yet fails
 * for that reason, before the vault's rules are asked (token error 14), so the form does not send it.
 */
export const MIN_ROB_XLM = 1;
const MAX_ROB_XLM = 1_000_000_000_000n;

/** `inVault`: what the vault holds. More than that fails in the token (error 10) before the vault's rules are asked. */
export function checkAmount(text: string, inVault?: bigint): Checked<bigint> {
  const s = text.trim();
  if (!s) return no("Enter an amount, such as 100.");
  if (/^-/.test(s)) return no("The amount cannot be negative.");
  if (/^\d+,\d+$/.test(s)) return no("Use a dot for decimals and no thousands separator, such as 1000 or 12.5.");
  if (!/^\d+(\.\d*)?$/.test(s)) return no("Enter the amount as a plain number, such as 100 or 12.5.");
  if (/^0+(\.0*)?$/.test(s)) return no("The amount must be more than zero.");
  let value: bigint;
  try {
    value = xlm(s.replace(/\.$/, "")); // "12." while "12.5" is being typed
  } catch {
    return no("Use at most 7 digits after the dot, such as 12.5.");
  }
  if (value < BigInt(MIN_ROB_XLM) * 10_000_000n) return no("Take at least 1 XLM. The network cannot open a new account with less.");
  if (value > MAX_ROB_XLM * 10_000_000n) return no("That is more XLM than exists. Try a smaller amount.");
  if (inVault !== undefined && value > inVault) return no(`The vault holds only ${showXlm(inVault)} XLM. Ask for that much or less.`);
  return { ok: true, value };
}

/** "10000000000" stroops → "1,000". */
export function showXlm(stroops: bigint): string {
  const [whole, frac] = formatXlm(stroops).split(".");
  return whole.replace(/\B(?=(\d{3})+$)/g, ",") + (frac ? `.${frac}` : "");
}

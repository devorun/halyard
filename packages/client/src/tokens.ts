// Tokens an agent rule can be bound to on testnet: native XLM (the default) and Circle's testnet USDC, both through
// their Stellar Asset Contract (SAC). Amounts are whole numbers (bigint) of the token's smallest unit; both have 7
// decimals. Sources for the USDC issuer and contract: docs/SPIKE.md section 14.
import { Asset, Keypair, MuxedAccount, StrKey, xdr } from "@stellar/stellar-sdk";
import { formatXlm, tokenAmount } from "./network.ts";
import type { Chain } from "./tx.ts";

/** Issuer of Circle's testnet USDC (developers.circle.com, "USDC contract addresses", Stellar Testnet). */
export const USDC_TESTNET_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
/** Its Stellar Asset Contract on testnet (Stellar docs). tokenInfo() checks that it follows from the issuer. */
export const USDC_TESTNET_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

export type TokenCode = "XLM" | "USDC";

export interface TokenInfo {
  readonly code: TokenCode;
  readonly asset: Asset;
  /** Stellar Asset Contract ID: the `token` of an agent rule. */
  readonly contract: string;
  readonly decimals: 7;
  /** "12.5" → smallest units. Strict, never through a floating-point number. */
  readonly parse: (amount: string | number) => bigint;
  /** Smallest units → "12.5". */
  readonly format: (units: bigint) => string;
}

export function tokenInfo(code: TokenCode, passphrase: string): TokenInfo {
  const asset = code === "XLM" ? Asset.native() : new Asset("USDC", USDC_TESTNET_ISSUER);
  const contract = asset.contractId(passphrase);
  if (code === "USDC" && contract !== USDC_TESTNET_SAC) throw new Error("USDC is configured for Stellar testnet only");
  return { code, asset, contract, decimals: 7, parse: (a) => tokenAmount(a, code), format: formatXlm };
}

/** The recipient cannot receive the token. Nothing was signed or sent. */
export class RecipientCannotReceiveError extends Error {
  readonly recipient: string;
  constructor(recipient: string, reason: string) {
    super(`nothing was sent: ${recipient} ${reason}`);
    this.name = "RecipientCannotReceiveError";
    this.recipient = recipient;
  }
}

/** The classic account behind a G or M address, or null for a contract (C, W), which needs no trustline. */
function classicAccount(address: string): string | null {
  if (StrKey.isValidEd25519PublicKey(address)) return address;
  if (StrKey.isValidMed25519PublicKey(address)) return MuxedAccount.fromAddress(address, "0").baseAccount().accountId();
  return null;
}

/**
 * Throws RecipientCannotReceiveError if `to` is a classic account that cannot take `amount` of an issued asset: no
 * trustline, a trustline the issuer has not authorized, or no room under its limit. Contracts, native XLM and the
 * issuer itself need no trustline.
 */
export async function assertCanReceive(chain: Chain, asset: Asset, to: string, amount: bigint): Promise<void> {
  if (asset.isNative()) return;
  const account = classicAccount(to);
  if (account === null || account === asset.getIssuer()) return;
  const key = xdr.LedgerKey.trustline(
    new xdr.LedgerKeyTrustLine({ accountId: Keypair.fromPublicKey(account).xdrPublicKey(), asset: asset.toTrustLineXDRObject() }),
  );
  const data = (await chain.server.getLedgerEntries(key)).entries[0]?.val;
  const code = asset.getCode();
  if (!data || data.type !== "trustline") {
    throw new RecipientCannotReceiveError(to, `has no ${code} trustline (issuer ${asset.getIssuer()}); its owner must add one first`);
  }
  const line = data.trustLine;
  if ((line.flags & 1) === 0) throw new RecipientCannotReceiveError(to, `has a ${code} trustline that the issuer has not authorized`);
  if (BigInt(line.balance) + amount > BigInt(line.limit)) throw new RecipientCannotReceiveError(to, `has no room for this amount under its ${code} trustline limit`);
}

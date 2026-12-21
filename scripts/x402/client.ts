// x402 client for a Halyard vault: pays an x402 v2 "exact" offer on Stellar with the agent key.
//
// The official Stellar client scheme signs only for classic Ed25519 accounts (x402-foundation/x402#4453), so this
// file adds a small scheme that signs the token transfer for an OpenZeppelin smart account. The rest of the client
// (402 parsing, headers, payload envelope) is the official @x402/core.
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { decodePaymentRequiredHeader } from "@x402/core/http";
import type { PaymentPayload, PaymentRequirements, SchemeNetworkClient } from "@x402/core/types";
import { authorizeEntry, rpc } from "@stellar/stellar-sdk";
import {
  authDigest,
  authPayload,
  expectedInvocation,
  invocationMismatch,
  transferOp,
  type Chain,
  type DigestSigner,
} from "../../packages/client/src/index.ts";

/** Facilitators accept an expiry of at most ceil(maxTimeoutSeconds / ledger time) ledgers from now; stay below it. */
const SECONDS_PER_LEDGER = 5;
const EXPIRY_MARGIN_LEDGERS = 4;

export interface VaultPayer {
  readonly chain: Chain;
  readonly vault: string;
  readonly ed25519Verifier: string;
  readonly agent: DigestSigner;
  readonly ruleId: number;
  /** Any existing G account: source of the unsigned transaction. It signs nothing and pays nothing. */
  readonly sourceAccount: string;
}

/**
 * Signs `transfer(vault, payTo, amount)` with the agent key and returns the x402 payload. There is no local check of
 * the limit or the allowlist on purpose: the demo shows that the vault's policies refuse, not this client.
 */
export class HalyardExactScheme implements SchemeNetworkClient {
  readonly scheme = "exact";
  readonly #payer: VaultPayer;

  constructor(payer: VaultPayer) {
    this.#payer = payer;
  }

  async createPaymentPayload(x402Version: number, req: PaymentRequirements) {
    const { chain, vault, ed25519Verifier, agent, ruleId, sourceAccount } = this.#payer;
    const amount = BigInt(req.amount);
    const built = transferOp(req.asset, vault, req.payTo, amount);
    const sim = await chain.simulate(await chain.buildTx(sourceAccount, [built]));
    const entries = sim.result?.auth ?? [];
    if (entries.length !== 1) throw new Error(`expected one auth entry, got ${entries.length}`);
    const mismatch = invocationMismatch(expectedInvocation(built), entries[0].rootInvocation);
    if (mismatch) throw new Error(`refusing to sign: ${mismatch}`);
    const expiration = sim.latestLedger + Math.ceil(req.maxTimeoutSeconds / SECONDS_PER_LEDGER) - EXPIRY_MARGIN_LEDGERS;
    const entry = await authorizeEntry(
      entries[0],
      async (_preimage, payload) => ({
        signatureScVal: authPayload(ed25519Verifier, agent.keyData, agent.sign(authDigest(vault, payload, [ruleId])), [ruleId]),
      }),
      expiration,
      chain.config.passphrase,
    );
    const signed = await chain.buildTx(sourceAccount, [transferOp(req.asset, vault, req.payTo, amount, [entry])]);
    return { x402Version, payload: { transaction: rpc.assembleTransaction(signed, sim).build().toXDR() } };
  }
}

export interface Purchase {
  /** HTTP status without a payment. */
  readonly offerStatus: number;
  readonly requirements: PaymentRequirements;
  /** HTTP status of the request that carried the payment. */
  readonly status: number;
  readonly body: unknown;
  /** Settlement transaction reported by the resource server, null if nothing was settled. */
  readonly transaction: string | null;
  /** Reason in the second 402, null if the payment was accepted. */
  readonly refusal: string | null;
}

/** GET url, read the 402 offer, sign it, let `inspect` look at the signed payment, then GET again with it. */
export async function buy(url: string, payer: VaultPayer, inspect: (p: PaymentPayload, r: PaymentRequirements) => Promise<void>): Promise<Purchase> {
  // The core client's own spend cap (about $1 of known tokens) is off: the limits under test are the vault's.
  const client = new x402HTTPClient(
    x402Client.fromConfig({ schemes: [{ network: "stellar:testnet", client: new HalyardExactScheme(payer) }], spendControls: false }),
  );
  const first = await fetch(url);
  await first.text();
  if (first.status !== 402) throw new Error(`expected 402 Payment Required, got ${first.status}`);
  const payload = await client.createPaymentPayload(client.getPaymentRequiredResponse((n) => first.headers.get(n)));
  await inspect(payload, payload.accepted);
  const second = await fetch(url, { headers: client.encodePaymentSignatureHeader(payload) });
  const body: unknown = await second.json();
  const again = second.headers.get("PAYMENT-REQUIRED");
  return {
    offerStatus: first.status,
    requirements: payload.accepted,
    status: second.status,
    body,
    transaction: second.headers.has("PAYMENT-RESPONSE") ? client.getPaymentSettleResponse((n) => second.headers.get(n)).transaction || null : null,
    refusal: again ? (decodePaymentRequiredHeader(again).error ?? "unknown") : null,
  };
}

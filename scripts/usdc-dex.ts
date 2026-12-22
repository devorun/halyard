// Buys Circle's testnet USDC with test XLM on the testnet's built-in exchange (the Stellar DEX), so that no script needs
// the reCAPTCHA-protected faucet. One classic operation, pathPaymentStrictReceive: exactly `amount` USDC arrives, and at
// most `sendMax` XLM is paid. The USDC is Circle's own testnet asset (issuer USDC_TESTNET_ISSUER), only bought instead of
// requested. Testnet only: the passphrase is checked in the config, at the RPC and at Horizon before anything is signed.
import { Asset, Operation, type Keypair } from "@stellar/stellar-sdk";
import { TESTNET_PASSPHRASE, USDC_TESTNET_ISSUER, formatXlm, tokenInfo, xlm, type Chain, type TxOutcome } from "../packages/client/src/index.ts";

export const FAUCET_HELP =
  "Alternative: Circle's faucet (needs a person, it has a CAPTCHA).\n" +
  "  1. npm run usdc:wallet                 creates a testnet account with a USDC trustline and prints its address\n" +
  "  2. https://faucet.circle.com           choose USDC, Stellar Testnet and paste that address (20 USDC, once every 2 hours)\n" +
  "  3. npm run demo:usdc -- --wallet       runs the demo with the USDC of that account";

export class NoUsdcOfferError extends Error {
  constructor(reason: string) {
    super(`No test USDC from the testnet DEX: ${reason}. Nothing was bought.\n${FAUCET_HELP}`);
    this.name = "NoUsdcOfferError";
  }
}

export interface Quote {
  /** XLM the exchange asks for right now, in stroops. */
  readonly cost: bigint;
  readonly path: Asset[];
}

interface PathRecord {
  source_asset_type: string;
  source_amount: string;
  destination_asset_code?: string;
  destination_asset_issuer?: string;
  destination_amount: string;
  path: { asset_type: string; asset_code?: string; asset_issuer?: string }[];
}

/** The cheapest of Horizon's strict-receive records for exactly `amount` of Circle's USDC, or an error. */
export function cheapestQuote(records: PathRecord[], amount: bigint, sendMax: bigint): Quote {
  const quotes = records
    .filter(
      (r) =>
        r.source_asset_type === "native" &&
        r.destination_asset_code === "USDC" &&
        r.destination_asset_issuer === USDC_TESTNET_ISSUER &&
        xlm(r.destination_amount) === amount,
    )
    .map((r) => ({
      cost: xlm(r.source_amount),
      path: r.path.map((p) => (p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code!, p.asset_issuer!))),
    }))
    .sort((a, b) => (a.cost < b.cost ? -1 : a.cost > b.cost ? 1 : 0));
  const best = quotes[0];
  if (!best) throw new NoUsdcOfferError(`no path from XLM to ${formatXlm(amount)} USDC of issuer ${USDC_TESTNET_ISSUER}`);
  if (best.cost > sendMax) throw new NoUsdcOfferError(`${formatXlm(amount)} USDC cost ${formatXlm(best.cost)} XLM now, more than the maximum of ${formatXlm(sendMax)} XLM`);
  return best;
}

export async function assertTestnet(chain: Chain): Promise<void> {
  const [viaRpc, viaHorizon] = await Promise.all([
    chain.server.getNetwork().then((n) => n.passphrase),
    fetch(chain.config.horizonUrl).then(async (r) => ((await r.json()) as { network_passphrase?: string }).network_passphrase),
  ]);
  for (const p of [chain.config.passphrase, viaRpc, viaHorizon]) {
    if (p !== TESTNET_PASSPHRASE) throw new Error(`not Stellar testnet (passphrase ${JSON.stringify(p)}): refusing to buy or send anything`);
  }
}

/** Asks Horizon for the price. Needs no account and sends nothing. */
export async function quoteUsdc(chain: Chain, amount: bigint, sendMax: bigint): Promise<Quote> {
  const q = new URLSearchParams({
    source_assets: "native",
    destination_asset_type: "credit_alphanum4",
    destination_asset_code: "USDC",
    destination_asset_issuer: USDC_TESTNET_ISSUER,
    destination_amount: formatXlm(amount),
  });
  const res = await fetch(`${chain.config.horizonUrl}/paths/strict-receive?${q}`);
  if (!res.ok) throw new NoUsdcOfferError(`Horizon answered HTTP ${res.status} to the price request`);
  return cheapestQuote(((await res.json()) as { _embedded: { records: PathRecord[] } })._embedded.records, amount, sendMax);
}

/** Buys exactly `amount` USDC for `buyer` itself, which needs the trustline, paying at most `sendMax`. */
export async function buyUsdc(chain: Chain, buyer: Keypair, amount: bigint, sendMax: bigint): Promise<{ quote: Quote; outcome: TxOutcome }> {
  await assertTestnet(chain);
  const quote = await quoteUsdc(chain, amount, sendMax);
  const outcome = await chain.invoke(buyer, [
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: formatXlm(sendMax),
      destination: buyer.publicKey(),
      destAsset: tokenInfo("USDC", chain.config.passphrase).asset,
      destAmount: formatXlm(amount),
      path: quote.path,
    }),
  ]);
  if (outcome.status !== "SUCCESS") throw new NoUsdcOfferError(`the purchase ended ${outcome.status} (${outcome.opResult ?? outcome.txResult}), tx ${outcome.hash}`);
  return { quote, outcome };
}

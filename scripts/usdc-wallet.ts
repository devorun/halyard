// A testnet account that holds test USDC, for repeated demo runs or for Circle's faucet.
//
//   npm run usdc:wallet                creates the account on first use (Friendbot, USDC trustline) and prints its
//                                      address and balances
//   npm run usdc:wallet -- buy 40      buys 40 USDC for it on the testnet DEX, for at most 100 test XLM
//
// The key is generated here, kept in .secrets/usdc/wallet.json (mode 0600, gitignored) and never printed.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Address, Keypair, Operation, scValToNative } from "@stellar/stellar-sdk";
import { Chain, explorer, testnetConfig, tokenInfo, xlm, type TxOutcome } from "../packages/client/src/index.ts";
import { assertTestnet, buyUsdc } from "./usdc-dex.ts";

const DIR = fileURLToPath(new URL("../.secrets/usdc", import.meta.url));
const FILE = `${DIR}/wallet.json`;

/** The saved wallet's key, or null if there is none. */
export function savedWallet(): Keypair | null {
  if (!existsSync(FILE)) return null;
  const w = JSON.parse(readFileSync(FILE, "utf8")) as { network: string; publicKey: string; secret: string };
  if (w.network !== "testnet") throw new Error(".secrets/usdc/wallet.json is not a testnet wallet");
  const k = Keypair.fromSecret(w.secret);
  if (k.publicKey() !== w.publicKey) throw new Error(".secrets/usdc/wallet.json: the key does not match its address");
  return k;
}

function ok(what: string, o: TxOutcome): void {
  if (o.status !== "SUCCESS") throw new Error(`${what}: ${o.status} ${o.opResult ?? o.txResult}, tx ${o.hash}`);
  console.log(`${what}: ${o.hash}`);
}

async function main(args: string[]) {
  const chain = new Chain(testnetConfig());
  const [usdc, native] = (["USDC", "XLM"] as const).map((c) => tokenInfo(c, chain.config.passphrase));
  if (args.length && !(args[0] === "buy" && args.length === 2)) throw new Error("usage: npm run usdc:wallet [-- buy <amount>]");
  const amount = args.length ? usdc.parse(args[1]) : null;
  await assertTestnet(chain);

  let k = savedWallet();
  if (!k) {
    k = Keypair.random();
    mkdirSync(DIR, { recursive: true, mode: 0o700 });
    writeFileSync(FILE, JSON.stringify({ network: "testnet", publicKey: k.publicKey(), secret: k.secret() }), { mode: 0o600 });
    chmodSync(FILE, 0o600);
    ok("Friendbot funds the wallet", await chain.friendbot(k.publicKey()));
    ok("USDC trustline", await chain.invoke(k, [Operation.changeTrust({ asset: usdc.asset })]));
  }
  if (amount !== null) {
    const { quote, outcome } = await buyUsdc(chain, k, amount, xlm(100));
    ok(`Bought ${usdc.format(amount)} USDC (price asked: ${native.format(quote.cost)} XLM, at most 100)`, outcome);
    console.log(explorer.tx(outcome.hash));
  }
  const [u, x] = await Promise.all([usdc, native].map((t) => chain.view(k.publicKey(), t.contract, "balance", [Address.fromString(k.publicKey()).toScVal()]).then((v) => scValToNative(v) as bigint)));
  console.log(`Wallet ${k.publicKey()}: ${usdc.format(u)} USDC (issuer ${usdc.asset.getIssuer()}), ${native.format(x)} XLM`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));

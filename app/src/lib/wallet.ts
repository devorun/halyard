// Migration from the user's own browser wallet (testnet only). The wallet is asked for one thing: to sign
// one XLM transfer to the vault. This file builds that transaction, checks what it contains before the
// wallet sees it, and checks what comes back. It never asks for a key or a seed phrase, and the wallet
// extension never gets the vault's keys. Loaded only after "Connect wallet" (see WalletMigrate.tsx).
import { Address, BASE_FEE, Keypair, StrKey, Transaction, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { ModuleInterface } from "@creit.tech/stellar-wallets-kit/types";
import { TESTNET_PASSPHRASE, expectedInvocation, invocationMismatch, transferOp, type TxOutcome } from "../../../packages/client/src/index.ts";
import { config } from "./config.ts";
import { chain, parseMigrationAmount, type Vault } from "./vault.ts";

/** The part of a Stellar Wallets Kit module the panel uses. */
export type WalletModule = Pick<ModuleInterface, "productId" | "productName" | "productUrl" | "isAvailable" | "getAddress" | "getNetwork" | "signTransaction">;

export interface ConnectedWallet {
  readonly module: WalletModule;
  readonly name: string;
  /** The wallet's G account. */
  readonly address: string;
}

/** A wallet problem with a message that can be shown as it is. */
export class WalletError extends Error {}

/** Time to read the review and approve in the wallet before the transaction expires. */
export const REVIEW_SECONDS = 600;
const MIN_SECONDS_LEFT = 20;

/** Kit modules reject with plain `{ code, message }` objects, not Errors. */
export function walletErrorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string" && e) return e;
  const m = (e as { message?: unknown } | null)?.message;
  return typeof m === "string" && m ? m : "unknown error from the wallet";
}

/** Fails closed: a wallet that does not say which network it is on is refused too. */
export function requireTestnet(name: string, net: { network?: string; networkPassphrase?: string } | null | undefined): void {
  const passphrase = net?.networkPassphrase;
  if (passphrase === TESTNET_PASSPHRASE) return;
  if (!passphrase) throw new WalletError(`${name} did not say which network it is on, so the panel does not use it. Halyard is testnet only.`);
  const other = passphrase === "Public Global Stellar Network ; September 2015" ? "the public network (mainnet)" : `another network (${net?.network || passphrase})`;
  throw new WalletError(`${name} is set to ${other}. Halyard is testnet only: switch the wallet to Testnet and try again. Nothing was signed.`);
}

async function checkNetwork(m: WalletModule): Promise<void> {
  let net;
  try {
    net = await m.getNetwork();
  } catch (e) {
    throw new WalletError(`${m.productName} did not report its network: ${walletErrorText(e)}`);
  }
  requireTestnet(m.productName, net);
}

/** Asks the extension for its address (the user approves there) and refuses any network but testnet. */
export async function connectWallet(m: WalletModule): Promise<ConnectedWallet> {
  let address: string;
  try {
    ({ address } = await m.getAddress());
  } catch (e) {
    throw new WalletError(`${m.productName} did not connect: ${walletErrorText(e)}`);
  }
  if (!StrKey.isValidEd25519PublicKey(address)) throw new WalletError(`${m.productName} did not return a G account address.`);
  await checkNetwork(m);
  return { module: m, name: m.productName, address };
}

export interface MigrationExpectation {
  readonly from: string;
  readonly vault: string;
  /** Native XLM Stellar Asset Contract. */
  readonly token: string;
  readonly amount: bigint;
}

/** What the transaction does, read back from its XDR (not from the form). */
export interface MigrationReview {
  readonly from: string;
  readonly to: string;
  readonly token: string;
  readonly amount: bigint;
  /** Highest fee the transaction can charge, in stroops. */
  readonly maxFee: bigint;
  /** Unix time after which the network refuses it. */
  readonly expiresAt: number;
}

/**
 * Reads the transaction back and throws unless it is exactly the reviewed migration: testnet, one operation,
 * the native XLM contract's `transfer(from = wallet, to = vault, amount)`, authorized only by the source
 * account for that one call, with no memo and an expiry time.
 */
export function checkMigrationTx(tx: Transaction, want: MigrationExpectation): MigrationReview {
  const refuse = (why: string): never => {
    throw new WalletError(`The transaction is not the migration you asked for (${why}). Nothing was signed.`);
  };
  if (tx.networkPassphrase !== TESTNET_PASSPHRASE) refuse("not a testnet transaction");
  if (tx.source !== want.from) refuse(`source account ${tx.source}`);
  if (tx.memo.type !== "none") refuse("it has a memo");
  const env = tx.toEnvelope();
  if (env.type !== "envelopeTypeTx") return refuse(`envelope type ${env.type}`);
  const ops = env.v1.tx.operations;
  if (ops.length !== 1) return refuse(`${ops.length} operations`);
  const [op] = ops;
  if (op.sourceAccount) refuse("the operation has its own source account");
  const body = op.body;
  if (body.type !== "invokeHostFunction" || body.invokeHostFunctionOp.hostFunction.type !== "hostFunctionTypeInvokeContract") {
    return refuse(`operation ${body.type}`);
  }
  const expected = expectedInvocation(transferOp(want.token, want.from, want.vault, want.amount));
  const got = expectedInvocation(op);
  const wrong = invocationMismatch(expected, got);
  if (wrong) refuse(wrong);
  const auth = body.invokeHostFunctionOp.auth;
  if (auth.length > 1) refuse(`${auth.length} authorizations`);
  for (const a of auth) {
    if (a.credentials.type !== "sorobanCredentialsSourceAccount") refuse("an authorization for another account");
    const extra = invocationMismatch(expected, a.rootInvocation);
    if (extra) refuse(`authorization: ${extra}`);
  }
  const expiresAt = Number(tx.timeBounds?.maxTime ?? 0);
  if (!expiresAt) refuse("no expiry time");

  // Shown to the user: decoded from the checked call itself.
  const call = body.invokeHostFunctionOp.hostFunction.invokeContract;
  return {
    from: Address.fromScVal(call.args[0]).toString(),
    to: Address.fromScVal(call.args[1]).toString(),
    token: Address.fromScAddress(call.contractAddress).toString(),
    amount: scValToNative(call.args[2]) as bigint,
    maxFee: BigInt(tx.fee),
    expiresAt,
  };
}

export interface PreparedMigration {
  readonly tx: Transaction;
  readonly want: MigrationExpectation;
  readonly review: MigrationReview;
}

/** Builds and simulates the transfer from the wallet's account to the vault, then checks its content. */
export async function prepareMigration(v: Vault, w: ConnectedWallet, amountXlm: string): Promise<PreparedMigration> {
  const amount = parseMigrationAmount(amountXlm);
  const want: MigrationExpectation = { from: w.address, vault: v.account, token: config.token, amount };
  let built: Transaction;
  try {
    built = await chain.buildTx(w.address, [transferOp(want.token, want.from, want.vault, amount)], BASE_FEE, REVIEW_SECONDS);
  } catch (e) {
    if (/account not found/i.test(walletErrorText(e))) {
      throw new WalletError("This wallet account does not exist on testnet yet. Fund it with Friendbot (the testnet faucet) first, then try again.");
    }
    throw e;
  }
  const tx = rpc.assembleTransaction(built, await chain.simulate(built)).build();
  return { tx, want, review: checkMigrationTx(tx, want) };
}

/**
 * Checks what the wallet returned: the very same transaction (same hash, so same recipient, amount, fee and
 * expiry) with a valid signature of the connected account. The signature check matters: @stellar/freighter-api
 * 6.0.0 drops the kit's `address` option, so the extension signs with whichever account is active in it.
 */
export function checkSignedTx(prepared: Transaction, signedXdr: string, address: string): Transaction {
  let signed;
  try {
    signed = TransactionBuilder.fromXDR(signedXdr, TESTNET_PASSPHRASE);
  } catch {
    throw new WalletError("The wallet did not return a signed transaction. Nothing was sent.");
  }
  const hash = prepared.hash();
  if (!(signed instanceof Transaction) || !sameBytes(signed.hash(), hash)) {
    throw new WalletError("The wallet returned a different transaction than the one you reviewed. Nothing was sent.");
  }
  const key = Keypair.fromPublicKey(address);
  const ok = signed.signatures.some((s: xdr.DecoratedSignature) => {
    try {
      return key.verify(hash, s.signature.value);
    } catch {
      return false;
    }
  });
  if (!ok) throw new WalletError("The transaction is not signed by the connected account. If you switched accounts in the wallet, disconnect and connect again. Nothing was sent.");
  return signed;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** Re-checks network, content and expiry, then asks the wallet for the signature. Sends nothing. */
export async function signMigration(w: ConnectedWallet, p: PreparedMigration, now = Date.now()): Promise<Transaction> {
  await checkNetwork(w.module);
  const review = checkMigrationTx(p.tx, p.want);
  if (review.expiresAt - now / 1000 < MIN_SECONDS_LEFT) throw new WalletError("This review has expired. Review the transfer again. Nothing was signed.");
  let signedTxXdr: string;
  try {
    ({ signedTxXdr } = await w.module.signTransaction(p.tx.toXDR(), { address: w.address, networkPassphrase: TESTNET_PASSPHRASE }));
  } catch (e) {
    throw new WalletError(`${w.name} did not sign: ${walletErrorText(e).replace(/\.$/, "")}. Nothing was sent.`);
  }
  return checkSignedTx(p.tx, signedTxXdr, w.address);
}

/** Submits the wallet-signed transaction through the testnet RPC and waits for the ledger. */
export async function submitMigration(signed: Transaction): Promise<TxOutcome> {
  const o = await chain.submit(signed);
  if (o.status === "NOT_FOUND") throw new WalletError(`The transaction was sent but is not on a ledger yet. Check it before you try again: ${o.hash}`);
  if (o.txResult === "txTooLate") throw new WalletError("The transaction expired before it was sent. Review the transfer again.");
  if (o.status !== "SUCCESS") throw new Error(`migration failed: ${o.status} ${o.txResult}`);
  return o;
}

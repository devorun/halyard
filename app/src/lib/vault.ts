// In-memory vault session. Keys exist only in this object (browser memory) and in the
// encrypted backup the user downloads. Nothing here writes to storage, logs keys or puts them in a URL.
import { Address, Keypair, xdr } from "@stellar/stellar-sdk";
import {
  Chain,
  HalyardClient,
  deployContract,
  fromHex,
  mldsaKeyFromSeed,
  randomBytes,
  toBase64,
  toHex,
  transferOp,
  xlm,
  type HalyardContracts,
  type OwnerKey,
  type TxOutcome,
} from "../../../packages/client/src/index.ts";
import type { VaultSecrets } from "./backup.ts";
import { config } from "./config.ts";

export const chain = new Chain(config.network);

/** XLM kept on the fee payer for fees, reserves and the demo accounts; the rest can be migrated. */
export const PAYER_HEADROOM_XLM = 150n;

export type StepStateKind = "pending" | "running" | "done" | "failed";

export interface Step {
  readonly id: string;
  readonly label: string;
  state: StepStateKind;
  tx?: string;
  note?: string;
  error?: string;
}

export type StepsListener = (steps: Step[]) => void;

/** Runs a list of steps in order and reports every state change. */
export class StepRunner {
  readonly steps: Step[];
  private readonly listener: StepsListener;

  constructor(labels: [id: string, label: string][], listener: StepsListener) {
    this.steps = labels.map(([id, label]) => ({ id, label, state: "pending" }));
    this.listener = listener;
    this.emit();
  }

  private emit() {
    this.listener(this.steps.map((s) => ({ ...s })));
  }

  async run<T>(id: string, fn: () => Promise<T>, describe?: (r: T) => { tx?: string; note?: string }): Promise<T> {
    const s = this.steps.find((x) => x.id === id);
    if (!s) throw new Error(`unknown step ${id}`);
    s.state = "running";
    this.emit();
    try {
      const r = await fn();
      Object.assign(s, describe?.(r) ?? {});
      s.state = "done";
      this.emit();
      return r;
    } catch (e) {
      s.state = "failed";
      s.error = e instanceof Error ? e.message : String(e);
      this.emit();
      throw e;
    }
  }
}

export class Vault {
  readonly ownerSeed: Uint8Array;
  readonly owner: OwnerKey;
  readonly payer: Keypair;
  readonly account: string;
  readonly client: HalyardClient;

  constructor(ownerSeed: Uint8Array, payer: Keypair, account: string) {
    this.ownerSeed = ownerSeed;
    this.owner = mldsaKeyFromSeed(ownerSeed);
    this.payer = payer;
    this.account = account;
    this.client = new HalyardClient(chain, contractsFor(account), payer.publicKey());
  }

  secrets(): VaultSecrets {
    return {
      network: "testnet",
      ownerSeed: toHex(this.ownerSeed),
      payerSecret: this.payer.secret(),
      account: this.account,
      contracts: {
        mldsaVerifier: config.mldsaVerifier,
        ed25519Verifier: config.ed25519Verifier,
        spendingLimitPolicy: config.spendingLimitPolicy,
        allowlistPolicy: config.allowlistPolicy,
      },
    };
  }
}

export function contractsFor(account: string): HalyardContracts {
  return {
    mldsaVerifier: config.mldsaVerifier,
    ed25519Verifier: config.ed25519Verifier,
    spendingLimitPolicy: config.spendingLimitPolicy,
    allowlistPolicy: config.allowlistPolicy,
    account,
    token: config.token,
  };
}

// ------------------------------------------------------------------ testnet health

export interface Health {
  readonly ok: boolean;
  readonly ledger: number | null;
  readonly protocol: number | null;
  /** Shared contracts (or the account wasm) not found on the ledger. */
  readonly missing: string[];
  readonly error?: string;
}

const instanceKey = (id: string) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(id).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
const codeKey = (hash: string) => xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: fromHex(hash) }));
const keyId = (k: xdr.LedgerKey) => toBase64(k.toXDR());

/** Checks that the RPC is testnet and that the shared contracts and the account wasm are on the ledger. */
export async function checkTestnet(): Promise<Health> {
  try {
    const net = await chain.server.getNetwork();
    if (net.passphrase !== config.network.passphrase) {
      return { ok: false, ledger: null, protocol: null, missing: [], error: "the RPC is not Stellar testnet" };
    }
    const latest = await chain.server.getLatestLedger();
    const wanted: [string, xdr.LedgerKey][] = [
      ["ML-DSA verifier", instanceKey(config.mldsaVerifier)],
      ["Ed25519 verifier", instanceKey(config.ed25519Verifier)],
      ["spending limit policy", instanceKey(config.spendingLimitPolicy)],
      ["allowlist policy", instanceKey(config.allowlistPolicy)],
      ["Halyard account wasm", codeKey(config.accountWasmHash)],
    ];
    const res = await chain.server.getLedgerEntries(...wanted.map(([, k]) => k));
    const found = new Set(res.entries.map((e) => keyId(e.key)));
    const missing = wanted.filter(([, k]) => !found.has(keyId(k))).map(([n]) => n);
    return { ok: missing.length === 0, ledger: latest.sequence, protocol: Number(latest.protocolVersion), missing };
  } catch (e) {
    return { ok: false, ledger: null, protocol: null, missing: [], error: e instanceof Error ? e.message : String(e) };
  }
}

// ------------------------------------------------------------------ create / restore

export async function createVault(onSteps: StepsListener): Promise<Vault> {
  const r = new StepRunner(
    [
      ["key", "Generate the ML-DSA-65 owner key in this browser"],
      ["payer", "Generate a temporary testnet fee-payer G account"],
      ["fund", "Friendbot funds the fee payer with test XLM"],
      ["deploy", "Deploy your vault: a Halyard account owned by the ML-DSA-65 key"],
    ],
    onSteps,
  );
  const seed = await r.run("key", async () => randomBytes(32), () => ({ note: "kept in memory only" }));
  const owner = mldsaKeyFromSeed(seed);
  const payer = await r.run("payer", async () => Keypair.random(), (k) => ({ note: k.publicKey() }));
  await r.run("fund", () => chain.friendbot(payer.publicKey()), (o) => ({ tx: o.hash }));
  const dep = await r.run(
    "deploy",
    () =>
      deployContract(chain, payer, config.accountWasmHash, [
        Address.fromString(config.mldsaVerifier).toScVal(),
        xdr.ScVal.scvBytes(owner.keyData),
      ]),
    (d) => ({ tx: d.outcome.hash, note: d.contractId }),
  );
  return new Vault(seed, payer, dep.contractId);
}

/** Rebuilds a vault from a decrypted backup and checks the owner key against the account's rule 0. */
export async function restoreVault(s: VaultSecrets): Promise<Vault> {
  const c = s.contracts;
  if (c.mldsaVerifier !== config.mldsaVerifier || c.ed25519Verifier !== config.ed25519Verifier || c.spendingLimitPolicy !== config.spendingLimitPolicy || c.allowlistPolicy !== config.allowlistPolicy) {
    throw new Error("this backup was made against other shared contracts than the ones this panel uses");
  }
  const v = new Vault(fromHex(s.ownerSeed), Keypair.fromSecret(s.payerSecret), s.account);
  let rules;
  try {
    rules = await v.client.rules();
  } catch (e) {
    throw new Error(`the vault ${s.account} cannot be read on testnet (was the testnet reset?): ${e instanceof Error ? e.message : String(e)}`);
  }
  const ownerRule = rules.find((r) => r.id === 0);
  if (!ownerRule || !ownerRule.signers.some((x) => x.includes(toHex(v.owner.keyData)))) {
    throw new Error("the owner key in this backup does not match the vault's owner rule");
  }
  return v;
}

// ------------------------------------------------------------------ migration

/** Native XLM balance of the fee payer, through the SAC (stroops). */
export function payerBalance(v: Vault): Promise<bigint> {
  return v.client.balance(v.payer.publicKey());
}

/** XLM transfer from the fee-payer G account (the "old account") into the vault. */
export async function migrate(v: Vault, amountXlm: string): Promise<TxOutcome> {
  let amount: bigint;
  try {
    amount = xlm(amountXlm.trim());
  } catch {
    throw new Error("enter an XLM amount with at most 7 decimals");
  }
  if (amount <= 0n) throw new Error("the amount must be positive");
  const balance = await payerBalance(v);
  const max = balance - PAYER_HEADROOM_XLM * 10_000_000n;
  if (amount > max) {
    throw new Error(`insufficient balance: the fee payer keeps ${PAYER_HEADROOM_XLM} XLM for fees and demo accounts, so at most ${max > 0n ? max / 10_000_000n : 0n} XLM can be migrated`);
  }
  const outcome = await chain.invoke(v.payer, [transferOp(config.token, v.payer.publicKey(), v.account, amount)]);
  if (outcome.status !== "SUCCESS") throw new Error(`migration failed: ${outcome.status} ${outcome.txResult}`);
  return outcome;
}

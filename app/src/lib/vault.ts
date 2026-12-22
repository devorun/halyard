// In-memory vault session. Keys exist only in this object (browser memory) and in the
// encrypted backup the user downloads. Nothing here writes to storage, logs keys or puts them in a URL.
import { Address, Keypair, Operation, xdr } from "@stellar/stellar-sdk";
import { DemoAgent, type PaymentResult } from "../../../agent/agent.ts";
import {
  Chain,
  HalyardClient,
  deployContract,
  formatXlm,
  fromHex,
  mldsaKeyFromSeed,
  explainRefusal,
  ownerSigner,
  randomBytes,
  toBase64,
  toHex,
  transferOp,
  xlm,
  type Budget,
  type HalyardContracts,
  type RuleInfo,
  type OwnerKey,
  type RefusalSource,
  type TxOutcome,
} from "../../../packages/client/src/index.ts";
import type { VaultSecrets } from "./backup.ts";
import { config } from "./config.ts";
import { describeRejection, NO_ANSWER, notSent, type CodeInfo } from "./errors.ts";
import { validUntilLedger } from "./ledger.ts";

export const chain = new Chain(config.network);

/**
 * XLM kept on the fee payer for fees, reserves and the demo accounts; the rest can be migrated. Generous, because
 * testnet's rent price jumps when its state outgrows the network's target: on 2026-12-22 the first payment on a rule
 * went from 0.4 to 148 XLM within hours (docs/SPIKE.md 13.5). Friendbot gives 10,000.
 */
export const PAYER_HEADROOM_XLM = 4000n;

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
  /** Demo agent, its fee payer and demo recipients (created in this browser). */
  demo: DemoSetup | null = null;
  /** Active agent rule, or null (none yet, or revoked). */
  ruleId: number | null = null;
  /** valid_until of the active agent rule (last valid ledger), or null if it never expires. */
  ruleValidUntil: number | null = null;
  /** Allowlist of the active rule, as read from the policy. */
  allowlist: string[] = [];
  /** Per-payment cap of the active rule (max-payment policy), or null if it has none. */
  ruleMaxPayment: bigint | null = null;
  /** The demo agent and the "attacker" holding a copy of its key. Kept after revocation to show ❌ 3000. */
  agent: DemoAgent | null = null;
  thief: DemoAgent | null = null;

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
      agentRuleId: this.ruleId,
      ...(this.demo
        ? {
            agentSecret: this.demo.agentKey.secret(),
            agentPayerSecret: this.demo.agentPayer.secret(),
            attackerSecret: this.demo.attacker.secret(),
            demo: { a: this.demo.a, b: this.demo.b, c: this.demo.c, attacker: this.demo.attacker.publicKey() },
          }
        : {}),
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
    ...(config.maxPaymentPolicy ? { maxPaymentPolicy: config.maxPaymentPolicy } : {}),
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
  if (s.agentSecret && s.agentPayerSecret && s.attackerSecret && s.demo) {
    v.demo = {
      agentKey: Keypair.fromSecret(s.agentSecret),
      agentPayer: Keypair.fromSecret(s.agentPayerSecret),
      attacker: Keypair.fromSecret(s.attackerSecret),
      a: s.demo.a,
      b: s.demo.b,
      c: s.demo.c,
    };
    const id = s.agentRuleId;
    // A backup from before the rule was added does not name it: look for the agent's key as well.
    const rule = rules.find((r) => r.id !== 0 && r.id === id) ?? ruleOfAgent(v, rules);
    if (rule) {
      await attachAgents(v, rule.id, () => {});
      v.ruleValidUntil = rule.validUntil;
    }
  }
  return v;
}

// ------------------------------------------------------------------ migration

/** Native XLM balance of the fee payer, through the SAC (stroops). */
export function payerBalance(v: Vault): Promise<bigint> {
  return v.client.balance(v.payer.publicKey());
}

/** The amount field of both migration forms, in stroops. */
export function parseMigrationAmount(amountXlm: string): bigint {
  try {
    return xlm(amountXlm.trim());
  } catch {
    throw new Error("enter a positive XLM amount with at most 7 decimals, such as 12.5");
  }
}

/** XLM transfer from the fee-payer G account (the "old account") into the vault. */
export async function migrate(v: Vault, amountXlm: string): Promise<TxOutcome> {
  const amount = parseMigrationAmount(amountXlm);
  const balance = await payerBalance(v);
  const max = balance - PAYER_HEADROOM_XLM * 10_000_000n;
  if (amount > max) {
    throw new Error(`insufficient balance: the fee payer keeps ${PAYER_HEADROOM_XLM} XLM for fees and demo accounts, so at most ${max > 0n ? max / 10_000_000n : 0n} XLM can be migrated`);
  }
  const outcome = await chain.invoke(v.payer, [transferOp(config.token, v.payer.publicKey(), v.account, amount)]);
  if (outcome.status !== "SUCCESS") throw new Error(`migration failed: ${outcome.status} ${outcome.txResult}`);
  return outcome;
}

// ------------------------------------------------------------------ demo agent

export interface DemoSetup {
  /** Ed25519 key of the demo agent (signs the agent's transfers; not a Stellar account). */
  readonly agentKey: Keypair;
  /** G account that pays the agent's fees. */
  readonly agentPayer: Keypair;
  /** Holds a copy of the agent key in the "stolen key" scenario and pays its own fees. */
  readonly attacker: Keypair;
  /** Demo recipients A and B (suggested for the allowlist) and C (left off it). */
  readonly a: string;
  readonly b: string;
  readonly c: string;
}

// They pay the fees of the agent's and the attacker's transactions, rent included: see PAYER_HEADROOM_XLM.
const AGENT_PAYER_XLM = "2000";
const RECIPIENT_XLM = "2";
const ATTACKER_XLM = "600";

/** Generates the demo agent key and creates its fee payer, recipients A, B, C and an attacker account (one tx). */
export async function prepareDemo(v: Vault, onSteps: StepsListener): Promise<DemoSetup> {
  const r = new StepRunner(
    [
      ["agent", "Generate the demo agent's Ed25519 key in this browser"],
      ["accounts", "Create demo accounts: agent fee payer, recipients A, B, C and an attacker"],
    ],
    onSteps,
  );
  const agentKey = await r.run("agent", async () => Keypair.random(), (k) => ({ note: `demo agent ${k.publicKey()}` }));
  const agentPayer = Keypair.random();
  const attacker = Keypair.random();
  const [a, b, c] = [Keypair.random(), Keypair.random(), Keypair.random()].map((k) => k.publicKey());
  await r.run(
    "accounts",
    async () => {
      const o = await chain.invoke(v.payer, [
        Operation.createAccount({ destination: agentPayer.publicKey(), startingBalance: AGENT_PAYER_XLM }),
        Operation.createAccount({ destination: a, startingBalance: RECIPIENT_XLM }),
        Operation.createAccount({ destination: b, startingBalance: RECIPIENT_XLM }),
        Operation.createAccount({ destination: c, startingBalance: RECIPIENT_XLM }),
        Operation.createAccount({ destination: attacker.publicKey(), startingBalance: ATTACKER_XLM }),
      ]);
      if (o.status !== "SUCCESS") throw new Error(`creating the demo accounts failed: ${o.status} ${o.txResult}`);
      return o;
    },
    (o) => ({ tx: o.hash }),
  );
  v.demo = { agentKey, agentPayer, attacker, a, b, c };
  return v.demo;
}

/** Creates the agent and the "thief" for a rule and lets both prepare their resource probes. */
export async function attachAgents(v: Vault, ruleId: number, log: (m: string) => void): Promise<void> {
  if (!v.demo) throw new Error("create the demo agent first");
  v.ruleId = ruleId;
  v.allowlist = (await v.client.allowlist(ruleId)).recipients;
  v.ruleMaxPayment = await v.client.maxPayment(ruleId);
  v.agent = new DemoAgent({ client: v.client, agentKey: v.demo.agentKey, feePayer: v.demo.agentPayer, ruleId, log: (m) => log(`agent: ${m}`) });
  v.thief = new DemoAgent({ client: v.client, agentKey: v.demo.agentKey, feePayer: v.demo.attacker, ruleId, log: (m) => log(`attacker: ${m}`) });
  await v.agent.init();
  await v.thief.init();
}

export interface RuleForm {
  readonly limit: bigint;
  readonly periodLedgers: number;
  readonly recipients: readonly string[];
  /** Optional: the rule expires this many ledgers after the current ledger. null / omitted = never. */
  readonly expiresInLedgers?: number | null;
  /** Optional per-payment cap in stroops (max-payment policy). null / omitted = no cap. */
  readonly maxPerPayment?: bigint | null;
}

/** The owner (ML-DSA-65) installs the agent rule: spending limit + allowlist (+ optional per-payment cap), scoped to XLM transfers. */
export async function addAgentRule(v: Vault, f: RuleForm, onSteps: StepsListener, log: (m: string) => void): Promise<number> {
  if (!v.demo) throw new Error("create the demo agent first");
  const demo = v.demo;
  const r = new StepRunner(
    [
      ["sign", "Owner signs add_context_rule with ML-DSA-65 and submits it"],
      ["agent", "Demo agent reads its rule and prepares"],
    ],
    onSteps,
  );
  const added = await r.run(
    "sign",
    async () => {
      const validUntil = f.expiresInLedgers ? validUntilLedger(await chain.latestLedger(), f.expiresInLedgers) : null;
      const res = await v.client.addAgentRule(ownerSignerOf(v), v.payer, {
        agentPublicKey: new Uint8Array(demo.agentKey.rawPublicKey()),
        limit: f.limit,
        periodLedgers: f.periodLedgers,
        recipients: f.recipients,
        maxPerPayment: f.maxPerPayment ?? null,
        name: "demo agent",
        validUntil,
      });
      if (res.outcome.status !== "SUCCESS" || res.ruleId === null) throw new Error(`adding the rule failed: ${res.outcome.status} ${res.outcome.txResult}`);
      return { ...res, validUntil };
    },
    (res) => ({
      tx: res.outcome.hash,
      note: `rule id ${res.ruleId}${res.validUntil === null ? ", no expiry" : `, valid until ledger ${res.validUntil}`}${f.maxPerPayment ? `, at most ${formatXlm(f.maxPerPayment)} XLM per payment` : ""}`,
    }),
  );
  const ruleId = added.ruleId as number;
  v.ruleValidUntil = added.validUntil;
  await r.run("agent", () => attachAgents(v, ruleId, log));
  return ruleId;
}

/** The rule on the account that accepts this vault's demo agent key, or null. */
function ruleOfAgent(v: Vault, rules: readonly RuleInfo[]): RuleInfo | null {
  if (!v.demo) return null;
  const key = toHex(new Uint8Array(v.demo.agentKey.rawPublicKey()));
  return rules.find((r) => r.id !== 0 && r.signers.some((s) => s.includes(key))) ?? null;
}

/**
 * Uses a rule of the demo agent that is on the chain already and returns its id, or null if there is none. The answer to
 * an earlier "add rule" may have got lost: a second rule would give the agent a second budget.
 */
export async function adoptAgentRule(v: Vault, log: (m: string) => void): Promise<number | null> {
  const rule = ruleOfAgent(v, await v.client.rules());
  if (!rule) return null;
  await attachAgents(v, rule.id, log);
  v.ruleValidUntil = rule.validUntil;
  return rule.id;
}

/**
 * The owner (ML-DSA-65) removes every rule on the account except its own (rule 0), also one this tab does not know of.
 * The agents stay, so their next payments show the rejection.
 */
export async function revokeAgent(v: Vault): Promise<{ readonly ruleId: number; readonly outcome: TxOutcome }[]> {
  const agentRules = async () => (await v.client.rules()).filter((r) => r.id !== 0).map((r) => r.id);
  const removed: { ruleId: number; outcome: TxOutcome }[] = [];
  for (const ruleId of await agentRules()) {
    const outcome = await v.client.removeRule(ownerSignerOf(v), v.payer, ruleId);
    if (outcome.status !== "SUCCESS") throw new Error(`revoking rule ${ruleId} failed: ${outcome.status} ${outcome.txResult}`);
    removed.push({ ruleId, outcome });
  }
  const left = await agentRules();
  if (left.length) throw new Error(`the vault still has agent rules: ${left.join(", ")}. Revoke again.`);
  v.ruleId = null;
  v.ruleValidUntil = null;
  v.ruleMaxPayment = null;
  return removed;
}

function ownerSignerOf(v: Vault) {
  return ownerSigner(v.owner);
}

export interface PayAttempt {
  readonly id: number;
  readonly label: string;
  readonly actor: "demo agent" | "attacker (stolen agent key)";
  readonly to: string;
  readonly amount: bigint;
  readonly ok: boolean;
  readonly hash: string | null;
  readonly status: string;
  /** For ❌: on-chain contract error codes and their meaning. For NOT_FOUND `reason` says that there is no answer yet. */
  readonly codes: number[];
  readonly reason: CodeInfo | null;
  /** For ❌: the contract that raised the first code. Error numbers overlap between contracts. */
  readonly source: RefusalSource | null;
  /** True when a ❌ failed inside the contract (invokeHostFunctionTrapped), not for a resource or fee reason. */
  readonly trapped: boolean;
  /** The network's result for the transaction, e.g. "txInsufficientFee". */
  readonly txResult: string;
  readonly remainingBefore: bigint | null;
}

let attempts = 0;

/** Sends an agent payment. Rejected payments are submitted anyway, so the rejection is on-chain. */
export async function agentPay(v: Vault, who: "agent" | "attacker", label: string, to: string, amount: bigint): Promise<PayAttempt> {
  const runner = who === "agent" ? v.agent : v.thief;
  if (!runner) throw new Error("add an agent rule first");
  if (amount <= 0n) throw new Error("the amount must be positive");
  let remaining: bigint | null = null;
  let atLedger: number | null = null;
  if (v.ruleId !== null) {
    try {
      const b = await v.client.budget(v.ruleId);
      remaining = b.remaining;
      atLedger = b.atLedger;
    } catch {
      remaining = null;
    }
  }
  const ctx = {
    notListed: v.ruleId === null || !v.allowlist.includes(to),
    overLimit: remaining !== null && amount > remaining,
    expired: atLedger !== null && v.ruleValidUntil !== null && v.ruleValidUntil < atLedger,
    overMax: v.ruleId !== null && v.ruleMaxPayment !== null && amount > v.ruleMaxPayment,
  };
  const r: PaymentResult = await runner.pay({ label, to, amount });
  const o = r.outcome;
  if (!o) throw new Error("nothing was submitted");
  const codes = [...new Set(o.contractErrors.map((e) => e.code))];
  const ok = o.status === "SUCCESS";
  const source = ok ? null : explainRefusal(o.contractErrors, v.client.contracts).source;
  return {
    id: ++attempts,
    label,
    actor: who === "agent" ? "demo agent" : "attacker (stolen agent key)",
    to,
    amount,
    ok,
    hash: o.hash || null,
    status: o.status,
    codes,
    reason: ok ? null : o.status === "NOT_FOUND" ? NO_ANSWER : o.status === "REJECTED_BY_RPC" ? notSent(o.txResult) : describeRejection(codes, ctx, source ?? undefined),
    source,
    trapped: o.opResult === "invokeHostFunctionTrapped",
    txResult: o.txResult,
    remainingBefore: r.remainingBefore,
  };
}

export interface VaultStatus {
  readonly balance: bigint;
  readonly ledger: number;
  readonly rules: RuleInfo[];
  readonly budget: Budget | null;
  /** Per-payment cap of the active agent rule, or null if it has none. */
  readonly maxPayment: bigint | null;
}

export async function vaultStatus(v: Vault): Promise<VaultStatus> {
  const [balance, rules, ledger] = await Promise.all([v.client.balance(v.account), v.client.rules(), chain.latestLedger()]);
  let budget: Budget | null = null;
  let maxPayment: bigint | null = null;
  if (v.ruleId !== null && rules.some((r) => r.id === v.ruleId)) {
    [budget, maxPayment] = await Promise.all([v.client.budget(v.ruleId), v.client.maxPayment(v.ruleId)]);
  }
  return { balance, ledger, rules, budget, maxPayment };
}

// Halyard end-to-end demo on Stellar testnet:  npm run demo
//
// 1. New keys (.secrets/demo/, gitignored), Friendbot-funded fee payers, 5 contracts deployed.
// 2. Migration: the user's G account moves 1,000 XLM into the Halyard account.
// 3. The owner (ML-DSA-65) installs the agent rule: 50 XLM per 120 ledgers, recipients A and B.
// 4. Agent (Ed25519): A 20 ✅, B 25 ✅.
// 5. Agent: A 10 more ❌ (limit), C 5 ❌ (allowlist), muxed M of A ❌, muxed W of B ❌.
// 6. Stolen agent key: whole balance to A ❌, to the attacker ❌.
// 7. The owner (ML-DSA) removes the agent rule; the next agent transfer ❌.
//
// Every step is a real transaction. Expected rejections are submitted anyway and must come
// back FAILED on-chain with the expected contract error code. The run is written to
// docs/proof/<run id>.json and docs/proof/latest.json. Exit code 1 if any step differs
// from its expectation.
//
// Regression run:  npm run demo -- --regression
// writes only docs/proof/regression-<run id>.json. latest.json, README.md and the panel
// config (config/testnet.json) are left untouched.
//
// Secrets: generated here, written to .secrets/demo/<run id>.json (mode 0600), never printed.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  Address,
  Asset,
  Keypair,
  Operation,
  encodeMuxedAccount,
  encodeMuxedAccountToAddress,
  encodeMuxedContractAddress,
  xdr,
} from "@stellar/stellar-sdk";
import {
  Chain,
  HalyardClient,
  deployContract,
  explorer,
  formatXlm,
  mldsaKeyFromSeed,
  ownerSigner,
  testnetConfig,
  transferOp,
  xlm,
  type ContractError,
  type HalyardContracts,
  type TxOutcome,
} from "../packages/client/src/index.ts";
import { uploadWasm } from "../packages/client/src/node.ts";
import { DemoAgent, type PaymentResult } from "../agent/agent.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const cfg = testnetConfig();
const chain = new Chain(cfg);

// Scenario parameters (fixed by the design brief).
const MIGRATE = xlm(1000);
const LIMIT = xlm(50);
const PERIOD_LEDGERS = 120; // ≈ 10 minutes at 5 s per ledger (docs/SPIKE.md section 8)
const RECIPIENT_START_BALANCE = "10";
const ATTACKER_START_BALANCE = "1000"; // it pays the fees of its attempts, at any rent price

const WASM = {
  mldsaVerifier: "contracts/mldsa-verifier/target/wasm32v1-none/release/starseal_mldsa_verifier.wasm",
  ed25519Verifier: "contracts/target/wasm32v1-none/release/halyard_ed25519_verifier.wasm",
  spendingLimitPolicy: "contracts/target/wasm32v1-none/release/halyard_spending_limit_policy.wasm",
  allowlistPolicy: "contracts/target/wasm32v1-none/release/halyard_allowlist_policy.wasm",
  account: "contracts/target/wasm32v1-none/release/halyard_account.wasm",
} as const;
const BUILD_DIRS = ["mldsa-verifier", "ed25519-verifier", "spending-limit-policy", "allowlist-policy", "account"];

const ERROR_NAMES: Record<number, string> = {
  3000: "ContextRuleNotFound (OZ account)",
  3002: "UnvalidatedContext (OZ account)",
  3221: "SpendingLimitExceeded (OZ spending limit)",
  3223: "NotAllowed (OZ spending limit)",
  13: "MuxedOrInvalidRecipient (Halyard allowlist)",
  15: "RecipientNotAllowed (Halyard allowlist)",
};

const log = (...a: unknown[]) => console.log("[demo]", ...a);
const short = (h: string | null) => (h ? `${h.slice(0, 8)}…` : "-");

/** `--regression`: write only docs/proof/regression-<run id>.json (reference proof untouched). */
const REGRESSION = process.argv.slice(2).includes("--regression");

// ------------------------------------------------------------------ proof records

type Mark = "✅" | "❌";

interface ExpectedError {
  readonly contract: string;
  readonly code: number;
}

interface ProofStep {
  n: number;
  phase: string;
  step: string;
  actor: string;
  expected: Mark;
  /** For ❌ steps: the accepted (contract, error code) pairs. */
  expectedErrors: { contract: string; code: number; name: string }[];
  actual: Mark | "?";
  matches: boolean;
  txHash: string | null;
  ledger: number | null;
  time: string | null;
  status: string;
  txResult: string;
  opResult: string | null;
  errorCode: number | null;
  errorName: string | null;
  errorContract: string | null;
  /** All contract errors seen in the on-chain diagnostic events. */
  onchainErrors: ContractError[];
  hostErrors: string[];
  /** Error codes from the enforcing simulation of the same signed tx (cross-check). */
  simulationCodes: number[];
  feeChargedStroops: string;
  link: string | null;
  note?: string;
}

const steps: ProofStep[] = [];

function record(
  phase: string,
  step: string,
  actor: string,
  expected: Mark,
  outcome: TxOutcome,
  opts: { expectedErrors?: ExpectedError[]; simulationCodes?: number[]; note?: string } = {},
): ProofStep {
  const actual: Mark | "?" = outcome.status === "SUCCESS" ? "✅" : outcome.status === "FAILED" ? "❌" : "?";
  const expectedErrors = (opts.expectedErrors ?? []).map((e) => ({ ...e, name: ERROR_NAMES[e.code] ?? "?" }));
  let matched: ContractError | undefined;
  if (expected === "❌") {
    matched = outcome.contractErrors.find((c) => expectedErrors.some((e) => e.code === c.code && e.contract === c.contract));
  }
  const first = matched ?? outcome.contractErrors[0];
  const matches =
    expected === "✅"
      ? actual === "✅"
      : actual === "❌" && outcome.opResult === "invokeHostFunctionTrapped" && matched !== undefined;
  const s: ProofStep = {
    n: steps.length + 1,
    phase,
    step,
    actor,
    expected,
    expectedErrors,
    actual,
    matches,
    txHash: outcome.hash || null,
    ledger: outcome.ledger,
    time: outcome.closedAt,
    status: outcome.status,
    txResult: outcome.txResult,
    opResult: outcome.opResult,
    errorCode: first ? first.code : null,
    errorName: first ? ERROR_NAMES[first.code] ?? null : null,
    errorContract: first ? first.contract : null,
    onchainErrors: outcome.contractErrors,
    hostErrors: outcome.hostErrors,
    simulationCodes: opts.simulationCodes ?? [],
    feeChargedStroops: outcome.feeCharged.toString(),
    link: outcome.hash ? explorer.tx(outcome.hash) : null,
    ...(opts.note ? { note: opts.note } : {}),
  };
  steps.push(s);
  const code = s.errorCode !== null ? ` code ${s.errorCode} ${s.errorName ?? ""}` : "";
  log(`${s.matches ? "OK  " : "FAIL"} #${s.n} ${step}: expected ${expected}, got ${actual} (${outcome.status}${code}) ${outcome.hash}`);
  return s;
}

function recordPayment(phase: string, actor: string, r: PaymentResult, expected: Mark, expectedErrors: ExpectedError[] = []): ProofStep {
  if (!r.outcome) throw new Error(`${r.task.label}: nothing was submitted`);
  const note = r.remainingBefore !== null ? `remaining budget before: ${formatXlm(r.remainingBefore)} XLM` : "no agent rule";
  return record(phase, r.task.label, actor, expected, r.outcome, { expectedErrors, simulationCodes: r.simulationCodes, note });
}

// ------------------------------------------------------------------ helpers

function build(): void {
  if (process.env.HALYARD_SKIP_BUILD === "1") {
    log("HALYARD_SKIP_BUILD=1: using existing wasm files");
    return;
  }
  for (const c of BUILD_DIRS) {
    log(`building contracts/${c}`);
    try {
      execFileSync("stellar", ["contract", "build", "--manifest-path", `contracts/${c}/Cargo.toml`], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      throw new Error(`stellar contract build failed for ${c}: ${String((e as { stderr?: Buffer }).stderr ?? "").slice(-1500)}`);
    }
  }
}

function writeSecrets(runId: string, secrets: Record<string, string>): string {
  const dir = `${ROOT}.secrets/demo`;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = `${dir}/${runId}.json`;
  writeFileSync(path, JSON.stringify({ network: "testnet", note: "testnet only, generated by npm run demo", ...secrets }), { mode: 0o600 });
  chmodSync(path, 0o600);
  return `.secrets/demo/${runId}.json`;
}

function must(o: TxOutcome, what: string): TxOutcome {
  if (o.status !== "SUCCESS") throw new Error(`${what} failed: ${o.status} ${o.txResult} ${o.hash}`);
  return o;
}

const bigintJson = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

// ------------------------------------------------------------------ main

async function main() {
  const started = new Date();
  const runId = started.toISOString().replace(/\.\d+Z$/, "Z").replace(/:/g, "-");
  log(`run ${runId} on testnet (${cfg.rpcUrl})`);
  const network = await chain.server.getNetwork();
  if (network.passphrase !== cfg.passphrase) throw new Error("RPC is not testnet");
  const latest = await chain.server.getLatestLedger();
  log(`protocol ${latest.protocolVersion}, ledger ${latest.sequence}`);

  build();

  // ---- 1. keys
  const user = Keypair.random(); // the user's existing G account; pays the owner's transactions
  const agentPayer = Keypair.random(); // pays the agent's transactions
  const agentKey = Keypair.random(); // Ed25519 agent key (not a Stellar account)
  const attacker = Keypair.random(); // holds a copy of the stolen agent key, pays its own fees
  const ownerSeed = randomBytes(32);
  const bOwnerSeed = randomBytes(32);
  const owner = mldsaKeyFromSeed(ownerSeed);
  const recipientA = Keypair.random().publicKey();
  const recipientC = Keypair.random().publicKey();
  const secretsPath = writeSecrets(runId, {
    userSecret: user.secret(),
    agentPayerSecret: agentPayer.secret(),
    agentSecret: agentKey.secret(),
    attackerSecret: attacker.secret(),
    ownerMlDsa65Seed: ownerSeed.toString("hex"),
    recipientBOwnerMlDsa65Seed: bOwnerSeed.toString("hex"),
  });
  log(`new testnet keys written to ${secretsPath} (not printed)`);

  record("setup", "Friendbot funds the user's G account (owner fee payer)", "friendbot", "✅", await chain.friendbot(user.publicKey()));
  record("setup", "Friendbot funds the agent fee payer", "friendbot", "✅", await chain.friendbot(agentPayer.publicKey()));
  record(
    "setup",
    "User creates recipient A, recipient C and the attacker account",
    "user",
    "✅",
    must(
      await chain.invoke(user, [
        Operation.createAccount({ destination: recipientA, startingBalance: RECIPIENT_START_BALANCE }),
        Operation.createAccount({ destination: recipientC, startingBalance: RECIPIENT_START_BALANCE }),
        Operation.createAccount({ destination: attacker.publicKey(), startingBalance: ATTACKER_START_BALANCE }),
      ]),
      "create accounts",
    ),
  );

  // ---- 1b. upload and deploy
  const wasm: Record<string, { hash: string; bytes: number }> = {};
  for (const [name, path] of Object.entries(WASM)) {
    const up = await uploadWasm(chain, user, `${ROOT}${path}`);
    wasm[name] = { hash: up.wasmHash, bytes: up.wasmBytes };
    record("deploy", `Upload ${name} wasm (${up.wasmBytes} bytes)`, "user", "✅", up.outcome);
  }
  const dep = async (name: string, hash: string, args: xdr.ScVal[] = []) => {
    const d = await deployContract(chain, user, hash, args);
    record("deploy", `Deploy ${name}`, "user", "✅", d.outcome, { note: d.contractId });
    return d.contractId;
  };
  const mldsaVerifier = await dep("ML-DSA verifier", wasm.mldsaVerifier.hash);
  const ed25519Verifier = await dep("Ed25519 verifier", wasm.ed25519Verifier.hash);
  const spendingLimitPolicy = await dep("spending limit policy", wasm.spendingLimitPolicy.hash);
  const allowlistPolicy = await dep("allowlist policy", wasm.allowlistPolicy.hash);
  const keyArgs = (k: Uint8Array) => [Address.fromString(mldsaVerifier).toScVal(), xdr.ScVal.scvBytes(Buffer.from(k))];
  const account = await dep("Halyard account (owner: ML-DSA-65)", wasm.account.hash, keyArgs(owner.keyData));
  // Recipient B is a contract: a second Halyard account instance (same code, its own ML-DSA owner).
  const recipientB = await dep("recipient B (a second Halyard account, contract recipient)", wasm.account.hash, keyArgs(mldsaKeyFromSeed(bOwnerSeed).keyData));

  const token = Asset.native().contractId(cfg.passphrase);
  const contracts: HalyardContracts = { mldsaVerifier, ed25519Verifier, spendingLimitPolicy, allowlistPolicy, account, token };
  const client = new HalyardClient(chain, contracts, user.publicKey());
  const recipientAMuxed = encodeMuxedAccountToAddress(encodeMuxedAccount(recipientA, "7"));
  const recipientBMuxed = encodeMuxedContractAddress(recipientB, "42");

  // ---- 2. migration
  record(
    "migrate",
    "Migration: user's G account → Halyard account, 1,000 XLM",
    "user (Ed25519 G account)",
    "✅",
    must(await chain.invoke(user, [transferOp(token, user.publicKey(), account, MIGRATE)]), "migration"),
  );
  const vaultAfterMigration = await client.balance(account);
  if (vaultAfterMigration !== MIGRATE) throw new Error(`vault holds ${vaultAfterMigration}, expected ${MIGRATE}`);

  // ---- 3. owner installs the agent rule (ML-DSA-65)
  const ownerKey = ownerSigner(owner);
  const added = await client.addAgentRule(ownerKey, user, {
    agentPublicKey: new Uint8Array(agentKey.rawPublicKey()),
    limit: LIMIT,
    periodLedgers: PERIOD_LEDGERS,
    recipients: [recipientA, recipientB],
    name: "demo agent",
  });
  record("grant", "Owner adds the agent rule (50 XLM / 120 ledgers, recipients A and B), ML-DSA-65 signature", "owner (ML-DSA-65)", "✅", added.outcome, {
    note: `rule id ${added.ruleId}`,
  });
  if (added.ruleId === null) throw new Error("no rule id returned");
  const ruleId = added.ruleId;
  const rulesAfterGrant = await client.rules();
  const allowlist = await client.allowlist(ruleId);
  const budget0 = await client.budget(ruleId);
  log(`rules: ${rulesAfterGrant.map((r) => `${r.id}:${r.name}:${r.context}`).join(" | ")}`);
  log(`allowlist: ${allowlist.recipients.join(", ")}; budget ${formatXlm(budget0.remaining)} / ${formatXlm(budget0.limit)} XLM per ${budget0.periodLedgers} ledgers`);

  // ---- 4–5. the agent
  const agent = new DemoAgent({ client, agentKey, feePayer: agentPayer, ruleId });
  await agent.init();
  const spend = { contract: spendingLimitPolicy, code: 3221 };
  const notListed = { contract: allowlistPolicy, code: 15 };
  const muxed = { contract: allowlistPolicy, code: 13 };

  recordPayment("agent", "agent (Ed25519)", await agent.pay({ label: "Agent pays A 20 XLM", to: recipientA, amount: xlm(20) }), "✅");
  recordPayment("agent", "agent (Ed25519)", await agent.pay({ label: "Agent pays B 25 XLM", to: recipientB, amount: xlm(25) }), "✅");
  const windowStart = steps[steps.length - 2].ledger ?? 0;

  const checkWindow = async (needOver: bigint) => {
    const b = await client.budget(ruleId);
    if (b.remaining >= needOver) {
      throw new Error(`spending window moved (remaining ${formatXlm(b.remaining)} XLM at ledger ${b.atLedger}); the limit step would not test the limit. Re-run the demo.`);
    }
  };
  await checkWindow(xlm(10));
  recordPayment("agent", "agent (Ed25519)", await agent.pay({ label: "Agent pays A 10 XLM more (over the 50 XLM limit)", to: recipientA, amount: xlm(10) }), "❌", [spend]);
  recordPayment("agent", "agent (Ed25519)", await agent.pay({ label: "Agent pays C 5 XLM (not on the allowlist)", to: recipientC, amount: xlm(5) }), "❌", [notListed]);
  recordPayment("agent", "agent (Ed25519)", await agent.pay({ label: "Agent pays A's muxed M address 1 XLM", to: recipientAMuxed, amount: xlm(1) }), "❌", [muxed]);
  recordPayment("agent", "agent (Ed25519)", await agent.pay({ label: "Agent pays B's muxed W address 1 XLM (CAP-84, Protocol 30)", to: recipientBMuxed, amount: xlm(1) }), "❌", [muxed]);

  // ---- 6. stolen agent key
  const thief = new DemoAgent({ client, agentKey: Keypair.fromSecret(agentKey.secret()), feePayer: attacker, ruleId, log: (m) => console.log(`[attacker] ${m}`) });
  await thief.init();
  const vaultBalance = await client.balance(account);
  await checkWindow(vaultBalance);
  recordPayment("stolen key", "attacker (stolen agent key)", await thief.pay({ label: `Stolen key: whole balance (${formatXlm(vaultBalance)} XLM) to A`, to: recipientA, amount: vaultBalance }), "❌", [spend]);
  // Both policies reject this one; the reported error comes from whichever policy runs first.
  recordPayment("stolen key", "attacker (stolen agent key)", await thief.pay({ label: `Stolen key: whole balance (${formatXlm(vaultBalance)} XLM) to the attacker`, to: attacker.publicKey(), amount: vaultBalance }), "❌", [spend, notListed]);
  const windowEnd = steps[steps.length - 1].ledger ?? 0;

  // ---- 7. revoke
  record("revoke", "Owner removes the agent rule, ML-DSA-65 signature", "owner (ML-DSA-65)", "✅", await client.removeRule(ownerKey, user, ruleId));
  const rulesAfterRevoke = await client.rules();
  recordPayment(
    "revoke",
    "agent (Ed25519)",
    await agent.pay({ label: "Agent pays A 1 XLM after revocation", to: recipientA, amount: xlm(1) }),
    "❌",
    [{ contract: account, code: 3000 }],
  );

  // ---- balances
  const balances = {
    account: await client.balance(account),
    recipientA: await client.balance(recipientA),
    recipientB: await client.balance(recipientB),
    recipientC: await client.balance(recipientC),
    attacker: await client.balance(attacker.publicKey()),
  };
  const expectedVault = MIGRATE - xlm(45);
  const balanceCheck = {
    account: { expected: expectedVault, actual: balances.account, ok: balances.account === expectedVault },
    recipientA: { expected: xlm(RECIPIENT_START_BALANCE) + xlm(20), actual: balances.recipientA, ok: balances.recipientA === xlm(RECIPIENT_START_BALANCE) + xlm(20) },
    recipientB: { expected: xlm(25), actual: balances.recipientB, ok: balances.recipientB === xlm(25) },
    recipientC: { expected: xlm(RECIPIENT_START_BALANCE), actual: balances.recipientC, ok: balances.recipientC === xlm(RECIPIENT_START_BALANCE) },
  };

  // ---- fees
  const fee = (filter: (s: ProofStep) => boolean) => {
    const xs = steps.filter(filter).map((s) => BigInt(s.feeChargedStroops));
    return { count: xs.length, totalStroops: xs.reduce((a, b) => a + b, 0n), maxStroops: xs.reduce((a, b) => (b > a ? b : a), 0n) };
  };
  const fees = {
    uploads: fee((s) => s.step.startsWith("Upload")),
    deploys: fee((s) => s.step.startsWith("Deploy")),
    migration: fee((s) => s.phase === "migrate"),
    ownerAddRule: fee((s) => s.phase === "grant"),
    ownerRemoveRule: fee((s) => s.phase === "revoke" && s.expected === "✅"),
    agentAccepted: fee((s) => s.actor.startsWith("agent") && s.expected === "✅"),
    agentRejected: fee((s) => (s.actor.startsWith("agent") || s.actor.startsWith("attacker")) && s.expected === "❌"),
  };

  const allMatched = steps.every((s) => s.matches) && Object.values(balanceCheck).every((b) => b.ok);
  const proof = {
    runId,
    network: "testnet",
    rpcUrl: cfg.rpcUrl,
    protocolVersion: latest.protocolVersion,
    startedAt: started.toISOString(),
    finishedAt: new Date().toISOString(),
    contracts: {
      mldsaVerifier,
      ed25519Verifier,
      spendingLimitPolicy,
      allowlistPolicy,
      account,
      nativeXlmSac: token,
      recipientB,
    },
    contractLinks: Object.fromEntries(
      Object.entries({ mldsaVerifier, ed25519Verifier, spendingLimitPolicy, allowlistPolicy, account, nativeXlmSac: token, recipientB }).map(([k, v]) => [k, explorer.contract(v)]),
    ),
    wasm,
    addresses: {
      userGAccount: user.publicKey(),
      agentFeePayer: agentPayer.publicKey(),
      agentPublicKey: agentKey.publicKey(),
      ownerKeyData: Buffer.from(owner.keyData).toString("hex"),
      recipientA,
      recipientAMuxed,
      recipientB,
      recipientBMuxed,
      recipientC,
      attacker: attacker.publicKey(),
    },
    agentRule: {
      id: ruleId,
      limitXlm: formatXlm(LIMIT),
      periodLedgers: PERIOD_LEDGERS,
      recipients: allowlist.recipients,
      rulesAfterGrant,
      rulesAfterRevoke,
      spendingWindowLedgers: { firstAgentTx: windowStart, lastStolenKeyTx: windowEnd, used: windowEnd - windowStart },
    },
    steps,
    balancesStroops: balances,
    balanceCheck,
    fees,
    summary: {
      steps: steps.length,
      matched: steps.filter((s) => s.matches).length,
      expectedRejections: steps.filter((s) => s.expected === "❌").length,
      allMatched,
    },
  };

  mkdirSync(`${ROOT}docs/proof`, { recursive: true });
  const json = JSON.stringify(proof, bigintJson, 2) + "\n";
  const proofFiles = REGRESSION ? [`docs/proof/regression-${runId}.json`] : [`docs/proof/${runId}.json`, "docs/proof/latest.json"];
  for (const f of proofFiles) writeFileSync(`${ROOT}${f}`, json);

  console.log("\n===== HALYARD DEMO =====");
  console.log("| # | Step | Expected | Actual | Code | Tx |");
  console.log("|---|---|---|---|---|---|");
  for (const s of steps) {
    console.log(`| ${s.n} | ${s.step} | ${s.expected} | ${s.actual}${s.matches ? "" : " ⚠"} | ${s.errorCode ?? ""} | ${short(s.txHash)} |`);
  }
  console.log(`\nBalances (XLM): account ${formatXlm(balances.account)}, A ${formatXlm(balances.recipientA)}, B ${formatXlm(balances.recipientB)}, C ${formatXlm(balances.recipientC)}`);
  console.log(`Proof: ${proofFiles.join(" and ")}`);
  if (!allMatched) {
    console.error("DEMO FAILED: at least one step or balance differs from the expectation");
    process.exit(1);
  }
  console.log(`DEMO PASSED: ${steps.length} transactions, ${proof.summary.expectedRejections} expected rejections, all on-chain.`);
}

main().catch((e) => {
  console.error("[demo] error:", e instanceof Error ? e.message : e);
  if (steps.length) {
    mkdirSync(`${ROOT}docs/proof`, { recursive: true });
    writeFileSync(`${ROOT}docs/proof/failed-run.json`, JSON.stringify({ error: String(e instanceof Error ? e.message : e), steps }, bigintJson, 2) + "\n");
    console.error("[demo] partial steps written to docs/proof/failed-run.json");
  }
  process.exit(1);
});

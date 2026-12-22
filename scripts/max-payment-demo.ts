// Per-payment cap demo on Stellar testnet:  npm run demo:max-payment
//
// A new vault on the shared contracts of config/testnet.json gets an agent rule with all three policies:
// spending limit (100 XLM per 17,280 ledgers, about 24 h), allowlist {A, B} and the max-payment policy (10 XLM per
// payment). Then the agent pays:
//
//   1. A 4 XLM                 below the cap                  ✅
//   2. B 10 XLM                exactly the cap                ✅
//   3. A 10.0000001 XLM        one stroop over the cap        ❌ on-chain (FAILED), code 111 MaxPaymentExceeded
//   4. C 5 XLM                 C is not on the allowlist      ❌ on-chain (FAILED), code 15 RecipientNotAllowed
//
// The budget never runs out (14 of 100 XLM spent), so the cap alone refuses 3 and the allowlist alone refuses 4.
// ❌ payments are signed by the agent and submitted anyway, so the chain refuses them (HalyardClient.agentTransferForced).
//
// The max-payment policy is shared like the other policies. If config/testnet.json has no `maxPayment` section yet,
// this script builds contracts/max-payment-policy with `stellar contract build`, uploads and deploys it, and records
// those steps; afterwards run `npm run config:gen`. Otherwise it reuses the configured contract after checking the
// wasm hash it runs on-chain.
//
// The showcase vault, latest.json and the other proof files are not touched. Result: docs/proof/max-payment-<date>.json
// (refuses to overwrite an existing file). Secrets: generated here, written to .secrets/max-payment/demo-<run id>.json
// (mode 0600, gitignored), never printed.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Address, Asset, Keypair, Operation, xdr } from "@stellar/stellar-sdk";
import {
  Chain,
  HalyardClient,
  agentSigner,
  deployContract,
  explorer,
  formatXlm,
  mldsaKeyFromSeed,
  ownerSigner,
  testnetConfig,
  transferOp,
  xlm,
  type TxOutcome,
} from "../packages/client/src/index.ts";
import { uploadWasm } from "../packages/client/src/node.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const WASM = "contracts/target/wasm32v1-none/release/halyard_max_payment_policy.wasm";
const LIMIT = xlm(100);
const PERIOD_LEDGERS = 17280; // about 24 h at 5 s per ledger
const MAX_PER_PAYMENT = xlm(10);
const DEPOSIT = xlm(200);
const START_BALANCE = "5";
const OVER_MAX_CODE = 111; // MaxPaymentExceeded, Halyard max-payment policy
const ALLOWLIST_CODE = 15; // RecipientNotAllowed, Halyard allowlist policy

const cfg = testnetConfig();
const chain = new Chain(cfg);
const token = Asset.native().contractId(cfg.passphrase);
const testnet = JSON.parse(readFileSync(`${ROOT}config/testnet.json`, "utf8")) as {
  reference: { mldsaVerifier: string; ed25519Verifier: string; spendingLimitPolicy: string; allowlistPolicy: string; accountWasmHash: string };
  maxPayment?: { policy: string; wasmHash: string };
};
const ref = testnet.reference;
const log = (...a: unknown[]) => console.log("[max-payment]", ...a);

interface Step {
  n: number;
  phase: "setup" | "payment";
  step: string;
  expected: "✅" | "❌";
  matches: boolean;
  txHash: string;
  ledger: number | null;
  time: string | null;
  status: string;
  expectedErrorCode: number | null;
  errorCodes: number[];
  feeChargedStroops: string;
  link: string;
}
const steps: Step[] = [];

type Recorded = Pick<TxOutcome, "hash" | "status" | "ledger" | "closedAt" | "feeCharged" | "contractErrors">;

/** Records a transaction and stops the demo if it did not end as expected. */
function record<T extends Recorded>(phase: Step["phase"], step: string, o: T, expectedErrorCode: number | null = null): T {
  const codes = [...new Set(o.contractErrors.map((e) => e.code))];
  const matches = expectedErrorCode === null ? o.status === "SUCCESS" : o.status === "FAILED" && codes[0] === expectedErrorCode;
  steps.push({
    n: steps.length + 1,
    phase,
    step,
    expected: expectedErrorCode === null ? "✅" : "❌",
    matches,
    txHash: o.hash,
    ledger: o.ledger,
    time: o.closedAt,
    status: o.status,
    expectedErrorCode,
    errorCodes: codes,
    feeChargedStroops: o.feeCharged.toString(),
    link: explorer.tx(o.hash),
  });
  log(`${matches ? "OK  " : "FAIL"} ${step}: ${o.status}${codes.length ? ` code ${codes.join(", ")}` : ""} ${o.hash}`);
  if (!matches) throw new Error(`${step}: ${o.status}${codes.length ? ` (codes ${codes.join(", ")})` : ""}, not as expected`);
  return o;
}

function saveSecrets(runId: string, secrets: Record<string, string>) {
  const file = `${ROOT}.secrets/max-payment/demo-${runId}.json`;
  mkdirSync(`${ROOT}.secrets/max-payment`, { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify({ network: "testnet", ...secrets }), { mode: 0o600 });
  chmodSync(file, 0o600);
}

/** The wasm hash a contract instance runs, read from its instance entry. */
async function wasmHashOf(contract: string): Promise<string> {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(contract).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const res = await chain.server.getLedgerEntries(key);
  const v = res.entries[0]?.val;
  if (!v || v.type !== "contractData" || v.contractData.val.type !== "scvContractInstance") throw new Error(`${contract}: no contract instance on the ledger`);
  const exe = v.contractData.val.instance.executable;
  if (exe.type !== "contractExecutableWasm") throw new Error(`${contract}: not a wasm contract`);
  return Buffer.from(exe.wasmHash.value).toString("hex");
}

async function main() {
  const started = new Date();
  const runId = started.toISOString().replace(/\.\d+Z$/, "Z").replace(/:/g, "-");
  const file = `docs/proof/max-payment-${started.toISOString().slice(0, 10)}.json`;
  if (existsSync(`${ROOT}${file}`)) {
    console.error(`${file} exists already: this demo writes one record per day (UTC) and never overwrites one. To run it again today, move that file out of docs/proof/ first.`);
    process.exit(1);
  }
  if ((await chain.server.getNetwork()).passphrase !== cfg.passphrase) throw new Error("RPC is not testnet");

  const user = Keypair.random();
  const agentPayer = Keypair.random();
  const agentKey = Keypair.random();
  const [a, b, c] = [Keypair.random(), Keypair.random(), Keypair.random()];
  const seed = randomBytes(32);
  const owner = mldsaKeyFromSeed(seed);
  saveSecrets(runId, {
    userSecret: user.secret(),
    agentPayerSecret: agentPayer.secret(),
    agentSecret: agentKey.secret(),
    ownerMlDsa65Seed: seed.toString("hex"),
  });
  log(`run ${runId}`);

  const [f1, f2] = await Promise.all([user, agentPayer].map((k) => chain.friendbot(k.publicKey())));
  record("setup", "Friendbot funds the owner's fee payer", f1);
  record("setup", "Friendbot funds the agent's fee payer", f2);
  record(
    "setup",
    "Create recipients A, B (allowlisted) and C (not allowlisted)",
    await chain.invoke(user, [a, b, c].map((k) => Operation.createAccount({ destination: k.publicKey(), startingBalance: START_BALANCE }))),
  );

  // ---- the max-payment policy (shared): deploy once, then reuse
  let policy: string;
  let wasm: { hash: string; bytes: number | null };
  let deployed: boolean;
  if (testnet.maxPayment) {
    policy = testnet.maxPayment.policy;
    const onchain = await wasmHashOf(policy);
    if (onchain !== testnet.maxPayment.wasmHash) throw new Error(`max-payment policy ${policy} runs ${onchain}, config says ${testnet.maxPayment.wasmHash}`);
    wasm = { hash: onchain, bytes: null };
    deployed = false;
    log(`reusing max-payment policy ${policy} (wasm ${onchain})`);
  } else {
    log("building contracts/max-payment-policy");
    execFileSync("stellar", ["contract", "build", "--manifest-path", "contracts/max-payment-policy/Cargo.toml"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
    const local = createHash("sha256").update(readFileSync(`${ROOT}${WASM}`)).digest("hex");
    const up = await uploadWasm(chain, user, `${ROOT}${WASM}`);
    if (up.wasmHash !== local) throw new Error("uploaded wasm hash differs from the local build");
    record("setup", `Upload the max-payment policy wasm (${up.wasmBytes} bytes)`, up.outcome);
    const dep = await deployContract(chain, user, up.wasmHash);
    record("setup", "Deploy the max-payment policy (shared, no constructor, no admin)", dep.outcome);
    policy = dep.contractId;
    if ((await wasmHashOf(policy)) !== up.wasmHash) throw new Error("deployed policy does not run the uploaded wasm");
    wasm = { hash: up.wasmHash, bytes: up.wasmBytes };
    deployed = true;
  }

  // ---- a new vault with an agent rule (three policies)
  const dep = await deployContract(chain, user, ref.accountWasmHash, [Address.fromString(ref.mldsaVerifier).toScVal(), xdr.ScVal.scvBytes(owner.keyData)]);
  record("setup", "Deploy the demo vault (shared account wasm, ML-DSA-65 owner)", dep.outcome);
  const vault = dep.contractId;
  record("setup", `Move ${formatXlm(DEPOSIT)} XLM into the vault`, await chain.invoke(user, [transferOp(token, user.publicKey(), vault, DEPOSIT)]));

  const contracts = {
    mldsaVerifier: ref.mldsaVerifier,
    ed25519Verifier: ref.ed25519Verifier,
    spendingLimitPolicy: ref.spendingLimitPolicy,
    allowlistPolicy: ref.allowlistPolicy,
    maxPaymentPolicy: policy,
    account: vault,
    token,
  };
  const client = new HalyardClient(chain, contracts, user.publicKey());
  const added = await client.addAgentRule(ownerSigner(owner), user, {
    agentPublicKey: new Uint8Array(agentKey.rawPublicKey()),
    limit: LIMIT,
    periodLedgers: PERIOD_LEDGERS,
    recipients: [a.publicKey(), b.publicKey()],
    maxPerPayment: MAX_PER_PAYMENT,
    name: "max-payment agent",
  });
  record(
    "setup",
    `Owner adds the agent rule (ML-DSA-65): ${formatXlm(LIMIT)} XLM per ${PERIOD_LEDGERS} ledgers, at most ${formatXlm(MAX_PER_PAYMENT)} XLM per payment, recipients A and B`,
    added.outcome,
  );
  if (added.ruleId === null) throw new Error("no rule id returned");
  const ruleId = added.ruleId;
  const rule = await client.rule(ruleId);
  if (!rule || rule.policies.length !== 3 || !rule.policies.includes(policy)) throw new Error("the agent rule does not have the three policies");
  const cap = await client.maxPayment(ruleId);
  if (cap !== MAX_PER_PAYMENT) throw new Error(`the policy stores a cap of ${cap}, expected ${MAX_PER_PAYMENT}`);
  log(`rule ${ruleId}: policies ${rule.policies.join(", ")}; cap read back ${formatXlm(cap)} XLM`);

  // ---- payments
  const agent = agentSigner(agentKey);
  const pay = (to: Keypair, amount: bigint) => client.agentTransfer(agent, agentPayer, ruleId, to.publicKey(), amount);
  const refuse = async (to: Keypair, amount: bigint) => {
    const probe = await client.probeAgentTransfer(agent, agentPayer.publicKey(), ruleId, a.publicKey(), 1n);
    return (await client.agentTransferForced(agent, agentPayer, ruleId, to.publicKey(), amount, probe)).outcome;
  };
  const balances = async () => {
    const [v, ba, bb, bc] = await Promise.all([vault, a.publicKey(), b.publicKey(), c.publicKey()].map((x) => client.balance(x)));
    return { vault: v, a: ba, b: bb, c: bc };
  };
  const before = await balances();
  const scenarios = [
    { n: 1, name: "Below the cap: A 4 XLM", to: a, amount: xlm(4), code: null },
    { n: 2, name: "Exactly the cap: B 10 XLM", to: b, amount: MAX_PER_PAYMENT, code: null },
    { n: 3, name: "One stroop over the cap: A 10.0000001 XLM", to: a, amount: MAX_PER_PAYMENT + 1n, code: OVER_MAX_CODE },
    { n: 4, name: "Recipient not on the allowlist: C 5 XLM (below the cap)", to: c, amount: xlm(5), code: ALLOWLIST_CODE },
  ] as const;
  const results = [];
  for (const s of scenarios) {
    const o = s.code === null ? await pay(s.to, s.amount) : await refuse(s.to, s.amount);
    record("payment", `${s.n}. ${s.name}`, o, s.code);
    results.push({ n: s.n, name: s.name, expected: s.code === null ? "✅" : "❌", to: s.to.publicKey(), amountStroops: s.amount.toString(), amountXlm: formatXlm(s.amount), expectedErrorCode: s.code, txHash: o.hash });
  }
  const after = await balances();
  const spent = xlm(4) + MAX_PER_PAYMENT;
  if (after.vault !== before.vault - spent || after.a !== before.a + xlm(4) || after.b !== before.b + MAX_PER_PAYMENT || after.c !== before.c) {
    throw new Error("the final balances differ from the expectation");
  }
  const budget = await client.budget(ruleId);
  if (budget.spent !== spent) throw new Error(`budget spent ${budget.spent}, expected ${spent}`);

  // ---- proof file
  const proof = {
    runId: `max-payment-${runId}`,
    kind: "max-payment demo: npm run demo:max-payment",
    network: "testnet",
    rpcUrl: cfg.rpcUrl,
    startedAt: started.toISOString(),
    finishedAt: new Date().toISOString(),
    description:
      "A new vault on the shared contracts. Its agent rule has three policies: OpenZeppelin spending limit, Halyard allowlist and the Halyard max-payment policy (a cap on each single payment). Rejected payments were signed by the agent and submitted anyway, so the chain refused them (FAILED).",
    vault,
    ruleId,
    maxPaymentPolicy: { contract: policy, wasmHash: wasm.hash, deployedInThisRun: deployed },
    contracts,
    wasm: { maxPaymentPolicy: wasm },
    addresses: {
      ownerFeePayer: user.publicKey(),
      agentFeePayer: agentPayer.publicKey(),
      agentPublicKey: agentKey.publicKey(),
      recipientA: a.publicKey(),
      recipientB: b.publicKey(),
      recipientC: c.publicKey(),
    },
    agentRule: {
      limitXlm: formatXlm(LIMIT),
      periodLedgers: PERIOD_LEDGERS,
      maxPerPaymentXlm: formatXlm(MAX_PER_PAYMENT),
      maxPerPaymentStroops: MAX_PER_PAYMENT.toString(),
      recipients: [a.publicKey(), b.publicKey()],
      policies: rule.policies,
    },
    scenarios: results,
    steps,
    budgetAfter: { spentXlm: formatXlm(budget.spent), remainingXlm: formatXlm(budget.remaining), atLedger: budget.atLedger },
    balancesXlm: { vault: formatXlm(after.vault), recipientA: formatXlm(after.a), recipientB: formatXlm(after.b), recipientC: formatXlm(after.c) },
  };
  writeFileSync(`${ROOT}${file}`, JSON.stringify(proof, null, 2) + "\n");

  console.log("\n===== HALYARD MAX-PAYMENT DEMO =====");
  console.log(`Vault ${vault}, rule ${ruleId}: ${formatXlm(LIMIT)} XLM per ${PERIOD_LEDGERS} ledgers, at most ${formatXlm(MAX_PER_PAYMENT)} XLM per payment, A and B allowed`);
  console.log(`Max-payment policy ${policy} (wasm ${wasm.hash})${deployed ? ", deployed in this run" : ""}\n`);
  console.log("| # | Step | Expected | Status | Code | Tx |");
  console.log("|---|---|---|---|---|---|");
  for (const s of steps) console.log(`| ${s.n} | ${s.step} | ${s.expected} | ${s.status} | ${s.errorCodes.join(", ")} | ${explorer.tx(s.txHash)} |`);
  console.log(`\nBudget: ${formatXlm(budget.spent)} of ${formatXlm(LIMIT)} XLM spent. Proof: ${file}`);
  if (deployed) console.log("New policy deployed: run npm run config:gen, then npm run config:check.");
}

await main();

// x402 demo on Stellar testnet:  npm run x402:demo
//
// An agent buys from a paid HTTP endpoint with a Halyard vault as the payer. A local facilitator and local resource
// servers run on 127.0.0.1 for the length of the demo. The facilitator uses the official @x402/stellar 2.34.0 verifier
// with our patch (patches/, docs/SPIKE.md section 13); the hosted facilitators we tried refuse these payments.
//
//   1. price inside the limit, allowlisted seller      -> settled on-chain, the endpoint returns its content
//   2. same endpoint, same price, over the limit       -> refused
//   3. an endpoint that asks for another payTo address -> refused
//
// x402 refusals happen in the facilitator's simulation: nothing is sent, so there is no transaction. To show that the
// chain refuses too, the demo then submits the same transfer directly, outside x402, and expects a FAILED transaction.
//
// Each run makes a new vault on the shared contracts of config/testnet.json. The showcase vault and latest.json are not
// touched. Result: docs/proof/x402-<date>.json. X402_MAX_FEE_STROOPS changes the facilitator's fee ceiling.
// Secrets: generated here, written to .secrets/x402/demo-<run id>.json (mode 0600, gitignored), never printed.
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Address, Asset, Keypair, Operation, StrKey, Transaction, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { ExactStellarScheme as PublishedScheme } from "@x402/stellar/exact/facilitator";
import {
  Chain,
  HalyardClient,
  SimulationError,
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
} from "../../packages/client/src/index.ts";
import { buy, type Purchase, type VaultPayer } from "./client.ts";
import { PATCH, UPSTREAM, loadPatchedScheme, maxFeeStroops } from "./patched-verifier.ts";
import { facilitatorSigner, startFacilitator, startResourceServer, type RunningServer } from "./servers.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const LIMIT = xlm(10);
const PERIOD_LEDGERS = 17280; // about 24 h at 5 s per ledger
const DEPOSIT = xlm(100);
const FIRST_PAYMENT = xlm(1);
const PRICE = xlm(6); // 1 + 6 fits in the limit of 10, 1 + 6 + 6 does not
const OTHER_PRICE = xlm(1); // inside the remaining budget, so only the allowlist can refuse it
const START_BALANCE = "10";
const LIMIT_CODE = 3221; // SpendingLimitExceeded, OpenZeppelin spending limit policy
const ALLOWLIST_CODE = 15; // RecipientNotAllowed, Halyard allowlist policy

const cfg = testnetConfig();
const chain = new Chain(cfg);
const token = Asset.native().contractId(cfg.passphrase);
const ref = (
  JSON.parse(readFileSync(`${ROOT}config/testnet.json`, "utf8")) as {
    reference: { mldsaVerifier: string; ed25519Verifier: string; spendingLimitPolicy: string; allowlistPolicy: string; accountWasmHash: string };
  }
).reference;
const log = (...a: unknown[]) => console.log("[x402]", ...a);

// ------------------------------------------------------------------ records

interface Step {
  n: number;
  phase: "setup" | "x402" | "direct";
  step: string;
  expected: "✅" | "❌";
  matches: boolean;
  txHash: string;
  ledger: number | null;
  time: string | null;
  status: string;
  expectedErrorCode: number | null;
  feeChargedStroops: string;
  link: string;
}
const steps: Step[] = [];

type Recorded = Pick<TxOutcome, "hash" | "status" | "ledger" | "closedAt" | "feeCharged" | "contractErrors">;

/** Records a transaction and stops the demo if it did not end as expected. */
function record<T extends Recorded>(phase: Step["phase"], step: string, o: T, expectedErrorCode: number | null = null): T {
  const codes = o.contractErrors.map((e) => e.code);
  const matches = expectedErrorCode === null ? o.status === "SUCCESS" : o.status === "FAILED" && codes.includes(expectedErrorCode);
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
    feeChargedStroops: o.feeCharged.toString(),
    link: explorer.tx(o.hash),
  });
  log(`${matches ? "OK  " : "FAIL"} ${step}: ${o.status}${codes.length ? ` code ${codes.join(", ")}` : ""} ${o.hash}`);
  if (!matches) throw new Error(`${step}: ${o.status}, not as expected`);
  return o;
}

interface Inspection {
  /** Resource fee and contract events of our own enforcing simulation, or the error codes that made it fail. */
  readonly simulatedFeeStroops: string | null;
  readonly events: string[];
  readonly errorCodes: number[];
}

interface Scenario {
  n: number;
  name: string;
  expected: "✅" | "❌";
  offer: { amountXlm: string; payTo: string };
  httpStatus: { withoutPayment: number; withPayment: number };
  /** Where the decision was made. */
  decidedBy: string;
  refusal: string | null;
  simulation: Inspection;
  settlementTx: string | null;
  /** ❌ only: the same transfer submitted directly, not through x402. */
  separateDirectTx: string | null;
  content?: unknown;
}

/** Read-only: simulates the signed payment the way the facilitator does. */
async function inspectPayment(p: PaymentPayload): Promise<Inspection> {
  const tx = new Transaction((p.payload as { transaction: string }).transaction, cfg.passphrase);
  try {
    const sim = await chain.simulate(tx, "enforce");
    const events: string[] = [];
    for (const { event } of sim.events) {
      if (event.type.name !== "contract" || event.body.type !== "v0" || !event.contractId) continue;
      events.push(`${String(scValToNative(event.body.v0.topics[0]))} (${StrKey.encodeContract(event.contractId.value)})`);
    }
    return { simulatedFeeStroops: sim.minResourceFee, events, errorCodes: [] };
  } catch (e) {
    if (!(e instanceof SimulationError)) throw e;
    return { simulatedFeeStroops: null, events: [], errorCodes: e.contractCodes };
  }
}

function saveSecrets(runId: string, secrets: Record<string, string>) {
  const file = `${ROOT}.secrets/x402/demo-${runId}.json`;
  mkdirSync(`${ROOT}.secrets/x402`, { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify({ network: "testnet", ...secrets }), { mode: 0o600 });
  chmodSync(file, 0o600);
}

// ------------------------------------------------------------------ main

const servers: RunningServer[] = [];

async function main() {
  const started = new Date();
  const runId = started.toISOString().replace(/\.\d+Z$/, "Z").replace(/:/g, "-");
  if ((await chain.server.getNetwork()).passphrase !== cfg.passphrase) throw new Error("RPC is not testnet");
  const maxFee = maxFeeStroops();
  const PatchedScheme = await loadPatchedScheme();
  log(`run ${runId}: ${UPSTREAM.package} ${UPSTREAM.version} + ${PATCH.file}, fee ceiling ${maxFee} stroops`);

  // ---- a new vault with an agent rule
  const user = Keypair.random();
  const agentPayer = Keypair.random();
  const agentKey = Keypair.random();
  const facilitatorKey = Keypair.random();
  const seller = Keypair.random();
  const otherSeller = Keypair.random();
  const seed = randomBytes(32);
  const owner = mldsaKeyFromSeed(seed);
  saveSecrets(runId, {
    userSecret: user.secret(),
    agentPayerSecret: agentPayer.secret(),
    agentSecret: agentKey.secret(),
    facilitatorSecret: facilitatorKey.secret(),
    sellerSecret: seller.secret(),
    otherSellerSecret: otherSeller.secret(),
    ownerMlDsa65Seed: seed.toString("hex"),
  });

  const [f1, f2, f3] = await Promise.all([user, agentPayer, facilitatorKey].map((k) => chain.friendbot(k.publicKey())));
  record("setup", "Friendbot funds the owner's fee payer", f1);
  record("setup", "Friendbot funds the agent's fee payer (direct transactions only)", f2);
  record("setup", "Friendbot funds the facilitator account", f3);
  record(
    "setup",
    "Create the two seller accounts",
    await chain.invoke(user, [seller, otherSeller].map((k) => Operation.createAccount({ destination: k.publicKey(), startingBalance: START_BALANCE }))),
  );
  const dep = await deployContract(chain, user, ref.accountWasmHash, [Address.fromString(ref.mldsaVerifier).toScVal(), xdr.ScVal.scvBytes(owner.keyData)]);
  record("setup", "Deploy the demo vault (ML-DSA-65 owner)", dep.outcome);
  const vault = dep.contractId;
  record("setup", `Move ${formatXlm(DEPOSIT)} XLM into the vault`, await chain.invoke(user, [transferOp(token, user.publicKey(), vault, DEPOSIT)]));

  const contracts = {
    mldsaVerifier: ref.mldsaVerifier,
    ed25519Verifier: ref.ed25519Verifier,
    spendingLimitPolicy: ref.spendingLimitPolicy,
    allowlistPolicy: ref.allowlistPolicy,
    account: vault,
    token,
  };
  const client = new HalyardClient(chain, contracts, user.publicKey());
  const added = await client.addAgentRule(ownerSigner(owner), user, {
    agentPublicKey: new Uint8Array(agentKey.rawPublicKey()),
    limit: LIMIT,
    periodLedgers: PERIOD_LEDGERS,
    recipients: [seller.publicKey()],
    name: "x402 demo agent",
  });
  record("setup", `Owner adds the agent rule: ${formatXlm(LIMIT)} XLM per ${PERIOD_LEDGERS} ledgers, one allowed recipient`, added.outcome);
  if (added.ruleId === null) throw new Error("no rule id returned");
  const ruleId = added.ruleId;
  const agent = agentSigner(agentKey);
  // The first agent payment also pays one-time rent, far above any sensible facilitator ceiling. It is therefore made
  // directly; the x402 payments after it cost the usual fee.
  const first = record(
    "setup",
    `Agent's first payment, ${formatXlm(FIRST_PAYMENT)} XLM, sent directly (pays the one-time rent)`,
    await client.agentTransfer(agent, agentPayer, ruleId, seller.publicKey(), FIRST_PAYMENT),
  );

  // ---- local servers
  const schemeOptions = { rpcConfig: { url: cfg.rpcUrl, horizonUrl: cfg.horizonUrl }, maxTransactionFeeStroops: maxFee };
  const signer = facilitatorSigner(facilitatorKey.secret());
  const facilitator = await startFacilitator(new PatchedScheme([signer], schemeOptions));
  servers.push(facilitator);
  const content = async () => {
    const l = await chain.server.getLatestLedger();
    return { report: "Stellar testnet status", ledger: l.sequence, protocolVersion: l.protocolVersion };
  };
  const offer = { facilitatorUrl: facilitator.url, asset: token, content };
  const shop = await startResourceServer({ ...offer, amount: PRICE, payTo: seller.publicKey() });
  servers.push(shop);
  const otherShop = await startResourceServer({ ...offer, amount: OTHER_PRICE, payTo: otherSeller.publicKey() });
  servers.push(otherShop);
  log(`facilitator ${facilitator.url}, resource server ${shop.url}/report, the same endpoint with another payTo ${otherShop.url}/report`);

  // ---- the three purchases
  const payer: VaultPayer = { chain, vault, ed25519Verifier: ref.ed25519Verifier, agent, ruleId, sourceAccount: agentPayer.publicKey() };
  const balances = async () => {
    const [inVault, atSeller, atOtherSeller] = await Promise.all([vault, seller.publicKey(), otherSeller.publicKey()].map((a) => client.balance(a)));
    return { vault: inVault, seller: atSeller, otherSeller: atOtherSeller };
  };
  const attempt = async (url: string, alsoAsk?: (p: PaymentPayload, r: PaymentRequirements) => Promise<void>) => {
    let simulation: Inspection = { simulatedFeeStroops: null, events: [], errorCodes: [] };
    const callsBefore = facilitator.calls.length;
    const before = await balances();
    const purchase = await buy(`${url}/report`, payer, async (p, r) => {
      simulation = await inspectPayment(p);
      await alsoAsk?.(p, r);
    });
    return { purchase, simulation, calls: facilitator.calls.slice(callsBefore), before, after: await balances() };
  };
  const scenarios: Scenario[] = [];
  const common = (n: number, name: string, p: Purchase, simulation: Inspection) => ({
    n,
    name,
    offer: { amountXlm: formatXlm(BigInt(p.requirements.amount)), payTo: p.requirements.payTo },
    httpStatus: { withoutPayment: p.offerStatus, withPayment: p.status },
    refusal: p.refusal,
    simulation,
  });

  // 1. inside the limit. The same signed payment is also shown to the unmodified verifier (verify only).
  const published = new PublishedScheme([signer], schemeOptions);
  let publishedVerdict = "";
  const ok = await attempt(shop.url, async (p, r) => {
    const v = await published.verify(p, r);
    publishedVerdict = v.isValid ? "valid" : (v.invalidReason ?? "invalid");
  });
  log(`1. simulated fee ${ok.simulation.simulatedFeeStroops} stroops; events: ${ok.simulation.events.map((e) => e.split(" ")[0]).join(", ")}`);
  log(`1. unmodified ${UPSTREAM.version} verifier on this payment: ${publishedVerdict}`);
  if (ok.purchase.status !== 200 || !ok.purchase.transaction) {
    const hint = ok.purchase.refusal?.endsWith("fee_exceeds_maximum") ? ` (simulated ${ok.simulation.simulatedFeeStroops}, ceiling ${maxFee}: raise X402_MAX_FEE_STROOPS)` : "";
    throw new Error(`scenario 1: HTTP ${ok.purchase.status}, ${ok.purchase.refusal ?? "no settlement"}${hint}`);
  }
  const settled = await chain.server.getTransaction(ok.purchase.transaction);
  if (settled.status !== "SUCCESS") throw new Error(`scenario 1: settlement is ${settled.status}`);
  const settledFee = BigInt(settled.resultXdr.feeCharged.toString());
  record("x402", `x402 settlement: the agent buys the report for ${formatXlm(PRICE)} XLM`, {
    hash: ok.purchase.transaction,
    status: "SUCCESS",
    ledger: settled.ledger,
    closedAt: new Date(settled.createdAt * 1000).toISOString(),
    feeCharged: settledFee,
    contractErrors: [],
  });
  if (ok.after.vault !== ok.before.vault - PRICE || ok.after.seller !== ok.before.seller + PRICE) {
    throw new Error("scenario 1: the balances do not match the price");
  }
  log(`1. ✅ HTTP ${ok.purchase.offerStatus} → ${ok.purchase.status}, content ${JSON.stringify(ok.purchase.body)}`);
  scenarios.push({
    ...common(1, "Price inside the limit, allowlisted payTo", ok.purchase, ok.simulation),
    expected: "✅",
    decidedBy: "settled on-chain by the local facilitator",
    settlementTx: ok.purchase.transaction,
    separateDirectTx: null,
    content: ok.purchase.body,
  });

  // 2 and 3. refused at /verify, then the same transfer sent directly.
  const refuse = async (n: number, name: string, url: string, code: number, to: string, amount: bigint) => {
    const r = await attempt(url);
    const p = r.purchase;
    const settleCalls = r.calls.filter((c) => c.path === "/settle").length;
    const moved = r.before.vault !== r.after.vault || r.before.seller !== r.after.seller || r.before.otherSeller !== r.after.otherSeller;
    if (p.status !== 402 || p.transaction || settleCalls || moved) throw new Error(`scenario ${n}: expected a refusal without settlement, got HTTP ${p.status}`);
    if (!p.refusal?.endsWith("simulation_failed") || !r.simulation.errorCodes.includes(code)) {
      throw new Error(`scenario ${n}: refused with ${p.refusal}, contract codes ${r.simulation.errorCodes.join(", ") || "none"}, expected ${code}`);
    }
    log(`${n}. ❌ HTTP ${p.offerStatus} → ${p.status}, facilitator /verify: ${p.refusal}, contract code ${code}; nothing sent, balances unchanged`);
    const probe = await client.probeAgentTransfer(agent, agentPayer.publicKey(), ruleId, seller.publicKey(), xlm("0.1"));
    const direct = await client.agentTransferForced(agent, agentPayer, ruleId, to, amount, probe);
    record("direct", `Not x402: the transfer of scenario ${n}, submitted directly`, direct.outcome, code);
    scenarios.push({
      ...common(n, name, p, r.simulation),
      expected: "❌",
      decidedBy: "facilitator /verify: a vault policy fails the simulation, no transaction is sent",
      settlementTx: null,
      separateDirectTx: direct.outcome.hash,
    });
  };
  await refuse(2, "Same endpoint and price again: over the spending limit", shop.url, LIMIT_CODE, seller.publicKey(), PRICE);
  await refuse(3, "Endpoint with a payTo that is not on the allowlist", otherShop.url, ALLOWLIST_CODE, otherSeller.publicKey(), OTHER_PRICE);

  // ---- proof file
  const end = await balances();
  if (end.vault !== DEPOSIT - FIRST_PAYMENT - PRICE || end.seller !== xlm(START_BALANCE) + FIRST_PAYMENT + PRICE || end.otherSeller !== xlm(START_BALANCE)) {
    throw new Error("the final balances differ from the expectation");
  }
  const file = `docs/proof/x402-${started.toISOString().slice(0, 10)}.json`;
  const proof = {
    runId: `x402-${runId}`,
    kind: "x402 demo with a local, patched facilitator: npm run x402:demo",
    network: "testnet",
    rpcUrl: cfg.rpcUrl,
    startedAt: started.toISOString(),
    finishedAt: new Date().toISOString(),
    description:
      "A Halyard agent pays an x402 v2 endpoint. The facilitator and the resource servers ran on 127.0.0.1. The facilitator is the official verifier with our patch; the unmodified package refuses the same payment (unmodifiedVerifier). Steps of phase `direct` are ordinary transactions sent outside x402 to show that the chain refuses the same transfers.",
    facilitator: {
      package: UPSTREAM.package,
      version: UPSTREAM.version,
      commit: UPSTREAM.commit,
      patch: PATCH.file,
      account: facilitatorKey.publicKey(),
      maxTransactionFeeStroops: maxFee,
    },
    vault,
    ruleId,
    contracts,
    addresses: {
      ownerFeePayer: user.publicKey(),
      agentFeePayer: agentPayer.publicKey(),
      agentPublicKey: agentKey.publicKey(),
      seller: seller.publicKey(),
      otherSeller: otherSeller.publicKey(),
    },
    agentRule: { limitXlm: formatXlm(LIMIT), periodLedgers: PERIOD_LEDGERS, recipients: [seller.publicKey()] },
    fees: {
      firstDirectPaymentChargedStroops: first.feeCharged.toString(),
      x402SimulatedStroops: ok.simulation.simulatedFeeStroops,
      x402ChargedStroops: settledFee.toString(),
    },
    unmodifiedVerifier: { scenario: 1, maxTransactionFeeStroops: maxFee, verdict: publishedVerdict },
    scenarios,
    steps,
    balancesXlm: { vault: formatXlm(end.vault), seller: formatXlm(end.seller), otherSeller: formatXlm(end.otherSeller) },
  };
  writeFileSync(`${ROOT}${file}`, JSON.stringify(proof, null, 2) + "\n");

  console.log("\n===== HALYARD x402 DEMO =====");
  console.log("| # | Scenario | Price (XLM) | HTTP | Decided by | x402 settlement | Separate direct tx |");
  console.log("|---|---|---|---|---|---|---|");
  for (const s of scenarios) {
    const http = `${s.httpStatus.withoutPayment} → ${s.httpStatus.withPayment}`;
    console.log(`| ${s.n} ${s.expected} | ${s.name} | ${s.offer.amountXlm} | ${http} | ${s.decidedBy} | ${s.settlementTx ?? "none"} | ${s.separateDirectTx ?? ""} |`);
  }
  console.log(`\nFees (stroops): x402 payment simulated ${ok.simulation.simulatedFeeStroops}, charged ${settledFee}; first payment on the rule ${first.feeCharged}`);
  console.log(`Proof: ${file}`);
}

// The verifier logs a refused simulation with its full event log; keep the first line.
const consoleError = console.error;
console.error = (...a: unknown[]) => consoleError(a.map(String).join(" ").split("\n")[0].slice(0, 200));

try {
  await main();
} catch (e) {
  console.error(`[x402] DEMO FAILED: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  await Promise.all(servers.map((s) => s.close()));
  if (servers.length) log(`${servers.length} local servers closed`);
}

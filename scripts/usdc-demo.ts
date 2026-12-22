// USDC demo on Stellar testnet:  npm run demo:usdc
//
// The same contracts as everywhere else, with an agent rule bound to Circle's testnet USDC instead of XLM. The script
// buys 5 USDC with test XLM on the testnet DEX (scripts/usdc-dex.ts), so it needs no faucet, account or key. A new vault
// gets the USDC (and 5 XLM, so that scenario 5 fails because of the rule and not for lack of XLM) and one agent rule:
// 3 USDC per 17,280 ledgers (about 24 h), at most 2 USDC per payment, recipients A and B. Then:
//
//   1. A 2 USDC                within the limit, exactly the cap       ✅
//   2. A 2.0000001 USDC        over the cap                            ❌ 111 MaxPaymentExceeded (Halyard max-payment)
//   3. B 1.5 USDC              below the cap, over what is left (1)    ❌ 3221 SpendingLimitExceeded (OZ spending limit)
//   4. C 0.5 USDC              not on the allowlist                    ❌ 15 RecipientNotAllowed (Halyard allowlist)
//   5. A 1 XLM, same rule      the rule is for USDC only               ❌ 3002 UnvalidatedContext (OZ account)
//   6. The owner removes the rule                                      ✅
//   7. A 0.5 USDC              no rule any more                        ❌ 3000 ContextRuleNotFound (OZ account)
//
// ❌ payments are signed by the agent and submitted anyway, so the chain refuses them (FAILED). For each one the script
// checks the error code and the contract that raised it.
//
//   npm run demo:usdc -- --wallet    uses the USDC of the account from `npm run usdc:wallet` (for example from Circle's
//                                    faucet) instead of the DEX
//
// Result: docs/proof/usdc-<date>.json, or docs/proof/repeat-usdc-<run id>.json if that exists; proof files are never
// overwritten. Secrets: generated here, written to .secrets/usdc/demo-<run id>.json (mode 0600, gitignored), never printed.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Address, Keypair, Operation, xdr } from "@stellar/stellar-sdk";
import {
  Chain,
  HalyardClient,
  RecipientCannotReceiveError,
  agentSigner,
  deployContract,
  explorer,
  mldsaKeyFromSeed,
  ownerSigner,
  testnetConfig,
  tokenInfo,
  transferOp,
  type ContractError,
  type TxOutcome,
} from "../packages/client/src/index.ts";
import { assertTestnet, buyUsdc, quoteUsdc } from "./usdc-dex.ts";
import { savedWallet } from "./usdc-wallet.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const cfg = testnetConfig();
const chain = new Chain(cfg);
const USDC = tokenInfo("USDC", cfg.passphrase);
const XLM = tokenInfo("XLM", cfg.passphrase);
const usdc = USDC.parse;
const show = (v: bigint) => `${USDC.format(v)} USDC`;

const LIMIT = usdc(3);
const PERIOD_LEDGERS = 17280; // about 24 h at 5 s per ledger
const MAX_PER_PAYMENT = usdc(2);
const DEPOSIT = usdc(5);
const VAULT_XLM = XLM.parse(5);
const SEND_MAX = XLM.parse(100); // the most the purchase may cost

const testnet = JSON.parse(readFileSync(`${ROOT}config/testnet.json`, "utf8")) as {
  reference: { mldsaVerifier: string; ed25519Verifier: string; spendingLimitPolicy: string; allowlistPolicy: string; accountWasmHash: string };
  maxPayment: { policy: string };
};
const ref = testnet.reference;
const log = (...a: unknown[]) => console.log("[usdc]", ...a);

interface Step {
  n: number;
  phase: "setup" | "payment" | "revocation";
  step: string;
  expected: "✅" | "❌";
  matches: boolean;
  txHash: string;
  ledger: number | null;
  time: string | null;
  status: string;
  expectedErrorCode: number | null;
  errorCodes: number[];
  /** The contract that raised the first error. */
  errorContract: string | null;
  feeChargedStroops: string;
  link: string;
}
const steps: Step[] = [];

/** Records a transaction and stops the demo if it did not end as expected. */
function record(phase: Step["phase"], step: string, o: TxOutcome, want: ContractError | null = null): TxOutcome {
  const first = o.contractErrors[0] ?? null;
  const matches = want === null ? o.status === "SUCCESS" : o.status === "FAILED" && first?.code === want.code && first.contract === want.contract;
  steps.push({
    n: steps.length + 1,
    phase,
    step,
    expected: want === null ? "✅" : "❌",
    matches,
    txHash: o.hash,
    ledger: o.ledger,
    time: o.closedAt,
    status: o.status,
    expectedErrorCode: want?.code ?? null,
    errorCodes: [...new Set(o.contractErrors.map((e) => e.code))],
    errorContract: first?.contract ?? null,
    feeChargedStroops: o.feeCharged.toString(),
    link: explorer.tx(o.hash),
  });
  const code = first ? ` code ${first.code} from ${first.contract}` : "";
  log(`${matches ? "OK  " : "FAIL"} ${step}: ${o.status}${code} ${o.hash}`);
  if (!matches) throw new Error(`${step}: ${o.status}${code}, not as expected`);
  return o;
}

function saveSecrets(runId: string, secrets: Record<string, string>) {
  const file = `${ROOT}.secrets/usdc/demo-${runId}.json`;
  mkdirSync(`${ROOT}.secrets/usdc`, { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify({ network: "testnet", ...secrets }), { mode: 0o600 });
  chmodSync(file, 0o600);
}

async function main(args: string[]) {
  if (args.some((a) => a !== "--wallet")) throw new Error("usage: npm run demo:usdc [-- --wallet]");
  const started = new Date();
  const runId = started.toISOString().replace(/\.\d+Z$/, "Z").replace(/:/g, "-");
  const daily = `docs/proof/usdc-${started.toISOString().slice(0, 10)}.json`;
  const file = existsSync(`${ROOT}${daily}`) ? `docs/proof/repeat-usdc-${runId}.json` : daily;

  // Before anything is created: testnet only, and is there USDC to be had?
  await assertTestnet(chain);
  const wallet = args.includes("--wallet") ? savedWallet() : null;
  if (args.includes("--wallet")) {
    if (!wallet) throw new Error("no saved wallet: run npm run usdc:wallet first");
    const line = await new HalyardClient(chain, { ...ref, account: USDC.contract, token: USDC.contract }, wallet.publicKey()).balance(wallet.publicKey());
    if (line < DEPOSIT) throw new Error(`the wallet ${wallet.publicKey()} holds ${show(line)}, the demo needs ${show(DEPOSIT)}`);
  } else {
    const q = await quoteUsdc(chain, DEPOSIT, SEND_MAX);
    log(`the testnet DEX sells ${show(DEPOSIT)} for ${XLM.format(q.cost)} XLM`);
  }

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
  const setup = await chain.buildTx(
    user.publicKey(),
    [a, b, c].flatMap((k) => [
      Operation.createAccount({ destination: k.publicKey(), startingBalance: "5" }),
      Operation.changeTrust({ asset: USDC.asset, source: k.publicKey() }),
    ]),
    "1000",
  );
  setup.sign(a, b, c);
  record("setup", "Create recipients A, B (allowlisted) and C (not allowlisted), each with a USDC trustline", await chain.send(setup, user));

  // ---- 5 USDC: bought on the testnet DEX, or from the saved wallet
  let purchase: Record<string, string> | null = null;
  if (!wallet) {
    record("setup", "The owner's fee payer adds a USDC trustline", await chain.invoke(user, [Operation.changeTrust({ asset: USDC.asset })]));
    const { quote, outcome } = await buyUsdc(chain, user, DEPOSIT, SEND_MAX);
    record("setup", `Buy ${show(DEPOSIT)} with test XLM on the testnet DEX (pathPaymentStrictReceive)`, outcome);
    purchase = { txHash: outcome.hash, buyer: user.publicKey(), amountUsdc: USDC.format(DEPOSIT), quotedXlm: XLM.format(quote.cost), sendMaxXlm: XLM.format(SEND_MAX) };
  }

  // ---- a new vault, funded, with an agent rule for USDC
  const dep = await deployContract(chain, user, ref.accountWasmHash, [Address.fromString(ref.mldsaVerifier).toScVal(), xdr.ScVal.scvBytes(owner.keyData)]);
  record("setup", "Deploy the demo vault (shared account wasm, ML-DSA-65 owner)", dep.outcome);
  const vault = dep.contractId;
  const source = wallet ?? user;
  record("setup", `Move ${show(DEPOSIT)} into the vault`, await chain.invoke(source, [transferOp(USDC.contract, source.publicKey(), vault, DEPOSIT)]));
  record("setup", `Move ${XLM.format(VAULT_XLM)} XLM into the vault (for scenario 5)`, await chain.invoke(user, [transferOp(XLM.contract, user.publicKey(), vault, VAULT_XLM)]));

  const contracts = {
    mldsaVerifier: ref.mldsaVerifier,
    ed25519Verifier: ref.ed25519Verifier,
    spendingLimitPolicy: ref.spendingLimitPolicy,
    allowlistPolicy: ref.allowlistPolicy,
    maxPaymentPolicy: testnet.maxPayment.policy,
    account: vault,
    token: XLM.contract,
  };
  const client = new HalyardClient(chain, contracts, user.publicKey());
  const added = await client.addAgentRule(ownerSigner(owner), user, {
    agentPublicKey: new Uint8Array(agentKey.rawPublicKey()),
    token: USDC.contract,
    limit: LIMIT,
    periodLedgers: PERIOD_LEDGERS,
    recipients: [a.publicKey(), b.publicKey()],
    maxPerPayment: MAX_PER_PAYMENT,
    name: "usdc agent",
  });
  record(
    "setup",
    `Owner adds the USDC agent rule (ML-DSA-65): ${show(LIMIT)} per ${PERIOD_LEDGERS} ledgers, at most ${show(MAX_PER_PAYMENT)} per payment, recipients A and B`,
    added.outcome,
  );
  if (added.ruleId === null) throw new Error("no rule id returned");
  const ruleId = added.ruleId;
  const rule = await client.rule(ruleId);
  if (!rule || rule.policies.length !== 3) throw new Error("the agent rule does not have the three policies");
  if ((await client.maxPayment(ruleId)) !== MAX_PER_PAYMENT) throw new Error("the stored cap differs");

  // ---- payments
  const agent = agentSigner(agentKey);
  const refuse = async (to: Keypair, amount: bigint, token: string) => {
    return (await client.agentTransferForced(agent, agentPayer, ruleId, to.publicKey(), amount, probe, token)).outcome;
  };
  // Resources of an allowed transfer: a refused one is sent with enough of them to reach the contract's own error.
  const probe = await client.probeAgentTransfer(agent, agentPayer.publicKey(), ruleId, a.publicKey(), 1n, USDC.contract);

  // The client's own check, nothing is sent: a G recipient without a USDC trustline.
  let preflight = "";
  try {
    await client.agentTransfer(agent, agentPayer, ruleId, agentPayer.publicKey(), 1n, USDC.contract);
  } catch (e) {
    if (!(e instanceof RecipientCannotReceiveError)) throw e;
    preflight = e.message;
  }
  if (!preflight) throw new Error("a payment to an account without a trustline was not stopped");
  log(`OK   before sending: ${preflight}`);

  const balances = async () => {
    const [v, ba, bb, bc, x] = await Promise.all([
      ...[vault, a.publicKey(), b.publicKey(), c.publicKey()].map((w) => client.balance(w, USDC.contract)),
      client.balance(vault),
    ]);
    return { vault: v, a: ba, b: bb, c: bc, vaultXlm: x };
  };
  const scenarios = [
    { name: `Within the limit: A ${show(usdc(2))}`, to: a, amount: usdc(2), token: USDC, error: null },
    { name: "Over the cap per payment: A 2.0000001 USDC", to: a, amount: MAX_PER_PAYMENT + 1n, token: USDC, error: { contract: contracts.maxPaymentPolicy, code: 111 } },
    { name: "Over the window limit: B 1.5 USDC with 1 USDC left", to: b, amount: usdc("1.5"), token: USDC, error: { contract: ref.spendingLimitPolicy, code: 3221 } },
    { name: "Recipient not on the allowlist: C 0.5 USDC", to: c, amount: usdc("0.5"), token: USDC, error: { contract: ref.allowlistPolicy, code: 15 } },
    { name: "XLM with the USDC rule: A 1 XLM", to: a, amount: XLM.parse(1), token: XLM, error: { contract: vault, code: 3002 } },
    { name: "After the revoke: A 0.5 USDC", to: a, amount: usdc("0.5"), token: USDC, error: { contract: vault, code: 3000 } },
  ];
  const results: Record<string, unknown>[] = [];
  let budget: Awaited<ReturnType<typeof client.budget>> | null = null;
  for (const s of scenarios) {
    if (s === scenarios.at(-1)) {
      budget = await client.budget(ruleId);
      const n = results.length + 1;
      const o = record("revocation", `${n}. The owner removes the agent rule (ML-DSA-65)`, await client.removeRule(ownerSigner(owner), user, ruleId));
      results.push({ n, name: "Revoke", expected: "✅", txHash: o.hash });
    }
    const n = results.length + 1;
    const o =
      s.error === null
        ? await client.agentTransfer(agent, agentPayer, ruleId, s.to.publicKey(), s.amount, s.token.contract)
        : await refuse(s.to, s.amount, s.token.contract);
    record(n > 6 ? "revocation" : "payment", `${n}. ${s.name}`, o, s.error);
    results.push({
      n,
      name: s.name,
      expected: s.error ? "❌" : "✅",
      token: s.token.code,
      to: s.to.publicKey(),
      amountUnits: s.amount.toString(),
      expectedErrorCode: s.error?.code ?? null,
      expectedErrorContract: s.error?.contract ?? null,
      txHash: o.hash,
    });
  }
  const after = await balances();
  if (after.vault !== DEPOSIT - usdc(2) || after.a !== usdc(2) || after.b !== 0n || after.c !== 0n || after.vaultXlm !== VAULT_XLM) {
    throw new Error("the final balances differ from the expectation");
  }
  if (!budget || budget.spent !== usdc(2)) throw new Error(`budget spent ${budget?.spent}, expected ${usdc(2)}`);

  // ---- proof file
  const proof = {
    runId: `usdc-${runId}`,
    kind: "usdc demo: npm run demo:usdc",
    network: "testnet",
    rpcUrl: cfg.rpcUrl,
    startedAt: started.toISOString(),
    finishedAt: new Date().toISOString(),
    description:
      "A new vault on the shared contracts, with an agent rule bound to USDC of Circle's testnet issuer. " +
      (wallet ? "The USDC came from a test account." : "The USDC was bought with test XLM on the testnet DEX.") +
      " Rejected payments were signed by the agent and submitted anyway, so the chain refused them (FAILED).",
    vault,
    ruleId,
    asset: { code: "USDC", issuer: USDC.asset.getIssuer(), contract: USDC.contract, decimals: USDC.decimals },
    purchase,
    contracts: { ...contracts, usdcSac: USDC.contract },
    addresses: {
      ownerFeePayer: user.publicKey(),
      agentFeePayer: agentPayer.publicKey(),
      agentPublicKey: agentKey.publicKey(),
      recipientA: a.publicKey(),
      recipientB: b.publicKey(),
      recipientC: c.publicKey(),
    },
    agentRule: {
      token: USDC.contract,
      limitUsdc: USDC.format(LIMIT),
      periodLedgers: PERIOD_LEDGERS,
      maxPerPaymentUsdc: USDC.format(MAX_PER_PAYMENT),
      recipients: [a.publicKey(), b.publicKey()],
      policies: rule.policies,
    },
    beforeSending: { check: "payment to a G account without a USDC trustline, stopped by the client", error: preflight },
    scenarios: results,
    steps,
    budgetBeforeRevoke: { spentUsdc: USDC.format(budget.spent), remainingUsdc: USDC.format(budget.remaining), atLedger: budget.atLedger },
    balances: { vaultUsdc: USDC.format(after.vault), recipientAUsdc: USDC.format(after.a), recipientBUsdc: USDC.format(after.b), recipientCUsdc: USDC.format(after.c), vaultXlm: XLM.format(after.vaultXlm) },
  };
  writeFileSync(`${ROOT}${file}`, JSON.stringify(proof, null, 2) + "\n");

  console.log("\n===== HALYARD USDC DEMO =====");
  console.log(`Vault ${vault}, rule ${ruleId}: ${show(LIMIT)} per ${PERIOD_LEDGERS} ledgers, at most ${show(MAX_PER_PAYMENT)} per payment, A and B allowed`);
  console.log(`USDC ${USDC.contract}, issuer ${USDC.asset.getIssuer()} (Circle, testnet)\n`);
  console.log("| # | Step | Expected | Status | Code | Tx |");
  console.log("|---|---|---|---|---|---|");
  for (const s of steps) console.log(`| ${s.n} | ${s.step} | ${s.expected} | ${s.status} | ${s.errorCodes.join(", ")} | ${s.txHash} |`);
  console.log(`\nProof: ${file}. Check it with: npm run proof:verify -- ${file}`);
}

await main(process.argv.slice(2)).catch((e: unknown) => {
  console.error(`\n${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});

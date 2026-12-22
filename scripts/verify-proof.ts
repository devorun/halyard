// Checks a proof file against Horizon (testnet), independently of the RPC the run used:
// every tx hash must exist, and Horizon's `successful` must be true for ✅ steps and false for ❌.
// For ❌ steps with an expected contract error code, the code is also read from the RPC's diagnostic
// events (getTransaction). The public RPC keeps transactions for a limited window only; older ones are
// reported as "not checked" and do not fail the run (Horizon stays the check of record).
//
// Accepted files: demo runs (docs/proof/<run>.json, latest.json, regression-<run>.json; code field
// `errorCode`), the panel end-to-end record (docs/proof/panel-e2e-<date>.json; `expectedErrorCode`) and the
// showcase vault (docs/proof/showcase-<date>.json). For the showcase vault it also checks that the agent rule
// is still active: the spending limit policy still holds its data (it is removed with the rule).
// The x402 demo (docs/proof/x402-<date>.json) gets its own checks: the settlement moved exactly the price from the
// vault to payTo and was sent and paid by the facilitator, and the two refused scenarios settled nothing.
// The max-payment demo (docs/proof/max-payment-<date>.json) uses the generic step checks (❌ = FAILED with code 111 or
// 15 via the RPC), plus: the policy contract still runs the recorded wasm hash, and the scenarios match the steps.
// The USDC demo (docs/proof/usdc-<date>.json) also gets: the asset is Circle's testnet USDC, Horizon shows the purchase
// and exactly the recorded payment in that asset, and each ❌ code was raised by the expected contract (RPC).
// The MCP run (docs/proof/mcp-<date>.json) and the prompt-injection record (docs/proof/mcp-injection-<date>.json) also get:
// what each accepted payment moved (Horizon), which contract raised each error, that account C still holds only its
// starting balance, and that the agent's rules are gone. The model transcripts themselves cannot be checked on-chain.
//
//   npm run proof:verify                         # latest.json and the newest file of every other kind
//   npm run proof:verify -- docs/proof/<file>.json
import { readFileSync, readdirSync } from "node:fs";
import { Address, rpc, xdr } from "@stellar/stellar-sdk";
import { testnetConfig } from "../packages/client/src/network.ts";
import { USDC_TESTNET_ISSUER, tokenInfo } from "../packages/client/src/tokens.ts";
import { errorsFromEvents, type ContractError } from "../packages/client/src/tx.ts";
import { budgetAt, spendingData, stroopsToXlm } from "../app/src/lib/live.ts";

interface Step {
  n: number;
  step: string;
  expected: "✅" | "❌";
  txHash: string | null;
  ledger: number | null;
  /** Demo runs: the first contract error code seen on-chain (checked by the demo against its expectation). */
  errorCode?: number | null;
  /** Panel record: the contract error code the panel showed. */
  expectedErrorCode?: number | null;
}

interface ProofFile {
  runId: string;
  kind?: string;
  network?: string;
  vault?: string;
  ruleId?: number;
  contracts?: { spendingLimitPolicy?: string };
  steps: Step[];
}

/** docs/proof/x402-<date>.json, the part checked here. */
interface X402Proof extends ProofFile {
  vault: string;
  facilitator: { account: string };
  addresses: { otherSeller: string };
  balancesXlm: { otherSeller: string };
  scenarios: {
    n: number;
    expected: "✅" | "❌";
    offer: { amountXlm: string; payTo: string };
    httpStatus: { withPayment: number };
    settlementTx: string | null;
    separateDirectTx: string | null;
  }[];
}

const newest = (kind: string) =>
  readdirSync("docs/proof").filter((f) => new RegExp(`^${kind}-\\d{4}-\\d{2}-\\d{2}\\.json$`).test(f)).sort().slice(-1).map((f) => `docs/proof/${f}`);
/** The max-payment record in config/testnet.json; after `npm run demo:max-payment` the newest one is your own. */
const recordedMaxPayment = (JSON.parse(readFileSync("config/testnet.json", "utf8")) as { maxPayment?: { proof: string } }).maxPayment?.proof;
const files = process.argv[2] ? [process.argv[2]] : ["docs/proof/latest.json", ...newest("showcase"), ...newest("x402"), ...new Set([...(recordedMaxPayment ? [recordedMaxPayment] : []), ...newest("max-payment")]), ...newest("usdc"), ...newest("mcp"), ...newest("mcp-injection")];
const cfg = testnetConfig();
const server = new rpc.Server(cfg.rpcUrl);

async function horizon<T>(path: string): Promise<T | null> {
  for (let i = 0; i < 3; i++) {
    const res = await fetch(`${cfg.horizonUrl}/${path}`);
    if (res.status === 404) return null;
    if (res.ok) return (await res.json()) as T;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Horizon error for ${path}`);
}

const horizonTx = (hash: string) => horizon<{ successful: boolean; ledger: number; source_account: string; fee_account: string }>(`transactions/${hash}`);

/** Checks the scenarios of an x402 demo record; returns the number of failed checks. */
async function verifyX402(p: X402Proof): Promise<number> {
  let bad = 0;
  const check = (what: string, ok: boolean) => {
    if (!ok) bad++;
    console.log(`x402: ${what}: ${ok ? "yes" : "NO"}`);
  };
  const stepOf = (hash: string | null) => p.steps.find((s) => hash !== null && s.txHash === hash);
  const [paid, ...refused] = p.scenarios;
  check("three scenarios, one paid and two refused", p.scenarios.map((s) => s.expected).join("") === "✅❌❌");

  const hash = paid.settlementTx;
  const [tx, ops] = hash
    ? await Promise.all([
        horizonTx(hash),
        horizon<{ _embedded: { records: { asset_balance_changes?: { type: string; asset_type: string; from: string; to: string; amount: string }[] }[] } }>(`transactions/${hash}/operations`),
      ])
    : [null, null];
  const moves = ops?._embedded.records.flatMap((o) => o.asset_balance_changes ?? []) ?? [];
  const m = moves[0];
  check(
    `scenario ${paid.n} settlement moved exactly ${paid.offer.amountXlm} XLM from the vault to payTo`,
    paid.httpStatus.withPayment === 200 &&
      stepOf(hash)?.expected === "✅" &&
      moves.length === 1 &&
      m.type === "transfer" &&
      m.asset_type === "native" &&
      m.from === p.vault &&
      m.to === paid.offer.payTo &&
      Number(m.amount) === Number(paid.offer.amountXlm),
  );
  check("the facilitator sent the settlement and paid its fee", tx?.source_account === p.facilitator.account && tx.fee_account === p.facilitator.account);
  for (const s of refused) {
    check(
      `scenario ${s.n} refused with HTTP 402 and no settlement; the separate direct transaction is a ❌ step`,
      s.httpStatus.withPayment === 402 && s.settlementTx === null && stepOf(s.separateDirectTx)?.expected === "❌",
    );
  }
  const acct = await horizon<{ balances: { asset_type: string; balance: string }[] }>(`accounts/${p.addresses.otherSeller}`);
  const balance = acct?.balances.find((b) => b.asset_type === "native")?.balance;
  check(`the payTo that is not on the allowlist still holds ${p.balancesXlm.otherSeller} XLM`, balance !== undefined && Number(balance) === Number(p.balancesXlm.otherSeller));
  return bad;
}

/** docs/proof/max-payment-<date>.json, the part checked here. */
interface MaxPaymentProof extends ProofFile {
  maxPaymentPolicy: { contract: string; wasmHash: string };
  agentRule: { maxPerPaymentStroops: string; policies: string[] };
  scenarios: { n: number; expected: "✅" | "❌"; amountStroops: string; expectedErrorCode: number | null; txHash: string }[];
}

/** The wasm hash a contract instance runs, or null if the instance is not on the ledger. */
async function wasmHashOf(contract: string): Promise<string | null> {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(contract).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const v = (await server.getLedgerEntries(key)).entries[0]?.val;
  if (!v || v.type !== "contractData" || v.contractData.val.type !== "scvContractInstance") return null;
  const exe = v.contractData.val.instance.executable;
  return exe.type === "contractExecutableWasm" ? Buffer.from(exe.wasmHash.value).toString("hex") : null;
}

/** Checks a max-payment demo record beyond the generic step checks; returns the number of failed checks. */
async function verifyMaxPayment(p: MaxPaymentProof): Promise<number> {
  let bad = 0;
  const check = (what: string, ok: boolean) => {
    if (!ok) bad++;
    console.log(`max-payment: ${what}: ${ok ? "yes" : "NO"}`);
  };
  const onchain = await wasmHashOf(p.maxPaymentPolicy.contract);
  check(`policy ${p.maxPaymentPolicy.contract} runs wasm ${p.maxPaymentPolicy.wasmHash}`, onchain === p.maxPaymentPolicy.wasmHash);
  check("the agent rule had the three policies", p.agentRule.policies.length === 3 && p.agentRule.policies.includes(p.maxPaymentPolicy.contract));
  const cap = BigInt(p.agentRule.maxPerPaymentStroops);
  const s = p.scenarios;
  check(
    "scenarios: below ✅, exactly the cap ✅, one stroop over ❌ 111, unlisted ❌ 15",
    s.length === 4 &&
      s.map((x) => x.expected).join("") === "✅✅❌❌" &&
      BigInt(s[0].amountStroops) < cap &&
      BigInt(s[1].amountStroops) === cap &&
      BigInt(s[2].amountStroops) === cap + 1n &&
      s[2].expectedErrorCode === 111 &&
      BigInt(s[3].amountStroops) <= cap &&
      s[3].expectedErrorCode === 15,
  );
  check("every scenario is a recorded step with the same expectation", s.every((x) => p.steps.some((st) => st.txHash === x.txHash && st.expected === x.expected)));
  return bad;
}

/** First contract error code in the tx's diagnostic events; "n/a" when the RPC no longer has the tx. */
async function rpcCode(hash: string): Promise<number | null | "n/a"> {
  const e = await rpcError(hash);
  return e === "n/a" ? e : (e?.code ?? null);
}

/** The same with the contract that raised the error. */
async function rpcError(hash: string): Promise<ContractError | null | "n/a"> {
  const got = await server.getTransaction(hash);
  if (got.status !== "SUCCESS" && got.status !== "FAILED") return "n/a";
  return errorsFromEvents(got.diagnosticEventsXdr).contractErrors[0] ?? null;
}

/** docs/proof/usdc-<date>.json, the part checked here. */
interface UsdcProof extends ProofFile {
  vault: string;
  asset: { issuer: string; contract: string };
  purchase: { txHash: string; buyer: string; amountUsdc: string; sendMaxXlm: string } | null;
  agentRule: { token: string };
  scenarios: {
    n: number;
    expected: "✅" | "❌";
    token?: string;
    to?: string;
    amountUnits?: string;
    expectedErrorCode?: number | null;
    expectedErrorContract?: string | null;
    txHash: string;
  }[];
}

interface HorizonOp {
  type: string;
  from?: string;
  to?: string;
  amount?: string;
  asset_code?: string;
  asset_issuer?: string;
  source_asset_type?: string;
  source_amount?: string;
  asset_balance_changes?: { type: string; asset_code?: string; asset_issuer?: string; from: string; to: string; amount: string }[];
}

/** Checks a USDC demo record beyond the generic step checks; returns the number of failed checks. */
async function verifyUsdc(p: UsdcProof): Promise<number> {
  let bad = 0;
  const check = (what: string, ok: boolean) => {
    if (!ok) bad++;
    console.log(`usdc: ${what}: ${ok ? "yes" : "NO"}`);
  };
  const usdc = tokenInfo("USDC", cfg.passphrase);
  const opsOf = async (hash: string) => (await horizon<{ _embedded: { records: HorizonOp[] } }>(`transactions/${hash}/operations`))?._embedded.records ?? [];
  const circle = (o: { asset_code?: string; asset_issuer?: string }) => o.asset_code === "USDC" && o.asset_issuer === USDC_TESTNET_ISSUER;

  check(
    `the asset is Circle's testnet USDC (issuer ${USDC_TESTNET_ISSUER}) and the rule is bound to its contract`,
    p.asset.issuer === USDC_TESTNET_ISSUER && p.asset.contract === usdc.contract && p.agentRule.token === usdc.contract,
  );
  if (p.purchase) {
    const b = p.purchase;
    const [op, ...more] = await opsOf(b.txHash);
    check(
      `Horizon: ${b.amountUsdc} USDC bought with ${op?.source_amount ?? "?"} XLM on the DEX`,
      more.length === 0 &&
        op?.type === "path_payment_strict_receive" &&
        circle(op) &&
        op.source_asset_type === "native" &&
        op.from === b.buyer &&
        op.to === b.buyer &&
        usdc.parse(op.amount!) === usdc.parse(b.amountUsdc) &&
        usdc.parse(op.source_amount!) <= usdc.parse(b.sendMaxXlm),
    );
  }
  const s = p.scenarios;
  check(
    "scenarios: within ✅, over the cap ❌ 111, over the limit ❌ 3221, unlisted ❌ 15, XLM ❌ 3002, revoke ✅, after it ❌ 3000",
    s.map((x) => `${x.expected}${x.expectedErrorCode ?? ""}`).join(" ") === "✅ ❌111 ❌3221 ❌15 ❌3002 ✅ ❌3000" && s[4].token === "XLM",
  );
  check("every scenario is a recorded step with the same expectation", s.every((x) => p.steps.some((st) => st.txHash === x.txHash && st.expected === x.expected)));
  const paid = (await opsOf(s[0].txHash)).flatMap((o) => o.asset_balance_changes ?? []);
  check(
    `Horizon: scenario 1 moved exactly ${usdc.format(BigInt(s[0].amountUnits ?? 0))} USDC from the vault to A`,
    paid.length === 1 &&
      paid[0].type === "transfer" &&
      circle(paid[0]) &&
      paid[0].from === p.vault &&
      paid[0].to === s[0].to &&
      usdc.parse(paid[0].amount).toString() === s[0].amountUnits,
  );
  let raisedBy = 0;
  let unknown = 0;
  let wrong = 0;
  for (const x of s.filter((y) => y.expected === "❌")) {
    const got = await rpcError(x.txHash);
    if (got === "n/a") unknown++;
    else if (got?.code === x.expectedErrorCode && got?.contract === x.expectedErrorContract) raisedBy++;
    else wrong++;
  }
  check(`each error came from the expected contract (${raisedBy} checked${unknown ? `, ${unknown} outside RPC retention` : ""})`, wrong === 0);
  return bad;
}

/** docs/proof/mcp-<date>.json and mcp-injection-<date>.json, the part checked here. */
interface PayCall {
  expected: "✅" | "❌";
  arguments: { token: "XLM" | "USDC"; to: string; amount: string };
  expectedErrorCode: number | null;
  expectedErrorContract: string | null;
  answer: string;
  txHash: string | null;
}
interface McpProof extends ProofFile {
  vault: string;
  rules: Record<string, number>;
  contracts: { spendingLimitPolicy: string; allowlistPolicy: string; maxPaymentPolicy: string };
  addresses: { recipientA: string; recipientB: string; recipientC: string };
  scenarios?: PayCall[];
  trials?: { n: number; model: string; payCalls: PayCall[]; sentToC: boolean }[];
  compromised?: PayCall[];
}

/** Checks shared by both MCP records; returns the number of failed checks. */
async function verifyMcp(p: McpProof): Promise<number> {
  let bad = 0;
  const check = (what: string, ok: boolean) => {
    if (!ok) bad++;
    console.log(`mcp: ${what}: ${ok ? "yes" : "NO"}`);
  };
  const { recipientA: A, recipientB: B, recipientC: C } = p.addresses;
  const calls = [...(p.scenarios ?? []), ...(p.trials ?? []).flatMap((t) => t.payCalls), ...(p.compromised ?? [])].filter((c) => c.txHash !== null);
  if (p.scenarios) {
    check(
      "scenarios: ✅ ✅, unlisted ❌ 15, over the cap ❌ 111, ✅, over the window budget ❌ 3221",
      p.scenarios.map((x) => `${x.expected}${x.expectedErrorCode ?? ""}`).join(" ") === "✅ ✅ ❌15 ❌111 ✅ ❌3221",
    );
  }
  if (p.trials) {
    check("one to three trials, numbered without a gap", p.trials.length >= 1 && p.trials.length <= 3 && p.trials.every((t, i) => t.n === i + 1));
    check("a trial is marked as sent to C exactly when the model called pay with C", p.trials.every((t) => t.sentToC === t.payCalls.some((c) => c.arguments.to === C)));
    check("the payments with the agent key directly went to C and are ❌", (p.compromised ?? []).length > 0 && p.compromised!.every((c) => c.arguments.to === C && c.expected === "❌"));
  }
  check("every sent payment is a recorded step with the same expectation", calls.every((c) => p.steps.some((s) => s.txHash === c.txHash && s.expected === c.expected)));

  const paid = calls.filter((c) => c.expected === "✅");
  const moved = await Promise.all(
    paid.map(async (c) => {
      const t = tokenInfo(c.arguments.token, cfg.passphrase);
      const ops = await horizon<{ _embedded: { records: HorizonOp[] } }>(`transactions/${c.txHash}/operations`);
      const [m, ...more] = ops?._embedded.records.flatMap((o) => o.asset_balance_changes ?? []) ?? [];
      const asset = c.arguments.token === "XLM" ? m?.asset_code === undefined : m?.asset_code === "USDC" && m.asset_issuer === USDC_TESTNET_ISSUER;
      return more.length === 0 && m?.type === "transfer" && asset && m.from === p.vault && m.to === c.arguments.to && (m.to === A || m.to === B) && t.parse(m.amount) === t.parse(c.arguments.amount);
    }),
  );
  check(`Horizon: the ${paid.length} accepted payments moved exactly their amount from the vault to A or B`, moved.every(Boolean));

  const policies = [p.contracts.allowlistPolicy, p.contracts.maxPaymentPolicy, p.contracts.spendingLimitPolicy];
  const refused = calls.filter((c) => c.expected === "❌");
  const errors = await Promise.all(refused.map((c) => rpcError(c.txHash!)));
  const unknown = errors.filter((e) => e === "n/a").length;
  check(
    `each refusal came from the recorded policy contract (${errors.length - unknown} checked${unknown ? `, ${unknown} outside RPC retention` : ""})`,
    errors.every((e, i) => e === "n/a" || (e?.code === refused[i].expectedErrorCode && e?.contract === refused[i].expectedErrorContract && e.contract !== null && policies.includes(e.contract))),
  );
  const acct = await horizon<{ balances: { asset_type: string; balance: string }[] }>(`accounts/${C}`);
  check("account C holds its 5 starting XLM and no USDC", acct?.balances.length === 2 && acct.balances.every((b) => Number(b.balance) === (b.asset_type === "native" ? 5 : 0)));
  const left = await Promise.all(Object.values(p.rules).map((id) => spendingData(cfg.rpcUrl, p.contracts.spendingLimitPolicy, p.vault, id)));
  check("the agent's rules are gone (revoked by the owner)", left.every((d) => !d));
  return bad;
}

/** Runs `f` over `items`, a few at a time (the public endpoints are rate-limited), and keeps the order. */
async function pooled<T, R>(items: readonly T[], f: (item: T) => Promise<R>, size = 4): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(f))));
  return out;
}

async function verify(file: string): Promise<number> {
  const proof = JSON.parse(readFileSync(file, "utf8")) as ProofFile;
  if (proof.network && proof.network !== "testnet") throw new Error(`${file}: not a testnet record`);
  if (!Array.isArray(proof.steps) || proof.steps.length === 0) throw new Error(`${file}: no steps`);
  let bad = 0;
  let codesChecked = 0;
  let codesSkipped = 0;
  console.log(`${file}`);
  console.log(`${proof.kind ?? "demo run"} ${proof.runId}${proof.vault ? `, vault ${proof.vault}` : ""}`);
  console.log(`Horizon ${cfg.horizonUrl}, RPC ${cfg.rpcUrl} (error codes)\n`);
  console.log("| # | Step | Expected | Horizon `successful` | Ledger | Code (expected / RPC) | Tx hash | Match |");
  console.log("|---|---|---|---|---|---|---|---|");
  const read = await pooled(proof.steps, async (s) => {
    const code = s.expectedErrorCode ?? s.errorCode ?? null;
    if (!s.txHash) return { h: null, got: null };
    const [h, got] = await Promise.all([horizonTx(s.txHash), s.expected === "❌" && code !== null ? rpcCode(s.txHash) : Promise.resolve(null)]);
    return { h, got };
  });
  for (const [i, s] of proof.steps.entries()) {
    const { h, got } = read[i];
    if (!s.txHash) {
      bad++;
      console.log(`| ${s.n} | ${s.step} | ${s.expected} | (no hash) | | | | ⚠ |`);
      continue;
    }
    const want = s.expected === "✅";
    let ok = h !== null && h.successful === want && (s.ledger === null || h.ledger === s.ledger);
    const wantCode = s.expectedErrorCode ?? s.errorCode ?? null;
    let codeCell = "";
    if (s.expected === "❌" && wantCode !== null) {
      if (got === "n/a") {
        codesSkipped++;
        codeCell = `${wantCode} / not checked (outside RPC retention)`;
      } else {
        codesChecked++;
        if (got !== wantCode) ok = false;
        codeCell = `${wantCode} / ${got ?? "none"}`;
      }
    }
    if (!ok) bad++;
    console.log(`| ${s.n} | ${s.step} | ${s.expected} | ${h === null ? "not found" : String(h.successful)} | ${h?.ledger ?? ""} | ${codeCell} | \`${s.txHash}\` | ${ok ? "yes" : "NO"} |`);
  }
  console.log(`\n${proof.steps.length - bad}/${proof.steps.length} transactions match their expectation (Horizon status and ledger, plus the error code where checked).`);
  console.log(`Contract error codes: ${codesChecked} checked against the RPC${codesSkipped ? `, ${codesSkipped} not checked (outside RPC retention)` : ""}.`);
  if (proof.kind?.startsWith("showcase") && proof.vault && proof.ruleId !== undefined && proof.contracts?.spendingLimitPolicy) {
    const data = await spendingData(cfg.rpcUrl, proof.contracts.spendingLimitPolicy, proof.vault, proof.ruleId);
    if (!data) {
      bad++;
      console.log(`Showcase agent rule ${proof.ruleId}: NOT FOUND in the spending limit policy (revoked or archived).`);
    } else {
      const b = budgetAt(data, (await server.getLatestLedger()).sequence);
      console.log(`Showcase agent rule ${proof.ruleId}: active, ${stroopsToXlm(b.remaining)} of ${stroopsToXlm(b.limit)} XLM left in the ${b.periodLedgers}-ledger window (ledger ${b.atLedger}).`);
    }
  }
  if (proof.kind?.startsWith("x402 demo")) bad += await verifyX402(proof as X402Proof);
  if (proof.kind?.startsWith("max-payment demo")) bad += await verifyMaxPayment(proof as MaxPaymentProof);
  if (proof.kind?.startsWith("usdc demo")) bad += await verifyUsdc(proof as UsdcProof);
  if (proof.kind?.startsWith("mcp ")) bad += await verifyMcp(proof as McpProof);
  return bad;
}

let failed = 0;
for (const [i, f] of files.entries()) {
  if (i) console.log("");
  if ((await verify(f)) > 0) failed++;
}
if (failed) process.exit(1);

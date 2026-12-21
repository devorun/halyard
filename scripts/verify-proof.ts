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
//
//   npm run proof:verify                         # latest.json, the newest showcase-<date>.json and x402-<date>.json
//   npm run proof:verify -- docs/proof/<file>.json
import { readFileSync, readdirSync } from "node:fs";
import { rpc } from "@stellar/stellar-sdk";
import { testnetConfig } from "../packages/client/src/network.ts";
import { errorsFromEvents } from "../packages/client/src/tx.ts";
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
const files = process.argv[2] ? [process.argv[2]] : ["docs/proof/latest.json", ...newest("showcase"), ...newest("x402")];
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

/** First contract error code in the tx's diagnostic events; "n/a" when the RPC no longer has the tx. */
async function rpcCode(hash: string): Promise<number | null | "n/a"> {
  const got = await server.getTransaction(hash);
  if (got.status !== "SUCCESS" && got.status !== "FAILED") return "n/a";
  return errorsFromEvents(got.diagnosticEventsXdr).contractErrors[0]?.code ?? null;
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
  for (const s of proof.steps) {
    if (!s.txHash) {
      bad++;
      console.log(`| ${s.n} | ${s.step} | ${s.expected} | (no hash) | | | | ⚠ |`);
      continue;
    }
    const h = await horizonTx(s.txHash);
    const want = s.expected === "✅";
    let ok = h !== null && h.successful === want && (s.ledger === null || h.ledger === s.ledger);
    const wantCode = s.expectedErrorCode ?? s.errorCode ?? null;
    let codeCell = "";
    if (s.expected === "❌" && wantCode !== null) {
      const got = await rpcCode(s.txHash);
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
  return bad;
}

let failed = 0;
for (const [i, f] of files.entries()) {
  if (i) console.log("");
  if ((await verify(f)) > 0) failed++;
}
if (failed) process.exit(1);

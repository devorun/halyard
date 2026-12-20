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
//
//   npm run proof:verify                         # docs/proof/latest.json and the newest showcase-<date>.json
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

const showcase = readdirSync("docs/proof").filter((f) => /^showcase-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().at(-1);
const files = process.argv[2] ? [process.argv[2]] : ["docs/proof/latest.json", ...(showcase ? [`docs/proof/${showcase}`] : [])];
const cfg = testnetConfig();
const server = new rpc.Server(cfg.rpcUrl);

async function horizonTx(hash: string): Promise<{ successful: boolean; ledger: number } | null> {
  for (let i = 0; i < 3; i++) {
    const res = await fetch(`${cfg.horizonUrl}/transactions/${hash}`);
    if (res.status === 404) return null;
    if (res.ok) {
      const j = (await res.json()) as { successful: boolean; ledger: number };
      return { successful: j.successful, ledger: j.ledger };
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Horizon error for ${hash}`);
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
  return bad;
}

let failed = 0;
for (const [i, f] of files.entries()) {
  if (i) console.log("");
  if ((await verify(f)) > 0) failed++;
}
if (failed) process.exit(1);

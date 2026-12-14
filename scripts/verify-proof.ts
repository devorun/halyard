// Checks a demo proof file against Horizon (testnet), independently of the RPC the demo used:
// every tx hash must exist, and Horizon's `successful` must be true for ✅ steps and false for ❌.
//
//   npm run proof:verify                         # docs/proof/latest.json
//   npm run proof:verify -- docs/proof/<run>.json
import { readFileSync } from "node:fs";
import { testnetConfig } from "../packages/client/src/network.ts";

interface Step {
  n: number;
  step: string;
  expected: "✅" | "❌";
  txHash: string | null;
  ledger: number | null;
}

const file = process.argv[2] ?? "docs/proof/latest.json";
const proof = JSON.parse(readFileSync(file, "utf8")) as { runId: string; steps: Step[] };
const { horizonUrl } = testnetConfig();

async function horizonTx(hash: string): Promise<{ successful: boolean; ledger: number } | null> {
  for (let i = 0; i < 3; i++) {
    const res = await fetch(`${horizonUrl}/transactions/${hash}`);
    if (res.status === 404) return null;
    if (res.ok) {
      const j = (await res.json()) as { successful: boolean; ledger: number };
      return { successful: j.successful, ledger: j.ledger };
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Horizon error for ${hash}`);
}

let bad = 0;
console.log(`Run ${proof.runId}, Horizon ${horizonUrl}\n`);
console.log("| # | Step | Expected | Horizon `successful` | Ledger | Tx hash | Match |");
console.log("|---|---|---|---|---|---|---|");
for (const s of proof.steps) {
  if (!s.txHash) {
    bad++;
    console.log(`| ${s.n} | ${s.step} | ${s.expected} | (no hash) | | | ⚠ |`);
    continue;
  }
  const h = await horizonTx(s.txHash);
  const want = s.expected === "✅";
  const ok = h !== null && h.successful === want && (s.ledger === null || h.ledger === s.ledger);
  if (!ok) bad++;
  console.log(`| ${s.n} | ${s.step} | ${s.expected} | ${h === null ? "not found" : String(h.successful)} | ${h?.ledger ?? ""} | \`${s.txHash}\` | ${ok ? "yes" : "NO"} |`);
}
console.log(`\n${proof.steps.length - bad}/${proof.steps.length} transactions match their expectation on Horizon.`);
if (bad) process.exit(1);

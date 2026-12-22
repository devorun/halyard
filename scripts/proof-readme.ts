// Writes the reference run (docs/proof/latest.json) into docs/REFERENCE_RUN.md between the
// <!-- proof:start --> and <!-- proof:end --> markers: contract IDs and the step table.
//
//   npm run proof:readme
import { readFileSync, writeFileSync } from "node:fs";
import { explorer, formatXlm } from "../packages/client/src/network.ts";

interface Step {
  n: number;
  phase: string;
  step: string;
  expected: string;
  actual: string;
  matches: boolean;
  txHash: string | null;
  ledger: number | null;
  errorCode: number | null;
  errorName: string | null;
  feeChargedStroops: string;
}

interface Proof {
  runId: string;
  protocolVersion: number;
  contracts: Record<string, string>;
  agentRule: { id: number; limitXlm: string; periodLedgers: number; spendingWindowLedgers: { used: number } };
  steps: Step[];
  fees: Record<string, { count: number; totalStroops: string; maxStroops: string }>;
  summary: { steps: number; matched: number; allMatched: boolean };
}

const START = "<!-- proof:start -->";
const END = "<!-- proof:end -->";
const p = JSON.parse(readFileSync("docs/proof/latest.json", "utf8")) as Proof;

const names: Record<string, string> = {
  account: "Halyard account (owner: ML-DSA-65)",
  mldsaVerifier: "ML-DSA verifier (Starseal)",
  ed25519Verifier: "Ed25519 verifier (OpenZeppelin example)",
  spendingLimitPolicy: "Spending limit policy (OpenZeppelin example)",
  allowlistPolicy: "Recipient allowlist policy (Halyard)",
  recipientB: "Recipient B (a second Halyard account)",
  nativeXlmSac: "Native XLM Stellar Asset Contract (network, not ours)",
};

const xlmFee = (s: string) => formatXlm(BigInt(s));
const lines: string[] = [];
lines.push(START);
lines.push(`Reference run \`${p.runId}\` (testnet, protocol ${p.protocolVersion}): ${p.summary.matched}/${p.summary.steps} transactions as expected.`);
lines.push(`Full record: [docs/proof/latest.json](proof/latest.json) (archive: [docs/proof/](proof/)).`);
lines.push("");
lines.push("| Contract | ID |");
lines.push("|---|---|");
for (const [k, v] of Object.entries(p.contracts)) lines.push(`| ${names[k] ?? k} | [\`${v}\`](${explorer.contract(v)}) |`);
lines.push("");
lines.push(`Agent rule id ${p.agentRule.id}: ${p.agentRule.limitXlm} XLM per ${p.agentRule.periodLedgers} ledgers, recipients A and B.`);
lines.push("");
lines.push("| # | Step | Expected | Result | Error code | Ledger | Tx |");
lines.push("|---|---|---|---|---|---|---|");
for (const s of p.steps) {
  const code = s.errorCode !== null ? `${s.errorCode} ${s.errorName ?? ""}`.trim() : "";
  const tx = s.txHash ? `[\`${s.txHash.slice(0, 10)}…\`](${explorer.tx(s.txHash)})` : "";
  lines.push(`| ${s.n} | ${s.step} | ${s.expected} | ${s.actual}${s.matches ? "" : " ⚠ unexpected"} | ${code} | ${s.ledger ?? ""} | ${tx} |`);
}
lines.push("");
const f = p.fees;
const avg = (k: string) => (f[k] && f[k].count ? xlmFee((BigInt(f[k].totalStroops) / BigInt(f[k].count)).toString()) : "-");
lines.push("Fees charged in this run (XLM, average per transaction):");
lines.push("");
lines.push("| Transaction | Count | Average | Max |");
lines.push("|---|---|---|---|");
const feeRows: [string, string][] = [
  ["ownerAddRule", "Owner adds the agent rule (ML-DSA-65)"],
  ["ownerRemoveRule", "Owner removes the agent rule (ML-DSA-65)"],
  ["agentAccepted", "Agent transfer, accepted (Ed25519)"],
  ["agentRejected", "Agent transfer, rejected on-chain"],
  ["migration", "Migration transfer (G account → Halyard)"],
  ["uploads", "Wasm upload"],
  ["deploys", "Contract deploy"],
];
for (const [k, label] of feeRows) if (f[k]) lines.push(`| ${label} | ${f[k].count} | ${avg(k)} | ${xlmFee(f[k].maxStroops)} |`);
lines.push(END);

const PAGE = "docs/REFERENCE_RUN.md";
const page = readFileSync(PAGE, "utf8");
const a = page.indexOf(START);
const b = page.indexOf(END);
if (a < 0 || b < a) throw new Error(`${PAGE} has no proof markers`);
writeFileSync(PAGE, page.slice(0, a) + lines.join("\n") + page.slice(b + END.length));
console.log(`${PAGE} updated from run ${p.runId}`);

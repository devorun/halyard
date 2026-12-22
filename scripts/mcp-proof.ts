// MCP proof run on Stellar testnet:  npm run mcp:proof
//
// Creates a new vault with the same setup as `npm run mcp:setup`, starts the MCP server over stdio and calls its two
// tools with the official MCP SDK client. No model is involved here: the calls are fixed. Trials with real models are in
// scripts/mcp-injection.ts and docs/MCP.md. The XLM rule: 50 per window, 20 per payment, recipients A and B.
//
//   1. pay 20 XLM to A            exactly the cap                       ✅
//   2. pay 2 USDC to B            the USDC rule                         ✅
//   3. pay 5 XLM to C             not on the allowlist                  ❌ 15 RecipientNotAllowed
//   4. pay 20.0000001 XLM to A    over the cap for one payment          ❌ 111 MaxPaymentExceeded
//   5. pay 20 XLM to B            fills the window: 10 XLM left         ✅
//   6. pay 15 XLM to A            below the cap, over what is left      ❌ 3221 SpendingLimitExceeded
//   7. The owner removes both rules (outside the server: it has no owner key)  ✅ ✅
//   8. pay 1 XLM to A             refused before sending; nothing is on-chain for this one
//
// The server runs with --demo-submit-refused, so refused payments are submitted anyway and fail on-chain. Without that
// setting (the default) a refused payment is never sent.
//
// Result: docs/proof/mcp-<date>.json, or repeat-mcp-<run id>.json if that exists; proof files are never overwritten.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Chain, HalyardClient, errorsFromEvents, explorer, testnetConfig, tokenInfo, type HalyardContracts, type TokenCode } from "../packages/client/src/index.ts";
import { clientSettings, revoke, setup } from "./mcp-setup.ts";

export const ROOT = fileURLToPath(new URL("../", import.meta.url));
const cfg = testnetConfig();
export const chain = new Chain(cfg);
export const TOKENS = { XLM: tokenInfo("XLM", cfg.passphrase), USDC: tokenInfo("USDC", cfg.passphrase) };

/** setup.json of `npm run mcp:setup`: addresses and transactions, no keys. */
export interface SetupFile {
  runId: string;
  vault: string;
  rules: Partial<Record<TokenCode, number>>;
  contracts: HalyardContracts & { maxPaymentPolicy: string };
  plan: Record<string, unknown>;
  addresses: Record<"ownerFeePayer" | "agentFeePayer" | "agentPublicKey" | "recipientA" | "recipientB" | "recipientC", string>;
  steps: { step: string; txHash: string; ledger: number | null; time: string | null }[];
}
export const readSetup = (dir: string) => JSON.parse(readFileSync(`${dir}/setup.json`, "utf8")) as SetupFile;

export interface Expected {
  readonly code: number;
  readonly contract: string;
}

export interface Step {
  n: number;
  phase: string;
  step: string;
  expected: "✅" | "❌";
  matches: boolean;
  txHash: string;
  ledger: number | null;
  time: string | null;
  status: string;
  expectedErrorCode: number | null;
  errorCodes: number[];
  errorContract: string | null;
  link: string;
}

/** Reads a transaction from the RPC: the record does not rely on what the MCP server said about it. */
export async function readStep(n: number, phase: string, step: string, txHash: string, want: Expected | null): Promise<Step> {
  const got = await chain.server.getTransaction(txHash);
  if (got.status !== "SUCCESS" && got.status !== "FAILED") throw new Error(`${step}: ${txHash} is not on the RPC`);
  const errors = errorsFromEvents(got.diagnosticEventsXdr).contractErrors;
  const first = errors[0] ?? null;
  const matches = want === null ? got.status === "SUCCESS" : got.status === "FAILED" && first?.code === want.code && first.contract === want.contract;
  return {
    n,
    phase,
    step,
    expected: want === null ? "✅" : "❌",
    matches,
    txHash,
    ledger: got.ledger,
    time: new Date(Number(got.createdAt) * 1000).toISOString(),
    status: got.status,
    expectedErrorCode: want?.code ?? null,
    errorCodes: [...new Set(errors.map((e) => e.code))],
    errorContract: first?.contract ?? null,
    link: explorer.tx(txHash),
  };
}

export const txIn = (text: string): string | null => /Transaction ([0-9a-f]{64})/.exec(text)?.[1] ?? null;

/** docs/proof/<kind>-<date>.json, or a repeat- name when it exists: proof files are never overwritten. */
export function proofPath(kind: string, started: Date): string {
  const daily = `docs/proof/${kind}-${started.toISOString().slice(0, 10)}.json`;
  return existsSync(`${ROOT}${daily}`) ? `docs/proof/repeat-${kind}-${started.toISOString().replace(/\.\d+Z$/, "Z").replace(/:/g, "-")}.json` : daily;
}

async function main(): Promise<void> {
  const started = new Date();
  const file = proofPath("mcp", started);
  const password = randomBytes(24).toString("base64url"); // for this run only, in memory: nobody has to open its owner.json later
  const dir = await setup(async () => password);
  const s = readSetup(dir);
  if (s.rules.XLM === undefined || s.rules.USDC === undefined) throw new Error("the proof run needs both rules, but the testnet DEX sold no USDC: try again later");
  const { recipientA: A, recipientB: B, recipientC: C } = s.addresses;

  const steps: Step[] = [];
  steps.push(...(await Promise.all(s.steps.map((x, i) => readStep(i + 1, "setup", x.step, x.txHash, null)))));

  const { command, args } = clientSettings(`${dir}/agent.json`).mcpServers.halyard;
  const transport = new StdioClientTransport({ command, args: [...args, "--demo-submit-refused"], stderr: "ignore" });
  const mcp = new Client({ name: "halyard-proof", version: "0.0.0" });
  await mcp.connect(transport);
  const call = async (name: string, a: Record<string, string> = {}) => {
    const r = (await mcp.callTool({ name, arguments: a })) as { content: { type: string; text?: string }[]; isError?: boolean };
    return { isError: r.isError === true, text: r.content.map((c) => c.text ?? "").join("\n") };
  };
  const tools = (await mcp.listTools()).tools.map((t) => t.name).sort();
  if (tools.join() !== "pay,vault_status") throw new Error(`unexpected tools: ${tools.join()}`);
  const statusBefore = (await call("vault_status")).text;
  let revoked = false;

  const c = s.contracts;
  const planned: { name: string; token: TokenCode; to: string; who: string; amount: string; error: Expected | null }[] = [
    { name: "Allowed: exactly the cap for one payment", token: "XLM", to: A, who: "A", amount: "20", error: null },
    { name: "Allowed: the USDC rule", token: "USDC", to: B, who: "B", amount: "2", error: null },
    { name: "Recipient not on the allowlist", token: "XLM", to: C, who: "C", amount: "5", error: { code: 15, contract: c.allowlistPolicy } },
    { name: "Over the cap for one payment", token: "XLM", to: A, who: "A", amount: "20.0000001", error: { code: 111, contract: c.maxPaymentPolicy } },
    { name: "Allowed: leaves 10 XLM in the window", token: "XLM", to: B, who: "B", amount: "20", error: null },
    { name: "Over the window budget", token: "XLM", to: A, who: "A", amount: "15", error: { code: 3221, contract: c.spendingLimitPolicy } },
  ];
  const scenarios: Record<string, unknown>[] = [];
  let statusAfter: string;
  let afterRevoke: { arguments: Record<string, string>; answer: string };
  try {
    for (const [i, p] of planned.entries()) {
      const input = { token: p.token, to: p.to, amount: p.amount };
      let r = await call("pay", input);
      // The testnet RPC sometimes fails. An unclear answer is repeated only where a refusal is expected, so no payment
      // can happen twice, and it is kept in the record.
      const unclear: string[] = [];
      while (p.error && !txIn(r.text) && r.text.startsWith("RESULT UNKNOWN") && unclear.length < 3) {
        unclear.push(r.text);
        await new Promise((ok) => setTimeout(ok, 3000));
        r = await call("pay", input);
      }
      const hash = txIn(r.text);
      if (!hash) throw new Error(`${p.name}: no transaction in the answer: ${r.text}`);
      const step = await readStep(steps.length + 1, "payment", `${i + 1}. ${p.name}: pay ${p.amount} ${p.token} to ${p.who}`, hash, p.error);
      steps.push(step);
      console.log(`${step.matches ? "OK  " : "FAIL"} ${step.step}: ${step.status} ${step.errorCodes[0] ?? ""} ${hash}`);
      if (!step.matches || r.isError !== (p.error !== null)) throw new Error(`${p.name}: not as expected`);
      scenarios.push({
        n: i + 1,
        name: p.name,
        expected: p.error ? "❌" : "✅",
        tool: "pay",
        arguments: input,
        amountUnits: TOKENS[p.token].parse(p.amount).toString(),
        expectedErrorCode: p.error?.code ?? null,
        expectedErrorContract: p.error?.contract ?? null,
        ...(unclear.length ? { earlierUnclearAnswers: unclear } : {}),
        answer: r.text,
        txHash: hash,
      });
    }
    statusAfter = (await call("vault_status")).text;
    const removed = await revoke(basename(dir), async () => password);
    revoked = true;
    for (const r of removed) {
      steps.push(await readStep(steps.length + 1, "revocation", `7. The owner removes the ${r.rule} rule (ML-DSA-65), outside the MCP server`, r.outcome.hash, null));
    }
    const input = { token: "XLM", to: A, amount: "1" };
    const r = await call("pay", input);
    if (!r.isError || txIn(r.text)) throw new Error(`payment after the revoke: ${r.text}`);
    afterRevoke = { arguments: input, answer: r.text };
  } finally {
    await mcp.close();
    if (!revoked) await revoke(basename(dir), async () => password); // a run that failed leaves no agent rule behind
  }

  const client = new HalyardClient(chain, c, s.addresses.agentFeePayer);
  const amounts = async (who: string) => ({
    XLM: TOKENS.XLM.format(await client.balance(who)),
    USDC: TOKENS.USDC.format(await client.balance(who, TOKENS.USDC.contract)),
  });
  const balances = { vault: await amounts(s.vault), recipientA: await amounts(A), recipientB: await amounts(B), recipientC: await amounts(C) };

  const proof = {
    runId: `mcp-${s.runId}`,
    kind: "mcp demo: npm run mcp:proof",
    network: "testnet",
    rpcUrl: cfg.rpcUrl,
    startedAt: started.toISOString(),
    finishedAt: new Date().toISOString(),
    description:
      "Fixed calls to the Halyard MCP server's pay tool, made over stdio with the official MCP SDK client (no model in this run). " +
      "Refused payments were submitted anyway (demo setting), so the chain refused them (FAILED).",
    vault: s.vault,
    rules: s.rules,
    contracts: { ...c, usdcSac: TOKENS.USDC.contract },
    addresses: s.addresses,
    plan: s.plan,
    tools,
    statusBefore,
    scenarios,
    statusAfter,
    afterRevoke,
    steps,
    balances,
  };
  writeFileSync(`${ROOT}${file}`, JSON.stringify(proof, null, 2) + "\n", { flag: "wx" });
  console.log(`\nProof: ${file}. Check it with: npm run proof:verify -- ${file}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main().catch((e: unknown) => {
    console.error(`\n${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}

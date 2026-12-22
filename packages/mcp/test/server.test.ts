// Offline tests of the MCP server: tools over an in-memory MCP connection with a fake chain, the agent file, and the
// refusals to start. The testnet behaviour is in docs/proof/mcp-<date>.json.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { RecipientCannotReceiveError, SimulationError, TESTNET_PASSPHRASE, agentSigner, explainRefusal, tokenInfo, type HalyardClient, type TxOutcome } from "../../client/src/index.ts";
import { loadAgentFile, redactor } from "../src/agent-file.ts";
import { createServer, type ServerDeps } from "../src/server.ts";

const MAIN = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const dir = mkdtempSync(`${tmpdir()}/halyard-mcp-`);
after(() => rmSync(dir, { recursive: true, force: true }));

const cid = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n));
const tokens = { XLM: tokenInfo("XLM", TESTNET_PASSPHRASE), USDC: tokenInfo("USDC", TESTNET_PASSPHRASE) };
const contracts = { mldsaVerifier: cid(1), ed25519Verifier: cid(2), spendingLimitPolicy: cid(3), allowlistPolicy: cid(4), maxPaymentPolicy: cid(5), account: cid(6), token: tokens.XLM.contract };
const agentKey = Keypair.random();
const feePayer = Keypair.random();
const to = Keypair.random().publicKey();
const HASH = "ab".repeat(32);
const outcome = (o: Partial<TxOutcome>): TxOutcome => ({
  hash: HASH, status: "SUCCESS", ledger: 1, closedAt: null, feeCharged: 1n, txResult: "txSuccess", opResult: null, returnValue: null, contractErrors: [], hostErrors: [], metrics: {}, envelopeBytes: 0, ...o,
});
const refusedBy = (contract: string, code: number) => new SimulationError("refused", [{ contract, code }]);

interface Fake {
  transfer?: (to: string, amount: bigint) => Promise<TxOutcome>;
  forced?: () => Promise<{ outcome: TxOutcome; simulationCodes: number[] }>;
  revoked?: boolean;
}

/** Connects a real MCP client to the server; only the chain access is fake. */
async function connect(f: Fake, extra: Partial<ServerDeps> = {}) {
  const calls: { fn: string; ruleId: number; to: string; amount: bigint; token: string }[] = [];
  const client = {
    contracts,
    account: contracts.account,
    chain: { latestLedger: async () => 100 },
    balance: async () => 2_000_000_000n,
    rule: async (id: number) => (f.revoked ? null : { id, name: "r", context: "", signers: [], policies: [], validUntil: null }),
    budget: async () => ({ limit: 500_000_000n, periodLedgers: 17280, spent: 0n, remaining: 450_000_000n, atLedger: 100, nextReleaseLedger: null }),
    maxPayment: async () => 200_000_000n,
    allowlist: async () => ({ token: tokens.XLM.contract, recipients: [to] }),
    agentTransfer: async (_a: unknown, _p: unknown, ruleId: number, dest: string, amount: bigint, token: string) => {
      calls.push({ fn: "transfer", ruleId, to: dest, amount, token });
      return f.transfer ? f.transfer(dest, amount) : outcome({});
    },
    probeAgentTransfer: async () => ({}),
    agentTransferForced: async (_a: unknown, _p: unknown, ruleId: number, dest: string, amount: bigint, _probe: unknown, token: string) => {
      calls.push({ fn: "forced", ruleId, to: dest, amount, token });
      return f.forced!();
    },
  };
  const server = createServer({ client: client as unknown as HalyardClient, agent: agentSigner(agentKey), feePayer, rules: { XLM: 1, USDC: 2 }, tokens, ...extra });
  const mcp = new Client({ name: "test", version: "0" });
  const [x, y] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(x), mcp.connect(y)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await mcp.callTool({ name, arguments: args });
    return { text: (r.content as { text: string }[]).map((c) => c.text).join("\n"), isError: r.isError === true };
  };
  return { mcp, call, calls };
}

test("REVIEW R-08: an amount above i128 is refused as such, not reported as an unknown result", async () => {
  const { call, calls } = await connect({ transfer: async () => { throw new RangeError("amount"); } });
  const r = await call("pay", { token: "XLM", to, amount: "9".repeat(38) });
  assert.match(r.text, /^NOT PAID\. .*Nothing was sent\.$/);
  assert.equal(calls.length, 0);
});

test("two tools; no owner action among them", async () => {
  const { mcp } = await connect({});
  assert.deepEqual((await mcp.listTools()).tools.map((t) => t.name).sort(), ["pay", "vault_status"]);
});

test("vault_status shows balance, budget, cap and recipients, and a revoked rule", async () => {
  const s = await (await connect({})).call("vault_status");
  for (const part of ["XLM: the vault holds 200 XLM", "45 of 50 XLM per 17280 ledgers (about 24 h)", "Most for one payment: 20 XLM", to, "USDC:"]) assert.ok(s.text.includes(part), part);
  const gone = await (await connect({ revoked: true })).call("vault_status");
  assert.match(gone.text, /XLM rule \(id 1\) does not exist any more: the owner revoked it/);
});

test("pay sends the exact amount with the token's own rule and returns the transaction", async () => {
  const { call, calls } = await connect({});
  const r = await call("pay", { token: "USDC", to, amount: "1.0000001" });
  assert.equal(r.isError, false);
  assert.ok(r.text.startsWith("PAID: 1.0000001 USDC") && r.text.includes(HASH));
  assert.deepEqual(calls, [{ fn: "transfer", ruleId: 2, to, amount: 10_000_001n, token: tokens.USDC.contract }]);
});

test("the server does not apply the limits itself: a payment over every limit still goes to the chain", async () => {
  const { call, calls } = await connect({ transfer: async () => { throw refusedBy(contracts.spendingLimitPolicy, 3221); } });
  const other = Keypair.random().publicKey();
  const r = await call("pay", { token: "XLM", to: other, amount: "999999" });
  assert.equal(calls.length, 1); // asked once, nothing submitted after the refusal
  assert.equal(r.isError, true);
  assert.match(r.text, /REFUSED by the chain.*spending limit \(error 3221 SpendingLimitExceeded\).*Nothing was sent/);
});

test("refusals name the contract that raised the error, also where numbers overlap", () => {
  const by = (contract: string, code: number) => explainRefusal([{ contract, code }], contracts);
  assert.equal(by(contracts.allowlistPolicy, 15).name, "RecipientNotAllowed");
  assert.equal(by(contracts.maxPaymentPolicy, 111).source, "per-payment cap");
  assert.equal(by(contracts.account, 3000).name, "ContextRuleNotFound");
  assert.equal(by(contracts.allowlistPolicy, 13).name, "MuxedOrInvalidRecipient");
  assert.equal(by(contracts.token, 13).name, "TrustlineMissingError");
  assert.equal(by(cid(9), 13).source, "unknown");
  assert.deepEqual([explainRefusal([], contracts, undefined, [15]).source, explainRefusal([], contracts, undefined, [15]).code], ["unknown", 15]);
});

test("--demo-submit-refused submits a refused payment and returns its transaction", async () => {
  const no = { contract: contracts.allowlistPolicy, code: 15 };
  const { call, calls } = await connect(
    { transfer: async () => { throw refusedBy(no.contract, no.code); }, forced: async () => ({ outcome: outcome({ status: "FAILED", contractErrors: [no] }), simulationCodes: [15] }) },
    { submitRefused: true },
  );
  const r = await call("pay", { token: "XLM", to, amount: "1" });
  assert.deepEqual(calls.map((c) => c.fn), ["transfer", "forced"]);
  assert.equal(r.isError, true);
  assert.ok(r.text.startsWith("REFUSED on-chain") && r.text.includes(HASH) && r.text.includes("RecipientNotAllowed"));
});

test("bad input is refused before the chain is asked", async () => {
  const { call, calls } = await connect({});
  for (const amount of ["0", "-1", "1e3", "0.00000001", ""]) assert.match((await call("pay", { token: "XLM", to, amount })).text, /^NOT PAID/, amount);
  assert.match((await call("pay", { token: "XLM", to: feePayer.secret(), amount: "1" })).text, /not a valid Stellar address/);
  assert.equal(calls.length, 0);
  const { call: noUsdc } = await connect({}, { rules: { XLM: 1 } });
  assert.match((await noUsdc("pay", { token: "USDC", to, amount: "1" })).text, /no rule for USDC/);
});

test("an unclear result is never reported as unpaid, and the error text is not passed on", async () => {
  for (const transfer of [async () => { throw new Error(`socket ${agentKey.secret()}`); }, async () => outcome({ status: "NOT_FOUND" })]) {
    const r = await (await connect({ transfer })).call("pay", { token: "XLM", to, amount: "1" });
    assert.match(r.text, /^RESULT UNKNOWN.*may or may not have gone through/);
    assert.ok(!r.text.includes(agentKey.secret()));
  }
  const line = await (await connect({ transfer: async (r) => { throw new RecipientCannotReceiveError(r, "has no USDC trustline"); } })).call("pay", { token: "USDC", to, amount: "1" });
  assert.match(line.text, /The recipient has no USDC trustline\. Nothing was sent/);
});

test("a slow payment is answered in time, and the next call is turned down unsent instead of queued behind it", async () => {
  let finish: (o: TxOutcome) => void = () => {};
  const { call, calls } = await connect({ transfer: () => new Promise<TxOutcome>((ok) => { finish = ok; }) }, { answerWithinMs: 120, queueWaitMs: 40 });
  const [slow, next] = await Promise.all([call("pay", { token: "XLM", to, amount: "1" }), call("pay", { token: "XLM", to, amount: "2" })]);
  assert.match(slow.text, /^RESULT UNKNOWN.*wait 5 minutes/);
  assert.match(next.text, /^NOT PAID.*earlier payment is still being processed\. Nothing was sent/);
  assert.match((await call("pay", { token: "XLM", to, amount: "1" })).text, /^NOT PAID/); // a repeat while the first is open
  finish(outcome({}));
  await new Promise((ok) => setTimeout(ok, 20));
  assert.deepEqual(calls.filter((c) => c.fn === "transfer").length, 1); // the turned-down calls never ran
});

test("payments run one at a time", async () => {
  let open = 0;
  let most = 0;
  const { call } = await connect({ transfer: async () => { most = Math.max(most, ++open); await new Promise((r) => setTimeout(r, 5)); open--; return outcome({}); } });
  await Promise.all([1, 2, 3].map(() => call("pay", { token: "XLM", to, amount: "1" })));
  assert.equal(most, 1);
});

const file = { network: "testnet", contracts, rules: { XLM: 1 }, agentSecret: agentKey.secret(), feePayerSecret: feePayer.secret() };
const write = (name: string, v: unknown) => { writeFileSync(`${dir}/${name}`, typeof v === "string" ? v : JSON.stringify(v)); return `${dir}/${name}`; };

test("agent.json: owner.json, other networks, the owner's rule and unknown fields are refused without quoting values", () => {
  assert.equal(loadAgentFile(write("agent.json", file)).rules.XLM, 1);
  assert.throws(() => loadAgentFile(`${dir}/owner.json`), /must point to an agent\.json/); // refused by name: the file does not even exist
  for (const bad of [{ ...file, network: "public" }, { ...file, rules: { XLM: 0 } }, { ...file, ownerMlDsa65Seed: "c0ffee" }, { ...file, agentSecret: `${agentKey.secret()}x` }, `{"agentSecret":"${agentKey.secret()}"`]) {
    assert.throws(() => loadAgentFile(write("agent.json", bad)), (e: Error) => !e.message.includes(agentKey.secret()) && !e.message.includes("c0ffee"));
  }
});

test("redactor removes both secrets, as strkey and as hex", () => {
  const r = redactor(file);
  const raw = Buffer.from(agentKey.rawSecretKey()).toString("hex");
  assert.equal(r(`a ${file.agentSecret} b ${file.feePayerSecret} c ${raw}`), "a [secret] b [secret] c [secret]");
});

test("the server process refuses mainnet and a wrong file, with nothing on stdout and no key on stderr", () => {
  const path = write("agent.json", file);
  const run = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, [MAIN, ...args], { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" });
  const runs = [
    run(["--agent", path], { STELLAR_NETWORK_PASSPHRASE: "Public Global Stellar Network ; September 2015" }),
    run(["--agent", `${dir}/owner.json`]),
    run([]),
  ];
  for (const [i, want] of [/testnet only/, /must point to an agent\.json/, /usage/].entries()) {
    assert.equal(runs[i].status, 1);
    assert.match(runs[i].stderr, want);
    assert.equal(runs[i].stdout, "");
    assert.ok(!runs[i].stderr.includes(file.agentSecret) && !runs[i].stderr.includes(file.feePayerSecret));
  }
});

test("the server's source uses no owner function and opens no port", () => {
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  for (const f of readdirSync(src)) {
    const code = readFileSync(src + f, "utf8").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(code, /ownerSigner|ownerTransfer|ownerAuth|addAgentRule|removeRule|mldsaKeyFromSeed|loadOrCreateOwnerKey|createServer\(\s*\(req|node:http|node:net|\.listen\(/, f);
  }
});

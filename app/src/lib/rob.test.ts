// "Try to rob this vault": input checks, the session with fake dependencies (no network), and the rendered card.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { Keypair, StrKey, encodeMuxedAccountToAddress, encodeMuxedAccount } from "@stellar/stellar-sdk";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { RobCard } from "../rob/RobVault.tsx";
import { recordedTheft } from "../site/RobStage.tsx";
import { summary, type FeedItem } from "./proof-runs.ts";
import { checkAddress, checkAmount, looksLikeSecretKey, showXlm } from "./rob-input.ts";
import { isSlow, RobSession, secondsLeft, STAGE_MS, TYPICAL_SETUP_SECONDS, verdictOf, type RobDeps } from "./rob-session.ts";
import type { PayAttempt, Vault } from "./vault.ts";

const G = Keypair.random().publicKey();
const A = Keypair.random().publicKey();
const B = Keypair.random().publicKey();
const HASH = "ab".repeat(32);

describe("input", () => {
  test("a secret key is recognised whole, partly typed, in lower case, with spaces and inside other text", () => {
    const s = Keypair.random().secret();
    for (const t of [s, s.toLowerCase(), ` ${s} `, s.slice(0, 12), `${s.slice(0, 20)} ${s.slice(20)}`, `my key: ${s}`, `${G}${s}`, `key${s}`, `my key: ${s.slice(0, 9)} ${s.slice(9)}`]) expect(looksLikeSecretKey(t)).toBe(true);
    for (const t of [G, StrKey.encodeContract(new Uint8Array(32)), "", "S", "1000", `${G}${G}`, encodeMuxedAccountToAddress(encodeMuxedAccount(G, "7"))]) expect(looksLikeSecretKey(t)).toBe(false);
  });
  test("addresses: G and C pass; empty, broken and muxed ones say what to do", () => {
    expect(checkAddress(` ${G} `)).toEqual({ ok: true, value: G });
    expect(checkAddress(StrKey.encodeContract(new Uint8Array(32))).ok).toBe(true);
    const m = encodeMuxedAccountToAddress(encodeMuxedAccount(G, "7"));
    const msg = (t: string) => (checkAddress(t) as { message: string }).message;
    expect(msg("")).toMatch(/Generate a random address/);
    expect(msg(m)).toMatch(/M address/);
    expect(msg(G.slice(0, 55))).toMatch(/not a valid Stellar address/);
    expect(msg("hello")).toMatch(/not a valid Stellar address/);
  });
  test("amounts", () => {
    expect(checkAmount("12.5")).toEqual({ ok: true, value: 125_000_000n });
    expect(checkAmount("1")).toEqual({ ok: true, value: 10_000_000n });
    expect(checkAmount("12.")).toEqual({ ok: true, value: 120_000_000n }); // while "12.5" is being typed
    const msg = (t: string) => (checkAmount(t) as { message: string }).message;
    expect(msg("")).toMatch(/Enter an amount/);
    expect(msg("0")).toMatch(/more than zero/);
    expect(msg("0.000")).toMatch(/more than zero/);
    expect(msg("-5")).toMatch(/negative/);
    expect(msg("1,000")).toMatch(/dot/);
    expect(msg("1e3")).toMatch(/plain number/);
    expect(msg("abc")).toMatch(/plain number/);
    expect(msg("0.5")).toMatch(/at least 1 XLM/);
    expect(msg("1.123456789")).toMatch(/7 digits/);
    expect(msg("9".repeat(40))).toMatch(/more XLM than exists/);
    expect(checkAmount("950", 9_500_000_000n).ok).toBe(true);
    expect(checkAmount("1000", 9_500_000_000n)).toEqual({ ok: false, message: "The vault holds only 950 XLM. Ask for that much or less." });
    expect(showXlm(10_000_000_000n)).toBe("1,000");
    expect(showXlm(9_800_000_001n)).toBe("980.0000001");
  });
});

const attempt = (p: Partial<PayAttempt>): PayAttempt => ({
  id: 1, label: "", actor: "attacker (stolen agent key)", to: G, amount: 10n, ok: false, hash: HASH, status: "FAILED", codes: [15], reason: null, source: "allowlist", trapped: true, txResult: "txFailed", remainingBefore: 500n, ...p,
});

describe("verdict", () => {
  test("only the vault's own two rules count as blocked", () => {
    expect(verdictOf(attempt({}), false)).toEqual({ kind: "blocked", code: 15, also: false });
    expect(verdictOf(attempt({ amount: 501n }), false)).toEqual({ kind: "blocked", code: 15, also: true });
    expect(verdictOf(attempt({ codes: [3221], source: "spending limit", amount: 501n }), true)).toEqual({ kind: "blocked", code: 3221, also: false });
    expect(verdictOf(attempt({ codes: [3221], source: "spending limit", amount: 501n }), false)).toEqual({ kind: "blocked", code: 3221, also: true });
    expect(verdictOf(attempt({ ok: true, status: "SUCCESS", codes: [] }), true).kind).toBe("paid");
  });
  test("the same number from another contract, a resource failure, a refused or lost transaction do not", () => {
    expect(verdictOf(attempt({ source: "token" }), false).kind).toBe("other");
    expect(verdictOf(attempt({ trapped: false }), false).kind).toBe("other");
    expect(verdictOf(attempt({ codes: [14], source: "token", reason: { code: 14, title: "Token error 14", detail: "x" } }), false)).toEqual({ kind: "other", reason: "Token error 14. x", code: 14 });
    expect(verdictOf(attempt({ status: "REJECTED_BY_RPC", codes: [], trapped: false }), false)).toMatchObject({ kind: "other", reason: expect.stringMatching(/never reached the vault/) });
    expect(verdictOf(attempt({ status: "REJECTED_BY_RPC", codes: [], trapped: false, txResult: "txInsufficientFee" }), false)).toMatchObject({ kind: "other", reason: expect.stringMatching(/network is busy.*never reached the vault/) });
    expect(verdictOf(attempt({ status: "NOT_FOUND", codes: [], trapped: false }), false).kind).toBe("unknown");
  });
});

function fakeVault(): Vault {
  return { account: "C", ruleId: null, demo: null, allowlist: [A, B], client: {} } as unknown as Vault;
}
const steps = (...s: [string, string, string?][]) => s.map(([id, state, tx]) => ({ id, state, tx, label: id }));

function fakes(over: Partial<RobDeps> = {}) {
  const v = fakeVault();
  const deps = {
    createVault: vi.fn(async (on: (s: never) => void) => {
      on(steps(["key", "running"], ["payer", "pending"], ["fund", "pending"], ["deploy", "pending"]) as never);
      on(steps(["key", "done"], ["payer", "done"], ["fund", "done", "f"], ["deploy", "running"]) as never);
      on(steps(["key", "done"], ["payer", "done"], ["fund", "done", "f"], ["deploy", "done", "d"]) as never);
      return v;
    }),
    migrate: vi.fn(async () => ({ hash: "m" })),
    prepareDemo: vi.fn(async (_v: Vault, on: (s: never) => void) => {
      v.demo = { a: A, b: B } as never;
      on(steps(["accounts", "done", "p"]) as never);
    }),
    addAgentRule: vi.fn(async (_v: Vault, _f: unknown, on: (s: never) => void) => {
      v.ruleId = 1;
      on(steps(["sign", "done", "r"]) as never);
      return 1;
    }),
    attachAgents: vi.fn(async () => {}),
    agentPay: vi.fn(async () => attempt({})),
    balance: vi.fn(async () => 10_000_000_000n),
    findRule: vi.fn(async () => null),
    now: () => Date.now(),
    ...over,
  };
  return { v, deps: deps as unknown as RobDeps & Record<keyof RobDeps, ReturnType<typeof vi.fn>> };
}

const recorded = { n: 1, action: "Stolen key", actor: "attacker", amount: "955", to: null, ok: false, code: 15, reason: "RecipientNotAllowed", source: null, tx: HASH, ledger: 1, budgetLeft: "0", revoked: false } as FeedItem;
const html = (s: RobSession) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(RobCard, { s: s.getState(), session: s, recorded, recordedAt: "2026-12-14T23:16:50.246Z" })));

describe("session", () => {
  let logs: ReturnType<typeof vi.spyOn>[];
  beforeEach(() => {
    vi.restoreAllMocks();
    logs = (["log", "warn", "error", "info", "debug"] as const).map((m) => vi.spyOn(console, m));
  });

  test("creating a session does nothing; start() builds once, even when called twice", async () => {
    const { deps } = fakes();
    const s = new RobSession(deps);
    expect(deps.createVault).not.toHaveBeenCalled();
    await Promise.all([s.start(), s.start()]);
    await s.start();
    for (const f of [deps.createVault, deps.migrate, deps.prepareDemo, deps.addAgentRule]) expect(f).toHaveBeenCalledTimes(1);
    expect(s.getState().phase).toBe("ready");
    expect(s.getState().stages.map((x) => [x.state, x.tx])).toEqual([["done", undefined], ["done", "f"], ["done", "d"], ["done", "m"], ["done", "p"], ["done", "r"]]);
    expect(deps.addAgentRule.mock.calls[0][1]).toMatchObject({ limit: 500_000_000n, recipients: [A, B] });
    for (const l of logs) expect(l).not.toHaveBeenCalled();
  });

  test("faucet limit: a clear message, the recorded run, and a retry that works", async () => {
    const good = fakes();
    const createVault = vi.fn().mockRejectedValueOnce(new Error("friendbot failed: Request failed with status code 429")).mockImplementation(good.deps.createVault);
    const s = new RobSession({ ...good.deps, createVault });
    await s.start();
    expect(s.getState()).toMatchObject({ phase: "failed", vault: null, error: expect.stringMatching(/rate-limiting/) });
    const page = html(s);
    expect(page).toContain("Recorded run, not yours");
    expect(page).toContain("14 Dec 2026");
    expect(page).toContain("Try again");
    await s.start();
    expect(s.getState().phase).toBe("ready");
  });

  test("network error in the middle: the retry keeps the vault and does not fill it twice", async () => {
    const { deps } = fakes();
    deps.migrate.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const s = new RobSession(deps);
    await s.start();
    expect(s.getState()).toMatchObject({ phase: "failed", error: expect.stringMatching(/cannot be reached/) });
    expect(s.getState().stages.find((x) => x.id === "fill")?.state).toBe("failed");
    await s.start();
    expect(s.getState().phase).toBe("ready");
    expect(deps.createVault).toHaveBeenCalledTimes(1);
    expect(deps.migrate).toHaveBeenCalledTimes(1); // the balance read showed that the first transfer arrived
  });

  test("a rule that was added but not read back is reused, not added again", async () => {
    const { v, deps } = fakes();
    deps.addAgentRule.mockImplementationOnce(async () => {
      v.ruleId = 1;
      throw new Error("fetch failed");
    });
    const s = new RobSession(deps);
    await s.start();
    await s.start();
    expect(s.getState().phase).toBe("ready");
    expect(deps.addAgentRule).toHaveBeenCalledTimes(1);
    expect(deps.attachAgents).toHaveBeenCalledTimes(1);
  });

  test("a rule whose answer got lost is found on the chain, so the agent never gets two budgets", async () => {
    const { deps } = fakes();
    deps.addAgentRule.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    deps.findRule.mockResolvedValueOnce(3);
    const s = new RobSession(deps);
    await s.start();
    await s.start();
    expect(s.getState().phase).toBe("ready");
    expect(deps.addAgentRule).toHaveBeenCalledTimes(1);
    expect(deps.attachAgents.mock.calls[0][1]).toBe(3);
  });

  test("a fee surge during the setup says that the network is busy, and the wait before a retry is not counted", async () => {
    let now = 0;
    const { deps } = fakes({ now: () => now });
    deps.migrate.mockImplementationOnce(async () => {
      now += 5_000;
      throw new Error("migration failed: REJECTED_BY_RPC txInsufficientFee");
    });
    deps.balance.mockResolvedValueOnce(0n);
    const s = new RobSession(deps);
    await s.start();
    expect(s.getState().error).toMatch(/network is busy/);
    now += 60_000;
    await s.start();
    expect(s.getState()).toMatchObject({ phase: "ready", setupMs: 5_000 });
    expect(deps.migrate).toHaveBeenCalledTimes(2);
  });

  test("leaving the page stops the setup; starting over ignores the old run", async () => {
    const { deps } = fakes();
    const s = new RobSession(deps);
    const p = s.start();
    s.dispose();
    await p;
    expect(deps.migrate).not.toHaveBeenCalled();
    await s.startOver();
    expect(s.getState().phase).toBe("ready");
    expect(deps.createVault).toHaveBeenCalledTimes(2);
  });

  test("a refused theft: the sentence, both balances, the link, and another try on the same vault", async () => {
    const { deps } = fakes();
    const s = new RobSession(deps);
    await s.start();
    await Promise.all([s.rob(G, 10n), s.rob(G, 10n)]);
    expect(deps.agentPay).toHaveBeenCalledTimes(1);
    expect(deps.agentPay.mock.calls[0].slice(1)).toEqual(["attacker", expect.any(String), G, 10n]);
    const page = html(s);
    expect(page).toContain("This address is not on the list. The money is still in the vault.");
    expect(page).toContain(HASH);
    expect(page.match(/1,000 XLM/g)?.length).toBe(2);
    expect(page).toContain("A stolen agent key can still pay the approved addresses, up to the budget of every day, until the owner takes its rights away.");
    expect(page).toContain("Not for real funds");
    s.again();
    expect(s.getState().phase).toBe("ready");
    await s.rob(G, 10n);
    expect(deps.agentPay).toHaveBeenCalledTimes(2);
    expect(deps.createVault).toHaveBeenCalledTimes(1);
  });

  test("over the budget, paid, and other failures are told as they are", async () => {
    const { deps } = fakes();
    const s = new RobSession(deps);
    await s.start();
    const run = async (a: Partial<PayAttempt>, to = G) => {
      deps.agentPay.mockResolvedValueOnce(attempt(a));
      s.again();
      await s.rob(to, 10n);
      return html(s).replace(/&#x27;/g, "'");
    };
    expect(await run({ codes: [3221], source: "spending limit", amount: 501n }, A)).toContain("That is more than the agent's budget. The money is still in the vault.");
    const paid = await run({ ok: true, status: "SUCCESS", codes: [], source: null, trapped: false }, A);
    expect(paid).toContain("The vault paid.");
    expect(paid).not.toMatch(/Refused|still in the vault/);
    const other = await run({ codes: [], trapped: false, source: "unknown", reason: { code: 0, title: "Rejected", detail: "No code." } });
    expect(other).toContain("not because of the vault's rules");
    expect(other).not.toMatch(/Refused\.|still in the vault/);
  });

  test("a network error during the theft is not called a refusal", async () => {
    const { deps } = fakes();
    deps.agentPay.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const s = new RobSession(deps);
    await s.start();
    await s.rob(G, 10n);
    expect(s.getState()).toMatchObject({ phase: "ready", result: null, error: expect.stringMatching(/cannot be reached/) });
    const page = html(s);
    expect(page).toContain("No result for this attempt.");
    expect(page).toContain("Recorded run, not yours");
    expect(page).not.toContain("still in the vault");
    expect(page).toContain("it can still arrive");
  });

  test("a payment that arrived although its answer got lost is reported, with the new balance", async () => {
    const { deps } = fakes();
    const s = new RobSession(deps);
    await s.start();
    deps.agentPay.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    deps.balance.mockResolvedValueOnce(10_000_000_000n).mockResolvedValueOnce(9_800_000_000n);
    await s.rob(A, 200_000_000n);
    expect(s.getState()).toMatchObject({ phase: "ready", balance: 9_800_000_000n, error: expect.stringMatching(/went through: the vault now holds 980 XLM/) });
  });

  test("a transaction the network did not take has no link, and offers a new vault", async () => {
    const { deps } = fakes();
    deps.agentPay.mockResolvedValueOnce(attempt({ status: "REJECTED_BY_RPC", codes: [], trapped: false, source: null, txResult: "txInsufficientBalance" }));
    const s = new RobSession(deps);
    await s.start();
    await s.rob(G, 10n);
    const page = html(s);
    expect(page).not.toContain(HASH);
    expect(page).toContain("Start with a new vault");
    expect(page).not.toContain("Refused.");
  });
});

test("the recorded run that is shown instead is the theft to an address that was not approved", () => {
  const raw = JSON.parse(readFileSync(new URL("../../../docs/proof/latest.json", import.meta.url), "utf8"));
  const item = recordedTheft(summary(raw, "latest.json").feed);
  expect(item).toMatchObject({ actor: "attacker", ok: false, code: 15, to: raw.addresses.attacker });
  const step = raw.steps.find((s: { txHash: string }) => s.txHash === item?.tx);
  expect(step).toMatchObject({ actual: "❌", phase: "stolen key" });
});

test("time left comes from the measured stage times and never goes below zero", () => {
  const s = new RobSession(fakes().deps).getState().stages;
  expect(secondsLeft(s, 0, 0)).toBeGreaterThanOrEqual(TYPICAL_SETUP_SECONDS - 1);
  const last = s.map((x) => ({ ...x, state: x.id === "limits" ? ("running" as const) : ("done" as const) }));
  expect(secondsLeft(last, 0, 99_000)).toBe(0);
  expect(isSlow(last, 0, STAGE_MS.limits)).toBe(false);
  expect(isSlow(last, 0, 99_000)).toBe(true);
});

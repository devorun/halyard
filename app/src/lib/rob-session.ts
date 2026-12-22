// "Try to rob this vault" (landing page): one visitor's session. It runs the panel's own setup code (vault.ts) in one
// go, then sends the visitor's payment, signed with the real agent key, to testnet. No React here, so the whole flow is
// testable with fake dependencies. Keys exist only inside the Vault object, in this tab's memory.
import { Keypair } from "@stellar/stellar-sdk";
import { xlm } from "../../../packages/client/src/index.ts";
import { humanError } from "./errors.ts";
import { showXlm } from "./rob-input.ts";
import { addAgentRule, agentPay, attachAgents, createVault, migrate, prepareDemo, type PayAttempt, type Step, type Vault } from "./vault.ts";

export const ROB_VAULT_XLM = "1000";
export const ROB_BUDGET_XLM = "50";
/** One day in 5-second ledgers, the window of the showcase vault too. */
const ROB_WINDOW_LEDGERS = 17_280;

export type StageId = "keys" | "fund" | "deploy" | "fill" | "agent" | "limits";

/**
 * Typical duration of each stage in milliseconds, measured on testnet on 2026-12-22 (docs/DESIGN.md, section 6a).
 * Only for the "about N seconds left" text; nothing waits for them.
 */
export const STAGE_MS: Record<StageId, number> = { keys: 100, fund: 3000, deploy: 5200, fill: 5100, agent: 5000, limits: 8500 };

const LABELS: readonly (readonly [StageId, string])[] = [
  ["keys", "Make the keys, here in your browser"],
  ["fund", "Get free test money from the Stellar faucet"],
  ["deploy", "Build your vault on the test network"],
  ["fill", `Put ${Number(ROB_VAULT_XLM).toLocaleString("en-US")} test XLM inside`],
  ["agent", "Create the agent and two addresses it may pay"],
  ["limits", `Limit the agent to those two addresses and ${ROB_BUDGET_XLM} XLM a day`],
];

export interface Stage {
  readonly id: StageId;
  readonly label: string;
  readonly state: "pending" | "running" | "done" | "failed";
  readonly tx?: string;
}

export type Verdict =
  /** The payment went through: the address is approved and the amount was within the budget. */
  | { readonly kind: "paid" }
  /** Refused on-chain by the vault's own rule. `also`: the other rule would have refused it too. */
  | { readonly kind: "blocked"; readonly code: 15 | 3221; readonly also: boolean }
  /** It failed on-chain for another reason, or never got on-chain. Not a win for the vault. */
  | { readonly kind: "other"; readonly reason: string; readonly code: number | null }
  /** Sent, but no result was read in time. */
  | { readonly kind: "unknown" };

export interface RobResult {
  readonly verdict: Verdict;
  readonly to: string;
  readonly amount: bigint;
  readonly hash: string | null;
  /** Vault balance read from the chain before and after; null if that read failed. */
  readonly before: bigint | null;
  readonly after: bigint | null;
}

export type Phase = "building" | "failed" | "ready" | "attacking" | "result";

export interface RobState {
  readonly phase: Phase;
  readonly stages: readonly Stage[];
  readonly startedAt: number;
  readonly stageStartedAt: number;
  /** How long the setup took, once it is done. */
  readonly setupMs: number | null;
  readonly attackStartedAt: number | null;
  readonly vault: Vault | null;
  readonly balance: bigint | null;
  /** The agent's budget left, as read from the chain before the last attempt minus what that attempt paid. */
  readonly budgetLeft: bigint | null;
  readonly result: RobResult | null;
  /** Why the setup stopped, or why the last attempt gave no result. */
  readonly error: string | null;
}

export interface RobDeps {
  readonly createVault: typeof createVault;
  readonly migrate: typeof migrate;
  readonly prepareDemo: typeof prepareDemo;
  readonly addAgentRule: typeof addAgentRule;
  readonly attachAgents: typeof attachAgents;
  readonly agentPay: typeof agentPay;
  readonly balance: (v: Vault) => Promise<bigint>;
  /** The id of an agent rule that is on the account already, or null. */
  readonly findRule: (v: Vault) => Promise<number | null>;
  readonly now: () => number;
}

const REAL: RobDeps = {
  createVault,
  migrate,
  prepareDemo,
  addAgentRule,
  attachAgents,
  agentPay,
  balance: (v) => v.client.balance(v.account),
  findRule: async (v) => (await v.client.rules()).find((r) => r.id !== 0)?.id ?? null,
  now: () => Date.now(),
};

/** What a finished attempt means. Only a refusal by the vault's own two rules counts as "blocked". */
export function verdictOf(a: Pick<PayAttempt, "ok" | "status" | "trapped" | "codes" | "source" | "reason" | "txResult" | "remainingBefore" | "amount">, listed: boolean): Verdict {
  if (a.ok) return { kind: "paid" };
  if (a.status === "NOT_FOUND") return { kind: "unknown" };
  const over = a.remainingBefore !== null && a.amount > a.remainingBefore;
  if (a.status === "FAILED" && a.trapped) {
    if (a.source === "allowlist" && a.codes[0] === 15) return { kind: "blocked", code: 15, also: over };
    if (a.source === "spending limit" && a.codes[0] === 3221) return { kind: "blocked", code: 3221, also: !listed };
  }
  return { kind: "other", reason: reasonText(a), code: a.codes[0] ?? null };
}

function reasonText({ reason: r, status, txResult }: Pick<PayAttempt, "reason" | "status" | "txResult">): string {
  if (status === "REJECTED_BY_RPC") {
    const why = humanError(txResult);
    return why === txResult ? `The network did not accept the transaction (${txResult}), so it never reached the vault.` : `${why} It never reached the vault.`;
  }
  return r ? `${r.title}. ${r.detail}` : "The transaction failed without a reason.";
}

/** Seconds left in the setup by the measured times; 0 when the running stage and all others should be over by now. */
export function secondsLeft(stages: readonly Stage[], stageStartedAt: number, now: number): number {
  let ms = 0;
  for (const s of stages) {
    if (s.state === "pending") ms += STAGE_MS[s.id];
    else if (s.state === "running") ms += Math.max(0, STAGE_MS[s.id] - (now - stageStartedAt));
  }
  return Math.ceil(ms / 1000);
}

export const TYPICAL_SETUP_SECONDS = Math.round(Object.values(STAGE_MS).reduce((a, b) => a + b, 0) / 1000);

/** True once the running stage has taken clearly longer than in our test runs. */
export function isSlow(stages: readonly Stage[], stageStartedAt: number, now: number): boolean {
  const s = stages.find((x) => x.state === "running");
  return s !== undefined && now - stageStartedAt > STAGE_MS[s.id] * 2 + 2000;
}

/** A public address whose secret key is dropped at once: it is never shown, kept or returned. */
export function randomAddress(): string {
  return Keypair.random().publicKey();
}

const freshStages = (): Stage[] => LABELS.map(([id, label]) => ({ id, label, state: "pending" }));

export class RobSession {
  private readonly deps: RobDeps;
  private readonly listeners = new Set<() => void>();
  private state: RobState;
  /** Raised by every (re)start and by dispose(): a run that is no longer current stops before its next stage. */
  private run = 0;
  private busy = false;
  private resumed = false;
  private failedAt = 0;

  constructor(deps: Partial<RobDeps> = {}) {
    this.deps = { ...REAL, ...deps };
    this.state = this.initial();
  }

  private initial(): RobState {
    const now = this.deps.now();
    return { phase: "building", stages: freshStages(), startedAt: now, stageStartedAt: now, setupMs: null, attackStartedAt: null, vault: null, balance: null, budgetLeft: null, result: null, error: null };
  }

  readonly getState = (): RobState => this.state;
  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private set(patch: Partial<RobState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  private mark(id: StageId, state: Stage["state"], tx?: string) {
    const cur = this.state.stages.find((s) => s.id === id);
    if (cur?.state === state && cur.tx === tx) return;
    const stages = this.state.stages.map((s) => (s.id === id ? { ...s, state, ...(tx ? { tx } : {}) } : s));
    this.set({ stages, ...(state === "running" ? { stageStartedAt: this.deps.now() } : {}) });
  }

  /** Starts the setup, or continues it after a failure: from the stage that failed once there is a vault, else from the beginning. A second call while it runs does nothing. */
  async start(): Promise<void> {
    if (this.busy || (this.state.phase !== "building" && this.state.phase !== "failed")) return;
    this.busy = true;
    const run = ++this.run;
    // After a failure, do not count the time the visitor waited before trying again.
    const idle = this.state.phase === "failed" ? this.deps.now() - this.failedAt : 0;
    this.set({ phase: "building", error: null, startedAt: this.state.startedAt + idle });
    try {
      await this.build(run);
    } catch (e) {
      if (run !== this.run) return;
      const failed = this.state.stages.find((s) => s.state === "running");
      if (failed) this.mark(failed.id, "failed");
      this.resumed = true;
      this.failedAt = this.deps.now();
      this.set({ phase: "failed", error: humanError(e) });
    } finally {
      if (run === this.run) this.busy = false;
    }
  }

  /** Drops this vault and builds a new one, also while a stage hangs (its late answer is ignored). */
  startOver(): Promise<void> {
    this.dispose();
    this.state = this.initial();
    return this.start();
  }

  /** The visitor left the page: no further stage is started. */
  dispose() {
    this.run++;
    this.busy = false;
    this.resumed = false;
  }

  private async build(run: number): Promise<void> {
    const d = this.deps;
    const current = () => run === this.run;
    if (!this.state.vault) {
      const map: Record<string, StageId> = { key: "keys", payer: "keys", fund: "fund", deploy: "deploy" };
      this.set({ stages: freshStages() });
      const vault = await d.createVault((steps: Step[]) => {
        if (!current()) return;
        for (const s of steps) {
          const id = map[s.id];
          // "keys" covers two instant steps: it is done with the second one.
          if (!id || (s.id === "key" && s.state === "done")) continue;
          if (s.state === "running" || s.state === "done") this.mark(id, s.state, s.tx);
        }
      });
      if (!current()) return;
      this.set({ vault });
    }
    const v = this.state.vault as Vault;
    const stage = async (id: StageId, fn: () => Promise<string | undefined>) => {
      if (!current() || this.state.stages.find((s) => s.id === id)?.state === "done") return;
      this.mark(id, "running");
      const tx = await fn();
      if (current()) this.mark(id, "done", tx);
    };

    await stage("fill", async () => {
      // After a failure the first transfer may still have gone through: look before sending a second one.
      if (this.resumed && (await d.balance(v)) > 0n) return undefined;
      return (await d.migrate(v, ROB_VAULT_XLM)).hash;
    });
    await stage("agent", async () => {
      let tx: string | undefined;
      if (!v.demo) await d.prepareDemo(v, (s) => (tx = s.find((x) => x.tx)?.tx));
      return tx;
    });
    await stage("limits", async () => {
      let tx: string | undefined;
      // The rule of the first try may be on the chain although its answer got lost: a second one would double the budget.
      const existing = v.ruleId ?? (this.resumed ? await d.findRule(v) : null);
      if (existing !== null) await d.attachAgents(v, existing, () => {});
      else {
        if (!v.demo) throw new Error("the agent is missing");
        const form = { limit: xlm(ROB_BUDGET_XLM), periodLedgers: ROB_WINDOW_LEDGERS, recipients: [v.demo.a, v.demo.b] };
        await d.addAgentRule(v, form, (s) => (tx = s.find((x) => x.tx)?.tx), () => {});
      }
      return tx;
    });
    if (!current()) return;
    const balance = await d.balance(v).catch(() => null);
    if (!current()) return;
    this.set({ phase: "ready", balance, setupMs: d.now() - this.state.startedAt });
  }

  /** Sends the visitor's payment, signed with the agent key and paid for by the "attacker" account. */
  async rob(to: string, amount: bigint): Promise<void> {
    const v = this.state.vault;
    if (this.busy || !v || this.state.phase !== "ready") return;
    this.busy = true;
    const run = this.run;
    this.set({ phase: "attacking", error: null, result: null, attackStartedAt: this.deps.now() });
    let before: bigint | null = null;
    try {
      before = await this.deps.balance(v).catch(() => null);
      const a = await this.deps.agentPay(v, "attacker", "Payment signed with the stolen agent key", to, amount);
      const after = await this.deps.balance(v).catch(() => null);
      if (run !== this.run) return;
      const result: RobResult = { verdict: verdictOf(a, v.allowlist.includes(to)), to, amount, hash: a.status === "REJECTED_BY_RPC" ? null : a.hash, before, after };
      const budgetLeft = a.remainingBefore === null ? this.state.budgetLeft : a.remainingBefore - (a.ok ? amount : 0n);
      this.set({ phase: "result", result, budgetLeft, balance: after ?? this.state.balance });
    } catch (e) {
      // The error may have come after the payment was sent, so look at the vault instead of guessing.
      const after = await this.deps.balance(v).catch(() => null);
      if (run !== this.run) return;
      const seen =
        after === null
          ? "The payment may have been sent, and the vault's balance could not be read either."
          : before !== null && after < before
            ? `But the payment went through: the vault now holds ${showXlm(after)} XLM.`
            : `The vault still holds ${showXlm(after)} XLM. If the payment was sent, it can still arrive.`;
      this.set({ phase: "ready", error: `${humanError(e)} ${seen}`, balance: after ?? this.state.balance, budgetLeft: after !== null && after === before ? this.state.budgetLeft : null });
    } finally {
      if (run === this.run) this.busy = false;
    }
  }

  /** Back to the form, with the same vault. */
  again() {
    if (this.state.phase === "result") this.set({ phase: "ready", result: null, error: null });
  }
}

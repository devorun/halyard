// Step C of the panel: demo agent, agent rule (ML-DSA signed), live agent console, status, revoke.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Bot, Ban, Gauge, Play, ShieldX, Skull } from "lucide-react";
import { AuthEntryMismatchError, formatXlm, NotRejectedError, ruleExpired, SimulationError, xlm } from "../../../packages/client/src/index.ts";
import { isTransferRecipient, MAX_RECIPIENTS, parseRecipients } from "../lib/address.ts";
import { humanError } from "../lib/errors.ts";
import { formatDuration, formatDurationLong, ledgersToSeconds, minutesToLedgers, parseExpiryHours, SECONDS_PER_LEDGER } from "../lib/ledger.ts";
import { PROGRESS_TARGET } from "../lib/progress.ts";
import { config } from "../lib/config.ts";
import { maxPerPaymentWarning, parseMaxPerPayment } from "../lib/rule-form.ts";
import { addAgentRule, adoptAgentRule, agentPay, prepareDemo, revokeAgent, vaultStatus, type PayAttempt, type Step, type Vault, type VaultStatus } from "../lib/vault.ts";
import { AddressLink, ErrorText, StepList, TxLink } from "./ui.tsx";

type Log = (text: string, tx?: string) => void;

export function AgentSection({ vault, log, onChange, onRun }: { vault: Vault; log: Log; onChange: () => void; onRun?: () => void }) {
  const [, setTick] = useState(0);
  const bump = useCallback(() => {
    setTick((t) => t + 1);
    onChange();
  }, [onChange]);
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusAt, setStatusAt] = useState(Date.now());

  const refresh = useCallback(async () => {
    try {
      setStatus(await vaultStatus(vault));
      setStatusAt(Date.now());
      setStatusError(null);
    } catch (e) {
      setStatusError(humanError(e));
    }
  }, [vault]);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 15_000);
    return () => clearInterval(t);
  }, [refresh]);

  const changed = useCallback(() => {
    bump();
    void refresh();
  }, [bump, refresh]);

  return (
    <>
      <div className="grid">
        <DemoCard vault={vault} log={log} onChange={changed} />
        <StatusCard vault={vault} status={status} statusAt={statusAt} error={statusError} onRefresh={() => void refresh()} />
      </div>
      {vault.demo && (
        <div className="grid">
          <RuleCard vault={vault} ledger={status?.ledger ?? null} log={log} onChange={changed} />
          <RevokeCard vault={vault} status={status} log={log} onChange={changed} />
        </div>
      )}
      {vault.agent && <AgentConsole vault={vault} status={status} log={log} onChange={changed} onRun={onRun} />}
    </>
  );
}

function DemoCard({ vault, log, onChange }: { vault: Vault; log: Log; onChange: () => void }) {
  const [steps, setSteps] = useState<Step[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const d = vault.demo;

  async function create() {
    setBusy(true);
    setError(null);
    try {
      let last: Step[] = [];
      await prepareDemo(vault, (s) => {
        last = s;
        setSteps(s);
      });
      for (const s of last) if (s.tx) log(s.label, s.tx);
      onChange();
    } catch (e) {
      setError(humanError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" id={PROGRESS_TARGET.demo} tabIndex={-1}>
      <h2 className="row"><Bot size={18} aria-hidden /> Demo agent</h2>
      <p className="muted small">
        A rule-based demo agent (no AI model). Its Ed25519 key is generated in this browser; a separate testnet G
        account pays its fees. It is <strong>not trusted</strong>: the limits are enforced by the vault on-chain.
      </p>
      {!d && (
        <button className="primary" onClick={create} disabled={busy}>
          {busy ? "Creating…" : "Create demo agent and recipients"}
        </button>
      )}
      <StepList steps={steps} />
      <ErrorText error={error} />
      {d && (
        <dl className="kv small">
          <dt>Demo agent key</dt>
          <dd><span className="mono">{d.agentKey.publicKey().slice(0, 10)}…</span> <span className="tag accent">demo agent</span></dd>
          <dt>Agent fee payer</dt>
          <dd><AddressLink id={d.agentPayer.publicKey()} /></dd>
          <dt>Recipient A</dt>
          <dd><AddressLink id={d.a} /></dd>
          <dt>Recipient B</dt>
          <dd><AddressLink id={d.b} /></dd>
          <dt>Recipient C</dt>
          <dd><AddressLink id={d.c} /> <span className="muted">(left off the list)</span></dd>
          <dt>Attacker</dt>
          <dd><AddressLink id={d.attacker.publicKey()} /></dd>
        </dl>
      )}
    </section>
  );
}

function RuleCard({ vault, ledger, log, onChange }: { vault: Vault; ledger: number | null; log: Log; onChange: () => void }) {
  const d = vault.demo!;
  const [limit, setLimit] = useState("50");
  const [minutes, setMinutes] = useState("10");
  const [expiryHours, setExpiryHours] = useState("");
  const [maxPer, setMaxPer] = useState("");
  const [list, setList] = useState(`${d.a}\n${d.b}`);
  const [steps, setSteps] = useState<Step[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const parsed = useMemo(() => parseRecipients(list), [list]);
  const ledgers = useMemo(() => {
    try {
      return minutesToLedgers(Number(minutes));
    } catch {
      return null;
    }
  }, [minutes]);
  // undefined = invalid input; null = no expiry (blank field).
  const expiryLedgers = useMemo(() => {
    try {
      return parseExpiryHours(expiryHours);
    } catch {
      return undefined;
    }
  }, [expiryHours]);
  let limitStroops: bigint | null = null;
  try {
    limitStroops = xlm(limit.trim());
  } catch {
    limitStroops = null;
  }
  // undefined = invalid input; null = no cap (blank field).
  const maxPerStroops = useMemo(() => {
    try {
      return parseMaxPerPayment(maxPer);
    } catch {
      return undefined;
    }
  }, [maxPer]);
  const capWarning = maxPerPaymentWarning(limitStroops, maxPerStroops ?? null);
  const capAvailable = config.maxPaymentPolicy !== null;
  const active = vault.ruleId !== null;
  // A vault that came with its rule (a backup, or the vault of the landing page): this form does not know its values.
  const [given] = useState(vault.ruleId);
  const invalid =
    parsed.errors.length > 0 || ledgers === null || limitStroops === null || limitStroops <= 0n || expiryLedgers === undefined || maxPerStroops === undefined;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (invalid || ledgers === null || limitStroops === null || expiryLedgers === undefined || maxPerStroops === undefined) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const found = await adoptAgentRule(vault, (m) => log(m));
      if (found !== null) {
        setSteps([]);
        setNotice(`Rule ${found} of this agent was on the vault already, probably from a try whose answer got lost. No second rule was added. Its budget is in the status card; to change it, revoke the rule first.`);
        onChange();
        return;
      }
      let last: Step[] = [];
      const form = { limit: limitStroops, periodLedgers: ledgers, recipients: parsed.recipients, expiresInLedgers: expiryLedgers, maxPerPayment: maxPerStroops };
      const id = await addAgentRule(vault, form, (s) => {
        last = s;
        setSteps(s);
      }, (m) => log(m));
      for (const s of last) if (s.tx) log(`${s.label} (rule ${id})`, s.tx);
      onChange();
    } catch (err) {
      setError(humanError(err));
      onChange(); // the rule may be on the chain all the same: read the status again
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" id={PROGRESS_TARGET.grant} tabIndex={-1}>
      <h2 className="row"><Gauge size={18} aria-hidden /> Give the agent a limited right</h2>
      {active && vault.ruleId === given ? (
        <p>Rule {given} is active. It came with this vault: its budget and window are in the status card.</p>
      ) : (
      <form onSubmit={submit}>
        <div className="fields-2">
          <div>
            <label htmlFor="rule-limit">Budget per window (XLM)</label>
            <input id="rule-limit" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} disabled={active} />
          </div>
          <div>
            <label htmlFor="rule-minutes">Window (minutes)</label>
            <input id="rule-minutes" inputMode="decimal" value={minutes} onChange={(e) => setMinutes(e.target.value)} disabled={active} />
          </div>
        </div>
        <p className="small muted">
          {ledgers === null
            ? "Enter a positive number of minutes."
            : `= ${ledgers} ledgers (≈ ${formatDuration(ledgersToSeconds(ledgers))} at ${SECONDS_PER_LEDGER} s per testnet ledger). The window rolls: each spend counts for this many ledgers.`}
        </p>
        <div className="field">
          <label htmlFor="rule-expiry">Expires after (hours, optional)</label>
          <input id="rule-expiry" inputMode="decimal" placeholder="blank = never expires" value={expiryHours} onChange={(e) => setExpiryHours(e.target.value)} disabled={active} />
          <p className="small muted">
            {expiryLedgers === undefined
              ? "Enter a positive number of hours, or leave it blank."
              : expiryLedgers === null
                ? "No expiry: the rule stays until the owner revokes it."
                : `= ${expiryLedgers} ledgers (≈ ${formatDurationLong(ledgersToSeconds(expiryLedgers))} at ${SECONDS_PER_LEDGER} s per testnet ledger)${ledger === null ? "" : `: valid until about ledger ${ledger + expiryLedgers}`}; the exact ledger is fixed when you sign. After it the vault refuses the agent.`}
          </p>
        </div>
        <div className="field">
          <label htmlFor="rule-max">Max per payment (XLM, optional)</label>
          <input
            id="rule-max"
            inputMode="decimal"
            placeholder={capAvailable ? "blank = no cap per payment" : "not available in this build"}
            value={maxPer}
            onChange={(e) => setMaxPer(e.target.value)}
            disabled={active || !capAvailable}
            aria-describedby="rule-max-help"
          />
          <p id="rule-max-help" className={`small ${capWarning || maxPerStroops === undefined ? "bad-text" : "muted"}`} role={capWarning ? "alert" : undefined}>
            {!capAvailable
              ? "No max-payment policy is configured, so the rule has the budget and the allowlist only."
              : maxPerStroops === undefined
                ? "Enter a positive XLM amount with at most 7 decimals, or leave it blank."
                : capWarning
                  ? capWarning
                  : maxPerStroops === null
                    ? "No cap: one payment may use the whole budget left in the window."
                    : `Each single payment may be at most ${formatXlm(maxPerStroops)} XLM (Halyard max-payment policy, checked on-chain). One stroop more is refused.`}
          </p>
        </div>
        <div className="field">
          <label htmlFor="rule-list">Allowed recipients (G or C, one per line, at most {MAX_RECIPIENTS})</label>
          <textarea id="rule-list" value={list} onChange={(e) => setList(e.target.value)} disabled={active} spellCheck={false} />
          {parsed.errors.map((x) => (
            <div key={x} className="small bad-text">{x}</div>
          ))}
        </div>
        <div className="field">
          <button className="primary" type="submit" disabled={busy || invalid || active}>
            {busy ? "Signing with ML-DSA-65…" : active ? `Rule ${vault.ruleId} is active` : "Sign with ML-DSA-65 and add the rule"}
          </button>
        </div>
      </form>
      )}
      <StepList steps={steps} />
      {notice && active && <p className="small" role="status">{notice}</p>}
      <ErrorText error={error} />
    </section>
  );
}

function RevokeCard({ vault, status, log, onChange }: { vault: Vault; status: VaultStatus | null; log: Log; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [txs, setTxs] = useState<string[] | null>(null);
  // Also a rule this tab does not know of, such as one whose answer got lost.
  const none = vault.ruleId === null && !status?.rules.some((r) => r.id !== 0);

  async function revoke() {
    setBusy(true);
    setError(null);
    setTxs(null);
    try {
      const removed = await revokeAgent(vault);
      setTxs(removed.map((r) => r.outcome.hash));
      for (const r of removed) log(`Owner revoked agent rule ${r.ruleId} (ML-DSA-65 signature)`, r.outcome.hash);
      onChange();
    } catch (e) {
      setError(humanError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" id={PROGRESS_TARGET.revoke} tabIndex={-1}>
      <h2 className="row"><ShieldX size={18} aria-hidden /> Revoke the agent</h2>
      <p className="muted small">One transaction per rule, signed by the ML-DSA-65 owner key. The agent key keeps existing but no rule accepts it any more.</p>
      <button className="danger" onClick={revoke} disabled={busy || none}>
        <Ban size={16} aria-hidden /> {busy ? "Signing with ML-DSA-65…" : "Revoke agent"}
      </button>
      {txs && vault.ruleId === null && <p className="small ok-text">Revoked{txs.length === 0 && ": no agent rule was left"}{txs.map((h) => <span key={h}> · <TxLink hash={h} /></span>)}</p>}
      {none && vault.agent && !txs && <p className="small muted">No active agent rule.</p>}
      <ErrorText error={error} />
    </section>
  );
}

function StatusCard({ vault, status, statusAt, error, onRefresh }: { vault: Vault; status: VaultStatus | null; statusAt: number; error: string | null; onRefresh: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const b = status?.budget ?? null;
  const agentRule = status && vault.ruleId !== null ? status.rules.find((r) => r.id === vault.ruleId) ?? null : null;
  let expiry: string | null = null;
  if (agentRule && status) {
    if (agentRule.validUntil === null) expiry = "never (until revoked)";
    else if (ruleExpired(agentRule, status.ledger)) expiry = `expired at ledger ${agentRule.validUntil}`;
    else {
      const left = ledgersToSeconds(agentRule.validUntil - status.ledger) - (now - statusAt) / 1000;
      expiry = left > 0 ? `in ≈ ${formatDurationLong(left)} (valid until ledger ${agentRule.validUntil})` : `about now (ledger ${agentRule.validUntil}, refreshing…)`;
    }
  }
  let reset: string | null = null;
  if (b && b.nextReleaseLedger !== null) {
    const left = ledgersToSeconds(b.nextReleaseLedger - b.atLedger) - (now - statusAt) / 1000;
    reset = left > 0 ? `≈ ${formatDuration(left)} (ledger ${b.nextReleaseLedger})` : "now (refreshing…)";
  }
  return (
    <section className="card">
      <div className="row">
        <h2>Status</h2>
        <button onClick={onRefresh} className="small">Refresh</button>
      </div>
      {!status && !error && <p className="muted small">Reading the vault…</p>}
      {error && <p className="small bad-text">{error}</p>}
      {status && (
        <dl className="kv">
          <dt>Vault balance</dt>
          <dd className="big">{formatXlm(status.balance)} XLM</dd>
          <dt>Remaining budget</dt>
          <dd>{b ? `${formatXlm(b.remaining)} / ${formatXlm(b.limit)} XLM per ${b.periodLedgers} ledgers` : vault.ruleId === null ? "no active agent rule" : "…"}</dd>
          <dt>Max per payment</dt>
          <dd>{b ? (status.maxPayment !== null ? `${formatXlm(status.maxPayment)} XLM` : "no cap") : "-"}</dd>
          <dt>Window releases</dt>
          <dd>{b ? reset ?? "nothing spent in the window" : "-"}</dd>
          <dt>Agent rule expires</dt>
          <dd>{expiry ?? "-"}</dd>
          <dt>Active rules</dt>
          <dd>
            {status.rules.map((r) => (
              <div key={r.id} className="small">
                #{r.id} {r.name} · {r.context === "Default" ? "everything (owner, ML-DSA-65)" : `${r.context.includes(config.token) ? "XLM" : "another token's"} transfers only, ${r.policies.length} ${r.policies.length === 1 ? "policy" : "policies"}`}
                {ruleExpired(r, status.ledger) && <> <span className="tag bad">expired</span></>}
              </div>
            ))}
          </dd>
          <dt>Ledger</dt>
          <dd className="small muted">{status.ledger}</dd>
        </dl>
      )}
    </section>
  );
}

/** ❌ only for a transaction that failed on-chain; ⏳ when the vault has not answered, ⚠️ when it was never asked. */
const markOf = (r: PayAttempt) => (r.ok ? "✅" : r.status === "FAILED" ? "❌" : r.status === "NOT_FOUND" ? "⏳" : "⚠️");

function AgentConsole({ vault, status, log, onChange, onRun }: { vault: Vault; status: VaultStatus | null; log: Log; onChange: () => void; onRun?: () => void }) {
  const d = vault.demo!;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<PayAttempt[]>([]);
  const [amount, setAmount] = useState("5");
  const [to, setTo] = useState(d.a);

  async function run(key: string, who: "agent" | "attacker", label: string, dest: string, amt: () => Promise<bigint>) {
    setBusy(key);
    setError(null);
    let paying = false;
    try {
      const value = await amt();
      paying = true;
      const r = await agentPay(vault, who, label, dest, value);
      setResults((xs) => [r, ...xs]);
      onRun?.();
      log(`${markOf(r)} ${label}${r.reason ? ` (${r.reason.code}: ${r.reason.title})` : ""}`, r.hash ?? undefined);
      onChange();
    } catch (e) {
      const unsent = !paying || e instanceof SimulationError || e instanceof NotRejectedError || e instanceof AuthEntryMismatchError;
      const text = humanError(e);
      setError(!unsent ? `${text} If a payment was sent, it can still go through: look at the vault's balance before you pay again.` : text);
    } finally {
      setBusy(null);
    }
  }

  const remaining = async () => {
    if (vault.ruleId === null) return xlm(1);
    const b = await vault.client.budget(vault.ruleId);
    return (b.remaining > 0n ? b.remaining : 0n) + xlm(1);
  };
  const balance = async () => {
    const bal = await vault.client.balance(vault.account);
    if (bal <= 0n) throw new Error("the vault is empty: migrate XLM into it first");
    return bal;
  };

  let freeAmount: bigint | null = null;
  try {
    freeAmount = xlm(amount.trim());
  } catch {
    freeAmount = null;
  }
  const freeOk = freeAmount !== null && freeAmount > 0n && isTransferRecipient(to);
  const off = busy !== null;

  return (
    <section className="card" id={PROGRESS_TARGET.run} tabIndex={-1}>
      <h2 className="row"><Play size={18} aria-hidden /> Run the agent</h2>
      <p className="muted small">
        Every button sends a real testnet transaction signed with the demo agent's Ed25519 key. Payments the vault
        rejects are submitted anyway, so the rejection is recorded on-chain with its own tx hash.
        {status?.budget && <> Budget left: {formatXlm(status.budget.remaining)} XLM.</>}
      </p>
      <div className="row">
        <button onClick={() => run("a", "agent", "Agent pays A 10 XLM", d.a, async () => xlm(10))} disabled={off}>Pay A 10 XLM</button>
        <button onClick={() => run("c", "agent", "Agent pays C 5 XLM (not on the list)", d.c, async () => xlm(5))} disabled={off}>Pay an address not on the list</button>
        <button onClick={() => run("limit", "agent", "Agent pays A more than the budget left", d.a, remaining)} disabled={off}>Exceed the limit</button>
        {vault.ruleMaxPayment !== null && (
          <button
            onClick={() => {
              const cap = vault.ruleMaxPayment as bigint;
              void run("cap", "agent", `Agent pays A one stroop more than the cap (${formatXlm(cap + 1n)} XLM)`, d.a, async () => cap + 1n);
            }}
            disabled={off}
          >
            Exceed the per-payment cap
          </button>
        )}
        <button className="danger" onClick={() => run("drain", "attacker", "Stolen agent key: drain the vault to the attacker", d.attacker.publicKey(), balance)} disabled={off}>
          <Skull size={16} aria-hidden /> Stolen key: drain everything
        </button>
      </div>
      <div className="sep" />
      <form
        className="row end"
        onSubmit={(e) => {
          e.preventDefault();
          if (freeOk && freeAmount !== null) void run("free", "agent", `Agent pays ${amount} XLM to ${to.slice(0, 6)}…`, to.trim(), async () => freeAmount as bigint);
        }}
      >
        <div>
          <label htmlFor="free-amount">Amount (XLM)</label>
          <input id="free-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div className="grow">
          <label htmlFor="free-to">Recipient (G, C, M or W)</label>
          <input id="free-to" value={to} onChange={(e) => setTo(e.target.value)} spellCheck={false} className="mono" />
        </div>
        <button type="submit" disabled={off || !freeOk}>Send as agent</button>
      </form>
      {busy && <p className="small muted">Signing, simulating and submitting… (a rejected payment takes a few seconds longer)</p>}
      <ErrorText error={error} />
      <div className="stack">
        {results.map((r) => (
          <div key={r.id} className={`result ${r.ok ? "ok" : r.status === "FAILED" ? "bad" : ""}`}>
            <div>
              <span className="mark">{markOf(r)}</span>
              <strong>{r.label}</strong> <span className="muted small">· {formatXlm(r.amount)} XLM · {r.actor}</span>
            </div>
            <div className="small">
              {r.hash && <TxLink hash={r.hash} />} <span className="muted">{r.status}</span>
              {r.remainingBefore !== null && <span className="muted"> · budget before: {formatXlm(r.remainingBefore)} XLM</span>}
            </div>
            {r.reason && (
              <div className="small">
                <span className="bad-text">{r.reason.code ? `${r.reason.code} · ` : ""}{r.reason.title}.</span> <span className="muted">{r.reason.detail}</span>
                {r.status === "FAILED" && !r.trapped && <div className="bad-text">Warning: the transaction failed outside the contract (not a policy rejection).</div>}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

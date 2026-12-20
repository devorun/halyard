// Live status of the showcase vault, read from the testnet in the browser (plain fetch, no SDK):
// - balance: the native XLM SAC Balance entry (RPC getLedgerEntries),
// - agent budget: the OpenZeppelin spending limit policy's entry for the rule (RPC getLedgerEntries),
//   with the same rolling window as the contract; the countdown is to the oldest spend dropping out,
// - last payments: SAC transfer events sent from the vault (RPC getEvents, about a week of history),
//   plus the setup run's recorded payments checked on Horizon.
// Skeletons while loading; a clear fallback when the testnet cannot be reached.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { AlertTriangle, RefreshCw } from "lucide-react";
import testnet from "../../../config/testnet.json";
import summary from "virtual:proof-summary";
import { formatDurationLong, SECONDS_PER_LEDGER } from "../lib/ledger.ts";
import { budgetAt, horizonTx, latestLedger, sacBalance, shortId, spendingData, stroopsToXlm, transfersFrom, type BudgetView, type Latest } from "../lib/live.ts";
import { BudgetBar } from "./TxFeed.tsx";
import { AddressId, Mark, TxHash } from "./ui.tsx";

const show = testnet.showcase;

interface Payment {
  readonly tx: string;
  readonly to: string;
  readonly amount: bigint;
  readonly ledger: number;
  readonly time: string | null;
  /** "event": read from the RPC's event store now; "horizon": recorded, found on Horizon now. */
  readonly seen: "event" | "horizon" | "missing";
}

interface LiveData {
  readonly latest: Latest;
  readonly balance: bigint | null;
  readonly budget: BudgetView | null;
  readonly payments: readonly Payment[];
  readonly eventsOk: boolean;
  readonly at: number;
}

type State = { kind: "loading" } | { kind: "ok"; data: LiveData } | { kind: "error"; message: string };

async function load(signal: AbortSignal): Promise<LiveData> {
  const rpcUrl = testnet.network.rpcUrl;
  const recorded = summary.showcase?.payments ?? [];
  const [latest, balance, spending, events, checked] = await Promise.all([
    latestLedger(rpcUrl, signal),
    sacBalance(rpcUrl, summary.token, show.vault, signal),
    spendingData(rpcUrl, testnet.reference.spendingLimitPolicy, show.vault, show.ruleId, signal),
    // From the setup run's first ledger, at most about the last 4.6 days (8 pages of ~10,000 ledgers).
    latestLedger(rpcUrl, signal)
      .then((l) => transfersFrom(rpcUrl, summary.token, show.vault, Math.max(summary.showcase?.setupLedger ?? 0, l.sequence - 80_000), signal))
      .catch(() => null),
    Promise.all(recorded.map((p) => horizonTx(testnet.network.horizonUrl, p.tx, signal))),
  ]);
  const byTx = new Map<string, Payment>();
  for (const e of events ?? []) byTx.set(e.tx, { tx: e.tx, to: e.to, amount: e.amount, ledger: e.ledger, time: e.closedAt, seen: "event" });
  recorded.forEach((p, i) => {
    if (byTx.has(p.tx)) return;
    const h = checked[i];
    byTx.set(p.tx, { tx: p.tx, to: p.to, amount: BigInt(p.amountStroops), ledger: p.ledger, time: p.time, seen: h?.successful ? "horizon" : "missing" });
  });
  const payments = [...byTx.values()].sort((a, b) => b.ledger - a.ledger).slice(0, 5);
  return { latest, balance, budget: spending ? budgetAt(spending, latest.sequence) : null, payments, eventsOk: events !== null, at: Date.now() };
}

function Skel({ w = "60%", h = 14 }: { w?: string; h?: number }) {
  return <span className="skeleton" style={{ width: w, height: h }} aria-hidden />;
}

function recipientName(to: string): string {
  if (to === show.recipientA) return "A";
  if (to === show.recipientB) return "B";
  return shortId(to, 4, 4);
}

function ago(iso: string | null, now: number): string {
  if (!iso) return "";
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 48 * 3600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} days ago`;
}

/** Ticks once a second while mounted, for the window countdown. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

export function LiveStatus() {
  const [state, setState] = useState<State>({ kind: "loading" });

  const run = useCallback((outer?: AbortSignal) => {
    setState({ kind: "loading" });
    const ac = new AbortController();
    const onOuter = () => ac.abort();
    outer?.addEventListener("abort", onOuter);
    const timer = setTimeout(() => ac.abort(new Error("no answer within 12 s")), 12_000);
    load(ac.signal)
      .then((data) => {
        if (!outer?.aborted) setState({ kind: "ok", data });
      })
      .catch((e: unknown) => {
        if (outer?.aborted) return;
        const r: unknown = ac.signal.aborted ? ac.signal.reason : e;
        setState({ kind: "error", message: r instanceof Error ? r.message : String(r) });
      })
      .finally(() => {
        clearTimeout(timer);
        outer?.removeEventListener("abort", onOuter);
      });
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    run(ac.signal);
    return () => ac.abort();
  }, [run]);

  const data = state.kind === "ok" ? state.data : null;
  const b = data?.budget ?? null;
  const now = useNow(b?.nextRelease != null);

  if (state.kind === "error") {
    return (
      <div className="live-error card" role="alert">
        <AlertTriangle size={20} aria-hidden />
        <div>
          <h3>Testnet data cannot be reached.</h3>
          <p className="muted">
            The live read failed ({state.message}). The testnet may be down or reset. The recorded runs stay available:{" "}
            <Link to="/proof">see the archived on-chain proof</Link>.
          </p>
          <button type="button" className="btn-sm" onClick={() => run()}>
            <RefreshCw size={14} aria-hidden /> Try again
          </button>
        </div>
      </div>
    );
  }

  const loading = state.kind === "loading";
  const period = show.periodLedgers;
  const windowText = `${stroopsToXlm(BigInt(summary.showcase?.limitStroops ?? "0"))} XLM per ${period.toLocaleString("en-US")} ledgers (≈ ${formatDurationLong(period * SECONDS_PER_LEDGER)})`;
  let reset: { value: string; sub: string } | null = null;
  if (data && b) {
    if (b.nextRelease) {
      const left = (b.nextRelease.ledger - b.atLedger) * SECONDS_PER_LEDGER - (now - data.at) / 1000;
      reset = {
        value: left > 0 ? `≈ ${formatDurationLong(left)}` : "now",
        sub: `Then ${stroopsToXlm(b.nextRelease.amount)} XLM returns to the budget (ledger ${b.nextRelease.ledger.toLocaleString("en-US")}, about ${SECONDS_PER_LEDGER} s per ledger).`,
      };
    } else {
      reset = { value: "Full", sub: "Nothing was spent in the last window, so the whole budget is free." };
    }
  }

  return (
    <div className="live" aria-busy={loading}>
      <div className="live-grid">
        <article className="card live-card">
          <p className="live-label">Showcase vault balance</p>
          <p className="live-value">
            {data ? data.balance === null ? "not found" : <>{stroopsToXlm(data.balance)} <span className="unit">XLM</span></> : <Skel w="60%" h={32} />}
          </p>
          <p className="live-sub">
            {data ? (
              <>
                Read at ledger {data.latest.sequence.toLocaleString("en-US")} (Protocol {data.latest.protocolVersion}).{" "}
                <AddressId id={show.vault} />
              </>
            ) : (
              <Skel w="80%" />
            )}
          </p>
        </article>
        <article className="card live-card">
          <p className="live-label">Agent budget left</p>
          {data ? (
            b ? (
              <BudgetBar left={b.remaining.toString()} limit={b.limit.toString()} revoked={false} pulse={0} />
            ) : (
              <p className="live-value small-value">Rule not found</p>
            )
          ) : (
            <Skel w="100%" h={58} />
          )}
          <p className="live-sub">
            {data && !b
              ? "The policy holds no data for this rule: it was removed or the testnet was reset."
              : `Rule ${show.ruleId}: ${windowText}, recipients A and B only. Never revoked.`}
          </p>
        </article>
        <article className="card live-card">
          <p className="live-label">Window resets in</p>
          <p className="live-value">{reset ? reset.value : data ? "—" : <Skel w="55%" h={32} />}</p>
          <p className="live-sub">{reset ? reset.sub : data ? "No budget to read." : <Skel w="80%" />}</p>
        </article>
      </div>

      <div className="card live-recent">
        <div className="live-recent-head">
          <h3>Last agent payments from the showcase vault</h3>
          {data && (
            <button type="button" className="icon-btn" aria-label="Read again" onClick={() => run()}>
              <RefreshCw size={14} aria-hidden />
            </button>
          )}
        </div>
        <ul className="live-list">
          {loading
            ? [0, 1].map((i) => (
                <li key={i}>
                  <Skel w="28px" />
                  <Skel w="70%" />
                  <Skel w="120px" />
                  <Skel w="90px" />
                </li>
              ))
            : data?.payments.map((p) => (
                <li key={p.tx}>
                  <Mark ok={p.seen !== "missing"} />
                  <span className="live-action">
                    Agent paid {recipientName(p.to)} {stroopsToXlm(p.amount)} XLM
                  </span>
                  <span className="live-check">
                    <span className="muted">{p.seen === "event" ? "transfer event" : p.seen === "horizon" ? "on Horizon" : "not on Horizon"}</span>
                    <span className="mono muted">
                      ledger {p.ledger.toLocaleString("en-US")}
                      {p.time ? ` · ${ago(p.time, now)}` : ""}
                    </span>
                  </span>
                  <TxHash hash={p.tx} copy={false} head={6} tail={4} />
                </li>
              ))}
        </ul>
        <p className="live-foot muted small">
          {data && !data.eventsOk ? "The RPC's event store could not be read; showing the recorded payments. " : ""}
          Set up on {summary.showcase ? new Date(summary.showcase.date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "the testnet"} on the
          shared contracts of the reference run; small payments are added before demos with <span className="mono">npm run showcase:pay</span>.
        </p>
      </div>
    </div>
  );
}

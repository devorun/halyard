// Live status from the testnet: latest ledger, the reference vault's balance (RPC getLedgerEntries) and
// the run's last transactions checked on Horizon. Skeletons while loading; a clear fallback when the
// testnet cannot be reached.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { AlertTriangle, RefreshCw } from "lucide-react";
import testnet from "../../../config/testnet.json";
import summary from "virtual:proof-summary";
import { horizonTx, latestLedger, sacBalance, stroopsToXlm, type HorizonTx, type Latest } from "../lib/live.ts";
import { AddressId, Mark, TxHash } from "./ui.tsx";

interface LiveData {
  readonly latest: Latest;
  readonly balance: bigint | null;
  readonly txs: readonly (HorizonTx | null)[];
  readonly at: Date;
}

type State = { kind: "loading" } | { kind: "ok"; data: LiveData } | { kind: "error"; message: string };

async function load(signal: AbortSignal): Promise<LiveData> {
  const rpcUrl = testnet.network.rpcUrl;
  const horizon = testnet.network.horizonUrl;
  const [latest, balance, txs] = await Promise.all([
    latestLedger(rpcUrl, signal),
    sacBalance(rpcUrl, summary.token, summary.vault, signal),
    Promise.all(summary.recent.map((r) => horizonTx(horizon, r.tx, signal))),
  ]);
  return { latest, balance, txs, at: new Date() };
}

function Skel({ w = "60%", h = 14 }: { w?: string; h?: number }) {
  return <span className="skeleton" style={{ width: w, height: h }} aria-hidden />;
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

  const loading = state.kind === "loading";
  const data = state.kind === "ok" ? state.data : null;
  const recorded = stroopsToXlm(summary.vaultBalanceStroops);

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

  return (
    <div className="live" aria-busy={loading}>
      <div className="live-grid">
        <article className="card live-card">
          <p className="live-label">Testnet ledger</p>
          <p className="live-value mono">{data ? data.latest.sequence.toLocaleString("en-US") : <Skel w="70%" h={32} />}</p>
          <p className="live-sub">{data ? `Protocol ${data.latest.protocolVersion} · read ${data.at.toLocaleTimeString()}` : <Skel w="50%" />}</p>
        </article>
        <article className="card live-card">
          <p className="live-label">Reference vault balance</p>
          <p className="live-value">
            {data ? (data.balance === null ? "not found" : <>{stroopsToXlm(data.balance)} <span className="unit">XLM</span></>) : <Skel w="60%" h={32} />}
          </p>
          <p className="live-sub">
            {data ? (
              <>
                {data.balance !== null && stroopsToXlm(data.balance) === recorded ? "Matches the proof record. " : `Proof record: ${recorded} XLM. `}
                <AddressId id={summary.vault} />
              </>
            ) : (
              <Skel w="80%" />
            )}
          </p>
        </article>
        <article className="card live-card">
          <p className="live-label">Agent budget left</p>
          <p className="live-value">0 <span className="unit">XLM</span></p>
          <p className="live-sub">
            The run gave the agent {summary.limitXlm} XLM per {summary.periodLedgers} ledgers, then the owner revoked the rule
            {summary.revokeTx && (
              <>
                {" "}(<TxHash hash={summary.revokeTx} copy={false} head={6} tail={4} />)
              </>
            )}
            . Create your own rule in the <Link to="/app">panel</Link> to watch a live budget.
          </p>
        </article>
      </div>

      <div className="card live-recent">
        <div className="live-recent-head">
          <h3>Last transactions of the run, checked on Horizon now</h3>
          {data && (
            <button type="button" className="icon-btn" aria-label="Read again" onClick={() => run()}>
              <RefreshCw size={14} aria-hidden />
            </button>
          )}
        </div>
        <ul className="live-list">
          {summary.recent.map((r, i) => {
            const h = data?.txs[i];
            const match = h ? h.successful === (r.expected === "✅") : null;
            return (
              <li key={r.tx}>
                <span className="live-step mono">#{r.n}</span>
                <span className="live-action">{r.action}</span>
                <span className="live-check">
                  {loading ? (
                    <Skel w="120px" />
                  ) : h ? (
                    <>
                      <Mark ok={h.successful} />
                      <span className={match ? "ok-text" : "bad-text"}>{match ? "as recorded" : "differs from record"}</span>
                      <span className="mono muted">ledger {h.ledger.toLocaleString("en-US")}</span>
                    </>
                  ) : (
                    <span className="muted">not on Horizon</span>
                  )}
                </span>
                <TxHash hash={r.tx} copy={false} head={6} tail={4} />
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

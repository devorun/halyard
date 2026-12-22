// The proof page (/proof): every recorded testnet transaction of the reference, regression, panel e2e,
// showcase, max-payment, USDC and MCP runs and the prompt-injection trials, from docs/proof/ at build time (virtual:proof-runs). The Showcase tab also reads the payments
// made after its record (npm run showcase:pay) live from Horizon, with plain fetch. Lazy chunk.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { ExternalLink, RefreshCw } from "lucide-react";
import testnet from "../../../config/testnet.json";
import runs from "virtual:proof-runs";
import { vaultTransfers } from "../lib/horizon-payments.ts";
import { stroopsToXlm } from "../lib/live.ts";
import type { ProofRow, ProofRun } from "../lib/proof-runs.ts";
import { AddressId, Eyebrow, Ext, Mark, repoFile, TxHash } from "../site/ui.tsx";

type Filter = "all" | "accepted" | "rejected";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "accepted", label: "✅ only" },
  { key: "rejected", label: "❌ only" },
];

function fmtTime(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 19)} UTC`;
}

function Result({ mark }: { mark: ProofRow["actual"] }) {
  if (mark === null) return <span className="muted">not recorded</span>;
  return <Mark ok={mark === "✅"} />;
}

function Reason({ r }: { r: ProofRow }) {
  if (r.code === null) return <span className="muted">—</span>;
  return (
    <span className="reason">
      <span className="mono code">{r.code}</span> {r.reason}
      {r.source && <span className="muted"> · {r.source}</span>}
    </span>
  );
}

type Live = { kind: "off" } | { kind: "loading" } | { kind: "ok"; rows: readonly ProofRow[] } | { kind: "error"; message: string };

/** The showcase payments after the record, read from Horizon while the Showcase tab is open. */
function useLiveRows(run: ProofRun): [Live, () => void] {
  const [live, setLive] = useState<Live>({ kind: "off" });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    const src = run.live;
    if (!src) {
      setLive({ kind: "off" });
      return;
    }
    let stale = false;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(new Error("no answer within 12 s")), 12_000);
    setLive({ kind: "loading" });
    vaultTransfers(testnet.network.horizonUrl, src.vault, src.recipients, ac.signal)
      .then((ts) => {
        if (stale) return;
        const recorded = new Set(run.rows.map((r) => r.tx));
        const rows = ts
          .filter((t) => !recorded.has(t.tx))
          .map((t, i): ProofRow => {
            const name = ["A", "B"][src.recipients.indexOf(t.to)] ?? t.to;
            const agent = t.source === src.agentFeePayer;
            return {
              n: run.rows.length + i + 1,
              step: `${agent ? "Agent pays" : "Vault pays"} ${name} ${stroopsToXlm(t.amount)} XLM`,
              phase: "agent",
              actor: `${agent ? "agent (Ed25519), " : ""}npm run showcase:pay · read live from Horizon`,
              expected: "✅",
              actual: "✅",
              code: null,
              reason: null,
              source: null,
              tx: t.tx,
              ledger: t.ledger,
              time: t.closedAt,
            };
          });
        setLive({ kind: "ok", rows });
      })
      .catch((e: unknown) => {
        if (stale) return;
        const r: unknown = ac.signal.aborted ? ac.signal.reason : e;
        setLive({ kind: "error", message: r instanceof Error ? r.message : String(r) });
      })
      .finally(() => clearTimeout(timer));
    return () => {
      stale = true;
      clearTimeout(timer);
      ac.abort();
    };
  }, [run, nonce]);
  return [live, () => setNonce((n) => n + 1)];
}

function LiveNote({ live, retry }: { live: Live; retry: () => void }) {
  if (live.kind === "off") return null;
  const n = live.kind === "ok" ? live.rows.length : 0;
  return (
    <p className="small muted run-live" aria-live="polite">
      {live.kind === "loading" && "Reading the payments made after the setup (npm run showcase:pay) from Horizon…"}
      {live.kind === "ok" &&
        `${n === 0 ? "No payment" : n === 1 ? "1 payment" : `${n} payments`} after the setup, read live from Horizon just now (transfers from the vault to A and B)${n === 1 ? `: row ${live.rows[0].n}` : n > 1 ? `: rows ${live.rows[0].n}–${live.rows[n - 1].n}` : ""}. `}
      {live.kind === "error" && `Horizon cannot be reached (${live.message}): showing the recorded setup only.`}
      {live.kind !== "loading" && (
        <button type="button" className="btn-sm" onClick={retry}>
          <RefreshCw size={14} aria-hidden /> {live.kind === "error" ? "Try again" : "Read again"}
        </button>
      )}
    </p>
  );
}

function RunInfo({ run, live, retry }: { run: ProofRun; live: Live; retry: () => void }) {
  return (
    <div className="run-info card">
      <div className="run-facts">
        <div>
          <p className="live-label">Run ID</p>
          <p className="mono">{run.runId}</p>
        </div>
        <div>
          <p className="live-label">Date</p>
          <p className="mono">{run.date.length > 10 ? fmtTime(run.date) : run.date}</p>
        </div>
        <div>
          <p className="live-label">Network</p>
          <p>Stellar testnet{run.protocol ? ` · Protocol ${run.protocol}` : ""}</p>
        </div>
        <div>
          <p className="live-label">Result</p>
          <p>
            {run.matched !== null ? (
              <span className={run.matched === run.steps ? "ok-text" : "bad-text"}>
                {run.matched}/{run.steps} as expected
              </span>
            ) : (
              <>{run.steps} steps</>
            )}
            <span className="muted"> · {run.rejections} rejected on-chain</span>
          </p>
        </div>
      </div>
      <p className="muted run-desc">{run.description}</p>
      <LiveNote live={live} retry={retry} />
      <div className="run-contracts">
        {run.contracts.map((c) => (
          <div key={c.key} className="tech-id">
            <span className="muted small">{c.label}</span>
            <AddressId id={c.id} />
          </div>
        ))}
      </div>
      <p className="small muted">
        Source file:{" "}
        <Ext href={repoFile(`docs/proof/${run.file}`)}>
          docs/proof/{run.file} <ExternalLink size={12} aria-hidden />
        </Ext>{" "}
        · re-check every hash with <span className="mono">npm run proof:verify</span>
      </p>
    </div>
  );
}

function RowsTable({ rows, run }: { rows: readonly ProofRow[]; run: ProofRun }) {
  return (
    <table className="proof-table">
      <caption className="sr-only">
        {run.label}: {rows.length} transactions
      </caption>
      <thead>
        <tr>
          <th scope="col">#</th>
          <th scope="col">Step</th>
          <th scope="col">Expected</th>
          <th scope="col">Actual</th>
          <th scope="col">Reason / error code</th>
          <th scope="col">Transaction</th>
          <th scope="col">Ledger</th>
          <th scope="col">Time (UTC)</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.tx} className={r.expected === "❌" ? "is-bad" : undefined}>
            <td className="mono muted">{r.n}</td>
            <td className="step">
              {r.step}
              {r.actor && <span className="actor">{r.actor}</span>}
            </td>
            <td><Mark ok={r.expected === "✅"} /></td>
            <td><Result mark={r.actual} /></td>
            <td><Reason r={r} /></td>
            <td><TxHash hash={r.tx} /></td>
            <td className="mono">{r.ledger.toLocaleString("en-US")}</td>
            <td className="mono muted nowrap">{fmtTime(r.time).slice(11, 19)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RowsCards({ rows }: { rows: readonly ProofRow[] }) {
  return (
    <ol className="proof-cards">
      {rows.map((r) => (
        <li key={r.tx} className={`proof-card card ${r.expected === "❌" ? "is-bad" : "is-ok"}`}>
          <div className="pc-top">
            <span className="mono muted">#{r.n}</span>
            <span className="pc-results">
              expected <Mark ok={r.expected === "✅"} /> · actual <Result mark={r.actual} />
            </span>
          </div>
          <p className="pc-step">
            {r.step}
            {r.actor && <span className="actor">{r.actor}</span>}
          </p>
          {r.code !== null && <p className="pc-reason"><Reason r={r} /></p>}
          <div className="pc-foot">
            <TxHash hash={r.tx} />
            <span className="mono muted small">
              ledger {r.ledger.toLocaleString("en-US")} · {fmtTime(r.time).slice(11, 19)}
            </span>
          </div>
        </li>
      ))}
    </ol>
  );
}

export default function Proof() {
  const [params, setParams] = useSearchParams();
  const runKey = params.get("run") ?? runs[0].key;
  const run = runs.find((r) => r.key === runKey) ?? runs[0];
  const filter = (FILTERS.some((f) => f.key === params.get("filter")) ? params.get("filter") : "all") as Filter;
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const [live, retry] = useLiveRows(run);

  // On a phone the tab row scrolls: bring the selected tab into view (for example after a direct ?run= link).
  useEffect(() => {
    const tab = tabs.current[runs.indexOf(run)];
    const row = tab?.parentElement;
    if (!tab || !row) return;
    const [t, r] = [tab.getBoundingClientRect(), row.getBoundingClientRect()];
    if (t.left < r.left) row.scrollLeft += t.left - r.left;
    else if (t.right > r.right) row.scrollLeft += t.right - r.right;
  }, [run]);

  const all = useMemo(() => (live.kind === "ok" ? [...run.rows, ...live.rows] : run.rows), [run, live]);
  const rows = useMemo(
    () => all.filter((r) => filter === "all" || (filter === "accepted" ? r.expected === "✅" : r.expected === "❌")),
    [all, filter],
  );

  const set = (next: { run?: string; filter?: Filter }) => {
    const p = new URLSearchParams(params);
    if (next.run) p.set("run", next.run);
    if (next.filter) p.set("filter", next.filter);
    if (p.get("run") === runs[0].key) p.delete("run");
    if (p.get("filter") === "all") p.delete("filter");
    setParams(p, { replace: true });
  };

  const onTabKey = (e: KeyboardEvent, i: number) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const to = e.key === "Home" ? 0 : e.key === "End" ? runs.length - 1 : d ? (i + d + runs.length) % runs.length : -1;
    if (to < 0) return;
    e.preventDefault();
    set({ run: runs[to].key });
    tabs.current[to]?.focus();
  };

  return (
    <div className="container page proof-page">
      <header className="page-head">
        <Eyebrow>On-chain proof</Eyebrow>
        <h1 className="page-title">
          Every claim is a transaction. <span className="tone">Click any hash to check it.</span>
        </h1>
        <p>
          Accepted rows succeeded on testnet. Rejected rows were submitted anyway and failed on-chain with the listed contract
          error, so each refusal has its own hash. Try it yourself in the <Link to="/app">panel</Link>.
        </p>
      </header>

      <div className="tabs" role="tablist" aria-label="Proof runs">
        {runs.map((r, i) => (
          <button
            key={r.key}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            role="tab"
            id={`tab-${r.key}`}
            aria-controls="run-panel"
            aria-selected={r.key === run.key}
            tabIndex={r.key === run.key ? 0 : -1}
            className="tab"
            onClick={() => set({ run: r.key })}
            onKeyDown={(e) => onTabKey(e, i)}
          >
            {r.label}
            <span className="tab-count mono">{r.key === run.key ? all.length : r.rows.length}</span>
          </button>
        ))}
      </div>

      <section id="run-panel" role="tabpanel" aria-labelledby={`tab-${run.key}`} className="run-panel">
        <RunInfo run={run} live={live} retry={retry} />

        <div className="proof-toolbar">
          <div className="segmented" role="group" aria-label="Filter rows">
            {FILTERS.map((f) => (
              <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => set({ filter: f.key })}>
                {f.label}
              </button>
            ))}
          </div>
          <p className="muted small" aria-live="polite">
            {rows.length} of {all.length} transactions
          </p>
        </div>

        <div className="proof-rows">
          <RowsTable rows={rows} run={run} />
          <RowsCards rows={rows} />
        </div>
      </section>
    </div>
  );
}

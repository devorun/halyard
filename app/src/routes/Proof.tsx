// The proof page (/proof): every recorded testnet transaction of the reference, regression and panel e2e
// runs, from docs/proof/ at build time (virtual:proof-runs). Lazy chunk.
import { useMemo, useRef, type KeyboardEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { ExternalLink } from "lucide-react";
import runs from "virtual:proof-runs";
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

function RunInfo({ run }: { run: ProofRun }) {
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
          <p className="pc-step">{r.step}</p>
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

  const rows = useMemo(
    () => run.rows.filter((r) => filter === "all" || (filter === "accepted" ? r.expected === "✅" : r.expected === "❌")),
    [run, filter],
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
            <span className="tab-count mono">{r.rows.length}</span>
          </button>
        ))}
      </div>

      <section id="run-panel" role="tabpanel" aria-labelledby={`tab-${run.key}`} className="run-panel">
        <RunInfo run={run} />

        <div className="proof-toolbar">
          <div className="segmented" role="group" aria-label="Filter rows">
            {FILTERS.map((f) => (
              <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => set({ filter: f.key })}>
                {f.label}
              </button>
            ))}
          </div>
          <p className="muted small" aria-live="polite">
            {rows.length} of {run.rows.length} transactions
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

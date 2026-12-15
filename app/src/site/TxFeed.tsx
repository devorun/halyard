// Hero product card: the reference run's agent steps, replayed one by one as transaction cards.
// Every card is a real testnet transaction from docs/proof/latest.json. Reduced motion: a static list.
import { useEffect, useState } from "react";
import { ArrowRight, Pause, Play } from "lucide-react";
import type { FeedItem } from "../lib/proof-runs.ts";
import { shortId } from "../lib/live.ts";
import { Mark, TxHash, useReducedMotion } from "./ui.tsx";

const VISIBLE = 4;
const INTERVAL_MS = 2400;

function actorLabel(f: FeedItem) {
  if (f.actor === "owner") return "Owner · ML-DSA-65";
  if (f.actor === "attacker") return "Stolen agent key";
  return "Agent · Ed25519";
}

function TxCard({ f, fresh }: { f: FeedItem; fresh: boolean }) {
  return (
    <li className={`tx-card ${f.ok ? "is-ok" : "is-bad"}${fresh ? " fresh" : ""}`}>
      <div className="tx-top">
        <Mark ok={f.ok} />
        <span className="tx-action">{f.action}</span>
        {f.amount && <span className="tx-amount mono">{f.amount} XLM</span>}
      </div>
      <div className="tx-meta">
        <span className="tx-actor">{actorLabel(f)}</span>
        {f.to && (
          <span className="mono tx-to" title={f.to}>
            <ArrowRight size={12} aria-hidden /> {shortId(f.to, 4, 4)}
          </span>
        )}
      </div>
      {f.code !== null && (
        <div className="tx-reason">
          <span className="mono">{f.code}</span> {f.reason}
          {f.source && <span className="muted"> · {f.source}</span>}
        </div>
      )}
      <div className="tx-foot">
        <TxHash hash={f.tx} copy={false} head={6} tail={4} />
        <span className="mono muted">ledger {f.ledger.toLocaleString("en-US")}</span>
      </div>
    </li>
  );
}

export function TxFeed({ items, runId }: { items: readonly FeedItem[]; runId: string }) {
  const reduced = useReducedMotion();
  const [count, setCount] = useState(VISIBLE); // how many items have been shown so far (cycles)
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const on = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);

  const running = !reduced && !paused && !hovered && !hidden && items.length > VISIBLE;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setCount((c) => c + 1), INTERVAL_MS);
    return () => clearInterval(t);
  }, [running]);

  // Newest first: the window ends at item (count - 1), cycling through the run.
  const n = items.length;
  const shown = reduced
    ? items.slice(0, 6).map((f, i) => ({ f, key: i }))
    : Array.from({ length: Math.min(VISIBLE, n) }, (_, i) => ({ f: items[(((count - 1 - i) % n) + n) % n], key: count - i }));

  return (
    <div
      className="feed"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
    >
      <div className="feed-head">
        <span className="feed-dot" aria-hidden />
        <span>Reference run · testnet</span>
        <span className="mono muted feed-run">{runId}</span>
        {!reduced && (
          <button type="button" className="icon-btn feed-toggle" onClick={() => setPaused((p) => !p)} aria-label={paused ? "Play the transaction replay" : "Pause the transaction replay"}>
            {paused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />}
          </button>
        )}
      </div>
      <ol className="feed-list" aria-live="polite" aria-relevant="additions" aria-label="Recorded agent transactions, newest first">
        {shown.map(({ f, key }, i) => (
          <TxCard key={key} f={f} fresh={!reduced && i === 0 && count > VISIBLE} />
        ))}
      </ol>
      <p className="feed-note">
        Replay of recorded transactions. Each hash opens the real transaction on stellar.expert.
      </p>
    </div>
  );
}

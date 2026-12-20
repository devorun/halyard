// Hero product card: the reference run replayed in story order, one transaction card at a time, under a
// budget bar that follows the agent's spending limit (50 → 30 → 5 XLM, a short red shake on every ❌,
// "revoked" after the owner's revoke). Every card is a real testnet transaction from docs/proof/latest.json.
// The box is full from the first frame: it opens on the first three steps, and after each replay the last
// steps of the previous one stay below the new card, dimmed, until they slide out.
// Reduced motion: a static summary (final budget and every step as one line).
import { useEffect, useState } from "react";
import { ArrowRight, Pause, Play } from "lucide-react";
import type { FeedItem } from "../lib/proof-runs.ts";
import { shortId, stroopsToXlm } from "../lib/live.ts";
import { Mark, TxHash, useReducedMotion } from "./ui.tsx";

/** Cards kept on screen; one more slides out under the fade while a new one comes in. */
const VISIBLE = 3;
const INTERVAL_MS = 2400;
/** The last step stays a little longer before the replay starts again. */
const HOLD_LAST_MS = 4800;

function actorLabel(f: FeedItem) {
  if (f.actor === "owner") return "Owner · ML-DSA-65";
  if (f.actor === "attacker") return "Stolen agent key";
  return "Agent · Ed25519";
}

/** "2026-12-14T23:16:50.246Z" → ["14 Dec 2026", "14 Dec 2026, 23:16 UTC"]. */
export function runDate(iso: string): [string, string] {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return [iso, iso];
  const day = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  return [day, `${day}, ${time} UTC`];
}

function TxCard({ f }: { f: FeedItem }) {
  return (
    <div className={`tx-card ${f.ok ? "is-ok" : "is-bad"}`}>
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
    </div>
  );
}

/** The agent's budget after the current step. `pulse` changes on every ❌ to replay the shake. */
export function BudgetBar({ left, limit, revoked, pulse }: { left: string; limit: string; revoked: boolean; pulse: number }) {
  const l = BigInt(left);
  const max = BigInt(limit);
  const pct = max > 0n ? Number((l * 1000n) / max) / 10 : 0;
  const text = revoked ? "Rule revoked: the agent key can no longer pay" : `${stroopsToXlm(l)} of ${stroopsToXlm(max)} XLM left`;
  return (
    <div className={`budget${revoked ? " is-revoked" : ""}${pulse > 0 ? (pulse % 2 ? " shake-a" : " shake-b") : ""}`}>
      <div className="budget-top">
        <span className="budget-label">Agent budget {stroopsToXlm(max)} XLM</span>
        {revoked ? (
          <span className="badge badge-bad budget-state">Revoked</span>
        ) : (
          <span className="budget-value mono">
            {stroopsToXlm(l)} <span className="muted">XLM left</span>
          </span>
        )}
      </div>
      <div
        className="budget-track"
        role="meter"
        aria-label="Agent budget left"
        aria-valuemin={0}
        aria-valuemax={Number(max / 10_000_000n)}
        aria-valuenow={revoked ? 0 : Number(l / 10_000_000n)}
        aria-valuetext={text}
      >
        <span className="budget-fill" style={{ width: `${revoked ? 0 : pct}%` }} />
      </div>
    </div>
  );
}

function StaticSummary({ items, limit }: { items: readonly FeedItem[]; limit: string }) {
  const last = items.at(-1);
  return (
    <>
      {last && <BudgetBar left={last.budgetLeft} limit={limit} revoked={last.revoked} pulse={0} />}
      <ol className="feed-static" aria-label="Recorded steps of the run, in order">
        {items.map((f) => (
          <li key={f.n} className={f.ok ? "is-ok" : "is-bad"}>
            <Mark ok={f.ok} />
            <span className="fs-action">
              {f.action}
              {f.code !== null && <span className="mono fs-code"> {f.code}</span>}
            </span>
            <TxHash hash={f.tx} copy={false} head={4} tail={4} />
          </li>
        ))}
      </ol>
    </>
  );
}

export function TxFeed({ items, runId, finishedAt, limit }: { items: readonly FeedItem[]; runId: string; finishedAt: string; limit: string }) {
  const reduced = useReducedMotion();
  const n = items.length;
  // Index of the newest card in the story: the first frame already shows the first VISIBLE steps.
  const [pos, setPos] = useState(() => Math.max(0, Math.min(VISIBLE, n) - 1));
  const [replays, setReplays] = useState(0); // finished replays: from then on the list wraps around
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [moved, setMoved] = useState(false); // no entry animation or shake on page load

  useEffect(() => {
    const on = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);

  const running = !reduced && !paused && !hovered && !hidden && n > 1;
  useEffect(() => {
    if (!running) return;
    const t = setTimeout(() => {
      setMoved(true);
      setPos((pos + 1) % n);
      if (pos === n - 1) setReplays((r) => r + 1);
    }, pos === n - 1 ? HOLD_LAST_MS : INTERVAL_MS);
    return () => clearTimeout(t);
  }, [running, pos, n]);

  const [day, when] = runDate(finishedAt);
  const head = (
    <div className="feed-head">
      <span className="feed-dot" aria-hidden />
      <span className="feed-title">Replay of a real testnet run</span>
      <time className="mono muted feed-run" dateTime={finishedAt} title={`Run ${runId}, finished ${when}`}>
        {day}
      </time>
      {!reduced && (
        <button type="button" className="icon-btn feed-toggle" onClick={() => setPaused((p) => !p)} aria-label={paused ? "Play the transaction replay" : "Pause the transaction replay"}>
          {paused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />}
        </button>
      )}
    </div>
  );
  const note = <p className="feed-note">Each hash opens the real transaction on stellar.expert. Run {runId}.</p>;

  if (reduced || n === 0) {
    return (
      <div className="feed feed-reduced">
        {head}
        <StaticSummary items={items} limit={limit} />
        {note}
      </div>
    );
  }

  const cur = items[pos];
  // Newest first; one extra card (the oldest) stays under the fade while the new one grows in. After the
  // first replay the list wraps around, so the box never empties when the story starts again.
  const count = Math.min(n, VISIBLE + 1, replays > 0 ? n : pos + 1);
  const shown = Array.from({ length: count }, (_, k) => ({ i: (pos - k + n) % n, prev: pos - k < 0 }));
  const pulse = cur.ok || !moved ? 0 : pos + 1;

  return (
    <div
      className="feed"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
    >
      {head}
      <BudgetBar left={cur.budgetLeft} limit={limit} revoked={cur.revoked} pulse={pulse} />
      <ol className="feed-list" aria-label="Recorded transactions of the run, newest first">
        {shown.map(({ i, prev }, k) => (
          <li
            key={i}
            className={`tx-slot${k === 0 && moved ? " fresh" : ""}${prev ? " prev-run" : ""}${k >= VISIBLE ? " leaving" : ""}`}
            aria-hidden={k >= VISIBLE || undefined}
          >
            <div className="tx-slot-inner">
              <TxCard f={items[i]} />
            </div>
          </li>
        ))}
      </ol>
      {note}
    </div>
  );
}

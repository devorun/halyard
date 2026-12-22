// "Try to rob this vault": the visitor plays the thief. A real vault on testnet, a real agent key, a real payment.
// Loaded only after the visitor presses the button (it carries the Stellar SDK and ML-DSA).
import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Link } from "react-router";
import { AlertTriangle, ArrowRight, Check, Circle, Dices, ExternalLink, LoaderCircle, RotateCcw, X } from "lucide-react";
import { xlm } from "../../../packages/client/src/index.ts";
import { giveToPanel } from "../lib/handoff.ts";
import { shortId } from "../lib/live.ts";
import type { FeedItem } from "../lib/proof-runs.ts";
import { checkAddress, checkAmount, looksLikeSecretKey, SECRET_WARNING, showXlm } from "../lib/rob-input.ts";
import { isSlow, randomAddress, ROB_VAULT_XLM, RobSession, secondsLeft, TYPICAL_SETUP_SECONDS, type RobResult, type RobState, type Stage } from "../lib/rob-session.ts";
import { RecordedRun } from "../site/RecordedRun.tsx";
import { explorerTx } from "../site/ui.tsx";
import { VaultDoor, type DoorState } from "../site/VaultDoor.tsx";
import "./rob.css";

export function openSession(): RobSession {
  const s = new RobSession();
  void s.start();
  return s;
}

export function RobVault({ session, recorded, recordedAt }: { session: RobSession; recorded: FeedItem | null; recordedAt: string }) {
  const s = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  const root = useRef<HTMLElement>(null);
  const leaving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Bring the card into view on a phone, where it is below the button, and move the keyboard there.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const { top, bottom } = el.getBoundingClientRect();
    if (top > window.innerHeight * 0.5 || bottom < 0) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    }
  }, []);
  // Leaving the page stops the setup after the current stage (deferred: React may re-mount at once in development).
  useEffect(() => {
    clearTimeout(leaving.current);
    return () => {
      leaving.current = setTimeout(() => session.dispose(), 0);
    };
  }, [session]);

  return <RobCard s={s} session={session} recorded={recorded} recordedAt={recordedAt} rootRef={root} />;
}

function doorState(s: RobState): DoorState {
  if (s.phase === "failed") return "stopped";
  if (s.phase !== "result") return s.phase;
  const k = s.result?.verdict.kind;
  return k === "blocked" || k === "paid" ? k : "stopped";
}

/** The card for a given state. Separate from RobVault so tests can render any state. */
export function RobCard({ s, session, recorded, recordedAt, rootRef }: { s: RobState; session: RobSession; recorded: FeedItem | null; recordedAt: string; rootRef?: React.Ref<HTMLElement> }) {
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("1000");
  const [random, setRandom] = useState(false);
  const done = s.stages.filter((x) => x.state === "done").length;
  return (
    <section className="rob card" ref={rootRef} tabIndex={-1} aria-label="Try to rob this vault">
      <div className="rob-head">
        <VaultDoor state={doorState(s)} bolts={done} className="rob-door" />
        <div className="rob-head-text">
          <Status s={s} />
        </div>
      </div>
      {s.phase === "failed" && <SetupFailed s={s} session={session} recorded={recorded} recordedAt={recordedAt} />}
      {s.phase === "result" && s.result ? (
        <Result r={s.result} s={s} session={session} />
      ) : (
        <>
          {s.phase !== "failed" && <RobForm s={s} session={session} to={to} setTo={setTo} amount={amount} setAmount={setAmount} random={random} setRandom={setRandom} />}
          {s.phase === "ready" && s.error && recorded && <RecordedRun item={recorded} at={recordedAt} />}
        </>
      )}
      {(s.phase === "building" || s.phase === "failed") ? (
        <Stages stages={s.stages} />
      ) : (
        <details className="rob-setup small">
          <summary>How this vault was set up{s.setupMs !== null && ` (${Math.round(s.setupMs / 1000)} s)`}</summary>
          <Stages stages={s.stages} />
        </details>
      )}
      <p className="rob-fine">Testnet only. Not audited. Not for real funds. The keys stay in this tab and are gone when you close it or leave this page.</p>
    </section>
  );
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

function Status({ s }: { s: RobState }) {
  const ref = useRef<HTMLHeadingElement>(null);
  const before = useRef(s.phase);
  // "Try again" removes the button that had the focus: take the keyboard back to the top of the card.
  useEffect(() => {
    if (s.phase === "ready" && before.current === "result") ref.current?.focus({ preventScroll: true });
    if (s.phase === "building" && (before.current === "failed" || before.current === "result")) ref.current?.focus({ preventScroll: true });
    before.current = s.phase;
  }, [s.phase]);
  const now = useNow(s.phase === "building" || s.phase === "attacking");
  if (s.phase === "building") {
    const left = secondsLeft(s.stages, s.stageStartedAt, now);
    const slow = isSlow(s.stages, s.stageStartedAt, now);
    const running = s.stages.find((x) => x.state === "running");
    const n = Math.min(s.stages.length, s.stages.filter((x) => x.state === "done").length + 1);
    const elapsed = Math.max(0, Math.round((now - s.startedAt) / 1000));
    return (
      <>
        <h2 className="rob-title" tabIndex={-1} ref={ref}>Your vault is being built.</h2>
        <p className="rob-now" role="status">Step {n} of {s.stages.length}: {running?.label ?? "Starting"}</p>
        <div className="rob-bar" aria-hidden><span style={{ width: `${Math.min(100, (1 - left / TYPICAL_SETUP_SECONDS) * 100)}%` }} /></div>
        <p className="small muted rob-eta">
          {slow
            ? `This is slower than usual: ${elapsed} s so far, about ${TYPICAL_SETUP_SECONDS} s in our test runs. The test network may be busy.`
            : left > 0
              ? `About ${left} s left, going by our test runs.`
              : "Almost done. The network is confirming the last step."}
        </p>
      </>
    );
  }
  if (s.phase === "failed") return <h2 className="rob-title">The setup stopped.</h2>;
  if (s.phase === "attacking") {
    const sec = s.attackStartedAt === null ? 0 : Math.max(0, Math.round((now - s.attackStartedAt) / 1000));
    return (
      <>
        <h2 className="rob-title">The payment is on its way.</h2>
        <p className="rob-now" role="status">Signing with the stolen key and sending it to the test network.</p>
        <p className="small muted rob-eta">{sec <= 20 ? `${sec} s. This usually takes about 10 s.` : `${sec} s. This is slower than the usual 10 s; the network may be busy.`}</p>
      </>
    );
  }
  if (s.phase === "result" && s.result) return <Headline r={s.result} />;
  return (
    <>
      <h2 className="rob-title" role="status" tabIndex={-1} ref={ref}>You have the agent’s key.</h2>
      <p className="rob-now">The vault holds {s.balance === null ? "1,000" : showXlm(s.balance)} test XLM. Try to send it to yourself.</p>
    </>
  );
}

function Stages({ stages }: { stages: readonly Stage[] }) {
  return (
    <ol className="rob-stages">
      {stages.map((x) => (
        <li key={x.id} className={x.state}>
          {x.state === "done" ? <Check size={14} aria-hidden /> : x.state === "running" ? <LoaderCircle size={14} className="spin" aria-hidden /> : x.state === "failed" ? <X size={14} aria-hidden /> : <Circle size={14} aria-hidden />}
          <span>{x.label}<span className="sr-only">, {x.state}</span></span>
          {x.tx && <a href={explorerTx(x.tx)} target="_blank" rel="noreferrer noopener" className="mono" aria-label={`Transaction of the step: ${x.label}`}>{x.tx.slice(0, 6)}… <ExternalLink size={11} aria-hidden /></a>}
        </li>
      ))}
    </ol>
  );
}

interface FormProps {
  s: RobState;
  session: RobSession;
  to: string;
  setTo: (v: string) => void;
  amount: string;
  setAmount: (v: string) => void;
  random: boolean;
  setRandom: (v: boolean) => void;
}

function RobForm({ s, session, to, setTo, amount, setAmount, random, setRandom }: FormProps) {
  const id = useId();
  const [secret, setSecret] = useState(false);
  const [asked, setAsked] = useState(false); // messages for empty fields only after a first try
  const toRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const warnRef = useRef<HTMLParagraphElement>(null);
  const address = checkAddress(to);
  const value = checkAmount(amount, s.balance ?? xlm(ROB_VAULT_XLM));
  const ready = s.phase === "ready";
  const approved = s.vault?.demo ? [s.vault.demo.a, s.vault.demo.b] : [];
  const listed = address.ok && approved.includes(address.value);

  useEffect(() => {
    if (secret) warnRef.current?.focus();
  }, [secret]);

  /** Text for a field. A secret key never gets into the page's state; the focus moves away so the rest of it is not typed in either. */
  function take(text: string, set: (v: string) => void, el: HTMLInputElement | null) {
    if (looksLikeSecretKey(text)) {
      set("");
      if (el) el.value = "";
      setSecret(true);
      return;
    }
    setSecret(false);
    set(text);
  }
  const guard = (set: (v: string) => void) => ({
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => take(e.target.value, set, e.target),
    onPaste: (e: React.ClipboardEvent<HTMLInputElement>) => {
      if (!looksLikeSecretKey(e.clipboardData.getData("text"))) return;
      e.preventDefault();
      take(e.clipboardData.getData("text"), set, e.currentTarget);
    },
    onDrop: (e: React.DragEvent<HTMLInputElement>) => {
      if (!looksLikeSecretKey(e.dataTransfer.getData("text"))) return;
      e.preventDefault();
      take(e.dataTransfer.getData("text"), set, e.currentTarget);
    },
    autoComplete: "off",
    autoCapitalize: "off",
    autoCorrect: "off",
    spellCheck: false,
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setAsked(true);
    if (!address.ok) return toRef.current?.focus();
    if (!value.ok) return amountRef.current?.focus();
    if (ready) void session.rob(address.value, value.value);
  }
  const pick = (a: string, isRandom: boolean) => {
    setSecret(false);
    setRandom(isRandom);
    setTo(a);
  };

  const addressBad = !address.ok && (asked || to.trim() !== "");
  const amountBad = !value.ok && (asked || amount.trim() !== "");
  return (
    <form className="rob-form" onSubmit={submit} noValidate>
      {secret && (
        <p className="rob-secret" role="alert" tabIndex={-1} ref={warnRef}>
          <AlertTriangle size={16} aria-hidden /> <span>{SECRET_WARNING}</span>
        </p>
      )}
      <div>
        <label htmlFor={`${id}-to`}>Send the money to</label>
        <input id={`${id}-to`} ref={toRef} className="mono" value={to} placeholder="G…" disabled={s.phase === "attacking"} aria-invalid={addressBad} aria-describedby={`${id}-to-help`}
          {...guard((v) => { setRandom(false); setTo(v); })} />
        <p id={`${id}-to-help`} className={`small ${addressBad ? "bad-text" : "muted"}`}>
          {!address.ok
            ? addressBad ? address.message : "Your own address, or a random one. This demo needs no account."
            : listed
              ? "This address is approved. The vault pays it while the budget lasts."
              : random
                ? "Made in this tab. Its secret key was thrown away, so nobody can use it."
                : "This address is not on the approved list."}
        </p>
        <div className="rob-picks">
          <button type="button" className="btn btn-sm" disabled={s.phase === "attacking"} onClick={() => pick(randomAddress(), true)}>
            <Dices size={14} aria-hidden /> Generate a random address for me
          </button>
        </div>
      </div>
      <div>
        <label htmlFor={`${id}-amount`}>Amount (test XLM)</label>
        <input id={`${id}-amount`} ref={amountRef} inputMode="decimal" value={amount} disabled={s.phase === "attacking"} aria-invalid={amountBad} aria-describedby={`${id}-amount-help`} {...guard(setAmount)} />
        <p id={`${id}-amount-help`} className={`small ${amountBad ? "bad-text" : "muted"}`}>
          {amountBad && !value.ok ? value.message : s.budgetLeft === null ? "The agent’s budget is 50 XLM a day." : `The agent’s budget is 50 XLM a day; ${showXlm(s.budgetLeft)} XLM is left.`}
        </p>
      </div>
      {approved.length > 0 && (
        <div className="rob-approved small">
          <span className="muted">Approved addresses, to compare:</span>
          {approved.map((a, i) => (
            <button key={a} type="button" className="btn btn-sm mono" disabled={s.phase === "attacking"} title={a} aria-label={`Use approved address ${i + 1}, ${shortId(a, 4, 4)}`} onClick={() => pick(a, false)}>
              {shortId(a, 4, 4)}
            </button>
          ))}
        </div>
      )}
      <button type="submit" className="btn btn-primary btn-lg rob-go" disabled={!ready}>
        {ready ? "Rob the vault" : s.phase === "attacking" ? <><LoaderCircle size={16} className="spin" aria-hidden /> Trying…</> : "Ready when the vault is"}
      </button>
      {ready && s.error && (
        <div className="rob-error" role="alert">
          <p><strong>No result for this attempt.</strong> {s.error}</p>
          <p className="small">We could not read a decision of the vault, so this does not count as a refusal.</p>
        </div>
      )}
    </form>
  );
}

function SetupFailed({ s, session, recorded, recordedAt }: { s: RobState; session: RobSession; recorded: FeedItem | null; recordedAt: string }) {
  return (
    <>
      <div className="rob-error" role="alert"><p>{s.error}</p></div>
      <div className="rob-actions">
        <button type="button" className="btn btn-primary" onClick={() => void session.start()}><RotateCcw size={14} aria-hidden /> Try again</button>
        {s.vault && <button type="button" className="btn" onClick={() => void session.startOver()}>Start with a new vault</button>}
      </div>
      {recorded && <RecordedRun item={recorded} at={recordedAt} />}
    </>
  );
}

const SENTENCE = {
  15: "This address is not on the list. The money is still in the vault.",
  3221: "That is more than the agent's budget. The money is still in the vault.",
} as const;

function Headline({ r }: { r: RobResult }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  const v = r.verdict;
  const [title, text] =
    v.kind === "blocked"
      ? ["Refused.", SENTENCE[v.code]]
      : v.kind === "paid"
        ? ["The vault paid.", `This address is approved and ${showXlm(r.amount)} XLM was within the agent's budget, so the payment went through.`]
        : v.kind === "unknown"
          ? ["No answer yet.", "The payment was sent, but the network did not confirm it in time. Open the transaction to see how it ended."]
          : ["It failed, but not because of the vault's rules.", v.reason];
  return (
    <>
      <h2 className={`rob-title is-${v.kind}`} tabIndex={-1} ref={ref}>{title}</h2>
      <p className="rob-now" role="status">{text}</p>
    </>
  );
}

const ALSO = {
  15: "The amount was also more than the agent's budget.",
  3221: "The address was not on the list either.",
} as const;

function Result({ r, s, session }: { r: RobResult; s: RobState; session: RobSession }) {
  const v = r.verdict;
  const bal = (b: bigint | null) => (b === null ? "could not be read" : `${showXlm(b)} XLM`);
  return (
    <div className="rob-result">
      <dl className="rob-balance">
        <div><dt>In the vault before</dt><dd>{bal(r.before)}</dd></div>
        <div><dt>In the vault after</dt><dd>{bal(r.after)}</dd></div>
      </dl>
      <p className="small muted">
        {r.before !== null && r.after !== null && "Both numbers are read from the chain. "}You asked for {showXlm(r.amount)} XLM to <span className="mono" title={r.to}>{shortId(r.to, 4, 4)}</span>.
        {v.kind === "blocked" && <> {v.also && ALSO[v.code]} Error {v.code}, {v.code === 15 ? "RecipientNotAllowed, from the list of approved addresses" : "SpendingLimitExceeded, from the spending limit"}.</>}
        {v.kind === "other" && v.code !== null && <> Error {v.code}.</>}
      </p>
      {r.hash && (
        <a className="rob-tx" href={explorerTx(r.hash)} target="_blank" rel="noreferrer noopener">
          {v.kind === "blocked" ? "See the refused transaction" : "See the transaction"} <span className="mono">{shortId(r.hash, 8, 6)}</span> <ExternalLink size={14} aria-hidden />
        </a>
      )}
      <p className="rob-note">A stolen agent key can still pay the approved addresses, up to the budget of every day, until the owner takes its rights away.</p>
      <div className="rob-actions">
        <button type="button" className="btn btn-primary" onClick={() => session.again()}><RotateCcw size={14} aria-hidden /> Try again on this vault</button>
        {v.kind === "other" && <button type="button" className="btn" onClick={() => void session.startOver()}>Start with a new vault</button>}
        {s.vault && (
          <Link to="/app" className="btn" onClick={() => s.vault && giveToPanel(s.vault)}>
            Open this vault in the panel <ArrowRight size={14} aria-hidden />
          </Link>
        )}
      </div>
    </div>
  );
}

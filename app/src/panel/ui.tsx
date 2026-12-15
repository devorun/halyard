import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Circle, ExternalLink, LoaderCircle, XCircle } from "lucide-react";
import { explorer } from "../../../packages/client/src/index.ts";
import { shortAddress } from "../lib/address.ts";
import type { Step } from "../lib/vault.ts";

export function TxLink({ hash }: { hash: string }) {
  return (
    <a className="mono" href={explorer.tx(hash)} target="_blank" rel="noreferrer noopener" title={hash}>
      {hash.slice(0, 10)}… <ExternalLink size={12} aria-hidden />
    </a>
  );
}

export function AddressLink({ id }: { id: string }) {
  const href = id.startsWith("C") ? explorer.contract(id) : explorer.account(id);
  return (
    <a className="mono" href={href} target="_blank" rel="noreferrer noopener" title={id}>
      {shortAddress(id)}
    </a>
  );
}

function StateIcon({ state }: { state: Step["state"] }) {
  if (state === "done") return <CheckCircle2 size={16} aria-label="done" />;
  if (state === "failed") return <XCircle size={16} aria-label="failed" />;
  if (state === "running") return <LoaderCircle size={16} className="spin" aria-label="running" />;
  return <Circle size={16} aria-label="pending" />;
}

export function StepList({ steps }: { steps: Step[] }) {
  return (
    <ul className="steps">
      {steps.map((s) => (
        <li key={s.id}>
          <span className={`state ${s.state}`}>
            <StateIcon state={s.state} />
          </span>
          <span>
            {s.label}
            {s.tx && (
              <>
                {" · "}
                <TxLink hash={s.tx} />
              </>
            )}
            {s.note && <div className="muted small mono">{s.note}</div>}
            {s.error && <div className="small bad-text">{s.error}</div>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Banner({ kind = "warn", children }: { kind?: "warn" | "bad" | "info"; children: ReactNode }) {
  return (
    <div className={`banner ${kind === "info" ? "" : kind}`} role={kind === "bad" ? "alert" : "status"}>
      <AlertTriangle size={18} aria-hidden />
      <div>{children}</div>
    </div>
  );
}

export function ErrorText({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p className="small bad-text" role="alert">
      {error}
    </p>
  );
}

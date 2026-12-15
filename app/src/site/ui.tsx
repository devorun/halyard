// Shared site components (landing and proof). No Stellar SDK here.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { shortId } from "../lib/live.ts";

export const REPO = "https://github.com/devorun/halyard";
export const repoFile = (path: string, anchor = "") => `${REPO}/blob/main/${path}${anchor}`;
const EXPLORER = "https://stellar.expert/explorer/testnet";
export const explorerTx = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const explorerAddress = (id: string) => `${EXPLORER}/${id.startsWith("C") ? "contract" : "account"}/${id}`;

export function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="eyebrow">{children}</p>;
}

/** Eyebrow + two-tone H2 (first sentence white, second grey) + optional lede. */
export function SectionHead({ id, eyebrow, title, tone, lede }: { id: string; eyebrow: string; title: string; tone?: string; lede?: ReactNode }) {
  return (
    <header className="section-head reveal">
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2 id={id}>
        {title} {tone && <span className="tone">{tone}</span>}
      </h2>
      {lede && <p className="lede">{lede}</p>}
    </header>
  );
}

export function Ext({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className={className}>
      {children}
    </a>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      className={`copy-btn${copied ? " copied" : ""}`}
      aria-label={copied ? `${label} copied` : `Copy ${label}`}
      title={copied ? "Copied" : "Copy"}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => setCopied(true), () => setCopied(false));
      }}
    >
      {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      <span className="sr-only" aria-live="polite">{copied ? "Copied" : ""}</span>
    </button>
  );
}

/** A shortened transaction hash linking to stellar.expert, with a copy button. */
export function TxHash({ hash, copy = true, head = 8, tail = 6 }: { hash: string; copy?: boolean; head?: number; tail?: number }) {
  return (
    <span className="hash">
      <a href={explorerTx(hash)} target="_blank" rel="noreferrer noopener" title={hash} aria-label={`Transaction ${hash} on stellar.expert`}>
        {shortId(hash, head, tail)} <ExternalLink size={12} aria-hidden />
      </a>
      {copy && <CopyButton value={hash} label="transaction hash" />}
    </span>
  );
}

/** A contract or account ID linking to stellar.expert, with a copy button. */
export function AddressId({ id, full = false }: { id: string; full?: boolean }) {
  return (
    <span className="hash">
      <a href={explorerAddress(id)} target="_blank" rel="noreferrer noopener" title={id} aria-label={`${id} on stellar.expert`}>
        <span className={full ? "id-full" : undefined}>{full ? id : shortId(id, 6, 6)}</span> <ExternalLink size={12} aria-hidden />
      </a>
      <CopyButton value={id} label="ID" />
    </span>
  );
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** Adds `.in` to every `.reveal` inside the returned ref once it scrolls into view. */
export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const items = [...root.querySelectorAll<HTMLElement>(".reveal")];
    if (typeof IntersectionObserver !== "function") {
      for (const el of items) el.classList.add("in");
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add("in");
            io.unobserve(e.target);
          }
        }
      },
      { threshold: 0.15, rootMargin: "0px 0px -40px 0px" },
    );
    for (const el of items) io.observe(el);
    return () => io.disconnect();
  }, []);
  return ref;
}

export function Mark({ ok }: { ok: boolean }) {
  return (
    <span className={`mark ${ok ? "mark-ok" : "mark-bad"}`} role="img" aria-label={ok ? "accepted" : "rejected"}>
      {ok ? "✅" : "❌"}
    </span>
  );
}

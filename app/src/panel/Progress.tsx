// Five-step progress indicator at the top of the panel. Shows state only; every flow stays in its card.
import { Check } from "lucide-react";
import type { ProgressStep } from "../lib/progress.ts";

function go(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  el.focus({ preventScroll: true });
}

export function Progress({ steps }: { steps: ProgressStep[] }) {
  const done = steps.filter((s) => s.done).length;
  return (
    <nav className="progress" aria-label="Demo progress">
      <p className="sr-only">{done} of {steps.length} steps done.</p>
      <ol>
        {steps.map((s) => (
          <li key={s.key} className={s.done ? "done" : s.current ? "current" : undefined}>
            <button type="button" onClick={() => s.target && go(s.target)} disabled={!s.target} aria-current={s.current ? "step" : undefined}>
              <span className="progress-n" aria-hidden>{s.done ? <Check size={14} strokeWidth={2.5} /> : s.n}</span>
              <span className="progress-label">{s.label}</span>
              <span className="sr-only">{s.done ? ", done" : s.current ? ", next" : ""}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

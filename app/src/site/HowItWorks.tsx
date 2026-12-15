// "How it works": three steps beside a sticky, original SVG diagram that follows the step in view.
import { useEffect, useRef, useState } from "react";

const STEPS = [
  {
    n: "01",
    name: "Vault",
    title: "Move funds into a vault owned by an ML-DSA-65 key.",
    text: "Your XLM moves into an OpenZeppelin smart account. Its owner rule is an ML-DSA-65 key (FIPS 204), checked on-chain by the ML-DSA host function of Protocol 30. Only the owner rule can add, change or remove rules.",
  },
  {
    n: "02",
    name: "Limited right",
    title: "Give the agent a budget and a list.",
    text: "The owner signs one rule for the agent's Ed25519 key: a spending limit per window (for example 50 XLM per 120 ledgers, about 10 minutes on testnet) and up to 20 allowed recipients. Two policy contracts check every payment; the agent cannot edit them.",
  },
  {
    n: "03",
    name: "Revoke",
    title: "Take it back with one signature.",
    text: "One ML-DSA-65 signed transaction removes the rule. The agent key still exists, but no rule accepts it: its next payment fails on-chain with ContextRuleNotFound (3000).",
  },
] as const;

function Diagram({ step }: { step: number }) {
  return (
    <svg className="flow" data-step={step} viewBox="0 0 400 452" role="img" aria-labelledby="flow-title flow-desc">
      <title id="flow-title">How Halyard works</title>
      <desc id="flow-desc">
        An ML-DSA-65 owner key controls the vault. The vault gives the Ed25519 agent key one rule with a spending limit and an
        allowlist. The owner can remove that rule with one signature.
      </desc>
      <defs>
        <pattern id="flow-dots" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="1" className="f-dot" />
        </pattern>
      </defs>
      <rect x="0" y="0" width="400" height="452" rx="16" className="f-bg" />
      <rect x="0" y="0" width="400" height="452" rx="16" fill="url(#flow-dots)" />

      {/* owner */}
      <g className="f-node f-owner">
        <rect x="100" y="28" width="200" height="60" rx="12" />
        <text x="200" y="54" className="f-title">Owner key</text>
        <text x="200" y="73" className="f-mono">ML-DSA-65 · post-quantum</text>
      </g>
      <g className="f-edge f-own">
        <line x1="200" y1="88" x2="200" y2="132" />
        <text x="212" y="115" className="f-label">owns</text>
      </g>

      {/* vault */}
      <g className="f-node f-vault">
        <rect x="70" y="132" width="260" height="76" rx="14" />
        <text x="200" y="164" className="f-title">Vault</text>
        <text x="200" y="185" className="f-mono">OpenZeppelin smart account</text>
      </g>
      <g className="f-edge f-grant">
        <line x1="200" y1="208" x2="200" y2="250" />
        <text x="212" y="234" className="f-label">agent rule</text>
      </g>

      {/* rule with its two policies */}
      <g className="f-node f-rule">
        <rect x="24" y="250" width="352" height="70" rx="12" />
        <rect x="38" y="266" width="172" height="38" rx="8" className="f-chip" />
        <text x="124" y="290" className="f-mono">≤ 50 XLM / 120 ledgers</text>
        <rect x="220" y="266" width="142" height="38" rx="8" className="f-chip" />
        <text x="291" y="290" className="f-mono">allowlist: A, B</text>
      </g>
      <g className="f-edge f-use">
        <line x1="200" y1="320" x2="200" y2="362" />
      </g>

      {/* agent */}
      <g className="f-node f-agent">
        <rect x="100" y="362" width="200" height="60" rx="12" />
        <text x="200" y="388" className="f-title">Agent key</text>
        <text x="200" y="407" className="f-mono">Ed25519 · limited</text>
      </g>

      {/* revoke mark */}
      <g className="f-revoke">
        <line x1="12" y1="285" x2="388" y2="285" />
        <rect x="150" y="226" width="100" height="26" rx="13" />
        <text x="200" y="244" className="f-mono">removed</text>
      </g>
    </svg>
  );
}

export function HowItWorks() {
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLLIElement | null)[]>([]);

  useEffect(() => {
    if (typeof IntersectionObserver !== "function") return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.index));
        }
      },
      { rootMargin: "-45% 0px -45% 0px", threshold: 0 },
    );
    for (const el of refs.current) if (el) io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div className="how">
      <div className="how-visual" aria-hidden={false}>
        <div className="how-sticky">
          <Diagram step={active} />
          <p className="how-caption mono" aria-live="polite">
            Step {STEPS[active].n} · {STEPS[active].name}
          </p>
        </div>
      </div>
      <ol className="how-steps">
        {STEPS.map((s, i) => (
          <li
            key={s.n}
            ref={(el) => {
              refs.current[i] = el;
            }}
            data-index={i}
            className={`how-step${i === active ? " active" : ""}`}
          >
            <span className="how-n mono">{s.n}</span>
            <h3>{s.title}</h3>
            <p>{s.text}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

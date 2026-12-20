// "How it works": three steps beside a sticky, original SVG diagram that follows the step in view: rounded
// nodes with lucide icons, thin connectors that fill and flow when their step is active, a teal glow on the
// active nodes. Static under prefers-reduced-motion.
import { useEffect, useRef, useState } from "react";
import { Ban, Bot, KeyRound, ListChecks, Vault } from "lucide-react";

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

type Icon = typeof KeyRound;

/** A rounded node: an icon in a tinted circle, a title and a one-line note. */
function Node({ cls, x, y, w, h, icon: I, title, note }: { cls: string; x: number; y: number; w: number; h: number; icon: Icon; title: string; note: string }) {
  const cy = y + 34;
  return (
    <g className={`f-node ${cls}`}>
      <rect className="f-box" x={x} y={y} width={w} height={h} rx={18} />
      <circle className="f-ic" cx={x + 36} cy={cy} r={18} />
      <I x={x + 27} y={cy - 9} width={18} height={18} strokeWidth={1.75} className="f-icon" aria-hidden />
      <text x={x + 66} y={y + 30} className="f-title">{title}</text>
      <text x={x + 66} y={y + 49} className="f-note">{note}</text>
    </g>
  );
}

/** A thin connector: a base line, a fill that draws in when the edge is active, and a moving flow on top. */
function Edge({ cls, y1, y2, label }: { cls: string; y1: number; y2: number; label?: string }) {
  const d = `M200 ${y1} V${y2}`;
  return (
    <g className={`f-edge ${cls}`}>
      <path className="f-base" d={d} />
      <path className="f-fill" d={d} pathLength={1} />
      <path className="f-flow" d={d} pathLength={1} />
      {label && <text x={212} y={(y1 + y2) / 2 + 4} className="f-label">{label}</text>}
    </g>
  );
}

/** Which parts are lit (teal glow, filled connector) and which are dimmed, per step. */
const LIT: readonly (readonly string[])[] = [["owner", "own", "vault"], ["vault", "grant", "rule", "use", "agent"], ["owner"]];
const DIM: readonly (readonly string[])[] = [["grant", "rule", "use", "agent"], [], ["grant", "rule", "use", "agent"]];

function Diagram({ step }: { step: number }) {
  const st = (k: string) => `f-${k}${LIT[step].includes(k) ? " on" : DIM[step].includes(k) ? " dim" : ""}`;
  return (
    <svg className="flow" data-step={step} viewBox="0 0 400 484" role="img" aria-labelledby="flow-title flow-desc">
      <title id="flow-title">How Halyard works</title>
      <desc id="flow-desc">
        An ML-DSA-65 owner key controls the vault. The vault gives the Ed25519 agent key one rule with a spending limit and an
        allowlist. The owner can remove that rule with one signature.
      </desc>
      <rect x="0" y="0" width="400" height="484" rx="20" className="f-bg" />

      <Node cls={st("owner")} x={60} y={24} w={280} h={68} icon={KeyRound} title="Owner key" note="ML-DSA-65 · post-quantum" />
      <Edge cls={st("own")} y1={92} y2={136} label="owns" />
      <Node cls={st("vault")} x={60} y={136} w={280} h={68} icon={Vault} title="Vault" note="OpenZeppelin smart account" />
      <Edge cls={st("grant")} y1={204} y2={248} label="one agent rule" />

      {/* the rule with its two policies */}
      <g className={`f-node ${st("rule")}`}>
        <rect className="f-box" x={24} y={248} width={352} height={104} rx={18} />
        <circle className="f-ic" cx={60} cy={282} r={18} />
        <ListChecks x={51} y={273} width={18} height={18} strokeWidth={1.75} className="f-icon" aria-hidden />
        <text x={90} y={278} className="f-title">Agent rule</text>
        <text x={90} y={297} className="f-note">signed by the owner, checked on-chain</text>
        <rect className="f-chip" x={40} y={312} width={168} height={28} rx={14} />
        <text x={124} y={330} className="f-chip-t">≤ 50 XLM per 120 ledgers</text>
        <rect className="f-chip" x={216} y={312} width={144} height={28} rx={14} />
        <text x={288} y={330} className="f-chip-t">recipients A, B only</text>
      </g>
      <Edge cls={st("use")} y1={352} y2={392} label="pays within it" />
      <Node cls={st("agent")} x={60} y={392} w={280} h={68} icon={Bot} title="Agent key" note="Ed25519 · limited" />

      {/* revoke: the rule is gone, the agent key no longer matches anything */}
      <g className="f-revoke">
        <rect x={136} y={213} width={128} height={26} rx={13} />
        <Ban x={146} y={218} width={16} height={16} strokeWidth={2} aria-hidden />
        <text x={170} y={230} className="f-revoke-t">rule removed</text>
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

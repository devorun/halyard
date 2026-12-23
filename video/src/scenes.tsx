import type { CSSProperties, ReactNode } from "react";
import { AbsoluteFill, interpolate } from "remotion";
import latest from "../../docs/proof/latest.json";
import x402 from "../../docs/proof/x402-2026-12-21.json";
import { SYMBOL_PATHS } from "../../app/src/brand/symbol";
import panelRun from "./panel-run.json";
import proofPage from "./proof-page.json";
import robRun from "./rob-run.json";
import { OVERLAP_S, chapters, said, scene } from "./timeline";
import { C, Focus, Glow, Kinetic, MONO, Note, OUT, PanelShot, Press, SANS, SMOOTH, Stage, camAt, ramp, shotOf, span, useT, type Cam } from "./kit";

const center = { justifyContent: "center", alignItems: "center" } as const;
const Mark = ({ ok, size = 40 }: { ok: boolean; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={ok ? C.ok : C.bad} strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round">
    <path d={ok ? "M4.5 12.8l5 5L19.5 7" : "M6 6l12 12M18 6L6 18"} />
  </svg>
);
const tx = (step: string) => panelRun.tx.find((x) => x.step === step)!;

// 0 ── the visitor robs the vault: one real run on the live site (capture/rob.mjs)
export const S0 = () => {
  const t = useT();
  const { shots, marks: m } = robRun;
  const press = said("s0", 6) + 0.15; // "… test XLM."
  const ready = said("s0", 7) - 0.15; // "You have the agent's stolen key."
  const random = said("s0", 11); // "stolen"
  const rob = said("s0", 15); // "rob it."
  const refused = said("s0", 17) - 0.05; // "Refused.": the picture changes with the first sound of the word
  const setup = press + 0.2, attack = rob + 0.2;
  const src = (name: keyof typeof shots, i: number) => `rec/rob/${name}/${String(Math.max(0, Math.min(shots[name].frames - 1, Math.floor(i)))).padStart(4, "0")}.jpg`;
  const lapse = (name: "setup" | "attack", a: number, b: number) => src(name, (shots[name].frames * (t - a)) / (b - a));
  const image =
    t < setup ? src("home", (t - (press - 0.85)) * 60)
    : t < ready ? lapse("setup", setup, ready)
    : t < random + 0.12 ? src("ready", 0)
    : t < attack ? src("filled", 0)
    : t < refused ? lapse("attack", attack, refused)
    : src("result", (t - refused) * 60);
  const cams: Cam[] = [
    { t: 0, x: 1064, y: 351, s: 2.35 }, { t: 1.75, x: 690, y: 398, s: 1.17 }, { t: press + 0.1, x: 690, y: 398, s: 1.19 },
    { t: press + 1.0, x: 1064, y: 252, s: 2.3 }, { t: ready + 0.5, x: 1064, y: 252, s: 2.34 }, // the door, the step, the bar
    { t: random - 0.2, x: 1064, y: 372, s: 1.82 }, { t: random + 0.45, x: 1064, y: 372, s: 1.82 }, // the form
    { t: rob - 0.35, x: 1064, y: 502, s: 1.66 }, { t: attack + 0.15, x: 1064, y: 502, s: 1.66 },
    { t: refused - 0.05, x: 1064, y: 290, s: 2.4 }, { t: refused + 1.0, x: 1064, y: 290, s: 2.4 },
    { t: refused + 2.35, x: 1064, y: 294, s: 2.34 }, { t: refused + 3.0, x: 1064, y: 430, s: 2.36 },
  ];
  const cam = camAt(cams, t);
  const hit = t < refused ? 0 : Math.exp(-(t - refused) * 5);
  cam.s *= (1 + 0.003 * t) * (1 + 0.06 * hit);
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg }}>
      <Stage src={image} width={robRun.width} height={robRun.height} cam={cam} shade={1 - ramp(t, refused + 2.5, refused + 3.0)}>
        {/* the rest of the page steps back once the card is there */}
        <div style={{ position: "absolute", left: m.card.x, top: m.card.y, width: m.card.w, height: 900, borderRadius: 16, boxShadow: "0 0 0 1500px rgba(10,11,13,0.86)", opacity: ramp(t, press + 0.45, press + 1.0) }} />
        <Focus r={{ x: 874, y: 558, w: 200, h: 34 }} from={said("s0", 3) - 0.1} to={press - 0.3} pad={5} />
        <Press at={press} r={m.start} />
        <Press at={random} r={m.random} />
        <Press at={rob} r={m.go2} />
        <Focus r={m.balance} from={refused + 1.1} to={refused + 2.7} color={C.ok} pad={5} radius={16} />
        <Focus r={m.link} from={refused + 2.75} to={99} pad={6} />
      </Stage>
      <AbsoluteFill style={{ background: `linear-gradient(to top, ${C.bg} 60px, transparent 150px)`, opacity: 1 - ramp(t, press + 0.6, press + 1.0) }} />
      {/* the refusal lands: a red light around the frame that fades to a trace */}
      <AbsoluteFill style={{ background: "radial-gradient(1250px 760px at 50% 45%, transparent 58%, rgba(251,113,133,0.6))", opacity: t < refused ? 0 : 0.13 + 0.87 * hit }} />
      <Note from={press}>{WAITS}</Note>
    </AbsoluteFill>
  );
};

// 1 ── the agent gets a key
export const S1 = () => {
  const t = useT();
  const turn = said("s1", 7) + 0.2; // "Today, that means …"
  const hold = said("s1", 15); // "a key controls everything"
  const red = ramp(t, hold, hold + 0.8);
  return (
    <AbsoluteFill style={{ backgroundColor: "#000", ...center }}>
      <Glow y="50%" color={red > 0.01 ? "251,113,133" : "45,212,191"} o={0.05 + 0.08 * red} />
      <AbsoluteFill style={{ ...center, transform: `translateY(-40px) scale(${1 + 0.012 * t})` }}>
        <AbsoluteFill style={center}>
          <Kinetic text="Your agent needs to pay." at={0.12} out={turn - 0.4} size={132} hot={{ "pay.": C.accent }} />
        </AbsoluteFill>
        <AbsoluteFill style={center}>
          <Kinetic text="So you hand it a key." at={turn} size={132} hot={{ "key.": C.bad }} />
        </AbsoluteFill>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

// 2 ── the leak, and the end date of the signature
export const S2 = () => {
  const t = useT();
  const leak = said("s2", 3); // "leaks,"
  const swap = said("s2", 10) - 0.75; // "And the signature …"
  const start = Number(latest.steps.find((s) => s.phase === "migrate")!.step.match(/([\d,]+) XLM/)![1].replace(",", ""));
  const left = start * (1 - ramp(t, leak, leak + 2.6, SMOOTH));
  const gone = ramp(t, leak + 2.3, leak + 2.8);
  const a = 1 - ramp(t, swap, swap + 0.6, SMOOTH);
  const b = ramp(t, swap + 0.25, swap + 0.95, SMOOTH);
  const quantum = said("s2", 17); // "is quantum-vulnerable"
  const y2030 = said("s2", 18); // "NIST deprecates it after 2030"
  const bar = ramp(t, y2030, y2030 + 2.4, SMOOTH);
  const row = (at: number, year: string, word: string, text: string) => (
    <div style={{ opacity: 0.13 + 0.87 * ramp(t, at, at + 0.5), width: 470 }}>
      <div style={{ fontFamily: MONO, fontSize: 27, color: C.text2 }}>after</div>
      <div style={{ fontFamily: SANS, fontWeight: 600, fontSize: 100, letterSpacing: "-0.03em", lineHeight: 1.05, color: C.text }}>{year}</div>
      <div style={{ fontFamily: SANS, fontWeight: 600, fontSize: 38, color: C.bad, marginTop: 6 }}>{word}</div>
      <div style={{ fontFamily: SANS, fontSize: 25, color: C.text2, marginTop: 4 }}>{text}</div>
    </div>
  );
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg }}>
      <Glow color="251,113,133" o={0.04 + 0.08 * gone * a} y="45%" />
      <AbsoluteFill style={{ ...center, opacity: a, transform: `translateY(-50px) scale(${1 + 0.05 * (1 - a) + 0.01 * t})` }}>
        <div style={{ fontFamily: MONO, fontSize: 28, letterSpacing: "0.12em", color: C.text2 }}>ACCOUNT BALANCE</div>
        <div style={{ fontFamily: SANS, fontWeight: 600, fontSize: 210, letterSpacing: "-0.04em", fontVariantNumeric: "tabular-nums", lineHeight: 1.15, color: gone > 0.5 ? C.bad : C.text }}>
          {left.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          <span style={{ fontSize: 80, color: C.text2, letterSpacing: "-0.02em" }}> XLM</span>
        </div>
        <div style={{ width: 1000, height: 10, borderRadius: 10, background: "rgba(251,113,133,0.16)", overflow: "hidden", marginTop: 20 }}>
          <div style={{ width: `${(100 * left) / start}%`, height: "100%", background: C.accent, borderRadius: 10 }} />
        </div>
        <div style={{ fontFamily: MONO, fontSize: 25, color: C.bad, marginTop: 32, opacity: ramp(t, leak + 0.1, leak + 0.5) }}>key leaked</div>
        <div style={{ position: "absolute", bottom: 200, fontFamily: MONO, fontSize: 20, color: C.text2, opacity: 0.8 }}>Illustration</div>
      </AbsoluteFill>
      <AbsoluteFill style={{ ...center, opacity: b, transform: `translateY(${-50 + 40 * (1 - b)}px) scale(${0.97 + 0.03 * b + 0.004 * t})` }}>
        <div style={{ width: 1180, padding: "52px 64px 56px", borderRadius: 24, background: C.surface, border: `1px solid ${C.borderStrong}`, boxShadow: "0 40px 120px -50px #000" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ fontFamily: MONO, fontSize: 28, letterSpacing: "0.08em", color: C.accent }}>NIST IR 8547</div>
            <div style={{ fontFamily: MONO, fontSize: 23, color: C.bad, padding: "8px 18px", borderRadius: 99, border: `1px solid ${C.badLine}`, background: C.badSoft, opacity: ramp(t, quantum, quantum + 0.4) }}>quantum-vulnerable</div>
          </div>
          <div style={{ fontFamily: SANS, fontWeight: 600, fontSize: 60, letterSpacing: "-0.025em", color: C.text, margin: "20px 0 4px" }}>Ed25519 signatures</div>
          <div style={{ fontFamily: SANS, fontSize: 28, color: C.soft, marginBottom: 34 }}>Stellar accounts sign with Ed25519.</div>
          <div style={{ position: "relative", height: 4, background: C.border, borderRadius: 4, marginBottom: 32 }}>
            <div style={{ position: "absolute", height: 4, width: `${100 * bar}%`, borderRadius: 4, background: `linear-gradient(90deg, ${C.accent}, ${C.bad} 60%)` }} />
          </div>
          <div style={{ display: "flex", gap: 110 }}>
            {row(y2030 + 0.35, "2030", "deprecated", "quantum-vulnerable signatures, EdDSA included")}
            {row(y2030 + 1.5, "2035", "disallowed", "under NIST standards and guidelines")}
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/** The symbol builds itself: hull, then the two sails. */
const Logo = ({ at, size, word = true }: { at: number; size: number; word?: boolean }) => {
  const t = useT();
  const order = [2, 1, 0];
  const p = ramp(t, at + 0.75, at + 1.45);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: size * 0.2 }}>
      <svg width={size} height={size} viewBox="0 0 64 64" fill={C.accent} style={{ overflow: "visible" }}>
        {order.map((k, i) => {
          const q = ramp(t, at + i * 0.2, at + i * 0.2 + 0.75);
          return <path key={k} d={SYMBOL_PATHS[k]} opacity={q} transform={k === 2 ? `translate(${-14 * (1 - q)} 0)` : `translate(0 ${16 * (1 - q)})`} />;
        })}
      </svg>
      {word && (
        <div style={{ overflow: "hidden", width: size * 2.12 * p, height: size * 1.05, display: "flex", alignItems: "center" }}>
          <span style={{ fontFamily: SANS, fontWeight: 600, fontSize: size * 0.56, letterSpacing: "-0.03em", color: C.text, whiteSpace: "nowrap", opacity: p, transform: `translateX(${-30 * (1 - p)}px)` }}>Halyard</span>
        </div>
      )}
    </div>
  );
};

// 3 ── logo, then the live site
export const S3 = () => {
  const t = useT();
  const open = ramp(t, 2.25, 3.2, SMOOTH);
  const i = Math.min(419, Math.max(0, Math.round((t - 1.9) * 60)));
  const cams: Cam[] = [{ t: 2.4, x: 960, y: 360, s: 1.5 }, { t: 7.4, x: 700, y: 290, s: 1.9 }];
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg }}>
      <Glow o={0.12} y="50%" />
      <AbsoluteFill style={{ ...center, opacity: 1 - ramp(t, 1.9, 2.4), transform: `scale(${1 + 0.02 * t + 0.25 * ramp(t, 1.9, 2.5, SMOOTH)})` }}>
        <Logo at={0.35} size={230} />
      </AbsoluteFill>
      {t > 1.95 && (
        <AbsoluteFill style={{ clipPath: `circle(${interpolate(open, [0, 1], [0, 1150])}px at 50% 50%)` }}>
          <Stage src={`rec/hero/${String(i).padStart(5, "0")}.jpg`} width={1920} height={1080} cam={camAt(cams, t)} />
        </AbsoluteFill>
      )}
      {/* fully dark before the chapter title comes in */}
      <AbsoluteFill style={{ backgroundColor: C.bg, opacity: ramp(t, scene("s3").length - OVERLAP_S - 0.6, scene("s3").length - OVERLAP_S, SMOOTH) }} />
    </AbsoluteFill>
  );
};

/** A chapter title between two scenes: about 1.5 s, no voice. */
export const Chapter = ({ title }: { title: string }) => {
  const t = useT();
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, ...center }}>
      <Glow y="50%" o={0.08} />
      <div style={{ transform: `scale(${1 + 0.015 * t})`, display: "flex", flexDirection: "column", alignItems: "center" }}>
        <Kinetic text={title} at={0.2} size={124} each={0.1} />
        <div style={{ marginTop: 24, height: 4, borderRadius: 4, width: 220 * ramp(t, 0.45, 1.15), background: C.accent }} />
      </div>
    </AbsoluteFill>
  );
};

const WAITS = "Live testnet run · waits shortened";

// 4 ── create the vault, its post-quantum owner, move the funds
export const S4 = () => {
  const t = useT();
  const o = shotOf("owner").before, m = shotOf("migrate").before;
  const cut1 = 4.0, owner = said("s4", 11) - 0.9, back = said("s4", 14) + 0.7; // "owned by …" / after "key"
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg }}>
      <PanelShot name="create" click={1.35} play={2.3} opacity={1 - ramp(t, cut1 + 0.1, cut1 + 0.5)} cams={[{ t: 0.2, x: 600, y: 370, s: 1.3 }, { t: 1.9, x: 430, y: 290, s: 1.85 }, { t: 3.4, x: 460, y: 310, s: 1.6 }]} />
      <PanelShot name="migrate" click={back + 0.6} play={1.2} opacity={Math.max(span(t, cut1, owner + 0.5, 0.45), ramp(t, back, back + 0.5))} cams={[{ t: cut1, x: 460, y: 320, s: 1.6 }, { t: owner, x: 470, y: 330, s: 1.75 }, { t: back, x: 440, y: 335, s: 1.7 }, { t: back + 2.4, x: 440, y: 300, s: 1.7 }]}>
        <Focus r={m.owner!} from={cut1 + 0.7} to={owner} pad={4} radius={8} />
        <Focus r={{ x: 334, y: 180, w: 190, h: 32 }} from={back + 1.95} to={99} color={C.ok} pad={6} />
      </PanelShot>
      <PanelShot name="owner" opacity={span(t, owner, back + 0.5, 0.5)} cams={[{ t: owner, x: 420, y: 400, s: 1.8 }, { t: owner + 2.2, x: 520, y: 432, s: 2.55 }]}>
        <Focus r={o.new!} from={owner + 0.7} to={back + 0.2} pad={5} radius={12} />
      </PanelShot>
      <Note>{WAITS}</Note>
    </AbsoluteFill>
  );
};

// 5 ── one rule, signed by the owner
export const S5 = () => {
  const t = useT();
  const s = shotOf("rule").before, r = shotOf("rule-tx").before;
  const limit = said("s5", 9), window = said("s5", 12), list = said("s5", 16), sign = said("s5", 19) - 1.5; // "Enforced on-chain."
  const done = sign + 2.0;
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg }}>
      <PanelShot name="rule" click={sign} play={1.9} opacity={1 - ramp(t, done + 0.1, done + 0.5)} cams={[{ t: 0, x: 520, y: 330, s: 1.35 }, { t: limit, x: 420, y: 275, s: 2.0 }, { t: window + 0.6, x: 420, y: 275, s: 2.0 }, { t: list + 0.3, x: 420, y: 400, s: 2.0 }, { t: sign + 0.2, x: 420, y: 460, s: 1.95 }]}>
        <Focus r={s.limit!} from={limit - 0.1} to={window} />
        <Focus r={s.minutes!} from={window} to={list - 0.1} />
        <Focus r={{ x: 145, y: 397, w: 542, h: 44 }} from={list} to={sign - 0.3} />
        {[["A", 409], ["B", 429]].map(([name, y]) => (
          <div key={name} style={{ position: "absolute", left: 596, top: Number(y) - 8, opacity: span(t, list + 0.2, sign), fontFamily: MONO, fontSize: 11, color: C.accent }}>← {name}</div>
        ))}
      </PanelShot>
      <PanelShot name="rule-tx" opacity={ramp(t, done, done + 0.5)} cams={[{ t: done, x: 420, y: 440, s: 1.9 }, { t: done + 2.4, x: 392, y: 436, s: 2.45 }]}>
        <Focus r={{ x: 148, y: 422, w: 454, h: 68 }} from={done + 0.8} to={99} />
      </PanelShot>
      <Note>{WAITS}</Note>
    </AbsoluteFill>
  );
};

/** The agent's budget, from the recorded run ("budget before" of each payment). */
const Budget = ({ left, limit, shake, from }: { left: number; limit: number; shake: number[]; from: number }) => {
  const t = useT();
  const hit = shake.reduce((m, a) => (t >= a && t < a + 0.5 ? (t - a) / 0.5 : m), -1);
  const dx = hit >= 0 ? Math.sin(hit * Math.PI * 6) * 9 * (1 - hit) : 0;
  return (
    <div style={{ position: "absolute", top: 34, left: 48, width: 560, padding: "18px 24px 22px", borderRadius: 16, background: "rgba(17,19,23,0.95)", border: `1px solid ${hit >= 0 ? C.bad : C.borderStrong}`, opacity: ramp(t, from, from + 0.4), transform: `translateX(${dx}px)`, boxShadow: "0 20px 60px -20px #000" }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontFamily: MONO, fontSize: 22, color: C.text2 }}>
        <span>AGENT BUDGET</span>
        <span><b style={{ color: C.text, fontWeight: 500 }}>{Math.round(left)}</b> / {limit} XLM left</span>
      </div>
      <div style={{ marginTop: 14, height: 12, borderRadius: 12, background: hit >= 0 ? "rgba(251,113,133,0.25)" : "rgba(255,255,255,0.08)" }}>
        <div style={{ height: 12, borderRadius: 12, width: `${(100 * left) / limit}%`, background: C.accent }} />
      </div>
    </div>
  );
};
/** What the chain answered, as a large label. */
const Verdict = ({ ok, at, to, title, code }: { ok: boolean; at: number; to: number; title: string; code?: string }) => {
  const t = useT();
  const o = span(t, at, to, 0.3), p = ramp(t, at, at + 0.5);
  return (
    <div style={{ position: "absolute", left: 0, right: 0, bottom: 172, display: "flex", justifyContent: "center", opacity: o, transform: `translateY(${26 * (1 - p)}px)` }}>
      <div style={{ display: "flex", alignItems: "center", gap: 20, padding: "17px 32px", borderRadius: 18, background: "#111317", border: `1.5px solid ${ok ? "rgba(52,211,153,0.5)" : "rgba(251,113,133,0.55)"}`, boxShadow: `0 24px 70px -20px ${ok ? "rgba(52,211,153,0.35)" : "rgba(251,113,133,0.4)"}` }}>
        <Mark ok={ok} />
        <span style={{ fontFamily: SANS, fontWeight: 600, fontSize: 36, letterSpacing: "-0.015em", color: C.text }}>{title}</span>
        {code && <span style={{ fontFamily: MONO, fontSize: 27, color: C.bad }}>{code}</span>}
      </div>
    </div>
  );
};

// 6 ── one payment, three attacks
export const S6 = () => {
  const t = useT();
  const limit = panelRun.rule.limit;
  const go = said("s6", 0), over = said("s6", 6), unknown = said("s6", 10), stolen = said("s6", 13);
  const play = 1.35;
  const c = [go + 0.35, over - 0.75, unknown - 0.75, stolen + 0.35];
  const done = c.map((x) => x + play);
  const cuts = [over - 1.5, unknown - 1.5, stolen - 0.8];
  const after = Number(tx("limit").text!.match(/budget before: (\d+)/)![1]);
  const left = Number(limit) - (Number(limit) - after) * ramp(t, done[0], done[0] + 0.7);
  // One camera path for all four shots: they show the same page, so the change between them is invisible.
  const near = { x: 500, y: 332, s: 1.62 }, far = { x: 520, y: 345, s: 1.5 };
  const cams: Cam[] = [{ t: 0, x: 560, y: 356, s: 1.45 }, ...c.flatMap((a, i): Cam[] => [...(i ? [{ t: a - 0.9, ...far }] : []), { t: a + 0.3, ...near }, { t: a + play + 0.8, ...near }])];
  const names = ["pay-a", "limit", "unknown", "drain"] as const;
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg }}>
      {names.map((n, i) => {
        const a = i ? ramp(t, cuts[i - 1], cuts[i - 1] + 0.4) : 1;
        const z = i < 3 ? ramp(t, cuts[i] + 0.4, cuts[i] + 0.45) : 0;
        return <PanelShot key={n} name={n} click={c[i]} play={play} opacity={z >= 1 ? 0 : a} cams={cams} />;
      })}
      <Budget left={left} limit={Number(limit)} shake={done.slice(1)} from={0.4} />
      <Verdict ok at={done[0]} to={cuts[0] + 0.2} title="Paid A 10 XLM" />
      <Verdict ok={false} at={done[1]} to={cuts[1] + 0.2} title="Over the limit" code="3221 SpendingLimitExceeded" />
      <Verdict ok={false} at={done[2]} to={cuts[2] + 0.2} title="Not on the list" code="15 RecipientNotAllowed" />
      <Verdict ok={false} at={done[3]} to={99} title="Stolen key: drain 990 XLM" code="15 RecipientNotAllowed" />
      <Note>{WAITS}</Note>
    </AbsoluteFill>
  );
};

// 7 ── revoke
export const S7 = () => {
  const t = useT();
  const press = said("s7", 3) - 0.1; // "signature,"
  const cut = Math.max(press + 3.0, said("s7", 9) - 0.4); // "Instantly."
  const pay = cut + 1.0;
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg }}>
      <PanelShot name="revoke" click={press} play={1.3} opacity={1 - ramp(t, cut + 0.4, cut + 0.45)} cams={[{ t: 0, x: 860, y: 370, s: 1.4 }, { t: press, x: 1000, y: 370, s: 2.1 }, { t: cut, x: 990, y: 375, s: 2.25 }]}>
        <Focus r={{ x: 749, y: 411, w: 180, h: 24 }} from={press + 1.5} to={99} color={C.ok} pad={5} />
      </PanelShot>
      <PanelShot name="after" click={pay} play={1.2} opacity={ramp(t, cut, cut + 0.4)} cams={[{ t: cut, x: 560, y: 356, s: 1.45 }, { t: pay + 0.3, x: 505, y: 328, s: 1.62 }, { t: pay + 1.3, x: 505, y: 328, s: 1.62 }, { t: pay + 3.9, x: 478, y: 330, s: 1.7 }]} />
      <Verdict ok={false} at={pay + 1.2} to={99} title="Agent revoked" code="3000 ContextRuleNotFound" />
      <Note>{WAITS}</Note>
    </AbsoluteFill>
  );
};

// 7b ── x402, from docs/proof/x402-2026-12-21.json
export const S7b = () => {
  const t = useT();
  const [first, second] = x402.scenarios;
  const works = said("s7b", 7), beyond = said("s7b", 12);
  const line = (at: number, children: ReactNode, style: CSSProperties = {}) => (
    <div style={{ opacity: ramp(t, at, at + 0.25), transform: `translateY(${10 * (1 - ramp(t, at, at + 0.35))}px)`, display: "flex", alignItems: "center", gap: 18, ...style }}>{children}</div>
  );
  const cmd = "npm run x402:demo";
  const typed = cmd.slice(0, Math.floor(cmd.length * ramp(t, 0.5, 1.4, (x) => x)));
  const price = (s: typeof first) => `${s.offer.amountXlm} XLM`;
  const dim = { color: C.text2 };
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, ...center }}>
      <Glow y="30%" o={0.08} />
      <div style={{ width: 1480, transform: `translateY(-36px) scale(${1 + 0.0045 * t})`, borderRadius: 22, border: `1px solid ${C.borderStrong}`, background: "#0D0F12", boxShadow: "0 50px 140px -50px #000", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 11, padding: "18px 26px", borderBottom: `1px solid ${C.border}`, background: C.surface }}>
          {[0, 1, 2].map((i) => <span key={i} style={{ width: 14, height: 14, borderRadius: 14, background: "rgba(255,255,255,0.14)" }} />)}
          <span style={{ marginLeft: "auto", fontFamily: MONO, fontSize: 23, color: C.accent, padding: "6px 18px", borderRadius: 99, border: `1px solid ${C.accentLine}`, background: C.accentSoft }}>local, patched facilitator · testnet</span>
        </div>
        <div style={{ padding: "36px 46px 44px", fontFamily: MONO, fontSize: 32, lineHeight: 1.65, color: C.text, height: 540 }}>
          <div><span style={{ color: C.accent }}>$ </span>{typed}<span style={{ opacity: t < 1.7 ? 1 : 0, color: C.accent }}>▌</span></div>
          {line(1.8, <span style={dim}>agent budget {x402.agentRule.limitXlm} XLM · 1 allowed recipient · 1 XLM already spent</span>)}
          {line(works - 0.7, <><span style={dim}>GET</span> paid API <span style={dim}>→</span> 402 Payment Required <span style={dim}>· {price(first)}</span></>, { marginTop: 24 })}
          {line(works + 0.45, <><Mark ok size={36} /><span style={{ color: C.ok }}>{first.httpStatus.withoutPayment} → {first.httpStatus.withPayment} OK</span><span style={dim}>settled on-chain {first.settlementTx!.slice(0, 8)}…</span></>)}
          {line(beyond - 0.7, <><span style={dim}>GET</span> the same again <span style={dim}>→</span> 402 Payment Required <span style={dim}>· {price(second)}</span></>, { marginTop: 24 })}
          {line(beyond + 0.55, <><Mark ok={false} size={36} /><span style={{ color: C.bad }}>{second.httpStatus.withoutPayment} → {second.httpStatus.withPayment}</span><span style={dim}>vault policy {second.simulation.errorCodes[0]}: spending limit · nothing sent</span></>)}
        </div>
      </div>
    </AbsoluteFill>
  );
};

// 8 ── proof
export const S8 = () => {
  const t = useT();
  const press = said("s8", 9) - 0.1; // "any hash"
  const go = press + 0.55;
  const { row, hash, result } = proofPage;
  const stat = [`${latest.summary.matched}/${latest.summary.steps} verified`, `${latest.summary.expectedRejections} attacks rejected`];
  const open = ramp(t, go, go + 0.9, SMOOTH);
  const cams: Cam[] = [{ t: 0.9, x: 720, y: 440, s: 1.05 }, { t: 2.4, x: 900, y: 610, s: 1.5 }, { t: 3.0, x: 900, y: 610, s: 1.5 }, { t: press - 0.5, x: hash.x - 60, y: row.y + 45, s: 1.75 }, { t: go + 0.8, x: hash.x + 40, y: row.y + 40, s: 2.5 }];
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg }}>
      <Stage src="rec/proof/proof.jpg" width={proofPage.width} height={proofPage.height} cam={camAt(cams, t)}>
        <Focus r={result} from={2.0} to={3.6} pad={8} />
        <Press at={press} r={hash} />
      </Stage>
      {t > go && (
        <AbsoluteFill style={{ clipPath: `inset(${50 * (1 - open)}% ${50 * (1 - open)}% round ${40 * (1 - open)}px)`, opacity: ramp(t, go, go + 0.25) }}>
          <Stage src="rec/proof/expert.jpg" width={1440} height={1100} cam={camAt([{ t: go, x: 600, y: 330, s: 1.12 }, { t: go + 4.5, x: 480, y: 260, s: 1.5 }], t)}>
            <Focus r={{ x: 64, y: 203, w: 124, h: 22 }} from={go + 1.6} to={99} color={C.bad} pad={5} />
          </Stage>
        </AbsoluteFill>
      )}
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 172, display: "flex", justifyContent: "center", gap: 18, opacity: span(t, go + 1.0, 99, 0.4) }}>
        {stat.map((s, i) => (
          <div key={s} style={{ display: "flex", alignItems: "center", gap: 16, padding: "17px 32px", borderRadius: 18, background: C.surface, border: `1.5px solid ${i ? "rgba(251,113,133,0.5)" : "rgba(52,211,153,0.5)"}`, fontFamily: SANS, fontWeight: 600, fontSize: 38, letterSpacing: "-0.015em", color: C.text, boxShadow: "0 24px 70px -20px #000", transform: `translateY(${24 * (1 - ramp(t, go + 1.0 + i * 0.25, go + 1.6 + i * 0.25))}px)` }}>
            <Mark ok={!i} size={34} />{s}
          </div>
        ))}
      </div>
    </AbsoluteFill>
  );
};

// 9 ── end card
export const S9 = () => {
  const t = useT();
  const line = said("s9", 1);
  const up = (a: number) => ({ opacity: ramp(t, a, a + 0.6), transform: `translateY(${18 * (1 - ramp(t, a, a + 0.6, OUT))}px)` });
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, ...center }}>
      <Glow y="38%" o={0.11} />
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", transform: `translateY(-70px) scale(${1 + 0.004 * t})` }}>
        <Logo at={0.1} size={190} />
        <div style={{ marginTop: 14, fontFamily: SANS, fontWeight: 500, fontSize: 34, letterSpacing: "-0.01em", whiteSpace: "nowrap", color: C.text2, ...up(0.8) }}>
          {chapters.map((c, i) => <span key={c}>{i > 0 && <span style={{ color: C.accent }}> · </span>}{c}</span>)}
        </div>
        <div style={{ marginTop: 34 }}><Kinetic text="Give your AI agent a budget, not your keys." at={line} size={66} each={0.05} hot={{ "budget,": C.accent }} /></div>
        <div style={{ display: "flex", gap: 20, marginTop: 46, ...up(line + 0.35) }}>
          <span style={{ fontFamily: SANS, fontWeight: 600, fontSize: 33, color: C.bg, background: C.text, borderRadius: 99, padding: "17px 38px" }}>halyard-stellar.vercel.app</span>
          <span style={{ fontFamily: SANS, fontWeight: 600, fontSize: 33, color: C.text, border: `1.5px solid ${C.borderStrong}`, borderRadius: 99, padding: "17px 38px" }}>github.com/devorun/halyard</span>
        </div>
        <div style={{ marginTop: 40, fontFamily: MONO, fontSize: 23, color: C.text2, ...up(line + 0.55) }}>Testnet only. Not audited. · AI-generated voice-over</div>
      </div>
    </AbsoluteFill>
  );
};

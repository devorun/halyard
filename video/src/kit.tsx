import type { CSSProperties, ReactNode } from "react";
import { AbsoluteFill, Easing, Img, continueRender, delayRender, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import "@fontsource-variable/inter/index.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-500.css";
import panelRun from "./panel-run.json";

/** The site's tokens (app/src/styles/tokens.css). */
export const C = {
  bg: "#0A0B0D", surface: "#111317", surface2: "#16191E", border: "rgba(255,255,255,0.08)", borderStrong: "rgba(255,255,255,0.14)",
  text: "#F5F7F8", text2: "#9AA1AB", soft: "#B4BAC2", accent: "#2DD4BF", accentSoft: "rgba(45,212,191,0.10)", accentLine: "rgba(45,212,191,0.35)",
  ok: "#34D399", okSoft: "rgba(52,211,153,0.10)", bad: "#FB7185", badSoft: "rgba(251,113,133,0.10)", badLine: "rgba(251,113,133,0.35)",
} as const;
export const SANS = '"Inter Variable", sans-serif';
export const MONO = '"JetBrains Mono", monospace';

if (typeof document !== "undefined") {
  const h = delayRender("fonts");
  Promise.all(["400 20px 'Inter Variable'", "600 20px 'Inter Variable'", "400 20px 'JetBrains Mono'", "500 20px 'JetBrains Mono'"].map((f) => document.fonts.load(f))).then(() => continueRender(h));
}

export const SMOOTH = Easing.bezier(0.45, 0, 0.15, 1);
export const OUT = Easing.bezier(0.2, 0.7, 0.2, 1);
/** Eased 0 → 1 between two times in seconds. */
export const ramp = (t: number, a: number, b: number, easing = OUT) =>
  interpolate(t, [a, b], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
/** Visible from a to b, with soft edges. */
export const span = (t: number, a: number, b: number, fade = 0.35) => Math.min(ramp(t, a, a + fade), 1 - ramp(t, b - fade, b));
export const useT = () => useCurrentFrame() / useVideoConfig().fps;

/** Every scene fades and drifts in over the one before it; there are no hard cuts. */
export const OVERLAP = 0.6;
export const SceneBox = ({ children, first, last, bg = C.bg }: { children: ReactNode; first?: boolean; last?: boolean; bg?: string }) => {
  const { fps, durationInFrames } = useVideoConfig();
  const t = useT();
  const d = durationInFrames / fps;
  const a = first ? 1 : ramp(t, 0, OVERLAP, SMOOTH);
  const z = last ? 0 : ramp(t, d - OVERLAP, d, SMOOTH);
  return (
    <AbsoluteFill style={{ opacity: a, backgroundColor: bg, overflow: "hidden" }}>
      <AbsoluteFill style={{ transform: `scale(${1.035 - 0.035 * a + 0.035 * z})` }}>{children}</AbsoluteFill>
    </AbsoluteFill>
  );
};

export type Cam = { t: number; x: number; y: number; s: number };
/** Camera at time t: (x, y) is the page point in the middle of the frame, s the zoom. Moves are eased. */
export const camAt = (keys: Cam[], t: number): Omit<Cam, "t"> => {
  const i = keys.findIndex((k) => k.t > t);
  if (i === 0) return { ...keys[0] };
  if (i === -1) return { ...keys[keys.length - 1] };
  const a = keys[i - 1], b = keys[i], p = ramp(t, a.t, b.t, SMOOTH);
  return { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p, s: a.s * (b.s / a.s) ** p };
};

/** A page (width × height CSS px) under the camera; children sit on the page in page coordinates. */
export const Stage = ({ src, width, height, cam, children, style, shade = 1 }: { src: string; width: number; height: number; cam: Omit<Cam, "t">; shade?: number; children?: ReactNode; style?: CSSProperties }) => {
  const k = (1920 / width) * cam.s;
  const clamp = (v: number, size: number, page: number) => Math.min(0, Math.max(size - page * k, size / 2 - v * k));
  return (
    <AbsoluteFill style={{ overflow: "hidden", backgroundColor: C.bg, ...style }}>
      <div style={{ position: "absolute", width, height, transformOrigin: "0 0", transform: `translate(${clamp(cam.x, 1920, width)}px, ${clamp(cam.y, 1080, height)}px) scale(${k})` }}>
        <Img src={staticFile(src)} style={{ position: "absolute", width, height }} />
        {children}
      </div>
      {/* keeps the captions readable over the page */}
      <AbsoluteFill style={{ opacity: shade, background: "linear-gradient(to top, rgba(10,11,13,0.88) 0, rgba(10,11,13,0.62) 130px, transparent 300px)" }} />
    </AbsoluteFill>
  );
};

export type Rect = { x: number; y: number; w: number; h: number };
/** A press on a button, instead of a cursor. */
export const Press = ({ at, r }: { at: number; r: Rect }) => {
  const t = useT();
  if (t < at - 0.35 || t > at + 0.9) return null;
  const p = ramp(t, at, at + 0.8);
  const near = span(t, at - 0.35, at + 0.35, 0.25);
  return (
    <>
      <div style={{ position: "absolute", left: r.x - 3, top: r.y - 3, width: r.w + 6, height: r.h + 6, borderRadius: 999, boxShadow: `0 0 0 2px ${C.accent}`, opacity: near }} />
      <div style={{ position: "absolute", left: r.x - 3 - 16 * p, top: r.y - 3 - 16 * p, width: r.w + 6 + 32 * p, height: r.h + 6 + 32 * p, borderRadius: 999, border: `2px solid ${C.accent}`, opacity: t < at ? 0 : 0.8 * (1 - p) }} />
    </>
  );
};
/** A thin frame around what the voice talks about. */
export const Focus = ({ r, from, to, color = C.accent, pad = 6, radius = 10 }: { r: Rect; from: number; to: number; color?: string; pad?: number; radius?: number }) => {
  const o = span(useT(), from, to, 0.3);
  const g = pad + 8 * (1 - o);
  return <div style={{ position: "absolute", left: r.x - g, top: r.y - g, width: r.w + 2 * g, height: r.h + 2 * g, borderRadius: radius, border: `1.5px solid ${color}`, boxShadow: `0 0 26px ${color}44`, opacity: o }} />;
};

type ShotName = keyof typeof panelRun.shots;
type Marks = Record<string, Rect | undefined>;
export const shotOf = (name: ShotName) => panelRun.shots[name] as unknown as { frames: number; start: number; end: number; before: Marks; after: Marks };
/** A recorded panel shot: waits, is pressed at `click`, then the time-lapse runs for `play` seconds and holds. */
export const PanelShot = ({ name, click = 1e9, play = 1, cams, children, opacity = 1 }: { name: ShotName; click?: number; play?: number; cams: Cam[]; children?: ReactNode; opacity?: number }) => {
  const t = useT();
  const s = shotOf(name);
  const p = interpolate(t, [click, click + play], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const i = t < click ? 0 : p < 1 ? Math.floor(s.start + (s.end - s.start) * p) : s.frames - 1;
  if (opacity <= 0) return null;
  const cam = camAt(cams, t);
  cam.s *= 1 + 0.0045 * t; // the picture never stands still
  return (
    <AbsoluteFill style={{ opacity }}>
      <Stage src={`rec/panel/${name}/${String(Math.min(i, s.frames - 1)).padStart(4, "0")}.jpg`} width={panelRun.width} height={panelRun.height} cam={cam}>
        {s.before.button && <Press at={click} r={s.before.button} />}
        {children}
      </Stage>
    </AbsoluteFill>
  );
};

/** Small note in the corner. */
export const Note = ({ children, from = 0, to = 1e9, side = "right" }: { children: ReactNode; from?: number; to?: number; side?: "left" | "right" }) => (
  <div style={{ position: "absolute", top: 40, [side]: 48, opacity: span(useT(), from, to), display: "flex", alignItems: "center", gap: 12, padding: "11px 20px", borderRadius: 999, background: "rgba(10,11,13,0.86)", border: `1px solid ${C.borderStrong}`, fontFamily: MONO, fontSize: 21, color: C.soft }}>
    <span style={{ width: 9, height: 9, borderRadius: 9, background: C.accent }} />
    {children}
  </div>
);

export const Glow = ({ x = "50%", y = "40%", color = "45,212,191", o = 0.09 }: { x?: string; y?: string; color?: string; o?: number }) => (
  <AbsoluteFill style={{ background: `radial-gradient(900px 620px at ${x} ${y}, rgba(${color},${o}), transparent 70%)` }} />
);

/** Words rise out of a mask, one after the other. */
export const Kinetic = ({ text, at, out = 1e9, size = 120, hot = {}, each = 0.09 }: { text: string; at: number; out?: number; size?: number; hot?: Record<string, string>; each?: number }) => {
  const t = useT();
  const z = ramp(t, out, out + 0.45, SMOOTH);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", columnGap: size * 0.26, fontFamily: SANS, fontWeight: 600, fontSize: size, letterSpacing: "-0.03em", lineHeight: 1.12, color: C.text, opacity: 1 - z, transform: `translateY(${-60 * z}px)` }}>
      {text.split(" ").map((w, i) => {
        const p = ramp(t, at + i * each, at + i * each + 0.65);
        return (
          <span key={i} style={{ overflow: "hidden", display: "inline-block", padding: "0.06em 0.05em 0.16em", margin: "0 -0.05em" }}>
            <span style={{ display: "inline-block", transform: `translateY(${115 * (1 - p)}%)`, color: hot[w] ?? "inherit" }}>{w}</span>
          </span>
        );
      })}
    </div>
  );
};

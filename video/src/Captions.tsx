import { AbsoluteFill } from "remotion";
import { C, SANS, ramp, useT } from "./kit";
import { cues } from "./timeline";

const HOT = /^(budget|keys?|leaks|quantum-vulnerable|post-quantum|ml-dsa|limit|recipients?|on-chain|rejected|drain|revokes|x402|real|yourself|2030|halyard|no|rob)$/;
const bare = (w: string) => w.toLowerCase().replace(/[^a-z0-9-]/g, "").replace(/-$/, "");

/** Word-synchronised captions: a short phrase at a time; words light up as they are spoken. */
export const Captions = () => {
  const t = useT();
  const cue = cues.find((c) => t >= c.from && t < c.to);
  if (!cue) return null;
  const o = Math.min(ramp(t, cue.from, cue.from + 0.14), 1 - ramp(t, cue.to - 0.12, cue.to));
  return (
    <AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "center", paddingBottom: 54 }}>
      <div style={{ opacity: o, maxWidth: 1500, padding: "14px 30px 17px", borderRadius: 18, background: "rgba(27,31,37,0.95)", border: "1px solid rgba(255,255,255,0.17)", boxShadow: "0 14px 44px rgba(0,0,0,0.65)", fontFamily: SANS, fontWeight: 600, fontSize: 44, letterSpacing: "-0.012em", lineHeight: 1.25, textAlign: "center", whiteSpace: "nowrap" }}>
        {cue.words.map((w, i) => {
          const said = ramp(t, w.at - 0.04, w.at + 0.08);
          return (
            <span key={i} style={{ color: HOT.test(bare(w.w)) ? C.accent : C.text, opacity: 0.38 + 0.62 * said }}>
              {i ? " " : ""}
              {w.w}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

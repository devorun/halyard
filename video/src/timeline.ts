// The edit follows the voice: scene lengths, captions and the cues inside the scenes all come from the word times in
// voice.json (made by tts/align.py).
import voice from "./voice.json";

export const FPS = 60;
export const OVERLAP_S = 0.6;

type Plan = {
  id: string;
  /** Shortest length of the scene, silence before the first word and after the last one (seconds). */
  min: number;
  lead: number;
  tail: number;
  /** Extra silence before these words (index → seconds), so that the picture can show what was just said. */
  pause?: Record<number, number>;
  /** A silent chapter title instead of a spoken scene. */
  title?: string;
};
const PLAN: Plan[] = [
  { id: "s0", min: 14, lead: 0.4, tail: 2.9, pause: { 7: 0.9, 17: 1.1 } },
  { id: "s1", min: 9.5, lead: 0.9, tail: 1.1 },
  { id: "s2", min: 14, lead: 0.7, tail: 2.2, pause: { 10: 0.9 } },
  { id: "s3", min: 8.6, lead: 3.1, tail: 1.6 },
  { id: "c1", title: "Protect ownership", min: 2.3, lead: 0, tail: 0 },
  { id: "s4", min: 16, lead: 4.6, tail: 4.0, pause: { 8: 0.4 } },
  { id: "c2", title: "Constrain autonomy", min: 2.3, lead: 0, tail: 0 },
  { id: "s5", min: 15.5, lead: 1.5, tail: 3.0, pause: { 8: 0.4, 19: 1.4 } },
  { id: "s6", min: 23, lead: 0.9, tail: 2.6, pause: { 6: 2.3, 10: 2.5, 13: 2.5 } },
  { id: "s7", min: 11, lead: 1.0, tail: 4.2, pause: { 9: 0.7 } },
  { id: "s7b", min: 12, lead: 1.0, tail: 2.0, pause: { 7: 0.6, 12: 0.8 } },
  { id: "c3", title: "Verify everything", min: 2.3, lead: 0, tail: 0 },
  { id: "s8", min: 13, lead: 1.4, tail: 4.2, pause: { 7: 1.6 } },
  { id: "s9", min: 5.1, lead: 0.5, tail: 0.5 },
];

export type Word = { w: string; at: number; end: number };
export type Segment = { file: string; at: number; from: number; to: number };
export type Scene = { id: string; start: number; length: number; words: Word[]; title?: string };

export const chapters = PLAN.flatMap((p) => (p.title ? [p.title] : []));
export const scenes: Scene[] = [];
export const segments: Segment[] = [];
let cursor = 0;
for (const p of PLAN) {
  if (p.title) {
    scenes.push({ id: p.id, start: cursor, length: p.min, words: [], title: p.title });
    cursor += p.min - OVERLAP_S;
    continue;
  }
  const v = voice.find((x) => x.id === p.id);
  if (!v) throw new Error(`no voice for ${p.id}`);
  const words: Word[] = [];
  let shift = p.lead - Math.max(0, v.words[0].s - 0.05);
  let from = 0;
  v.words.forEach((w, i) => {
    const pause = p.pause?.[i];
    if (pause && i > 0) {
      const cut = (v.words[i - 1].e + w.s) / 2;
      segments.push({ file: `audio/vo/${p.id}.wav`, at: cursor + from + shift, from, to: cut });
      from = cut;
      shift += pause;
    }
    words.push({ w: w.w, at: w.s + shift, end: w.e + shift });
  });
  segments.push({ file: `audio/vo/${p.id}.wav`, at: cursor + from + shift, from, to: v.duration });
  const length = Math.max(p.min, words[words.length - 1].end + p.tail);
  scenes.push({ id: p.id, start: cursor, length, words });
  cursor += length - OVERLAP_S;
}
export const total = cursor + OVERLAP_S;
export const scene = (id: string) => scenes.find((s) => s.id === id)!;
/** When word i of a scene is spoken, in scene time. */
export const said = (id: string, i: number) => scene(id).words[i].at;

/** Caption phrases in video time: split at punctuation and pauses, long phrases into parts of about equal length. */
export const cues: { from: number; to: number; words: Word[] }[] = [];
for (const s of scenes) {
  let group: Word[] = [], cuts = 0;
  const size = (ws: Word[]) => ws.reduce((n, x) => n + x.w.length + 1, 0);
  const flush = () => {
    const all = size(group), parts = Math.ceil(all / 40);
    let part: Word[] = [], used = 0;
    group.forEach((w, i) => {
      part.push(w);
      used += w.w.length + 1;
      const target = (all * (cuts + 1)) / parts;
      if (i === group.length - 1 || (cuts + 1 < parts && used + group[i + 1].w.length / 2 >= target)) {
        cues.push({ from: part[0].at - 0.12, to: part[part.length - 1].end + 0.35, words: part });
        part = [];
        cuts++;
      }
    });
    group = [];
    cuts = 0;
  };
  s.words.forEach((w, i) => {
    const word = { w: w.w, at: w.at + s.start, end: w.end + s.start };
    group.push(word);
    const next = s.words[i + 1];
    if (!next || /[.:;]$/.test(w.w) || next.at - w.end > 0.6 || (/[,—]$/.test(w.w) && size(group) > 18)) flush();
  });
  flush();
}
cues.forEach((c, i) => {
  const next = cues[i + 1];
  if (next && c.to > next.from) c.to = next.from;
});
/** 1 while the voice speaks, 0 in the pauses (for the music). */
export const speaking = (t: number) => segments.reduce((m, g) => {
  const a = g.at, b = g.at + (g.to - g.from);
  return Math.max(m, Math.min(1, Math.max(0, (t - a + 0.35) / 0.35)) * Math.min(1, Math.max(0, (b + 0.7 - t) / 0.7)));
}, 0);

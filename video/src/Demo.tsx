import { Audio } from "@remotion/media";
import { AbsoluteFill, Sequence, staticFile } from "remotion";
import { Captions } from "./Captions";
import { SceneBox } from "./kit";
import { Chapter, S0, S1, S2, S3, S4, S5, S6, S7, S7b, S8, S9 } from "./scenes";
import { FPS, scenes, segments, speaking } from "./timeline";

const VIEW: Record<string, () => React.JSX.Element> = { s0: S0, s1: S1, s2: S2, s3: S3, s4: S4, s5: S5, s6: S6, s7: S7, s7b: S7b, s8: S8, s9: S9 };
const f = (s: number) => Math.round(s * FPS);

export const Demo = () => (
  <AbsoluteFill style={{ backgroundColor: "#000" }}>
    {scenes.map((s, i) => {
      const View = VIEW[s.id];
      return (
        <Sequence key={s.id} name={s.id} from={f(s.start)} durationInFrames={f(s.length)}>
          <SceneBox first={i === 0} last={i === scenes.length - 1}>{s.title ? <Chapter title={s.title} /> : <View />}</SceneBox>
        </Sequence>
      );
    })}
    <Captions />
    <Audio src={staticFile("audio/music.wav")} volume={(frame) => 0.62 - 0.4 * speaking(frame / FPS)} />
    {segments.map((g) => (
      <Sequence key={`${g.file}${g.from}`} from={f(g.at)} durationInFrames={Math.max(1, f(g.to - g.from))} name={g.file}>
        <Audio src={staticFile(g.file)} trimBefore={f(g.from)} />
      </Sequence>
    ))}
  </AbsoluteFill>
);

import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from "remotion";
import { Footage } from "./Footage";

/** Stage 2: the live hero and one slow zoom into the headline. */
export const RecordingTest = () => {
  const frame = useCurrentFrame();
  const ease = { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.bezier(0.45, 0, 0.15, 1) } as const;
  const t = interpolate(frame, [50, 250], [0, 1], ease);
  return (
    <AbsoluteFill style={{ backgroundColor: "#0A0B0D" }}>
      <AbsoluteFill style={{ opacity: interpolate(frame, [0, 30], [0, 1], ease) }}>
        <Footage dir="hero" frames={300} camera={{ x: 960 - 300 * t, y: 540 - 190 * t, scale: 1.85 ** t }} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

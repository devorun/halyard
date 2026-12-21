import { AbsoluteFill, Img, staticFile, useCurrentFrame } from "remotion";

export type Camera = { x: number; y: number; scale: number };

/**
 * A frame-exact recording (capture/), 3840 × 2160 images shown at 1920 × 1080, so a zoom up to 2× stays sharp.
 * The camera looks at the page point (x, y), in CSS pixels, and never leaves the page.
 */
export const Footage = ({ dir, frames, camera }: { dir: string; frames: number; camera: Camera }) => {
  const i = Math.min(useCurrentFrame(), frames - 1);
  const { scale } = camera;
  const clamp = (v: number, size: number) => Math.min(0, Math.max(size - size * scale, size / 2 - v * scale));
  return (
    <AbsoluteFill style={{ backgroundColor: "#0A0B0D", overflow: "hidden" }}>
      <Img
        src={staticFile(`rec/${dir}/${String(i).padStart(5, "0")}.jpg`)}
        style={{
          position: "absolute",
          width: 1920,
          height: 1080,
          transformOrigin: "0 0",
          transform: `translate(${clamp(camera.x, 1920)}px, ${clamp(camera.y, 1080)}px) scale(${scale})`,
        }}
      />
    </AbsoluteFill>
  );
};

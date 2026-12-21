import { Composition } from "remotion";
import { RecordingTest } from "./RecordingTest";

export const FPS = 60;

export const Root = () => (
  <Composition id="RecordingTest" component={RecordingTest} durationInFrames={5 * FPS} fps={FPS} width={1920} height={1080} />
);

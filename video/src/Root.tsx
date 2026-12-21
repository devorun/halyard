import { Composition } from "remotion";
import { Demo } from "./Demo";
import { FPS, total } from "./timeline";

export const Root = () => <Composition id="Demo" component={Demo} durationInFrames={Math.round(total * FPS)} fps={FPS} width={1920} height={1080} />;

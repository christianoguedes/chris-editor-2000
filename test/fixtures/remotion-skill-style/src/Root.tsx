import { Composition } from "remotion";
import { LowerThird } from "./LowerThird";
export const Root: React.FC = () => (
  <Composition id="LowerThird" component={LowerThird} durationInFrames={90} fps={30} width={1080} height={1920} defaultProps={{ name: "Ana Souza" }} />
);

import { Composition } from "remotion";
import { Tarja } from "./Tarja";

export const Root: React.FC = () => (
  <>
    <Composition id="Tarja" component={Tarja} defaultProps={{ nome: "Ana Souza", cor: "#e85d04" }} durationInFrames={45} fps={30} width={360} height={640} />
    <Composition id="Outra" component={Tarja} defaultProps={{ nome: "Outra", cor: "#0077b6" }} durationInFrames={30} fps={30} width={200} height={200} />
  </>
);

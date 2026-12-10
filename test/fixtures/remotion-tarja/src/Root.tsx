import { Composition } from "remotion";
import { z } from "zod";
import { zColor } from "@remotion/zod-types";
import { Tarja } from "./Tarja";

/** The props of "Card": a zod schema, shown as fields in the editor. */
export const cardSchema = z.object({
  nome: z.string().max(40).describe("Nome na tarja"),
  cor: zColor(),
  destaque: z.boolean(),
  tamanho: z.number().min(10).max(60),
  estilo: z.enum(["claro", "escuro"]),
  lista: z.array(z.string()),
});

export const Root: React.FC = () => (
  <>
    <Composition id="Tarja" component={Tarja} defaultProps={{ nome: "Ana Souza", cor: "#e85d04" }} durationInFrames={45} fps={30} width={360} height={640} />
    <Composition id="Outra" component={Tarja} defaultProps={{ nome: "Outra", cor: "#0077b6" }} durationInFrames={30} fps={30} width={200} height={200} />
    <Composition id="Card" component={Tarja} schema={cardSchema} defaultProps={{ nome: "Card", cor: "#2a9d8f", destaque: false, tamanho: 28, estilo: "claro" as const, lista: [] }} durationInFrames={30} fps={30} width={360} height={640} />
  </>
);

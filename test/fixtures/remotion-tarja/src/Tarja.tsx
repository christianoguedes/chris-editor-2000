import { AbsoluteFill, Audio, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";

/** A lower third: a box that slides in over 15 frames, with a beep at frame 10. */
export const Tarja: React.FC<{ nome: string; cor: string }> = ({ nome, cor }) => {
  const frame = useCurrentFrame();
  const x = interpolate(frame, [0, 15], [-360, 0], { extrapolateRight: "clamp" });
  return (
    <AbsoluteFill>
      <div style={{ position: "absolute", left: 20, top: 480, width: 320, height: 100, background: cor, translate: `${x}px 0px`, color: "white", font: "bold 28px sans-serif", display: "flex", alignItems: "center", paddingLeft: 16 }}>
        {nome}
      </div>
      <Sequence from={10} name="Som">
        <Audio src={staticFile("bip.mp3")} volume={0.5} />
      </Sequence>
    </AbsoluteFill>
  );
};

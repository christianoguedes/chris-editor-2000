import { AbsoluteFill, Easing, Interactive, Sequence, interpolate, useCurrentFrame, useVideoConfig } from "remotion";

export const LowerThird: React.FC<{ name: string }> = ({ name }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  return (
    <AbsoluteFill>
      <Sequence name="Bar" from={0} durationInFrames={90}>
        <Interactive.Div
          name="Name card"
          style={{
            position: "absolute",
            left: 60,
            top: 1500,
            padding: 24,
            backgroundColor: "#0D2428",
            color: "white",
            fontSize: 64,
            translate: interpolate(frame, [0, 0.5 * fps], ["-600px 0px", "0px 0px"], { easing: Easing.spring({ damping: 200 }), extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
            opacity: interpolate(frame, [durationInFrames - 15, durationInFrames], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
          }}
        >
          {name}
        </Interactive.Div>
        <Interactive.Div name="Role" style={{ position: "absolute", left: 60, top: 1610, color: "#FC831E", fontSize: 40, scale: interpolate(frame, [10, 25], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) }}>
          Reitora
        </Interactive.Div>
      </Sequence>
    </AbsoluteFill>
  );
};

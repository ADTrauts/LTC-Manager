import { Scene } from "../dashboard/clock-pair/scene";

const illustrations = {
  breakfast: { variant: 0, tone: "#e38324", pale: "#fff5e7" },
  lunch: { variant: 1, tone: "#3786d3", pale: "#edf6ff" },
  dinner: { variant: 2, tone: "#8663ce", pale: "#f4f0ff" },
} as const;

export function CalendarArtwork({ kind }: { kind: keyof typeof illustrations }) {
  const { variant, tone, pale } = illustrations[kind];
  const style = {
    position: "absolute",
    inset: 0,
    pointerEvents: "none",
    "--tone": tone,
    "--pale": pale,
  } as const;
  return (
    <span aria-hidden="true" style={style}>
      <Scene variant={variant} />
    </span>
  );
}

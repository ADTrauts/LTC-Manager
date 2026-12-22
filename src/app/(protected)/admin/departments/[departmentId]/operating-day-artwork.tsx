import type { CSSProperties } from "react";

export type DayTone = "breakfast" | "lunch" | "dinner" | "overnight" | "other";

export const DAY_TONES: Record<
  DayTone,
  { tone: string; deep: string; high: string; pale: string; wash: string; edge: string; bar: string; hover: string }
> = {
  breakfast: {
    tone: "#e38324",
    deep: "#813f0c",
    high: "#975017",
    pale: "#fff5e7",
    wash: "#fffaf3",
    edge: "#f1d1a4",
    bar: "#ffedcf",
    hover: "#ffe2b3",
  },
  lunch: {
    tone: "#3786d3",
    deep: "#184d80",
    high: "#225f97",
    pale: "#edf6ff",
    wash: "#f5faff",
    edge: "#bdd8f2",
    bar: "#deeeff",
    hover: "#cfe6fc",
  },
  dinner: {
    tone: "#8663ce",
    deep: "#4d3488",
    high: "#6044a1",
    pale: "#f4f0ff",
    wash: "#faf8ff",
    edge: "#d7cbf3",
    bar: "#eae3ff",
    hover: "#ddd3fc",
  },
  overnight: {
    tone: "#4d5d8a",
    deep: "#243152",
    high: "#314066",
    pale: "#eef1f8",
    wash: "#f6f8fc",
    edge: "#c5cde0",
    bar: "#dde3f0",
    hover: "#cfd7ea",
  },
  other: {
    tone: "#1b9682",
    deep: "#145e52",
    high: "#176d61",
    pale: "#e9f8f4",
    wash: "#f4fcfa",
    edge: "#afdfd4",
    bar: "#d6f2ec",
    hover: "#c6ebe2",
  },
};

export function toneFromLabel(label: string, mealType?: string | null): DayTone {
  const meal = (mealType ?? "").toUpperCase();
  if (meal === "BREAKFAST" || /breakfast/i.test(label)) return "breakfast";
  if (meal === "LUNCH" || /lunch/i.test(label)) return "lunch";
  if (meal === "DINNER" || /dinner/i.test(label)) return "dinner";
  if (/overnight|night/i.test(label)) return "overnight";
  return "other";
}

export function toneStyle(tone: DayTone): CSSProperties {
  const colors = DAY_TONES[tone];
  return {
    ["--tone" as string]: colors.tone,
    ["--deep" as string]: colors.deep,
    ["--high" as string]: colors.high,
    ["--pale" as string]: colors.pale,
    ["--wash" as string]: colors.wash,
    ["--edge" as string]: colors.edge,
    ["--bar" as string]: colors.bar,
    ["--hover" as string]: colors.hover,
  };
}

function Icon({ d, className }: { d: string; className?: string }) {
  return (
    <svg className={className ?? "od-ico"} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

export function GripIcon() {
  return (
    <svg className="od-ico" viewBox="0 0 24 24" aria-hidden>
      {[5, 12, 19].flatMap((y) =>
        [9, 15].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.75" fill="currentColor" />),
      )}
    </svg>
  );
}

export function PencilIcon() {
  return <Icon d="M14.5 5.5L18.5 9.5M4 16L16.5 3.5Q18.5 1.5 20.5 3.5Q22.5 5.5 20.5 7.5L8 20L3 21Z" />;
}

export function ClockIcon() {
  return <Icon d="M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12M12 6V12L16 14" />;
}

export function CycleIcon() {
  return <Icon d="M5 4H19Q21 4 21 6V18Q21 20 19 20H5Q3 20 3 18V6Q3 4 5 4M8 4V20" />;
}

export function PhaseIcon() {
  return <Icon d="M4 3V16Q4 18 6 18H10M4 7H10M11 4H21V10H11ZM11 15H21V21H11Z" />;
}

export function DiamondIcon() {
  return <Icon d="M11 3Q12 2 13 3L21 11Q22 12 21 13L13 21Q12 22 11 21L3 13Q2 12 3 11Z" />;
}

export function TimelineIcon() {
  return <Icon d="M4 4V20M8 5H19V9H8Z M8 14H15V18H8Z" />;
}

export function ListIcon() {
  return <Icon d="M3 5H4M8 5H21M3 12H4M8 12H21M3 19H4M8 19H21" />;
}

export function PeriodGlyph({ tone }: { tone: DayTone }) {
  if (tone === "breakfast") {
    return <Icon className="od-period-ico" d="M2 17H22M5 21H19M7 17A5 5 0 0 1 17 17M2 12L3.5 12.6M22 12L20.5 12.6M5.5 7.5L7 9M18.5 7.5L17 9M12 3V7" />;
  }
  if (tone === "lunch") {
    return <Icon className="od-period-ico" d="M12 2V4M12 20V22M2 12H4M20 12H22M4.9 4.9L6.3 6.3M17.7 17.7L19.1 19.1M4.9 19.1L6.3 17.7M17.7 6.3L19.1 4.9M17 12A5 5 0 1 1 7 12A5 5 0 1 1 17 12" />;
  }
  if (tone === "dinner" || tone === "overnight") {
    return <Icon className="od-period-ico" d="M20.8 14.2A9 9 0 1 1 9.8 3.2A8.2 8.2 0 0 0 20.8 14.2Z M17 3V9M14 6H20" />;
  }
  return <Icon className="od-period-ico" d="M2 7L12 2L22 7L12 12ZM2 12L12 17L22 12M2 17L12 22L22 17" />;
}

export function CycleScene({ tone }: { tone: DayTone }) {
  const night = tone === "dinner" || tone === "overnight";
  return (
    <svg aria-hidden className="od-scene" viewBox="0 0 320 160" preserveAspectRatio="none" color="var(--tone)" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4" fill="none">
      <g opacity=".52">
        {night ? (
          <>
            {[[28, 33], [80, 64], [167, 19], [297, 63], [258, 31], [218, 86], [100, 21], [137, 52], [315, 24]].map(([x, y], i) => (
              <path key={`${x}-${y}`} d="M-3 0H3M0 -3V3" transform={`translate(${x} ${y}) scale(${i % 2 ? 0.7 : 1.3})`} />
            ))}
            <path d="M221 35a24 24 0 1 0 25 30a23 23 0 0 1-25-30" fill="currentColor" fillOpacity=".32" />
          </>
        ) : (
          <>
            <path transform="translate(20 68) scale(.86)" d="M0 0h10a10 10 0 0 1 12-9a16 16 0 0 1 30 2a10 10 0 0 1 13 7h9m-63 6h27m8 0h8" />
            <path transform="translate(223 85) scale(.6)" d="M0 0h10a10 10 0 0 1 12-9a16 16 0 0 1 30 2a10 10 0 0 1 13 7h9m-63 6h27m8 0h8" />
            <path transform="translate(268 52) scale(.85)" d="M0 0h10a10 10 0 0 1 12-9a16 16 0 0 1 30 2a10 10 0 0 1 13 7h9m-63 6h27m8 0h8" />
          </>
        )}
        {tone === "breakfast"
          ? (
            <>
              {Array.from({ length: 11 }, (_, i) => (
                <path key={i} d={`M161 53v-${i % 2 ? 6 : 11}`} transform={`rotate(${(i - 5) * 15} 161 98)`} />
              ))}
              <circle cx="161" cy="98" r="36" fill="#ffbe54" stroke="#ec8b20" />
            </>
          )
          : null}
        {tone === "lunch" ? (
          <>
            <circle cx="200" cy="55" r="20" fill="white" />
            <path transform="translate(131 72) scale(.9)" d="M0 0h10a10 10 0 0 1 12-9a16 16 0 0 1 30 2a10 10 0 0 1 13 7h9m-63 6h27m8 0h8" />
          </>
        ) : null}
      </g>
      <path d="M-2 84Q27 77 82 102T185 95Q230 69 295 92L323 108V164H-2Z" fill="var(--pale)" stroke="none" />
      <path d="M-2 84Q27 77 82 102T185 95Q230 69 295 92L323 108V164H-2Z" fill="currentColor" fillOpacity=".065" strokeOpacity=".31" />
      <path d="M-2 118Q68 82 152 120T322 95V164H-2Z" fill="currentColor" fillOpacity=".08" strokeOpacity=".27" />
      <g opacity=".29">
        {[19, 30, 39, 253, 269, 293].map((x, i) => (
          <path
            key={x}
            d={`M${x} ${i < 3 ? 124 : 115}q-${8 + (i % 2) * 4} -8 0 -${24 + 8 * (i % 3)}q${8 + (i % 2) * 4} ${16 + 8 * (i % 3)} 0 ${24 + 8 * (i % 3)}`}
            fill="currentColor"
          />
        ))}
      </g>
      <path d="M-3 111Q53 113 131 134T322 108V165H-3Z" fill="currentColor" fillOpacity=".11" strokeOpacity=".41" />
      <path d="M-3 152Q64 122 173 144T323 136M-2 157Q65 128 169 149M-2 163Q64 135 166 154" strokeOpacity=".3" />
      <path d="M98 162Q197 128 239 135Q295 141 323 117V165Z" fill="currentColor" fillOpacity=".14" strokeOpacity=".32" />
    </svg>
  );
}

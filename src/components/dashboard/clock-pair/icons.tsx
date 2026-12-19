import type { ClockIconName } from "@/lib/dashboard/clock-overview";

const PATHS: Record<ClockIconName, string> = {
  sunrise: "M2 17H22M5 21H19M7 17A5 5 0 0 1 17 17M2 12L3.5 12.6M22 12L20.5 12.6M5.5 7.5L7 9M18.5 7.5L17 9M12 3V7",
  sun: "M12 2V4M12 20V22M2 12H4M20 12H22M4.9 4.9L6.3 6.3M17.7 17.7L19.1 19.1M4.9 19.1L6.3 17.7M17.7 6.3L19.1 4.9M17 12A5 5 0 1 1 7 12A5 5 0 1 1 17 12",
  moon: "M20.8 14.2A9 9 0 1 1 9.8 3.2A8.2 8.2 0 0 0 20.8 14.2Z M17 3V9M14 6H20",
  layers: "M2 7L12 2L22 7L12 12ZM2 12L12 17L22 12M2 17L12 22L22 17",
  check: "M4 12L10 18L20 6",
  tick: "M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0M7.5 12.5l3 3 6-7",
  alert: "M10.2 4a2 2 0 0 1 3.6 0l8.1 14a2 2 0 0 1-1.8 3H3.9a2 2 0 0 1-1.8-3ZM12 9V13M12 17h.04",
  help: "M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12M9 9a3 3 0 1 1 5 2.2Q12 12.5 12 14M12 17H12.1",
  clock: "M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12M12 6V12L16 14",
  target: "M20 12A8 8 0 1 1 4 12A8 8 0 1 1 20 12M12 1V5M12 19V23M1 12H5M19 12H23M14.5 12a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0",
  active: "M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0M16.5 12a4.5 4.5 0 1 1-9 0a4.5 4.5 0 1 1 9 0",
  building: "M4 21V5Q4 3 6 3H14Q16 3 16 5V21M2 21H22M16 9H20V21M8 7H9M12 7H13M8 11H9M12 11H13M8 15H9M12 15H13M8 21V18H12V21",
  expand: "M4 9V4H9M15 4H20V9M4 15V20H9M15 20H20V15",
  right: "M9 6L15 12L9 18",
  food: "M4 3v5q0 4 3 4t3-4V3M7 3v18M19 3q-5 2-5 10h5M19 3v18",
  users: "M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2 M12.5 7a4 4 0 1 1-8 0a4 4 0 1 1 8 0 M17 4a4 4 0 0 1 0 7M18 15q4 1 4 6",
  clipboard: "M9 5H6a2 2 0 0 0-2 2V19Q4 21 6 21H18Q20 21 20 19V7Q20 5 18 5H15M9 3H15V7H9ZM8 12H16M8 16H13",
  maintenance: "M14 3a5.5 5.5 0 0 0-6 7L3 16a3 3 0 0 0 4 4l6-6a6 6 0 0 0 8-7l-4 4-4-4 4-4z",
  info: "M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0M12 11V17M12 7H12.1",
  x: "M6 6L18 18M6 18L18 6",
};

export function Ico({ name }: { name: ClockIconName }) {
  return (
    <svg className="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

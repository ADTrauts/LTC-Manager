import type { RoomStatusReason } from "@/lib/explanations/room-status";

/** The answer belongs to the displayed snapshot. Opening it does not issue a request. */
export function RoomStatusReasonPanel({
  source, roomName, answer,
}: {
  source: "Timeline" | "Locations";
  roomName: string;
  answer: RoomStatusReason;
}) {
  return (
    <details
      key={JSON.stringify([answer.observedMs, answer.reasons])}
      className="group min-w-0 shrink-0 text-sm print:hidden"
      data-testid="room-status-reason"
    >
      <summary className="min-h-11 cursor-pointer rounded-md py-3 font-medium text-teal-800 underline decoration-teal-300 underline-offset-4 hover:decoration-teal-800 focus-visible:outline-2 focus-visible:outline-teal-700">
        {source === "Timeline" ? "Why this status?" : "Why is this room at risk?"}
        <span className="sr-only"> {roomName}</span>
      </summary>
      <div className="mb-3 space-y-2 rounded-lg border border-teal-100 bg-teal-50/50 p-3 leading-relaxed text-slate-800">
        {answer.reasons.map(reason => <p key={reason}>{reason}</p>)}
        <p className="text-xs text-slate-600">{source} as of {answer.asOf}</p>
      </div>
    </details>
  );
}

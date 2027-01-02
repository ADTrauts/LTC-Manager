"use client";

import { ChevronRight, Copy, History, Users, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { COMPOSER_CSS } from "./calendar-composer-css";

const choices = {
  meeting: ["Meeting", "Invite people and set an agenda."],
  event: ["Event", "Plan a gathering or special occasion."],
  request: ["Service request", "Ask another team for help by a deadline."],
  reminder: ["Reminder", "Set a time for a personal or team reminder."],
} as const;

type Kind = keyof typeof choices;

/** Local, editable display values. Department names convey no authority. */
export type CalendarDraft = {
  kind: Kind;
  title: string;
  date: string;
  start: string;
  end?: string;
  location?: string;
  guests?: number;
  note?: string;
  support?: boolean;
  templateId?: string;
  organizer?: string;
  recipient?: string;
  instructions?: string;
  deliveryTime?: string;
  attendees?: string;
  repeat?: "once" | "weekly" | "daily" | "biweekly";
  visibility?: "personal" | "team";
};

export type CalendarTemplate = {
  id: string;
  name: string;
  description: string;
  art?: "dessert";
  values: CalendarDraft;
};

type Props = {
  date: string;
  context?: { department: string; today: string; editing?: CalendarDraft };
  templates: readonly CalendarTemplate[];
  onClose: () => void;
  onContinue: (draft: CalendarDraft) => void;
};

function DraftForm({ values, template, onContinue, formId, context }: {
  context?: Props["context"];
  values: CalendarDraft;
  template?: CalendarTemplate;
  onContinue: Props["onContinue"];
  formId: string;
}) {
  const { kind } = values;
  const request = kind === "request";
  const reminder = kind === "reminder";
  const timed = !request && !reminder;
  const [support, setSupport] = useState(request || (timed && Boolean(values.support)));
  const [repeat, setRepeat] = useState(values.repeat ?? "once");
  const [error, setError] = useState<{ field: string; message: string } | null>(null);
  const helpId = formId + "-error";
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!error) return;
    const field = form.current?.elements.namedItem(error.field);
    if (field instanceof HTMLElement) {
      field.focus({ preventScroll: true });
      field.scrollIntoView({ block: "center", behavior: "instant" });
    }
  }, [error]);

  const invalid = (field: string) => error?.field === field
    ? { "aria-invalid": true, "aria-describedby": helpId } : {};
  const feedback = (...fields: string[]) => error && fields.includes(error.field)
    ? <div role="alert" id={helpId}>{error.message}</div> : null;
  const title = { event: "Event name", meeting: "Meeting name", request: "Request title", reminder: "Remind me to" }[kind];

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    const date = text("date");
    const start = text("start");
    const fail = (field: string, message: string) => setError({ field, message });
    if (!text("title")) return fail("title", "Enter a title.");
    if (timed && text("end") <= start) return fail("end", "Choose an end time after the start on this date.");
    if (!reminder && !text("location")) return fail("location", "Enter a location.");
    if (support) {
      if (!text("organizer")) return fail("organizer", "Enter the requesting department.");
      if (!text("recipient")) return fail("recipient", "Enter a department to help.");
      if (text("recipient").toLowerCase() === text("organizer").toLowerCase()) {
        return fail("recipient", "Choose a different department to help.");
      }
      if (timed && text("deliveryTime") > start) {
        return fail("deliveryTime", "Choose a deadline at or before the start.");
      }
      if (!text("instructions")) return fail("instructions", "Describe the support you need.");
    }
    // Only copy active inputs. A reused template must never carry a prior response.
    const draft: CalendarDraft = { kind, date, start, title: text("title"), support };
    if (template) draft.templateId = template.id;
    if (text("location")) draft.location = text("location");
    if (text("note")) draft.note = text("note");
    if (timed) draft.end = text("end");
    if (text("organizer")) draft.organizer = text("organizer");
    if (kind === "event" && text("guests")) draft.guests = Number(text("guests"));
    if (kind === "meeting") {
      draft.attendees = text("attendees");
      draft.repeat = support ? "once" : text("repeat") as CalendarDraft["repeat"];
    }
    if (reminder) draft.visibility = text("visibility") === "team" ? "team" : "personal";
    if (support) {
      draft.recipient = text("recipient");
      draft.instructions = text("instructions");
      if (timed) draft.deliveryTime = text("deliveryTime");
    }
    setError(null);
    onContinue(draft);
  }

  return (
    <form ref={form} id={formId} onSubmit={review} onInput={event => {
      const name = (event.target as HTMLInputElement).name;
      if (error && (error.field === name || (name === "start" && ["end", "deliveryTime"].includes(error.field))
        || (name === "organizer" && error.field === "recipient"))) setError(null);
    }}>
      {template && (
        <div className="cc-source">
          <Copy aria-hidden size={21} />
          <span><b>{template.name}</b><small>Editing a copy · The saved template won’t change.</small></span>
        </div>
      )}
      <label>{title}<input name="title" {...invalid("title")} defaultValue={values.title} maxLength={90} required /></label>
      {feedback("title")}
      <div className={timed ? "cc-when" : "cc-two"}>
        <label>{request ? "Due date" : "Date"}<input name="date" type="date" min={context?.today ?? "1000-01-01"} max="9999-12-31" defaultValue={values.date} required /></label>
        <label>{request ? "Needed by" : reminder ? "Time" : "Starts"}<input name="start" type="time" defaultValue={values.start} required /></label>
        {timed && <label>Ends<input type="time" name="end" {...invalid("end")} defaultValue={values.end} required /></label>}
      </div>
      {feedback("end")}
      <div className={request ? "" : "cc-two"}>
        <label>{reminder ? "Location (optional)" : "Location"}
          <input name="location" {...invalid("location")} defaultValue={values.location} maxLength={100} required={!reminder} />
        </label>
        {kind === "meeting" && (
          <label>Repeat
            <select name="repeat" disabled={support} value={support ? "once" : repeat}
              onChange={e => setRepeat(e.target.value as NonNullable<CalendarDraft["repeat"]>)}>
              <option value="once">Does not repeat</option>
              <option value="weekly">Weekly · 4 meetings</option>
              <option value="daily">Daily · 5 meetings</option>
              <option value="biweekly">Every 2 weeks · 4 meetings</option>
            </select>
          </label>
        )}
        {kind === "event" && (
          <label>Expected guests (optional)<input name="guests" type="number" min={1} step={1} max={5000} defaultValue={values.guests} /></label>
        )}
        {reminder && (
          <label>Visible to
            <select name="visibility" defaultValue={values.visibility}>
              <option value="personal">Only me</option>
              <option value="team">{context ? "Department managers" : "My department"}</option>
            </select>
          </label>
        )}
      </div>
      {feedback("location")}
      {kind === "meeting" && support && <small>Department support applies to one meeting. Turn it off to restore the repeat setting.</small>}
      {kind === "meeting" && (
        <label>Attendees or departments<input name="attendees" defaultValue={values.attendees} maxLength={180} /></label>
      )}
      {kind !== "reminder" && (
        <label>{request ? "Requesting department" : "Organizing department"}
          <input name="organizer" {...invalid("organizer")} readOnly={Boolean(context)} defaultValue={context?.department ?? values.organizer} required={support} maxLength={120} />
        </label>
      )}
      {feedback("organizer")}
      {!request && (
        <label>{kind === "meeting" ? "Agenda (optional)" : "Notes (optional)"}
          <textarea name="note" rows={2} defaultValue={values.note} maxLength={550} />
        </label>
      )}
      {timed && (
        <label className="cc-toggle">
          <Users size={19} aria-hidden />
          <span><b>Request department support</b><small>{context ? "Record the support needed for this date." : "Ask another team to help on this date."}</small></span>
          <input type="checkbox" checked={support} onChange={e => { setSupport(e.target.checked); setError(null); }} />
        </label>
      )}
      {!reminder && (
        <fieldset hidden={!support} disabled={!support} aria-label="Support details">
          <div className={timed ? "cc-two" : ""}>
            <label>{context ? "Requested department" : "Send to"}<input name="recipient" {...invalid("recipient")} defaultValue={values.recipient} required maxLength={120} /></label>
            {timed && <label>Deliver by<input name="deliveryTime" {...invalid("deliveryTime")} type="time" defaultValue={values.deliveryTime} required /></label>}
          </div>
          {feedback("recipient", "deliveryTime")}
          <label>Instructions<textarea name="instructions" {...invalid("instructions")} defaultValue={values.instructions} rows={3} required maxLength={550} /></label>
          {feedback("instructions")}
        </fieldset>
      )}
    </form>
  );
}

// Render within a client boundary. The caller supplies allowed templates and handles draft review.
export function CalendarComposer({ date, templates, onClose, onContinue, context }: Props) {
  const modal = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const [screen, setScreen] = useState<"pick" | "templates" | { kind: Kind; template?: CalendarTemplate }>(context?.editing ? {kind:context.editing.kind} : "pick");
  const editing = typeof screen !== "string";
  const template = editing ? screen.template : undefined;
  const label = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  const day = new Date(date + "T00:00:00Z");

  useEffect(() => {
    const dialog = modal.current!;
    const origin = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [screen]);

  return (
    <dialog className="v-calendar-composer" ref={modal} aria-labelledby={id}
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <style>{COMPOSER_CSS}</style>
      <div className="cc-head">
        <div>
          <small>{screen === "pick" ? (Number.isFinite(day.getTime()) ? "Calendar · " + label.format(day) : "Calendar")
            : screen === "templates" ? "Add event · From template" : "Add event"}</small>
          <h2 ref={heading} tabIndex={-1} id={id}>{editing ? choices[screen.kind][0] : screen === "pick" ? "Add event" : "Saved templates"}</h2>
        </div>
        <button type="button" aria-label="Close" className="cc-close" onClick={onClose}><X size={16} aria-hidden /></button>
      </div>
      <div className="cc-body" key={editing ? "edit" : screen}>
        {screen === "pick" && (
          <>
            <div className="cc-grid">
              {(Object.keys(choices) as Kind[]).map(kind => (
                <button type="button" key={kind} data-kind={kind} className="cc-choice" onClick={() => setScreen({ kind })}>
                  <ChoiceArt kind={kind} />
                  <span><b>{choices[kind][0]}</b><small>{context && kind==="request" ? "Track a support need and its deadline." : context && kind==="meeting" ? "Plan a meeting and add an agenda." : choices[kind][1]}</small></span>
                  <ChevronRight size={16} aria-hidden />
                </button>
              ))}
            </div>
            <button type="button" className="cc-library" onClick={() => setScreen("templates")}>
              <span><Copy size={22} aria-hidden /></span>
              <span><b>From template</b><small>{templates.length ? "Choose from " + templates.length + " saved template" + (templates.length === 1 ? "" : "s") : "Browse saved templates"}</small></span>
              <ChevronRight size={16} aria-hidden />
            </button>
            <div className="cc-hint"><History size={16} aria-hidden />{context ? "Saved on the manager Calendar. No invitations, requests or notifications are sent." : "Preview only. Nothing is sent."}</div>
          </>
        )}
        {screen === "templates" && (
          <>
            <p>{templates.length ? "Choose a template to edit a copy. The original stays saved." : "No saved templates yet."}</p>
            {templates.map(t => (
              <button key={t.id} type="button" className="cc-template" onClick={() => setScreen({ kind: t.values.kind, template: t })}>
                <ChoiceArt kind={t.art ?? t.values.kind} />
                <span><b>{t.name}</b><small>{t.description}</small></span>
                <ChevronRight size={16} aria-hidden />
              </button>
            ))}
          </>
        )}
        {editing && (
          <DraftForm context={context} values={template ? { ...template.values, date: context ? date : template.values.date || date }
            : context?.editing?.kind===screen.kind ? context.editing : { kind: screen.kind, title: "", start: "", date }}
            formId={id + "-draft"} template={template} onContinue={onContinue} />
        )}
      </div>
      {screen !== "pick" && (
        <div className="cc-foot">
          <button type="button" onClick={() => setScreen(template ? "templates" : "pick")}>Back</button>
          {editing && <button type="submit" form={id + "-draft"}>Review draft <ChevronRight size={15} aria-hidden /></button>}
        </div>
      )}
    </dialog>
  );
}

function ChoiceArt({ kind }: { kind: Kind | "dessert" }) {
  return (
    <svg className="cc-art" viewBox="0 0 120 86" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {kind === "meeting" && (
        <>
          <path fill="#e2ddfa" d="M8 63C-2 45 12 18 34 15s51-16 73 12c21 27-3 45-30 49S19 81 8 63Z"/>
          <path d="M39 12h58a5 5 0 0 1 5 5v34H35V17a5 5 0 0 1 4-5Z" fill="#fff" stroke="#7761bb" strokeWidth="2"/>
          <path d="M47 24h29M47 31h15M70 38l8-7 6 3 9-11" stroke="#9a82d4" strokeWidth="3"/>
          <circle cx="30" cy="43" r="8" fill="#efb78c"/>
          <path d="M21 44c-5-12 16-18 17-5-4 2-6-1-8-3-2 6-6 7-9 8Z" fill="#392d60"/>
          <path d="M16 70V60q4-12 18-7l14 7 9-1" stroke="#6f54b5" strokeWidth="9"/>
          <circle cx="89" cy="44" r="8" fill="#ba7850"/>
          <path d="M82 38q3-7 12-1 14 7 2 20l-7-11-2-6Z" fill="#273451"/>
          <path d="M102 71V59q-4-9-14-6l-16 9" stroke="#32a18d" strokeWidth="10"/>
          <path d="M36 66h50M43 68v11M79 68v11" stroke="#51448c" strokeWidth="3"/>
          <path d="m46 50 5 14h22l-3-14Z" fill="#a292dd"/>
          <circle cx="60" cy="57" r="1.6" fill="white"/>
        </>
      )}
      {kind === "dessert" && (
        <>
          <path d="M18 69C1 60 4 25 30 18c34-8 79-21 83 18 9 44-63 54-95 33Z" fill="#ccece4"/>
          <ellipse cx="60" cy="68" rx="48" ry="6" fill="#a4d8ce"/>
          <path d="M29 38h61v27H29Z" fill="#e2a55f"/>
          <path d="M29 50h61" stroke="#fff7e7" strokeWidth="6"/>
          <path d="M24 40c-2-10 11-14 35-14s38 3 36 14c0 7-7 8-9 3-3 11-12 8-12 0-2 5-10 6-14 0-4 6-11 7-16 0-5 8-11 8-13-1-3 6-6 2-7-2Z" fill="#fffdf2" stroke="#cf8844" strokeWidth="1.2"/>
          <path d="M18 65h84l-9 6H27Z" fill="#357a75"/>
          <g fill="#da565f">
          <path d="M44 22q16-3 6 10-5 5-10-3-4-6 4-7ZM63 14q15-3 7 12-6 7-12-3-4-8 5-9ZM81 23q11-3 6 9-6 5-11-2-3-7 5-7Z"/>
          </g>
          <path d="m41 19 4 4 3-5m10-7 5 5 4-6m9 10 4 4 4-5" stroke="#157a64" strokeWidth="3"/>
          <path d="M23 16c-7-9-18 0 0 12 18-12 7-21 0-12Zm75-4c-6-7-13 1 0 10 12-9 5-17 0-10Z" fill="#eb8590"/>
        </>
      )}
      {kind === "event" && (
        <>
          <path fill="#d8f2e8" d="M13 60C-3 35 19 9 48 11s62-1 61 34-79 41-96 15Z"/>
          <rect x="26" y="21" width="68" height="52" rx="8" fill="#fff" stroke="#218879" strokeWidth="2.5"/>
          <path d="M26 37V29q0-8 8-8h52q8 0 8 8v8" fill="#249a85"/>
          <path d="M43 14v13m33-13v13" stroke="#205955" strokeWidth="5"/>
          <path d="M37 48h7m9 0h7m-23 12h7m9 0h7" stroke="#94d3be" strokeWidth="5"/>
          <path fill="#f4ac41" d="m77 41 4 8 9 1-7 7 2 9-8-5-9 5 2-9-6-7 9-1Z"/>
          <path d="M99 11v12m-6-6h12M15 36v8m-4-4h8" stroke="#f8ae3b" strokeWidth="3"/>
        </>
      )}
      {kind === "request" && (
        <>
          <path fill="#dcecff" d="M7 40Q8 11 44 15t55 4c28 6 8 60-17 60S8 80 7 40"/>
          <rect x="31" y="15" width="53" height="58" rx="6" fill="#558ece"/>
          <rect x="36" y="21" width="43" height="47" rx="2" fill="#fff"/>
          <rect x="46" y="11" width="23" height="13" rx="3" fill="#1a4781"/>
          <path d="M55 34h15m-15 11h12M55 56h7" stroke="#95bbe2" strokeWidth="3"/>
          <path d="m41 33 3 3 5-7m-8 15 3 3 5-7m-8 15 3 3 5-7" stroke="#0e9983" strokeWidth="3"/>
          <circle fill="#217c78" cx="84" cy="57" r="17"/>
          <path d="M75 57h17m-7-7 7 7-7 7" stroke="white" strokeWidth="3"/>
        </>
      )}
      {kind === "reminder" && (
        <>
          <path d="M14 54C-5 27 37 5 61 10s50 13 47 34S97 75 55 75 20 68 14 54Z" fill="#ffefd7"/>
          <g transform="rotate(12,60,44)">
          <circle cx="60" cy="64" r="10" fill="#ad5a26"/>
          <circle cx="60" cy="18" r="7" stroke="#ad5a26" strokeWidth="4"/>
          <path d="M31 56q8-6 8-19a21 21 0 0 1 42 0q0 13 8 19v6H31Z" fill="#f7b547"/>
          <path d="M48 37q0-7 6-10" stroke="#ffeeaf" strokeWidth="5"/>
          <rect x="28" y="55" rx="4" width="64" height="9" fill="#d97f27"/>
          </g>
          <path d="M28 16q-10 6-11 15m78-4q6 6 6 14" stroke="#d88a24" strokeWidth="4"/>
        </>
      )}
    </svg>
  );
}

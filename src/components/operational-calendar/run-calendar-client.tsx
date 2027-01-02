"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Bookmark, CalendarDays, X } from "lucide-react";
import { changeCalendar } from "@/app/(protected)/calendar/actions";
import type { CalendarEntryResult, CalendarRecord } from "@/lib/run-calendar/store";
import { CalendarComposer, type CalendarDraft } from "./calendar-composer";
import { COMPOSER_CSS } from "./calendar-composer-css";
import { managerCalendarHref, type Selection, type Snapshot } from "./calendar-model";
import { OperationalCalendar } from "./operational-calendar";
import { RUN_THEME } from "./run-theme";
import { eventClock, withCalendarEntries } from "./run-entries";

const errors = {
  invalid:"Check the date and times in facility time. Choose a future start and check all required fields.",
  denied:"Your access or department has changed. Reload Calendar before continuing.",
  conflict:"A saved entry or template conflicts with this change. Refresh Calendar and check it.",
  unavailable:"We could not confirm this change. Refresh Calendar to check before creating another entry.",
};
const repeat = {once:"", weekly:"Weekly · 4 meetings", daily:"Daily · 5 meetings", biweekly:"Every two weeks · 4 meetings"};
type Panel =
  | {screen:"compose"; editing?:CalendarDraft}
  | {screen:"review"; draft:CalendarDraft; requestId:string}
  | {screen:"inspect"; id:string; cancel?:boolean};

function RecordDialog({title, close, busy, children, controls}:{
  title:string; close:()=>void; busy:boolean; children:ReactNode; controls:ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog=ref.current!;
    const origin=document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if(origin instanceof HTMLElement && origin.isConnected) origin.focus({preventScroll:true});
    };
  },[]);
  return <dialog ref={ref} aria-label={title} className="v-calendar-composer" onCancel={e=>{e.preventDefault(); if(!busy)close()}}>
    <style>{COMPOSER_CSS}</style>
    <div className="cc-head"><div><small>Calendar</small><h2>{title}</h2></div>
      <button className="cc-close" onClick={close} disabled={busy} aria-label="Close"><X size={16}/></button>
    </div>
    <div className="cc-body">{children}</div>
    <div className="cc-foot" style={{flexWrap:"wrap"}}>{controls}</div>
  </dialog>;
}

function CalendarDetails({draft:v, department, zone, planned}:{
  draft:CalendarDraft;department:string;zone:string;planned:boolean;
}){
  const date = new Intl.DateTimeFormat("en-US",{dateStyle:"full",timeZone:"UTC"}).format(new Date(v.date+"T00:00:00Z"));
  return <div className="rc-details">
    <b>{v.title}</b>
    <p>{date} · {eventClock(v.start)}{v.end && " – "+eventClock(v.end)}</p>
    <p>{zone === "America/New_York" ? "Eastern time" : zone}{v.location && " · "+v.location}</p>
    {planned && v.repeat && <p>{repeat[v.repeat]}</p>}
    {v.guests&&<p>{v.guests} expected guests</p>}
    {v.attendees&&<p>Attendees · {v.attendees}</p>}
    {v.support&&<><p>Support from {v.recipient} by {eventClock(v.deliveryTime ?? v.start)}</p><p>{v.instructions}</p></>}
    {v.note&&<p>{v.note}</p>}
    <div className="cc-hint">{v.visibility==="personal" ? "Only you can see this reminder." :
      "Visible to authorized "+department+" managers."} No invitations, requests or notifications are sent.</div>
  </div>;
}

export function RunCalendarClient({snapshot,selection,departmentId,calendarEntries}:{
  snapshot:Snapshot; selection:Selection; departmentId:string; calendarEntries:CalendarEntryResult;
}) {
  const router=useRouter();
  const [navigating,navigate]=useTransition();
  const [busy,submit]=useTransition();
  const [panel,setPanel]=useState<Panel|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [templateSaved,setTemplateSaved]=useState(false);
  const [name,setName]=useState("");
  const feed=calendarEntries.status==="ready" ? calendarEntries : null;
  const records=feed?.entries ?? [];
  const current=withCalendarEntries(snapshot,selection,records);
  const existing:CalendarRecord|undefined=panel?.screen==="inspect" ? records.find(r=>r.id===panel.id) : undefined;
  const draft=panel?.screen==="review" ? panel.draft : existing?.values;
  function close(){setPanel(null);setError("");setTemplateSaved(false);setName("")}
  function go(choice:Selection){
    if(choice.date<snapshot.today || busy || navigating)return;
    close(); setNotice("");
    navigate(()=>router.push(managerCalendarHref("/calendar",choice),{scroll:false}));
  }
  function change(action:"create"|"template"|"cancel"){
    if(busy||!draft||!panel)return;
    const mutation = action==="template" ? {action,name:name.trim()||draft.title,values:draft}
      : action==="create" && panel.screen==="review" ? {action,values:draft,requestId:panel.requestId}
      : action==="cancel" && existing ? {action,id:existing.id,date:draft.date} : null;
    if(!mutation)return;
    setError("");
    submit(async ()=>{
      try {
        const result=await changeCalendar(departmentId,mutation);
        if(result.status!=="saved"){setError(errors[result.status]);return}
        if(action==="template"){setTemplateSaved(true);return}
        close();
        setNotice(action==="cancel"?"Calendar entry removed.":"Added to Calendar.");
        if(action==="create" && (selection.placeId || draft.date!==selection.date)){
          router.push(managerCalendarHref("/calendar",{date:draft.date,placeId:null,view:"Week"}),{scroll:false});
        }
      } catch {setError(errors.unavailable)}
    });
  }
  const review=panel?.screen==="review";
  const confirming=panel?.screen==="inspect" && panel.cancel;
  return <>
    <style>{RUN_THEME}</style>
    {!feed && <p className="rc-note" role="status">Calendar events and templates are unavailable. Service information is shown separately.</p>}
    {notice && <p className="rc-note" role="status">{notice}</p>}
    <div aria-busy={navigating||busy} inert={navigating||busy}>
      <OperationalCalendar snapshot={current.snapshot} selection={selection} onSelect={go}
        onAddEvent={feed ? ()=>{setNotice("");setPanel({screen:"compose"})} : undefined}
        runView={{events:current.events,onOpenEvent:id=>{
          const row=records.find(r=>"calendar:"+r.id===id);
          if(!row)return false;
          setPanel({screen:"inspect",id:row.id});return true;
        }}}/>
    </div>
    {navigating && <p role="status" className="sr-only">Loading Calendar</p>}
    {selection.placeId && feed && <p className="rc-filter">Choose All locations to see department events and personal reminders.</p>}
    {panel?.screen==="compose" && feed && <CalendarComposer
      date={selection.date} templates={feed.templates} onClose={close}
      context={{department:snapshot.department,today:snapshot.today,editing:panel.editing}}
      onContinue={values=>{setName(values.title);setTemplateSaved(false);setPanel({screen:"review",draft:values,requestId:crypto.randomUUID()})}}/>}
    {draft && feed && <RecordDialog busy={busy} close={close}
      title={review?"Review entry":confirming?"Remove this occurrence?":"Entry details"}
      controls={review ? <>
        <button disabled={busy} onClick={()=>{setError("");setPanel({screen:"compose",editing:draft})}}>Edit</button>
        <button className="rc-primary" disabled={busy} onClick={()=>change("create")}><CalendarDays size={16}/>Add to Calendar</button>
      </> : confirming ? <>
        <button disabled={busy} onClick={close}>Keep entry</button>
        <button disabled={busy} onClick={()=>change("cancel")}>Confirm removal</button>
      </> : <>
        {existing?.canCancel && <button disabled={busy} onClick={()=>setPanel({screen:"inspect",id:existing.id,cancel:true})}>Remove</button>}
        <button className="rc-primary" disabled={busy} onClick={close}>Done</button>
      </>}>
      <CalendarDetails draft={draft} department={snapshot.department} zone={snapshot.timezone} planned={review}/>
      {!confirming && (templateSaved ? <p role="status" className="rc-note">Saved to your templates.</p> :
        <div className="rc-template"><label>Personal template name<input value={name} onChange={e=>setName(e.target.value)} maxLength={90} placeholder={draft.title}/></label>
          <button disabled={busy} onClick={()=>change("template")}><Bookmark size={16}/>Save as template</button></div>)}
      {busy && <p role="status">Saving…</p>}
      {error && <p role="alert" className="rc-note">{error}</p>}
    </RecordDialog>}
  </>;
}

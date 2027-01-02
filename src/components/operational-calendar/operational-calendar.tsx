"use client";

import { useId, useRef, useState, useEffect, type CSSProperties, type ReactNode } from "react";
import {
  AlertCircle, Bell, Building2, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight,
  ClipboardList, Clock3, MapPin, Moon, Plus, Store, Sun, Sunrise, Users, X,
} from "lucide-react";

import { CalendarArtwork } from "./calendar-artwork";
import { CALENDAR_CSS } from "./calendar-css";
import {
  dayAt, gridDates, markers, matchesScope, move, planLabel, planTone, railFor, rowTone, shiftDate, validDate,
  type CalendarDay, type CalendarView, type Entry, type ManagerView, type Plan, type Selection, type Snapshot,
} from "./calendar-model";
import {
  ManagerGridCell, ManagerSymbol, isManagerService, managerArrowDate, managerCellModel,
  previousManagerDate,
} from "./manager-calendar-grid";

type Props = {
  snapshot: Snapshot;
  selection: Selection;
  onSelect: (choice: Selection) => void;
  onAddEvent?: () => void;
  managerView?: ManagerView;
  /** Optional Run host with authorized day data. Manager constraints always take precedence. */
  runView?: { onOpenEvent?: (id: string) => boolean; events?: Readonly<Record<string,readonly Entry[]>> };
};
type Ready = Extract<CalendarDay, {status: "ready"}>;
type AgendaData = Pick<Ready, "coverage" | "rows" | "plan">;
type Detail = { kind: "plan" } | { kind: "entry"; id: string } | { kind: "observance"; index: number };
const views: CalendarView[] = ["Month", "Week", "Day"];
const icons = {
  breakfast: Sunrise, lunch: Sun, dinner: Moon, point: ClipboardList, period: Store,
  event: Building2, meeting: Users, reminder: Bell, request: CalendarDays,
};
const formatters = {
  short: new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }),
  day: new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }),
  month: new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
};
function label(key: string, fmt: keyof typeof formatters = "day") {
  return formatters[fmt].format(new Date(key + "T00:00:00Z"));
}
function Tag({plan,action}: {plan: Plan;action?:boolean}) {
  return <span className={`oc-tag ${planTone(plan)}`}>
    {plan.state==="proposed"?<Clock3/>:plan.state==="review"?<AlertCircle/>:<Check/>}{action && plan.state==="proposed" ? "View proposal" : planLabel(plan)}
  </span>;
}

function DateGrid({snapshot,selection,onSelect,onAddEvent,showTimes,toggle,managerView,runView}: Props & { showTimes: boolean; toggle: () => void }) {
  const grid = useRef<HTMLDivElement>(null);
  const restoreGridFocus = useRef(false);
  const {date,view} = selection;
  useEffect(() => {
    if (restoreGridFocus.current) {
      grid.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();
      restoreGridFocus.current=false;
    }
  },[date]);
  const keys = gridDates(date,view);
  const cells = keys.map(key => {
    const futureOnly = Boolean((managerView && key < managerView.minDate) || (runView && key < snapshot.today));
    if (managerView) {
      const model = managerCellModel(snapshot, key, date, futureOnly);
      return { key, futureOnly, manager: model, day: undefined, items: model.items, compact: undefined };
    }
    const day = futureOnly ? undefined : dayAt(snapshot, key);
    // Only the selected date has an agenda. A verified neighbor can describe a
    // grid cell, but may never be promoted to full service or staffing details.
    const compact = runView && key !== date ? managerCellModel(snapshot, key, date, futureOnly) : undefined;
    const items = compact ? compact.items.filter(item => item.tone !== "point") : markers(day);
    if (compact && !futureOnly && !snapshot.placeId) {
      for (const row of runView?.events?.[key] ?? []) {
        items.push({title: row.title, label: row.clock, tone: rowTone(row)});
      }
    }
    return {key,futureOnly,manager:undefined,day,items,compact};
  });
  const legend:Record<string,string> = {
    facility:"Facility",meeting:"Team event",request:"Service request",reminder:"Reminder",
    proposed:"Proposed",approved:"Approved",review:"Needs review",unavailable:"Unavailable",withdrawn:"Withdrawn",
    breakfast:"Breakfast",lunch:"Lunch",dinner:"Dinner",period:"Service",point:"Key Point",
  };
  if (runView) legend.coverage="Coverage unavailable";
  if (managerView) Object.assign(legend, {
    facility: "Observance", unavailable: "Day unavailable", coverage: "Coverage unavailable",
    empty: "No published service", pending: "Not loaded", regular: "Regular service",
  });
  const tones = new Set(cells.flatMap(c => {
    if (!c.manager) return c.items.map(x => x.tone);
    const next = c.manager.items.map(item => item.tone);
    if (c.manager.times.some((row) => !row.state)) next.push("regular");
    if (c.manager.empty === "No published service") next.push("empty");
    if (c.manager.unloaded) next.push("pending");
    return next;
  }));
  const week = view==="Week";
  return <section className="oc-card" aria-label={view+" calendar"}>
    <div className={week?"oc-grid oc-week":"oc-grid oc-month"} ref={grid}>
      {!week && keys.slice(0,7).map(k=><span className="oc-dow" key={"head"+k}>{label(k,"short")}</span>)}
      {cells.map(({key,day,items,futureOnly,manager,compact})=>{
        if (manager) {
          return <ManagerGridCell key={key} dateKey={key} selected={date===key} today={snapshot.today===key}
            out={key.slice(0,7)!==date.slice(0,7)} week={week} showTimes={showTimes} futureOnly={futureOnly}
            model={manager} label={label(key)} short={week?label(key,"short"):""}
            onSelect={()=>{if(!futureOnly)onSelect({...selection,date:key,view:"Week"})}}
            onKeyDown={event=>{
              if(event.altKey||event.ctrlKey||event.metaKey)return;
              const delta=({ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7} as Record<string,number>)[event.key];
              if(!delta)return;
              event.preventDefault();
              const next=managerView ? managerArrowDate(key,delta,managerView.minDate) : shiftDate(key,delta);
              if(!next||!validDate(next)||next===key)return;
              restoreGridFocus.current=true;
              onSelect({...selection,date:next});
            }} />;
        }
        const stamp = items.map(item=>item.title+" · "+item.label);
        const services = compact?.times ?? (day?.status==="ready" ? day.rows.filter(isManagerService) : []);
        const times = showTimes && week && (!runView || snapshot.timesLabel) ? services : [];
        const eventFeed = Boolean(onAddEvent) || Boolean(day?.status==="ready" &&
          day.rows.some(row=>["meeting","event","request","reminder"].includes(row.kind)));
        const summary = futureOnly || items.length ? "" : compact
          ? compact.unloaded ? "Not loaded" : compact.empty
          : !day || (runView && day.status==="unloaded") ? "Not loaded"
          : day.status !== "ready" ? "" : runView
            ? services.length ? "Regular service" : "No published service"
            : day.rows.length ? (eventFeed?"No events":"") : "No entries";
        const limit = runView ? (week ? 4 : 2) : items.length;
        const timeLimit = runView ? 4 : times.length;
        return <button key={key} type="button" className="oc-cell"
          aria-label={[label(key), futureOnly?"Past date":"", ...stamp, summary, ...times.map(r=>r.title+" "+r.clock)].filter(Boolean).join(", ")}
          aria-pressed={date===key} aria-current={snapshot.today===key?"date":undefined}
          data-out={key.slice(0,7)!==date.slice(0,7)} tabIndex={date===key?0:-1}
          disabled={futureOnly}
          onClick={()=>{if(!futureOnly)onSelect({...selection,date:key,view:"Week"})}}
          onKeyDown={event=>{
            if(event.altKey||event.ctrlKey||event.metaKey)return;
            const delta=({ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7} as Record<string,number>)[event.key];
            if(!delta)return;
            event.preventDefault();
            const next=runView ? managerArrowDate(key,delta,snapshot.today) : shiftDate(key,delta);
            if(!next||!validDate(next)||next===key)return;
            restoreGridFocus.current=true;
            onSelect({...selection,date:next});
          }}>
          <span className="oc-num">{week&&label(key,"short")}<b>{Number(key.slice(-2))}</b></span>
          <span className="oc-dots">{Array.from(new Set(items.map(i=>i.tone))).map(t=><i className={t} key={t}/>)}</span>
          {items.slice(0,limit).map((item,i)=><span key={i} className={"oc-chip "+item.tone}>
            <b>{item.title}</b>{week&&<small>{item.label}</small>}
          </span>)}
          {items.length>limit&&<small className="oc-extra">+{items.length-limit} more</small>}
          {week&&(day||compact)&&summary&&<small className="oc-muted">{summary}</small>}
          {times.length>0&&<span className="oc-times">{times.slice(0,timeLimit).map((r,i)=>{
            const Icon=icons[r.kind];
            return <span key={i} className={r.kind} title={r.title}><Icon/>{r.clock}</span>;
          })}{times.length>timeLimit&&<small>+{times.length-timeLimit} more</small>}</span>}
        </button>;
      })}
    </div>
    {(tones.size>0||(week&&snapshot.timesLabel))&&<div className="oc-legend">
      {Object.entries(legend).filter(([k])=>tones.has(k)).map(([k,v])=><span key={k} className={k}>{managerView?<ManagerSymbol tone={k}/>:<i/>}{v}</span>)}
      {week&&snapshot.timesLabel&&<button type="button" role="switch" aria-checked={showTimes} onClick={toggle}><i/>{managerView ? "Show meal times" : snapshot.timesLabel}</button>}
    </div>}
  </section>;
}

function Comparison({day,plan,run}:{day:Ready;plan:Plan;run?:boolean}) {
  const proposed=plan.state==="proposed";
  return <>
    <p className="oc-copy">{plan.hoursNote}{day.coverage==="available"&&plan.staffingNote?(run?" and ":" · ")+plan.staffingNote:""}</p>
    <div className="oc-sides">
      {[plan.usual,plan.alternative].map((side,i)=>{
        const inEffect=proposed?i===0:i===1;
        return <div key={i} className={inEffect?"oc-effect":proposed?"oc-proposal":""}>
          <span>{i===0?(plan.usualLabel ?? "Usual hours"):proposed?"Proposed":"Approved"}</span>
          <strong>{side.hours}</strong>
          {day.coverage==="available"&&side.staffing&&<span><Users/>{side.staffing}</span>}
          <small>{inEffect?<><Check/>In effect</>:proposed?"For comparison":run?"For comparison":"Usual hours"}</small>
        </div>;
      })}
    </div>
    {plan.state==="review"&&<p className="oc-warning">The approved plan remains in effect during review.</p>}
  </>;
}
function Highlights({day,run}:{day:Ready;run?:boolean}) {
  return <>{day.highlights?.map((item,i)=><div className="oc-note" data-state={item.state} key={i}>
    {item.state==="review"?<AlertCircle/>:!(run&&day.plan)&&item.staffing&&!item.state?<Users/>:<Check/>}<div><b>{item.title}</b><small>{item.hours}{day.coverage==="available"&&item.staffing?" · "+item.staffing:""}</small></div>
  </div>)}</>;
}
function Rail({rows,open,zone,run}:{run?:boolean;rows:readonly Entry[];open:(row:Entry)=>void;zone:string}) {
  const scale=railFor(rows);
  if(!scale)return null;
  return <section className="oc-card oc-rail" aria-label="Service hours">
    <div><b>Service hours</b><div className="oc-axis">{scale.labels.map((t,i)=><span key={i}>{t}</span>)}</div><span>{zone}</span></div>
    {rows.map(r=>{
      const RowIcon=icons[r.kind];
      const style:CSSProperties={left:((r.start-scale.origin)/scale.span)*100+"%",width:r.end?((r.end-r.start)/scale.span)*100+"%":undefined};
      return <button type="button" key={r.id} onClick={()=>open(r)} className={rowTone(r)}
        aria-label={[r.title, r.clock, r.until].filter(Boolean).join(" · ")}>
        <b>{run&&<RowIcon/>}{r.title}</b><span className="oc-track"><i className={r.end?"":"oc-point"} style={style}/></span>
        <span className="oc-exact">{run?r.clock.replace(":00 "," "):r.clock}{r.until?" – "+(run?r.until.replace(":00 "," "):r.until):""}</span>
      </button>;
    })}
  </section>;
}

function Agenda({day,location,open,eventsOnly,emptyCopy,run}:{run?:boolean;day:AgendaData;location:string;eventsOnly?:boolean;emptyCopy?:string;open:(row:Entry)=>void}) {
  return <section className="oc-panel oc-card">
    <div className="oc-heading"><h2>{eventsOnly?"Events":"Day’s timeline"}</h2><span className="oc-muted">{location}</span></div>
    {!day.rows.length&&<p className="oc-copy">{emptyCopy??"No entries for this date and location."}</p>}
    {day.rows.map(row=>{
      const Icon=icons[row.kind],kind=row.kind;
      const art=kind==="breakfast"||kind==="lunch"||kind==="dinner";
      const secondary = [row.until?"Until "+row.until:"",row.place].filter(Boolean).join(" · ");
      const staffing = day.coverage === "available" ? row.staffing : undefined;
      return <button type="button" className={"oc-line "+rowTone(row)} key={row.id} onClick={()=>open(row)}
        aria-label={[row.title, row.clock, row.until ? "Until "+row.until : "", row.place, staffing].filter(Boolean).join(" · ")}>
        <span className="oc-clock">{row.clock}</span>
        <span className="oc-tile" data-art={art}>{art&&<CalendarArtwork kind={kind}/>}<Icon/></span>
        <span className="oc-title"><b>{row.title}</b>
          {row.state&&<span className={"oc-state "+row.state}>{row.state==="review"?"Needs review":"Approved"}</span>}
          {(secondary || (run && staffing))&&<small>{[secondary,run && !row.rooms?.length ? staffing : undefined].filter(Boolean).join(" · ")}</small>}</span>
        {row.compare&&day.plan&&<Tag plan={day.plan} action={run}/>}<ChevronRight/>
      </button>;
    })}
  </section>;
}
function Modal({title,close,children}:{title:string;close:()=>void;children:ReactNode}) {
  const id=useId();
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const d=ref.current;
    if(!d)return;
    const origin=document.activeElement;
    d.showModal();
    return ()=>{d.close();if(origin instanceof HTMLElement && origin.isConnected)origin.focus({preventScroll:true})};
  },[]);
  return <dialog className="oc-modal" ref={ref} aria-labelledby={id}
    onCancel={e=>{e.preventDefault();close()}}>
    <div className="oc-heading"><h2 id={id}>{title}</h2><button type="button" className="oc-control" onClick={close} aria-label="Close"><X/></button></div>
    {children}
    <button type="button" className="oc-link" onClick={close}>Back to Calendar</button>
  </dialog>;
}
function EntryDetails({row,day,open}:{row:Entry;day:AgendaData;open:(row:Entry)=>void}) {
  const linked=day.rows.find(r=>r.id===row.linkedEntryId && r.linkedEntryId===row.id && r.id!==row.id);
  const [roomId,setRoomId]=useState("");
  const room=roomId ? row.rooms?.find(x=>x.id===roomId) : undefined;
  return <>
    {!room&&<p className="oc-copy">{row.clock}{row.until?" – "+row.until:""}{row.place?" · "+row.place:""}</p>}
    {row.state
      ? <span className={"oc-state "+row.state}>{row.state==="review"?"Needs review":"Approved"}</span>
      : !room&&row.note&&<p className="oc-copy">{row.note}</p>}
    {!room&&day.coverage==="available"&&row.staffing&&<p className="oc-copy">{row.staffing}</p>}
    {linked&&<button type="button" className="oc-link" onClick={()=>open(linked)}>
      {linked.title} · {linked.clock}<ChevronRight/>
    </button>}
    {Boolean(row.rooms?.length)&&<div className="oc-room">
      <label>Inspect a location<select value={roomId} onChange={e=>setRoomId(e.target.value)}>
        <option value="">{row.place?"All · "+row.place:"All locations for this service"}</option>
        {row.rooms?.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}
      </select></label>
      {room&&<><b>{room.hours}</b>{room.detail&&<p className="oc-copy">{room.detail}</p>}
        {day.coverage==="available"&&room.staffing&&<p className="oc-copy">{room.staffing}</p>}</>}
    </div>}
  </>;
}
function SelectedDate({snapshot,selection,managerView,runView}:Pick<Props,"snapshot"|"selection"|"managerView"|"runView">) {
  const [detail,setDetail]=useState<Detail|null>(null);
  const day=dayAt(snapshot,selection.date);
  const ready=day?.status==="ready"?day:null;
  const listed: AgendaData | null = ready ?? (day && day.status !== "ready" && day.events?.length
    ? { rows: day.events, coverage: "unavailable" } : null);
  const location=snapshot.places.find(x=>x.id===selection.placeId)?.label??"All locations";
  const open=(row:Entry)=>{
    if (["meeting","event","request","reminder"].includes(row.kind) && runView?.onOpenEvent?.(row.id)) return;
    setDetail(row.compare&&ready?.plan?{kind:"plan"}:{kind:"entry",id:row.id});
  };
  const eastern = runView && snapshot.timezone==="America/New_York";
  const entry=detail?.kind==="entry"&&listed?listed.rows.find(r=>r.id===detail.id):null;
  const obs=detail?.kind==="observance"&&day?day.observances[detail.index]:null;
  const plan=ready?.plan;
  const close=()=>setDetail(null);
  const showSummary = Boolean(ready && (plan || ready.withdrawn || ready.highlights?.length));
  return <>
    <div className="oc-head">
      <h2 aria-live="polite">{label(selection.date)}</h2>
      {day?.observances.map((name,index)=><button type="button" key={index} className="oc-tag facility" onClick={()=>setDetail({kind:"observance",index})}><Building2/>{name}<ChevronRight/></button>)}
      <span className="oc-zone"><Clock3/>{eastern?<><span className="oc-zone-long">Facility time · Eastern</span><span className="oc-zone-short" aria-label="Eastern time">ET</span></>:"Facility time · "+snapshot.timezone}</span>
    </div>
    {managerView&&selection.date<managerView.minDate?<p className="oc-empty oc-card" role="status">This Calendar shows future dates. Choose Tomorrow to continue.</p>:
    !day||day.status==="unloaded"?<p className="oc-empty oc-card">{day?"Service hours haven’t been loaded for this date.":"This date hasn’t been loaded."}</p>:!ready?
      <p className="oc-empty oc-card" role="status">Day unavailable · Service hours and staffing could not be verified.</p>:<>
      {ready.coverage!=="available"&&<p role="status" className="oc-warning"><AlertCircle/>Coverage unavailable · Staffing needs review.</p>}
      {selection.view==="Day"&&<Rail rows={ready.rows} open={open} run={!!runView} zone={eastern?"Eastern time":snapshot.timezone}/>}
      <div className={"oc-details"+(showSummary?"":" oc-details-solo")}>
        <Agenda day={ready} location={location} open={open} run={!!runView}
          emptyCopy={managerView||runView?"No published service for this date and location.":undefined}/>
        {showSummary&&<section className={"oc-panel oc-card oc-summary"+(plan?" oc-compare":"")}>
          <div className="oc-heading"><h2>{plan?.title??snapshot.department}</h2>
            {plan?<Tag plan={plan}/>:ready.withdrawn?<span className="oc-tag facility"><Check/>Withdrawn</span>:null}
          </div>
          {plan&&<Comparison day={ready} plan={plan} run={!!runView}/>}
          {ready.withdrawn&&<p className="oc-copy">The change was withdrawn. Usual hours apply.</p>}
          {ready.highlights?.length?<Highlights day={ready} run={!!runView}/>:!plan&&<p className="oc-copy">{managerView
            ?(ready.rows.some(isManagerService)?"Published hours for this future date.":"No published service for this date and location.")
            :"No additional details for this selection."}</p>}
          {plan&&<button type="button" className="oc-link" onClick={()=>setDetail({kind:"plan"})}>
            {plan.state==="proposed"?"Compare plans":"View plan details"}<ChevronRight/></button>}
        </section>}
      </div>
    </>}
    {!ready&&listed&&<Agenda day={listed} location={location} open={open} eventsOnly/>}
    {obs&&<Modal title={obs} close={close}><p className="oc-copy">Facility observance · {label(selection.date)}. This observance alone does not change service hours.</p></Modal>}
    {entry&&listed&&<Modal key={entry.id} title={entry.title} close={close}>
      <EntryDetails day={listed} row={entry} open={open}/>
      {(managerView || runView) && ready?.coverage === "unavailable" &&
        (entry.kind === "period" || entry.kind === "breakfast" || entry.kind === "lunch" || entry.kind === "dinner") &&
        <p className="oc-warning" style={{ marginTop: 10 }}><AlertCircle/>Coverage unavailable. Staffing counts could not be verified.</p>}
    </Modal>}
    {detail?.kind==="plan"&&plan&&ready&&<Modal title={plan.title+" · "+planLabel(plan)} close={close}>
      <Comparison day={ready} plan={plan} run={!!runView}/>
      {ready.coverage!=="available"&&<p className="oc-warning">Coverage unavailable</p>}
      <Highlights day={ready} run={!!runView}/><p className="oc-copy">Coverage shows requirements. Viewing this plan leaves shifts and assignments unchanged.</p>
    </Modal>}
  </>;
}

/** Controlled by a client host. Only pass authorized, presentation-safe facts.
 * Keep all staffing text in the staffing fields. Never pass decision metadata.
 */
export function OperationalCalendar(props: Props) {
  const {selection,snapshot,onSelect,managerView}=props;
  const runView=managerView ? undefined : props.runView;
  const onAddEvent=managerView ? undefined : props.onAddEvent;
  const [showTimes,setShowTimes]=useState(false);
  if(!matchesScope(snapshot,selection))return <p role="status">Calendar unavailable for this selection.</p>;
  const home=managerView?.minDate??snapshot.today;
  const previous=managerView || runView ? previousManagerDate(selection,managerView?.minDate ?? snapshot.today) : move(selection,-1);
  const homeLabel=managerView?"Tomorrow":"Today";
  const chosenRoom = runView && selection.placeId
    ? snapshot.places.find(p => p.id === selection.placeId)?.label : undefined;
  const go=(date:string)=>{
    if(!validDate(date))return;
    if((managerView&&date<managerView.minDate)||(runView&&date<snapshot.today))return;
    onSelect({...selection,date});
  };
  return <div className={runView?"vssyl-oc oc-run":"vssyl-oc"}>
    <style>{CALENDAR_CSS}</style>
    {managerView&&<p className="oc-copy oc-future">Future dates only.</p>}
    <div className="oc-toolbar">
      <h1>Calendar</h1>
      <div className="oc-nav">
        <button type="button" aria-label={"Previous "+selection.view.toLowerCase()} disabled={!previous} onClick={()=>{if(previous)go(previous)}}><ChevronLeft/></button>
        <b>{label(selection.date,"month")}</b>
        <button type="button" aria-label={"Next "+selection.view.toLowerCase()} onClick={()=>go(move(selection,1))}><ChevronRight/></button>
        <button type="button" className="oc-control" onClick={()=>go(home)}>{homeLabel}</button>
      </div>
      <div className="oc-place-actions">
        <label className="oc-loc"><MapPin/>
          {chosenRoom && <span className="oc-selected-room" aria-hidden="true">{chosenRoom}</span>}
          <select aria-label="Filter by location" value={selection.placeId??""}
          onChange={e=>onSelect({...selection,placeId:e.target.value||null})}>
          <option value="">All locations</option>
          {snapshot.places.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}
        </select><ChevronDown/></label>
        <button type="button" className="oc-control oc-today" onClick={()=>go(home)}>{homeLabel}</button>
      </div>
      <div className="oc-views" role="group" aria-label="Calendar view">
        {views.map(view=><button type="button" key={view} aria-pressed={selection.view===view} onClick={()=>onSelect({...selection,view})}>{view}</button>)}
      </div>
      {onAddEvent&&<button type="button" className="oc-add" aria-haspopup="dialog" onClick={onAddEvent}><Plus/>Add event</button>}
    </div>
    {selection.view!=="Day"&&<DateGrid {...props} onAddEvent={onAddEvent} runView={runView} showTimes={showTimes} toggle={()=>setShowTimes(!showTimes)}/>}
    <SelectedDate key={JSON.stringify([snapshot.revision,selection.placeId,selection.date,selection.view])} selection={selection} snapshot={snapshot} managerView={managerView} runView={runView}/>
  </div>;
}

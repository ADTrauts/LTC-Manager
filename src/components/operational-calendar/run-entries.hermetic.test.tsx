import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";

import { OperationalCalendar } from "./operational-calendar";
import { CalendarDepartmentChoice } from "./calendar-department-choice";
import { RUN_THEME } from "./run-theme";
import type { Selection, Snapshot } from "./calendar-model";
import { withCalendarEntries } from "./run-entries";
import type { CalendarRecord } from "@/lib/run-calendar/store";

const date="2027-01-07";
const selection:Selection={date,view:"Week",placeId:null};
const source:Snapshot={
  revision:"isolated",today:"2027-01-06",timezone:"America/New_York",department:"Food and Nutrition",
  places:[{id:"SPACE:naval",label:"Naval Park"}],placeId:null,
  days:{[date]:{date,placeId:null,status:"ready",coverage:"available",observances:["Winter Day"],
    rows:[{id:"p1",kind:"breakfast",title:"Morning meal",start:465,end:525,clock:"7:45 AM",until:"8:45 AM"}]}},
  summaries:{
    "2027-01-08":{date:"2027-01-08",placeId:null,status:"ready",observances:[],services:[
      {title:"Special lunch",kind:"lunch",clock:"12:00 PM",state:"approved"}]},
    "2027-01-09":{date:"2027-01-09",placeId:null,status:"unavailable"},
    "2027-01-10":{date:"2027-01-10",placeId:null,status:"ready",services:[]},
  },timesLabel:"Service times",
};
const records:CalendarRecord[] = [date,"2027-01-08","2027-01-04"].map((day,index)=>({
  id:"r"+index,canCancel:true,values:{kind:"meeting",title:"Meeting "+index,date:day,start:"09:00",end:"09:15",location:"Naval Park"}
}));
function render(view:Selection["view"]){
  const choice={...selection,view};
  const {snapshot,events}=withCalendarEntries(source,choice,records);
  return renderToStaticMarkup(<OperationalCalendar selection={choice} snapshot={snapshot}
    onSelect={()=>{}} onAddEvent={()=>{}} runView={{events}}/>).replace(/<style[^>]*>[\s\S]*?<\/style>/g,"");
}
test("the department chooser discloses no events, service or editor before selection", () => {
  const html = renderToStaticMarkup(
    <CalendarDepartmentChoice department={{ id: "dietary", name: "Food and Nutrition" }} />,
  ).replace(/<style[^>]*>[\s\S]*?<\/style>/g, "");
  assert.match(html, /Choose a department/);
  assert.match(html, /<button[^>]*>[\s\S]*Food and Nutrition/);
  assert.doesNotMatch(html, /Add event|Day’s timeline|Filter by location|role="switch"/);
});

test("the Run service times switch stays available on narrow Week layouts only", () => {
  assert.match(render("Week"), /role="switch" aria-checked="false"[^>]*>[\s\S]*?Service times/);
  for (const view of ["Day", "Month"] as const) assert.doesNotMatch(render(view), /role="switch"/);
  assert.doesNotMatch(RUN_THEME, /\.oc-legend\s+button[^{}]*\{[^}]*display:\s*none/);
});

test("Run combines independently loaded grid summaries, events, and a single selected agenda",()=>{
  const html=render("Week");
  assert.match(html,/Today/);
  assert.match(html,/Add event/);
  assert.doesNotMatch(html,/Future dates only|Tomorrow|Meeting 2|proposed/i);
  assert.match(html,/January 4, Past date[^>]+disabled/);
  const [grid,agenda]=html.split("Day’s timeline");
  assert.match(grid,/Winter Day/);
  assert.match(grid,/Meeting 0/);
  assert.match(grid,/Meeting 1/);
  assert.match(grid,/Special lunch/);
  assert.match(grid,/Day unavailable/);
  assert.match(grid,/No published service/);
  assert.doesNotMatch(grid,/Morning meal/);
  assert.match(agenda,/Morning meal/);
  assert.match(agenda,/Meeting 0/);
  assert.doesNotMatch(agenda,/Meeting 1|Special lunch/);
  assert.equal(source.days[date]?.status==="ready" && source.days[date].rows.length,1);
});
test("free text is never room authority and an outage never fabricates service",()=>{
  const key=source.places[0].id;
  const filtered=withCalendarEntries({...source,placeId:key},{...selection,placeId:key},records);
  assert.deepEqual(filtered.events,{});
  const blocked:Snapshot={...source,days:{[date]:{date,status:"unavailable",observances:[],placeId:null}}};
  const day=withCalendarEntries(blocked,selection,records).snapshot.days[date];
  assert.equal(day?.status,"unavailable");
  assert.equal(day.events?.[0]?.title,"Meeting 0");
  assert.ok(!("rows" in day));
});
test("Day and Month keep the selected timeline and authentic dates",()=>{
  assert.match(render("Day"),/Service hours/);
  assert.match(render("Month"),/Meeting 1/);
  assert.match(render("Month"),/oc-dots/);
});

test("Run shows the complete selected room beside the native picker",()=>{
  const placeId="SPACE:naval";
  const label="1A - Naval Park with a long neighborhood name · Servery";
  const day=source.days[date]!;
  const filtered:Snapshot={...source,places:[{id:placeId,label}],placeId,summaries:{},
    days:{[date]:{...day,placeId}}};
  const html=renderToStaticMarkup(<OperationalCalendar selection={{...selection,placeId}} snapshot={filtered}
    onSelect={()=>{}} runView={{}}/>);
  assert.ok(html.includes('class="oc-selected-room" aria-hidden="true">'+label+'</span>'));
  assert.match(html,/<select aria-label="Filter by location"/);
  assert.doesNotMatch(render("Week"),/oc-selected-room/);
});

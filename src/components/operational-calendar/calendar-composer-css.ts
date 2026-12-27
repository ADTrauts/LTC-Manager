export const COMPOSER_CSS = `
dialog.v-calendar-composer {
  --sea: #116e64; --dim: #536679; --line: #d9e3ea;
  width: min(602px, calc(100vw - 26px)); max-width: none; max-height: calc(100dvh - 40px);
  margin: auto; padding: 0; overflow: hidden; border: 1px solid var(--line); border-radius: 17px;
  color: #1f2b3d; background: #fff; box-shadow: 0 14px 65px #0b20352b;
  font: 14px/1.4 Inter, system-ui, sans-serif; letter-spacing: -.012em;
}
.v-calendar-composer::backdrop { background: #132d40a1 }
dialog.v-calendar-composer[open] { display:flex; flex-direction:column }
.v-calendar-composer * { box-sizing:border-box; min-width:0 }
.v-calendar-composer :is(button,input,textarea,select) { font:inherit; color:inherit; border-radius:8px; background:white; border:1px solid var(--line) }
.v-calendar-composer button { display:flex; align-items:center; justify-content:center; cursor:pointer; padding:0; gap:12px; text-align:left }
.v-calendar-composer button:hover { background:#f2f8f6; border-color:var(--accent,var(--sea)) }
.v-calendar-composer :is(button,input,select,textarea):focus-visible { outline:3px solid #4282cc; outline-offset:-2px }
.v-calendar-composer :is(.cc-head,.cc-foot) { display:flex; justify-content:space-between; align-items:start; padding:20px 24px 16px; gap:10px; flex:none }
.v-calendar-composer .cc-head small { color:var(--sea); font-size:12.4px; font-weight:610 }
.v-calendar-composer h2 { margin:5px 0 0; font-size:24px; line-height:1.2; font-weight:680; letter-spacing:-.035em; outline:0 }
.v-calendar-composer .cc-close { width:34px; height:34px; color:var(--dim) }
.v-calendar-composer .cc-body { overflow:auto; min-height:0; overscroll-behavior:contain; padding:2px 24px 21px; overflow-wrap:anywhere }
.v-calendar-composer .cc-grid { display:grid; grid-template-columns:1fr 1fr; gap:12px }
.v-calendar-composer [data-kind="meeting"] { --tint:#ede9ff; --text:#524190; --accent:#8974cf }
.v-calendar-composer [data-kind="event"] { --tint:#e0f4ed; --text:#116657; --accent:#2d9a81 }
.v-calendar-composer [data-kind="request"] { --tint:#e1efff; --text:#225f9c; --accent:#4486c7 }
.v-calendar-composer [data-kind="reminder"] { --tint:#fff1d8; --text:#8d5305; --accent:#dd922a }
.v-calendar-composer :is(.cc-choice,.cc-library,.cc-template) { width:100%; justify-content:start; border-radius:12px; box-shadow:0 2px 3px #102c4804 }
.v-calendar-composer button.cc-choice { position:relative; align-items:start; flex-direction:column; padding:14px 17px 17px; gap:9px;
  background:linear-gradient(145deg,color-mix(in srgb,var(--tint) 45%,white) 0%,white 72%);
  border-color:color-mix(in srgb,var(--accent) 15%,var(--line)) }
.v-calendar-composer button.cc-choice:hover { border-color:var(--accent); background:color-mix(in srgb,var(--tint) 40%,white) }
.v-calendar-composer svg { flex:none }
.v-calendar-composer button>svg:last-child:not(:first-child) { margin-left:auto; color:var(--text,var(--sea)) }
.v-calendar-composer .cc-choice>svg:last-child { position:absolute; right:16px; top:20px; padding:5px; box-sizing:content-box; background:var(--tint); border-radius:50% }
.v-calendar-composer .cc-art { width:91px; height:auto; margin:-4px 0 -3px -5px }
.v-calendar-composer span { display:grid; gap:4px }
.v-calendar-composer b { font-size:17px; font-weight:640; letter-spacing:-.025em; line-height:1.2 }
.v-calendar-composer :is(small,p) { font-size:13.2px; font-weight:420; color:var(--dim); line-height:1.43 }
.v-calendar-composer .cc-library { margin-top:12px; padding:15px; background:#f1f9f7; border-color:#bfded8; color:#165d56 }
.v-calendar-composer .cc-library span:first-child { width:42px; height:42px; place-items:center; color:var(--sea); background:#d8efe9; border-radius:10px; flex:none }
.v-calendar-composer .cc-hint { display:flex; align-items:center; gap:9px; padding:11px 13px; border-radius:9px; margin-top:13px; background:#f2f6f8; color:#4c6274; font-size:12.7px }
.v-calendar-composer p { margin:0 0 14px; font-size:14.5px }
.v-calendar-composer .cc-template { padding:13px 15px 13px 9px; gap:15px }
.v-calendar-composer .cc-template+.cc-template { margin-top:10px }
.v-calendar-composer .cc-template .cc-art { width:76px; margin:0 }
.v-calendar-composer .cc-template b { font-size:16px }
.v-calendar-composer :is(.cc-source,.cc-toggle) { display:flex; gap:10px; align-items:center; border-radius:10px; color:#17594e; background:#eaf6f3; padding:12px }
.v-calendar-composer :is(.cc-source,.cc-toggle) b { font-size:14px }
.v-calendar-composer form label.cc-toggle { display:flex; gap:10px; padding:12px; cursor:pointer; background:white; border:1px solid var(--line) }
.v-calendar-composer .cc-toggle:has(:checked) { background:#f0f8f6; border-color:#8fbfb7 }
.v-calendar-composer :is(form,fieldset,.cc-when,.cc-two,label) { display:grid; padding:0; margin:0; border:none; gap:14px }
.v-calendar-composer .cc-when { grid-template-columns:1.35fr 1fr 1fr; align-items:end }
.v-calendar-composer .cc-two { grid-template-columns:1.15fr 1fr; align-items:end }
.v-calendar-composer [hidden] { display:none }
.v-calendar-composer label { font-size:13.3px; font-weight:570; line-height:1.36; gap:6px; color:#324354 }
.v-calendar-composer :is(input,textarea,select) { width:100%; padding:9px 10px; min-height:41px; font-size:14px; font-weight:430; color:#1f2b3d; border-color:#cddae3 }
.v-calendar-composer input[type="checkbox"] { margin-left:auto; width:18px; height:18px; min-height:0; flex:none; accent-color:var(--sea) }
.v-calendar-composer textarea { resize:vertical }
.v-calendar-composer [aria-invalid="true"] { border-color:#b84527; outline-color:#b84527 }
.v-calendar-composer [role="alert"] { margin-top:-6px; background:#ffede5; color:#962d1b; font-size:13px; padding:9px 11px; border-radius:8px }
.v-calendar-composer .cc-foot { padding:16px 24px; border-top:1px solid #e2eaf0; background:#fbfcfd; justify-content:flex-end }
.v-calendar-composer .cc-foot button { padding:9px 15px; min-height:40px; font-size:13.5px; font-weight:590; gap:7px }
.v-calendar-composer button[type="submit"] { background:var(--sea); color:white; border-color:var(--sea) }
.v-calendar-composer button[type="submit"]:hover { background:#0b5850 }
@media(max-width:544px){
  dialog.v-calendar-composer { width:calc(100vw - 14px); max-height:calc(100dvh - 16px); border-radius:14px }
  .v-calendar-composer .cc-head { padding:16px 14px 13px }
  .v-calendar-composer h2 { font-size:21px }
  .v-calendar-composer .cc-body { padding:2px 14px 15px }
  .v-calendar-composer .cc-grid { grid-template-columns:1fr; gap:9px }
  .v-calendar-composer :is(button.cc-choice,button.cc-template) { flex-direction:row; align-items:center; padding:12px 11px 12px 7px; gap:10px; min-height:83px }
  .v-calendar-composer :is(.cc-choice,.cc-template) .cc-art { width:clamp(57px,16vw,66px); margin:0 }
  .v-calendar-composer .cc-choice>svg:last-child { position:static; padding:0; background:none }
  .v-calendar-composer b { font-size:15.8px }
  .v-calendar-composer small { font-size:12.5px; line-height:1.35 }
  .v-calendar-composer :is(.cc-two,.cc-when) { grid-template-columns:1fr 1fr; gap:10px }
  .v-calendar-composer .cc-two { grid-template-columns:1fr }
  .v-calendar-composer .cc-when label:first-child { grid-column:1/-1 }
  .v-calendar-composer :is(input,select,textarea) { padding:8px; font-size:16px }
  .v-calendar-composer .cc-foot { padding:12px 14px }
}
`;

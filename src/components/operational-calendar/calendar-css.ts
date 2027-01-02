// Contain the layout within the application shell, including narrow sidebars.
export const CALENDAR_CSS = `
.vssyl-oc{container:oc/inline-size;--ink:#1f2b3d;--muted:#536679;--hair:#e2eaf0;--border:#d9e3ea;--sea:#116e64;color:var(--ink);font-size:14px;letter-spacing:-.012em;line-height:1.36;min-width:0}
.vssyl-oc{
 & *{box-sizing:border-box}
 & h1,& h2,& p{margin:0;overflow-wrap:anywhere}
 & h1{font-size:29px;letter-spacing:-.045em;line-height:1.2;font-weight:680}
 & h2{font-size:20px;font-weight:655;line-height:1.23;letter-spacing:-.034em}
 & b{font-weight:605}
 & svg:not(.scene){height:17px;width:17px;flex:none;stroke-width:1.85}
 & button,& select{font:inherit;letter-spacing:inherit;cursor:pointer;color:inherit}
 & button{display:inline-flex;align-items:center;justify-content:center;gap:6px;background:transparent;border:0;padding:0}
 & button:hover:not(:disabled){background:#f2f7f8}
 & button:disabled{cursor:default;background:#f5f7f9}
 & button:disabled .oc-num,& button:disabled svg{opacity:.58}
 & .oc-state{justify-self:start;color:var(--fg);background:var(--fill);padding:2px 6px;font-size:12px;font-weight:600;border-radius:5px}
 & .oc-note[data-state=review] svg,& .oc-note[data-state=review] b{color:#a13726}
 & :is(button,select):focus-visible{outline:3px solid #4385ca;outline-offset:-3px}
 & .facility,& .period{--fill:#e0f4ed;--fg:#116657;--edge:#2d9a81}
 & .meeting,& .dinner{--fill:#eee9ff;--fg:#544092;--edge:#8974cf}
 & .request{--fill:#e2f4fb;--fg:#16637e;--edge:#2392b8}
 & .approved,& .lunch{--fill:#e2f0ff;--fg:#1f5b94;--edge:#4582c4}
 & .proposed,& .breakfast,& .reminder{--fill:#fff0da;--fg:#8a4706;--edge:#e28a29}
 & .review{--fill:#ffebe7;--fg:#a13726;--edge:#cf543d}
 & .unavailable{--fill:#f0ebf4;--fg:#593861;--edge:#80508b}
 & .withdrawn{--fill:#edf2f6;--fg:#41516b;--edge:#61728b}
 & .point{--fill:#edf2f6;--fg:#50677d;--edge:#60768c}
 & .oc-toolbar,& .oc-nav,& .oc-views,& .oc-loc,& .oc-head,& .oc-heading,& .oc-legend,& .oc-legend span,& .oc-note,& .oc-zone,& .oc-warning{display:flex;align-items:center;gap:9px}
 & .oc-place-actions{display:contents}
 & .oc-today{display:none}
 & .oc-toolbar{padding:12px 0 16px;gap:12px;flex-wrap:wrap;min-height:72px}
 & .oc-nav{border-left:1px solid var(--border);padding-left:12px;gap:4px}
 & .oc-nav b{font-size:18px;letter-spacing:-.02em;text-align:center}
 & .oc-nav button{height:36px;min-width:32px;border-radius:8px}
 & .oc-nav .oc-control,& .oc-control{border:1px solid var(--border);background:white;padding:8px 14px;border-radius:8px;font-weight:580}
 & .oc-nav .oc-control{margin-left:8px}
 & .oc-loc{position:relative;margin-left:auto;width:min(100%,280px);font-size:13px;min-width:0}
 & .oc-loc svg{position:absolute;left:12px;pointer-events:none;color:var(--muted)}
 & .oc-loc svg:last-child{left:auto;right:11px}
 & .oc-loc select,& .oc-room select{height:38px;width:100%;appearance:none;padding:0 33px;border:1px solid #d2dce3;border-radius:8px;background:white;text-overflow:ellipsis;font-weight:530}
 & .oc-room select{appearance:auto;padding-inline:10px;margin:6px 0 10px}
 & .oc-views{gap:2px;background:#e8eef2;border-radius:9px;padding:4px;border:1px solid var(--border)}
 & .oc-views button{border-radius:6px;min-height:29px;font-weight:570;color:var(--muted);font-size:13px;padding-inline:12px}
 & .oc-views button[aria-pressed=true]{background:white;color:var(--ink);box-shadow:0 1px 4px #0b263e21}
 & .oc-add{height:38px;padding:0 15px;background:var(--sea);color:white;border-radius:8px;font-size:13.6px;font-weight:610}
 & .oc-add:hover{background:#095b52}
 & .oc-card{border:1px solid var(--border);border-radius:13px;overflow:hidden;background:white;box-shadow:0 1px 2px #15273d08}
 & .oc-grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr))}
 & .oc-cell{color:var(--ink);border-radius:0;justify-content:flex-start;align-items:stretch;flex-direction:column;gap:8px;min-width:0;padding:12px 9px 13px;min-height:181px;overflow-wrap:anywhere}
 & .oc-cell+.oc-cell{border-left:1px solid var(--hair)}
 & .oc-cell:nth-child(7n+1){border-left:none}
 & .oc-cell[aria-pressed=true]{box-shadow:inset 0 0 0 2px var(--sea);background:#f1f9f7}
 & .oc-num{display:flex;align-items:center;justify-content:center;gap:7px;font-size:13px;font-weight:560;color:var(--muted)}
 & .oc-num b{display:grid;place-items:center;font-size:16px;border-radius:50%;width:30px;height:30px;color:var(--ink)}
 & .oc-cell[aria-current=date] .oc-num b{box-shadow:inset 0 0 0 1px var(--sea);color:var(--sea)}
 & .oc-cell[aria-pressed=true] .oc-num b{background:var(--sea);color:white}
 & .oc-muted{font-size:13px;color:var(--muted);font-weight:450}
 & .oc-cell .oc-muted{margin-top:auto}
 & .oc-quiet{font-weight:480}
 & .oc-future{margin:0 0 2px}
 & .oc-chip{padding:8px;border-radius:6px;background:var(--fill);color:var(--fg);text-align:left;box-shadow:inset 3px 0 var(--edge);line-height:1.3;display:grid;gap:4px;font-size:13px}
 & .oc-chip small{font-size:11.8px;font-weight:480}
 & .oc-dots{display:none}
 & svg.oc-symbol:not(.scene){width:14px;height:14px;stroke-width:2.25;color:var(--fg,var(--muted))}
 & .oc-chip .oc-symbol{margin-right:4px;vertical-align:-2px}
 & .oc-chip.coverage,& .oc-symbol.coverage{--fill:#f0ebf4;--fg:#593861;--edge:#80508b}
 & .oc-extra{font-size:12px;color:var(--muted)}
 & .oc-extra-compact{display:none}
 & .oc-times{display:grid;border-top:1px solid var(--hair);gap:7px;padding-top:8px;margin-top:auto}
 & .oc-times span{display:flex;align-items:center;justify-content:center;gap:6px;font-size:12px;color:var(--fg)}
 & .oc-times svg{width:15px;height:15px}
 & .oc-month .oc-cell{border-top:1px solid var(--hair);min-height:92px;gap:5px;padding:6px}
 & .oc-month .oc-num{justify-content:flex-start}
 & .oc-month .oc-chip{padding:5px 7px;font-size:12px}
 & .oc-month [data-out=true]:not([aria-pressed=true]){background:#f7f9fb}
 & .oc-dow{text-align:center;padding:9px;font-weight:590;color:var(--muted)}
 & .oc-legend{min-height:44px;border-top:1px solid var(--hair);gap:10px 18px;flex-wrap:wrap;padding:10px 17px;font-size:12.4px;color:#42536a}
 & .oc-legend span{gap:6px}
 & .oc-legend span i,& .oc-dots i{background:var(--edge);display:block;width:7px;height:7px;border-radius:50%}
 & .oc-legend .unavailable i,& .oc-dots i.unavailable{background:transparent;border:2px solid var(--edge)}
 & .oc-legend .regular i{background:transparent;border:1.5px solid #5d7384}
 & .oc-legend .empty i{background:transparent;border:1.5px dashed #8aa0b0}
 & .oc-legend .regular .oc-symbol,& .oc-dots .oc-symbol.regular{color:#3d5364}
 & .oc-legend .empty .oc-symbol,& .oc-dots .oc-symbol.empty{color:#7b8c99}
 & .oc-legend button{margin-left:auto;font-weight:590}
 & .oc-legend button i{display:block;padding:3px;border-radius:20px;width:32px;background:#c6d1da}
 & .oc-legend button i:before{content:'';display:block;width:12px;height:12px;border-radius:50%;background:white}
 & .oc-legend button[aria-checked=true] i{background:var(--sea)}
 & .oc-legend button[aria-checked=true] i:before{transform:translateX(14px)}
 & .oc-head{padding:14px 0 10px;flex-wrap:wrap;gap:10px 13px}
 & .oc-head h2{font-size:22px}
 & .oc-zone{margin-left:auto;color:var(--muted);font-size:12.5px;gap:5px}
 & .oc-zone svg,& .oc-tag svg,& .oc-sides svg{width:14px;height:14px}
 & .oc-tag{display:inline-flex;align-items:center;gap:5px;font-size:12.5px;background:var(--fill);color:var(--fg);font-weight:590;border-radius:6px;padding:5px 9px;line-height:1.3;overflow-wrap:anywhere}
 & button.oc-tag:hover{background:#caede1}
 & .oc-details{display:grid;grid-template-columns:minmax(0,1.34fr) minmax(390px,1fr);align-items:start;gap:16px}
 & .oc-details.oc-details-solo{grid-template-columns:minmax(0,1fr)}
 & .oc-panel{padding:0 18px 15px}
 & .oc-heading{justify-content:space-between;min-height:56px;padding-block:10px}
 & .oc-heading .oc-muted{overflow-wrap:anywhere;text-align:right}
 & .oc-heading .oc-tag{flex:none}
 & .oc-line{border-top:1px solid var(--hair);width:100%;gap:12px;text-align:left;padding:9px 0;min-height:65px}
 & .oc-clock{width:74px;font-size:13px;text-align:right;font-variant-numeric:tabular-nums;color:#38495c;font-weight:570;flex:none;overflow-wrap:anywhere}
 & .oc-line>.oc-tag{flex:none}
 & .oc-line>svg{color:var(--muted);height:15px;width:15px}
 & .oc-title{flex:1;min-width:0;display:grid;gap:3px;overflow-wrap:anywhere}
 & .oc-staffing{display:inline-block;max-width:100%;text-wrap:balance}
 & .oc-summary>.oc-link{background:var(--ink);border-color:var(--ink);color:#fff}
 & .oc-summary>.oc-link:hover{background:#30455c}
 & .oc-title b{font-size:15px}
 & .oc-title small,& .oc-note small{display:block;font-size:13px;color:var(--muted);font-weight:440}
 & .oc-tile{position:relative;width:76px;height:44px;border-radius:8px;overflow:hidden;background:var(--fill);color:var(--fg);display:grid;place-items:center;flex:none}
 & .oc-tile .scene{display:block;width:100%;height:100%}
 & .oc-tile>svg{width:22px;height:22px}
 & .oc-tile[data-art=true]>svg{display:none}
 & .oc-copy{line-height:1.48;font-size:14px;color:var(--muted);margin-bottom:10px}
 & .oc-sides{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px;margin:13px 0 14px}
 & .oc-sides>div{background:#f7f9fb;border:1px solid #dce5eb;padding:12px;border-radius:10px;display:flex;flex-direction:column;gap:7px;min-width:0;overflow-wrap:anywhere}
 & .oc-sides span,& .oc-sides small{display:flex;align-items:center;gap:5px;font-size:13px;font-weight:550}
 & .oc-sides small{font-size:12px;margin-top:auto}
 & .oc-sides strong{font-size:clamp(17px,1.7cqw,22px);line-height:1.25;letter-spacing:-.03em}
 & .oc-sides .oc-effect{background:#effaf7;border-color:#acdcd2;color:#125f55}
 & .oc-sides .oc-proposal{background:#fffbf4;border-color:#eedcc0;color:#743f16}
 & .oc-note{align-items:flex-start;border-top:1px solid var(--hair);padding:11px 0;overflow-wrap:anywhere}
 & .oc-note svg{color:var(--sea);margin-top:2px}
 & .oc-note small{margin-top:3px}
 & .oc-warning{color:#923821;padding:11px;font-size:13px;border-radius:8px;background:#ffede3;margin-bottom:12px}
 & .oc-link{border:1px solid var(--border);border-radius:8px;width:100%;color:var(--sea);padding:10px;font-weight:610;margin-top:10px}
 & .oc-empty{padding:24px;color:var(--muted)}
 & .oc-modal{margin:auto;border:1px solid var(--border);border-radius:16px;width:530px;max-width:calc(100vw - 24px);max-height:calc(100dvh - 30px);padding:12px 21px 20px;overflow:auto;background:white;color:var(--ink);box-shadow:0 12px 70px #14273c22}
 & .oc-modal::backdrop{background:#132d40a1}
 & .oc-rail{padding:11px 18px;margin-bottom:15px}
 & .oc-rail>button,& .oc-rail>div{display:grid;grid-template-columns:146px 1fr 154px;width:100%;gap:22px;min-height:34px;text-align:left;align-items:center;font-size:13px;overflow-wrap:anywhere}
 & .oc-rail>*>span:last-child{text-align:right;color:var(--muted)}
 & .oc-axis{display:flex;justify-content:space-between;font-size:12px;color:var(--muted)}
 & .oc-axis span{width:0;white-space:nowrap;text-indent:-14px}
 & .oc-track{position:relative;align-self:stretch;background:linear-gradient(90deg,#dde7ec 1px,transparent 1px) 0 0/16.66667% 100%;border-right:1px solid #dde7ec}
 & .oc-track i{height:14px;position:absolute;top:calc(50% - 7px);background:var(--edge);border-radius:3px}
 & .oc-track .oc-point{width:10px;height:10px;transform:rotate(45deg);margin-left:-5px;top:calc(50% - 5px);border-radius:2px}
}
@container oc (max-width:1060px){
 .vssyl-oc .oc-loc{width:min(100%,240px)}
 .vssyl-oc .oc-views button{padding-inline:8px}
 .vssyl-oc .oc-details{grid-template-columns:minmax(0,1.2fr) minmax(352px,1fr)}
 .vssyl-oc .oc-details.oc-details-solo{grid-template-columns:minmax(0,1fr)}
 .vssyl-oc .oc-cell{padding-inline:5px}
 .vssyl-oc .oc-chip{font-size:12.5px}
 .vssyl-oc .oc-line{gap:8px}
 .vssyl-oc .oc-clock{width:63px}
 .vssyl-oc .oc-tile{width:60px}
 .vssyl-oc .oc-panel{padding-inline:13px}
}
@container oc (max-width:930px){
 .vssyl-oc .oc-toolbar{padding-block:15px;gap:10px}
 .vssyl-oc .oc-nav{order:4;border:0;width:100%;padding:0}
 .vssyl-oc .oc-nav .oc-control{margin-left:auto}
 .vssyl-oc .oc-rail>button,.vssyl-oc .oc-rail>div{grid-template-columns:minmax(0,28%) minmax(0,1fr);gap:16px;min-height:40px}
 .vssyl-oc .oc-rail>div>span,.vssyl-oc .oc-rail .oc-exact{display:none}
 .vssyl-oc .oc-rail{padding:8px 29px 12px 13px}
 .vssyl-oc .oc-rail>button>b{border-left:3px solid var(--edge);padding-left:6px}
 .vssyl-oc .oc-tile{width:37px;height:37px}
 .vssyl-oc .oc-tile[data-art=true]>span{display:none}
 .vssyl-oc .oc-tile[data-art=true]>svg{display:block;width:18px;height:18px}
 .vssyl-oc .oc-details{grid-template-columns:minmax(0,1fr) minmax(332px,.88fr);gap:11px}
 .vssyl-oc .oc-details.oc-details-solo{grid-template-columns:minmax(0,1fr)}
 .vssyl-oc .oc-sides>div{padding:10px}
 .vssyl-oc .oc-chip{font-size:12px}
}
@container oc (max-width:760px){
 .vssyl-oc .oc-details{grid-template-columns:minmax(0,1fr)}
 .vssyl-oc .oc-compare{grid-row:1}
 .vssyl-oc .oc-cell,.vssyl-oc .oc-month .oc-cell{min-height:65px;gap:4px;padding:9px 1px 10px}
 .vssyl-oc .oc-month .oc-cell{min-height:51px}
 .vssyl-oc .oc-dots{display:flex;gap:3px;justify-content:center;flex-wrap:wrap}
 .vssyl-oc .oc-cell .oc-chip,.vssyl-oc .oc-cell .oc-muted{display:none}
 .vssyl-oc .oc-extra-wide{display:none}
 .vssyl-oc .oc-extra-compact{display:block}
 .vssyl-oc .oc-extra,.vssyl-oc .oc-times small{font-size:10px}
 .vssyl-oc .oc-num{flex-direction:column;font-size:12px;gap:3px}
 .vssyl-oc .oc-month .oc-num{align-items:center}
 .vssyl-oc .oc-dow{font-size:12px;padding-inline:0}
 .vssyl-oc .oc-times span{font-size:10px;display:grid;gap:0}
 .vssyl-oc .oc-times svg{display:none}
 .vssyl-oc .oc-legend{font-size:12px;gap:7px 11px;padding:10px}
 .vssyl-oc .oc-zone{font-size:12px}
 .vssyl-oc .oc-head h2{font-size:20px}
}
@container oc (max-width:585px){
 .vssyl-oc .oc-axis span:nth-child(even){display:none}
 .vssyl-oc .oc-axis{font-size:11px}
 .vssyl-oc .oc-axis span{text-indent:-15px}
 .vssyl-oc .oc-rail>button,.vssyl-oc .oc-rail>div{grid-template-columns:minmax(0,36%) minmax(0,1fr);font-size:12px;gap:14px;min-height:39px}
 .vssyl-oc .oc-rail>button>b{padding-block:3px;text-wrap:balance}
 .vssyl-oc .oc-toolbar{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px 4px}
 .vssyl-oc .oc-toolbar h1{font-size:24px}
 .vssyl-oc .oc-place-actions{display:grid;grid-column:1/-1;grid-row:3;grid-template-columns:minmax(0,1fr) max-content;gap:8px;min-width:0}
 .vssyl-oc .oc-loc{width:100%;margin-left:0}
 .vssyl-oc .oc-loc select{min-width:0}
 .vssyl-oc .oc-today{display:inline-flex;height:38px;padding-inline:11px}
 .vssyl-oc .oc-add{grid-area:1/2;justify-self:end}
 .vssyl-oc .oc-nav{grid-area:2/1;gap:0}
 .vssyl-oc .oc-views{grid-area:2/2;justify-self:end}
 .vssyl-oc .oc-nav b{font-size:14px;overflow-wrap:normal}
 .vssyl-oc .oc-nav button{min-width:24px}
 .vssyl-oc .oc-views button{font-size:12px;padding-inline:5px}
 .vssyl-oc .oc-nav .oc-control{display:none}
 .vssyl-oc .oc-head{gap:6px 10px;padding-block:13px}
 .vssyl-oc .oc-head .oc-zone{width:100%;margin:0}
 .vssyl-oc .oc-sides{gap:7px}
 .vssyl-oc .oc-sides>div{padding:8px}
 .vssyl-oc .oc-sides span,.vssyl-oc .oc-sides small{font-size:11.7px}
 .vssyl-oc .oc-line{gap:7px}
 .vssyl-oc .oc-line .oc-tag{display:none}
 .vssyl-oc .oc-clock{font-size:12px;width:62px;white-space:normal}
 .vssyl-oc .oc-title b{font-size:14px}
 .vssyl-oc .oc-title small{font-size:12px}
 .vssyl-oc .oc-heading h2{font-size:18px}
 .vssyl-oc .oc-heading .oc-tag{font-size:11.5px}
 .vssyl-oc .oc-heading{gap:5px;min-height:47px}
 .vssyl-oc .oc-times span{font-size:10px;line-height:1.2}
}
@container oc (max-width:420px){
 .vssyl-oc .oc-axis span:nth-child(5),.vssyl-oc .oc-axis span:nth-child(3){display:none}
 .vssyl-oc .oc-axis span:nth-child(4){display:inline}
 .vssyl-oc .oc-axis span{white-space:normal;line-height:1.08;text-indent:0;width:44px;margin-inline:-22px;text-align:center}
}
`;

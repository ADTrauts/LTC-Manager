export const CLOCK_DETAIL_CSS = `
[data-testid="dashboard-clock-pair"][data-expanded="true"]{grid-template-columns:minmax(0,1fr)}
[data-testid="dashboard-clock-pair"][data-expanded="true"]:has(>[data-clock-detail])>.dashCard{display:none}
[data-clock-detail]{
  --ink:#1e2735;--muted:#647082;--rule:#e0e5eb;--lime:#117858;--amber:#a5540b;--clock:100px;--gap:14px;--pad:22px;--card:1fr 1.14fr 1.58fr;--line:#e1e6ed;
  grid-column:1/-1;display:flex;flex-direction:column;gap:14px;min-width:0;color:var(--ink);
  font-family:Inter,"SF Pro Text",-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;
}
[data-clock-detail] *{box-sizing:border-box}
[data-clock-detail] button,[data-clock-detail] select{font:inherit;color:inherit;cursor:pointer}
[data-clock-detail] button{display:inline-flex;align-items:center;justify-content:center;gap:8px;border:0;background:transparent;padding:0;border-radius:7px}
[data-clock-detail] button:focus-visible,[data-clock-detail] select:focus-visible{outline:3px solid #2276d9;outline-offset:2px;z-index:6}
[data-clock-detail] .ico{height:18px;width:18px}
[data-clock-detail] .inplace{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
[data-clock-detail] .inplaceTop,[data-clock-detail] .inplaceTools{display:flex;align-items:center;gap:12px;min-width:0}
[data-clock-detail] .inplaceTop{flex:1}
[data-clock-detail] .inplaceTools{margin-left:auto}
[data-clock-detail] .inplace h2{font-size:1.32rem;letter-spacing:-.025em;margin:0}
[data-clock-detail] .push{flex:1}
[data-clock-detail] .button{padding:0 15px;height:38px;border-radius:8px;border:1px solid #d8dee6;background:white;box-shadow:0 1px 2px #13274609;font-weight:550}
[data-clock-detail] .button.dark{background:#202936;border-color:#202936;color:#fff}
[data-clock-detail] .loc{position:relative;display:flex;align-items:center;max-width:285px;min-width:0}
[data-clock-detail] .loc select{appearance:none;width:100%;height:38px;padding:0 34px 0 39px;font-size:.9rem;font-weight:550;color:#293649;background:white;border-radius:8px;border:1px solid #d8dee6}
[data-clock-detail] .loc i{position:absolute;left:13px;color:#627082;pointer-events:none;display:inline-flex}
[data-clock-detail] .loc i:last-child{left:auto;right:11px}
[data-clock-detail] .summary{display:grid;grid-template-columns:1.13fr 1fr 1fr;background:white;border:1px solid #dce2e8;border-radius:14px;overflow:hidden}
[data-clock-detail] .stat{position:relative;display:flex;align-items:center;gap:16px;padding:18px 24px;text-align:left;white-space:normal;border-radius:0}
[data-clock-detail] .stat:not(:first-child):before{content:"";position:absolute;left:0;top:17%;bottom:17%;width:1px;background:#e3e8ed}
[data-clock-detail] .statBody{display:flex;flex-direction:column;gap:4px;min-width:0}
[data-clock-detail] .cap{font-size:.765rem;letter-spacing:.055em;color:#5d6e82;font-weight:630;text-transform:uppercase}
[data-clock-detail] .statBody strong{font-size:1.21rem;font-weight:655}
[data-clock-detail] .statBody small{font-size:.867rem;color:#5c6879}
[data-clock-detail] .warnstat .cap{color:#a34e0e}
[data-clock-detail] .ring{position:relative;width:57px;height:57px;display:grid;place-items:center;flex-shrink:0;border-radius:50%}
[data-clock-detail] .ring svg{position:absolute;inset:0;width:57px;height:57px}
[data-clock-detail] .keyLane{overflow:visible}
[data-clock-detail] .stages{overflow:hidden}
[data-clock-detail] .badgeIcon{width:46px;height:46px;display:grid;place-items:center;border-radius:50%;flex-shrink:0}
[data-clock-detail] .green{background:#e2f6ee;color:#0f7959}
[data-clock-detail] .slate{background:#f0f3f8;color:#576a85}
[data-clock-detail] .amber{background:#fff1dd;color:#ba5a0a}
[data-clock-detail] .panel{background:white;border:1px solid #dce1e7;border-radius:14px;position:relative}
[data-clock-detail] .stick{position:sticky;top:0;background:white;border-radius:14px 14px 0 0;z-index:12}
[data-clock-detail] .controls{display:flex;align-items:center;gap:20px;padding:16px var(--pad)}
[data-clock-detail] .days{display:flex;flex:1;align-items:stretch;min-width:0;gap:4px}
[data-clock-detail] .jump,.spacebar{position:relative;min-width:0;overflow:hidden;white-space:nowrap;border-radius:6px}
[data-clock-detail] .jump{color:var(--high);background:var(--bar);gap:8px;font-size:.891rem;font-weight:620;padding:4px 7px;min-height:40px}
[data-clock-detail] .jump.current,[data-clock-detail] .jump[aria-pressed=true]{box-shadow:inset 0 0 0 1px var(--tone)}
[data-clock-detail] .jump>i{position:absolute;height:3px;background:var(--tone);bottom:0;left:0}
[data-clock-detail] .jump b{font-size:.755rem;font-weight:640;color:white;background:var(--high);border-radius:4px;padding:2px 5px}
[data-clock-detail] .spacebar{flex:90;background:repeating-linear-gradient(127deg,#f6f7f9,#f6f7f9 5px,#e9edf1 5px,#e9edf1 6px)}
[data-clock-detail] .seg{display:flex;border:1px solid #e3e7ed;border-radius:8px;padding:3px;background:#f2f4f7;height:36px;gap:2px}
[data-clock-detail] .seg button{height:28px;padding:0 10px;border-radius:6px;color:#536176;font-weight:550}
[data-clock-detail] .seg button[aria-pressed=true]{background:white;color:#202936;box-shadow:0 1px 4px #253d5725}
[data-clock-detail] .lanes{display:grid;grid-template-columns:var(--clock) var(--card);column-gap:var(--gap);padding-right:var(--pad)}
[data-clock-detail] .cols{display:grid;background:#f9fafc;border-block:1px solid #e4e8ee}
[data-clock-detail] .cols>div{display:flex;align-items:center;gap:8px;height:44px;font-size:.88rem;font-weight:590;color:#435063}
[data-clock-detail] .cols>div:first-child{justify-content:flex-end}
[data-clock-detail] .cols .text{margin-left:auto;color:#335e90;background:none}
[data-clock-detail] .fold{width:100%;min-height:52px;padding:6px var(--pad) 6px 0;display:grid;grid-template-columns:var(--clock) 146px 1fr 1fr auto auto 20px;text-align:left;gap:var(--gap);border-bottom:1px solid #e9edf3;border-radius:0}
[data-clock-detail] .foldTime{font-weight:500;font-size:.814rem;color:#617185;text-align:right}
[data-clock-detail] .foldName{display:flex;align-items:center;gap:9px;color:var(--deep);font-weight:640}
[data-clock-detail] .foldRange,[data-clock-detail] .foldMeta{color:#5e6d80;font-size:.875rem}
[data-clock-detail] .period{padding:19px 0;position:relative}
[data-clock-detail] .timeGrid{position:relative;grid-template-rows:var(--height)}
[data-clock-detail] .tick,[data-clock-detail] .needle{position:absolute;left:calc(var(--clock) + var(--gap));right:var(--pad);pointer-events:none;height:0}
[data-clock-detail] .tick{border-top:1px solid var(--line)}
[data-clock-detail] .tick.half{border-top:1px dashed #e8edf2}
[data-clock-detail] .tick time,[data-clock-detail] .needle time{position:absolute;right:calc(100% + var(--gap));top:0;transform:translateY(-53%);font-size:.81rem;white-space:nowrap;color:#5c687c}
[data-clock-detail] .tick.nearNow time{visibility:hidden}
[data-clock-detail] .milestone{z-index:4}
@media(min-width:701px){
  [data-clock-detail] .scenery>strong,[data-clock-detail] .scenery>span:not(.foldBtn){position:relative;z-index:2;background:var(--pale)}
  [data-clock-detail] .scenery>span.dayBadge{background:var(--bar)}
  [data-clock-detail] .phaseBox>span{position:relative;z-index:2;background:white}
  [data-clock-detail] .phaseBox.present>span{background:var(--wash)}
}
[data-clock-detail] .needle{z-index:1;border-top:1.8px solid #ea5a18}
[data-clock-detail] .needle time{font-weight:630;padding:5px 8px;color:white;border-radius:6px;background:#d94b0b}
[data-clock-detail] .needle b{position:absolute;left:0;top:-1px;width:10px;height:10px;border-radius:50%;background:#ea5a18;border:1px solid #fff;transform:translate(-46%,-50%)}
[data-clock-detail] .scenery,[data-clock-detail] .phaseBox,[data-clock-detail] .milestone{border:1px solid var(--edge);border-radius:10px;position:relative;min-width:0}
[data-clock-detail] .scenery{display:flex;align-items:center;flex-flow:column;justify-content:flex-start;background:var(--pale);color:var(--deep);margin-block:4px;padding-top:46px;gap:8px;overflow:hidden}
[data-clock-detail] .scenery .scene{position:absolute;width:100%;height:min(52%,182px);bottom:0;left:0;pointer-events:none}
[data-clock-detail] .scenery .sky .ico{width:33px;height:33px;color:var(--tone)}
[data-clock-detail] .scenery strong{font-size:1.35rem;font-weight:660}
[data-clock-detail] .scenery .foldBtn{position:absolute;right:12px;top:12px}
[data-clock-detail] .dayBadge,[data-clock-detail] .tag{display:inline-flex;align-items:center;gap:5px;padding:4px 7px;border-radius:5px;font-size:.77rem;font-weight:590}
[data-clock-detail] .dayBadge{background:var(--bar);color:var(--high);margin-top:10px}
[data-clock-detail] .stages,[data-clock-detail] .keyLane{position:relative;min-width:0}
[data-clock-detail] .phaseBox{position:absolute;right:0;left:0;display:flex;align-items:center;text-align:left;box-shadow:inset 3px 0 var(--tone);background:linear-gradient(100deg,var(--wash),white 68%);padding:0 15px 0 18px;gap:12px}
[data-clock-detail] .phaseBox.present{border-color:var(--tone);background:var(--wash)}
[data-clock-detail] .stageIcon{width:32px;height:32px;display:grid;place-items:center;border-radius:50%}
[data-clock-detail] .stageText,[data-clock-detail] .stageEnd,[data-clock-detail] .mName{display:flex;flex-direction:column;align-items:flex-start;gap:5px;min-width:0}
[data-clock-detail] .stageEnd{align-items:flex-end;margin-left:auto}
[data-clock-detail] .spine{position:absolute;left:15px;top:0;bottom:0;width:1.5px;background:#d9e1eb}
[data-clock-detail] .link{position:absolute;left:15px;width:28px;height:1px;overflow:visible}
[data-clock-detail] .mark{height:11px;width:11px;border-radius:2px;position:absolute;transform:translate(-50%,-50%) rotate(45deg);background:currentColor;box-shadow:0 0 0 2px white;z-index:3}
[data-clock-detail] .done{color:var(--lime)}
[data-clock-detail] .delay,[data-clock-detail] .missing{color:#b65b0f}
[data-clock-detail] .future{color:#62738b}
[data-clock-detail] .due,[data-clock-detail] .active{color:#246db3}
[data-clock-detail] .milestone{position:absolute;z-index:3;left:42px;right:0;height:70px;display:flex;align-items:center;text-align:left;padding:0 11px 0 14px;gap:12px;background:#fff;color:var(--ink)}
[data-clock-detail] .milestone.delay,[data-clock-detail] .milestone.missing{border-color:#f0c692;background:#fffcf7}
[data-clock-detail] .mTime{font-size:.85rem;font-weight:590;color:var(--high);background:var(--pale);padding:5px 7px;border-radius:5px}
[data-clock-detail] .milestone .tag{margin-left:auto}
[data-clock-detail] .tag.done{background:#e4f6ed;color:#116c50}
[data-clock-detail] .tag.missing,[data-clock-detail] .tag.delay{background:#fff0dc;color:#994a08}
[data-clock-detail] .tag.future{background:#f1f4f8;color:#55667d}
[data-clock-detail] .tag.active,[data-clock-detail] .tag.due{background:#e5f1ff;color:#1c609e}
[data-clock-detail] .breakrow{display:flex;align-items:center;gap:12px;font-size:.835rem;background:repeating-linear-gradient(128deg,#f9fafb,#f9fafb 5px,#f1f4f7 5px,#f1f4f7 6px);color:#58687e;min-height:41px;border-block:1px solid #e8edf1;padding-left:calc(var(--clock) + var(--gap))}
[data-clock-detail] footer{display:flex;padding:10px var(--pad);border-top:1px solid var(--line);color:#647388;font-size:.84rem}
[data-clock-detail] .legend{display:flex;gap:20px}
[data-clock-detail] .matrixhead{display:flex;justify-content:space-between;align-items:center;padding:14px var(--pad);background:#f9fafc;border-block:1px solid #e4e8ee}
[data-clock-detail] .unitrow{display:grid;grid-template-columns:1.1fr repeat(var(--cols,3),1fr);align-items:center;border-bottom:1px solid var(--line);padding:5px var(--pad);gap:10px;min-height:51px}
[data-clock-detail] .unitrow button{justify-content:flex-start;text-align:left;min-height:42px;padding:0 5px}
[data-clock-detail] .mobileTitle{display:none}
[data-clock-detail] .blue{background:#e3efff;color:#276eb8}
dialog.clockDetailSheet{padding:0;border:1px solid #d9e0e7;border-radius:16px;box-shadow:0 16px 64px #1e2e4730;width:min(548px,100% - 24px);max-height:calc(100dvh - 38px);color:#1e2735;overflow:hidden;font-family:Inter,"SF Pro Text",-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif}
dialog.clockDetailSheet .ico,dialog.clockDetailSheet svg.ico{width:18px;height:18px;flex-shrink:0;display:block}
dialog.clockDetailSheet button{display:inline-flex;align-items:center;gap:8px;border:0;background:transparent;font:inherit;color:inherit;cursor:pointer}
dialog.clockDetailSheet .detailRow{justify-content:flex-start}
dialog.clockDetailSheet .detailRow .tag{margin-left:auto}
dialog.clockDetailSheet .detailRow>span:first-child{min-width:0;flex:1}
dialog.clockDetailSheet[open]{display:flex;flex-direction:column}
dialog.clockDetailSheet::backdrop{background:#15223052}
dialog.clockDetailSheet .dialogHead{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:20px 18px 18px 24px;border-bottom:1px solid #e1e6ed}
dialog.clockDetailSheet .dialogHead h2{font-size:1.38rem;margin:0}
dialog.clockDetailSheet .eyebrow{display:block;font-size:.759rem;letter-spacing:.04em;margin-bottom:6px;color:#5d6e82;font-weight:630;text-transform:uppercase}
dialog.clockDetailSheet .inside{display:flex;flex-direction:column;gap:17px;padding:20px 24px 24px;overflow-y:auto}
dialog.clockDetailSheet .note{font-size:.927rem;line-height:1.55;color:#56657a;margin:0}
dialog.clockDetailSheet .keySummary{display:flex;justify-content:space-between;background:var(--wash,#f5faff);border:1px solid var(--edge,#bdd8f2);border-radius:9px;padding:16px 18px;gap:10px}
dialog.clockDetailSheet .keySummary span{display:flex;flex-direction:column;gap:6px}
dialog.clockDetailSheet .keySummary b{font-size:1.055rem}
dialog.clockDetailSheet .detailRow{width:100%;display:flex;align-items:center;justify-content:space-between;gap:12px;text-align:left;border:0;border-bottom:1px solid #e7ebf0;background:transparent;border-radius:0;padding:13px 4px}
dialog.clockDetailSheet .detailRow span:first-child{display:flex;flex-direction:column;gap:4px}
dialog.clockDetailSheet .switches{display:flex;gap:5px}
dialog.clockDetailSheet .switches button{padding:8px 11px;border:0;background:transparent;border-radius:7px}
dialog.clockDetailSheet .switches .selected{color:#fff;background:#202936}
dialog.clockDetailSheet .recordTitle{display:flex;align-items:center;justify-content:space-between;gap:12px}
dialog.clockDetailSheet .tag{display:inline-flex;align-items:center;gap:5px;padding:4px 7px;border-radius:5px;font-size:.77rem;font-weight:590}
dialog.clockDetailSheet .tag.done{background:#e4f6ed;color:#116c50}
dialog.clockDetailSheet .tag.missing,dialog.clockDetailSheet .tag.delay{background:#fff0dc;color:#994a08}
dialog.clockDetailSheet .tag.future{background:#f1f4f8;color:#55667d}
dialog.clockDetailSheet .icon{height:34px;width:34px;border:0;background:transparent;border-radius:7px}
@media(max-width:1024px){
  [data-clock-detail] .milestone{gap:8px;padding-inline:8px}
  [data-clock-detail] .mName b,[data-clock-detail] .mName small,[data-clock-detail] .tag{overflow:hidden;text-overflow:ellipsis;max-width:100%}
  [data-clock-detail] .milestone .tag{flex-shrink:1;min-width:0}
}
@media(max-width:959px){
  [data-clock-detail] .summary{grid-template-columns:1fr 1fr}
  [data-clock-detail] .stat.nowstat{grid-column:1/-1}
}
@media(max-width:700px){
  [data-clock-detail]{--pad:12px;--clock:63px}
  [data-clock-detail] .summary{grid-template-columns:1fr 1fr;margin-bottom:12px}
  [data-clock-detail] .stat{padding:12px 14px;gap:10px}
  [data-clock-detail] .stat.nowstat{grid-column:1/-1;border-bottom:1px solid var(--line)}
  [data-clock-detail] .stat:nth-child(2):before{display:none}
  [data-clock-detail] .statBody strong{font-size:1rem}
  [data-clock-detail] .controls{flex-direction:column-reverse;align-items:stretch;padding:12px;gap:12px}
  [data-clock-detail] .seg{width:100%;height:38px}
  [data-clock-detail] .seg button{flex:1;height:30px}
  [data-clock-detail] .seg span{display:inline}
  [data-clock-detail] .days{width:100%}
  [data-clock-detail] .jump{font-size:.808rem;min-height:36px;padding-inline:4px}
  [data-clock-detail] .jump span{overflow:visible;white-space:nowrap}
  [data-clock-detail] .spacebar{display:none}
  [data-clock-detail] .cols.lanes{display:flex;justify-content:space-between;align-items:center;padding:0 var(--pad)}
  [data-clock-detail] .cols>div:not(:last-child){display:none}
  [data-clock-detail] .cols>div:last-child{width:100%;height:39px}
  [data-clock-detail] .fold{grid-template-columns:1fr auto auto 17px;padding-inline:12px}
  [data-clock-detail] .foldTime,[data-clock-detail] .foldRange{display:none}
  [data-clock-detail] .timeGrid{display:flex;flex-direction:column;padding:10px}
  [data-clock-detail] .tick,[data-clock-detail] .spine,[data-clock-detail] .mark,[data-clock-detail] .link{display:none}
  [data-clock-detail] .scenery{order:1;flex-flow:row;min-height:66px;padding:12px;justify-content:flex-start}
  [data-clock-detail] .stages{order:2}
  [data-clock-detail] .needle{order:3}
  [data-clock-detail] .keyLane{order:4}
  [data-clock-detail] .scenery .scene{position:absolute;right:0;left:auto;width:118px;height:100%;opacity:.65}
  [data-clock-detail] .scenery strong{display:block;position:relative;z-index:1;font-size:1.05rem;color:var(--deep)}
  [data-clock-detail] .scenery>span{position:relative;z-index:1;color:var(--high)}
  [data-clock-detail] .scenery>.dayBadge{display:none}
  [data-clock-detail] .mTime{white-space:nowrap}
  [data-clock-detail] .phaseBox,[data-clock-detail] .milestone{position:relative!important;left:auto;right:auto;top:auto!important;height:auto!important;width:100%}
  [data-clock-detail] .stages,[data-clock-detail] .keyLane{display:flex;flex-direction:column;gap:7px}
  [data-clock-detail] .needle{position:relative;left:auto;right:auto;top:auto!important;border-top:0;height:22px;display:flex;align-items:center;gap:7px}
  [data-clock-detail] .needle b{position:relative;transform:none;flex:1;height:4px;border-radius:6px;background:linear-gradient(to right,#e25616 0 var(--elapsed),#e5e9ef var(--elapsed) 100%)}
  [data-clock-detail] .needle time{position:static;transform:none}
  [data-clock-detail] .needle time:before{content:"Now · "}
  [data-clock-detail] .unitrow.titles{display:none}
  [data-clock-detail] .unitrow{display:flex;flex-direction:column;align-items:stretch;padding:6px 12px 11px}
  [data-clock-detail] .mobileTitle{display:inline;color:#4b596d;font-size:.85rem;margin-right:auto}
  [data-clock-detail] .inplace{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;width:100%}
  [data-clock-detail] .inplaceTop,[data-clock-detail] .inplaceTools{width:100%}
  [data-clock-detail] .inplace h2{flex:1;min-width:0}
  [data-clock-detail] .inplaceTools{margin-left:0}
  [data-clock-detail] .loc{flex:1;max-width:none;min-width:0}
  [data-clock-detail] .loc select{text-overflow:ellipsis}
  [data-clock-detail] .inplaceTools .button{flex-shrink:0;min-height:39px}
  [data-clock-detail] .breakrow{display:flex}
}
@media(max-width:440px){
  [data-clock-detail] .fold{grid-template-columns:minmax(0,1fr) auto 17px;gap:4px 8px}
  [data-clock-detail] .foldName{grid-area:1/1}
  [data-clock-detail] .foldMeta{grid-area:2/1;font-size:.76rem;line-height:1.2}
  [data-clock-detail] .fold>.tag{grid-area:1/2/3/3;white-space:nowrap;max-width:none;overflow:visible}
  [data-clock-detail] .fold>.ico{grid-area:1/3/3/4}
}
@media(min-width:701px) and (max-height:750px){
  [data-clock-detail] .period{padding-block:14px}
  [data-clock-detail] .scenery{padding-top:21px}
}
`;

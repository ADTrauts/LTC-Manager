export const CLOCK_PAIR_CSS = `
[data-testid="dashboard-clock-pair"]{
  --ink:#1e2735;
  --panelBorder:#dce3e8;
  display:grid;
  grid-template-columns:minmax(0,2.04fr) minmax(315px,1fr);
  gap:16px;
  align-items:stretch;
  width:100%;
  min-width:0;
  color:var(--ink);
  font-family:Inter,"SF Pro Text",-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;
  font-size:16px;
  -webkit-font-smoothing:antialiased;
  box-sizing:border-box;
}
[data-testid="dashboard-clock-pair"] *,
[data-testid="dashboard-clock-pair"] *::before,
[data-testid="dashboard-clock-pair"] *::after{box-sizing:border-box}
[data-testid="dashboard-clock-pair"] h2,
[data-testid="dashboard-clock-pair"] p{margin:0}
[data-testid="dashboard-clock-pair"] button,
[data-testid="dashboard-clock-pair"] a.alrow,
[data-testid="dashboard-clock-pair"] .timeRow,
[data-testid="dashboard-clock-pair"] .alrow,
[data-testid="dashboard-clock-pair"] .miniPart{
  font-family:inherit;
  font-size:.89rem;
  font-weight:550;
  line-height:1.2;
  color:inherit;
  letter-spacing:-.006em;
  display:flex;
  align-items:center;
  justify-content:center;
  gap:8px;
  border:0;
  background:transparent;
  padding:0;
  border-radius:7px;
  text-decoration:none;
  font-variant-numeric:tabular-nums;
}
[data-testid="dashboard-clock-pair"] button,
[data-testid="dashboard-clock-pair"] a.alrow{cursor:pointer}
[data-testid="dashboard-clock-pair"] button:focus-visible,
[data-testid="dashboard-clock-pair"] a.alrow:focus-visible,
[data-testid="dashboard-clock-pair"] .cardLink:focus-visible{outline:3px solid #2276d9;outline-offset:-2px;z-index:6}
[data-testid="dashboard-clock-pair"] svg{flex-shrink:0;display:block}
[data-testid="dashboard-clock-pair"] .ico{height:18px;width:18px}
[data-testid="dashboard-clock-pair"] time,
[data-testid="dashboard-clock-pair"] button{font-variant-numeric:tabular-nums}
[data-testid="dashboard-clock-pair"] .dashCard{
  border-radius:13px;
  border:1px solid var(--panelBorder);
  box-shadow:0 2px 5px #122f4605,0 1px 2px #122f4604;
  background:white;
  overflow:hidden;
  min-width:0;
  padding:0 19px 18px;
  color:var(--ink);
}
[data-testid="dashboard-clock-pair"] .dashCard.attention{padding-bottom:9px}
[data-testid="dashboard-clock-pair"] .blockTop{display:flex;align-items:center;height:59px;gap:12px}
[data-testid="dashboard-clock-pair"] .blockTop h2{font-weight:650;font-size:1.106rem;letter-spacing:-.023em;color:var(--ink)}
[data-testid="dashboard-clock-pair"] .cardLink{color:inherit;font:inherit;letter-spacing:inherit;text-decoration:none;border-radius:4px}
[data-testid="dashboard-clock-pair"] .push{flex:1}
[data-testid="dashboard-clock-pair"] .text{color:#566579;font-size:.845rem;gap:6px;padding:0 3px;font-weight:550}
[data-testid="dashboard-clock-pair"] .text:hover{background:#eff2f6}
[data-testid="dashboard-clock-pair"] .actLink,[data-testid="dashboard-clock-pair"] .backNow{color:#196962}
[data-testid="dashboard-clock-pair"] .widen{
  height:31px;padding:0 10px;font-size:.822rem;gap:6px;font-weight:550;
  border:1px solid #d8dee6;background:white;box-shadow:0 1px 2px #13274609;border-radius:8px;letter-spacing:-.01em;
}
[data-testid="dashboard-clock-pair"] .widen:hover{background:#eff2f6}
[data-testid="dashboard-clock-pair"] .widen .ico,[data-testid="dashboard-clock-pair"] .serv .ico{width:15px;height:15px}
[data-testid="dashboard-clock-pair"] .seeall{width:100%;margin-top:8px;justify-content:center}
[data-testid="dashboard-clock-pair"] .miniStrip{display:flex;gap:4px}
[data-testid="dashboard-clock-pair"] .miniJump{
  border-radius:6px;position:relative;background:var(--bar);color:var(--high);
  font-weight:590;font-size:.87rem;height:38px;overflow:hidden;gap:8px;min-width:0;flex:1 1 0%;
}
[data-testid="dashboard-clock-pair"] .miniJump:hover{background:var(--hover)}
[data-testid="dashboard-clock-pair"] .miniJump .ico{width:18px;height:18px}
[data-testid="dashboard-clock-pair"] .miniJump[aria-pressed="true"]{box-shadow:inset 0 0 0 1px var(--tone)}
[data-testid="dashboard-clock-pair"] .miniJump>.ico:last-child{width:16px;color:#147756}
[data-testid="dashboard-clock-pair"] .miniJump>i{position:absolute;bottom:0;left:1px;height:3px;background:var(--tone);border-radius:0 4px 4px 0}
[data-testid="dashboard-clock-pair"] .nowDot{width:6px;height:6px;border-radius:50%;background:var(--tone);flex:0 0 auto}
[data-testid="dashboard-clock-pair"] .timegap{flex:90;border-radius:5px;background:repeating-linear-gradient(127deg,#f6f8f9,#f6f8f9 5px,#e9edf1 5px,#e9edf1 6px)}
[data-testid="dashboard-clock-pair"] .miniBody{display:grid;grid-template-columns:29% minmax(0,1fr);gap:18px;min-height:231px;margin-top:15px}
[data-testid="dashboard-clock-pair"] .miniPart{
  border-radius:10px;border:1px solid var(--edge);background:var(--pale);position:relative;overflow:hidden;
  display:flex;flex-direction:column;justify-content:flex-start;align-items:center;padding-top:17px;gap:5px;
  color:var(--high);min-width:0;width:100%;text-align:center;
}
[data-testid="dashboard-clock-pair"] button.miniPart:hover{background:var(--pale);border-color:var(--tone)}
[data-testid="dashboard-clock-pair"] .miniPart .scene{position:absolute;bottom:0;width:100%;height:44%;pointer-events:none}
[data-testid="dashboard-clock-pair"] .miniPart>.sky .ico{height:26px;width:26px;color:var(--tone)}
[data-testid="dashboard-clock-pair"] .miniPart strong{font-size:1.21rem;color:var(--deep);letter-spacing:-.02em;position:relative;z-index:1}
[data-testid="dashboard-clock-pair"] .miniPart small{font-size:.825rem;font-weight:515;white-space:normal;position:relative;z-index:1}
[data-testid="dashboard-clock-pair"] .stageState{
  margin-top:5px;display:inline-flex;align-items:center;gap:5px;font-size:.772rem;background:var(--bar);
  padding:5px 7px;border-radius:5px;font-weight:610;z-index:1;max-width:98%;white-space:normal;position:relative;
}
[data-testid="dashboard-clock-pair"] .stageState .ico{width:14px;height:14px}
[data-testid="dashboard-clock-pair"] .sky{display:inline-flex;position:relative;z-index:1}
[data-testid="dashboard-clock-pair"] .miniRail{
  position:relative;display:flex;flex-direction:column;justify-content:space-between;
  --tcol:80px;--railPadding:8px;--rGap:12px;min-width:0;
}
[data-testid="dashboard-clock-pair"] .miniRail:before{
  content:"";position:absolute;top:25px;bottom:25px;
  left:calc(var(--tcol) + var(--rGap) + var(--railPadding) + 11px);
  border-left:1px solid #d5dfe8;
}
[data-testid="dashboard-clock-pair"] .miniRail.empty:before{display:none}
[data-testid="dashboard-clock-pair"] .emptyPart{margin:8px 0 12px;font-size:.927rem;line-height:1.5;color:#56657a}
[data-testid="dashboard-clock-pair"] .timeRow{
  gap:var(--rGap);padding:0 var(--railPadding);position:relative;min-height:48px;width:100%;
  justify-content:flex-start;flex:1;border-radius:7px;text-align:left;font-weight:550;
}
[data-testid="dashboard-clock-pair"] button.timeRow:hover{background:#f8fafc}
[data-testid="dashboard-clock-pair"] .timeRow time,[data-testid="dashboard-clock-pair"] .nowLine time{
  width:var(--tcol);font-size:.842rem;font-weight:520;text-align:right;color:#546579;flex-shrink:0;
}
[data-testid="dashboard-clock-pair"] .timeRow b{font-size:.941rem;letter-spacing:-.015em;font-weight:600;white-space:normal;text-align:left}
[data-testid="dashboard-clock-pair"] .timeRow>.ico{width:15px;color:#8392a3;margin-left:0}
[data-testid="dashboard-clock-pair"] .timeBullet{
  background:white;box-shadow:0 0 0 3px white;display:grid;place-items:center;flex-shrink:0;width:23px;height:23px;z-index:2;
}
[data-testid="dashboard-clock-pair"] .timeBullet .ico{width:18px;height:18px}
[data-testid="dashboard-clock-pair"] .timeBullet.done{color:#11815c}
[data-testid="dashboard-clock-pair"] .timeBullet.delay,[data-testid="dashboard-clock-pair"] .timeBullet.missing{color:#b9620c}
[data-testid="dashboard-clock-pair"] .timeBullet.elapsed,[data-testid="dashboard-clock-pair"] .timeBullet.future{color:#7a8a9c}
[data-testid="dashboard-clock-pair"] .timeBullet.active,[data-testid="dashboard-clock-pair"] .timeBullet.due{color:var(--high)}
[data-testid="dashboard-clock-pair"] .fraction{font-size:.804rem;margin-left:auto;color:#637287;font-weight:510;flex-shrink:0}
[data-testid="dashboard-clock-pair"] .fraction.done,[data-testid="dashboard-clock-pair"] .fraction.delay,[data-testid="dashboard-clock-pair"] .fraction.missing{padding:4px 8px;border-radius:5px;font-weight:610}
[data-testid="dashboard-clock-pair"] .fraction.done{color:#117355;background:#e0f5ed}
[data-testid="dashboard-clock-pair"] .fraction.delay,[data-testid="dashboard-clock-pair"] .fraction.missing{background:#ffefdc;color:#a3500c}
[data-testid="dashboard-clock-pair"] .nowLine{gap:10px;padding:0 var(--railPadding);position:relative;height:24px;background:white;line-height:1;display:flex;align-items:center;flex:0 0 auto}
[data-testid="dashboard-clock-pair"] .nowLine time{font-size:.783rem;letter-spacing:-.015em;background:#dd510c;text-align:center;color:white;font-weight:630;border-radius:5px;padding:5px 0}
[data-testid="dashboard-clock-pair"] .nowLine span{height:1.6px;background:#f27539;flex:1;position:relative}
[data-testid="dashboard-clock-pair"] .nowLine span:before{content:"";width:9px;height:9px;background:#e75b15;border-radius:50%;position:absolute;top:50%;left:13px;transform:translate(-50%,-50%)}
[data-testid="dashboard-clock-pair"] .nowLine b{font-size:.766rem;color:#c7480a;font-weight:645}
[data-testid="dashboard-clock-pair"] .count{color:#9c4b0b;background:#fff0dc;padding:3px 8px;border-radius:6px;font-weight:640;font-size:.82rem}
[data-testid="dashboard-clock-pair"] a.alrow,
[data-testid="dashboard-clock-pair"] .alrow{
  min-height:94px;width:100%;padding:12px 1px;border-top:1px solid #e7ebf0;border-radius:0;
  text-align:left;justify-content:flex-start;gap:13px;white-space:normal;font-weight:550;
}
[data-testid="dashboard-clock-pair"] a.alrow:hover{background:#fafbfc}
[data-testid="dashboard-clock-pair"] .alico{display:grid;place-items:center;border-radius:9px;flex-shrink:0;height:35px;width:35px;align-self:flex-start;margin-top:3px}
[data-testid="dashboard-clock-pair"] .alico .ico{width:18px;height:18px}
[data-testid="dashboard-clock-pair"] .alico.org{background:#ffede2;color:#c84f15}
[data-testid="dashboard-clock-pair"] .alico.sand{background:#fff3db;color:#a1660d}
[data-testid="dashboard-clock-pair"] .alico.cool{background:#ecf2f7;color:#577386}
[data-testid="dashboard-clock-pair"] .alrow>span:nth-child(2){display:flex;flex-direction:column;gap:4px;min-width:0}
[data-testid="dashboard-clock-pair"] .alrow strong{font-size:.933rem;letter-spacing:-.012em}
[data-testid="dashboard-clock-pair"] .alrow small,[data-testid="dashboard-clock-pair"] .alrow em{font-size:.838rem;line-height:1.3;font-weight:450;color:#536276;font-style:normal}
[data-testid="dashboard-clock-pair"] .alrow em{font-size:.795rem;color:#637184}
[data-testid="dashboard-clock-pair"] .org+span em{color:#ab4b0f}
[data-testid="dashboard-clock-pair"] .sand+span em{color:#9b5c12}
[data-testid="dashboard-clock-pair"] .alrow>.ico{margin-left:auto;color:#8897a8;width:16px;height:16px}
[data-testid="dashboard-clock-pair"] .fallback{padding:0 0 8px;font-size:.927rem;line-height:1.5;color:#56657a}
[data-testid="dashboard-clock-pair"] .fallback p+p{margin-top:8px}
[data-testid="dashboard-clock-pair"] .ritem{display:flex;align-items:center;justify-content:space-between;gap:8px 22px;flex-wrap:wrap;color:#53627a;font-size:.815rem;font-weight:500;border-top:1px solid #e5eaf1;margin-top:14px;padding-top:12px;line-height:1.45}
[data-testid="dashboard-clock-pair"] .ritem>span{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px}
[data-testid="dashboard-clock-pair"] .ritem strong{font-weight:640;color:#25364c}
[data-testid="dashboard-clock-pair"] .ritem b{color:#14604a;background:#e0f5ed;border-radius:5px;padding:2px 7px;font-weight:640}
[data-testid="dashboard-clock-pair"] .ritem b:is([data-tone=late],[data-tone=attention]){color:#9b4300;background:#fff0df}
@media(max-width:1270px){
  [data-testid="dashboard-clock-pair"]{gap:13px}
  [data-testid="dashboard-clock-pair"] .dashCard{padding-inline:15px}
  [data-testid="dashboard-clock-pair"] .miniBody{gap:12px}
  [data-testid="dashboard-clock-pair"] .miniRail{--rGap:8px;--tcol:73px;--railPadding:4px}
  [data-testid="dashboard-clock-pair"] .timeRow b{font-size:.891rem}
  [data-testid="dashboard-clock-pair"] .timeRow time{font-size:.83rem}
  [data-testid="dashboard-clock-pair"] a.alrow,
  [data-testid="dashboard-clock-pair"] .alrow{gap:9px}
  [data-testid="dashboard-clock-pair"] .alrow small{font-size:.815rem}
  [data-testid="dashboard-clock-pair"] .miniPart small{font-size:.775rem}
  [data-testid="dashboard-clock-pair"] .stageState{font-size:.74rem}
}
@media(max-width:1120px){
  [data-testid="dashboard-clock-pair"] .miniBody{gap:14px}
}
@media(max-width:959px){
  [data-testid="dashboard-clock-pair"]{grid-template-columns:1fr}
  [data-testid="dashboard-clock-pair"] .miniBody{grid-template-columns:27% minmax(0,1fr);gap:20px}
  [data-testid="dashboard-clock-pair"] .miniRail{--rGap:13px;--tcol:78px;--railPadding:7px}
  [data-testid="dashboard-clock-pair"] .actionRows{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
  [data-testid="dashboard-clock-pair"] a.alrow,
  [data-testid="dashboard-clock-pair"] .alrow{padding-block:10px}
  [data-testid="dashboard-clock-pair"] .alico{width:28px;height:28px}
  [data-testid="dashboard-clock-pair"] a.alrow>.ico,
  [data-testid="dashboard-clock-pair"] .alrow>.ico{display:none}
  [data-testid="dashboard-clock-pair"] .miniPart small{font-size:.854rem}
  [data-testid="dashboard-clock-pair"] .stageState{font-size:.81rem}
}
@media(max-width:760px){
  [data-testid="dashboard-clock-pair"] .blockTop{height:54px}
  [data-testid="dashboard-clock-pair"] .miniRail{--rGap:8px;--tcol:70px;--railPadding:3px}
  [data-testid="dashboard-clock-pair"] .miniBody{gap:12px}
  [data-testid="dashboard-clock-pair"] .timeRow b{font-size:.845rem}
  [data-testid="dashboard-clock-pair"] .stageState{font-size:.731rem}
  [data-testid="dashboard-clock-pair"] .miniPart small{font-size:.767rem}
  [data-testid="dashboard-clock-pair"] .miniPart .scene{height:35%}
  [data-testid="dashboard-clock-pair"] .actionRows{display:block}
  [data-testid="dashboard-clock-pair"] a.alrow,
  [data-testid="dashboard-clock-pair"] .alrow{min-height:0}
  [data-testid="dashboard-clock-pair"] a.alrow>.ico,
  [data-testid="dashboard-clock-pair"] .alrow>.ico{display:block}
  [data-testid="dashboard-clock-pair"] .alico{width:34px;height:34px}
}
@media(min-width:601px){
  [data-testid="dashboard-clock-pair"] .miniPart .scene{left:0}
}
@media(max-width:600px){
  [data-testid="dashboard-clock-pair"] .ritem{font-size:.79rem;gap:7px;margin-top:10px;padding-top:9px}
  [data-testid="dashboard-clock-pair"] .blockTop{gap:6px;height:51px}
  [data-testid="dashboard-clock-pair"] .blockTop h2{font-size:1rem}
  [data-testid="dashboard-clock-pair"] .blockTop .text{font-size:.8rem}
  [data-testid="dashboard-clock-pair"] .blockTop .serv{font-size:.78rem}
  [data-testid="dashboard-clock-pair"] .blockTop .serv .ico{display:none}
  [data-testid="dashboard-clock-pair"] .blockTop .button{font-size:.77rem;padding:0 7px;gap:4px}
  [data-testid="dashboard-clock-pair"] .blockTop .widen .ico{width:14px}
  [data-testid="dashboard-clock-pair"] .dashCard{padding-inline:12px;padding-bottom:12px}
  [data-testid="dashboard-clock-pair"] .miniBody{display:flex;flex-direction:column;margin-top:9px;gap:6px}
  [data-testid="dashboard-clock-pair"] .miniPart{flex-direction:row;min-height:61px;padding:8px 11px;gap:8px;flex-wrap:wrap;align-items:center;justify-content:flex-start;text-align:left}
  [data-testid="dashboard-clock-pair"] .miniPart .scene{width:106px;right:0;left:auto;height:100%;opacity:.58}
  [data-testid="dashboard-clock-pair"] .miniPart>.sky .ico{width:22px;height:22px}
  [data-testid="dashboard-clock-pair"] .miniPart strong{font-size:1rem}
  [data-testid="dashboard-clock-pair"] .miniPart small{display:none}
  [data-testid="dashboard-clock-pair"] .miniPart .stageState{font-size:.733rem;padding:4px 6px;margin:0}
  [data-testid="dashboard-clock-pair"] .miniRail{--tcol:65px;--rGap:6px;--railPadding:0px;min-height:194px}
  [data-testid="dashboard-clock-pair"] .miniRail:before{top:21px;bottom:21px}
  [data-testid="dashboard-clock-pair"] .miniJump{height:34px;gap:4px;font-size:.794rem}
  [data-testid="dashboard-clock-pair"] .miniJump .ico{width:16px;height:16px}
  [data-testid="dashboard-clock-pair"] .miniJump .ico:last-child,[data-testid="dashboard-clock-pair"] .timegap{display:none}
  [data-testid="dashboard-clock-pair"] .timeRow{min-height:41px}
  [data-testid="dashboard-clock-pair"] .timeRow b{font-size:.812rem}
  [data-testid="dashboard-clock-pair"] .timeRow time{font-size:.751rem}
  [data-testid="dashboard-clock-pair"] .timeRow .ico{width:16px}
  [data-testid="dashboard-clock-pair"] .timeRow>.ico{width:13px}
  [data-testid="dashboard-clock-pair"] .nowLine{gap:5px}
  [data-testid="dashboard-clock-pair"] .nowLine time{font-size:.705rem}
  [data-testid="dashboard-clock-pair"] .fraction{font-size:.753rem}
  [data-testid="dashboard-clock-pair"] .fraction.done,[data-testid="dashboard-clock-pair"] .fraction.delay,[data-testid="dashboard-clock-pair"] .fraction.missing{padding:4px 5px}
  [data-testid="dashboard-clock-pair"] .blockTop .backNow{display:none}
  [data-testid="dashboard-clock-pair"] .miniStrip{gap:3px}
}
@media(max-width:470px){
  [data-testid="dashboard-clock-pair"] .timeRow .fraction{font-size:.724rem}
}
@media(max-width:395px){
  [data-testid="dashboard-clock-pair"] .timeRow>.ico{display:none}
  [data-testid="dashboard-clock-pair"] .timeRow b{font-size:.793rem}
  [data-testid="dashboard-clock-pair"] .miniPart .stageState{font-size:.68rem}
  [data-testid="dashboard-clock-pair"] .miniJump{font-size:.772rem}
  [data-testid="dashboard-clock-pair"] .miniJump .ico{width:14px}
  [data-testid="dashboard-clock-pair"] .blockTop h2{font-size:.937rem}
  [data-testid="dashboard-clock-pair"] .blockTop .serv{font-size:.726rem}
  [data-testid="dashboard-clock-pair"] .blockTop .widen{padding-inline:5px}
  [data-testid="dashboard-clock-pair"] .widen .ico{display:none}
  [data-testid="dashboard-clock-pair"] a.alrow strong,
  [data-testid="dashboard-clock-pair"] .alrow strong{font-size:.89rem}
}
@media(min-width:960px) and (max-height:760px){
  [data-testid="dashboard-clock-pair"] .miniBody{min-height:220px}
  [data-testid="dashboard-clock-pair"] .blockTop{height:54px}
  [data-testid="dashboard-clock-pair"] .alrow{min-height:92px}
}
dialog.clockSheet{padding:0;border:1px solid #d9e0e7;border-radius:16px;box-shadow:0 16px 64px #1e2e4730;width:min(548px,100% - 24px);max-height:calc(100dvh - 38px);color:#1e2735;overflow:hidden;background:white;font-family:Inter,"SF Pro Text",-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif}
dialog.clockSheet[open]{display:flex;flex-direction:column}
dialog.clockSheet::backdrop{background:#15223052}
dialog.clockSheet .dialogHead{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:20px 18px 18px 24px;border-bottom:1px solid #e1e6ed}
dialog.clockSheet .dialogHead h2{margin:0;font-size:1.38rem;font-weight:650;letter-spacing:-.025em}
dialog.clockSheet .eyebrow{display:block;font-size:.759rem;letter-spacing:.04em;margin-bottom:6px;color:#5d6e82;font-weight:630;text-transform:uppercase}
dialog.clockSheet .inside{padding:20px 24px 24px;overflow-y:auto;overscroll-behavior:contain}
dialog.clockSheet .icon{height:34px;width:34px;border:0;background:transparent;border-radius:7px;color:#556173;display:grid;place-items:center;cursor:pointer}
dialog.clockSheet .icon:focus-visible{outline:3px solid #2276d9;outline-offset:-2px}
dialog.clockSheet .icon .ico{width:19px;height:19px}
dialog.clockSheet .alrow{display:flex;align-items:center;gap:13px;width:100%;min-height:94px;padding:12px 1px;border:0;border-top:1px solid #e7ebf0;border-radius:0;background:transparent;text-align:left;text-decoration:none;color:#1e2735;font:inherit}
dialog.clockSheet a.alrow{cursor:pointer}
dialog.clockSheet .alico{display:grid;place-items:center;width:35px;height:35px;border-radius:9px;flex-shrink:0}
dialog.clockSheet .alico.org{background:#ffede2;color:#c84f15}
dialog.clockSheet .alico.sand{background:#fff3db;color:#a1660d}
dialog.clockSheet .alico.cool{background:#ecf2f7;color:#577386}
dialog.clockSheet .alrow>span:nth-child(2){display:flex;flex-direction:column;gap:4px;min-width:0}
dialog.clockSheet .alrow strong{font-size:.933rem;letter-spacing:-.012em}
dialog.clockSheet .alrow small,dialog.clockSheet .alrow em{font-size:.838rem;line-height:1.3;font-weight:450;color:#536276;font-style:normal}
dialog.clockSheet .alrow em{font-size:.795rem;color:#637184}
dialog.clockSheet .org+span em{color:#ab4b0f}
dialog.clockSheet .sand+span em{color:#9b5c12}
dialog.clockSheet .alrow>.ico{margin-left:auto;width:16px;height:16px;color:#8897a8}
@media(prefers-reduced-motion:reduce){
  [data-testid="dashboard-clock-pair"] *{transition:none !important;animation:none !important}
}
`;

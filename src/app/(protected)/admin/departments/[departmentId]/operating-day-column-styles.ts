export const OPERATING_DAY_COLUMN_CSS = `
.od-root{--ink:#1e2735;--muted:#647082;--rule:#e0e5eb;--clock:94px;--radius:10px;--space:12px;color:var(--ink);font-variant-numeric:tabular-nums}
.od-root button{font:inherit;color:inherit}
.od-root button svg{pointer-events:none}
.od-root button:focus-visible{outline:3px solid #2276d9;outline-offset:2px;z-index:6}
.od-ico{width:18px;height:18px;display:block;flex-shrink:0}
.od-period-ico{width:28px;height:28px;display:block}
.od-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-bottom:12px}
.od-days{display:flex;flex-wrap:nowrap;gap:4px;overflow-x:auto}
.od-days button{min-height:36px;min-width:40px;padding:0 8px;border-radius:7px;border:0;background:transparent;color:#576377;font-weight:550}
.od-days button[aria-pressed=true]{background:#202936;color:#fff}
.od-modes{display:flex;margin-left:auto;border:1px solid #e3e7ed;background:#f2f4f7;border-radius:8px;padding:3px;gap:2px}
.od-modes button{height:30px;padding:0 10px;border:0;border-radius:6px;background:transparent;color:#536176;display:inline-flex;align-items:center;gap:6px;font-size:.86rem;font-weight:550}
.od-modes button[aria-pressed=true]{background:#fff;color:#202936;box-shadow:0 1px 4px #253d5725}
.od-hint{margin:0 0 10px;color:#5f6c7e;font-size:.86rem}
.od-overview{display:flex;gap:4px;margin-bottom:12px;overflow-x:auto}
.od-jump,.od-gap{min-width:72px;height:auto;min-height:40px;border:0;border-radius:6px;overflow:visible;display:flex;align-items:center;justify-content:center;gap:6px;padding:4px 8px;font-weight:630;flex-wrap:wrap}
.od-jump{background:var(--bar);color:var(--deep)}
.od-jump span,.od-jump small{white-space:normal;overflow-wrap:break-word}
.od-jump small{font-weight:480;color:var(--high);font-size:.8rem}
.od-gap{background:repeating-linear-gradient(127deg,#f6f7f9,#f6f7f9 5px,#e9edf1 5px,#e9edf1 6px);color:#737f90;font-weight:530;font-size:.82rem;white-space:normal;text-align:center}
.od-cols,.od-sheet{display:grid;grid-template-columns:var(--clock) minmax(0,1fr) minmax(0,1.15fr) minmax(0,1.3fr);column-gap:var(--space)}
.od-cols{background:#f9fafc;border-block:1px solid #e4e8ee;min-height:44px;align-items:center;color:#434f60;font-size:.84rem;font-weight:590}
.od-cols>div{display:flex;align-items:center;gap:8px;padding:0 4px}
.od-cols .od-clock{justify-content:flex-end}
.od-scroll{overflow-x:auto;overflow-y:hidden;scroll-padding-inline-start:var(--clock)}
.od-board{position:relative;border:1px solid #e4e8ee;border-radius:0 0 12px 12px;background:#fff;overflow:visible}
.od-sheet{position:relative;padding:16px 8px 20px 0}
.od-clock-gutter{position:sticky;left:0;z-index:7;background:#fff;align-self:stretch}
.od-cols .od-clock-gutter{background:#f9fafc}
.od-line{position:absolute;left:calc(var(--clock) + var(--space));right:8px;border-top:1px solid #e2e7ed;height:0;pointer-events:none}
.od-line.half{border-top:1px dashed #e8ecf1}
.od-clock-gutter .od-line{left:0;right:0;border:0}
.od-line time{position:absolute;right:0;top:0;transform:translateY(-53%);font-size:.78rem;font-weight:530;color:#616c7d;white-space:nowrap;background:#fff;padding:0 2px}
.od-lane{position:relative;min-width:0}
.od-phase{min-width:0}
.od-part,.od-phase,.od-key,.od-open{position:absolute;border-radius:var(--radius)}
.od-part,.od-phase,.od-open{left:0;right:0}
.od-part{border:1px solid var(--edge);background:var(--pale);color:var(--deep);overflow:hidden;box-shadow:0 1px 2px #20324808}
.od-part.selected,.od-phase.selected,.od-key.selected{box-shadow:0 0 0 2px var(--tone),0 2px 6px #21385010}
.od-scene{position:absolute;bottom:0;left:0;width:100%;height:min(53%,174px);pointer-events:none}
.od-pbody{position:relative;display:flex;align-items:center;justify-content:center;height:100%;padding:28px 36px 12px}
.od-hit{flex:1;min-width:0;border:0;background:transparent;text-align:left;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:0 8px;cursor:pointer}
.od-hit strong,.od-hit time{max-width:100%;overflow:visible;white-space:normal;overflow-wrap:normal;word-break:normal}
.od-detail{color:#566377;font-size:.75rem;font-weight:560}
.od-list-marker{width:10px;height:10px;background:var(--tone,#647082);border-radius:2px;transform:rotate(45deg);flex-shrink:0;box-shadow:0 0 0 2px #fff}
.od-part .od-hit strong{font-size:1.15rem;font-weight:680;letter-spacing:-.027em}
.od-part .od-hit time{font-size:.88rem;color:var(--high);font-weight:510}
.od-grip,.od-pen,.od-edge,.od-marker{border:0;background:transparent;display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
.od-grip{width:28px;height:36px;border-radius:5px;color:#65758b;background:#f7f9fb;border:1px solid #dce2ea;touch-action:none;cursor:grab}
.od-part .od-grip,.od-part .od-pen{color:var(--high);position:absolute;z-index:2}
.od-part .od-grip{top:10px;left:10px}
.od-part .od-pen{top:10px;right:10px;margin:0}
.od-pen{width:32px;height:32px;color:#748093;margin-left:auto}
.od-edge{position:absolute;left:calc(50% - 33px);width:66px;height:18px;z-index:4;color:#728094;touch-action:none;cursor:ns-resize}
.od-edge:after{content:"";width:30px;height:4px;border-radius:5px;background:currentColor;opacity:.48}
.od-edge.top{top:0}.od-edge.bottom{bottom:0}
.od-phase{display:flex;align-items:center;gap:8px;padding:4px 10px 4px 8px;background:linear-gradient(95deg,var(--wash),#fff 75%);border:1px solid var(--edge);box-shadow:inset 3px 0 var(--tone),0 1px 2px #20324808;overflow:visible}
.od-phase .od-hit{align-items:flex-start;justify-content:center}
.od-phase .od-hit strong,.od-key .od-hit strong{font-size:.98rem;font-weight:630}
.od-phase .od-hit time{font-size:.84rem;color:#566377}
.od-duration{font-size:.78rem;color:#627083;font-weight:530;white-space:nowrap}
.od-rail{position:absolute;top:0;bottom:0;left:15px;border-left:1.5px solid #d6dce4}
.od-moment{position:absolute;left:0;right:0;height:46px;pointer-events:none}
.od-key{pointer-events:auto;left:39px;right:0;top:0;height:100%;display:flex;align-items:center;gap:8px;padding:0 8px 0 5px;background:#fff;border:1px solid #dbe1e8;border-radius:8px;box-shadow:0 1px 3px #2032480c}
.od-key .od-hit{flex-direction:row;align-items:center;justify-content:flex-start;gap:8px}
.od-key .od-hit time{font-size:.84rem;color:var(--high);font-weight:610;background:var(--pale);padding:4px 8px;border-radius:5px;flex-shrink:0}
.od-marker{position:absolute;z-index:2;left:2px;width:28px;height:28px;transform:translateY(-50%);touch-action:none;cursor:grab}
.od-marker:after{content:"";display:block;width:10px;height:10px;background:var(--tone);border-radius:2px;transform:rotate(45deg);box-shadow:0 0 0 2px #fff}
.od-connector{position:absolute;left:15px;width:25px;overflow:visible;pointer-events:none}
.od-open{display:flex;align-items:center;justify-content:center;border:1px dashed #dae0e7;background:repeating-linear-gradient(127deg,#f6f7f9,#f6f7f9 5px,#e9edf1 5px,#e9edf1 6px);color:#5c687a;font-size:.84rem;font-weight:530}
.od-attention{color:#9a3412;font-size:.75rem;font-weight:600}
.od-part.small .od-scene,.od-part.tight .od-scene,.od-part.small .od-period-ico,.od-part.tight .od-period-ico,.od-phase.small .od-duration{display:none}
.od-part.small .od-pbody,.od-part.tight .od-pbody{padding:8px 36px}
.od-part.small .od-hit,.od-part.tight .od-hit,.od-phase.small .od-hit{flex-direction:column;align-items:flex-start;justify-content:center;padding:12px 32px 12px 8px}
.od-phase.small .od-hit time{white-space:normal}
.od-phase.small{padding-right:36px}
.od-phase.small .od-pen{position:absolute;top:50%;right:4px;transform:translateY(-50%)}
.od-phase.small .od-edge{left:auto;right:36px;width:28px}
.od-status{margin-top:8px;font-size:.84rem}
.od-status.warn{color:#9a3412}
.od-status.ok{color:#3f5065}
.od-agenda{padding:8px 12px 12px}
.od-agenda section{margin-bottom:12px;border:1px solid var(--edge);border-radius:9px;overflow:hidden}
.od-row{display:flex;gap:8px;align-items:center;padding:6px 10px;min-height:48px}
.od-rootrow{background:var(--bar);color:var(--deep)}
.od-row .od-hit{flex-direction:row;justify-content:space-between;align-items:center}
.od-row .od-hit{flex-wrap:wrap}
.od-row .od-hit strong,.od-row .od-hit time,.od-row .od-detail{white-space:normal}
.od-subrow,.od-keyrow{border-top:1px solid var(--rule);padding-left:28px}
.od-keyrow{padding-left:48px}
.od-empty{padding:28px 8px;color:#647082;font-size:.92rem}
.od-overlap .od-part{padding:18px 8px 18px 0}
.od-overlap .od-part .od-hit{padding:0 36px}
.od-overlap .od-phase{padding:18px 44px 18px 8px}
.od-overlap .od-phase .od-pen{position:absolute;top:50%;right:4px;transform:translateY(-50%);margin:0}
.od-overlap .od-phase .od-edge{left:auto;right:40px;width:28px}
.od-overlap .od-key{padding-right:40px}
.od-overlap .od-key .od-hit{flex-wrap:wrap;min-width:0}
.od-overlap .od-key .od-hit strong,.od-overlap .od-detail{white-space:normal}
.od-overlap .od-key .od-pen{position:absolute;right:4px;top:50%;transform:translateY(-50%);margin:0}
.od-overlap .od-connector{width:auto;min-width:25px}
@media (max-width:1020px){
  .od-root{--clock:78px;--space:8px}
  .od-duration{display:none}
  .od-jump{flex-wrap:wrap;height:auto;min-height:40px;padding:4px 6px}
  .od-jump small{font-size:.72rem}
  .od-phase .od-hit,.od-part .od-hit{flex-direction:column;align-items:flex-start}
  .od-phase .od-hit time,.od-part .od-hit time{font-size:.78rem}
  .od-key .od-hit{flex-direction:column;align-items:flex-start;gap:1px}
  .od-key .od-hit time{background:none;padding:0}
  .od-part .od-grip,.od-part .od-pen,.od-phase .od-pen{position:static}
  .od-pbody{padding:8px 8px 8px}
  .od-overlap .od-part .od-grip,.od-overlap .od-part .od-pen,.od-overlap .od-phase .od-pen{position:absolute}
  .od-overlap .od-pbody{padding:8px 36px}
  .od-overlap .od-phase .od-pen{top:50%;right:4px;transform:translateY(-50%)}
}
@media (max-width:800px){
  .od-root{--clock:70px;--space:6px}
  .od-cols{font-size:.74rem}
  .od-part .od-hit strong{font-size:.92rem}
  .od-key{left:24px;gap:4px;padding-right:4px}
  .od-phase .od-pen,.od-key .od-pen{width:28px}
  .od-line time{font-size:.7rem}
  .od-phase .od-hit{padding:10px 34px 12px 6px}
  .od-phase .od-hit time{white-space:normal;font-size:.72rem}
  .od-phase .od-pen{position:absolute;top:50%;right:4px;transform:translateY(-50%)}
  .od-phase .od-edge{left:auto;right:34px;width:26px}
  .od-phase .od-grip{position:static}
  .od-key .od-hit{flex-direction:row;flex-wrap:nowrap;align-items:center;gap:4px}
  .od-key .od-hit strong{font-size:.8rem}
  .od-key .od-pen{margin-left:0;width:26px;height:26px}
}
@media (max-width:680px){
  .od-key{padding-right:32px}
  .od-key .od-hit{flex-direction:column;align-items:flex-start;justify-content:center;gap:1px;padding-right:2px;min-width:0}
  .od-key .od-hit time{font-size:.72rem;padding:2px 4px}
  .od-key .od-hit strong{font-size:.8rem}
  .od-key .od-pen{display:inline-flex;position:absolute;right:2px;top:50%;transform:translateY(-50%);width:26px;height:26px;margin-left:0}
}
@media (max-width:400px){
  .od-days button{min-width:34px;padding:0 6px;font-size:.82rem}
  .od-toolbar{gap:6px}
  .od-modes{margin-left:0}
}
@media (pointer:coarse){
  .od-grip,.od-pen,.od-marker{min-width:44px;min-height:44px}
  .od-edge{height:22px}
  .od-key{padding-right:48px}
  .od-overlap .od-phase{padding-right:52px}
  .od-overlap .od-phase .od-edge{right:48px}
}
`;

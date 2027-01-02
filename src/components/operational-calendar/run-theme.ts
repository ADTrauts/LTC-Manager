// Scoped to the signed-in Calendar. The real shell owns navigation, warnings and identity.
export const RUN_THEME = `
[data-shell-root][data-product-mode=RUN]:has([data-run-calendar]){
  --run-header:#fff;--run-surface:#eaf3f2;--run-border:#d9e6e5;
  background:#f3f6f8;
  & [data-shell-region=header]>div{min-height:61px}
  & [data-shell-region=mode-indicator]{display:none}
  & [data-shell-region=sidebar]{width:226px}
  & [data-shell-main]{padding:0 24px 20px;background:#f3f6f8}
  & [data-run-calendar]{max-width:1620px;margin:0 auto;font:14px Inter,"SF Pro Text",-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;letter-spacing:-.012em}
  & [data-testid=workspace-owned-nav] a{min-height:42px;border-radius:8px;letter-spacing:-.012em}
  & [data-testid=workspace-owned-nav] [aria-current=page]{background:#1f2b3d;color:white;font-weight:620}
  & [data-testid=workspace-rail-department]{padding:20px 12px 14px}
  & [data-department-context=single]>div{background:transparent;border:0;padding:0}
}
@media(min-width:1171px) and (max-width:1320px){
  [data-shell-root][data-product-mode=RUN]:has([data-run-calendar]) [data-shell-region=sidebar]{width:202px}
  [data-shell-root][data-product-mode=RUN]:has([data-run-calendar]) [data-shell-main]{padding-inline:18px}
}
@media(min-width:1171px) and (max-width:1279px){
  [data-shell-root][data-product-mode=RUN]:has([data-run-calendar]) [data-shell-region=sidebar]{display:flex}
}
@media(max-width:800px){
  [data-shell-root][data-product-mode=RUN]:has([data-run-calendar]) [data-shell-main]{padding-inline:12px}
  [data-shell-root][data-product-mode=RUN]:has([data-run-calendar]) [data-shell-region=header]>div{min-height:55px}
}
[data-run-calendar]{
  & .rc-note{padding:10px 14px;margin:12px 0 0;border:1px solid #c8deda;border-radius:10px;color:#285850;background:#effaf7}
  & .rc-note[role=alert]{color:#942916;background:#fff6ef;border-color:#eed6c4}
  & .rc-filter{color:#536679;margin-top:12px;font-size:13px}
  & .rc-details{display:grid;gap:6px;color:#405367;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}
  & .rc-details>b{font-size:18px;color:#1f2b3d}
  & .rc-template{display:flex;align-items:end;flex-wrap:wrap;gap:10px;margin-top:18px}
  & .rc-template button{padding:10px 12px;gap:5px;font-size:13px}
  & .rc-template label{flex:1;min-width:180px}
  & .cc-foot button.rc-primary{background:#116e64;color:white;border-color:#116e64}
  & [aria-busy=true]{opacity:.64}
}
.vssyl-oc.oc-run{
  line-height:normal;
  & .oc-cell{overflow-wrap:anywhere}
  & .oc-cell:disabled{color:#718496;background:#f6f8f9}
  & .oc-chip b{overflow-wrap:anywhere}
  & .oc-legend{flex-wrap:wrap}
  & .oc-loc select{background-color:white}
  & .oc-toolbar h1{color:var(--ink)}
  & .oc-extra{color:var(--muted);font-size:12px;text-align:center}
  & .oc-dots .coverage{--edge:#80508b}
  & .oc-line svg:last-child{flex:none}
  & .oc-line .oc-title{overflow-wrap:anywhere}
  & .oc-title small{white-space:normal}
  & .oc-toolbar{min-height:88px;padding:0;gap:12px}
  & .oc-toolbar h1{font-size:30px;letter-spacing:-.046em;font-weight:675;line-height:normal}
  & .oc-nav{border:0;position:relative;gap:7px;margin-left:6px;padding-left:19px}
  & .oc-nav:before{content:"";width:1px;height:27px;position:absolute;top:5px;left:0;background:#cdd8e0}
  & .oc-nav b{font-size:17px;font-weight:600;margin-inline:7px;letter-spacing:-.025em}
  & .oc-nav button{min-width:34px;color:var(--muted)}
  & .oc-nav .oc-control{height:35px;padding:0 13px;font-size:13.5px;font-weight:560;margin-left:4px;color:var(--ink)}
  & .oc-loc{width:204px;font-size:13.5px}
  & .oc-loc select{font-weight:555;padding:0 31px 0 35px}
  & .oc-loc svg:last-child{width:14px;right:9px}
  /* The real select still owns input and accessibility. Its closed label cannot
     wrap, so show the same authorized text in a flexible layer below it. */
  & .oc-selected-room{display:flex;align-items:center;width:100%;min-width:0;min-height:38px;
    padding:6px 30px 6px 34px;background:white;border:1px solid #d2dce3;border-radius:8px;
    font-weight:555;line-height:1.25;overflow-wrap:anywhere}
  & .oc-selected-room + select{position:absolute;inset:0;height:100%;opacity:0;cursor:pointer}
  & .oc-loc:has(select:focus-visible) .oc-selected-room{outline:2px solid #116c62;outline-offset:2px}
  & .oc-views{gap:3px;padding:3px;background:#e8edf1;border-color:#d4dee5}
  & .oc-views button{min-height:30px;min-width:57px;font-size:13.5px;font-weight:560}
  & .oc-views button[aria-pressed=true]{font-weight:630}
  & .oc-add{font-size:14px;gap:5px;min-width:118px;padding:0 13px}
  & .oc-add:hover{background:#095b52}
  & .oc-card{box-shadow:0 1px 2px #15273d08}
  & .oc-week .oc-cell{gap:7px;padding:11px 9px 13px;min-height:181px;text-align:left}
  & .oc-week .oc-cell:nth-child(7n):not([aria-pressed=true]),& .oc-week .oc-cell:nth-child(7n+6):not([aria-pressed=true]){background:#f9fbfc}
  & .oc-cell:not([aria-pressed=true]):hover{background:#f3f9f9}
  & .oc-cell[aria-pressed=true]{box-shadow:inset 0 0 0 2px #27877c;background:#f1f9f7}
  & .oc-num{gap:8px;font-weight:530;font-size:13.5px}
  & .oc-week .oc-num{margin-bottom:5px}
  & .oc-num b{width:32px;height:32px;font-weight:635;font-size:17px;letter-spacing:-.02em}
  & .oc-cell[aria-pressed=true] .oc-num{color:#17695f;font-weight:640}
  & .oc-cell[aria-current=date]:not([aria-pressed=true]) .oc-num b{box-shadow:inset 0 0 0 1px #5b9d96}
  & .oc-week .oc-chip{display:flex;flex-direction:column;align-items:stretch;justify-content:center;padding:8px 6px 8px 10px;gap:4px;line-height:1.2;min-height:51px;text-wrap:pretty}
  & .oc-week .oc-chip b{font-size:13.25px;letter-spacing:-.012em;font-weight:620}
  & .oc-week .oc-chip small{font-size:12px;font-weight:510}
  & .oc-week .oc-muted{margin:0;text-align:center;color:#657686;padding-top:15px;font-size:12.5px}
  & .oc-month .oc-cell{min-height:95px;gap:4px;padding:7px}
  & .oc-month .oc-chip b{font-weight:530}
  & .oc-month [data-out=true] .oc-num b{color:#768393}
  & .oc-month .oc-chip{box-shadow:none;line-height:1.15;font-size:12px;padding:4px 6px;border-radius:4px}
  & .oc-month .oc-num b{font-size:14px;width:25px;height:25px}
  & .oc-month .oc-dow{font-size:13px;padding:13px 0 12px}
  & .oc-legend{min-height:44px;gap:8px 19px;padding:9px 17px;font-size:12.5px}
  & .oc-legend span{gap:7px}
  & .oc-legend span i{width:8px;height:8px}
  & .oc-legend button{padding:4px;gap:8px;font-size:12.5px;font-weight:560}
  & .oc-legend button i{width:29px;height:17px}
  & .oc-legend button i:before{height:11px;width:11px}
  & .oc-legend button[aria-checked=true] i:before{transform:translateX(12px)}
  & .oc-times span{justify-content:flex-start}
  & .oc-head{padding:21px 0 14px;min-height:62px;gap:10px 13px}
  & .oc-head:has(+.oc-rail){padding-top:0;min-height:41px}
  & .oc-zone{gap:4px}
  & .oc-zone-short{display:none}
  & .oc-tag{font-size:12.2px;min-height:27px;gap:6px;line-height:1.15}
  & .oc-head .oc-tag svg:last-child{width:12px}
  & .oc-details:not(.oc-details-solo){align-items:stretch}
  & .oc-panel{padding:0 19px 17px;min-width:0}
  & .oc-heading{min-height:57px;gap:12px}
  & .oc-heading h2{font-size:19px;letter-spacing:-.03em;font-weight:655}
  & .oc-line{gap:13px;min-height:65px;justify-content:flex-start;font-weight:480}
  & .oc-clock{width:75px;font-weight:540;color:#46586b}
  & .oc-title b{font-size:15.2px;font-weight:620}
  & .oc-title small{line-height:1.42;font-weight:450;font-variant-numeric:tabular-nums}
  & .oc-tile{width:88px;height:46px}
  & .breakfast{--fill:#fff5e7;--fg:#aa5710}
  & .dinner{--fill:#f2eeff;--fg:#6745a6}
  & .lunch{--fill:#edf6ff;--fg:#2167a7}
  & .period{--fill:#e6f5f2;--fg:#166f66}
  & .oc-tile[data-art=true]>span{display:block}
  & .oc-tile[data-art=true]>svg:not(.scene){display:block;position:absolute;top:5px;left:11px;width:19px;height:19px;stroke-width:2}
  & .oc-tile[data-art=false]>svg:not(.scene){width:21px;height:21px}
  & .oc-line>.oc-tag{white-space:nowrap;min-height:24px;padding:4px 8px;gap:5px}
  & .oc-line>.oc-tag svg{width:14px;height:14px}
  & .oc-summary{display:flex;flex-direction:column}
  & .oc-summary .oc-heading{min-height:55px}
  & .oc-summary .oc-heading h2{overflow-wrap:anywhere}
  & .oc-summary .oc-heading .oc-tag{flex:none}
  & .oc-compare .oc-sides strong{overflow-wrap:normal;text-wrap:balance}
  & .oc-compare .oc-sides{margin-bottom:17px}
  & .oc-summary .oc-copy{font-size:13px;line-height:1.42;margin:0}
  & .oc-sides{margin:10px 0 13px}
  & .oc-sides>div{gap:6px;padding:12px 14px;border-radius:9px}
  & .oc-sides strong{font-size:clamp(17px,1.7cqw,22px);letter-spacing:-.035em;font-weight:620}
  & .oc-sides span{font-size:13px}
  & .oc-sides small{font-weight:530;line-height:14px}
  & .oc-effect small{font-weight:660}
  & .oc-sides svg:not(.scene){width:15px;height:15px}
  & .oc-note{gap:9px;line-height:1.4;font-size:13.8px;letter-spacing:-.005em}
  & .oc-note small{margin-top:2px;line-height:1.4}
  & .oc-note b{font-weight:620}
  & .oc-summary .oc-note:last-of-type{margin-bottom:5px}
  & .oc-summary>.oc-link{margin-top:auto;min-height:41px;font-size:14px;gap:7px;font-weight:590}
  & .oc-summary>.oc-link:hover{background:#36465b}
  & .oc-rail{padding:9px 18px 13px}
  & .oc-rail>button,& .oc-rail>div{grid-template-columns:150px 1fr 144px;min-height:35px}
  & .oc-rail>button>b{display:flex;align-items:center;gap:7px;font-weight:540;border:0;padding:0}
  & .oc-rail>button>b svg{color:var(--fg)}
  & .oc-track i{background:var(--fg);opacity:.76}
}
@media (min-width:1171px) and (max-width:1320px){
  .vssyl-oc.oc-run{
    & .oc-clock{width:64px}
    & .oc-week .oc-cell{min-height:178px;padding-inline:7px;padding-bottom:11px}
    & .oc-week .oc-chip b{font-size:12.5px}
    & .oc-line{gap:10px}
    & .oc-line>.oc-tag{font-size:11.8px}
    & .oc-sides>div{padding:11px}
    & .oc-note{padding:10px 0}
    & .oc-details:not(.oc-details-solo){grid-template-columns:minmax(0,1.2fr) minmax(0,1fr)}
  }
}
@media (max-width:1240px){
  .vssyl-oc.oc-run{
    & .oc-nav{gap:1px}
    & .oc-nav b{margin-inline:3px}
    & .oc-views button{padding-inline:8px;min-width:48px}
    & .oc-loc{width:190px}
  }
}
@media (max-width:1170px){
  .vssyl-oc.oc-run{
    & .oc-toolbar{gap:10px;min-height:78px;padding-block:15px}
    & .oc-nav{margin:0;padding-left:8px;gap:3px}
    & .oc-nav b{margin-inline:4px}
    & .oc-views button{min-width:48px;padding-inline:9px}
    & .oc-loc{width:185px}
    & .oc-week .oc-cell{padding-inline:6px;min-height:168px}
    & .oc-week .oc-chip{min-height:47px;padding:7px 5px 7px 8px}
    & .oc-week .oc-chip b{font-size:12.2px}
    & .oc-line{gap:9px}
    & .oc-line>.oc-tag{font-size:11px}
    & .oc-tile{width:72px;height:43px}
    & .oc-panel{padding-inline:14px}
    & .oc-clock{width:63px}
    & .oc-sides>div{padding:11px}
    & .oc-details:not(.oc-details-solo){grid-template-columns:minmax(0,1.2fr) minmax(356px,1fr);gap:12px}
  }
}
@media (min-width:970px) and (max-width:1040px){
  .vssyl-oc.oc-run{
    & .oc-nav b{font-size:16px}
    & .oc-nav{padding:0}
    & .oc-nav:before{display:none}
    & .oc-toolbar h1{font-size:26px}
    & .oc-loc{width:166px}
    & .oc-views button{min-width:41px;padding-inline:7px}
    & .oc-add{min-width:105px;padding-inline:9px}
  }
}
@media (max-width:969px){
  .vssyl-oc.oc-run{
    & .oc-nav{width:100%;order:4;padding:0}
    & .oc-nav:before{display:none}
    & .oc-nav .oc-control{margin-left:auto}
    & .oc-line>.oc-tag{display:none}
    & .oc-tile{width:48px}
    & .oc-sides>div{padding:9px}
    & .oc-sides strong{font-size:15.5px}
    & .oc-details:not(.oc-details-solo){grid-template-columns:minmax(0,1.12fr) minmax(0,1fr)}
    & .oc-rail>button,& .oc-rail>div{grid-template-columns:128px 1fr 114px;gap:18px}
    & .oc-rail .oc-exact,& .oc-rail>div>span{display:block}
  }
}
@media (max-width:1170px){
  @container oc (min-width:521px){
    .vssyl-oc.oc-run .oc-loc:has(.oc-selected-room){width:260px;max-width:calc(100cqi - 310px)}
  }
}
@container oc (min-width:1030px){
  .vssyl-oc.oc-run .oc-loc:has(.oc-selected-room){width:260px}
}
@container oc (max-width:780px){
  .vssyl-oc.oc-run{
    & .oc-toolbar{min-height:0;padding-block:15px}
    & .oc-toolbar h1{font-size:27px}
    & .oc-week .oc-num{gap:6px}
    & .oc-details:not(.oc-details-solo){grid-template-columns:minmax(0,1fr)}
    & .oc-compare{grid-row:1}
    & .oc-heading h2{font-size:18px}
    & .oc-week .oc-cell{min-height:91px;gap:6px;padding:10px 1px}
    & .oc-month .oc-cell{min-height:56px;padding:6px 1px;gap:5px;align-items:center}
    & .oc-week .oc-chip,& .oc-month .oc-chip,& .oc-week .oc-muted{display:none}
    & .oc-week .oc-num{margin:0}
    & .oc-dots{display:flex;justify-content:center;gap:4px;flex-wrap:wrap}
    & .oc-num{flex-direction:column;gap:3px;font-size:12.5px}
    & .oc-week .oc-num b{font-size:15px;width:29px;height:29px}
    & .oc-legend{padding:7px 12px}
    & .oc-head{padding:16px 0 12px;min-height:0}
    & .oc-head h2{font-size:20px}
    & .oc-zone{margin-left:auto;width:auto;font-size:11px}
    & .oc-zone .oc-zone-short{display:block}
    & .oc-zone svg,& .oc-zone .oc-zone-long{display:none}
    & .oc-times span{justify-content:center}
    & .oc-sides>div{padding:12px;gap:7px}
    & .oc-sides strong{font-size:19px}
    & .oc-tile{width:75px}
    & .oc-line>.oc-tag{display:inline-flex}
    & .oc-line{gap:11px}
    & .oc-rail>button,& .oc-rail>div{font-size:12px}
  }
}
@container oc (min-width:521px) and (max-width:751px){
  .vssyl-oc.oc-run{
    & .oc-toolbar{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px 6px;padding:14px 0}
    & .oc-toolbar h1{grid-area:1/1}
    & .oc-add{grid-area:1/2;justify-self:end;min-width:112px}
    & .oc-nav{grid-area:2/1;order:0;width:auto;justify-self:start}
    & .oc-nav .oc-control{display:flex;margin-left:6px}
    & .oc-nav b{font-size:16px}
    & .oc-views{grid-area:2/2;order:0;justify-self:end}
    & .oc-place-actions{display:contents}
    & .oc-loc{grid-area:1/1;justify-self:end;max-width:185px}
    & .oc-today{display:none}
    & .oc-week .oc-cell{min-height:96px}
  }
}
@container oc (max-width:520px){
  .vssyl-oc.oc-run{
    & .oc-toolbar{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px 4px;padding:11px 0}
    & .oc-toolbar h1{font-size:24px}
    & .oc-add{grid-area:1/2;justify-self:end;min-width:0;font-size:13px;padding-inline:11px;min-height:36px;height:36px}
    & .oc-nav{grid-area:2/1;gap:0}
    & .oc-nav b{font-size:14px;margin:0}
    & .oc-nav button{min-width:27px}
    & .oc-nav .oc-control{display:none}
    & .oc-place-actions{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px}
    & .oc-place-actions .oc-today{display:flex;font-size:13px;padding:0 11px}
    & .oc-views{grid-area:2/2;justify-self:end}
    & .oc-views button{min-width:36px;padding:0 7px;font-size:12px}
    & .oc-place-actions{grid-area:3/1/4/-1}
    & .oc-loc{width:100%}
    & .oc-loc select{height:34px}
    & .oc-week .oc-cell{padding:9px 0;min-height:83px}
    & .oc-legend{padding:0 8px;gap:2px 12px;justify-content:center;font-size:11.3px}
    & .oc-legend:has(>span){padding-block:8px}
    & .oc-legend button[role=switch]{margin:0;min-height:44px;padding-inline:10px}
    & .oc-times{width:100%;gap:6px;font-variant-numeric:tabular-nums}
    & .oc-times span{line-height:1.25;text-align:center;overflow-wrap:normal}
    & .oc-head .oc-zone{width:auto;flex:none;margin-left:auto}
    & .oc-head{padding:16px 0 13px;gap:7px}
    & .oc-head h2{font-size:18px;letter-spacing:-.04em}
    & .oc-head .oc-tag svg:last-child{display:none}
    & .oc-head .oc-tag{min-height:23px;font-size:11.5px;padding:4px 7px}
    & .oc-heading{min-height:48px}
    & .oc-summary .oc-heading{min-height:48px}
    & .oc-heading .oc-muted{max-width:50%;font-size:11.7px}
    & .oc-panel{padding:0 13px 14px}
    & .oc-line{gap:8px}
    & .oc-clock{width:59px;font-size:11.7px}
    & .oc-title b{font-size:14px}
    & .oc-title small{font-size:11.8px}
    & .oc-line>.oc-tag{display:none}
    & .oc-tile{width:49px;height:38px}
    & .oc-tile[data-art=true]>svg:not(.scene){width:14px;height:14px;left:4px;top:4px}
    & .oc-sides{gap:8px;margin:11px 0 12px}
    & .oc-sides>div{padding:10px;gap:7px}
    & .oc-sides strong{font-size:16px}
    & .oc-sides span{font-size:12.5px}
    & .oc-sides small{font-size:11.4px}
    & .oc-note{padding:9px 0;font-size:13px}
    & .oc-note small{font-size:12.5px}
    & .oc-head:has(+.oc-rail){padding-top:4px}
    & .oc-rail>button,& .oc-rail>div{grid-template-columns:minmax(0,35%) 1fr;gap:15px;font-size:11.5px}
    & .oc-rail .oc-exact,& .oc-rail>div>span{display:none}
    & .oc-rail{padding:6px 23px 10px 12px}
    & .oc-rail>button>b{gap:5px}
    & .oc-rail>button>b svg{width:14px}
  }
}
@container oc (max-width:355px){
  .vssyl-oc.oc-run{
    & .oc-views button{min-width:30px;padding:0 5px;font-size:11.5px}
    & .oc-head h2{font-size:16px}
    & .oc-legend{gap:6px 9px;font-size:10.5px}
    & .oc-nav button{min-width:20px}
    & .oc-nav b{font-size:13px;overflow-wrap:normal}
    & .oc-sides strong{font-size:14px}
    & .oc-sides>div{padding:7px}
    & .oc-heading .oc-tag{font-size:11px;padding-inline:5px}
    & .oc-summary .oc-copy{font-size:12px}
    & .oc-heading h2{font-size:16px}
  }
}
`;

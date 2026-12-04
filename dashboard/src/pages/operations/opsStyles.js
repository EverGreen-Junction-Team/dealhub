// The Operations Hub prototype's own styles ("Operations Hub prototype.html",
// screens s1–s24), carried over rule for rule and scoped under .ops2 so
// nothing leaks into the rest of Deal Hub. Colours are the prototype's.
// .row>*{min-width:0}: every row is its own grid, so its cells may not grow
// past their minmax(0,…) columns — that is what keeps a list's rows lined up
// whatever one cell holds (a long address used to shift a whole row).
// .scroll (a wide table that may scroll sideways) has 10px of room each
// side, so that band does not overflow it and show a scrollbar on a table
// that fits; its scrollbar is thin and grey, not the page's teal (which
// every scroll box inherits from html's scrollbar-color).
// .rh, a list's column headers: a light band, uppercase, so they read as
// headers and not as one more line of the card's grey subtitle. Its negative
// margin keeps the words in line with the rows' while the band runs wider.
export const OPS2_CSS = `
.ops2{font-family:'Plus Jakarta Sans',system-ui,sans-serif;color:#1B1F24}
.ops2 a{color:#2F6B50;cursor:pointer}
.ops2 a:hover{color:#24543F}
.ops2 .wrap{max-width:none;margin:0;padding:20px 20px 32px 20px;display:flex;flex-direction:column;gap:16px;box-sizing:border-box}
.ops2 .crumb{margin:0;font-size:13px;color:#5B6370}
.ops2 .h1{margin:2px 0 0 0;font-size:26px;font-weight:700;line-height:1.3}
.ops2 .ct{margin:0;font-size:15px;font-weight:700}
.ops2 .sub{margin:0;font-size:12.5px;color:#5B6370}
.ops2 .ok,.ops2 .wa,.ops2 .bad,.ops2 .gr{font-size:11.5px;font-weight:600;padding:2px 8px;border-radius:6px;white-space:nowrap;display:inline-block}
.ops2 .ok{background:#E3F3E8;color:#146B33}
.ops2 .wa{background:#FDF1D6;color:#7A5300}
.ops2 .bad{background:#FDECEA;color:#8C1D13}
.ops2 .gr{background:#ECEEF2;color:#3B4048}
.ops2 .card{display:flex;flex-direction:column;gap:12px;background:#FFFFFF;border-radius:14px;border:1px solid #E3E5EA;box-shadow:0 1px 2px rgba(16,24,40,.05);padding:16px 18px;min-width:0;box-sizing:border-box}
.ops2 .card-h{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.ops2 .row{display:grid;gap:10px;align-items:center;padding:9px 0;border-top:1px solid #ECEEF2;font-size:13.5px}
.ops2 .row>*{min-width:0}
.ops2 .row>.ok,.ops2 .row>.wa,.ops2 .row>.bad,.ops2 .row>.gr{justify-self:start;max-width:100%;white-space:normal}
.ops2 .rh{font-size:11px;color:#5B6370;font-weight:700;text-transform:uppercase;letter-spacing:.05em;border-top:none;background:#F4F5F7;border-radius:8px;padding:7px 10px;margin:0 -10px}
.ops2 .rh+.row{border-top:none}
.ops2 .btn{font:inherit;font-size:13px;font-weight:600;padding:9px 14px;border-radius:8px;border:1px solid #D5D9E0;background:#FFFFFF;color:#1B1F24;cursor:pointer;min-height:40px;display:inline-flex;align-items:center;gap:6px;box-sizing:border-box;white-space:nowrap}
.ops2 .btn:disabled{opacity:.55;cursor:default}
.ops2 .btn.p{background:#3D7B5E;border-color:#3D7B5E;color:#FFFFFF}
.ops2 .ib{font:inherit;font-size:12px;font-weight:600;padding:5px 10px;border-radius:6px;border:1px solid #D5D9E0;background:#FFFFFF;color:#24543F;cursor:pointer;min-height:30px;white-space:nowrap}
.ops2 .ib:disabled{opacity:.55;cursor:default}
.ops2 .chip{font:inherit;font-size:13px;font-weight:600;padding:7px 12px;border-radius:999px;border:1px solid #D5D9E0;background:#FFFFFF;color:#1B1F24;cursor:pointer;min-height:36px;display:inline-flex;align-items:center}
.ops2 .seg{display:inline-flex;gap:2px;padding:3px;border:1px solid #D5D9E0;border-radius:8px;background:#FFFFFF;box-sizing:border-box;min-height:40px;align-items:stretch}
.ops2 .seg button{font:inherit;font-size:13px;font-weight:600;padding:0 12px;border:none;border-radius:6px;background:none;color:#3B4048;cursor:pointer;white-space:nowrap}
.ops2 .seg button:hover{background:#F3F5F7}
.ops2 .seg button.on{background:#1B1F24;color:#FFFFFF}
.ops2 .chip.on{background:#1B1F24;border-color:#1B1F24;color:#FFFFFF}
.ops2 .chip .n{font-weight:500;opacity:.7;margin-left:5px}
.ops2 .inp,.ops2 .sel{font:inherit;font-size:14px;padding:9px 10px;border:1px solid #C9CED6;border-radius:8px;background:#FFFFFF;min-height:40px;box-sizing:border-box;color:#1B1F24;max-width:100%}
.ops2 textarea.inp{min-height:84px;resize:vertical}
.ops2 .g12{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:16px;align-items:start}
.ops2 .kpis{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:12px}
.ops2 .kpi{background:#FFFFFF;border:1px solid #E3E5EA;border-radius:14px;padding:14px 16px;display:flex;flex-direction:column;gap:4px;color:#1B1F24;text-align:left;font:inherit;cursor:pointer}
.ops2 .kpi p{margin:0}
.ops2 .kl{font-size:12px;color:#5B6370}
.ops2 .kn{font-size:28px;font-weight:700;line-height:1.1}
.ops2 .ks{font-size:12px;color:#3B4048}
.ops2 .pipe{overflow-x:auto}
.ops2 .stages{list-style:none;margin:0;padding:0;display:flex;font-size:12.5px;font-weight:600;min-width:900px}
.ops2 .stages li{flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:44px;box-sizing:border-box;padding:6px 16px 6px 26px;margin-left:-10px;text-align:center;line-height:1.25;background:#DDE0E6;color:#3B4048;clip-path:polygon(0 0,calc(100% - 14px) 0,100% 50%,calc(100% - 14px) 100%,0 100%,14px 50%)}
.ops2 .stages li:first-child{margin-left:0;padding-left:16px;border-radius:8px 0 0 8px;clip-path:polygon(0 0,calc(100% - 14px) 0,100% 50%,calc(100% - 14px) 100%,0 100%)}
.ops2 .stages li.d{background:#BFDCCB;color:#163B2A}
.ops2 .stages li.c{background:#24543F;color:#FFFFFF}
.ops2 .stages li b{font-size:17px;font-weight:700}
.ops2 .stages li.click{cursor:pointer}
.ops2 .kb{display:grid;gap:10px;align-items:start;grid-auto-flow:column;grid-auto-columns:minmax(132px,1fr);overflow-x:auto;padding-bottom:6px}
.ops2 .kd .ok,.ops2 .kd .wa,.ops2 .kd .bad,.ops2 .kd .gr{white-space:normal}
.ops2 .kc{background:#E6E8ED;border-radius:10px;padding:8px;display:flex;flex-direction:column;gap:8px;min-width:0}
.ops2 .kc h3{margin:0;font-size:12px;font-weight:700;color:#3B4048;padding:2px 2px 0 2px}
.ops2 .kd{background:#FFFFFF;border:1px solid #E3E5EA;border-radius:8px;padding:9px 10px;font-size:12.5px;display:flex;flex-direction:column;gap:4px;align-items:flex-start;color:#1B1F24;cursor:pointer;text-align:left;font-family:inherit}
.ops2 .kd:hover{border-color:#3D7B5E}
.ops2 .kd[draggable=true]{cursor:grab}
.ops2 .kd.dragging{opacity:.45}
.ops2 .kd:disabled{opacity:.6;cursor:progress}
.ops2 .kc.target{outline:1px dashed #A9C9B8;outline-offset:-1px}
.ops2 .kc.over{background:#E2EFE8;outline:2px dashed #3D7B5E;outline-offset:-2px}
.ops2 .kd strong{font-size:13px}
.ops2 .kd span.m{color:#5B6370;font-size:11.5px}
.ops2 .scroll{overflow-x:auto;margin:0 -10px;padding:0 10px;scrollbar-width:thin;scrollbar-color:#C9CED6 transparent}
.ops2 .lbl{font-size:11.5px;color:#5B6370;margin:0 0 2px 0}
.ops2 .val{font-size:14px;color:#1B1F24;margin:0;font-weight:600;overflow-wrap:anywhere}
.ops2 .col{display:flex;flex-direction:column;gap:16px;min-width:0}
.ops2 .facts{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:14px}
.ops2 .tabs{display:flex;flex-wrap:wrap;gap:4px;border-bottom:1px solid #D5D9E0}
.ops2 .tb{display:inline-flex;align-items:center;box-sizing:border-box;font:inherit;font-size:14px;font-weight:600;padding:11px 14px;border:none;border-bottom:3px solid transparent;background:transparent;color:#3B4048;cursor:pointer;min-height:44px}
.ops2 .tb:hover{color:#24543F}
.ops2 .tb.on{color:#24543F;border-bottom-color:#3D7B5E}
.ops2 .kv{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center;padding:8px 0;border-top:1px solid #ECEEF2;font-size:13.5px}
.ops2 .kv:first-of-type{border-top:none;padding-top:0}
.ops2 .note{padding:10px 12px;border-radius:8px;background:#F4F5F7;font-size:13.5px}
.ops2 .note p{margin:0 0 3px 0;font-size:11.5px;color:#5B6370}
.ops2 .fl{display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:600;color:#3B4048}
.ops2 .k{background:#F7F8FA;border:1px solid #ECEEF2;border-radius:10px;padding:12px}
.ops2 .k b{display:block;font-size:22px;font-weight:700;margin-top:2px}
.ops2 .pay{display:inline-flex;gap:4px}
.ops2 .pay span{font-size:11.5px;font-weight:600;padding:2px 8px;border-radius:6px}
.ops2 .pay .paid{background:#E3F3E8;color:#146B33}
.ops2 .pay .raised{background:#FDF1D6;color:#7A5300}
.ops2 .pay .none{background:#ECEEF2;color:#3B4048}
.ops2 .tick{width:20px;height:20px;border-radius:5px;border:1.5px solid #9AA1AC;background:#FFFFFF;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;flex:none}
.ops2 .tick.on{background:#3D7B5E;border-color:#3D7B5E;color:#FFFFFF}
.ops2 .tick:disabled{opacity:.5;cursor:default}
.ops2 .empty{font-size:13.5px;color:#5B6370;padding:10px 0}
.ops2 .err{font-size:13px;color:#8C1D13;background:#FDECEA;border-radius:8px;padding:8px 10px}
.ops2 .grp{font-size:12.5px;font-weight:700;color:#3B4048;background:#F4F5F7;border-radius:6px;padding:7px 10px;margin-top:6px}
.ops2 .del{font:inherit;font-size:12px;font-weight:600;padding:3px 9px;border-radius:6px;border:1px solid #D5D9E0;background:#FFFFFF;color:#8C1D13;cursor:pointer;white-space:nowrap}
.ops2 .del:disabled{opacity:.55;cursor:default}
.ops2 .del.ed{color:#1F2937}
.ops2 .acts{display:flex;gap:6px;flex:none}
.ops2 .link{background:none;border:none;padding:0;font:inherit;color:#2F6B50;font-weight:600;cursor:pointer;text-align:left}
.ops2 .link:hover{text-decoration:underline}
.ops2 .muted{color:#5B6370}
.ops2 .struck{text-decoration:line-through;color:#8A919C}
.ops2 .card.alert{border-color:#E7A8A1}
.ops2 .form2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.ops2 .bar{height:8px;border-radius:999px;background:#ECEEF2;overflow:hidden}
.ops2 .bar i{display:block;height:100%;background:#3D7B5E}

@media (max-width:1100px){.ops2 .kpis{grid-template-columns:repeat(3,minmax(0,1fr))}.ops2 .facts{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media (max-width:760px){.ops2 .wrap{padding:16px}.ops2 .kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.ops2 .facts{grid-template-columns:repeat(2,minmax(0,1fr))}.ops2 .g12>*{grid-column:1/-1 !important}.ops2 .form2{grid-template-columns:1fr}}
`

// The hub's pop-ups (opsConfirm, Dialog). antd renders them into <body>,
// outside .ops2, so they carry their own classes and these rules are scoped
// to those: .ops-confirm and .ops-dialog are only ever set by the hub.
export const OPS_PORTAL_CSS = `.ops-confirm .ant-modal-content,.ops-dialog .ant-modal-content{border-radius:16px;font-family:'Plus Jakarta Sans',system-ui,sans-serif}
.ops-confirm .ant-modal-content{padding:24px 26px 22px}
.ops-confirm .ant-modal-confirm-body{display:block}
.ops-confirm .ant-modal-confirm-title{font-size:18px;font-weight:700;line-height:1.35;color:#1B1F24}
.ops-confirm .ant-modal-confirm-content,.ops-confirm .ant-modal-confirm-paragraph{max-width:none;margin-top:8px;font-size:14px;line-height:1.5;color:#5B6370}
.ops-confirm .ant-modal-confirm-btns{margin-top:20px;display:flex;justify-content:flex-end;gap:10px}
.ops-confirm .ant-modal-confirm-btns .ant-btn{margin:0;height:42px;padding:0 18px;border-radius:10px;font-size:14px;font-weight:600;box-shadow:none}
.ops-confirm .ant-modal-confirm-btns .ant-btn-default{border:1px solid #E3E5EA;color:#1B1F24;background:#FFFFFF}
.ops-confirm .ant-modal-confirm-btns .ant-btn-default:hover{border-color:#C9CED6;color:#1B1F24}
.ops-confirm:not(.danger) .ant-modal-confirm-btns .ant-btn-primary{background:#24543F;border-color:#24543F;color:#FFFFFF}
.ops-confirm:not(.danger) .ant-modal-confirm-btns .ant-btn-primary:hover{background:#2F6B50;border-color:#2F6B50}
.ops-confirm.danger .ant-modal-confirm-btns .ant-btn-primary{background:#B42318;border-color:#B42318;color:#FFFFFF}
.ops-dialog .ant-modal-title{font-size:18px;font-weight:700;color:#1B1F24}
`

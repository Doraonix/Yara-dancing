// Comparison sheet for one dance: before (every frame) | initial | halfway | complete,
// in the same 3:4 card framing the wall uses.
// node render_stages.mjs CLEAN.json COMP.json OUT.png "r,g,b" "No. 01" FONTDIR
import { createRequire } from "module"; const { chromium } = createRequire(import.meta.url)("playwright");
import fs from "fs"; import path from "path"; import url from "url";
const [,, cleanP, compP, out, color, title, fontDir] = process.argv;
const here = path.dirname(url.fileURLToPath(import.meta.url));
const ink = fs.readFileSync(path.join(here, "../web/js/ink.js"), "utf8");
const html = `<!doctype html><meta charset=utf-8><style>
@font-face{font-family:SC;src:url(file://${fontDir}/NotoSerifSC%255Bwght%255D.ttf)}
@font-face{font-family:LA;src:url(file://${fontDir}/CormorantGaramond%255Bwght%255D.ttf)}
body{margin:0;background:#eef0ef;font-family:LA,SC,serif;color:#5d6367}
.row{display:flex;gap:26px;padding:30px 30px 18px}
.col{display:flex;flex-direction:column;gap:12px;align-items:flex-start}
canvas{width:270px;height:360px;background:#f6f7f5;box-shadow:0 0 0 1px rgba(40,52,60,.06)}
.t{font-size:14px;letter-spacing:.12em}.t b{font-weight:500;color:#2a2f35}
.h{padding:26px 30px 0;font-size:15px;letter-spacing:.14em;color:#2a2f35}
</style><div class=h>${title}</div><div class=row>
<div class=col><canvas id=a></canvas><div class=t><b>修改前</b>　每一帧都画</div></div>
<div class=col><canvas id=b></canvas><div class=t><b>初始</b>　墙上只有一笔</div></div>
<div class=col><canvas id=c></canvas><div class=t><b>发现到一半</b>　随音乐落笔</div></div>
<div class=col><canvas id=d></canvas><div class=t><b>完全显现</b>　看完之后</div></div></div>
<script>${ink}</script><script>
const clean=${fs.readFileSync(cleanP, "utf8")}, comp=${fs.readFileSync(compP, "utf8")};
const CW=540, CH=720, col='${color}';
function box(xy){let a=[1,1,0,0];for(const [x,y] of xy){a=[Math.min(a[0],x),Math.min(a[1],y),Math.max(a[2],x),Math.max(a[3],y)];}return a;}
function panel(id, crop, fn){ const FW=CW/crop.w, FH=FW/comp.aspect; const c=document.getElementById(id); c.width=CW; c.height=CH;
  fn(c.getContext('2d'), FW, FH, {x:crop.x*FW, y:crop.y*FH, w:CW, h:CH}); }
const allPh=[]; for(const k in clean.tracks) for(const s of clean.tracks[k]) allPh.push({role:k[1]==='w'?'second':'ground', i0:s.i0, xy:s.xy});
const allBox=box(allPh.flatMap(p=>p.xy));
panel('a', Ink.frameBox(allBox, comp.aspect, 0.75, 0.08, false), (ctx,FW,FH,v)=>Ink.drawAll(ctx, Ink.prepare(clean,FW,FH,allPh,v), col));
const crop=Ink.frameBox(comp.compbox, comp.aspect, 0.75, 0.17, false);
panel('b', crop, (ctx,FW,FH,v)=>{ const p=Ink.prepare(comp,FW,FH,null,v); Ink.drawGhost(ctx,p,col,0.11,st=>!st.sig); Ink.drawAll(ctx,p,col,st=>st.sig); });
panel('c', crop, (ctx,FW,FH,v)=>{ const p=Ink.prepare(comp,FW,FH,null,v); Ink.drawGhost(ctx,p,col,0.11);
  const mk=()=>{const e=document.createElement('canvas');e.width=CW;e.height=CH;return {el:e,ctx:e.getContext('2d')}};
  const wet=[...Array(p.lanes)].map(mk); const paper=document.createElement('canvas'); paper.width=CW; paper.height=CH;
  const L=new Ink.Live(p,col,paper.getContext('2d'),wet); const tR=Math.min(Math.max(comp.duration*0.5,2.5),Math.max(2.5,comp.duration-4));
  for(let t=0;t<tR;t+=1/60) L.update(t);
  ctx.drawImage(paper,0,0); for(const w of wet){ctx.globalAlpha=+w.el.style.opacity||0; ctx.drawImage(w.el,0,0);} ctx.globalAlpha=1; });
panel('d', crop, (ctx,FW,FH,v)=>Ink.drawAll(ctx, Ink.prepare(comp,FW,FH,null,v), col));
</script>`;
const tmp = path.join(path.dirname(out), "_stages.html"); fs.writeFileSync(tmp, html);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1250, height: 500 }, deviceScaleFactor: 2 });
p.on("pageerror", e => console.log("pageerror:", e.message));
await p.goto("file://" + tmp); await p.evaluate(() => document.fonts.ready); await p.screenshot({ path: out, fullPage: true });
await b.close(); fs.unlinkSync(tmp);

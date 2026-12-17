// Render a dance's finished line drawing to PNG with headless Chromium,
// using the same web/js/ink.js as the site.
// node render_preview.mjs DANCE.json OUT.png "r,g,b" [label1] [label2] [--debug-video-frame IMG]
import { createRequire } from "module"; const { chromium } = createRequire(import.meta.url)("playwright");
import fs from "fs"; import path from "path"; import url from "url";
const [,, dancePath, out, color = "38,43,51", l1 = "", l2 = ""] = process.argv;
const here = path.dirname(url.fileURLToPath(import.meta.url));
const ink = fs.readFileSync(path.join(here, "../web/js/ink.js"), "utf8");
const dance = fs.readFileSync(dancePath, "utf8");
const fontDir = process.env.FONT_DIR || "";
const html = `<!doctype html><meta charset=utf-8><style>
@font-face{font-family:Serif SC;src:url(file://${fontDir}/NotoSerifSC%255Bwght%255D.ttf)}
@font-face{font-family:Corm;src:url(file://${fontDir}/CormorantGaramond%255Bwght%255D.ttf)}
html,body{margin:0;background:#eef0ef}
.sheet{width:900px;padding:90px 0 70px;display:flex;flex-direction:column;align-items:center;background:#f3f4f2}
canvas{display:block}
.lab{width:560px;margin-top:34px;font:12px/1.9 Corm,'Serif SC',serif;color:#6d7276;letter-spacing:.08em;display:flex;justify-content:space-between}
.lab b{font-weight:500;color:#3c4146}
</style><div class=sheet id=s><canvas id=c></canvas><div class=lab><span><b>${l1}</b></span><span>${l2}</span></div></div>
<script>${ink}</script><script>
const d=${dance}; const A=4/5, Wd=560, Hd=Math.round(Wd/A), dpr=2;
const fr=Ink.frame(d,A);
// draw at the resolution the crop needs
const FW=Math.round(Wd*dpr/fr.w), FH=Math.round(FW/d.aspect);
const full=document.createElement('canvas'); full.width=FW; full.height=FH;
const prep=Ink.prepare(d,FW,FH);
let t=performance.now(); Ink.drawAll(full.getContext('2d'),prep,'${color}'); window.ms=performance.now()-t;
const c=document.getElementById('c'); c.width=Wd*dpr; c.height=Hd*dpr; c.style.width=Wd+'px'; c.style.height=Hd+'px';
c.getContext('2d').drawImage(full, fr.x*FW, fr.y*FH, fr.w*FW, fr.h*FH, 0,0,c.width,c.height);
// live-mode consistency check: step a clock at 60 Hz and compare with the static picture
const mk=()=>{const e=document.createElement('canvas'); e.width=FW; e.height=FH; return e;};
const paper=mk(), wet={}; for(const k of ['lw','rw','la','ra']){const e=mk(); wet[k]={el:e,ctx:e.getContext('2d')};}
const live=new Ink.Live(prep,'${color}',paper.getContext('2d'),wet);
t=performance.now(); let maxStep=0;
for(let ti=0; ti<=d.duration+0.1; ti+=1/60){const s0=performance.now(); live.update(ti); maxStep=Math.max(maxStep,performance.now()-s0);}
live.finish(); window.liveMs=performance.now()-t; window.maxStep=maxStep;
const a=full.getContext('2d').getImageData(0,0,FW,FH).data, b=paper.getContext('2d').getImageData(0,0,FW,FH).data;
let diff=0,cnt=0; for(let i=3;i<a.length;i+=4){ if(a[i]||b[i]){diff+=Math.abs(a[i]-b[i]);cnt++;} } window.diff=diff/cnt/255;
</script>`;
const tmp = path.join(path.dirname(out), "_preview.html"); fs.writeFileSync(tmp, html);
const b = await chromium.launch(); const p = await b.newPage({ deviceScaleFactor: 2, viewport: { width: 900, height: 1400 } });
p.on("console", m => console.log("console:", m.text())); p.on("pageerror", e => console.log("pageerror:", e.message));
await p.goto("file://" + tmp); await p.evaluate(() => document.fonts.ready);
console.log(await p.evaluate(() => JSON.stringify({ms:window.ms, liveMs:window.liveMs, maxStepMs:window.maxStep, liveVsStaticDiff:window.diff})));
await (await p.$("#s")).screenshot({ path: out });
await b.close(); fs.unlinkSync(tmp);

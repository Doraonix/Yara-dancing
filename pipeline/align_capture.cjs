// Capture paused frames of the film (ink hidden) and where the page puts the lead hand's line.
// WUJI_PASSWORD=... node align_capture.cjs http://localhost:8765/?debug OUTDIR
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const [,, URL0, OUT] = process.argv; fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const ctx = await b.newContext({ ...devices["Pixel 7"] }); const p = await ctx.newPage();
  await p.goto(URL0); await p.fill("#pw", process.env.WUJI_PASSWORD); await p.click("#go");
  await p.waitForSelector("#wall.shown"); await sleep(800);
  const n = await p.locator(".sheet").count(); const rows = [];
  for (let i = 0; i < n; i++) {
    await p.locator(".sheet").nth(i).scrollIntoViewIfNeeded(); await p.locator(".sheet").nth(i).tap();
    await p.waitForFunction(() => document.getElementById("video").currentTime > 0.1, null, { timeout: 15000 });
    const D = await p.evaluate(() => document.getElementById("video").duration);
    for (const frac of [0.3, 0.55, 0.8]) {
      const t = await p.evaluate(async (frac) => {
        const v = document.getElementById("video"); v.pause();
        v.currentTime = v.duration * frac; await new Promise((r) => v.addEventListener("seeked", r, { once: true }));
        v.style.transition = "none"; v.style.opacity = 1;
        document.getElementById("reveal").style.opacity = 0; document.getElementById("inklayer").style.visibility = "hidden";
        document.getElementById("tip").style.visibility = "hidden";
        return v.currentTime;
      }, frac);
      await sleep(300);
      const exp = await p.evaluate((t) => { const c = window.__wuji.cur(), L = c.L, tp = window.__wuji.tipAt(t);
        return { lead: c.d.lead, x: tp ? L.ox + tp[0] * L.FW : null, y: tp ? L.oy + tp[1] * L.FH : null, torso: c.d.torso || null, FH: L.FH }; }, t);
      const file = path.join(OUT, `a-${i + 1}-${Math.round(frac * 100)}.png`);
      await p.screenshot({ path: file });
      rows.push({ i: i + 1, t, file, ...exp });
      await p.evaluate(() => { document.getElementById("inklayer").style.visibility = ""; document.getElementById("tip").style.visibility = ""; });
    }
    await p.keyboard.press("Escape"); await sleep(1300);
  }
  fs.writeFileSync(path.join(OUT, "align.json"), JSON.stringify(rows, null, 1));
  await b.close();
})();

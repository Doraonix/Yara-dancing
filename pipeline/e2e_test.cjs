// End-to-end check of the built site in headless Chromium.
// WUJI_PASSWORD=... node e2e_test.cjs http://localhost:8765/ OUTDIR [single.html]
// Emulates an Android phone with touch; also runs desktop, offline and single-file checks.
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const [,, URL0, OUT, SINGLE] = process.argv;
const PW = process.env.WUJI_PASSWORD;
fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const watch = (p, tag) => {
  p.on("pageerror", (e) => errors.push(`${tag} pageerror: ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error") errors.push(`${tag} console: ${m.text()}`); });
};
const vt = (p) => p.evaluate(() => document.getElementById("video").currentTime);

async function unlock(p, pw) {
  await p.fill("#pw", pw);
  await p.tap ? p.locator("#go").tap().catch(() => p.click("#go")) : p.click("#go");
}

async function playthrough(p, i, tag, opts) {
  const sheets = p.locator(".sheet");
  await sheets.nth(i).scrollIntoViewIfNeeded(); await sleep(400);
  await sheets.nth(i).tap();
  // wait for playback to start
  let t = 0, waited = 0;
  while (t < 0.05 && waited < 15000) { await sleep(150); waited += 150; t = await vt(p); }
  const info = await p.evaluate(() => ({ dur: document.getElementById("video").duration, label: document.getElementById("plabel").textContent }));
  log(`  ${tag} #${i + 1} started after ${waited} ms, film ${info.dur?.toFixed(2)} s ${info.label ? "[" + info.label + "]" : ""}`);
  const D = info.dur;
  const shots = opts.shots ? [0.28 * D, 0.5 * D + 1.6, 0.5 * D + 4.6] : [];
  const names = ["half", "reveal", "film"];
  // sync check: video clock vs wall clock over the play
  const w0 = Date.now(), v0 = await vt(p);
  for (let k = 0; k < shots.length; k++) {
    while ((await vt(p)) < shots[k] && !(await p.evaluate(() => document.getElementById("video").ended))) await sleep(60);
    await p.screenshot({ path: path.join(OUT, `${tag}-${i + 1}-${names[k]}.png`) });
  }
  if (opts.full) {
    let ended = false;
    while (!ended) { await sleep(250); ended = await p.evaluate(() => document.getElementById("plabel").classList.contains("on")); }
    const drift = ((Date.now() - w0) / 1000) - (D - v0);
    log(`  ${tag} #${i + 1} ended; wall-clock vs film-time drift ${drift.toFixed(2)} s (includes polling latency)`);
    await sleep(1600);
    if (opts.shots) await p.screenshot({ path: path.join(OUT, `${tag}-${i + 1}-end.png`) });
    await p.tap("body", { position: { x: 200, y: 400 } }).catch(() => p.mouse.click(200, 400));
  } else {
    await sleep(opts.hold || 2500);
    await p.locator("#close").tap().catch(() => p.click("#close"));
  }
  await sleep(1300);
  const hidden = await p.evaluate(() => document.getElementById("player").hidden);
  if (!hidden) errors.push(`${tag} #${i + 1}: player did not close`);
}

(async () => {
  const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });

  /* ---------- phone ---------- */
  const phone = await b.newContext({ ...devices["Pixel 7"] });
  const p = await phone.newPage(); watch(p, "phone");
  const t0 = Date.now();
  await p.goto(URL0); await p.waitForSelector("#pw");
  log(`phone: gate visible after ${Date.now() - t0} ms`);
  await p.screenshot({ path: path.join(OUT, "phone-0-gate.png") });
  // wrong password
  await unlock(p, "not-the-password"); await sleep(2500);
  const wrong = await p.evaluate(() => ({ gate: !document.getElementById("gate").hidden, cls: document.getElementById("gate-form").className }));
  log("phone: wrong password ->", JSON.stringify(wrong));
  if (!wrong.gate) errors.push("wrong password opened the wall");
  // right password
  const tu = Date.now();
  await unlock(p, PW);
  await p.waitForSelector("#wall.shown", { timeout: 20000 });
  log(`phone: unlocked + wall in ${Date.now() - tu} ms`);
  await sleep(1500);
  await p.screenshot({ path: path.join(OUT, "phone-1-wall-top.png") });
  const n = await p.locator(".sheet").count(); log(`phone: ${n} works on the wall`);
  for (let i = 0; i < n; i++) {
    const s = p.locator(".sheet").nth(i);
    await s.scrollIntoViewIfNeeded(); await p.evaluate((i) => document.querySelectorAll(".sheet")[i].scrollIntoView({ block: "center" }), i);
    await sleep(3000);
    await p.locator(".work").nth(i).screenshot({ path: path.join(OUT, `wall-initial-${i + 1}.png`) });
  }
  // play every work through on the phone
  for (let i = 0; i < n; i++) await playthrough(p, i, "phone", { full: true, shots: true });
  for (let i = 0; i < n; i++) {
    await p.evaluate((i) => document.querySelectorAll(".sheet")[i].scrollIntoView({ block: "center" }), i); await sleep(600);
    await p.locator(".work").nth(i).screenshot({ path: path.join(OUT, `wall-complete-${i + 1}.png`) });
  }
  await p.evaluate(() => window.scrollTo(0, 0)); await sleep(500);
  await p.screenshot({ path: path.join(OUT, "phone-2-wall-after.png") });

  /* ---------- Android back gesture closes the player ---------- */
  await p.locator(".sheet").nth(0).scrollIntoViewIfNeeded(); await p.locator(".sheet").nth(0).tap(); await sleep(2500);
  await p.goBack(); await sleep(1300);
  log("phone: back button closes player ->", await p.evaluate(() => document.getElementById("player").hidden));

  /* ---------- offline (service worker) ---------- */
  await phone.setOffline(true);
  await p.reload(); await p.waitForSelector("#pw", { timeout: 10000 }).catch(() => errors.push("offline: gate did not load"));
  await unlock(p, PW);
  const off = await p.waitForSelector("#wall.shown", { timeout: 15000 }).then(() => true).catch(() => false);
  log("offline: wall after reload ->", off);
  if (off) {
    await playthrough(p, 0, "offline", { hold: 3000 });
    await p.screenshot({ path: path.join(OUT, "offline-wall.png") });
  }
  await phone.setOffline(false);

  /* ---------- offline, never-opened film ---------- */
  const fresh = await b.newContext({ ...devices["Pixel 7"] });
  const q = await fresh.newPage(); watch(q, "fresh");
  await q.goto(URL0); await unlock(q, PW); await q.waitForSelector("#wall.shown");
  await sleep(1500); await fresh.setOffline(true);
  const sq = q.locator(".sheet").nth(1); await sq.scrollIntoViewIfNeeded(); await sq.tap(); await sleep(4500);
  log("offline, film never opened -> label:", await q.evaluate(() => document.getElementById("plabel").textContent));
  await q.screenshot({ path: path.join(OUT, "offline-nofilm.png") });
  await fresh.close();

  /* ---------- desktop ---------- */
  const desk = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const d = await desk.newPage(); watch(d, "desktop");
  await d.goto(URL0); await d.fill("#pw", PW); await d.press("#pw", "Enter");
  await d.waitForSelector("#wall.shown"); await sleep(1800);
  await d.screenshot({ path: path.join(OUT, "desktop-1-wall.png") });
  await d.evaluate(() => window.scrollTo(0, 700)); await sleep(3200);
  await d.screenshot({ path: path.join(OUT, "desktop-2-wall-scrolled.png") });
  await d.locator(".sheet").nth(4).scrollIntoViewIfNeeded(); await d.locator(".sheet").nth(4).click();
  let tt = 0; while (tt < 8.6) { await sleep(200); tt = await vt(d); }
  await d.screenshot({ path: path.join(OUT, "desktop-3-player.png") });
  await d.keyboard.press("Escape"); await sleep(1200);
  await desk.close();

  /* ---------- single offline file ---------- */
  if (SINGLE) {
    const sc = await b.newContext({ ...devices["Pixel 7"], offline: true });
    const s = await sc.newPage(); watch(s, "single");
    const ts = Date.now();
    await s.goto("file://" + SINGLE); await s.waitForSelector("#pw");
    log(`single file: gate after ${Date.now() - ts} ms`);
    await unlock(s, PW); await s.waitForSelector("#wall.shown", { timeout: 30000 });
    await playthrough(s, 2, "single", { hold: 4000 });
    log("single file: ok");
    await sc.close();
  }

  await b.close();
  log(errors.length ? "ERRORS:\n" + errors.join("\n") : "no page errors");
})();

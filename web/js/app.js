/* 舞迹 · app
 * Gate → wall → player.
 *
 * Discovery, in three steps (unchanged across the seven pages):
 *  1. On the wall each work first shows a single stroke: the most expressive
 *     gesture of that dance, which writes itself once as the work comes into
 *     view. The rest is only a faint memory of where lines will be.
 *  2. Opening a work plays the dance. Each chosen phrase is drawn at the exact
 *     moment she danced it, in time with the music; between phrases a small
 *     tip follows her hand without marking. Halfway through, the film rises
 *     out of the lines.
 *  3. When the dance ends the finished picture stays, and the wall remembers:
 *     from then on that work shows the complete picture.
 * Each dance is drawn in its own medium (styles.js); the way in and out, the
 * film's emergence and the controls are the same everywhere.
 */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const DBG = /[?&]debug\b/.test(location.search) ? new URLSearchParams(location.search) : null;
  // modest devices draw at 2× (still sharp); others up to 2.5×
  const MODEST = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 3;
  const DPR = () => Math.min(DBG && DBG.get("dpr") ? +DBG.get("dpr") : (MODEST ? 2 : 2.5), window.devicePixelRatio || 1);
  const BG_DPR = () => Math.min(2, window.devicePixelRatio || 1);
  const REVEAL_SECONDS = 3.4;
  const { ALL: STY, Painter, sm: smooth } = window.Styles;

  let KEY = null, M = null;
  const seen = (() => { try { return new Set(JSON.parse(localStorage.getItem("wuji.seen") || "[]")); } catch (e) { return new Set(); } })();
  const saveSeen = () => { try { localStorage.setItem("wuji.seen", JSON.stringify([...seen])); } catch (e) {} };
  const pad = (n) => String(n).padStart(2, "0");
  const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const styleOf = (d) => STY[d.style] || STY.sumi;

  /* ---------------- room: plaster, light, dust (gate and wall) ---------------- */
  const urls = {};
  async function makeSurfaces() {
    const d = BG_DPR();
    // plaster tooth for the wall
    const N = 512, pl = Tex.canvas(N, N), x = pl.getContext("2d");
    x.globalAlpha = 0.55; x.drawImage(Tex.toothTile(N, 101, [[16, 1], [40, 0.8], [96, 0.5]], 2.4), 0, 0);
    x.globalAlpha = 0.35; x.drawImage(Tex.toothTile(N, 105, [[64, 1], [128, 0.5]], 1.6), 0, 0); x.globalAlpha = 1;
    x.globalAlpha = 0.5; x.drawImage(Tex.grainTile(N, 102, 0.12), 0, 0);
    urls.plaster = await Tex.toURL("plaster", pl);
    urls.grain = await Tex.toURL("grain", Tex.grainTile(256, 103, 0.55));
    urls.speck = await Tex.toURL("speck", Tex.grainTile(256, 104, 0.35, "dark"));
    // sprocket strip tile
    const sw = Math.round(28 * d), sh = Math.round(22 * d), sp = Tex.canvas(sw, sh), s = sp.getContext("2d");
    s.fillStyle = "#070605"; s.fillRect(0, 0, sw, sh);
    s.fillStyle = "rgba(216,196,150,.30)";
    const hw = sw * 0.42, hh = sh * 0.46, r = 2.5 * d, hx = (sw - hw) / 2, hy = (sh - hh) / 2;
    s.beginPath(); s.moveTo(hx + r, hy); s.arcTo(hx + hw, hy, hx + hw, hy + hh, r); s.arcTo(hx + hw, hy + hh, hx, hy + hh, r); s.arcTo(hx, hy + hh, hx, hy, r); s.arcTo(hx, hy, hx + hw, hy, r); s.fill();
    urls.sprocket = await Tex.toURL("sprocket" + d, sp);
    // the same strip for the wall: holes cut through, so the wall shows
    const sw2 = Tex.canvas(sw, sh), s2 = sw2.getContext("2d");
    s2.fillStyle = "#1a140f"; s2.fillRect(0, 0, sw, sh); s2.globalCompositeOperation = "destination-out";
    s2.beginPath(); s2.moveTo(hx + r, hy); s2.arcTo(hx + hw, hy, hx + hw, hy + hh, r); s2.arcTo(hx + hw, hy + hh, hx, hy + hh, r); s2.arcTo(hx, hy + hh, hx, hy, r); s2.arcTo(hx, hy, hx + hw, hy, r); s2.fill();
    urls.sprocketWall = await Tex.toURL("sprocketw" + d, sw2);
    const root = document.documentElement.style;
    root.setProperty("--plaster", `url(${urls.plaster})`); root.setProperty("--plaster-size", `${N / 2}px`);
    root.setProperty("--sprocket", `url(${urls.sprocket})`); root.setProperty("--sprocket-wall", `url(${urls.sprocketWall})`); root.setProperty("--sprocket-h", `${sh / d}px`);
    root.setProperty("--grain", `url(${urls.grain})`); root.setProperty("--speck", `url(${urls.speck})`);
  }
  function makeDust() {
    const host = $("dust"), r = Tex.rng(3);
    for (let i = 0; i < 16; i++) {
      const e = document.createElement("i"), s = 1.6 + r() * 2.6;
      Object.assign(e.style, { left: (8 + r() * 70).toFixed(1) + "%", top: (r() * 100).toFixed(1) + "%", width: s + "px", height: s + "px",
        animationDuration: (22 + r() * 20).toFixed(1) + "s, " + (4 + r() * 5).toFixed(1) + "s", animationDelay: (-r() * 40).toFixed(1) + "s, " + (-r() * 6).toFixed(1) + "s" });
      host.appendChild(e);
    }
  }
  const surfaces = makeSurfaces().catch((e) => console.warn(e));
  makeDust();
  const fontsReady = (document.fonts && document.fonts.load)
    ? Promise.all(['700 40px "Wuji Latin"', '700 40px "Wuji SC"', '400 20px "Wuji SC"'].map((f) => document.fonts.load(f, "舞迹0123456789"))).catch(() => {})
    : Promise.resolve();

  /* ---------------- gate ---------------- */
  const form = $("gate-form"), pw = $("pw");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (form.classList.contains("busy")) return;
    const v = pw.value;
    if (!v) { pw.focus(); return; }
    form.classList.add("busy"); form.classList.remove("wrong");
    try {
      const key = await Vault.unlock(v);
      if (!key) { wrong(); return; }
      KEY = key;
      M = JSON.parse(new TextDecoder().decode(await Vault.open(key, "m.bin")));
      pw.value = ""; pw.blur();
      await Promise.all([surfaces, fontsReady]);
      enterWall();
    } catch (err) {
      console.warn(err);
      wrong();
    } finally { form.classList.remove("busy"); }
  });
  // a build without a password: show the title for a moment, then walk onto the wall
  Vault.openKey().then(async (key) => {
    if (!key) return;
    form.style.visibility = "hidden";
    KEY = key;
    M = JSON.parse(new TextDecoder().decode(await Vault.open(key, "m.bin")));
    await Promise.all([surfaces, fontsReady, new Promise((r) => setTimeout(r, 1200))]);
    enterWall();
  }).catch((err) => console.warn(err));
  function wrong() {
    form.classList.remove("wrong"); void form.offsetWidth; form.classList.add("wrong");
    pw.value = ""; pw.focus();
  }

  function enterWall() {
    const gate = $("gate"), wall = $("wall");
    gate.classList.add("leaving");
    setTimeout(() => {
      gate.hidden = true; wall.hidden = false; window.scrollTo(0, 0);
      buildWall();
      requestAnimationFrame(() => wall.classList.add("shown"));
    }, 700);
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  /* ---------------- surfaces (cached) ---------------- */
  const bgCache = new Map();
  function surface(d, i, w, h, card) {
    const key = `${d.style}.${w}x${h}.${card ? "c" : "p"}`;
    if (bgCache.has(key)) return bgCache.get(key);
    const c = Tex.canvas(w, h);
    styleOf(d).bg(c.getContext("2d"), w, h, { dpr: card ? DPR() : BG_DPR(), card, no: pad(i + 1) });
    if (!card) for (const k of [...bgCache.keys()]) if (k.endsWith(".p")) bgCache.delete(k);
    bgCache.set(key, c);
    return c;
  }
  // offscreen layer sets, reused
  const pools = new Map();
  function pool(tag, S, w, h) {
    const key = `${tag}.${S.key}`;
    let p = pools.get(key);
    if (!p || p.w !== w || p.h !== h) {
      p = { w, h, layers: {} };
      const names = S.layers.slice(); if (S.mode === "wet" && !names.some((l) => l.name === "wet")) names.push({ name: "wet" });
      for (const L of names) { const k = L.scale || 1, c = Tex.canvas(w * k, h * k); p.layers[L.name] = { canvas: c, ctx: c.getContext("2d") }; }
      pools.set(key, p);
    }
    return p.layers;
  }

  /* ---------------- wall ---------------- */
  let renderIO, hintIO;
  function buildWall() {
    document.title = M.title || "舞迹";
    const works = $("works"); works.innerHTML = "";
    renderIO = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) renderCard(e.target.__d, true); }), { rootMargin: "80% 0px" });
    hintIO = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting && e.intersectionRatio >= 0.55) hint(e.target.__d); }), { threshold: [0, 0.55, 0.8] });
    M.dances.forEach((d, i) => {
      const fig = document.createElement("figure"); fig.className = `work st-${d.style}`;
      const obj = document.createElement("div"); obj.className = "obj";
      const sheet = document.createElement("div"); sheet.className = "sheet"; sheet.tabIndex = 0;
      sheet.setAttribute("role", "button"); sheet.setAttribute("aria-label", `No. ${pad(i + 1)} ${d.name || ""}`);
      const cv = document.createElement("canvas"); sheet.appendChild(cv);
      obj.appendChild(sheet);
      for (const k of ["d1", "d2"]) { const e = document.createElement("i"); e.className = "deco " + k; obj.appendChild(e); }
      const cap = document.createElement("figcaption"); cap.className = "plaque";
      cap.innerHTML = labelHTML(d, i);
      fig.append(obj, cap); works.appendChild(fig);
      d._card = { fig, obj, sheet, cv, k: seen.has(d.id) ? 1 : 0, hinted: seen.has(d.id) };
      sheet.__d = d; d._i = i;
      sheet.addEventListener("click", () => openPlayer(i));
      sheet.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); openPlayer(i); } });
      renderIO.observe(sheet); hintIO.observe(sheet);
    });
    parallax();
    // paint the cards further down while the visitor is still looking at the first ones
    const idle = window.requestIdleCallback || ((f) => setTimeout(f, 120));
    const q = M.dances.slice();
    const next = () => { const d = q.shift(); if (!d || cur) return; renderCard(d, true); idle(next, { timeout: 1500 }); };
    setTimeout(() => idle(next, { timeout: 1500 }), 600);
  }

  function labelHTML(d, i) {
    const extra = [d.date && `<span class="date">${esc(d.date)}</span>`, d.line && `<span class="line">${esc(d.line)}</span>`].filter(Boolean).join("");
    return `<span class="no">No. ${pad(i + 1)}</span><span class="nm">${esc(d.name)}</span>${extra ? `<span class="extra">${extra}</span>` : ""}`;
  }

  // works sit at slightly different depths: a little parallax while scrolling
  let pxRaf = 0;
  function parallax() {
    const run = () => {
      pxRaf = 0; if (!M || cur) return;
      const vh = window.innerHeight;
      for (const d of M.dances) {
        const c = d._card; if (!c) continue;
        const r = c.fig.getBoundingClientRect(); if (r.bottom < -200 || r.top > vh + 200) continue;
        const k = ((r.top + r.height / 2) - vh / 2) / vh;
        c.obj.style.transform = `translate3d(0, ${(k * -14).toFixed(1)}px, 0)`;
      }
    };
    window.addEventListener("scroll", () => { if (!pxRaf) pxRaf = requestAnimationFrame(run); }, { passive: true });
    run();
  }

  function cardView(d, cw, ch) {
    const crop = Ink.frameBox(d.compbox, d.aspect, cw / ch, 0.17, false);
    const FW = cw / crop.w, FH = FW / d.aspect;
    return { crop, FW, FH, view: { x: crop.x * FW, y: crop.y * FH, w: cw, h: ch } };
  }

  function renderCard(d, lazy) {
    const c = d._card, r = c.cv.getBoundingClientRect(), dpr = DPR();
    const cw = Math.round(r.width * dpr), ch = Math.round(r.height * dpr);
    if (!cw || !ch) return;
    const key = `${cw}x${ch}.${seen.has(d.id)}.${c.k}`;
    if (lazy && c.drawn === key) return;
    c.drawn = key;
    if (c.cv.width !== cw || c.cv.height !== ch) { c.cv.width = cw; c.cv.height = ch; c.prep = null; }
    if (!c.prep) { c.v = cardView(d, cw, ch); c.prep = Ink.prepare(d, c.v.FW, c.v.FH, null, c.v.view); c.base = null; c.hp = null; }
    const S = styleOf(d), ctx = c.cv.getContext("2d"), done = seen.has(d.id);
    ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;
    // surface + faint memory, cached per card
    if (!c.base || c.base.done !== done) {
      const b = Tex.canvas(cw, ch), bx = b.getContext("2d");
      bx.drawImage(surface(d, d._i, cw, ch, true), 0, 0);
      if (!done) S.ghost(bx, { prep: c.prep, dpr }, (st) => !st.sig);
      c.base = b; b.done = done;
    }
    ctx.drawImage(c.base, 0, 0);
    const sig = (st) => st.sig;
    if (!done && c.k > 0 && c.k < 1) {
      // writing cue: keep one painter and only add the new part each frame
      if (!c.hp) c.hp = new Painter(S, c.prep, d, pool("hint", S, cw, ch), { dpr });
      c.hp.progress(sig, c.k); c.hp.composite(ctx);
      return;
    }
    c.hp = null;
    const P = new Painter(S, c.prep, d, pool("card", S, cw, ch), { dpr });
    if (done) P.still(); else if (c.k >= 1) P.still(sig);
    P.composite(ctx);
  }

  // the one light cue: the signature stroke writes itself as the work arrives
  function hint(d) {
    const c = d._card;
    if (c.hinted) return; c.hinted = true;
    const t0 = performance.now(), dur = 2000;
    const tick = (now) => {
      c.k = smooth((now - t0) / dur);
      renderCard(d);
      if (c.k < 1) requestAnimationFrame(tick);
    };
    setTimeout(() => requestAnimationFrame(tick), 250);
  }

  let resizeT;
  window.addEventListener("resize", () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(() => {
      if (M) M.dances.forEach((d) => { if (d._card) { d._card.prep = null; renderCard(d); } });
      if (cur) relayout();
    }, 150);
  });

  /* ---------------- player ---------------- */
  const P = {
    el: $("player"), bg: $("player-bg"), back: $("pfx-back"), front: $("pfx-front"), content: $("pcontent"), stage: $("stage"),
    video: $("video"), reveal: $("reveal"), ink: $("inklayer"), ghost: $("ghost"), sig: $("sig"), tip: $("tip"),
    label: $("plabel"), close: $("close"), pause: $("pausemark"),
  };
  let cur = null;

  function layout(d, finished) {
    const vw = window.innerWidth, vh = window.innerHeight, dpr = DPR();
    // while dancing: frame her whole movement; once finished: centre the picture like a print
    const crop = finished ? Ink.frameBox(d.compbox, d.aspect, vw / vh, 0.2, false)
                          : Ink.frameBox(Ink.unionBox(d.bodybox, d.compbox), d.aspect, vw / vh, 0.08);
    const FW = vw / crop.w, FH = FW / d.aspect;               // whole frame in css px
    return { vw, vh, dpr, crop, FW, FH, ox: -crop.x * FW, oy: -crop.y * FH };
  }

  function sizeCanvas(cv, w, h, cssW, cssH) { cv.width = Math.max(1, Math.round(w)); cv.height = Math.max(1, Math.round(h)); cv.style.width = cssW + "px"; cv.style.height = cssH + "px"; }

  function paintBg() {
    const d = cur.d, k = BG_DPR(), w = Math.round(window.innerWidth * k), h = Math.round(window.innerHeight * k);
    let c = P.bg.querySelector("canvas");
    if (!c) { c = document.createElement("canvas"); P.bg.appendChild(c); }
    sizeCanvas(c, w, h, window.innerWidth, window.innerHeight);
    c.getContext("2d").drawImage(surface(d, cur.i, w, h, false), 0, 0);
  }

  function setupLayers() {
    const d = cur.d, S = cur.S, L = cur.L = layout(d, cur.ended), dpr = L.dpr;
    const cw = Math.round(L.vw * dpr), ch = Math.round(L.vh * dpr);
    for (const cv of [P.ghost, P.sig]) sizeCanvas(cv, cw, ch, L.vw, L.vh);
    // the emergence is a brief soft transition: one canvas pixel per CSS pixel is plenty
    const rk = Math.min(1, dpr / 2);
    sizeCanvas(P.reveal, L.vw * rk, L.vh * rk, L.vw, L.vh);
    cur.prep = Ink.prepare(d, L.FW * dpr, L.FH * dpr, null, { x: -L.ox * dpr, y: -L.oy * dpr, w: cw, h: ch });
    // the drawing's own layers, composited by CSS exactly as Painter.composite does
    P.ink.querySelectorAll(".dyn").forEach((e) => e.remove());
    const layers = {}, list = S.layers.slice();
    if (S.mode === "wet" && !list.some((l) => l.name === "wet")) list.push({ name: "wet" });
    for (const Ld of list) {
      const e = document.createElement("canvas"), k = Ld.scale || 1;
      e.className = "layer dyn"; sizeCanvas(e, cw * k, ch * k, L.vw, L.vh);
      if (Ld.opacity != null) e.style.opacity = Ld.opacity;
      if (Ld.blend) e.style.mixBlendMode = Ld.blend;
      if (Ld.dx || Ld.dy) e.style.transform = `translate(${Ld.dx || 0}px, ${Ld.dy || 0}px)`;
      P.ink.appendChild(e);
      layers[Ld.name] = { canvas: e, ctx: e.getContext("2d"), el: e };
    }
    let wet = null;
    if (S.mode === "ink") {
      wet = [];
      for (let i = 0; i < cur.prep.lanes; i++) {
        const e = document.createElement("canvas"); e.className = "layer dyn";
        sizeCanvas(e, cw, ch, L.vw, L.vh); e.style.opacity = 0; P.ink.appendChild(e);
        wet.push({ el: e, ctx: e.getContext("2d") });
      }
    }
    cur.painter = new Painter(S, cur.prep, d, layers, { dpr, host: P.el, wet });
    Object.assign(P.video.style, { left: L.ox + "px", top: L.oy + "px", width: L.FW + "px", height: L.FH + "px" });
    // ghost and the remembered signature (both still)
    const g = P.ghost.getContext("2d"); g.clearRect(0, 0, cw, ch);
    S.ghost(g, cur.painter, null);
    const s = P.sig.getContext("2d"); s.clearRect(0, 0, cw, ch);
    if (!cur.started || cur.ended) {
      const sp = new Painter(S, cur.prep, d, pool("sig", S, cw, ch), { dpr });
      if (seen.has(d.id)) sp.still(); else sp.still((st) => st.sig);
      sp.composite(s);
    }
    cur.aura = null;
    if (S.prewarm) S.prewarm(P.reveal.width, P.reveal.height);
  }

  function relayout() {
    const t = clock();
    paintBg(); setupLayers();
    cur.painter.update(t);
    if (cur.ended) cur.painter.finish();
  }

  // transform that makes the current layer layout look like another view of the frame
  function mapTo(FW, ox, oy) {
    const L = cur.L, a = FW / L.FW;
    return `translate(${ox - a * L.ox}px, ${oy - a * L.oy}px) scale(${a})`;
  }
  function flipTransform(d) {
    const R = d._card.cv.getBoundingClientRect(), v = cardView(d, R.width, R.height);
    return mapTo(v.FW, R.left - v.view.x, R.top - v.view.y);
  }

  function ambient(S) {
    P.back.innerHTML = ""; P.front.innerHTML = "";
    if (S.ambient) S.ambient(P.back, P.front, { urls, dpr: DPR() });
  }

  async function openPlayer(i) {
    if (cur || !M) return;
    const d = M.dances[i], S = styleOf(d);
    cur = { d, i, S, started: false, ended: false, paused: false, url: null, noVideo: false, raf: 0, tR: Math.min(Math.max(d.duration * 0.5, 2.5), Math.max(2.5, d.duration - REVEAL_SECONDS - 0.6)) };
    history.pushState({ wuji: "player" }, "");
    P.el.className = `player st-${S.key}${S.dark ? " dark" : ""}`;
    P.el.hidden = false;
    P.label.classList.remove("on"); P.label.innerHTML = labelHTML(d, i);
    P.video.style.transition = "none"; P.video.style.opacity = 0; P.video.style.filter = S.videoFilter || "";
    P.reveal.style.transition = "none"; P.reveal.style.opacity = 1; P.reveal.style.filter = S.videoFilter || "";
    P.reveal.getContext("2d").clearRect(0, 0, P.reveal.width, P.reveal.height);
    P.ink.classList.remove("over-video"); P.ink.style.opacity = 1; P.ink.style.mixBlendMode = "";
    P.ghost.style.opacity = 1; P.sig.style.opacity = 1; P.tip.classList.remove("on");
    paintBg(); setupLayers(); ambient(S);
    P.content.classList.remove("anim");
    P.content.style.transform = flipTransform(d);
    d._card.sheet.classList.add("away");
    void P.content.offsetWidth;
    requestAnimationFrame(() => {
      P.video.style.transition = ""; P.reveal.style.transition = "";
      P.content.classList.add("anim"); P.content.style.transform = "none"; P.el.classList.add("open");
    });
    const zoomed = new Promise((r) => setTimeout(r, 850));
    const loaded = loadVideo(d).catch((err) => { console.warn(err); cur && (cur.noVideo = true); });
    const me = cur;
    await Promise.all([zoomed, loaded]);
    if (cur !== me) return;
    start();
  }

  async function loadVideo(d) {
    const buf = await Vault.open(KEY, d.video);
    if (!cur) return;
    const url = URL.createObjectURL(new Blob([buf], { type: "video/mp4" }));
    cur.url = url;
    await new Promise((res, rej) => {
      const v = P.video;
      const ok = () => { cleanup(); res(); }, bad = () => { cleanup(); rej(new Error("video")); };
      const cleanup = () => { v.removeEventListener("loadeddata", ok); v.removeEventListener("error", bad); };
      v.addEventListener("loadeddata", ok); v.addEventListener("error", bad);
      v.src = url; v.load();
    });
  }

  function start() {
    // the surface is laid afresh: the remembered stroke fades and is redrawn live
    P.sig.style.opacity = 0;
    cur.started = true;
    P.el.classList.add("playing");
    if (cur.noVideo) {
      cur.clock0 = performance.now();
      P.label.innerHTML = `<span class="nm">视频未能载入</span>`; P.label.classList.add("on");
    } else {
      P.video.currentTime = 0;
      const p = P.video.play();
      if (p && p.catch) p.catch(() => { cur.paused = true; P.pause.classList.add("on"); });
    }
    P.tip.classList.add("on");
    cur.raf = requestAnimationFrame(loop);
    // build the reveal's mask early, away from the moment it is needed
    const me = cur; setTimeout(() => { if (cur === me && !cur.aura && !cur.ended) cur.aura = buildAura(); }, 400);
  }

  function clock() {
    if (!cur || !cur.started) return 0;
    if (cur.noVideo) return cur.paused ? cur.pausedAt : (performance.now() - cur.clock0) / 1000;
    return P.video.currentTime;
  }

  function tipAt(t) {
    const d = cur.d, f = t * d.tipfps;
    for (const s of d.tip) {
      const k = f - s.i0;
      if (k >= 0 && k <= s.xy.length - 1) {
        const i = Math.floor(k), u = k - i, a = s.xy[i], b = s.xy[Math.min(s.xy.length - 1, i + 1)];
        return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
      }
    }
    return null;
  }

  // if the device struggles, the page quietly drops its continuous ambient motion
  function governor(now) {
    const g = cur.gov || (cur.gov = { last: now, dts: [] });
    g.dts.push(now - g.last); g.last = now;
    if (g.dts.length === 60) {
      const a = g.dts.slice(5).sort((x, y) => x - y), med = a[a.length >> 1];
      if (med > 24) P.el.classList.add("lite");
    }
  }

  function loop(now) {
    if (!cur) return;
    governor(now);
    const t = clock(), d = cur.d, L = cur.L;
    cur.painter.update(t);
    // the hovering tip on the lead hand (until the film appears)
    const tp = t < cur.tR + 0.5 ? tipAt(t) : null;
    if (tp) { P.tip.style.transform = `translate(${L.ox + tp[0] * L.FW}px, ${L.oy + tp[1] * L.FH}px)`; P.tip.classList.add("on"); }
    else P.tip.classList.remove("on");
    // the film rising out of the lines
    if (!cur.noVideo) {
      const p = (t - cur.tR) / REVEAL_SECONDS;
      if (p > 0 && !cur.revealDone) drawReveal(Math.min(1, p), t);
      if (p > 0 && !P.ink.classList.contains("over-video")) {
        P.ink.classList.add("over-video"); P.ink.style.mixBlendMode = cur.S.over.blend; P.ink.style.opacity = cur.S.over.opacity; P.ghost.style.opacity = 0;
      }
    }
    if (cur.noVideo && t >= d.duration) { finish(); return; }
    cur.raf = requestAnimationFrame(loop);
  }

  function buildAura() {
    const L = cur.L, w = P.reveal.width, h = P.reveal.height, s = w / (L.vw * L.dpr);
    const c = Tex.canvas(w, h), x = c.getContext("2d");
    const band = Math.max(8, 0.075 * L.FH * L.dpr * s);
    x.filter = `blur(${Math.round(band * 0.45)}px)`;
    x.lineCap = x.lineJoin = "round"; x.strokeStyle = "#000"; x.lineWidth = band;
    const tEnd = cur.tR + REVEAL_SECONDS;
    for (const st of cur.prep.strokes) {
      if (st.t0 > tEnd) continue;
      const p = new Path2D(); let first = true;
      for (const q of st.pts) { if (q.t > tEnd) break; if (first) { p.moveTo(q.x * s, q.y * s); first = false; } else p.lineTo(q.x * s, q.y * s); }
      x.stroke(p);
    }
    return c;
  }

  function drawReveal(p, t) {
    const L = cur.L, rc = P.reveal.getContext("2d"), w = P.reveal.width, h = P.reveal.height, s = w / L.vw;
    const cb = cur.d.compbox;
    const R = {
      video: P.video, w, h, t,
      vx: L.ox * s, vy: L.oy * s, vw: L.FW * s, vh: L.FH * s,
      cx: (L.ox + (cb[0] + cb[2]) / 2 * L.FW) * s, cy: (L.oy + (cb[1] + cb[3]) / 2 * L.FH) * s,
      aura: () => cur.aura || (cur.aura = buildAura()),
    };
    cur.S.reveal(rc, R, p);
    if (p >= 0.88 && P.video.style.opacity !== "1") P.video.style.opacity = 1;
    if (p >= 1) { cur.revealDone = true; setTimeout(() => { if (cur && cur.revealDone) P.reveal.style.opacity = 0; }, 1300); }
  }

  function finish() {
    if (!cur || cur.ended) return;
    cur.ended = true;
    cancelAnimationFrame(cur.raf);
    cur.painter.finish();
    P.el.classList.remove("playing", "stop");
    P.video.style.opacity = 0; P.reveal.style.opacity = 0;
    P.ink.classList.remove("over-video"); P.ink.style.opacity = 1; P.ink.style.mixBlendMode = "";
    P.ghost.style.opacity = 0; P.tip.classList.remove("on");
    P.label.innerHTML = labelHTML(cur.d, cur.i);
    P.label.classList.add("on");
    seen.add(cur.d.id); saveSeen();
    // settle: glide the finished picture to the centre, then redraw it crisply at that size
    const me = cur, d = cur.d, E = layout(d, true);
    setTimeout(() => {
      if (cur !== me || me.closing) return;
      P.content.style.transition = "transform 1.8s cubic-bezier(.22,.61,.21,1)";
      P.content.style.transform = mapTo(E.FW, E.ox, E.oy);
      setTimeout(() => {
        if (cur !== me || me.closing) return;
        P.content.style.transition = "none";
        setupLayers(); cur.painter.finish();
        P.sig.style.opacity = 0; P.ghost.style.opacity = 0;
        P.content.style.transform = "none";
        void P.content.offsetWidth; P.content.style.transition = "";
      }, 1850);
    }, 900);
  }
  P.video.addEventListener("ended", finish);
  P.video.addEventListener("contextmenu", (e) => e.preventDefault());

  // taps: pause / resume while dancing; after the end, a tap returns to the wall
  P.el.addEventListener("click", (e) => {
    if (!cur || e.target.closest("#close")) return;
    if (cur.ended) { closePlayer(); return; }
    if (!cur.started) return;
    if (cur.noVideo) {
      if (cur.paused) { cur.clock0 = performance.now() - cur.pausedAt * 1000; cur.paused = false; }
      else { cur.pausedAt = clock(); cur.paused = true; }
    } else if (P.video.paused) { P.video.play(); cur.paused = false; }
    else { P.video.pause(); cur.paused = true; }
    P.pause.classList.toggle("on", cur.paused);
    P.el.classList.toggle("paused", cur.paused);
  });
  P.close.addEventListener("click", (e) => { e.stopPropagation(); closePlayer(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && cur) closePlayer(); });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && cur && cur.started && !cur.ended && !P.video.paused) { P.video.pause(); cur.paused = true; P.pause.classList.add("on"); P.el.classList.add("paused"); }
  });

  // test hook (only with ?debug in the address, and only after unlocking)
  if (/[?&]debug\b/.test(location.search)) window.__wuji = { cur: () => cur, tipAt: (t) => tipAt(t), modest: MODEST };

  function closePlayer() {
    if (!cur) return;
    if (history.state && history.state.wuji === "player") history.back();
    else doClose();
  }
  window.addEventListener("popstate", () => { if (cur) doClose(); });

  function doClose() {
    if (!cur || cur.closing) return;
    const me = cur; me.closing = true;
    cancelAnimationFrame(me.raf);
    P.video.pause();
    P.pause.classList.remove("on"); P.tip.classList.remove("on"); P.label.classList.remove("on");
    P.el.classList.remove("playing", "paused", "stop", "lite");
    P.video.style.opacity = 0; P.reveal.style.opacity = 0;
    const card = me.d._card;
    card.prep = null; card.k = seen.has(me.d.id) ? 1 : card.k; renderCard(me.d);
    P.content.style.transition = "";
    P.content.classList.add("anim");
    P.content.style.transform = flipTransform(me.d);
    P.el.classList.remove("open");
    setTimeout(() => {
      card.sheet.classList.remove("away");
      P.el.hidden = true;
      P.video.removeAttribute("src"); P.video.load();
      if (me.url) URL.revokeObjectURL(me.url);
      for (const cv of [P.ghost, P.sig, P.reveal]) cv.getContext("2d").clearRect(0, 0, cv.width, cv.height);
      P.ink.querySelectorAll(".dyn").forEach((e) => e.remove());
      P.back.innerHTML = ""; P.front.innerHTML = "";
      pools.delete("sig." + me.S.key);
      cur = null;
    }, 820);
  }
})();

/* 舞迹 · app
 * Gate → wall → player.
 *
 * Discovery, in three steps:
 *  1. On the wall each work first shows a single stroke: the most expressive
 *     gesture of that dance, which writes itself once as the sheet comes into
 *     view. The rest is only a faint memory of where lines will be.
 *  2. Opening a work plays the dance. Each chosen phrase is inked at the exact
 *     moment she danced it, in time with the music; between phrases a small
 *     brush tip follows her hand without marking the paper. Halfway through,
 *     the film rises out of the strokes.
 *  3. When the dance ends the finished drawing stays, and the wall remembers:
 *     from then on that sheet shows the complete work.
 */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const DPR = () => Math.min(2, window.devicePixelRatio || 1);
  const CARD_ASPECT = 3 / 4;
  const REVEAL_SECONDS = 3.4;
  const GHOST = 0.11;

  let KEY = null, M = null;
  const seen = (() => { try { return new Set(JSON.parse(localStorage.getItem("wuji.seen") || "[]")); } catch (e) { return new Set(); } })();
  const saveSeen = () => { try { localStorage.setItem("wuji.seen", JSON.stringify([...seen])); } catch (e) {} };
  const pad = (n) => String(n).padStart(2, "0");
  const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const smooth = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };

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
      enterWall();
    } catch (err) {
      console.warn(err);
      wrong();
    } finally { form.classList.remove("busy"); }
  });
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

  /* ---------------- wall ---------------- */
  let renderIO, hintIO;
  function buildWall() {
    document.title = M.title || "舞迹";
    const works = $("works"); works.innerHTML = "";
    renderIO = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) renderCard(e.target.__d); }), { rootMargin: "80% 0px" });
    hintIO = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting && e.intersectionRatio >= 0.55) hint(e.target.__d); }), { threshold: [0, 0.55, 0.8] });
    M.dances.forEach((d, i) => {
      const fig = document.createElement("figure"); fig.className = "work";
      const sheet = document.createElement("div"); sheet.className = "sheet"; sheet.tabIndex = 0;
      sheet.setAttribute("role", "button"); sheet.setAttribute("aria-label", "No. " + pad(i + 1));
      const cv = document.createElement("canvas"); sheet.appendChild(cv);
      const cap = document.createElement("figcaption"); cap.className = "caption";
      const right = (d.date || d.line) ? `<span class="right">${d.date ? `<span class="date">${esc(d.date)}</span>` : ""}${d.line ? `<span class="line">${esc(d.line)}</span>` : ""}</span>` : "";
      cap.innerHTML = `<span><span class="no">No. ${pad(i + 1)}</span><span class="medium">${esc(d.inkName)}</span></span>${right}`;
      fig.append(sheet, cap); works.appendChild(fig);
      d._card = { sheet, cv, k: seen.has(d.id) ? 1 : 0, hinted: seen.has(d.id) };
      sheet.__d = d;
      sheet.addEventListener("click", () => openPlayer(i));
      sheet.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); openPlayer(i); } });
      renderIO.observe(sheet); hintIO.observe(sheet);
    });
  }

  function cardView(d, cw, ch) {
    const crop = Ink.frameBox(d.compbox, d.aspect, cw / ch, 0.17, false);
    const FW = cw / crop.w, FH = FW / d.aspect;
    return { crop, FW, FH, view: { x: crop.x * FW, y: crop.y * FH, w: cw, h: ch } };
  }

  function renderCard(d) {
    const c = d._card, r = c.cv.getBoundingClientRect(), dpr = DPR();
    const cw = Math.round(r.width * dpr), ch = Math.round(r.height * dpr);
    if (!cw || !ch) return;
    if (c.cv.width !== cw || c.cv.height !== ch) { c.cv.width = cw; c.cv.height = ch; c.prep = null; }
    if (!c.prep) { c.v = cardView(d, cw, ch); c.prep = Ink.prepare(d, c.v.FW, c.v.FH, null, c.v.view); }
    const ctx = c.cv.getContext("2d");
    ctx.clearRect(0, 0, cw, ch);
    if (seen.has(d.id)) { Ink.drawAll(ctx, c.prep, d.ink); return; }
    Ink.drawGhost(ctx, c.prep, d.ink, GHOST, (st) => !st.sig);
    if (c.k >= 1) Ink.drawAll(ctx, c.prep, d.ink, (st) => st.sig);
    else if (c.k > 0) Ink.drawPartial(ctx, c.prep, d.ink, c.k, (st) => st.sig);
  }

  // the one light cue: the signature stroke writes itself as the sheet arrives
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
    el: $("player"), content: $("pcontent"), video: $("video"), reveal: $("reveal"),
    ink: $("inklayer"), ghost: $("ghost"), sig: $("sig"), paper: $("paper"), tip: $("tip"),
    label: $("plabel"), close: $("close"), pause: $("pausemark"),
  };
  let cur = null;

  function layout(d, finished) {
    const vw = window.innerWidth, vh = window.innerHeight, dpr = DPR();
    // while dancing: frame her whole movement; once finished: centre the drawing like a print
    const crop = finished ? Ink.frameBox(d.compbox, d.aspect, vw / vh, 0.2, false)
                          : Ink.frameBox(Ink.unionBox(d.bodybox, d.compbox), d.aspect, vw / vh, 0.08);
    const FW = vw / crop.w, FH = FW / d.aspect;               // whole frame in css px
    return { vw, vh, dpr, crop, FW, FH, ox: -crop.x * FW, oy: -crop.y * FH };
  }

  function sizeCanvas(cv, w, h, cssW, cssH) { cv.width = w; cv.height = h; cv.style.width = cssW + "px"; cv.style.height = cssH + "px"; }

  function setupLayers() {
    const d = cur.d, L = cur.L = layout(d, cur.ended), dpr = L.dpr;
    const cw = Math.round(L.vw * dpr), ch = Math.round(L.vh * dpr);
    for (const cv of [P.ghost, P.sig, P.paper]) sizeCanvas(cv, cw, ch, L.vw, L.vh);
    sizeCanvas(P.reveal, Math.round(cw / 2), Math.round(ch / 2), L.vw, L.vh);
    cur.prep = Ink.prepare(d, L.FW * dpr, L.FH * dpr, null, { x: -L.ox * dpr, y: -L.oy * dpr, w: cw, h: ch });
    // wet layers, one per lane
    P.ink.querySelectorAll(".wet").forEach((e) => e.remove());
    cur.wet = [];
    for (let i = 0; i < cur.prep.lanes; i++) {
      const e = document.createElement("canvas"); e.className = "layer wet";
      sizeCanvas(e, cw, ch, L.vw, L.vh); e.style.opacity = 0; P.ink.appendChild(e);
      cur.wet.push({ el: e, ctx: e.getContext("2d") });
    }
    cur.live = new Ink.Live(cur.prep, d.ink, P.paper.getContext("2d"), cur.wet);
    Object.assign(P.video.style, { left: L.ox + "px", top: L.oy + "px", width: L.FW + "px", height: L.FH + "px" });
    P.tip.style.background = `rgb(${d.ink})`;
    // static layers
    const g = P.ghost.getContext("2d"); g.clearRect(0, 0, cw, ch);
    Ink.drawGhost(g, cur.prep, d.ink, GHOST);
    const s = P.sig.getContext("2d"); s.clearRect(0, 0, cw, ch);
    if (seen.has(d.id)) Ink.drawAll(s, cur.prep, d.ink); else Ink.drawAll(s, cur.prep, d.ink, (st) => st.sig);
    cur.aura = null;
  }

  function relayout() {
    const t = clock();
    setupLayers();
    cur.live.update(t);
    if (cur.ended) { cur.live.finish(); }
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

  async function openPlayer(i) {
    if (cur || !M) return;
    const d = M.dances[i];
    cur = { d, i, started: false, ended: false, paused: false, url: null, noVideo: false, raf: 0, tR: Math.min(Math.max(d.duration * 0.5, 2.5), Math.max(2.5, d.duration - REVEAL_SECONDS - 0.6)) };
    history.pushState({ wuji: "player" }, "");
    P.el.hidden = false;
    P.el.classList.remove("open");
    P.label.classList.remove("on"); P.label.innerHTML = "";
    P.video.style.transition = "none"; P.video.style.opacity = 0;
    P.reveal.style.transition = "none"; P.reveal.style.opacity = 1; P.reveal.getContext("2d").clearRect(0, 0, P.reveal.width, P.reveal.height);
    P.ink.classList.remove("over-video"); P.ink.style.opacity = 1;
    P.ghost.style.opacity = 1; P.sig.style.opacity = 1; P.tip.classList.remove("on");
    setupLayers();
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
    // the paper is laid afresh: the remembered stroke fades to a ghost and is rewritten live
    P.sig.style.opacity = 0;
    cur.started = true;
    if (cur.noVideo) {
      cur.clock0 = performance.now();
      P.label.innerHTML = `<span>视频未能载入</span>`; P.label.classList.add("on");
    } else {
      P.video.currentTime = 0;
      const p = P.video.play();
      if (p && p.catch) p.catch(() => { cur.paused = true; P.pause.classList.add("on"); });
    }
    P.tip.classList.add("on");
    cur.raf = requestAnimationFrame(loop);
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

  function loop() {
    if (!cur) return;
    const t = clock(), d = cur.d, L = cur.L;
    cur.live.update(t);
    // hovering brush tip on the lead hand (until the film appears)
    const tp = t < cur.tR + 0.5 ? tipAt(t) : null;
    if (tp) { P.tip.style.transform = `translate(${L.ox + tp[0] * L.FW}px, ${L.oy + tp[1] * L.FH}px)`; P.tip.classList.add("on"); }
    else P.tip.classList.remove("on");
    // the film rising out of the strokes
    if (!cur.noVideo) {
      const p = (t - cur.tR) / REVEAL_SECONDS;
      if (p > 0 && !cur.revealDone) drawReveal(Math.min(1, p));
      if (p > 0 && !P.ink.classList.contains("over-video")) { P.ink.classList.add("over-video"); P.ink.style.opacity = 0.62; P.ghost.style.opacity = 0; }
    }
    if (cur.noVideo && t >= d.duration) { finish(); return; }
    cur.raf = requestAnimationFrame(loop);
  }

  function buildAura() {
    const L = cur.L, w = P.reveal.width, h = P.reveal.height, s = w / (L.vw * L.dpr);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d");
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

  function drawReveal(p) {
    if (!cur.aura) cur.aura = buildAura();
    const L = cur.L, rc = P.reveal.getContext("2d"), w = P.reveal.width, h = P.reveal.height, s = w / L.vw;
    rc.globalCompositeOperation = "source-over"; rc.globalAlpha = 1; rc.clearRect(0, 0, w, h);
    rc.globalAlpha = Math.min(1, p * 1.7); rc.drawImage(cur.aura, 0, 0);
    rc.globalAlpha = Math.pow(smooth(p), 1.6); rc.fillStyle = "#000"; rc.fillRect(0, 0, w, h);
    rc.globalAlpha = 1; rc.globalCompositeOperation = "source-in";
    rc.drawImage(P.video, L.ox * s, L.oy * s, L.FW * s, L.FH * s);
    rc.globalCompositeOperation = "source-over";
    if (p >= 0.88 && P.video.style.opacity !== "1") P.video.style.opacity = 1;
    if (p >= 1) { cur.revealDone = true; setTimeout(() => { if (cur && cur.revealDone) P.reveal.style.opacity = 0; }, 1300); }
  }

  function finish() {
    if (!cur || cur.ended) return;
    cur.ended = true;
    cancelAnimationFrame(cur.raf);
    cur.live.finish();
    P.video.style.opacity = 0; P.reveal.style.opacity = 0;
    P.ink.classList.remove("over-video"); P.ink.style.opacity = 1;
    P.ghost.style.opacity = 0; P.tip.classList.remove("on");
    const d = cur.d;
    const right = [d.date, d.line].filter(Boolean).map(esc).join("　");
    P.label.innerHTML = `<span class="no">No. ${pad(cur.i + 1)}</span>　${esc(d.inkName)}${right ? "　" + right : ""}`;
    P.label.classList.add("on");
    seen.add(d.id); saveSeen();
    // settle: glide the finished drawing to the centre, then redraw it crisply at that size
    const me = cur, E = layout(d, true);
    setTimeout(() => {
      if (cur !== me || me.closing) return;
      P.content.style.transition = "transform 1.8s cubic-bezier(.22,.61,.21,1)";
      P.content.style.transform = mapTo(E.FW, E.ox, E.oy);
      setTimeout(() => {
        if (cur !== me || me.closing) return;
        P.content.style.transition = "none";
        setupLayers(); cur.live.finish();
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
  });
  P.close.addEventListener("click", (e) => { e.stopPropagation(); closePlayer(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && cur) closePlayer(); });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && cur && cur.started && !cur.ended && !P.video.paused) { P.video.pause(); cur.paused = true; P.pause.classList.add("on"); }
  });

  // test hook (only with ?debug in the address, and only after unlocking)
  if (/[?&]debug\b/.test(location.search)) window.__wuji = { cur: () => cur, tipAt: (t) => tipAt(t) };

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
      for (const cv of [P.ghost, P.sig, P.paper, P.reveal]) cv.getContext("2d").clearRect(0, 0, cv.width, cv.height);
      P.ink.querySelectorAll(".wet").forEach((e) => e.remove());
      cur = null;
    }, 820);
  }
})();

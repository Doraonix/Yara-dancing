/* 舞迹 · the seven hands
 * Each dance is drawn in its own medium. A style provides:
 *   bg(ctx, w, h, o)         the surface (paper, film base, night...) for the page and its card
 *   ghost(ctx, P, filter)    the faint memory of where lines will be
 *   mode + drawing hooks     how a phrase becomes a mark:
 *        "inc"  marks are laid down piece by piece (light, halftone): inc(P, st, s, from, to)
 *        "wet"  the phrase is wet while it is being danced (redrawn each frame on the
 *               wet layer: wet(P, ctx, st, k)) and dries when it ends: commit(P, st)
 *        "ink"  the brush-and-ink renderer in ink.js
 *   layers                   canvases that make up the drawing, in order, with blending
 *   reveal(rc, R, p)         how the film emerges from the lines
 *   over, videoFilter        how the lines sit on the film
 *   ambient(back, front, ctx) small continuous motion (CSS-driven where possible)
 *   tick(P, t)               music-driven touches while dancing
 * The same Painter drives the live drawing in the player and the still image on
 * the wall, so the two always match.
 */
(function (root) {
  "use strict";
  const T = root.Tex, Ink = root.Ink;
  const RF = { lead: 1, second: 0.66, ground: 0.42 };
  const rf = (st) => RF[st.role] || 0.66;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const sm = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const vn = Ink.vnoise;

  /* ---------- geometry helpers ---------- */
  function polyline(ctx, pts, from, to, jit) {
    ctx.beginPath();
    for (let i = Math.max(0, from); i <= to; i++) {
      const p = pts[i], j = jit ? jit(p, i) : 0;
      const x = p.x + p.nx * j, y = p.y + p.ny * j;
      if (i === Math.max(0, from)) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
  }
  /** variable width stroke, drawn in chunks of equal (rounded) width; opaque styles only */
  function varStroke(ctx, pts, from, to, wf, style) {
    from = Math.max(0, from); if (to <= from) return;
    ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = style;
    let path = null, cw = -1;
    for (let i = from + 1; i <= to; i++) {
      const a = pts[i - 1], b = pts[i];
      const w = Math.max(0.4, Math.round((wf(a) + wf(b)) * 2) / 4);
      if (w !== cw) { if (path) { ctx.lineWidth = cw; ctx.stroke(path); } path = new Path2D(); path.moveTo(a.x, a.y); cw = w; }
      path.lineTo(b.x, b.y);
    }
    if (path) { ctx.lineWidth = cw; ctx.stroke(path); }
  }
  /** closed outline of a ribbon (cut paper) from `from` to `to` */
  function ribbon(pts, from, to, wf, seed) {
    const p2 = new Path2D(), L = [], R = [];
    from = Math.max(0, from);
    for (let i = from; i <= to; i++) {
      const p = pts[i], w = wf(p) / 2;
      const jl = 1 + (vn(seed, p.s * 90) - 0.5) * 0.16, jr = 1 + (vn(seed + 3, p.s * 90) - 0.5) * 0.16;
      L.push([p.x + p.nx * w * jl, p.y + p.ny * w * jl]); R.push([p.x - p.nx * w * jr, p.y - p.ny * w * jr]);
    }
    if (L.length < 2) return null;
    p2.moveTo(L[0][0], L[0][1]);
    for (let i = 1; i < L.length; i++) p2.lineTo(L[i][0], L[i][1]);
    for (let i = R.length - 1; i >= 0; i--) p2.lineTo(R[i][0], R[i][1]);
    p2.closePath();
    return p2;
  }
  /** Douglas–Peucker on stroke points → kept indices */
  function simplify(pts, eps) {
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop(); let md = 0, mi = -1;
      const ax = pts[a].x, ay = pts[a].y, dx = pts[b].x - ax, dy = pts[b].y - ay, L = Math.hypot(dx, dy) || 1;
      for (let i = a + 1; i < b; i++) { const d = Math.abs((pts[i].x - ax) * dy - (pts[i].y - ay) * dx) / L; if (d > md) { md = d; mi = i; } }
      if (md > eps && mi > 0) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
    }
    const out = []; keep.forEach((k, i) => k && out.push(i)); return out;
  }
  function strokeBox(st, pad) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const p of st.pts) { if (p.x < x0) x0 = p.x; if (p.y < y0) y0 = p.y; if (p.x > x1) x1 = p.x; if (p.y > y1) y1 = p.y; }
    return { x: Math.floor(x0 - pad), y: Math.floor(y0 - pad), w: Math.ceil(x1 - x0 + 2 * pad), h: Math.ceil(y1 - y0 + 2 * pad) };
  }
  function sprite(rgb, hard) {
    return T.memo(`spr${rgb}${hard}`, () => {
      const n = 64, c = T.canvas(n, n), x = c.getContext("2d"), g = x.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
      if (hard) { g.addColorStop(0, `rgba(${rgb},1)`); g.addColorStop(0.45, `rgba(${rgb},.9)`); g.addColorStop(1, `rgba(${rgb},0)`); }
      else { g.addColorStop(0, `rgba(${rgb},1)`); g.addColorStop(0.25, `rgba(${rgb},.45)`); g.addColorStop(0.6, `rgba(${rgb},.12)`); g.addColorStop(1, `rgba(${rgb},0)`); }
      x.fillStyle = g; x.fillRect(0, 0, n, n); return c;
    });
  }
  function hairGhost(ctx, P, filter, rgba, w, dash) {
    ctx.save(); ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = rgba; ctx.lineWidth = w;
    if (dash) ctx.setLineDash(dash);
    for (const st of P.prep.strokes) {
      if (filter && !filter(st)) continue;
      let a = 0, b = st.pts.length - 1;
      while (a < b && st.pts[a].taper < 0.25) a++; while (b > a && st.pts[b].taper < 0.25) b--;
      polyline(ctx, st.pts, a, b); ctx.stroke();
    }
    ctx.restore();
  }
  function vignette(ctx, w, h, rgba, inner) {
    const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * (inner || 0.35), w / 2, h / 2, Math.hypot(w, h) * 0.6);
    g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, rgba); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  }
  function softLight(ctx, w, h, seed, cell, alpha) {
    ctx.save(); ctx.globalCompositeOperation = "soft-light"; ctx.globalAlpha = alpha;
    ctx.drawImage(T.cloud(w, h, seed, cell), 0, 0); ctx.restore();
  }
  function alphaCloud(w, h, seed, cell, lo, hi) {
    return T.memo(`ac${w}x${h}.${seed}.${cell}`, () => {
      const c = T.cloud(w, h, seed, cell), x = c.getContext("2d"), im = x.getImageData(0, 0, c.width, c.height), d = im.data;
      for (let i = 0; i < d.length; i += 4) { const v = clamp((d[i] / 255 - lo) / (hi - lo), 0, 1); d[i + 3] = v * 255; d[i] = d[i + 1] = d[i + 2] = 0; }
      x.putImageData(im, 0, 0); return c;
    });
  }
  function el(cls, parent, css) { const e = document.createElement("div"); e.className = cls; if (css) Object.assign(e.style, css); parent.appendChild(e); return e; }
  function motes(parent, n, rgb, seed, size) {
    const r = T.rng(seed);
    for (let i = 0; i < n; i++) {
      const s = (size || 3) * (0.6 + r() * 0.9);
      el("mote", parent, {
        left: (r() * 100).toFixed(1) + "%", top: (r() * 100).toFixed(1) + "%", width: s + "px", height: s + "px",
        background: `radial-gradient(circle, rgba(${rgb},.9), rgba(${rgb},0) 70%)`,
        animationDuration: (16 + r() * 18).toFixed(1) + "s, " + (3 + r() * 5).toFixed(1) + "s",
        animationDelay: (-r() * 30).toFixed(1) + "s, " + (-r() * 5).toFixed(1) + "s",
      });
    }
  }
  function tipPos(P, t) {
    const d = P.d, f = t * d.tipfps;
    for (const s of d.tip) {
      const k = f - s.i0;
      if (k >= 0 && k <= s.xy.length - 1) {
        const i = Math.floor(k), u = k - i, a = s.xy[i], b = s.xy[Math.min(s.xy.length - 1, i + 1)];
        return [(a[0] + (b[0] - a[0]) * u) * P.prep.W - P.prep.ox, (a[1] + (b[1] - a[1]) * u) * P.prep.H - P.prep.oy];
      }
    }
    return null;
  }
  function lastBefore(arr, t) { let lo = 0, hi = arr.length - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (arr[m] <= t) { r = m; lo = m + 1; } else hi = m - 1; } return r; }

  /** the film rising out of a soft band around the strokes drawn so far (shared by most styles) */
  function auraMask(rc, R, p) {
    rc.globalCompositeOperation = "source-over"; rc.globalAlpha = 1; rc.clearRect(0, 0, R.w, R.h);
    rc.globalAlpha = Math.min(1, p * 1.7); rc.drawImage(R.aura(), 0, 0);
    rc.globalAlpha = Math.pow(sm(p), 1.6); rc.fillStyle = "#000"; rc.fillRect(0, 0, R.w, R.h);
    rc.globalAlpha = 1;
  }
  // fill the mask now on rc with the film. Drawing the film plainly and cutting it with the mask
  // is much cheaper than a source-in draw of the video on devices that composite in software.
  let maskCopy = null;
  function videoIn(rc, R) {
    if (!maskCopy || maskCopy.width !== R.w || maskCopy.height !== R.h) maskCopy = T.canvas(R.w, R.h);
    const m = maskCopy.getContext("2d");
    m.globalCompositeOperation = "copy"; m.drawImage(rc.canvas, 0, 0);
    rc.globalCompositeOperation = "source-over"; rc.globalAlpha = 1; rc.clearRect(0, 0, R.w, R.h);
    rc.drawImage(R.video, R.vx, R.vy, R.vw, R.vh);
    rc.globalCompositeOperation = "destination-in"; rc.drawImage(maskCopy, 0, 0);
    rc.globalCompositeOperation = "source-over";
  }

  /* ============================== 01 夜光 · light painting ============================== */
  const glow = {
    key: "glow", dark: true, mode: "inc",
    layers: [{ name: "paper", op: "lighter", blend: "screen" }],
    over: { blend: "screen", opacity: 0.92 },
    bg(ctx, w, h) {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, "#090d10"); g.addColorStop(1, "#0c1416"); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      const r = Math.max(w, h);
      let q = ctx.createRadialGradient(w * 0.5, h * 0.3, 0, w * 0.5, h * 0.3, r * 0.75);
      q.addColorStop(0, "rgba(40,112,102,.26)"); q.addColorStop(0.5, "rgba(26,70,66,.10)"); q.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = q; ctx.fillRect(0, 0, w, h);
      // the studio's tube lights, far away and out of focus
      ctx.save(); ctx.lineCap = "round";
      for (let i = 0; i < 3; i++) {
        const y = h * (0.05 + i * 0.05), x0 = w * (0.2 + i * 0.06), x1 = w * (0.8 - i * 0.04), th = Math.max(2, h * 0.006);
        ctx.filter = `blur(${(th * 2.2).toFixed(1)}px)`; ctx.strokeStyle = `rgba(150,235,220,${0.11 - i * 0.03})`; ctx.lineWidth = th * 2;
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
      }
      ctx.restore();
      q = ctx.createRadialGradient(w * 0.5, h * 1.02, 0, w * 0.5, h * 1.02, w * 0.9);
      q.addColorStop(0, "rgba(95,227,200,.07)"); q.addColorStop(1, "rgba(95,227,200,0)"); ctx.fillStyle = q; ctx.fillRect(0, 0, w, h);
      vignette(ctx, w, h, "rgba(0,0,0,.55)", 0.3);
      T.tile(ctx, T.grainTile(256, 11, 0.09), w, h, 1);  // dither: no banding in the dark
    },
    ghost(ctx, P, f) { hairGhost(ctx, P, f, "rgba(95,227,200,.10)", Math.max(0.7, P.dpr * 0.6)); },
    inc(P, st, s, from, to) {
      const ctx = P.L.paper.ctx, H = P.prep.H, f = rf(st), pts = st.pts, gr = st.role === "ground";
      const halo = sprite(gr ? "255,170,80" : "70,220,190"), core = sprite(gr ? "255,214,160" : "236,255,249", true);
      ctx.globalCompositeOperation = "lighter";
      for (let i = Math.max(0, from + 1); i <= to; i++) {
        const p = pts[i], q = pts[Math.max(0, i - 1)], ds = Math.max(0.5, Math.hypot(p.x - q.x, p.y - q.y));
        const expo = clamp(0.45 / (p.v + 0.14), 0.25, 2.2), tp = p.taper;
        const rH = Math.max(2, H * 0.024 * f * (0.55 + 0.3 * expo) * (0.35 + 0.65 * tp));
        const rC = Math.max(0.8 * P.dpr, H * 0.0042 * f * (0.65 + 0.35 * expo) * Math.sqrt(tp));
        ctx.globalAlpha = clamp(0.55 * expo * tp * ds / rH, 0, 1);
        ctx.drawImage(halo, p.x - rH, p.y - rH, rH * 2, rH * 2);
        ctx.globalAlpha = clamp(0.8 * expo * (0.3 + 0.7 * tp) * ds / rC, 0, 1);
        ctx.drawImage(core, p.x - rC, p.y - rC, rC * 2, rC * 2);
      }
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
    },
    reveal(rc, R, p) {
      auraMask(rc, R, p); videoIn(rc, R);
      rc.globalCompositeOperation = "source-atop"; rc.fillStyle = `rgba(9,13,16,${(1 - sm(p)) * 0.8})`; rc.fillRect(0, 0, R.w, R.h);
      rc.globalCompositeOperation = "source-over";
    },
    ambient(back) { motes(back, 18, "160,240,225", 5, 3.2); },
  };

  /* ============================== 02 晕染 · watercolour ============================== */
  let washMask = null;
  const WASH = { lead: "52,80,122", second: "138,106,78", ground: "201,164,106" };
  const washW = (P, st, k) => { const H = P.prep.H, f = rf(st), sd = st.seed + (k || 0); return (p) => H * 0.062 * f * (0.42 + 0.58 * Math.exp(-p.v / 0.7)) * Math.pow(0.2 + 0.8 * p.taper, 0.8) * (0.68 + 0.6 * vn(sd, p.s * 5)); };
  const darker = (c, k) => c.split(",").map((v) => Math.round(v * k)).join(",");
  const wash = {
    key: "wash", mode: "wet",
    layers: [{ name: "paper" }, { name: "wet", opacity: 0.5 }],
    over: { blend: "multiply", opacity: 0.62 },
    bg(ctx, w, h) {
      ctx.fillStyle = "#f4efe6"; ctx.fillRect(0, 0, w, h);
      softLight(ctx, w, h, 21, Math.max(w, h) / 6, 0.4);
      T.blob(ctx, w * 0.62, h * 0.4, Math.max(w, h) * 0.36, "214,178,118", 0.16, 4);
      T.blob(ctx, w * 0.3, h * 0.72, Math.max(w, h) * 0.24, "120,140,170", 0.10, 9);
      T.tile(ctx, T.toothTile(512, 5, [[64, 1], [128, 0.6], [256, 0.35]], 2.2), w, h, 0.06);
      vignette(ctx, w, h, "rgba(120,95,60,.10)", 0.4);
    },
    ghost(ctx, P, f) {
      const w = Math.max(0.6, P.dpr * 0.55);
      hairGhost(ctx, P, f, "rgba(70,70,80,.16)", w);
      ctx.save(); ctx.translate(P.dpr * 0.9, P.dpr * 0.5); hairGhost(ctx, P, f, "rgba(70,70,80,.07)", w); ctx.restore();
    },
    wet(P, ctx, st, k) { varStroke(ctx, st.pts, 0, k, washW(P, st), `rgb(${WASH[st.role] || WASH.second})`); },
    commit(P, st) {
      const H = P.prep.H, wmax = H * 0.062 * rf(st) * 1.3, pad = Math.ceil(wmax * 2 + 8);
      const col = WASH[st.role] || WASH.second;
      const b = strokeBox(st, pad), n = st.pts.length - 1;
      const shape = (wf, c) => { const C = T.canvas(b.w, b.h), x = C.getContext("2d"); x.translate(-b.x, -b.y); varStroke(x, st.pts, 0, n, wf, `rgb(${c})`); return C; };
      const A = shape(washW(P, st), col), A2 = shape(washW(P, st, 7), col);
      // pigment settles unevenly
      const B = T.canvas(b.w, b.h), bb = B.getContext("2d");
      bb.drawImage(A, 0, 0); bb.globalCompositeOperation = "destination-in";
      // (the pooling pattern is soft, so it is made at half size and scaled up)
      const hw = Math.ceil(b.w / 2), hh = Math.ceil(b.h / 2);
      bb.drawImage(alphaCloud(hw, hh, 300 + st.idx, Math.max(3, wmax * 0.55), -0.2, 1.0), 0, 0, b.w, b.h);
      // the dried edge, a little darker than the wash
      const R = T.canvas(b.w, b.h), r = R.getContext("2d");
      // (blurs run at half size: they are soft by nature, and full-size blurs are slow without a GPU)
      const Ah = T.canvas(hw, hh), ah = Ah.getContext("2d");
      ah.filter = `blur(${Math.max(0.5, wmax * 0.045).toFixed(1)}px)`; ah.drawImage(A, 0, 0, hw, hh);
      r.drawImage(A, 0, 0); r.globalCompositeOperation = "destination-out"; r.drawImage(Ah, 0, 0, b.w, b.h);
      r.filter = "none"; r.globalCompositeOperation = "source-in"; r.fillStyle = `rgb(${darker(col, 0.72)})`; r.fillRect(0, 0, b.w, b.h);
      const G = T.canvas(b.w, b.h), g = G.getContext("2d");
      g.drawImage(A, 0, 0); T.tile(g, T.grainTile(128, 33, 1, "dark"), b.w, b.h, 0.9, "source-atop");
      const c = P.L.paper.ctx; c.save();
      const Bl = T.canvas(hw, hh), bl = Bl.getContext("2d");                                                            // bleed, blurred at half size
      bl.filter = `blur(${Math.max(0.5, wmax * 0.2).toFixed(1)}px)`; bl.drawImage(A, 0, 0, hw, hh);
      c.globalAlpha = 0.10; c.drawImage(Bl, b.x, b.y, b.w, b.h);
      c.globalAlpha = 0.16; c.drawImage(A, b.x, b.y);                                                                  // first wash
      c.globalAlpha = 0.13; c.drawImage(A2, b.x + wmax * 0.06, b.y - wmax * 0.05);                                    // second, wet in wet
      c.globalAlpha = 0.34; c.drawImage(B, b.x, b.y);                                              // pooled pigment
      c.globalAlpha = 0.85; c.drawImage(R, b.x, b.y);                                                                  // dried edge
      c.globalAlpha = 0.26; c.drawImage(G, b.x, b.y);                                              // granulation
      c.restore();
    },
    prewarm(w, h) { alphaCloud(w, h, 41, Math.max(w, h) / 9, 0.2, 0.75); },
    reveal(rc, R, p) {
      auraMask(rc, R, p);
      const mw = R.w, mh = R.h;
      if (!washMask || washMask.width !== mw || washMask.height !== mh) washMask = T.canvas(mw, mh);
      const m = washMask, x = m.getContext("2d");
      x.globalCompositeOperation = "source-over"; x.clearRect(0, 0, mw, mh);
      x.drawImage(alphaCloud(mw, mh, 41, Math.max(mw, mh) / 9, 0.2, 0.75), 0, 0);
      x.fillStyle = `rgba(0,0,0,${Math.pow(sm(p), 2)})`; x.fillRect(0, 0, mw, mh);
      rc.globalCompositeOperation = "destination-in"; rc.drawImage(m, 0, 0);
      videoIn(rc, R);
    },
    ambient(back) { el("sheen", back); },
  };

  /* ============================== 03 剪贴 · cut-paper collage ============================== */
  const COL = { cobalt: "59,91,165", ochre: "199,136,63", ink: "34,32,30", ivory: "246,241,229" };
  const colW = (P, st) => { const H = P.prep.H, f = Math.sqrt(rf(st)); return (p) => H * 0.03 * f * (0.82 + 0.18 * Math.exp(-p.v / 0.5)); };
  function colColour(P, st) {
    if (!P.colmap) {
      P.colmap = {}; const order = [COL.cobalt, COL.ochre, COL.ink, COL.ivory];
      P.prep.strokes.slice().sort((a, b) => a.t0 - b.t0).forEach((s, i) => { P.colmap[s.idx] = s.sig ? COL.cobalt : order[(i + 1) % order.length]; });
    }
    return P.colmap[st.idx];
  }
  const collage = {
    key: "collage", mode: "wet",
    layers: [{ name: "paper" }, { name: "wet" }],
    over: { blend: "normal", opacity: 0.9 },
    bg(ctx, w, h, o) {
      ctx.fillStyle = "#e4dccb"; ctx.fillRect(0, 0, w, h);
      softLight(ctx, w, h, 31, Math.max(w, h) / 7, 0.35);
      T.tile(ctx, T.fiberTile(512, 3, 260, "95,72,48", 0.22), w, h, 1);
      T.tile(ctx, T.fiberTile(512, 4, 160, "255,252,244", 0.5), w, h, 1);
      const u = Math.min(w, h), sh = Math.max(2, u * 0.012);
      // a sheet of ivory paper, torn along the right edge, with its shadow
      const sheet = (path) => {
        ctx.save(); ctx.filter = `blur(${(sh * 0.9).toFixed(1)}px)`; ctx.translate(sh * 0.5, sh * 0.9); ctx.fillStyle = "rgba(60,45,30,.30)"; ctx.fill(path); ctx.restore();
        ctx.fillStyle = "#f3eee2"; ctx.fill(path);
        ctx.save(); ctx.clip(path); T.tile(ctx, T.fiberTile(512, 8, 120, "150,130,100", 0.18), w, h, 1); ctx.restore();
      };
      const r = T.rng(7), sp = new Path2D(), cx = w * 0.5, cy = h * 0.47, hw = w * 0.4, hh = h * 0.34, rot = -0.028;
      const P0 = (x, y) => [cx + (x * Math.cos(rot) - y * Math.sin(rot)), cy + (x * Math.sin(rot) + y * Math.cos(rot))];
      let q = P0(-hw, -hh); sp.moveTo(q[0], q[1]); q = P0(hw, -hh); sp.lineTo(q[0], q[1]);
      for (let i = 1; i <= 40; i++) { q = P0(hw + (r() - 0.5) * u * 0.012, -hh + 2 * hh * i / 40); sp.lineTo(q[0], q[1]); }
      q = P0(-hw, hh); sp.lineTo(q[0], q[1]); sp.closePath(); sheet(sp);
      // small cobalt square, bottom left
      const cs = new Path2D(), s = u * 0.11, ax = w * 0.12, ay = h * 0.86, ar = 0.07;
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([i, j], k) => { const x = ax + s / 2 * (i * Math.cos(ar) - j * Math.sin(ar)), y = ay + s / 2 * (i * Math.sin(ar) + j * Math.cos(ar)); k ? cs.lineTo(x, y) : cs.moveTo(x, y); });
      cs.closePath();
      ctx.save(); ctx.filter = `blur(${(sh * 0.6).toFixed(1)}px)`; ctx.translate(sh * 0.4, sh * 0.6); ctx.fillStyle = "rgba(40,30,20,.28)"; ctx.fill(cs); ctx.restore();
      ctx.fillStyle = `rgb(${COL.cobalt})`; ctx.fill(cs);
      // masking tape over the sheet's corner
      ctx.save(); ctx.translate(cx - hw * 0.98, cy - hh * 1.0); ctx.rotate(-0.62);
      ctx.fillStyle = "rgba(232,218,184,.78)"; ctx.fillRect(-u * 0.08, -u * 0.022, u * 0.16, u * 0.044);
      ctx.restore();
      vignette(ctx, w, h, "rgba(80,60,30,.14)", 0.4);
    },
    ghost(ctx, P, f) { const d = P.dpr; hairGhost(ctx, P, f, "rgba(80,62,44,.30)", Math.max(0.7, d * 0.6), [3 * d, 4 * d]); },
    quantize(P, st, t) {
      if (!P.clicks) P.clicks = (P.d.au ? P.d.au.onsets.filter((o) => o[1] >= 0.2).map((o) => o[0]) : []);
      const i = lastBefore(P.clicks, t); const te = i >= 0 ? P.clicks[i] : 0;
      return Math.max(te, t - 0.4);
    },
    wet(P, ctx, st, k) {
      const path = ribbon(st.pts, 0, k, colW(P, st), st.seed); if (!path) return;
      const H = P.prep.H, c = colColour(P, st);
      ctx.save(); ctx.translate(H * 0.006, H * 0.011); ctx.fillStyle = "rgba(50,35,20,.24)"; ctx.fill(path); ctx.restore();
      ctx.fillStyle = `rgb(${c})`; ctx.fill(path);
      if (c === COL.ivory) { ctx.strokeStyle = "rgba(90,70,40,.25)"; ctx.lineWidth = Math.max(0.5, P.dpr * 0.5); ctx.stroke(path); }
    },
    commit(P, st) {
      const path = ribbon(st.pts, 0, st.pts.length - 1, colW(P, st), st.seed); if (!path) return;
      const H = P.prep.H, c = colColour(P, st), x = P.L.paper.ctx;
      x.save(); x.filter = `blur(${Math.max(1, H * 0.005).toFixed(1)}px)`; x.translate(H * 0.005, H * 0.009); x.fillStyle = "rgba(50,35,20,.34)"; x.fill(path); x.restore();
      x.fillStyle = `rgb(${c})`; x.fill(path);
      x.save(); x.clip(path); T.tile(x, T.fiberTile(256, 12 + st.idx, 60, c === COL.ivory ? "150,130,100" : "255,255,255", 0.22), P.prep.CW, P.prep.CH, 1); x.restore();
      x.strokeStyle = c === COL.ivory ? "rgba(90,70,40,.28)" : "rgba(255,250,238,.22)"; x.lineWidth = Math.max(0.5, P.dpr * 0.6); x.stroke(path);
    },
    reveal(rc, R, p) {
      rc.globalCompositeOperation = "source-over"; rc.globalAlpha = 1; rc.clearRect(0, 0, R.w, R.h);
      const e = sm(p), cx = R.cx, cy = R.cy, hw = e * R.w * 0.62, hh = e * R.h * 0.62;
      if (hw < 2) return;
      const path = new Path2D(), r = T.rng(19), n = 26, jag = Math.max(2, R.w * 0.012);
      const edge = (x0, y0, x1, y1) => { for (let i = 0; i < n; i++) { const u = i / n; path.lineTo(x0 + (x1 - x0) * u + (r() - 0.5) * jag, y0 + (y1 - y0) * u + (r() - 0.5) * jag); } };
      path.moveTo(cx - hw, cy - hh);
      edge(cx - hw, cy - hh, cx + hw, cy - hh); edge(cx + hw, cy - hh, cx + hw, cy + hh); edge(cx + hw, cy + hh, cx - hw, cy + hh); edge(cx - hw, cy + hh, cx - hw, cy - hh);
      path.closePath();
      rc.fillStyle = "#000"; rc.fill(path); videoIn(rc, R);
      rc.strokeStyle = "rgba(246,241,229,.95)"; rc.lineWidth = Math.max(2, R.w * 0.008) * (1 - e * 0.5); rc.stroke(path);
    },
    ambient(back) { el("daylight", back); },
  };

  /* ============================== 04 片基 · scratched film ============================== */
  const FILM = { scratch: "243,227,195", cyan: "159,208,216" };
  function filmDraw(P, ctx, st, k) {
    const H = P.prep.H, f = rf(st), pts = st.pts, d = P.dpr;
    const wm = Math.max(0.75 * d, H * 0.0034 * f);
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    polyline(ctx, pts, 0, k); ctx.strokeStyle = `rgba(${FILM.scratch},.08)`; ctx.lineWidth = H * 0.014 * f; ctx.stroke();
    polyline(ctx, pts, 0, k, (p) => (vn(st.seed, p.s * 260) - 0.5) * wm * 1.5);
    ctx.strokeStyle = `rgb(${FILM.scratch})`; ctx.lineWidth = wm; ctx.stroke();
    // a second, finer scratch beside it, in and out
    ctx.strokeStyle = `rgba(${FILM.cyan},.85)`; ctx.lineWidth = Math.max(0.5 * d, wm * 0.42);
    let on = false;
    ctx.beginPath();
    for (let i = 0; i <= k; i++) {
      const p = pts[i], vis = vn(st.seed + 5, p.s * 7) > 0.56 && p.taper > 0.4;
      const x = p.x + p.nx * wm * 2.6, y = p.y + p.ny * wm * 2.6;
      if (vis) { if (!on) ctx.moveTo(x, y); else ctx.lineTo(x, y); on = true; } else on = false;
    }
    ctx.stroke();
    // emulsion chips where the hand moved fast
    ctx.fillStyle = `rgba(${FILM.scratch},.8)`;
    for (let i = 0; i <= k; i += 7) {
      const p = pts[i], h = (Math.sin(i * 12.9898 + st.seed) * 43758.5453) % 1;
      if (p.v > 0.9 && Math.abs(h) > 0.82) { const o = (Math.abs(h) - 0.9) * 60 * wm; ctx.beginPath(); ctx.arc(p.x + p.nx * o, p.y + p.ny * o, wm * 0.6, 0, 6.283); ctx.fill(); }
    }
  }
  const film = {
    key: "film", dark: true, mode: "wet",
    layers: [{ name: "paper" }, { name: "wet" }],
    over: { blend: "screen", opacity: 0.88 },
    videoFilter: "sepia(.32) saturate(.85) contrast(1.06) brightness(.95)",
    bg(ctx, w, h) {
      ctx.fillStyle = "#0b0a09"; ctx.fillRect(0, 0, w, h);
      const g = ctx.createRadialGradient(w * 0.5, h * 0.45, 0, w * 0.5, h * 0.45, Math.hypot(w, h) * 0.55);
      g.addColorStop(0, "#4b3523"); g.addColorStop(0.45, "#2e2016"); g.addColorStop(1, "#0d0906");
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      softLight(ctx, w, h, 51, Math.max(w, h) / 5, 0.35);
      T.tile(ctx, T.grainTile(256, 13, 0.16), w, h, 1);
      vignette(ctx, w, h, "rgba(0,0,0,.6)", 0.28);
    },
    ghost(ctx, P, f) { hairGhost(ctx, P, f, `rgba(${FILM.scratch},.09)`, Math.max(0.7, P.dpr * 0.55)); },
    wet: filmDraw,
    commit(P, st) { filmDraw(P, P.L.paper.ctx, st, st.pts.length - 1); },
    reveal(rc, R, p) {
      rc.globalCompositeOperation = "source-over"; rc.clearRect(0, 0, R.w, R.h);
      const e = sm(p), fl = 0.82 + 0.18 * Math.abs(Math.sin(R.t * 41) * Math.sin(R.t * 13.7));
      rc.globalAlpha = e * fl; rc.drawImage(R.video, R.vx, R.vy, R.vw, R.vh);
      const g = rc.createRadialGradient(R.cx, R.cy, 0, R.cx, R.cy, Math.hypot(R.w, R.h) * (0.15 + 0.9 * e));
      g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(0.7, "rgba(0,0,0,.9)"); g.addColorStop(1, "rgba(0,0,0,0)");
      rc.globalAlpha = 1; rc.globalCompositeOperation = "destination-in"; rc.fillStyle = g; rc.fillRect(0, 0, R.w, R.h);
      rc.globalCompositeOperation = "source-over";
    },
    ambient(back, front, cx) {
      el("sprockets left", front); el("sprockets right", front);
      el("grain", front, { backgroundImage: `url(${cx.urls.grain})` });
      el("flicker", front);
      const dust = el("dust", front); cx.dust = dust;
    },
    tick(P, t) {
      const dust = P.host && P.host.querySelector(".dust"); if (!dust) return;
      const k = Math.floor(t * 9);
      if (k !== P._dk) { P._dk = k; const h = Math.abs(Math.sin(k * 78.233) * 43758.5453) % 1; dust.style.opacity = h > 0.93 ? 0.7 : 0; if (h > 0.93) dust.style.transform = `translate(${(h * 9973 % 1 * 80 + 10).toFixed(1)}vw, ${(h * 7919 % 1 * 80 + 10).toFixed(1)}vh) rotate(${(h * 360).toFixed(0)}deg)`; }
    },
  };

  /* ============================== 05 松烟 · ink ============================== */
  const SUMI = "29,28,26";
  function seal(P, ctx) {
    const cb = P.d.compbox, W = P.prep.W, H = P.prep.H;
    const x1 = cb[2] * W - P.prep.ox, y1 = cb[3] * H - P.prep.oy;
    const s = Math.max(10, H * 0.034), x = x1 + s * 0.2, y = y1 - s * 1.9;
    const c = T.canvas(Math.ceil(s), Math.ceil(s * 1.85)), g = c.getContext("2d"), cw = c.width, ch = c.height;
    g.fillStyle = "rgb(178,58,42)"; g.fillRect(0, 0, cw, ch);
    g.globalCompositeOperation = "destination-out";
    g.fillStyle = "#000"; g.textAlign = "center"; g.textBaseline = "middle";
    g.font = `700 ${(s * 0.7).toFixed(1)}px "Wuji SC", serif`;
    g.fillText("舞", cw / 2, ch * 0.28); g.fillText("迹", cw / 2, ch * 0.72);
    T.tile(g, T.grainTile(128, 77, 0.9, "dark"), cw, ch, 0.5, "destination-out");
    g.globalCompositeOperation = "source-over";
    ctx.save(); ctx.globalAlpha = 0.9; ctx.drawImage(c, x, y); ctx.restore();
  }
  const sumi = {
    key: "sumi", mode: "ink",
    layers: [{ name: "halo", opacity: 0.55, scale: 0.5 }, { name: "paper" }],
    over: { blend: "multiply", opacity: 0.62 },
    bg(ctx, w, h) {
      ctx.fillStyle = "#f2efe7"; ctx.fillRect(0, 0, w, h);
      softLight(ctx, w, h, 61, Math.max(w, h) / 6, 0.28);
      T.blob(ctx, w * 0.25, h * 0.18, Math.max(w, h) * 0.32, "185,195,198", 0.16, 13);
      T.blob(ctx, w * 0.85, h * 0.82, Math.max(w, h) * 0.26, "200,196,185", 0.12, 17);
      T.tile(ctx, T.fiberTile(1024, 61, 520, "120,110,95", 0.16), w, h, 1);
      T.tile(ctx, T.fiberTile(1024, 62, 260, "255,255,255", 0.55), w, h, 1);
      vignette(ctx, w, h, "rgba(90,85,70,.08)", 0.45);
    },
    ghost(ctx, P, f) { Ink.drawGhost(ctx, P.prep, SUMI, 0.11, f); },
    halo(P) {
      const L = P.L.halo; if (!L) return;
      const c = L.ctx, k = L.canvas.width / P.L.paper.canvas.width;
      c.clearRect(0, 0, L.canvas.width, L.canvas.height);
      c.save(); c.filter = `blur(${Math.max(1, P.prep.H * 0.004 * k).toFixed(1)}px)`;
      c.drawImage(P.L.paper.canvas, 0, 0, L.canvas.width, L.canvas.height); c.restore();
    },
    seal,
    reveal(rc, R, p) { auraMask(rc, R, p); videoIn(rc, R); },
    ambient(back) { el("mist a", back); el("mist b", back); },
  };

  /* ============================== 06 节拍 · constructivist poster ============================== */
  const CON = { black: "20,20,20", red: "209,52,43", green: "31,122,100" };
  function consDraw(P, ctx, st, k) {
    const v = st.dp || (st.dp = simplify(st.pts, P.prep.H * 0.011));
    const H = P.prep.H, pts = st.pts;
    ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
    for (const i of v) { if (i === 0) continue; if (i > k) break; ctx.lineTo(pts[i].x, pts[i].y); }
    ctx.lineTo(pts[k].x, pts[k].y);
    ctx.lineJoin = "miter"; ctx.miterLimit = 3; ctx.lineCap = "butt";
    if (st.role === "ground") { ctx.strokeStyle = `rgb(${CON.red})`; ctx.lineWidth = H * 0.0065; }
    else { ctx.strokeStyle = `rgb(${CON.black})`; ctx.lineWidth = st.role === "lead" ? H * 0.017 : H * 0.0095; }
    ctx.stroke();
  }
  function consCircle(size, dpr) {
    return T.memo(`circ${size}.${dpr}`, () => {
      const c = T.canvas(size, size), x = c.getContext("2d"), r = size / 2 - 2 * dpr;
      x.strokeStyle = `rgb(${CON.black})`; x.lineWidth = 1.4 * dpr;
      x.beginPath(); x.arc(size / 2, size / 2, r, 0, 6.2832); x.stroke();
      for (let i = 0; i < 60; i++) {
        const a = i / 60 * 6.2832, l = i % 5 ? r * 0.04 : r * 0.1;
        x.lineWidth = (i % 5 ? 0.9 : 1.6) * dpr;
        x.beginPath(); x.moveTo(size / 2 + Math.cos(a) * r, size / 2 + Math.sin(a) * r); x.lineTo(size / 2 + Math.cos(a) * (r - l), size / 2 + Math.sin(a) * (r - l)); x.stroke();
      }
      return c;
    });
  }
  const cons = {
    key: "cons", mode: "wet",
    layers: [{ name: "paper" }, { name: "wet" }, { name: "marks" }],
    over: { blend: "multiply", opacity: 0.85 },
    videoFilter: "grayscale(.9) contrast(1.12)",
    bg(ctx, w, h, o) {
      const d = o.dpr || 1;
      ctx.fillStyle = "#ebe6da"; ctx.fillRect(0, 0, w, h);
      T.tile(ctx, T.grainTile(256, 23, 0.10, "dark"), w, h, 1);
      softLight(ctx, w, h, 71, Math.max(w, h) / 6, 0.18);
      const m = w / 8; ctx.strokeStyle = "rgba(20,20,20,.075)"; ctx.lineWidth = Math.max(1, d * 0.7);
      ctx.beginPath(); for (let x = m; x < w; x += m) { ctx.moveTo(x, 0); ctx.lineTo(x, h); } for (let y = m; y < h; y += m) { ctx.moveTo(0, y); ctx.lineTo(w, y); } ctx.stroke();
      ctx.strokeStyle = "rgba(20,20,20,.55)"; ctx.lineWidth = Math.max(1, d * 0.9);
      ctx.beginPath(); ctx.moveTo(0, h * 0.8); ctx.lineTo(w, h * 0.55); ctx.stroke();
      ctx.fillStyle = `rgb(${CON.red})`; ctx.fillRect(w * 0.07, w * 0.07, w * 0.05, w * 0.05);
      ctx.fillStyle = `rgb(${CON.green})`; ctx.fillRect(w * 0.07, w * 0.07 + w * 0.065, w * 0.05, w * 0.012);
      ctx.fillStyle = `rgb(${CON.black})`; ctx.textAlign = "right"; ctx.textBaseline = "alphabetic";
      const fs = Math.min(w, h * 0.62) * (o.card ? 0.44 : 0.33);
      // a heavy grotesque numeral, bleeding just slightly off the foot of the poster
      ctx.font = `800 ${fs.toFixed(0)}px Roboto, "Helvetica Neue", Arial, sans-serif`;
      ctx.fillText(o.no || "", w * 0.975, h + fs * 0.05);
      if (o.card) { const s = Math.round(w * 0.86); ctx.drawImage(consCircle(s, d), w * 0.82 - s / 2, h * 0.14 - s / 2); }
    },
    ghost(ctx, P, f) {
      const d = P.dpr; ctx.save(); ctx.strokeStyle = "rgba(20,20,20,.20)"; ctx.lineWidth = Math.max(0.6, d * 0.5);
      for (const st of P.prep.strokes) {
        if (f && !f(st)) continue;
        const v = st.dp || (st.dp = simplify(st.pts, P.prep.H * 0.011));
        ctx.beginPath(); v.forEach((i, j) => j ? ctx.lineTo(st.pts[i].x, st.pts[i].y) : ctx.moveTo(st.pts[i].x, st.pts[i].y)); ctx.stroke();
        const c = 3 * d; ctx.beginPath();
        for (const i of v) { const p = st.pts[i]; ctx.moveTo(p.x - c, p.y); ctx.lineTo(p.x + c, p.y); ctx.moveTo(p.x, p.y - c); ctx.lineTo(p.x, p.y + c); }
        ctx.stroke();
      }
      ctx.restore();
    },
    wet: consDraw,
    commit(P, st) { consDraw(P, P.L.paper.ctx, st, st.pts.length - 1); },
    events(P) {
      const on = (P.d.au ? P.d.au.onsets : []).filter((o) => o[1] >= 0.42).sort((a, b) => b[1] - a[1]).slice(0, 14).sort((a, b) => a[0] - b[0]);
      return on.map(([t, s], i) => ({ t, draw(P) {
        const q = tipPos(P, t); if (!q) return;
        const x = P.L.marks.ctx, H = P.prep.H;
        if (s >= 0.7 || i % 3 === 0) { x.fillStyle = `rgb(${CON.red})`; x.beginPath(); x.arc(q[0], q[1], H * (0.009 + 0.02 * s), 0, 6.2832); x.fill(); }
        else { x.strokeStyle = `rgb(${CON.black})`; x.lineWidth = H * 0.0035; x.beginPath(); x.arc(q[0], q[1], H * (0.014 + 0.02 * s), 0, 6.2832); x.stroke(); }
      } }));
    },
    tick(P, t) {
      if (!P.host || !P.d.au) return;
      const stop = P.d.au.stops.some(([a, b]) => t >= a && t < b + 0.05);
      if (stop !== P._stop) { P._stop = stop; P.host.classList.toggle("stop", stop); }
    },
    reveal(rc, R, p) {
      rc.globalCompositeOperation = "source-over"; rc.globalAlpha = 1; rc.clearRect(0, 0, R.w, R.h);
      const e = sm(p); rc.fillStyle = "#000";
      rc.beginPath(); rc.arc(R.cx, R.cy, e * Math.hypot(R.w, R.h) * 0.62, 0, 6.2832); rc.fill();
      const m = R.w / 8, cols = 8, rows = Math.ceil(R.h / m), N = cols * rows;
      const order = T.memo(`order${N}`, () => { const r = T.rng(5), o = []; for (let i = 0; i < N; i++) o.push(i); for (let i = N - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } return o; });
      const n = Math.floor(Math.min(1, p * 1.25) * N);
      for (let i = 0; i < n; i++) { const c = order[i]; rc.fillRect((c % cols) * m, Math.floor(c / cols) * m, m + 1, m + 1); }
      videoIn(rc, R);
    },
    ambient(back, front, cx) {
      const s = Math.round(Math.min(window.innerWidth, window.innerHeight) * 0.86), d = cx.dpr;
      const holder = el("circle", back, { width: s + "px", height: s + "px", left: `calc(82% - ${s / 2}px)`, top: `calc(14% - ${s / 2}px)` });
      el("disc", holder);
      const c = T.domCanvas(s * d, s * d); c.style.width = c.style.height = "100%"; c.className = "dial";
      c.getContext("2d").drawImage(consCircle(s * d, d), 0, 0); holder.appendChild(c);
    },
  };

  /* ============================== 07 套印 · two-colour riso ============================== */
  const RISO = { teal: "15,139,141", orange: "255,108,47" };
  const risoW = (P, st, k) => { const H = P.prep.H, f = rf(st); return (p) => H * k * f * (0.45 + 0.55 * Math.exp(-p.v / 0.55)) * (0.3 + 0.7 * p.taper); };
  function dots(P, col, sp, rad) { const d = P.dpr; return P.patterns[col + sp + rad] || (P.patterns[col + sp + rad] = P.L.plateA.ctx.createPattern(T.dotTile(Math.max(3, sp * d), Math.max(0.6, rad * d), `rgb(${col})`), "repeat")); }
  const riso = {
    key: "riso", mode: "inc",
    layers: [{ name: "plateA", op: "multiply", blend: "multiply" }, { name: "plateB", op: "multiply", blend: "multiply", dx: 1.6, dy: 1.1 }],
    over: { blend: "multiply", opacity: 0.8 },
    bg(ctx, w, h, o) {
      const d = o.dpr || 1;
      ctx.fillStyle = "#f1ece2"; ctx.fillRect(0, 0, w, h);
      softLight(ctx, w, h, 81, Math.max(w, h) / 6, 0.22);
      // a halftone sun in the orange plate, upper right
      const cx = w * 0.86, cy = h * 0.1, R = Math.min(w, h) * 0.6;
      ctx.save(); ctx.globalCompositeOperation = "multiply"; ctx.translate(cx, cy); ctx.rotate(0.26);
      for (let i = 0; i < 6; i++) {
        const r1 = R * (1 - i / 6), r0 = R * (1 - (i + 1) / 6);
        ctx.save(); ctx.beginPath(); ctx.arc(0, 0, r1, 0, 6.2832); ctx.arc(0, 0, r0, 0, 6.2832, true); ctx.clip();
        ctx.fillStyle = ctx.createPattern(T.dotTile(Math.max(3, 5 * d), Math.max(0.5, (0.5 + i * 0.32) * d), `rgba(${RISO.orange},.7)`), "repeat");
        ctx.fillRect(-R, -R, 2 * R, 2 * R); ctx.restore();
      }
      ctx.restore();
      T.tile(ctx, T.grainTile(256, 29, 0.12, "dark"), w, h, 1);
      vignette(ctx, w, h, "rgba(90,80,60,.08)", 0.45);
    },
    ghost(ctx, P, f) { const d = P.dpr; ctx.save(); ctx.lineCap = "round"; hairGhost(ctx, P, f, `rgba(${RISO.teal},.32)`, Math.max(1, d * 1.1), [0.1, 4.5 * d]); ctx.restore(); },
    inc(P, st, s, from, to) {
      if (!P.patterns) P.patterns = {};
      const pts = st.pts, gr = st.role === "ground", A = gr ? P.L.plateB.ctx : P.L.plateA.ctx, col = gr ? RISO.orange : RISO.teal;
      const f0 = Math.max(0, from);
      varStroke(A, pts, f0, to, risoW(P, st, 0.042), dots(P, col, 5, 1.3));
      varStroke(A, pts, f0, to, risoW(P, st, 0.026), dots(P, col, 5, 2.2));
      varStroke(A, pts, f0, to, risoW(P, st, 0.011), `rgb(${col})`);
      if (st.role === "lead") {
        const B = P.L.plateB.ctx, H = P.prep.H; B.save(); B.translate(H * 0.006, H * 0.004);
        varStroke(B, pts, f0, to, risoW(P, st, 0.03), dots(P, RISO.orange, 5, 1.6)); B.restore();
      }
    },
    finish(P) {
      for (const n of ["plateA", "plateB"]) { const L = P.L[n]; T.tile(L.ctx, T.grainTile(256, 91, 0.8, "dark"), L.canvas.width, L.canvas.height, 0.35, "destination-out"); }
    },
    tick(P, t) {
      const el = P.L.plateB.el; if (!el || !P.d.au) return;
      const b = (P.d.au.bass[Math.floor(t * 30)] || 0) / 100;
      el.style.transform = `translate(${(1.2 + b * 4.5).toFixed(2)}px, ${(0.8 + b * 2.5).toFixed(2)}px)`;
    },
    reveal(rc, R, p) {
      rc.globalCompositeOperation = "source-over"; rc.globalAlpha = 1; rc.clearRect(0, 0, R.w, R.h);
      rc.drawImage(R.video, R.vx, R.vy, R.vw, R.vh);
      const sp = 6, r = Math.round(sp * 0.74 * Math.pow(sm(p), 0.8) * 4) / 4;
      if (r >= sp * 0.73) return;
      rc.globalCompositeOperation = "destination-in";
      rc.fillStyle = r > 0 ? rc.createPattern(T.dotTile(sp, Math.max(0.25, r), "#000"), "repeat") : "rgba(0,0,0,0)";
      rc.fillRect(0, 0, R.w, R.h); rc.globalCompositeOperation = "source-over";
    },
    ambient(back, front, cx) { el("grain riso", front, { backgroundImage: `url(${cx.urls.speck})` }); },
  };

  const ALL = { glow, wash, collage, film, sumi, cons, riso };

  /* ============================== Painter ============================== */
  /**
   * layers: { name: { canvas, ctx, el? } } — DOM canvases in the player, offscreen on the wall.
   * opts: { dpr, host (player element, for music-driven classes) }
   */
  class Painter {
    constructor(style, prep, d, layers, opts) {
      this.S = style; this.prep = prep; this.d = d; this.L = layers;
      this.dpr = opts.dpr; this.host = opts.host || null; this.wetLanes = opts.wet || null;
      this.reset();
    }
    reset() {
      for (const k in this.L) { const c = this.L[k]; c.ctx.clearRect(0, 0, c.canvas.width, c.canvas.height); }
      this.st = this.prep.strokes.map(() => ({ k: -1, done: false }));
      this.ev = 0; this.events = this.S.events ? this.S.events(this) : [];
      this._inkN = -1;
      this.inkLive = this.S.mode === "ink" && this.wetLanes ? new Ink.Live(this.prep, SUMI, this.L.paper.ctx, this.wetLanes) : null;
    }
    /** live drawing up to time t */
    update(t) {
      const S = this.S, P = this.prep;
      if (S.mode === "ink") { this.inkLive.update(t); this.inkDone(t); if (S.tick) S.tick(this, t); return; }
      const wet = this.L.wet;
      if (wet) wet.ctx.clearRect(0, 0, wet.canvas.width, wet.canvas.height);
      P.strokes.forEach((st, i) => {
        const s = this.st[i]; if (s.done) return;
        const tt = S.quantize ? S.quantize(this, st, t) : t;
        if (st.t0 > tt) return;
        const n = st.pts.length; let k = Math.max(0, s.k);
        if (tt >= st.t1) k = n - 1; else while (k < n - 1 && st.pts[k + 1].t <= tt) k++;
        if (S.mode === "inc") {
          if (k > s.k) { S.inc(this, st, s, s.k, k); s.k = k; }
          if (k === n - 1) s.done = true;
        } else {
          if (k === n - 1) { S.commit(this, st); s.done = true; } else if (k > 0) { S.wet(this, wet.ctx, st, k); s.k = k; }
        }
      });
      while (this.ev < this.events.length && this.events[this.ev].t <= t) { this.events[this.ev].draw(this); this.ev++; }
      if (S.tick && t !== Infinity) S.tick(this, t);
    }
    inkDone(t) {
      // refresh the ink's soft halo whenever a phrase has finished
      const n = this.prep.strokes.filter((s) => s.t1 <= t).length;
      if (n !== this._inkN) { this._inkN = n; this.S.halo(this); }
    }
    finish() {
      if (this.S.mode === "ink") { this.inkLive.finish(); this.S.halo(this); this.S.seal(this, this.L.paper.ctx); return; }
      this.update(Infinity);
      if (this.S.finish) this.S.finish(this);
    }
    /** still image: all strokes passing filter, or a partial (k in 0..1) */
    still(filter, k) {
      const S = this.S, P = this.prep, full = !filter && (k == null || k >= 1);
      if (S.mode === "ink") {
        if (k != null && k < 1) Ink.drawPartial(this.L.paper.ctx, P, SUMI, k, filter);
        else Ink.drawAll(this.L.paper.ctx, P, SUMI, filter);
        S.halo(this); if (full) S.seal(this, this.L.paper.ctx);
        return;
      }
      P.strokes.forEach((st, i) => {
        if (filter && !filter(st)) return;
        const n = st.pts.length, idx = k == null || k >= 1 ? n - 1 : Math.round(k * (n - 1));
        if (idx < 1) return;
        if (S.mode === "inc") S.inc(this, st, this.st[i], -1, idx);
        else if (idx === n - 1) S.commit(this, st); else S.wet(this, this.L.wet.ctx, st, idx);
      });
      if (full) { for (const e of this.events) e.draw(this); if (S.finish) S.finish(this); }
    }
    /** partial drawing that only adds what is new since the last call (the wall's writing cue) */
    progress(filter, k) {
      const S = this.S, P = this.prep;
      if (S.mode === "ink") { this.L.paper.ctx.clearRect(0, 0, this.L.paper.canvas.width, this.L.paper.canvas.height); Ink.drawPartial(this.L.paper.ctx, P, SUMI, k, filter); S.halo(this); return; }
      if (this.L.wet) this.L.wet.ctx.clearRect(0, 0, this.L.wet.canvas.width, this.L.wet.canvas.height);
      P.strokes.forEach((st, i) => {
        if (filter && !filter(st)) return;
        const s = this.st[i]; if (s.done) return;
        const n = st.pts.length, idx = k >= 1 ? n - 1 : Math.round(k * (n - 1));
        if (idx < 1) return;
        if (S.mode === "inc") { if (idx > s.k) { S.inc(this, st, s, s.k, idx); s.k = idx; } if (idx === n - 1) s.done = true; }
        else if (idx === n - 1) { S.commit(this, st); s.done = true; } else S.wet(this, this.L.wet.ctx, st, idx);
      });
    }
    /** composite the layers onto a context, as the CSS does in the player */
    composite(ctx) {
      for (const Ld of this.S.layers.concat(this.L.wet && !this.S.layers.some((l) => l.name === "wet") ? [{ name: "wet" }] : [])) {
        const L = this.L[Ld.name]; if (!L) continue;
        ctx.save(); ctx.globalAlpha = Ld.opacity == null ? 1 : Ld.opacity;
        if (Ld.op) ctx.globalCompositeOperation = Ld.op;
        ctx.drawImage(L.canvas, (Ld.dx || 0) * this.dpr, (Ld.dy || 0) * this.dpr, ctx.canvas.width, ctx.canvas.height);
        ctx.restore();
      }
    }
  }

  root.Styles = { ALL, Painter, sm, SUMI };
})(typeof window !== "undefined" ? window : globalThis);

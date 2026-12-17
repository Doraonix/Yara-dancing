/* 舞迹 · ink renderer
 * Draws the selected dance phrases as brush strokes on a 2D canvas.
 * The same code draws the finished picture (wall) and the live,
 * time-synchronised drawing in the player, so the two always match.
 *
 * How a stroke is inked:
 *  - a phrase is cut into short "breaths" (~0.4 s). A breath is drawn opaque on
 *    a scratch layer (variable width, no overlap artefacts), streaked with
 *    dry-brush gaps where the limb moves fast, then laid onto the paper with one
 *    transparency, so crossings build up like real ink;
 *  - slow = wider, darker; fast = thin, pale, dry; broad-nib modulation by
 *    direction; long tapers where the brush lands and lifts.
 *  - roles set the hierarchy: lead wrist > other wrist > ankles.
 */
(function (root) {
  "use strict";

  const ROLES = {
    lead:   { w: 0.0200, ink: 0.86, seed: 11 },
    second: { w: 0.0135, ink: 0.64, seed: 23 },
    ground: { w: 0.0080, ink: 0.50, seed: 37 },
  };
  const BREATH = 0.42;  // seconds per ink layer
  const NIB = -0.6;     // nib angle (radians)

  function hash(n) { n = (n << 13) ^ n; return 1 - ((n * (n * n * 15731 + 789221) + 1376312589) & 0x7fffffff) / 1073741824; }
  function vnoise(seed, x) {
    const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
    const a = hash(seed * 7919 + i), b = hash(seed * 7919 + i + 1);
    return 0.5 + 0.5 * (a + (b - a) * u);
  }

  /**
   * phrases: [{role, i0, xy:[[x,y],..]}] in normalised frame coords.
   * W, H: size of the whole video frame in canvas pixels.
   * view: optional {x, y, w, h}: the canvas covers only this part of the frame.
   */
  function prepare(dance, W, H, which, view) {
    const fps = dance.fps, strokes = [];
    view = view || { x: 0, y: 0, w: W, h: H };
    const ox = view.x, oy = view.y;
    const list = which || dance.phrases;
    list.forEach((ph, si) => {
      const conf = ROLES[ph.role] || ROLES.second;
      const raw = ph.xy, n = raw.length;
      if (n < 2) return;
      const pts = [];
      for (let k = 0; k < n - 1; k++) {
        const p0 = raw[Math.max(0, k - 1)], p1 = raw[k], p2 = raw[k + 1], p3 = raw[Math.min(n - 1, k + 2)];
        const segLen = Math.hypot((p2[0] - p1[0]) * W, (p2[1] - p1[1]) * H);
        const sub = Math.max(1, Math.min(10, Math.ceil(segLen / 2)));
        for (let j = 0; j < sub; j++) {
          const t = j / sub, t2 = t * t, t3 = t2 * t;
          const cr = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
          pts.push({ x: cr(p0[0], p1[0], p2[0], p3[0]) * W - ox, y: cr(p0[1], p1[1], p2[1], p3[1]) * H - oy, t: (ph.i0 + k + t) / fps });
        }
      }
      const last = raw[n - 1];
      pts.push({ x: last[0] * W - ox, y: last[1] * H - oy, t: (ph.i0 + n - 1) / fps });
      let arc = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
        pts[i].v = Math.hypot(b.x - a.x, b.y - a.y) / H / Math.max(1e-4, b.t - a.t);
        if (i > 0) arc += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
        pts[i].s = arc / H;
        let nx = -(b.y - a.y), ny = b.x - a.x; const nl = Math.hypot(nx, ny) || 1;
        pts[i].nx = nx / nl; pts[i].ny = ny / nl;
      }
      for (let pass = 0; pass < 3; pass++)
        for (let i = 1; i < pts.length - 1; i++) pts[i].v = (pts[i - 1].v + 2 * pts[i].v + pts[i + 1].v) / 4;
      const total = arc / H, taperIn = Math.min(0.07, total * 0.3), taperOut = Math.min(0.11, total * 0.4);
      const seed = conf.seed * 100 + si;
      for (const p of pts) {
        const tin = Math.min(1, p.s / taperIn), tout = Math.min(1, (total - p.s) / taperOut);
        p.taper = Math.pow(Math.min(tin, tout), 0.7);
        const dirA = Math.atan2(-p.nx, p.ny), nib = 0.30 + 0.70 * Math.abs(Math.sin(dirA - NIB));
        p.w = conf.w * H * (0.12 + 0.88 * Math.exp(-Math.pow(p.v / 0.5, 1.3))) * nib * (0.15 + 0.85 * p.taper)
              * (0.93 + 0.14 * vnoise(seed, p.s * 3));
        p.dry = Math.max(0, Math.min(0.85, (p.v - 0.8) / 1.3)) + (1 - p.taper) * 0.35;
      }
      const breaths = []; let b0 = 0;
      for (let i = 1; i < pts.length; i++) {
        if (pts[i].t - pts[b0].t >= BREATH || i === pts.length - 1) {
          let vs = 0; for (let k = b0; k <= i; k++) vs += pts[k].v;
          const vm = vs / (i - b0 + 1);
          const alpha = conf.ink * (0.45 + 0.55 * Math.exp(-vm / 0.8));
          let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
          for (let k = b0; k <= i; k++) { const p = pts[k], r = p.w + 2; x0 = Math.min(x0, p.x - r); y0 = Math.min(y0, p.y - r); x1 = Math.max(x1, p.x + r); y1 = Math.max(y1, p.y + r); }
          breaths.push({ i0: b0, i1: i, t0: pts[b0].t, t1: pts[i].t, alpha, box: [Math.floor(x0), Math.floor(y0), Math.ceil(x1 - x0), Math.ceil(y1 - y0)] });
          b0 = i;
        }
      }
      strokes.push({ role: ph.role, conf, pts, breaths, seed, idx: si, total, t0: pts[0].t, t1: pts[pts.length - 1].t, sig: !!ph.sig });
    });
    // lanes: strokes that overlap in time get different wet layers
    const laneEnd = [];
    strokes.slice().sort((a, b) => a.t0 - b.t0).forEach((st) => {
      let l = laneEnd.findIndex((e) => e < st.t0 - 0.01);
      if (l < 0) { l = laneEnd.length; laneEnd.push(0); }
      laneEnd[l] = st.t1; st.lane = l;
    });
    return { W, H, ox, oy, CW: Math.ceil(view.w), CH: Math.ceil(view.h), strokes, lanes: laneEnd.length, duration: dance.duration };
  }

  function inkSegments(ctx, st, from, to, color, clipStart, clipEnd) {
    const pts = st.pts;
    if (to <= from) return;
    ctx.save();
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.strokeStyle = `rgb(${color})`;
    let path = null, curW = -1;
    for (let i = from + 1; i <= to; i++) {
      const a = pts[i - 1], b = pts[i];
      const w = Math.max(0.5, Math.round((a.w + b.w) * 2) / 4);
      if (w !== curW) {
        if (path) { ctx.lineWidth = curW; ctx.stroke(path); }
        path = new Path2D(); path.moveTo(a.x, a.y); curW = w;
      }
      path.lineTo(b.x, b.y);
    }
    if (path) { ctx.lineWidth = curW; ctx.stroke(path); }
    // dry brush: comb thin gaps through fast passages and the tapering tail
    ctx.globalCompositeOperation = "destination-out";
    ctx.strokeStyle = "#000";
    const lanes = 5;
    for (let j = 0; j < lanes; j++) {
      const across = (j + 0.5) / lanes * 2 - 1;
      let p2 = null, lw = 0;
      for (let i = from; i <= to; i++) {
        const p = pts[i];
        const gap = p.dry > 0 && vnoise(st.seed + j * 17, p.s * 14) < p.dry * (0.55 + 0.6 * Math.abs(across));
        if (gap) {
          const x = p.x + p.nx * across * p.w * 0.5, y = p.y + p.ny * across * p.w * 0.5;
          if (!p2) { p2 = new Path2D(); p2.moveTo(x, y); lw = Math.max(0.4, p.w / lanes * 0.9); }
          else p2.lineTo(x, y);
        } else if (p2) { ctx.lineWidth = lw; ctx.stroke(p2); p2 = null; }
      }
      if (p2) { ctx.lineWidth = lw; ctx.stroke(p2); }
    }
    // square off breath joints so translucent layers abut instead of doubling
    ctx.fillStyle = "#000";
    const cut = (p, dir) => {
      const tx = p.ny * dir, ty = -p.nx * dir, R = p.w * 1.5 + 3;
      ctx.beginPath();
      ctx.moveTo(p.x + p.nx * R, p.y + p.ny * R); ctx.lineTo(p.x - p.nx * R, p.y - p.ny * R);
      ctx.lineTo(p.x - p.nx * R + tx * R, p.y - p.ny * R + ty * R); ctx.lineTo(p.x + p.nx * R + tx * R, p.y + p.ny * R + ty * R);
      ctx.fill();
    };
    if (clipStart) cut(pts[from], -1);
    if (clipEnd) cut(pts[to], 1);
    ctx.restore();
  }

  function makeCanvas(w, h) {
    if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
    const c = document.createElement("canvas"); c.width = w; c.height = h; return c;
  }

  let scratchCache = null;
  function scratchFor(W, H) {
    if (!scratchCache || scratchCache.width < W || scratchCache.height < H) scratchCache = makeCanvas(W, H);
    return scratchCache;
  }

  /** Finished ink for the strokes passing filter (default: all). */
  function drawAll(ctx, prep, color, filter, alphaMul) {
    const scratch = scratchFor(prep.CW, prep.CH), sc = scratch.getContext("2d");
    alphaMul = alphaMul == null ? 1 : alphaMul;
    for (const st of prep.strokes) {
      if (filter && !filter(st)) continue;
      for (const br of st.breaths) {
        const [x, y, w, h] = br.box;
        sc.clearRect(x, y, w, h);
        inkSegments(sc, st, br.i0, br.i1, color, br.i0 > 0, br.i1 < st.pts.length - 1);
        ctx.globalAlpha = br.alpha * alphaMul;
        ctx.drawImage(scratch, x, y, w, h, x, y, w, h);
      }
    }
    ctx.globalAlpha = 1;
  }

  /** Faint hairline "memory" of where strokes will be. */
  function drawGhost(ctx, prep, color, alpha, filter) {
    ctx.save();
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.strokeStyle = `rgba(${color},${alpha})`;
    ctx.lineWidth = Math.max(0.6, prep.H * 0.0011);
    for (const st of prep.strokes) {
      if (filter && !filter(st)) continue;
      const p = new Path2D(); let started = false;
      for (const q of st.pts) {
        if (q.taper < 0.25) continue;
        if (!started) { p.moveTo(q.x, q.y); started = true; } else p.lineTo(q.x, q.y);
      }
      ctx.stroke(p);
    }
    ctx.restore();
  }

  /** Draw the strokes passing filter progressively, k in 0..1 of their length (wall hint). */
  function drawPartial(ctx, prep, color, k, filter) {
    const scratch = scratchFor(prep.CW, prep.CH), sc = scratch.getContext("2d");
    for (const st of prep.strokes) {
      if (filter && !filter(st)) continue;
      const tEnd = st.t0 + (st.t1 - st.t0) * k;
      for (const br of st.breaths) {
        if (br.t0 > tEnd) break;
        let to = br.i1; while (to > br.i0 && st.pts[to].t > tEnd) to--;
        if (to <= br.i0) break;
        const [x, y, w, h] = br.box;
        sc.clearRect(x, y, w, h);
        inkSegments(sc, st, br.i0, to, color, br.i0 > 0, to === br.i1 && br.i1 < st.pts.length - 1);
        ctx.globalAlpha = br.alpha; ctx.drawImage(scratch, x, y, w, h, x, y, w, h);
      }
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Live drawing synchronised to a clock. `paper` is the committed layer;
   * `wet[lane]` = {ctx, el}: transparent canvases stacked above it whose CSS
   * opacity is the current breath's ink.
   */
  class Live {
    constructor(prep, color, paperCtx, wet) {
      this.prep = prep; this.color = color; this.paper = paperCtx; this.wet = wet;
      this.reset();
    }
    reset() {
      this.paper.clearRect(0, 0, this.prep.CW, this.prep.CH);
      for (const w of this.wet) { w.ctx.clearRect(0, 0, this.prep.CW, this.prep.CH); w.el.style.opacity = 0; }
      this.state = this.prep.strokes.map(() => ({ b: 0, drawn: 0 }));
    }
    /** returns the tip position of strokes currently being drawn */
    update(t) {
      const { prep } = this; const tips = [];
      prep.strokes.forEach((st, si) => {
        const S = this.state[si], wet = this.wet[st.lane];
        while (S.b < st.breaths.length) {
          const br = st.breaths[S.b];
          if (br.t0 > t) break;
          let k = Math.max(S.drawn, br.i0);
          while (k < br.i1 && st.pts[k + 1].t <= t) k++;
          if (k > S.drawn || S.drawn < br.i0) {
            const from = Math.max(S.drawn, br.i0);
            inkSegments(wet.ctx, st, from, k, this.color, from === br.i0 && br.i0 > 0, k === br.i1 && br.i1 < st.pts.length - 1);
            S.drawn = k;
          }
          wet.el.style.opacity = br.alpha;
          if (k >= br.i1) {
            const [x, y, w, h] = br.box;
            this.paper.globalAlpha = br.alpha;
            this.paper.drawImage(wet.el, x, y, w, h, x, y, w, h);
            this.paper.globalAlpha = 1;
            wet.ctx.clearRect(x - 2, y - 2, w + 4, h + 4);
            wet.el.style.opacity = 0;
            S.b++;
          } else { tips.push(st.pts[k]); break; }
        }
      });
      return tips;
    }
    finish() { this.update(Infinity); }
  }

  /**
   * Crop rect (normalised to the frame) that frames box [x0,y0,x1,y1] with a
   * margin at the given aspect (w/h); fa is the frame's own aspect. When the
   * crop fits inside the frame it is kept inside; otherwise it is centred on
   * the box and the area beyond the frame is plain paper.
   */
  function frameBox(box, fa, aspect, margin, clamp) {
    margin = margin == null ? 0.12 : margin;
    const [x0, y0, x1, y1] = box;
    let w = (x1 - x0) * fa, h = (y1 - y0);
    const cx = (x0 + x1) / 2 * fa, cy = (y0 + y1) / 2;
    const m = Math.max(w, h) * margin;
    w += 2 * m; h += 2 * m;
    if (w / h > aspect) h = w / aspect; else w = h * aspect;
    let X = cx - w / 2, Y = cy - h / 2;
    if (clamp !== false && w <= fa) X = Math.min(Math.max(X, 0), fa - w);
    if (clamp !== false && h <= 1) Y = Math.min(Math.max(Y, 0), 1 - h);
    return { x: X / fa, y: Y, w: w / fa, h };
  }
  const unionBox = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

  root.Ink = { ROLES, vnoise, makeCanvas, prepare, drawAll, drawGhost, drawPartial, inkSegments, Live, frameBox, unionBox };
})(typeof window !== "undefined" ? window : globalThis);

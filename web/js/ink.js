/* 舞迹 · ink renderer
 * Turns cleaned wrist/ankle trajectories into brush strokes on a 2D canvas.
 * The same code draws the finished picture (wall, export) and the live,
 * time-synchronised drawing in the player, so both look identical.
 *
 * How a stroke is inked:
 *  - each limb's path is cut into short "breaths" (~0.4 s). A breath is drawn
 *    opaque on a scratch layer (variable width, no overlap artefacts), streaked
 *    with dry-brush gaps when the limb moves fast, then laid onto the paper
 *    with one transparency. Where breaths cross, ink builds up like real ink.
 *  - slow movement = wider, darker line; fast movement = thin, pale, dry line.
 */
(function (root) {
  "use strict";

  // sizes are fractions of picture height
  const LIMBS = {
    lw: { w: 0.0105, ink: 0.80, seed: 11 },
    rw: { w: 0.0095, ink: 0.68, seed: 23 },
    la: { w: 0.0055, ink: 0.52, seed: 37 },
    ra: { w: 0.0050, ink: 0.46, seed: 51 },
  };
  const ORDER = ["la", "ra", "lw", "rw"];
  const BREATH = 0.42; // seconds per ink layer
  const NIB = -0.6;     // nib angle (radians)

  function hash(n) { n = (n << 13) ^ n; return 1 - ((n * (n * n * 15731 + 789221) + 1376312589) & 0x7fffffff) / 1073741824; }
  function vnoise(seed, x) {
    const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
    const a = hash(seed * 7919 + i), b = hash(seed * 7919 + i + 1);
    return 0.5 + 0.5 * (a + (b - a) * u);
  }

  function prepare(dance, W, H) {
    const fps = dance.fps, strokes = [];
    for (const key of ORDER) {
      const conf = LIMBS[key];
      (dance.tracks[key] || []).forEach((s, si) => {
        const raw = s.xy, n = raw.length;
        if (n < 2) return;
        const pts = [];
        for (let k = 0; k < n - 1; k++) { // Catmull-Rom subdivision
          const p0 = raw[Math.max(0, k - 1)], p1 = raw[k], p2 = raw[k + 1], p3 = raw[Math.min(n - 1, k + 2)];
          const segLen = Math.hypot((p2[0] - p1[0]) * W, (p2[1] - p1[1]) * H);
          const sub = Math.max(1, Math.min(10, Math.ceil(segLen / 2)));
          for (let j = 0; j < sub; j++) {
            const t = j / sub, t2 = t * t, t3 = t2 * t;
            const cr = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
            pts.push({ x: cr(p0[0], p1[0], p2[0], p3[0]) * W, y: cr(p0[1], p1[1], p2[1], p3[1]) * H, t: (s.i0 + k + t) / fps });
          }
        }
        const last = raw[n - 1];
        pts.push({ x: last[0] * W, y: last[1] * H, t: (s.i0 + n - 1) / fps });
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
        const total = arc / H, taper = 0.03;
        for (const p of pts) {
          const e = Math.min(p.s, total - p.s);
          p.taper = Math.min(1, 0.3 + 0.7 * e / taper);
          // broad-nib: strokes across the nib angle are wide, along it thin
          const dirA = Math.atan2(-p.nx, p.ny), nib = 0.30 + 0.70 * Math.abs(Math.sin(dirA - NIB));
          p.w = conf.w * H * (0.08 + 0.92 * Math.exp(-Math.pow(p.v / 0.45, 1.3))) * nib * p.taper
                * (0.92 + 0.16 * vnoise(conf.seed + si, p.s * 3)); // hand pressure wobble
          p.dry = Math.max(0, Math.min(0.85, (p.v - 0.7) / 1.3));
        }
        // breaths
        const breaths = []; let b0 = 0;
        for (let i = 1; i < pts.length; i++) {
          if (pts[i].t - pts[b0].t >= BREATH || i === pts.length - 1) {
            let vs = 0; for (let k = b0; k <= i; k++) vs += pts[k].v;
            const vm = vs / (i - b0 + 1);
            const alpha = conf.ink * (0.28 + 0.72 * Math.exp(-vm / 0.7));
            let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
            for (let k = b0; k <= i; k++) { const p = pts[k], r = p.w + 2; x0 = Math.min(x0, p.x - r); y0 = Math.min(y0, p.y - r); x1 = Math.max(x1, p.x + r); y1 = Math.max(y1, p.y + r); }
            breaths.push({ i0: b0, i1: i, t0: pts[b0].t, t1: pts[i].t, alpha, box: [Math.floor(x0), Math.floor(y0), Math.ceil(x1 - x0), Math.ceil(y1 - y0)] });
            b0 = i;
          }
        }
        strokes.push({ key, conf, pts, breaths, seed: conf.seed * 100 + si });
      });
    }
    return { W, H, strokes, duration: dance.duration };
  }

  /** Ink points (from, to] of a stroke, opaque, onto ctx (a scratch layer). */
  function inkSegments(ctx, st, from, to, color, clipStart, clipEnd) {
    const pts = st.pts;
    if (to <= from) return;
    ctx.save();
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.strokeStyle = `rgb(${color})`;
    let path = null, curW = -1;
    for (let i = from + 1; i <= to; i++) {
      const a = pts[i - 1], b = pts[i];
      const w = Math.max(0.6, Math.round((a.w + b.w) * 2) / 4);
      if (w !== curW) {
        if (path) { ctx.lineWidth = curW; ctx.stroke(path); }
        path = new Path2D(); path.moveTo(a.x, a.y); curW = w;
      }
      path.lineTo(b.x, b.y);
    }
    if (path) { ctx.lineWidth = curW; ctx.stroke(path); }
    // dry brush: comb thin gaps through fast passages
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
    // square off the ends where one breath meets the next, so the two
    // translucent layers abut instead of doubling up into a dark dot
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

  /** Draw the finished picture. */
  function drawAll(ctx, prep, color) {
    const scratch = makeCanvas(prep.W, prep.H), sc = scratch.getContext("2d");
    for (const st of prep.strokes) {
      for (const br of st.breaths) {
        const [x, y, w, h] = br.box;
        sc.clearRect(x, y, w, h);
        inkSegments(sc, st, br.i0, br.i1, color, br.i0 > 0, br.i1 < st.pts.length - 1);
        ctx.globalAlpha = br.alpha;
        ctx.drawImage(scratch, x, y, w, h, x, y, w, h);
      }
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Live drawing synchronised to a clock. `paper` is the committed layer;
   * `wet` maps limb key -> {ctx, el}, one transparent canvas per limb stacked
   * above the paper, whose CSS opacity is the current breath's ink.
   */
  class Live {
    constructor(prep, color, paperCtx, wet) {
      this.prep = prep; this.color = color; this.paper = paperCtx; this.wet = wet;
      this.state = prep.strokes.map(() => ({ b: 0, drawn: 0 }));
    }
    reset() {
      this.paper.clearRect(0, 0, this.prep.W, this.prep.H);
      for (const k in this.wet) this.wet[k].ctx.clearRect(0, 0, this.prep.W, this.prep.H);
      this.state = this.prep.strokes.map(() => ({ b: 0, drawn: 0 }));
    }
    update(t) {
      const { prep } = this;
      prep.strokes.forEach((st, si) => {
        const S = this.state[si], wet = this.wet[st.key];
        while (S.b < st.breaths.length) {
          const br = st.breaths[S.b];
          if (br.t0 > t) break;
          // how far into this breath
          let k = Math.max(S.drawn, br.i0);
          while (k < br.i1 && st.pts[k + 1].t <= t) k++;
          if (k > S.drawn || S.drawn < br.i0) {
            const from = Math.max(S.drawn, br.i0);
            inkSegments(wet.ctx, st, from, k, this.color, from === br.i0 && br.i0 > 0, k === br.i1 && br.i1 < st.pts.length - 1);
            S.drawn = k;
          }
          wet.el.style.opacity = br.alpha;
          if (k >= br.i1) { // breath finished: lay it on the paper
            const [x, y, w, h] = br.box;
            this.paper.globalAlpha = br.alpha;
            this.paper.drawImage(wet.el, x, y, w, h, x, y, w, h);
            this.paper.globalAlpha = 1;
            wet.ctx.clearRect(0, 0, prep.W, prep.H);
            S.b++;
          } else break;
        }
      });
    }
    finish() { this.update(Infinity); }
  }

  /** Crop rectangle (normalised 0..1) that frames the drawing at a given aspect (w/h). */
  function frame(dance, aspect, margin) {
    margin = margin == null ? 0.16 : margin;
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    for (const k in dance.tracks) for (const s of dance.tracks[k]) for (const [x, y] of s.xy) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(1, x1); y1 = Math.min(1, y1);
    const fa = dance.aspect; // frame w/h
    let w = (x1 - x0) * fa, h = (y1 - y0);   // in units of frame height
    const cx = (x0 + x1) / 2 * fa, cy = (y0 + y1) / 2;
    w *= 1 + 2 * margin; h *= 1 + 2 * margin;
    if (w / h > aspect) h = w / aspect; else w = h * aspect;
    if (h > 1) { h = 1; w = aspect; }
    if (w > fa) { w = fa; h = Math.min(1, w / aspect); }
    let X = Math.min(Math.max(cx - w / 2, 0), fa - w), Y = Math.min(Math.max(cy - h / 2, 0), 1 - h);
    return { x: X / fa, y: Y, w: w / fa, h };
  }

  root.Ink = { frame, prepare, drawAll, inkSegments, Live, LIMBS };
})(typeof window !== "undefined" ? window : globalThis);

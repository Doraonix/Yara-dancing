/* 舞迹 · procedural textures
 * Every surface (plaster, papers, film base, grain, halftone) is generated here
 * from seeded noise, once, and cached. No image files, nothing fetched.
 */
(function (root) {
  "use strict";

  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function canvas(w, h) {
    w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
    if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
    const c = document.createElement("canvas"); c.width = w; c.height = h; return c;
  }
  function domCanvas(w, h) { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }

  /** periodic value noise, N×N, sum of octaves [[period, amp]] → Float32Array in ~[0,1] */
  function periodic(N, seed, octaves) {
    const out = new Float32Array(N * N);
    let ampSum = 0;
    octaves.forEach(([P, amp], o) => {
      const r = rng(seed * 31 + o * 977), g = new Float32Array(P * P);
      for (let i = 0; i < g.length; i++) g[i] = r();
      for (let y = 0; y < N; y++) {
        const gy = y / N * P, y0 = Math.floor(gy), fy = gy - y0, sy = fy * fy * (3 - 2 * fy);
        const r0 = (y0 % P) * P, r1 = ((y0 + 1) % P) * P;
        for (let x = 0; x < N; x++) {
          const gx = x / N * P, x0 = Math.floor(gx), fx = gx - x0, sx = fx * fx * (3 - 2 * fx);
          const c0 = x0 % P, c1 = (x0 + 1) % P;
          const a = g[r0 + c0] + (g[r0 + c1] - g[r0 + c0]) * sx;
          const b = g[r1 + c0] + (g[r1 + c1] - g[r1 + c0]) * sx;
          out[y * N + x] += (a + (b - a) * sy) * amp;
        }
      }
      ampSum += amp;
    });
    for (let i = 0; i < out.length; i++) out[i] /= ampSum;
    return out;
  }

  const cache = new Map();
  function memo(key, make) { if (!cache.has(key)) cache.set(key, make()); return cache.get(key); }

  /** tileable grain: rgba speckles, light and dark, alpha scaled by `amt` (0..1) */
  function grainTile(N, seed, amt, tone) {
    return memo(`grain${N}.${seed}.${amt}.${tone || ""}`, () => {
      const c = canvas(N, N), x = c.getContext("2d"), im = x.createImageData(N, N), r = rng(seed), d = im.data;
      for (let i = 0; i < N * N; i++) {
        const v = r(), light = v > 0.5, k = Math.abs(v - 0.5) * 2;
        const a = Math.pow(k, 2.2) * 255 * amt;
        if (tone === "light") { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255; }
        else if (tone === "dark") { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 0; }
        else { const g = light ? 255 : 0; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = g; }
        d[i * 4 + 3] = a;
      }
      x.putImageData(im, 0, 0); return c;
    });
  }

  /** embossed paper tooth (cold-press / plaster): light from the upper left */
  function toothTile(N, seed, octaves, strength) {
    return memo(`tooth${N}.${seed}.${JSON.stringify(octaves)}.${strength}`, () => {
      const h = periodic(N, seed, octaves), c = canvas(N, N), x = c.getContext("2d");
      const im = x.createImageData(N, N), d = im.data;
      for (let y = 0; y < N; y++) for (let X = 0; X < N; X++) {
        const a = h[((y - 1 + N) % N) * N + (X - 1 + N) % N], b = h[((y + 1) % N) * N + (X + 1) % N];
        const s = Math.max(-1, Math.min(1, (a - b) * strength));
        const i = (y * N + X) * 4, g = s > 0 ? 255 : 0;
        d[i] = d[i + 1] = d[i + 2] = g; d[i + 3] = Math.abs(s) * 255;
      }
      x.putImageData(im, 0, 0); return c;
    });
  }

  /** paper fibres: short curved hairs, tileable */
  function fiberTile(N, seed, count, color, maxA) {
    return memo(`fiber${N}.${seed}.${count}.${color}.${maxA}`, () => {
      const c = canvas(N, N), x = c.getContext("2d"), r = rng(seed);
      x.lineCap = "round";
      for (let i = 0; i < count; i++) {
        const px = r() * N, py = r() * N, len = 6 + r() * N * 0.09, ang = r() * Math.PI * 2, bend = (r() - 0.5) * 1.4;
        x.strokeStyle = `rgba(${color},${(0.25 + r() * 0.75) * maxA})`; x.lineWidth = 0.35 + r() * 0.9;
        for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
          const sx = px + ox, sy = py + oy;
          if (sx < -len || sx > N + len || sy < -len || sy > N + len) continue;
          x.beginPath(); x.moveTo(sx, sy);
          x.quadraticCurveTo(sx + Math.cos(ang + bend) * len * 0.5, sy + Math.sin(ang + bend) * len * 0.5, sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
          x.stroke();
        }
      }
      return c;
    });
  }

  /** large soft variation for a surface of any size (not tiled) */
  function cloud(w, h, seed, cell) {
    const gw = Math.max(2, Math.ceil(w / cell) + 2), gh = Math.max(2, Math.ceil(h / cell) + 2);
    const g = canvas(gw, gh), x = g.getContext("2d"), im = x.createImageData(gw, gh), r = rng(seed);
    for (let i = 0; i < gw * gh; i++) { const v = r() * 255; im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255; }
    x.putImageData(im, 0, 0);
    const c = canvas(w, h), y = c.getContext("2d");
    y.imageSmoothingEnabled = true; y.imageSmoothingQuality = "high";
    y.drawImage(g, 1, 1, gw - 2, gh - 2, 0, 0, w, h);
    return c;
  }

  /** fill a context with a tile pattern (tile drawn at 1 tile px = 1 canvas px) */
  function tile(ctx, t, w, h, alpha, op) {
    const p = ctx.createPattern(t, "repeat");
    ctx.save(); ctx.globalAlpha = alpha == null ? 1 : alpha; if (op) ctx.globalCompositeOperation = op;
    ctx.fillStyle = p; ctx.fillRect(0, 0, w, h); ctx.restore();
  }

  /** soft irregular blob (wash stains, mist) */
  function blob(ctx, cx, cy, r, color, alpha, seed) {
    const s = Math.ceil(r * 2.2), c = canvas(s, s), x = c.getContext("2d");
    const g = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, `rgba(${color},1)`); g.addColorStop(0.55, `rgba(${color},.75)`); g.addColorStop(1, `rgba(${color},0)`);
    x.fillStyle = g; x.fillRect(0, 0, s, s);
    x.globalCompositeOperation = "destination-in";
    x.drawImage(cloud(s, s, seed, s / 5), 0, 0);
    x.globalCompositeOperation = "destination-in"; x.globalAlpha = 0.9;
    x.drawImage(cloud(s, s, seed + 7, s / 11), 0, 0);
    ctx.save(); ctx.globalAlpha = alpha; ctx.drawImage(c, cx - s / 2, cy - s / 2); ctx.restore();
  }

  /** halftone dot tile: spacing px, dot radius px, colour; rotated screen */
  function dotTile(spacing, radius, color) {
    const key = `dot${spacing}.${radius}.${color}`;
    return memo(key, () => {
      const n = Math.max(2, Math.round(spacing)), c = canvas(n, n), x = c.getContext("2d");
      x.fillStyle = color;
      for (const [px, py] of [[0, 0], [n, 0], [0, n], [n, n], [n / 2, n / 2]]) { x.beginPath(); x.arc(px, py, radius, 0, Math.PI * 2); x.fill(); }
      return c;
    });
  }

  /** a canvas → blob: URL (for CSS backgrounds); cached */
  const urls = new Map();
  function toURL(key, c) {
    if (urls.has(key)) return Promise.resolve(urls.get(key));
    const done = (b) => { const u = URL.createObjectURL(b); urls.set(key, u); return u; };
    if (c.convertToBlob) return c.convertToBlob({ type: "image/png" }).then(done);
    return new Promise((res) => c.toBlob((b) => res(done(b)), "image/png"));
  }

  root.Tex = { rng, canvas, domCanvas, periodic, grainTile, toothTile, fiberTile, cloud, tile, blob, dotTile, toURL, memo };
})(typeof window !== "undefined" ? window : globalThis);

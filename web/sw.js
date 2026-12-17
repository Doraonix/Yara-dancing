/* 舞迹 · offline cache (hosted version only).
 * Everything cached here is either public page code or already-encrypted data,
 * so the cache never holds anything readable without the password. */
const VERSION = "wuji-__BUILD__";
const SHELL = ["./", "index.html", "css/style.css", "js/tex.js", "js/ink.js", "js/styles.js", "js/vault.js", "js/app.js",
  "fonts/wuji-sc.woff2", "fonts/wuji-latin.woff2", "fonts/wuji-latin-italic.woff2", "data/vault.json", "data/m.bin"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  const path = new URL(req.url).pathname;
  if (path.includes("/data/v/")) {
    // encrypted films: cache once fetched, so a film she has opened also plays offline
    e.respondWith(caches.open(VERSION).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }
  // everything else: network first (so a new password or new works arrive), cache when offline
  e.respondWith(fetch(req).then((res) => {
    if (res.ok) caches.open(VERSION).then((c) => c.put(req, res.clone()));
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true })));
});

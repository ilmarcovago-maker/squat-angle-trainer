// Service worker SQUAT ANGLE TRAINER
// - vendor/ e models/ (modello, wasm, caratteri: non cambiano tra le versioni): cache-first
// - tutto il resto: network-first, cache come fallback offline
// Ad ogni rilascio cambiare VERSION (insieme a ?v= e meta app-build in index.html e BUILD in app.js). Numerazione: 54.1, 54.2… per piccole modifiche, intero nuovo per cambiamenti importanti.
const VERSION = "v54.15";
const CACHE = `sat-${VERSION}`;
const PRECACHE = [
  "./",
  "./index.html",
  `./style.css?${VERSION.replace("v", "v=")}`,
  `./app.js?${VERSION.replace("v", "v=")}`,
  `./pedane.js?${VERSION.replace("v", "v=")}`,
  `./piede.js?${VERSION.replace("v", "v=")}`,
  `./omino3d.js?${VERSION.replace("v", "v=")}`,
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/omino-squat.webp",
  "./icons/omino-salto.webp",
  "./vendor/fonts/geist-latin.woff2",
  "./vendor/fonts/geist-latin-ext.woff2",
  "./vendor/three/three.min.js",
  "./vendor/mediapipe/vision_bundle.mjs",
  "./vendor/mediapipe/wasm/vision_wasm_internal.js",
  "./vendor/mediapipe/wasm/vision_wasm_internal.wasm",
  "./models/pose_landmarker_full.task",
];

const isHeavy = (u) => u.includes("/vendor/") || u.includes("/models/");
self.addEventListener("install", (e) => {
  // Modello e wasm (~20 MB) non cambiano tra le versioni: si copiano dalla cache precedente, niente download.
  // Pagina e codice si prendono sempre dal server ("reload"), così sono della stessa versione.
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(PRECACHE.map(async (u) => {
    if (isHeavy(u)) { const hit = await caches.match(u); if (hit) return c.put(u, hit); }
    const res = await fetch(new Request(u, { cache: "reload" }));
    if (!res.ok) throw new Error(u + " " + res.status);
    return c.put(u, res);
  }))));
});

// La nuova versione resta in attesa finché l'utente non preme "Aggiorna ora" (o l'app viene riaperta)
self.addEventListener("message", (e) => { if (e.data === "skipWaiting") self.skipWaiting(); });

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("sat-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  const heavy = url.pathname.includes("/vendor/") || url.pathname.includes("/models/");
  if (heavy) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      }))
    );
  } else {
    e.respondWith(
      // pagina: URL semplice + no-store (Safari non accetta opzioni su una richiesta di navigazione)
      (req.mode === "navigate" ? fetch(url.href, { cache: "no-store" }) : fetch(req, { cache: "no-cache" })).then((res) => { // sempre verificato col server (niente pagina vecchia dalla cache HTTP)
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      }).catch(() => caches.match(req).then((hit) =>
        hit || (req.mode === "navigate" ? caches.match("./") : Response.error())))
    );
  }
});

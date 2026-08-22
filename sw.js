// NpMC Canteen — service worker
// Only caches this app's own static shell (HTML/manifest/icons) so the app can
// open offline. Everything else (Firebase/Firestore, CDN libraries like jsPDF,
// html2canvas, autoTable) is left to the network untouched, since caching those
// could serve stale data or break Firestore's realtime connections.

const CACHE_NAME = "npmc-canteen-v2";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-192.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n)))
    ).then(() => self.clients.claim())
  );
});

// Reads-cost fix: index.html/navigations were previously served cache-first ("cached || network"),
// so every visit showed the version from one load ago — deploying a Firestore-read fix didn't take
// effect for a user until their *second* load after the deploy, which is exactly the kind of lag
// that let old, unoptimized JS keep running (and racking up reads) well after a fix went live.
// The HTML/JS shell now goes network-first (always fetch the latest when online; fall back to
// cache only when offline), so a deploy takes effect on the very next load. Static assets that
// rarely change (icons, manifest) stay cache-first for fast offline-friendly loads.
const NETWORK_FIRST = new Set(["./", "./index.html"]);

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // only handle same-origin GET requests for the app shell; let Firebase/CDN/API
  // calls go straight to the network so live data and auth stay correct
  if (req.method !== "GET" || url.origin !== self.location.origin) return;

  const path = "." + url.pathname.replace(/\/index\.html$/, "/").replace(new URL("./", self.location).pathname, "/");
  const isAppShellDoc = req.mode === "navigate" || NETWORK_FIRST.has(path) || url.pathname.endsWith("/index.html");

  if (isAppShellDoc) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return res;
        })
        .catch(() => caches.match(req)) // offline: fall back to whatever was last cached
    );
    return;
  }

  // static assets (icons, manifest): cache-first, network as backup/refresh
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return res;
        })
        .catch(() => cached); // offline: fall back to cache
      return cached || network;
    })
  );
});

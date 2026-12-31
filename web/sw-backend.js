// The page installs sqlite-runtime.js directly for first load and file URLs.
if (typeof ServiceWorkerGlobalScope !== "undefined" && self instanceof ServiceWorkerGlobalScope) {
  importScripts("./sqlite-runtime.js");
  self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
  self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
  self.addEventListener("fetch", event => {
    const url = new URL(event.request.url);
    if (url.origin === self.location.origin && url.pathname.startsWith("/api/db/")) {
      event.respondWith(self.IosCanvasLocalBackend.respond(event.request));
    }
  });
}

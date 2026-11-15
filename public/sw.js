// Makes the page installable. It doesn't cache anything: every request goes to the network as usual,
// so the site is never stale and nothing can be served from an old copy.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});

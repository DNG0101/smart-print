const cacheName = "smart-print-shell-v2";
const shell = [
  "./",
  "./app.js",
  "./pricing.js",
  "./transfer.js",
  "./storage.js",
  "./files.js",
  "./icon.svg",
  "./app.webmanifest",
  "./pdf.min.mjs",
  "./pdf.worker.min.mjs",
  "./layout.js",
  "/auth/style.css",
];
self.addEventListener("install", (event) =>
  event.waitUntil(caches.open(cacheName).then((c) => c.addAll(shell))),
);
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.delete("smart-print-shell-v1"));
});
self.addEventListener("fetch", (event) => {
  const r = event.request,
    url = new URL(r.url);
  if (
    r.method !== "GET" ||
    !shell.some(
      (s) =>
        new URL(s, self.location).origin === url.origin &&
        new URL(s, self.location).pathname === url.pathname,
    )
  )
    return;
  event.respondWith(
    fetch(r).catch(() => caches.match(r, { ignoreSearch: true })),
  );
});

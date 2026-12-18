const cacheName = "smart-print-shell-v1";
const shell = [
  "./",
  "./app.js",
  "./pricing.js",
  "./transfer.js",
  "./storage.js",
  "./files.js",
  "./icon.svg",
  "/auth/style.css",
];
self.addEventListener("install", (event) =>
  event.waitUntil(caches.open(cacheName).then((c) => c.addAll(shell))),
);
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

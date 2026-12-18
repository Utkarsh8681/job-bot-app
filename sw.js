// Service worker: keeps the app shell for offline start, shows push notifications and opens the
// page a notification points to. Never caches GitHub API calls (they carry the token and your data).
const SHELL = "jobbot-v2.3.1";
const KEEP = ["jobbot-outbox", "jobbot-share"]; // posts not yet sent: never cleared by an update
const FILES = ["./", "index.html", "app.js", "style.css", "manifest.webmanifest", "icon-192.png", "icon-512.png", "badge-96.png"];

self.addEventListener("install", e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== SHELL && !KEEP.includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())));

// Network first, so a new app version shows up at once; the cache is only for offline starts.
// vendor/ files carry their version in the path and never change, so they come from the cache once fetched.
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method === "POST" && url.origin === self.location.origin && url.pathname.endsWith("/share-target")) {
    e.respondWith(takeShare(e.request));
    return;
  }
  if (url.origin !== self.location.origin || e.request.method !== "GET") return;
  if (url.pathname.includes("/vendor/")) {
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(SHELL).then(c => c.put(e.request, copy)); }
      return r;
    })));
    return;
  }
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(SHELL).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match("index.html"))));
});

// Share -> Job Bot from another app (manifest share_target): keep what was shared until the page
// sends it to GitHub, then open the Posts page. Nothing here reads or runs the shared content.
async function takeShare(request) {
  try {
    const form = await request.formData();
    const cache = await caches.open("jobbot-share");
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const meta = { at: new Date().toISOString(), files: [],
      title: String(form.get("title") || "").slice(0, 500), text: String(form.get("text") || "").slice(0, 20000), url: String(form.get("url") || "").slice(0, 2000) };
    for (const file of form.getAll("images").slice(0, 10)) {
      if (!(file instanceof File) || !/^image\//.test(file.type) || file.size > 15e6) continue;
      const key = new URL(`share/${stamp}-${meta.files.length}`, self.registration.scope).href;
      await cache.put(key, new Response(file, { headers: { "Content-Type": file.type } }));
      meta.files.push(key);
    }
    if (meta.title || meta.text || meta.url || meta.files.length) {
      await cache.put(new URL(`share/${stamp}.json`, self.registration.scope).href, new Response(JSON.stringify(meta), { headers: { "Content-Type": "application/json" } }));
    }
  } catch { /* nothing usable was shared */ }
  return Response.redirect(new URL("./#posts", self.registration.scope).href, 303);
}

self.addEventListener("push", e => {
  let data = { title: "Job Bot", body: "New jobs are ready.", url: "./#new" };
  try { data = { ...data, ...e.data.json() }; } catch { /* plain push */ }
  const hash = /#(new|maybe|later|applied|more|job\/[\w.:-]+)$/.exec(String(data.url || ""));
  e.waitUntil(self.registration.showNotification(String(data.title).slice(0, 80), {
    body: String(data.body).slice(0, 240), icon: "icon-192.png", badge: "badge-96.png", tag: "jobbot", renotify: true,
    data: { hash: hash ? hash[0] : "#new" },
  }));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const hash = e.notification.data?.hash || "#new";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    for (const c of list) {
      if ("focus" in c) { c.postMessage({ open: hash }); return c.focus(); }
    }
    return self.clients.openWindow(new URL(hash, self.registration.scope).href);
  }));
});

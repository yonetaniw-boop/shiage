// sw.js — スマホでアプリとして動かすための裏方（サービスワーカー）
// ・アプリのファイルを保存しておき、電波が弱くても開けるようにする
// ・ギャラリーの「共有」からこのアプリに写真を送れるようにする
const APP = "shiage-app-v8";
const LIB = "shiage-lib-v1";
const FILES = ["./", "index.html", "style.css", "app.js", "grade.js", "segment.js", "subject.js", "util.js", "styles.js", "lens.js", "manifest.json", "icon-192.png", "icon-512.png", "demo-before.jpg", "demo-after.jpg"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(APP).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith("shiage-app-") && k !== APP).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);

  // ギャラリーから共有された写真：いったん保存して、アプリを開き直す
  if (e.request.method === "POST" && url.pathname.endsWith("/share")) {
    e.respondWith((async () => {
      const form = await e.request.formData();
      const file = form.get("photo");
      if (file) {
        const c = await caches.open("shiage-shared");
        await c.put("shared-photo", new Response(file, { headers: { "Content-Type": file.type || "image/jpeg" } }));
      }
      return Response.redirect("./?shared=1", 303);
    })());
    return;
  }
  if (e.request.method !== "GET") return;

  // AI の部品（jsdelivr）：一度取ったら保存分を使う（バージョン付きの URL なので中身は変わらない）
  if (url.hostname === "cdn.jsdelivr.net") {
    e.respondWith(caches.open(LIB).then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; })));
    return;
  }

  // アプリのファイル：新しい版があればそれを使い、電波がなければ保存分を使う
  if (url.origin === self.location.origin) {
    e.respondWith(fetch(e.request).then(r => {
      if (r.ok) caches.open(APP).then(c => c.put(e.request, r.clone()));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true })));
  }
});

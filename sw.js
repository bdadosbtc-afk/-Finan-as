// Guarda os arquivos do app para abrir rápido e funcionar sem internet.
// Os dados ficam no cache do Firestore, não aqui.
const CACHE = 'financas-v47';
const CORE = ['./', 'index.html', 'js/app.js', 'js/calc.js', 'js/pdf.js', 'js/ask.js', 'js/ocr.js', 'manifest.webmanifest',
  'vendor/firebase/firebase-app.js', 'vendor/firebase/firebase-auth.js', 'vendor/firebase/firebase-firestore.js',
  'icons/icon-192.png'];
// cache: 'reload' = baixa do servidor de verdade, sem pegar cópia velha guardada pelo navegador
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('message', e => { if (e.data === 'version') e.source.postMessage({ version: CACHE }); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});

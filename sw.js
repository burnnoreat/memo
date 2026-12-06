/* 只缓存应用界面；备忘数据和文件走 GitHub 接口，不经过这里。
 * 页面、脚本、样式每次先取网络上的最新版，断网、超时或网关报错才退回缓存里的那一份；图标直接用缓存。 */
const CACHE = 'memo-shell-v5';
const SCOPE = new URL(self.registration.scope).pathname;
const SHELL = ['index.html', 'app.js', 'style.css', 'config.js', 'qrcode.min.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'icon.svg'];
const FRESH = ['index.html', 'app.js', 'style.css', 'config.js', 'qrcode.min.js', 'manifest.webmanifest'];
/* 有的托管/网关会把取回来的内容标成「附件下载」（内容本身是对的）。
 * 原样交给页面就变成下载而不是打开，所以只留文件类型，重新包一份；状态码照原样带着，错误页不会被洗成正常页 */
async function unpack(res) {
  if (!res.headers.has('content-disposition')) return res;
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: { 'Content-Type': res.headers.get('content-type') || 'text/plain', 'Cache-Control': 'no-cache' } });
}
async function cacheFirst(req, key) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(key);
  if (cached) return cached;
  const res = await unpack(await fetch(req));
  if (res.ok) cache.put(key, res.clone()).catch(() => {});
  return res;
}
/* 网络优先：3 秒没回音、断网或网关报错，就用缓存里那份顶着 */
async function networkFirst(req, key) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(key);
  const net = fetch(new Request(req.url, { cache: 'no-cache' })).then(async res => {
    res = await unpack(res);
    /* 首页拿回来的必须真是网页，别的（网关错误页之类）不当首页用 */
    const usable = res.ok && (key !== 'index.html' || /text\/html/i.test(res.headers.get('content-type') || ''));
    if (usable) cache.put(key, res.clone()).catch(() => {});
    return usable || !cached ? res : cached;
  });
  if (!cached) return net;
  const late = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000));
  return Promise.race([net, late]).catch(() => cached);
}
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    /* 逐项预缓存：某一张取不到也不耽误新版本装上 */
    await Promise.all(SHELL.map(async path => {
      try {
        const res = await unpack(await fetch(new Request(SCOPE + path, { cache: 'reload' })));
        if (res.ok) await cache.put(path, res);
      } catch (e) {}
    }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (/^memo-shell-/.test(key) && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(SCOPE)) return;
  let key = url.pathname.slice(SCOPE.length);
  const entry = req.mode === 'navigate' && (key === '' || key === 'index.html');
  if (entry) key = 'index.html';
  const fresh = FRESH.includes(key);
  /* 带版本号的脚本样式要接；其余带查询串的地址不碰，version.json 始终走网络 */
  if (!entry && (!SHELL.includes(key) || (url.search && !fresh))) return;
  /* 缓存里的也再过一遍手：万一存进了带下载标记的，交出去之前照样还原 */
  event.respondWith((fresh ? networkFirst(req, key) : cacheFirst(req, key)).then(unpack));
});

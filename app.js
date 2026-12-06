'use strict';
/* 备忘 · 前端逻辑 */

/* ---------- 小工具 ---------- */
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const pad = n => String(n).padStart(2, '0');

function fmtSize(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
  return (n / 1073741824).toFixed(2) + ' GB';
}

let toastTimer;
function toast(msg) {
  let el = $('#toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

/* ---------- 日期 ---------- */
const WD = ['日', '一', '二', '三', '四', '五', '六'];
const WDM = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7 };
function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function parseYmd(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3]);
}
function mondayOf(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

/* 从一句话里认日期和时刻 */
function parseDueText(text) {
  const line = String(text || '').trim().split('\n')[0].slice(0, 60);
  if (!line) return null;
  const now = new Date();
  let date = null, time = null, m;
  if ((m = line.match(/(\d{1,2})[:：](\d{2})/))) time = pad(m[1]) + ':' + m[2];
  else if ((m = line.match(/(凌晨|早上|上午|中午|下午|晚上)?\s*(\d{1,2})点(半)?/))) {
    let h = +m[2];
    if ((m[1] === '下午' || m[1] === '晚上') && h < 12) h += 12;
    time = pad(Math.min(h, 23)) + ':' + (m[3] ? '30' : '00');
  }
  if ((m = line.match(/大后天|后天|明天|今天/))) {
    const off = { '今天': 0, '明天': 1, '后天': 2, '大后天': 3 }[m[0]];
    date = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + off));
  } else if ((m = line.match(/(下)?(?:周|星期|礼拜)([一二三四五六日天])/))) {
    const mon = mondayOf(now);
    const target = new Date(mon);
    target.setDate(mon.getDate() + (WDM[m[2]] - 1) + (m[1] ? 7 : 0));
    if (!m[1] && target < new Date(now.getFullYear(), now.getMonth(), now.getDate())) target.setDate(target.getDate() + 7);
    date = ymd(target);
  } else if ((m = line.match(/(\d{4})[年\-\/.](\d{1,2})[月\-\/.](\d{1,2})日?/))) {
    date = ymd(new Date(+m[1], +m[2] - 1, +m[3]));
  } else if ((m = line.match(/(\d{1,2})[月\/](\d{1,2})日?号?/))) {
    let d = new Date(now.getFullYear(), +m[1] - 1, +m[2]);
    if (d < new Date(now.getFullYear(), now.getMonth(), now.getDate())) d = new Date(now.getFullYear() + 1, +m[1] - 1, +m[2]);
    date = ymd(d);
  }
  if (!date && !time) return null;
  return { date, time };
}

function genTitle(text) {
  let t = String(text || '').trim().split('\n')[0].replace(/^[\s#>*\-•·]+/, '').trim();
  if (!t) return '';
  const cut = t.search(/[，。；！？,.;!?：:]/);
  if (cut > 0) t = t.slice(0, cut);
  if (t.length > 12) t = t.slice(0, 12);
  return t;
}

/* ---------- 全局状态 ---------- */
let S = null;
const ui = {
  tab: localStorage.getItem('memo_tab') || '',
  sort: localStorage.getItem('memo_sort') || 'manual',
  expanded: new Set(),
  addOpen: new Set(),
  editingBlock: null,
  historySel: new Set(),
  dragId: null,
  seen: new Set(),
  lastQuick: null,
  quickBusy: null,
  composeEl: null,
  renderPending: false
};
let shown = new Set(JSON.parse(localStorage.getItem('memo_shown') || '[]'));
function saveShown() { localStorage.setItem('memo_shown', JSON.stringify(Array.from(shown).slice(-800))); }

/* ---------- GitHub 数据层 ---------- */
/* 数据和文件都存在自己的私有仓库里：state.json 一次提交就是一次保存，文件放 files/ 下。
 * 两台设备同时改：提交时带上读到的版本（sha），对不上就拉最新的重做一遍 */
const CFG = window.MEMO_CONFIG;
const GH_API = 'https://api.github.com';
let ghToken = localStorage.getItem('memo_gh_token') || '';
let stateSha = '', stateEtag = '';
const nowIso = () => new Date().toISOString();
const repoPath = () => '/repos/' + CFG.owner + '/' + CFG.repo;
const statePath = () => repoPath() + '/contents/' + CFG.file;
const contentsPath = p => repoPath() + '/contents/' + p;
const siteAddress = () => location.origin + location.pathname.replace(/index\.html$/, '');

function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return btoa(s);
}
function b64ToBytes(b64) {
  const s = atob(String(b64).replace(/\s/g, ''));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
async function ghFetch(path, opts) {
  opts = opts || {};
  const headers = Object.assign({
    'Authorization': 'Bearer ' + ghToken,
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  }, opts.headers);
  let body = opts.body;
  if (body && typeof body !== 'string') { headers['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
  return fetch(GH_API + path, Object.assign({}, opts, { headers, body }));
}
function needAuth(msg) {
  S = null; stateSha = ''; stateEtag = '';
  showConnection(msg || '输入 GitHub 令牌打开备忘。', true);
}
function defaultState() {
  return { version: 1, settings: { leadMinutes: 1440, dateOnlyRemindTime: '09:00', urgentMinutes: 150, repeatDays: 2 }, categories: [], memos: [], files: {} };
}

/* ---------- 数据操作（和原服务端同一套规则：改在本地副本上，整份提交） ---------- */
function nextOrder(state, catId) {
  let max = 0;
  for (const m of state.memos) if (m.categoryId === catId && typeof m.order === 'number' && m.order > max) max = m.order;
  return max + 1;
}
function resequence(state, catId) {
  const list = state.memos.filter(m => m.categoryId === catId).sort((a, b) => (a.order || 0) - (b.order || 0));
  list.forEach((m, i) => { m.order = i + 1; });
}
function orphanFiles(state) {
  const used = new Set();
  for (const m of state.memos) for (const b of m.blocks || []) if (b.type === 'file' && b.fileId) used.add(b.fileId);
  const out = [];
  for (const fid of Object.keys(state.files)) {
    if (used.has(fid)) continue;
    const f = state.files[fid];
    /* 刚上传的文件可能还没挂到条目上（另一台设备正在存），缓一分钟再清 */
    if (f && f.createdAt && Date.now() - Date.parse(f.createdAt) < 60000) continue;
    out.push(f);
    delete state.files[fid];
  }
  return out;
}
/* 文件本体在状态提交落地之后才删；删不成下次清理再补，不会出现「条目还在、文件没了」 */
async function deleteFileBodies(list) {
  for (const f of list) {
    if (!f || !f.path || !f.sha) continue;
    try { await ghFetch(contentsPath(f.path), { method: 'DELETE', body: { message: '清理文件 ' + (f.name || f.id), sha: f.sha, branch: CFG.branch } }); } catch (e) {}
  }
}
async function applyOp(state, op, p) {
  p = p || {};
  switch (op) {
    case 'addMemo': {
      let catId = p.categoryId;
      if (catId !== '__plans' && (!catId || !state.categories.some(c => c.id === catId))) {
        catId = state.categories[0] ? state.categories[0].id : (state.categories.push({ id: uid(), name: '备忘', createdAt: nowIso() }), state.categories[0].id);
      }
      const m = {
        id: uid(), categoryId: catId, title: String(p.title || '').trim() || '记一条', titleEdited: !!p.titleEdited,
        blocks: Array.isArray(p.blocks) ? p.blocks.slice(0, 200) : [], due: p.due || null, dueTime: p.dueTime || null,
        completed: false, completedAt: null, repeatDays: p.repeatDays == null ? null : Math.max(1, Number(p.repeatDays) || 2),
        createdAt: nowIso(), order: nextOrder(state, catId)
      };
      state.memos.push(m);
      return { memo: m };
    }
    case 'updateMemo': {
      const m = state.memos.find(x => x.id === p.id);
      if (!m) return { error: '没有这条' };
      const patch = p.patch || {};
      if ('title' in patch) { const t = String(patch.title).trim(); if (t) m.title = t; }
      if ('titleEdited' in patch) m.titleEdited = !!patch.titleEdited;
      if ('blocks' in patch && Array.isArray(patch.blocks)) m.blocks = patch.blocks.slice(0, 200);
      if ('due' in patch) m.due = patch.due || null;
      if ('dueTime' in patch) m.dueTime = patch.dueTime || null;
      if ('repeatDays' in patch) m.repeatDays = patch.repeatDays == null ? null : Math.max(1, Number(patch.repeatDays) || 2);
      if ('categoryId' in patch && (patch.categoryId === '__plans' || state.categories.some(c => c.id === patch.categoryId))) {
        if (patch.categoryId !== m.categoryId) { const from = m.categoryId; m.categoryId = patch.categoryId; m.order = nextOrder(state, m.categoryId); resequence(state, from); }
      }
      return { memo: m };
    }
    case 'completeMemo': {
      const m = state.memos.find(x => x.id === p.id);
      if (!m) return { error: '没有这条' };
      m.completed = true; m.completedAt = nowIso();
      return { memo: m };
    }
    case 'deleteMemos': {
      const ids = new Set(Array.isArray(p.ids) ? p.ids : []);
      state.memos = state.memos.filter(m => !ids.has(m.id));
      return { removed: ids.size, gc: orphanFiles(state) };
    }
    case 'reorder': {
      const ids = Array.isArray(p.ids) ? p.ids : [];
      let ord = 1;
      for (const id of ids) { const m = state.memos.find(x => x.id === id); if (m && m.categoryId === p.categoryId) m.order = ord++; }
      return {};
    }
    case 'addCategory': {
      const name = String(p.name || '').trim().slice(0, 20);
      if (!name) return { error: '名字空着' };
      const c = { id: uid(), name, createdAt: nowIso() };
      state.categories.push(c);
      return { category: c };
    }
    case 'renameCategory': {
      const c = state.categories.find(x => x.id === p.id);
      if (!c) return { error: '没有这个类别' };
      const name = String(p.name || '').trim().slice(0, 20);
      if (name) c.name = name;
      return { category: c };
    }
    case 'deleteCategory': {
      if (state.memos.some(m => m.categoryId === p.id)) return { error: '里面还有条目' };
      if (state.categories.length <= 1) return { error: '至少留一个' };
      state.categories = state.categories.filter(c => c.id !== p.id);
      return {};
    }
    case 'moveMemo': {
      const m = state.memos.find(x => x.id === p.id);
      if (!m) return { error: '没有这条' };
      const to = p.categoryId;
      if (to !== '__plans' && !state.categories.some(c => c.id === to)) return { error: '没有这个类别' };
      const from = m.categoryId;
      m.categoryId = to;
      const list = state.memos.filter(x => x.categoryId === to && x.id !== m.id).sort((a, b) => (a.order || 0) - (b.order || 0));
      const idx = Math.max(0, Math.min(list.length, Number(p.index) || 0));
      list.splice(idx, 0, m);
      list.forEach((x, i) => { x.order = i + 1; });
      if (from !== to) resequence(state, from);
      return { memo: m };
    }
    case 'updateSettings': {
      const st = state.settings;
      const patch = p.patch || {};
      if ('leadMinutes' in patch) st.leadMinutes = Math.max(0, Number(patch.leadMinutes) || 0);
      if ('dateOnlyRemindTime' in patch && /^\d{1,2}:\d{2}$/.test(String(patch.dateOnlyRemindTime || ''))) st.dateOnlyRemindTime = pad(Math.min(23, parseInt(patch.dateOnlyRemindTime, 10) || 0)) + ':' + pad(Math.min(59, parseInt(String(patch.dateOnlyRemindTime).split(':')[1], 10) || 0));
      if ('urgentMinutes' in patch) st.urgentMinutes = Math.max(5, Number(patch.urgentMinutes) || 150);
      if ('repeatDays' in patch) st.repeatDays = Math.max(1, Number(patch.repeatDays) || 2);
      return { settings: st };
    }
    case 'addFile': {
      const f = p.file;
      if (!f || !f.id || !f.sha) return { error: '文件信息不全' };
      state.files[f.id] = f;
      return { file: f };
    }
    default: return { error: '未知操作' };
  }
}

/* ---------- 读写 ---------- */
/* 手头还有没做完的请求（存一条、传文件）时，刷新页面会把事情丢一半，所以记一笔 */
let pending = 0;
async function api(op, payload) {
  pending++;
  try { return await applyAndCommit(op, payload || {}); } finally { pending--; }
}
async function fetchLatest() {
  const r = await ghFetch(statePath() + '?ref=' + encodeURIComponent(CFG.branch), { cache: 'no-store' });
  if (r.status === 401) { needAuth('令牌不对或过期了，重新输入一个。'); throw { code: 'auth' }; }
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  const text = await stateText(j);
  stateSha = j.sha || '';
  stateEtag = r.headers.get('etag') || '';
  S = JSON.parse(text);
}
/* contents 接口对超过 1MB 的文件不再给内容（content 为空），改走 blobs 接口取 */
async function stateText(j) {
  if (j.content && j.encoding !== 'none') return new TextDecoder().decode(b64ToBytes(j.content));
  if (j.sha) {
    const b = await ghFetch(repoPath() + '/git/blobs/' + j.sha);
    if (b.ok) { const bj = await b.json(); if (bj.content) return new TextDecoder().decode(b64ToBytes(bj.content)); }
  }
  throw new Error('状态尚未就绪');
}
async function commitState(next, message, baseSha) {
  const body = { message, content: bytesToB64(new TextEncoder().encode(JSON.stringify(next))), branch: CFG.branch };
  if (baseSha) body.sha = baseSha;
  const r = await ghFetch(statePath(), { method: 'PUT', body });
  if (r.status === 401) { needAuth('令牌不对或过期了，重新输入一个。'); throw { code: 'auth' }; }
  if (r.status === 409 || r.status === 422) return 'conflict';
  if (r.status === 404) { needAuth('令牌访问不到数据仓库，检查它有没有 ' + CFG.repo + ' 的读写权限。'); throw { code: 'auth' }; }
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.message || ('HTTP ' + r.status)); }
  const j = await r.json();
  stateSha = (j.content && j.content.sha) || '';
  stateEtag = '';
  return 'ok';
}
async function applyAndCommit(op, payload) {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (!S) {
      if (!ghToken) { needAuth(); return null; }
      try { await fetchLatest(); render(); } catch (e) { return null; }
    }
    /* 克隆时就把底版固定：提交校验的 sha 和版本号都来自这一份。
     * 不然克隆之后别处（轮询、另一笔提交）推进了全局状态，会拿旧内容配新 sha 覆盖别人 */
    const baseSha = stateSha, baseVer = S.version || 0;
    const next = JSON.parse(JSON.stringify(S));
    const r = await applyOp(next, op, payload);
    if (r.error) { toast(r.error); return null; }
    next.version = baseVer + 1;
    try {
      const res = await commitState(next, '备忘 ' + op, baseSha);
      /* 别的设备刚提交过：拉最新的，把这次操作重做一遍 */
      if (res === 'conflict') { await fetchLatest(); render(); continue; }
      S = next; render();
      /* 提交落地了才删文件本体 */
      if (r.gc && r.gc.length) deleteFileBodies(r.gc);
      const out = Object.assign({ ok: true, version: S.version, state: S }, r);
      delete out.gc;
      return out;
    } catch (e) {
      if (e && e.code === 'auth') return null;
      if (attempt < 4) { showConnection('正在连接备忘录…'); await new Promise(r2 => setTimeout(r2, 800 * 2 ** attempt)); continue; }
      showConnection('暂时连不上，稍后自动重试');
      setTimeout(loadState, 3000);
      toast('没连上');
      return null;
    }
  }
  toast('别的设备正在改，稍后再试');
  return null;
}
let loading = false, retryTimer, failures = 0;
function showConnection(message, needsKey = false) {
  $('#connection').hidden = !message;
  $('#connectionText').textContent = message;
  $('#unlock').hidden = !needsKey;
  $('#reconnect').hidden = needsKey || !message;
  for (const id of ['#main', '#tabs', '.topbtns']) $(id).style.display = S && !needsKey ? '' : 'none';
}
$('#unlock').onsubmit = async event => {
  event.preventDefault();
  const code = $('#accessCode').value.trim();
  if (!code) return;
  const prev = ghToken;
  ghToken = code;
  let r = null;
  try { r = await ghFetch(repoPath()); } catch (e) {}
  if (r && r.ok) {
    localStorage.setItem('memo_gh_token', code);
    $('#accessCode').value = '';
    stateSha = ''; stateEtag = ''; S = null;
    showConnection('正在连接备忘录…');
    loadState();
  } else {
    ghToken = prev;
    showConnection(r && (r.status === 401 || r.status === 404) ? '这个令牌访问不到数据仓库，检查它有没有 ' + CFG.repo + ' 的读写权限。' : '暂时连不上 GitHub，稍后再试。', true);
  }
};
$('#reconnect').onclick = () => loadState();
async function loadState() {
  if (loading) return;
  if (!ghToken) { S = null; return showConnection('输入 GitHub 令牌打开备忘。', true); }
  loading = true;
  clearTimeout(retryTimer);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const headers = {};
    if (stateEtag) headers['If-None-Match'] = stateEtag;
    const r = await ghFetch(statePath() + '?ref=' + encodeURIComponent(CFG.branch), { headers, signal: controller.signal, cache: 'no-store' });
    if (r.status === 304) {
      /* 手里还没有数据却拿到 304：清掉标记，下一轮强制全量拉 */
      if (!S) stateEtag = '';
      failures = 0; showConnection(''); return;
    }
    if (r.status === 401) return needAuth('令牌不对或过期了，重新输入一个。');
    if (r.status === 404) {
      /* 文件还没有：先确认仓库本身进得去（私有仓库没权限时也是 404） */
      const rr = await ghFetch(repoPath(), { signal: controller.signal });
      if (rr.status === 401 || rr.status === 404) return needAuth('令牌访问不到数据仓库，检查它有没有 ' + CFG.repo + ' 的读写权限。');
      if (!rr.ok) throw new Error('连接中断');
      S = defaultState(); stateSha = ''; stateEtag = '';
      failures = 0; showConnection(''); render();
      return;
    }
    if (!r.ok) throw new Error('连接中断');
    const j = await r.json();
    const next = JSON.parse(await stateText(j));
    if (!Array.isArray(next.memos) || !Array.isArray(next.categories)) throw new Error('状态尚未就绪');
    /* 解析校验都过了才记 etag；有操作在途就不动当前状态，免得把刚存的顶掉，下一轮再拉 */
    if (pending) { failures = 0; showConnection(''); return; }
    if (!S || next.version > S.version) {
      stateSha = j.sha || '';
      stateEtag = r.headers.get('etag') || '';
      S = next; render();
    } else {
      stateEtag = r.headers.get('etag') || '';
    }
    failures = 0;
    showConnection('');
  } catch (e) {
    if (e && e.code === 'auth') return;
    showConnection(navigator.onLine === false ? '网络已断开，恢复后会重新连接。' : '暂时连不上，正在重试…');
    retryTimer = setTimeout(loadState, Math.min(30000, 1500 * 2 ** Math.min(failures++, 5)));
  } finally { clearTimeout(timer); loading = false; }
}
showConnection('正在连接备忘录…');

/* ---------- 提醒 ---------- */
function dueTs(m) {
  const d = parseYmd(m.due);
  if (!d) return NaN;
  const t = String(m.dueTime || (S && S.settings && S.settings.dateOnlyRemindTime) || '09:00').split(':');
  d.setHours(+t[0] || 0, +t[1] || 0, 0, 0);
  return d.getTime();
}
function dueLabel(m) {
  const d = parseYmd(m.due);
  if (!d) return '';
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 周' + WD[d.getDay()] + (m.dueTime ? ' ' + m.dueTime : '');
}
/* 三段节奏：提前期按「再次提醒间隔」，截止前 24 小时改催，过期后回到间隔 */
function slotsFor(m, now) {
  const due = dueTs(m);
  if (isNaN(due)) return [];
  const st = S.settings || {};
  const lead = (st.leadMinutes == null ? 1440 : st.leadMinutes) * 60000;
  const t0 = due - lead;
  const uStart = due - 86400000;
  const uStep = Math.max(5, st.urgentMinutes == null ? 150 : st.urgentMinutes) * 60000;
  const rep = Math.max(1, m.repeatDays == null ? (st.repeatDays == null ? 2 : st.repeatDays) : m.repeatDays) * 86400000;
  const out = [];
  if (t0 < uStart) {
    let k = 0;
    for (let ts = t0; ts < uStart && k < 500; ts += rep, k++) out.push({ id: m.id + '|r' + k, ts });
  }
  let j = 0;
  for (let ts = uStart; ts <= now && ts <= due && j < 1000; ts += uStep, j++) out.push({ id: m.id + '|u' + j, ts });
  let o = 0;
  for (let ts = due + rep; ts <= now && o < 500; ts += rep, o++) out.push({ id: m.id + '|o' + o, ts });
  return out;
}
function tick() {
  if (!S) return;
  const now = Date.now();
  let fired = 0;
  for (const m of S.memos) {
    if (m.completed || !m.due) continue;
    const arr = slotsFor(m, now).filter(x => x.ts <= now);
    if (!arr.length) continue;
    arr.sort((a, b) => a.ts - b.ts);
    const latest = arr[arr.length - 1];
    if (shown.has(latest.id)) continue;
    arr.forEach(x => shown.add(x.id));
    fire(m);
    if (++fired >= 3) break;
  }
  saveShown();
  updateBadge(now);
}
function fire(m) {
  const label = dueLabel(m);
  const urgent = Date.now() >= dueTs(m) - 86400000 && Date.now() <= dueTs(m);
  const head = (urgent ? '快到截止 · ' : '提醒 · ') + m.title;
  if (window.Notification && Notification.permission === 'granted') {
    try {
      const n = new Notification(head, { body: label, tag: m.id });
      n.onclick = () => { window.focus(); n.close(); gotoMemo(m.id); };
    } catch (e) { /* 部分环境禁用 */ }
  }
  addBanner(head, label, m.id);
}
function addBanner(head, label, memoId) {
  const box = $('#banners');
  if (!box) return;
  while (box.children.length >= 3) box.firstChild.remove();
  const el = document.createElement('div');
  el.className = 'banner';
  el.innerHTML = '<div class="bmain"><div class="bhead">' + esc(head) + '</div><div class="bsub">' + esc(label) + '</div></div><button class="bok" title="知道了">✕</button>';
  el.querySelector('.bok').onclick = ev => { ev.stopPropagation(); el.remove(); };
  el.onclick = () => { el.remove(); gotoMemo(memoId); };
  box.appendChild(el);
}
function updateBadge(now) {
  const n = S.memos.filter(m => !m.completed && m.due && now >= dueTs(m) - 86400000).length;
  document.title = (n ? '(' + n + ') ' : '') + '备忘';
}
function gotoMemo(id) {
  const m = S.memos.find(x => x.id === id);
  if (!m) return;
  ui.tab = m.categoryId === '__plans' ? 'plans' : 'cat:' + m.categoryId;
  localStorage.setItem('memo_tab', ui.tab);
  render();
  flashCard(id, 'center');
}
function flashCard(id, block) {
  const el = $('.card[data-id="' + id + '"]');
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: block || 'nearest' });
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1500);
}

/* ---------- 渲染 ---------- */
function resolveTab() {
  if (ui.tab && ui.tab.startsWith('cat:') && S.categories.some(c => c.id === ui.tab.slice(4))) return ui.tab;
  if (ui.tab === 'plans') return 'plans';
  return S.categories.length ? 'cat:' + S.categories[0].id : 'plans';
}
/* 重绘会把编辑框整个换掉：先记下草稿、光标和滚动位置，画完原样放回，别处同步触发的刷新不丢字 */
function captureEditDraft() {
  const ta = $('textarea[data-role=blockedit]');
  const ed = ui.editingBlock;
  if (!ta || !ed || ta.dataset.mid !== ed.memoId || ta.dataset.bid !== ed.blockId) return false;
  ed.draft = ta.value;
  ed.sel = [ta.selectionStart, ta.selectionEnd, ta.selectionDirection];
  ed.top = ta.scrollTop;
  return true;
}
function render() {
  if (!S) return;
  /* 输入法正在组字时换输入框会把字打断，等这一段组完再画 */
  if (ui.composeEl && ui.composeEl.isConnected && document.activeElement === ui.composeEl) { ui.renderPending = true; return; }
  ui.renderPending = false;
  const resume = captureEditDraft();
  const sy = resume ? window.scrollY : 0;
  const active = document.activeElement;
  const held = active && active.matches && active.matches('#list .card') ? active.dataset.id : null;
  ui.tab = resolveTab();
  renderTabs();
  renderList(resume);
  if (resume) window.scrollTo(window.scrollX, sy);
  /* 点住的卡片重绘后接着持有焦点，等着粘贴 */
  if (held) {
    const el = $('.card[data-id="' + held + '"]');
    if (el) el.focus({ preventScroll: true });
  }
  updateBadge(Date.now());
}
function renderTabs() {
  const nav = $('#tabs');
  const cur = ui.tab;
  let html = S.categories.map(c =>
    '<button class="tab' + (cur === 'cat:' + c.id ? ' on' : '') + '" data-action="tab" data-key="cat:' + esc(c.id) + '">' + esc(c.name) + '</button>'
  ).join('');
  html += '<button class="tab' + (cur === 'plans' ? ' on' : '') + '" data-action="tab" data-key="plans">未来的计划</button>';
  html += '<button class="tab add" data-action="addCat" title="加个类别">＋</button>';
  nav.innerHTML = html;
}
function sortMemos(list) {
  if (ui.sort === 'due') {
    return list.sort((a, b) => {
      const ad = a.due ? dueTs(a) : Infinity;
      const bd = b.due ? dueTs(b) : Infinity;
      if (ad !== bd) return ad - bd;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });
  }
  if (ui.sort === 'created') return list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return list.sort((a, b) => (a.order || 0) - (b.order || 0));
}
const SORT_LABEL = { manual: '手动排序', due: '按截止时间', created: '按创建时间' };
function renderSortBtn() {
  const b = $('#sortBtn');
  if (b) b.innerHTML = '<span class="sico">⇅</span>' + esc(SORT_LABEL[ui.sort] || '手动排序');
}
function openSortMenu() {
  const opts = [['manual', '手动排序', '自己拖顺序'], ['due', '按截止时间', '越早越靠前，没设的排最后'], ['created', '按创建时间', '新的在前']];
  openModal('<div class="menu">' + opts.map(o => '<button data-sort="' + o[0] + '"><span>' + o[1] + (ui.sort === o[0] ? ' · 现在' : '') + '</span><span class="msub">' + o[2] + '</span></button>').join('') + '</div>');
  $('#modal .menu').onclick = e => {
    const b = e.target.closest('[data-sort]');
    if (!b) return;
    ui.sort = b.dataset.sort;
    localStorage.setItem('memo_sort', ui.sort);
    closeModal();
    render();
  };
}
function renderList(resume) {
  const tab = ui.tab;
  const catId = tab === 'plans' ? '__plans' : tab.slice(4);
  const list = sortMemos(S.memos.filter(m => !m.completed && m.categoryId === catId));
  renderSortBtn();
  const box = $('#list');
  box.innerHTML = list.length ? list.map(cardHtml).join('') : '<div class="empty">' + (tab === 'plans' ? '还没有计划' : '还没有内容') + '</div>';
  $$('#list .card').forEach(el => {
    if (!ui.seen.has(el.dataset.id)) el.classList.add('new');
  });
  ui.seen = new Set(list.map(m => m.id));
  afterRender(resume);
}

function cardHtml(m) {
  const plans = m.categoryId === '__plans';
  const now = Date.now();
  const due = m.due ? dueTs(m) : NaN;
  const near = !isNaN(due) && now >= due - 86400000 && now < due;
  const over = !isNaN(due) && now >= due;
  const dueChip = m.due
    ? '<button class="chip due' + (over ? ' over' : near ? ' near' : '') + '" data-action="due">' + esc(dueLabel(m)) + '</button>'
    : (plans ? '' : '<button class="chip due ghost" data-action="due">截止</button>');
  const blocks = (m.blocks || []).map(b => blockHtml(m, b)).join('');
  const addtools =
    '<button data-action="addText">文字</button><button data-action="addCheck">勾选</button>' +
    '<button data-action="addLink">链接</button><button data-action="addFile">文件</button>' +
    (plans ? '<button data-action="toMemo">转备忘录</button>' : '');
  return '<article class="card" data-id="' + m.id + '" tabindex="-1"' + (ui.sort === 'manual' ? ' draggable="true"' : '') + '>' +
    '<div class="cardhead">' +
    '<button class="check" data-action="complete" title="完成"><svg viewBox="0 0 20 20"><path d="M5 10.5l3.5 3.5L15 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
    '<div class="title" data-action="rename">' + esc(m.title) + '</div>' +
    dueChip +
    '<button class="more" data-action="menu">⋯</button>' +
    '</div>' +
    (blocks ? '<div class="blocks">' + blocks + '</div>' : '') +
    '<div class="cardadd' + (ui.addOpen.has(m.id) ? ' open' : '') + '">' +
    '<button class="plus" data-action="toggleAdd">＋</button>' +
    '<div class="addtools">' + addtools + '</div>' +
    '</div>' +
    '</article>';
}

function fileKind(f) {
  const mime = f.mime || '';
  const name = f.name || '';
  if (/^image\//.test(mime)) return ['图', 'k-img'];
  if (/^audio\//.test(mime)) return ['声', 'k-aud'];
  if (/^video\//.test(mime)) return ['影', 'k-vid'];
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) return ['阅', 'k-pdf'];
  if (/^text\//.test(mime) || /json|xml|javascript|csv|yaml/.test(mime) || /\.(txt|md|json|csv|log|js|ts|py|css|html|xml|yml|yaml)$/i.test(name)) return ['字', 'k-txt'];
  if (/zip|rar|7z|tar|gz/.test(mime) || /\.(zip|rar|7z|tar|gz)$/i.test(name)) return ['包', 'k-zip'];
  return ['件', ''];
}
/* 文件内容要带令牌去 GitHub 取，不能直接当网址写进页面：先占位，画完再填 */
function previewHtml(f) {
  const id = esc(f.id || f.fileId);
  const mime = f.mime || '';
  if (/^image\//.test(mime)) return '<img loading="lazy" data-file="' + id + '" alt="">';
  if (mime === 'application/pdf') return '<iframe data-file="' + id + '" class="pdfframe"></iframe>';
  if (/^audio\//.test(mime)) return '<audio controls data-file="' + id + '"></audio>';
  if (/^video\//.test(mime)) return '<video controls data-file="' + id + '"></video>';
  if (/^(text\/|application\/(json|xml|javascript|x-yaml))/.test(mime)) return '<pre class="tprev" data-role="textprev" data-file="' + id + '">…</pre>';
  return '<div class="fnoprev"><span>' + esc(f.mime || '文件') + '</span><a href="#" data-file="' + id + '" data-download="1">下载查看</a></div>';
}
function blockHtml(m, b) {
  const mid = ' data-mid="' + m.id + '" data-bid="' + b.id + '"';
  const editing = ui.editingBlock && ui.editingBlock.memoId === m.id && ui.editingBlock.blockId === b.id;
  const val = editing && ui.editingBlock.draft != null ? ui.editingBlock.draft : b.text;
  const del = '<button class="bdel" data-action="delBlock"' + mid + ' title="删除这条内容">✕</button>';
  if (b.type === 'text') {
    if (editing)
      return '<div class="bitem"><div class="btext editing"><textarea data-role="blockedit"' + mid + '>' + esc(val) + '</textarea></div></div>';
    return '<div class="bitem"><div class="btext" data-action="editBlock"' + mid + '>' + esc(b.text) + '</div>' + del + '</div>';
  }
  if (b.type === 'check') {
    const box = '<input type="checkbox"' + (b.checked ? ' checked' : '') + mid + '>';
    if (editing)
      return '<div class="bitem"><div class="bcheck' + (b.checked ? ' checked' : '') + '">' + box + '<span class="ckedit"><textarea data-role="blockedit"' + mid + '>' + esc(val) + '</textarea></span></div></div>';
    return '<div class="bitem"><div class="bcheck' + (b.checked ? ' checked' : '') + '">' + box + '<span class="cktext" data-action="editBlock"' + mid + '>' + esc(b.text || '…') + '</span></div>' + del + '</div>';
  }
  if (b.type === 'link') {
    let host = '';
    try { host = new URL(b.url).host; } catch (e) {}
    return '<div class="bitem"><a class="blink" href="' + esc(b.url) + '" target="_blank" rel="noopener"><span class="lhost">' + esc(host) + '</span><span class="lurl">' + esc(b.text || b.url) + '</span></a>' + del + '</div>';
  }
  if (b.type === 'file') {
    const f = (S.files && S.files[b.fileId]) || { name: b.name, size: b.size, mime: b.mime, id: b.fileId };
    const open = ui.expanded.has(b.id);
    const k = fileKind(f);
    const inner = '<div class="bfile" data-action="openFile" data-mid="' + m.id + '" data-bid="' + b.id + '">' +
      '<span class="ficon ' + k[1] + '">' + k[0] + '</span>' +
      '<span class="fname">' + esc(f.name) + '</span><span class="fsize">' + fmtSize(f.size) + '</span>' +
      '<button class="fopen" data-action="toggleFile" data-bid="' + b.id + '">' + (open ? '收起' : '预览') + '</button></div>' +
      (open ? '<div class="fpreview">' + previewHtml(f) + '</div>' : '');
    return '<div class="bitem"><div class="bfilewrap">' + inner + '</div>' + del + '</div>';
  }
  return '';
}
/* 标题没手改过的话，跟着第一个文字块走 */
function autoTitle(m, blocks, patch) {
  if (m.titleEdited) return;
  const ft = blocks.find(x => x.type === 'text');
  const t = ft ? genTitle(ft.text) : '';
  if (t) patch.title = t;
}
function deleteBlock(mid, bid) {
  const m = S.memos.find(x => x.id === mid);
  if (!m) return;
  const blocks = (m.blocks || []).filter(x => x.id !== bid);
  const patch = { blocks };
  autoTitle(m, blocks, patch);
  if (ui.editingBlock && ui.editingBlock.blockId === bid) ui.editingBlock = null;
  ui.expanded.delete(bid);
  api('updateMemo', { id: mid, patch });
}
function afterRender(resume) {
  const ed = ui.editingBlock;
  $$('textarea[data-role=blockedit]').forEach(ta => {
    autosize(ta);
    ta.focus({ preventScroll: !!resume });
    if (resume && ed && ed.sel && ta.dataset.mid === ed.memoId && ta.dataset.bid === ed.blockId) {
      try { ta.setSelectionRange(ed.sel[0], ed.sel[1], ed.sel[2]); } catch (e) {}
      ta.scrollTop = ed.top;
    }
    ta.addEventListener('compositionstart', () => { ui.composeEl = ta; });
    ta.addEventListener('compositionend', () => { ui.composeEl = null; setTimeout(() => { if (ui.renderPending) render(); }, 0); });
    ta.addEventListener('input', () => autosize(ta));
    ta.addEventListener('blur', () => {
      commitBlockEdit(ta.dataset.mid, ta.dataset.bid, ta.value, ta.dataset.cancel === '1');
    });
  });
  hydrateFiles();
}
function autosize(ta) {
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 220) + 'px';
}

/* ---------- 交互：卡片 ---------- */
function completeMemo(id, btn) {
  const card = btn.closest('.card');
  if (!card || card.classList.contains('done')) return;
  card.classList.add('done');
  setTimeout(() => { api('completeMemo', { id }); ui.addOpen.delete(id); ui.editingBlock = null; }, 220);
}
function startRename(id, el) {
  const m = S.memos.find(x => x.id === id);
  if (!m) return;
  const input = document.createElement('input');
  input.className = 'rename';
  input.value = m.title;
  el.replaceWith(input);
  input.focus();
  input.select();
  let finished = false;
  const commit = () => {
    if (finished) return;
    finished = true;
    const v = input.value.trim();
    if (v && v !== m.title) api('updateMemo', { id, patch: { title: v, titleEdited: true } });
    else render();
  };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
    if (e.key === 'Escape') { finished = true; render(); }
  });
}
function startBlockEdit(mid, bid) {
  ui.editingBlock = { memoId: mid, blockId: bid };
  render();
}
function commitBlockEdit(mid, bid, val, cancel) {
  ui.editingBlock = null;
  if (cancel) { render(); return; }
  const m = S.memos.find(x => x.id === mid);
  if (!m) { render(); return; }
  const b = (m.blocks || []).find(x => x.id === bid);
  if (!b) { render(); return; }
  const blocks = m.blocks.map(x => Object.assign({}, x));
  const nb = blocks.find(x => x.id === bid);
  if (b.type === 'text') {
    nb.text = val;
    if (!val.trim() && !b.text) { /* 空的新块，不加 */ }
  } else {
    nb.text = val.trim();
  }
  const patch = { blocks };
  autoTitle(m, blocks, patch);
  api('updateMemo', { id: mid, patch });
}
async function addBlock(mid, blk) {
  const m = S.memos.find(x => x.id === mid);
  if (!m) return;
  blk.id = uid();
  const blocks = (m.blocks || []).concat([blk]);
  const patch = { blocks };
  autoTitle(m, blocks, patch);
  await api('updateMemo', { id: mid, patch });
  if (blk.type === 'text') {
    ui.editingBlock = { memoId: mid, blockId: blk.id };
    render();
  }
}
function toggleCheck(input) {
  const mid = input.dataset.mid, bid = input.dataset.bid;
  const m = S.memos.find(x => x.id === mid);
  if (!m) return;
  const blocks = m.blocks.map(x => Object.assign({}, x));
  const nb = blocks.find(x => x.id === bid);
  if (!nb) return;
  nb.checked = input.checked;
  api('updateMemo', { id: mid, patch: { blocks } });
}

/* ---------- 快速添加 ---------- */
const qi = () => $('#quickInput');
/* 存成一条；extra 是跟着一起进去的内容块，catId 不传就进当前这个类别 */
async function addQuickMemo(text, extra, catId) {
  const blocks = (text ? [{ id: uid(), type: 'text', text }] : []).concat(extra || []);
  const p = text ? parseDueText(text) : null;
  const j = await api('addMemo', {
    categoryId: catId || (ui.tab === 'plans' ? '__plans' : ui.tab.slice(4)),
    title: text ? genTitle(text) || '记一条' : fileTitle(blocks),
    blocks,
    due: p && p.date ? p.date : null,
    dueTime: p && p.time ? p.time : null
  });
  if (!j || !j.memo) return null;
  ui.lastQuick = { id: j.memo.id, at: Date.now() };
  return j.memo.id;
}
/* 输入框里的字存成一条，extra 是跟着一起进去的内容块。同一时刻只存一回：存着的这会儿又按了回车，
 * 等前一次落地再按框里剩下的字办，同一段字不会存成两条 */
async function saveQuickText(extra) {
  if (ui.quickBusy) await ui.quickBusy;
  const box = qi();
  const text = box.value;
  if (!text.trim() && !(extra && extra.length)) return null;
  const job = addQuickMemo(text.trim(), extra).catch(() => null);
  ui.quickBusy = job;
  const mid = await job;
  if (ui.quickBusy === job) ui.quickBusy = null;
  /* 存的这会儿还在接着打的字留着，只清掉已经存进去的那段 */
  if (mid && box.value.startsWith(text)) { box.value = box.value.slice(text.length); autosize(box); }
  return mid;
}
async function quickSave() {
  if (await saveQuickText() && !qi().value.trim()) qi().focus();
}

/* ---------- 弹窗 ---------- */
function openModal(html) {
  const md = $('#modal');
  md.innerHTML = '<div class="mback"></div><div class="mcard">' + html + '</div>';
  md.classList.remove('hidden');
}
function closeModal() {
  const md = $('#modal');
  md.classList.add('hidden');
  md.innerHTML = '';
}

function addCategoryModal() {
  openModal('<div class="catadd"><input id="catName" placeholder="类别名" maxlength="20"><div class="btnrow"><button class="ghostbtn" id="catCancel">算了</button><button class="mainbtn" id="catOk">建好</button></div></div>');
  $('#catOk').onclick = async () => {
    const v = $('#catName').value.trim();
    if (!v) return;
    closeModal();
    const j = await api('addCategory', { name: v });
    if (j && j.category) { ui.tab = 'cat:' + j.category.id; localStorage.setItem('memo_tab', ui.tab); render(); }
  };
  $('#catCancel').onclick = closeModal;
  $('#catName').addEventListener('keydown', e => { if (e.key === 'Enter') $('#catOk').click(); });
  $('#catName').focus();
}

function addLinkModal(mid) {
  openModal('<div class="catadd"><input id="linkUrl" placeholder="https://…"><div class="btnrow"><button class="ghostbtn" id="linkCancel">算了</button><button class="mainbtn" id="linkOk">加上</button></div></div>');
  $('#linkOk').onclick = () => {
    let v = $('#linkUrl').value.trim();
    if (!v) return;
    if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
    closeModal();
    addBlock(mid, { type: 'link', url: v });
  };
  $('#linkCancel').onclick = closeModal;
  $('#linkUrl').addEventListener('keydown', e => { if (e.key === 'Enter') $('#linkOk').click(); });
  $('#linkUrl').focus();
}

function confirmModal(msg, fn) {
  openModal('<div class="catadd"><div style="font-size:14.5px;margin-bottom:16px;">' + esc(msg) + '</div><div class="btnrow"><button class="ghostbtn" id="cfNo">先不删</button><button class="mainbtn" id="cfYes">删除</button></div></div>');
  $('#cfNo').onclick = closeModal;
  $('#cfYes').onclick = () => { closeModal(); fn(); };
}

function openDueEditor(id) {
  const m = S.memos.find(x => x.id === id);
  if (!m) return;
  openModal('<div class="dueedit">' +
    '<div class="dhead">截止' + (m.due ? ' · <b>' + esc(dueLabel(m)) + '</b>' : '') + '</div>' +
    '<div class="chips">' + ['今天', '明天', '本周六', '下周一', '下周三', '下周五'].map(c => '<button class="qchip" data-q="' + c + '">' + c + '</button>').join('') + '</div>' +
    '<input id="dueText" placeholder="周五 / 11月30日 / 明天下午3点">' +
    '<div id="dueParsed" class="dparsed"></div>' +
    '<div class="drow"><label>日期</label><input type="date" id="dueDate"><label>几点</label><input type="time" id="dueTime"></div>' +
    '<div class="btnrow"><button class="ghostbtn" id="dueClear">清除</button><button class="mainbtn" id="dueSave">好了</button></div>' +
    '</div>');
  const dt = $('#dueText'), dd = $('#dueDate'), dtime = $('#dueTime');
  if (m.due) dd.value = m.due;
  if (m.dueTime) dtime.value = m.dueTime;
  const syncParsed = () => {
    const p = parseDueText(dt.value);
    $('#dueParsed').textContent = p && p.date ? fmtShort(p.date, p.time) : '';
    if (p && p.date) dd.value = p.date;
    if (p && p.time) dtime.value = p.time;
  };
  function fmtShort(dateStr, time) {
    const d = parseYmd(dateStr);
    if (!d) return '';
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 周' + WD[d.getDay()] + (time ? ' ' + time : '');
  }
  dt.addEventListener('input', syncParsed);
  $$('#modal .qchip').forEach(b => b.onclick = () => { dt.value = b.dataset.q; syncParsed(); });
  $('#dueClear').onclick = () => { closeModal(); api('updateMemo', { id, patch: { due: null, dueTime: null } }); };
  $('#dueSave').onclick = () => {
    closeModal();
    api('updateMemo', { id, patch: { due: dd.value || null, dueTime: dtime.value || null } });
  };
  dt.focus();
}

function pickCategoryModal(title, then) {
  const cats = S.categories.map(c => '<button class="destitem" data-to="cat:' + esc(c.id) + '"><span>' + esc(c.name) + '</span></button>').join('');
  openModal('<div class="destpick"><div class="ptitle">' + esc(title) + '</div><div class="destlist">' + cats +
    '<button class="destitem" data-to="plans"><span>未来的计划</span></button></div></div>');
  $('#modal .destlist').onclick = e => {
    const b = e.target.closest('.destitem');
    if (!b) return;
    closeModal();
    then(b.dataset.to === 'plans' ? '__plans' : b.dataset.to.slice(4));
  };
}

function repeatModal(id) {
  const m = S.memos.find(x => x.id === id);
  const cur = m ? m.repeatDays : null;
  const opts = [[null, '跟着全局'], [1, '每天'], [2, '每隔一天'], [3, '每隔两天'], [7, '每周']];
  openModal('<div class="destpick"><div class="ptitle">这条的再次提醒间隔</div><div class="destlist">' +
    opts.map(o => '<button class="destitem" data-v="' + (o[0] == null ? '' : o[0]) + '"><span>' + o[1] + (o[0] != null && cur == o[0] ? ' · 现在' : o[0] == null && cur == null ? ' · 现在' : '') + '</span></button>').join('') +
    '</div></div>');
  $('#modal .destlist').onclick = e => {
    const b = e.target.closest('.destitem');
    if (!b) return;
    closeModal();
    const v = b.dataset.v === '' ? null : Number(b.dataset.v);
    api('updateMemo', { id, patch: { repeatDays: v } });
  };
}

function shiftMemo(id, delta) {
  const m = S.memos.find(x => x.id === id);
  if (!m) return;
  const list = S.memos.filter(x => !x.completed && x.categoryId === m.categoryId).sort((a, b) => (a.order || 0) - (b.order || 0));
  const i = list.findIndex(x => x.id === id);
  const t = i + delta;
  if (i < 0 || t < 0 || t >= list.length) return;
  list.splice(t, 0, list.splice(i, 1)[0]);
  api('reorder', { categoryId: m.categoryId, ids: list.map(x => x.id) });
}

function openMenu(id) {
  const m = S.memos.find(x => x.id === id);
  if (!m) return;
  const plans = m.categoryId === '__plans';
  const items = [];
  if (plans) items.push(['toMemo', '转成备忘录']);
  else items.push(['move', '挪到…']);
  items.push(['repeat', '再次提醒间隔' + (m.repeatDays ? ' · 每' + m.repeatDays + '天' : '')]);
  if (ui.sort === 'manual') items.push(['up', '上移'], ['down', '下移']);
  items.push(['del', '删除']);
  openModal('<div class="menu">' + items.map(i => '<button data-mact="' + i[0] + '"' + (i[0] === 'del' ? ' class="mdanger"' : '') + '>' + esc(i[1]) + '</button>').join('') + '</div>');
  $('#modal .menu').onclick = e => {
    const a = e.target.dataset.mact;
    if (!a) return;
    closeModal();
    if (a === 'move') pickCategoryModal('挪到', to => api('moveMemo', { id, categoryId: to, index: 9999 }));
    else if (a === 'repeat') repeatModal(id);
    else if (a === 'del') confirmModal('删除这条？', () => api('deleteMemos', { ids: [id] }));
    else if (a === 'up') shiftMemo(id, -1);
    else if (a === 'down') shiftMemo(id, 1);
    else if (a === 'toMemo') pickCategoryModal('转成备忘录，放进', to => { api('moveMemo', { id, categoryId: to, index: 9999 }).then(() => setTimeout(() => openDueEditor(id), 120)); });
  };
}

/* ---------- 文件 ---------- */
const MAX_UPLOAD = 95 * 1024 * 1024;   /* GitHub 单个文件上限 100MB，留点余量 */
async function uploadFile(file) {
  pending++;
  try {
    if (file.size > MAX_UPLOAD) { toast('太大了（上限 95MB）'); return null; }
    const id = uid();
    const safe = (file.name || 'file').replace(/[^\w.\-一-龥]+/g, '_').slice(0, 120);
    const path = 'files/' + id + '_' + safe;
    const b64 = bytesToB64(new Uint8Array(await file.arrayBuffer()));
    let sha;
    if (file.size <= 900 * 1024) {
      /* 小文件一次提交就行 */
      const r = await ghFetch(contentsPath(path), { method: 'PUT', body: { message: '文件 ' + (file.name || id), content: b64, branch: CFG.branch } });
      if (r.status === 401) { needAuth('令牌不对或过期了，重新输入一个。'); return null; }
      if (r.status === 404) { needAuth('令牌访问不到数据仓库，检查它有没有 ' + CFG.repo + ' 的读写权限。'); return null; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      sha = j.content && j.content.sha;
    } else {
      sha = await uploadBigFile(path, b64, file.name || id);
    }
    if (!sha) throw new Error('没存上');
    const meta = { id, name: file.name || 'file', mime: file.type || 'application/octet-stream', size: file.size, sha, path, createdAt: nowIso() };
    const res = await api('addFile', { file: meta });
    if (!res) return null;
    return { fileId: id, name: meta.name, size: meta.size, mime: meta.mime };
  } catch (e) {
    if (e && e.code === 'auth') return null;
    toast('没连上'); return null;
  } finally { pending--; }
}
/* 大文件走 Git 数据接口：先存内容，再挂到目录树上提交；分支被别人动过就重来 */
async function uploadBigFile(path, b64, name) {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) {
      /* 上一轮可能已经提交成功只是回音丢了：文件已在就直接用它的 sha */
      try {
        const ex = await ghFetch(contentsPath(path) + '?ref=' + encodeURIComponent(CFG.branch));
        if (ex.ok) { const ej = await ex.json(); if (ej.sha) return ej.sha; }
      } catch (e) {}
    }
    const blobRes = await ghFetch(repoPath() + '/git/blobs', { method: 'POST', body: { content: b64, encoding: 'base64' } });
    if (blobRes.status === 401) { needAuth('令牌不对或过期了，重新输入一个。'); throw { code: 'auth' }; }
    if (!blobRes.ok) throw new Error('HTTP ' + blobRes.status);
    const blobSha = (await blobRes.json()).sha;
    const refRes = await ghFetch(repoPath() + '/git/ref/heads/' + encodeURIComponent(CFG.branch));
    if (!refRes.ok) throw new Error('HTTP ' + refRes.status);
    const headSha = (await refRes.json()).object.sha;
    const headCommit = await (await ghFetch(repoPath() + '/git/commits/' + headSha)).json();
    const treeRes = await ghFetch(repoPath() + '/git/trees', { method: 'POST', body: { base_tree: headCommit.tree.sha, tree: [{ path, mode: '100644', type: 'blob', sha: blobSha }] } });
    if (!treeRes.ok) throw new Error('HTTP ' + treeRes.status);
    const treeSha = (await treeRes.json()).sha;
    const commitRes = await ghFetch(repoPath() + '/git/commits', { method: 'POST', body: { message: '文件 ' + name, tree: treeSha, parents: [headSha] } });
    if (!commitRes.ok) throw new Error('HTTP ' + commitRes.status);
    const commitSha = (await commitRes.json()).sha;
    const upd = await ghFetch(repoPath() + '/git/refs/heads/' + encodeURIComponent(CFG.branch), { method: 'PATCH', body: { sha: commitSha } });
    if (upd.ok) return blobSha;
    if (upd.status !== 422 && upd.status !== 409) throw new Error('HTTP ' + upd.status);
    await new Promise(r => setTimeout(r, 600 * (attempt + 1)));
  }
  throw new Error('别的设备正在改，稍后再试');
}
function fileBlock(up) { return { id: uid(), type: 'file', fileId: up.fileId, name: up.name, size: up.size, mime: up.mime }; }
/* 只带文件的条目，标题取第一个文件名 */
function fileTitle(blocks) {
  const f = blocks.find(b => b.type === 'file');
  return f ? (f.name || '').replace(/\.[^.]+$/, '').slice(0, 24) || f.name : '文件';
}
async function uploadAll(files) {
  const out = [];
  for (const f of files) {
    const up = await uploadFile(f);
    if (up) out.push(up);
  }
  return out;
}
/* 往一条备忘末尾加内容块 */
async function appendBlocks(mid, add) {
  const m = S.memos.find(x => x.id === mid);
  if (!m) return;
  const blocks = (m.blocks || []).concat(add);
  const patch = { blocks };
  if (add.some(b => b.type === 'text')) autoTitle(m, blocks, patch);
  const j = await api('updateMemo', { id: mid, patch });
  /* 传文件的这会儿这条被勾掉了：内容照并，但主页上看不见它，说一声（没存上就不说，留着「没连上」的提示） */
  if (j && m.completed) toast('这条已完成、进了历史记录，内容照样并在里面');
}
/* 粘进来的图片直接展开，省得再点一次预览 */
function expandImages(add) {
  add.forEach(b => { if (b.type === 'file' && /^image\//.test(b.mime || '')) ui.expanded.add(b.id); });
}
/* 存一批文件：图片直接展开，前面垫上连着复制过来的文字，再交给 place 安排落点 */
async function withUploaded(files, words, place) {
  toast('存文件…');
  const ups = await uploadAll(files);
  if (!ups.length) return;
  const add = (words || []).concat(ups.map(fileBlock));
  expandImages(add);
  await place(add);
}
async function attachFilesTo(mid, files, words) {
  await withUploaded(files, words, add => appendBlocks(mid, add));
}
let filePicker;
function pickFiles(mid) {
  if (!filePicker) {
    filePicker = document.createElement('input');
    filePicker.type = 'file';
    filePicker.multiple = true;
    filePicker.style.display = 'none';
    document.body.appendChild(filePicker);
    filePicker.addEventListener('change', () => {
      const midNow = filePicker.dataset.mid;
      const files = Array.from(filePicker.files || []);
      filePicker.value = '';
      if (midNow && files.length) attachFilesTo(midNow, files);
    });
  }
  filePicker.dataset.mid = mid;
  filePicker.click();
}

/* 拖文件进来、或者粘贴时没点着具体位置，就选一个落点；text 是连着复制过来的文字，跟着文件走 */
function openDestPicker(files, text) {
  const words = text ? [{ id: uid(), type: 'text', text }] : [];
  const brief = text ? text.replace(/\s+/g, ' ').slice(0, 40) : '';
  const names = (brief ? '<span class="fchip">' + esc(brief) + '</span>' : '') + files.map(f => '<span class="fchip">' + esc(f.name) + '</span>').join('');
  openModal('<div class="destpick"><div class="fchips">' + names + '</div>' +
    '<div class="destbtns"><button class="mainbtn" id="destNew">新建一条备忘</button><button class="plainbtn" id="destMemo">并入已有备忘</button><button class="plainbtn" id="destPlans">放到未来的计划</button></div>' +
    '<div id="destList" class="destlist hidden"></div></div>');
  $('#destNew').onclick = () => { closeModal(); return withUploaded(files, null, async add => {
    const mid = await addQuickMemo(text, add);
    if (mid) flashCard(mid);
  }); };
  $('#destPlans').onclick = () => { closeModal(); return withUploaded(files, null, async add => {
    /* 带着字：字和文件算一条计划；只有文件：一个文件一条 */
    if (text) flashCard(await addQuickMemo(text, add, '__plans'));
    else for (const b of add) await api('addMemo', { categoryId: '__plans', title: fileTitle([b]), blocks: [b] });
    /* 不在计划页就看不见刚放进去的东西，报一声 */
    if (resolveTab() !== 'plans') toast('已放到未来的计划');
  }); };
  $('#destMemo').onclick = () => {
    const list = S.memos.filter(m => !m.completed).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    const box = $('#destList');
    box.classList.remove('hidden');
    box.innerHTML = '<input id="destSearch" placeholder="找一条…">' +
      (list.length ? list.map(m => {
        const cat = m.categoryId === '__plans' ? '计划' : ((S.categories.find(c => c.id === m.categoryId) || {}).name || '');
        return '<button class="destitem" data-id="' + m.id + '"><span>' + esc(m.title) + '</span><span class="dcat">' + esc(cat) + '</span></button>';
      }).join('') : '<div class="empty">还没有内容</div>');
    $('#destSearch').addEventListener('input', () => {
      const q = $('#destSearch').value.trim();
      $$('#destList .destitem').forEach(el => { el.style.display = !q || el.textContent.indexOf(q) >= 0 ? '' : 'none'; });
    });
    box.onclick = async e => {
      const b = e.target.closest('.destitem');
      if (!b) return;
      const mid = b.dataset.id;
      closeModal();
      await attachFilesTo(mid, files, words);
      /* 让人看见进了哪一条：在当前列表里就闪一下，不在就报一声 */
      if ($('.card[data-id="' + mid + '"]')) flashCard(mid);
      else { const m = S.memos.find(x => x.id === mid); if (m) toast('已并入「' + m.title + '」'); }
    };
  };
}

/* ---------- 拖放 ---------- */
function showDropOverlay() { $('#dropOverlay').classList.remove('hidden'); }
function hideDropOverlay() { $('#dropOverlay').classList.add('hidden'); }
function dropOverlayVisible() { return !$('#dropOverlay').classList.contains('hidden'); }
function clearDropMarks() { $$('.card.drop-before,.card.drop-after').forEach(c => c.classList.remove('drop-before', 'drop-after')); $$('.tab.drop-hl').forEach(t => t.classList.remove('drop-hl')); }
function dtHasFiles(e) { return Array.from((e.dataTransfer && e.dataTransfer.types) || []).indexOf('Files') >= 0; }

document.addEventListener('dragstart', e => {
  const card = e.target.closest && e.target.closest('.card');
  if (!card) return;
  ui.dragId = card.dataset.id;
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', 'memo:' + ui.dragId); } catch (x) {}
  requestAnimationFrame(() => card.classList.add('dragging'));
});
document.addEventListener('dragend', () => {
  ui.dragId = null;
  clearDropMarks();
  $$('.card.dragging').forEach(c => c.classList.remove('dragging'));
  hideDropOverlay();
});
document.addEventListener('dragover', e => {
  if (dtHasFiles(e)) { e.preventDefault(); showDropOverlay(); return; }
  if (ui.dragId) {
    const tab = e.target.closest && e.target.closest('.tab');
    if (tab) { e.preventDefault(); clearDropMarks(); tab.classList.add('drop-hl'); return; }
    const card = e.target.closest && e.target.closest('.card');
    if (card && card.dataset.id !== ui.dragId) {
      e.preventDefault();
      const r = card.getBoundingClientRect();
      const before = e.clientY < r.top + r.height / 2;
      clearDropMarks();
      card.classList.add(before ? 'drop-before' : 'drop-after');
    }
  }
});
document.addEventListener('dragleave', e => { if (dtHasFiles(e) && !e.relatedTarget) hideDropOverlay(); });
window.addEventListener('drop', e => {
  if (dtHasFiles(e)) e.preventDefault(); /* 别让浏览器直接打开文件 */
}, true);
document.addEventListener('drop', async e => {
  if (dtHasFiles(e)) {
    e.preventDefault();
    hideDropOverlay();
    const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
    if (files.length) openDestPicker(files);
    return;
  }
  if (ui.dragId) {
    const id = ui.dragId;
    ui.dragId = null;
    clearDropMarks();
    const tab = e.target.closest && e.target.closest('.tab');
    if (tab && tab.dataset.key) {
      const to = tab.dataset.key === 'plans' ? '__plans' : tab.dataset.key.slice(4);
      const curCat = ui.tab === 'plans' ? '__plans' : ui.tab.slice(4);
      if (to === curCat) return;
      await api('moveMemo', { id, categoryId: to, index: 9999 });
      return;
    }
    const card = e.target.closest && e.target.closest('.card');
    if (card && card.dataset.id !== id) {
      const m = S.memos.find(x => x.id === id);
      const target = S.memos.find(x => x.id === card.dataset.id);
      if (m && target && m.categoryId === target.categoryId) {
        const list = S.memos.filter(x => !x.completed && x.categoryId === m.categoryId).sort((a, b) => (a.order || 0) - (b.order || 0));
        const r = card.getBoundingClientRect();
        let ti = list.findIndex(x => x.id === target.id);
        if (e.clientY >= r.top + r.height / 2) ti++;
        const from = list.findIndex(x => x.id === id);
        list.splice(from, 1);
        if (from < ti) ti--;
        list.splice(ti, 0, m);
        await api('reorder', { categoryId: m.categoryId, ids: list.map(x => x.id) });
      }
    }
  }
});

/* ---------- 文件查看器：全屏打开 / 用其他应用打开 / 下载 ---------- */
let viewerEl = null;
function fileMeta(mid, bid) {
  const m = S.memos.find(x => x.id === mid);
  const b = m && (m.blocks || []).find(x => x.id === bid);
  if (!b || b.type !== 'file') return null;
  return (S.files && S.files[b.fileId]) || { name: b.name, size: b.size, mime: b.mime, id: b.fileId };
}
/* 文件内容带令牌取回来，做成浏览器内部地址给图片/播放器/下载用；取过的不再取第二遍 */
const blobCache = new Map();
const urlCache = new Map();
const missingFiles = new Set();
async function fileBlob(f) {
  const id = f.id || f.fileId;
  if (missingFiles.has(id)) throw new Error('文件不在了');
  if (blobCache.has(id)) return blobCache.get(id);
  const meta = (S && S.files && S.files[id]) || f;
  if (!meta.sha) throw new Error('没有文件记录');
  /* 刚传上去的文件偶尔要过一小会儿才取得到，多试几次 */
  let r;
  for (let attempt = 0; attempt < 4; attempt++) {
    r = await ghFetch(repoPath() + '/git/blobs/' + meta.sha);
    if (r.status !== 404 && r.status !== 409 && r.status < 500) break;
    await new Promise(res => setTimeout(res, 700 * (attempt + 1)));
  }
  if (r.status === 401) { needAuth('令牌不对或过期了，重新输入一个。'); throw { code: 'auth' }; }
  /* 重试完还是没有：记下来，别每次重绘都白跑四趟接口 */
  if (r.status === 404) { missingFiles.add(id); throw new Error('文件不在了'); }
  if (!r.ok) throw new Error('取文件失败');
  const j = await r.json();
  const blob = new Blob([b64ToBytes(j.content)], { type: meta.mime || 'application/octet-stream' });
  blobCache.set(id, blob);
  return blob;
}
async function fileBlobUrl(f) {
  const id = f.id || f.fileId;
  if (urlCache.has(id)) return urlCache.get(id);
  const url = URL.createObjectURL(await fileBlob(f));
  urlCache.set(id, url);
  return url;
}
/* 把页面里占位的文件元素逐个填上真实内容 */
function hydrateFiles(root) {
  $$('[data-file]', root || document).forEach(async el => {
    if (el.dataset.hydrated) return;
    el.dataset.hydrated = '1';
    const id = el.dataset.file;
    const meta = (S && S.files && S.files[id]) || { id };
    try {
      if (el.dataset.role === 'textprev') {
        const t = await (await fileBlob(meta)).text();
        el.textContent = t.length > 100000 ? t.slice(0, 100000) + '……' : t;
        return;
      }
      if (el.dataset.download) return;   /* 下载链接点的时候现取 */
      const url = await fileBlobUrl(meta);
      if (el.tagName === 'A') { el.href = url; el.target = '_blank'; }
      else el.src = url;
    } catch (e) {
      if (el.dataset.role === 'textprev') el.textContent = '打不开';
      /* 没填上的不记死，下次重绘再补 */
      el.dataset.hydrated = '';
    }
  });
}
/* 下载链接：点的时候现取现下，不依赖占位有没有填好 */
document.addEventListener('click', e => {
  const a = e.target.closest && e.target.closest('a[data-download]');
  if (!a) return;
  e.preventDefault();
  const meta = S && S.files && S.files[a.dataset.file];
  if (meta) downloadFile(meta);
});
async function downloadFile(f) {
  try {
    const url = await fileBlobUrl(f);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.name || '';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch (e) { toast('取文件失败'); }
}
async function shareFile(f) {
  try {
    if (navigator.canShare) {
      const blob = await fileBlob(f);
      const file = new File([blob], f.name || 'file', { type: f.mime || blob.type || 'application/octet-stream' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: f.name || '文件' });
        return;
      }
    }
    await downloadFile(f);
    toast('已开始下载，可在下载里用其他应用打开');
  } catch (e) {
    if (!e || e.name !== 'AbortError') { await downloadFile(f); toast('已开始下载'); }
  }
}
/* 全屏图片缩放：双指捏合、双击/双触切换放大、放大后拖动平移、滚轮缩放 */
function attachImageZoom(viewer, img) {
  img.draggable = false;
  let scale = 1, tx = 0, ty = 0;
  const apply = () => { img.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ')'; };
  const clampPan = () => {
    if (scale <= 1) { tx = 0; ty = 0; return; }
    const mx = (scale - 1) * img.clientWidth / 2, my = (scale - 1) * img.clientHeight / 2;
    tx = Math.max(-mx, Math.min(mx, tx));
    ty = Math.max(-my, Math.min(my, ty));
  };
  function zoomAt(px, py, factor) {
    const r = img.getBoundingClientRect();
    const ns = Math.max(1, Math.min(8, scale * factor));
    const f = ns / scale;
    tx += px - (r.left + r.width / 2 + (px - r.left - r.width / 2) * f);
    ty += py - (r.top + r.height / 2 + (py - r.top - r.height / 2) * f);
    scale = ns;
    clampPan();
    apply();
  }
  const mid = { x: 0, y: 0 };
  let pd = 0, lx = 0, ly = 0, tapT = 0, tapX = 0, tapY = 0;
  img.addEventListener('touchstart', e => {
    if (e.touches.length === 2) {
      pd = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      mid.x = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      mid.y = (e.touches[0].clientY + e.touches[1].clientY) / 2;
    } else if (e.touches.length === 1) {
      lx = e.touches[0].clientX; ly = e.touches[0].clientY;
    }
  }, { passive: false });
  img.addEventListener('touchmove', e => {
    e.preventDefault();
    if (e.touches.length === 2) {
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      mid.x = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      mid.y = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      if (pd > 0 && d > 0) zoomAt(mid.x, mid.y, d / pd);
      pd = d;
    } else if (e.touches.length === 1 && scale > 1) {
      tx += e.touches[0].clientX - lx; ty += e.touches[0].clientY - ly;
      lx = e.touches[0].clientX; ly = e.touches[0].clientY;
      clampPan(); apply();
    }
  }, { passive: false });
  img.addEventListener('touchend', e => {
    if (e.touches.length < 2) pd = 0;
    if (e.touches.length === 0) {
      const t = e.changedTouches[0], now = Date.now();
      if (now - tapT < 300 && Math.hypot(t.clientX - tapX, t.clientY - tapY) < 40) {
        zoomAt(t.clientX, t.clientY, scale > 1.05 ? 1 / scale : 2.5 / scale);
        tapT = 0;
      } else { tapT = now; tapX = t.clientX; tapY = t.clientY; }
    }
  });
  img.addEventListener('dblclick', e => zoomAt(e.clientX, e.clientY, scale > 1.05 ? 1 / scale : 2.5 / scale));
  viewer.addEventListener('wheel', e => { e.preventDefault(); zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false });
  let md = false, mx = 0, my = 0;
  img.addEventListener('mousedown', e => { if (scale > 1) { md = true; mx = e.clientX; my = e.clientY; e.preventDefault(); } });
  viewer.addEventListener('mousemove', e => { if (!md) return; tx += e.clientX - mx; ty += e.clientY - my; mx = e.clientX; my = e.clientY; clampPan(); apply(); });
  viewer.addEventListener('mouseup', () => { md = false; });
}
function openViewer(mid, bid) {
  const f = fileMeta(mid, bid);
  if (!f) return;
  closeViewer();
  viewerEl = document.createElement('div');
  viewerEl.className = 'viewer';
  viewerEl.innerHTML =
    '<div class="vhead"><span class="vname">' + esc(f.name || '文件') + '</span>' +
    '<button class="vclose" title="关闭">✕</button></div>' +
    '<div class="vbody">' + previewHtml(f) + '</div>' +
    '<div class="vactions">' +
    '<button data-v="share">用其他应用打开</button>' +
    '<button data-v="download">下载</button>' +
    '<button data-v="newtab">新窗口打开</button>' +
    '</div>';
  viewerEl.querySelector('.vclose').onclick = closeViewer;
  viewerEl.querySelector('.vactions').onclick = e => {
    const v = e.target.dataset.v;
    if (v === 'share') shareFile(f);
    else if (v === 'download') downloadFile(f);
    else if (v === 'newtab') fileBlobUrl(f).then(u => window.open(u, '_blank')).catch(() => toast('取文件失败'));
  };
  viewerEl.addEventListener('click', e => { if (e.target === viewerEl) closeViewer(); });
  document.body.appendChild(viewerEl);
  hydrateFiles(viewerEl);
  const vimg = viewerEl.querySelector('.vbody img');
  if (vimg) { vimg.draggable = false; attachImageZoom(viewerEl, vimg); }
}
function closeViewer() { if (viewerEl) { viewerEl.remove(); viewerEl = null; } }

/* ---------- 粘贴 ---------- */
/* 剪贴板里的文件：截图、复制的照片、从文件夹里复制的文件都能带出来 */
function pastedFiles(e) {
  const cd = e.clipboardData;
  if (!cd) return [];
  const out = [];
  if (cd.items) for (const it of Array.from(cd.items)) { if (it.kind === 'file') { const f = it.getAsFile(); if (f) out.push(f); } }
  if (!out.length && cd.files) for (const f of Array.from(cd.files)) if (f) out.push(f);
  return out.map(namedPasteFile);
}
/* 截图没有名字（浏览器一律叫 image.png），按时间起一个 */
function namedPasteFile(f, i) {
  if (f.name && !/^image\./i.test(f.name)) return f;
  const sub = String(f.type || '').split('/')[1] || '';
  const ext = sub === 'jpeg' ? 'jpg' : sub === 'svg+xml' ? 'svg' : /^[a-z0-9]{2,5}$/.test(sub) ? sub : (/\.[a-z0-9]{2,5}$/i.test(f.name) ? f.name.split('.').pop().toLowerCase() : 'png');
  const d = new Date();
  const name = (/^image\//.test(f.type) ? '图片 ' : '文件 ') + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + '时' + pad(d.getMinutes()) + '分' + (i ? ' (' + (i + 1) + ')' : '') + '.' + ext;
  try { return new File([f], name, { type: f.type, lastModified: f.lastModified }); } catch (e) { return f; }
}
/* 连字带图一起复制时字照常留下；只有一条图片网址的不算字 */
function clipWords(cd) {
  const text = (cd && cd.getData('text/plain')) || '';
  return /\S/.test(text.replace(/\w+:\/\/\S+/g, '')) ? text : '';
}
function insertWords(ta, text) {
  if (!text) return;
  let ok = false;
  try { ok = document.execCommand('insertText', false, text); } catch (e) {}
  if (!ok) {
    ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
/* 粘到顶部输入框：框里的字（如果有）和文件一起存成新的一条 */
async function pasteIntoQuick(files) {
  const box = qi();
  const text = box.value;
  const started = Date.now();
  toast('存文件…');
  const ups = await uploadAll(files);
  if (!ups.length) return;
  const add = ups.map(fileBlock);
  expandImages(add);
  /* 传文件的这会儿按了回车、那一条还在存：等它落地，再定图跟谁走 */
  if (ui.quickBusy) await ui.quickBusy;
  let mid;
  if (box.value === text) {
    /* 输入框没动过：字和图一起成一条 */
    mid = await saveQuickText(add);
  } else if (ui.lastQuick && ui.lastQuick.at >= started && S.memos.some(x => x.id === ui.lastQuick.id && !x.completed)) {
    /* 存文件的这会儿按了回车：图并进刚建的那条 */
    mid = ui.lastQuick.id;
    await appendBlocks(mid, add);
  } else {
    /* 还在接着打字：不动输入框，图单独成一条 */
    mid = await addQuickMemo('', add);
  }
  if (mid) flashCard(mid);
}
/* 粘到正在编辑的那一块后面；框里没提交的字一并存回去，编辑不中断 */
async function pasteIntoBlock(mid, bid, files) {
  toast('存文件…');
  const ups = await uploadAll(files);
  if (!ups.length) return;
  const m = S.memos.find(x => x.id === mid);
  if (!m) return;
  const blocks = (m.blocks || []).map(x => Object.assign({}, x));
  const i = blocks.findIndex(x => x.id === bid);
  const ta = $('textarea[data-role=blockedit]');
  if (i >= 0 && ta && ta.dataset.mid === mid && ta.dataset.bid === bid) blocks[i].text = m.blocks[i].type === 'text' ? ta.value : ta.value.trim();
  const add = ups.map(fileBlock);
  if (i >= 0) blocks.splice(i + 1, 0, ...add); else blocks.push(...add);
  const patch = { blocks };
  autoTitle(m, blocks, patch);
  expandImages(add);
  const j = await api('updateMemo', { id: mid, patch });
  if (j && m.completed) toast('这条已完成、进了历史记录，内容照样并在里面');
}
/* 粘到点过的那张卡片里；连着复制过来的文字先成一个文字块 */
async function pasteIntoCard(mid, files, text) {
  toast('存文件…');
  const ups = await uploadAll(files);
  if (!ups.length) return;
  const add = ups.map(fileBlock);
  expandImages(add);
  await appendBlocks(mid, (text ? [{ id: uid(), type: 'text', text }] : []).concat(add));
  flashCard(mid);
}
/* 粘在哪就进哪：顶部输入框 / 正在编辑的块 / 点着的卡片；都不是就弹和拖放一样的落点选择 */
document.addEventListener('paste', e => {
  if (!S || viewerEl || !$('#modal').classList.contains('hidden') || !$('#panel').classList.contains('hidden')) return;
  const files = pastedFiles(e);
  if (!files.length) return;
  const el = e.target.nodeType === 1 ? e.target : document.body;
  const ta = el.closest('textarea[data-role=blockedit]');
  const card = el.closest('#list .card');
  /* 别处的输入框不打扰 */
  if (!ta && !card && el !== qi() && /^(INPUT|TEXTAREA)$/.test(el.tagName)) return;
  e.preventDefault();
  const text = clipWords(e.clipboardData);
  if (ta) { insertWords(ta, text); pasteIntoBlock(ta.dataset.mid, ta.dataset.bid, files); }
  else if (el === qi()) { insertWords(el, text); pasteIntoQuick(files); }
  else if (card) pasteIntoCard(card.dataset.id, files, text);
  else openDestPicker(files, text);
});
/* 点卡片空白处时把焦点放到卡片上，接着粘贴就进这张卡片 */
document.addEventListener('mousedown', e => {
  if (e.button !== 0 || !e.target.closest) return;
  const card = e.target.closest('#list .card');
  if (card && !e.target.closest('button, a, input, textarea, [data-action]')) card.focus({ preventScroll: true });
});

/* ---------- 事件分发 ---------- */
document.addEventListener('click', e => {
  const t = e.target.closest('[data-action]');
  if (!t) return;
  const act = t.dataset.action;
  const card = t.closest('.card');
  switch (act) {
    case 'tab': ui.tab = t.dataset.key; localStorage.setItem('memo_tab', ui.tab); render(); break;
    case 'addCat': addCategoryModal(); break;
    case 'complete': if (card) completeMemo(card.dataset.id, t); break;
    case 'rename': if (card) startRename(card.dataset.id, t); break;
    case 'due': if (card) openDueEditor(card.dataset.id); break;
    case 'menu': if (card) openMenu(card.dataset.id); break;
    case 'toggleAdd': {
      if (!card) break;
      const id = card.dataset.id;
      if (ui.addOpen.has(id)) ui.addOpen.delete(id); else ui.addOpen.add(id);
      render();
      break;
    }
    case 'addText': if (card) addBlock(card.dataset.id, { type: 'text', text: '' }); break;
    case 'addCheck': if (card) addBlock(card.dataset.id, { type: 'check', text: '', checked: false }); break;
    case 'addLink': if (card) addLinkModal(card.dataset.id); break;
    case 'addFile': if (card) pickFiles(card.dataset.id); break;
    case 'toMemo': if (card) pickCategoryModal('转成备忘录，放进', to => { api('moveMemo', { id: card.dataset.id, categoryId: to, index: 9999 }).then(() => setTimeout(() => openDueEditor(card.dataset.id), 120)); }); break;
    case 'editBlock': startBlockEdit(t.dataset.mid, t.dataset.bid); break;
    case 'openFile': openViewer(t.dataset.mid || (card && card.dataset.id), t.dataset.bid); break;
    case 'delBlock': deleteBlock(t.dataset.mid, t.dataset.bid); break;
    case 'toggleFile': {
      const bid = t.dataset.bid;
      if (!bid) break;
      if (ui.expanded.has(bid)) ui.expanded.delete(bid); else ui.expanded.add(bid);
      render();
      break;
    }
  }
});
document.addEventListener('change', e => {
  if (e.target.matches && e.target.matches('.bcheck input')) toggleCheck(e.target);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeViewer(); closeModal(); hideDropOverlay(); closePanel(); return; }
  const ta = e.target;
  if (ta && ta.matches && ta.matches('textarea[data-role=blockedit]')) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ta.blur(); }
    else if (e.key === 'Escape') { ta.dataset.cancel = '1'; ui.editingBlock = null; render(); }
  }
});
$('#modal').addEventListener('click', e => { if (e.target.classList.contains('mback')) closeModal(); });

/* ---------- 快速输入 ---------- */
document.addEventListener('DOMContentLoaded', () => {
  const box = qi();
  box.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); quickSave(); }
  });
  box.addEventListener('input', () => autosize(box));
  $('#quickSave').addEventListener('click', quickSave);
});

/* ---------- 设置面板 ---------- */
function closePanel() { $('#panel').classList.add('hidden'); }
function togglePanel() {
  const p = $('#panel');
  if (p.classList.contains('hidden')) { renderPanel(); p.classList.remove('hidden'); }
  else closePanel();
}
function settingsRow(label, controlHtml) {
  return '<div class="prow"><label>' + esc(label) + '</label>' + controlHtml + '</div>';
}
function histItem(m) {
  const blocks = (m.blocks || []).map(b => {
    if (b.type === 'text' && b.text) return '<div class="htext">' + esc(b.text) + '</div>';
    if (b.type === 'check') return '<div class="hcheck"><span class="' + (b.checked ? 'on' : 'off') + '">' + (b.checked ? '✓' : '○') + '</span>' + esc(b.text || '') + '</div>';
    if (b.type === 'link') return '<a class="blink" href="' + esc(b.url) + '" target="_blank" rel="noopener"><span class="lurl">' + esc(b.url) + '</span></a>';
    if (b.type === 'file') {
      const f = (S.files && S.files[b.fileId]) || b;
      return '<a class="hfile" href="#" data-file="' + esc(b.fileId) + '" data-download="1">' + esc(f.name || '文件') + ' · ' + fmtSize(f.size) + '</a>';
    }
    return '';
  }).join('');
  return '<div class="hitem"><input type="checkbox" class="hck" data-id="' + m.id + '"' + (ui.historySel.has(m.id) ? ' checked' : '') + '>' +
    '<div class="hbody"><div class="hrow1"><span class="htitle">' + esc(m.title) + '</span>' +
    (m.due ? '<span class="hdue">' + esc(dueLabel(m)) + '</span>' : '') +
    '<span class="hdate">' + esc(fmtDateTime(m.completedAt)) + '</span></div>' +
    (blocks ? '<div class="hblocks">' + blocks + '</div>' : '') +
    '</div></div>';
}
function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}
function renderPanel() {
  const st = S.settings;
  const hist = S.memos.filter(m => m.completed).sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''));
  const lead = st.leadMinutes == null ? 1440 : st.leadMinutes;
  const siteUrl = siteAddress();
  $('#panel').innerHTML =
    '<div class="phead"><span>设置</span><button id="panelClose">✕</button></div>' +
    '<div class="pbody">' +
    '<div class="pgroup"><div class="ptitle">提醒</div>' +
    settingsRow('提前提醒', '<div style="display:flex;flex-direction:column;align-items:flex-end;gap:5px;">' +
      '<input type="number" min="0" step="10" data-set="leadMinutes" value="' + lead + '">' +
      '<div class="presets">' + [[60, '1小时'], [120, '2小时'], [1440, '1天'], [2880, '2天'], [4320, '3天']].map(p => '<button class="preset" data-v="' + p[0] + '">' + p[1] + '</button>').join('') + '</div></div>') +
    settingsRow('再次提醒间隔', '<select data-set="repeatDays">' + [[1, '每天'], [2, '每隔一天'], [3, '每隔两天'], [7, '每周']].map(o => '<option value="' + o[0] + '"' + (Number(st.repeatDays) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select>') +
    settingsRow('临近截止催提醒', '<select data-set="urgentMinutes">' + [[60, '每1小时'], [120, '每2小时'], [150, '每2.5小时'], [180, '每3小时']].map(o => '<option value="' + o[0] + '"' + (Number(st.urgentMinutes) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select>') +
    settingsRow('只写了日期的，按当天', '<input type="time" data-set="dateOnlyRemindTime" value="' + esc(st.dateOnlyRemindTime) + '">') +
    '</div>' +
    '<div class="pgroup"><div class="ptitle">备忘录历史</div>' +
    (hist.length
      ? '<div class="histtools"><label><input type="checkbox" id="histAll"> 全选</label><button id="histDel" class="danger">删除所选</button></div>' +
        '<div class="histlist">' + hist.map(histItem).join('') + '</div>'
      : '<div class="pnote">还没有完成过的。</div>') +
    '</div>' +
    '<div class="pgroup"><div class="ptitle">这台设备</div>' +
    '<div class="pnote">手机和电脑打开下面的地址，就是同一份内容。手机可以加到主屏幕。</div>' +
    '<div class="paddr">' + esc(siteUrl) + '</div>' +
    '<div class="paddrbtns"><button id="copySite" class="plainbtn">复制地址</button><button id="showQr" class="plainbtn">手机扫码</button></div>' +
    '<div id="panelQr" class="hidden"></div>' +
    '<div class="pnote">GitHub 令牌只存在这台设备的浏览器里。<button id="ghForget" class="ghostbtn">换令牌 / 退出</button></div>' +
    '</div>' +
    '<div class="pgroup"><div class="ptitle">数据</div>' +
    '<div class="pnote">都存在你的 GitHub 私有仓库 <b>' + esc(CFG.owner + '/' + CFG.repo) + '</b> 里（state.json 和 files/），仓库本身就是备份。</div>' +
    '</div>' +
    '</div>';
  bindPanel();
}
function bindPanel() {
  $('#panelClose').onclick = closePanel;
  const setters = {
    leadMinutes: v => ({ leadMinutes: Math.max(0, Number(v) || 0) }),
    repeatDays: v => ({ repeatDays: Number(v) }),
    urgentMinutes: v => ({ urgentMinutes: Number(v) }),
    dateOnlyRemindTime: v => ({ dateOnlyRemindTime: v })
  };
  $$('#panel [data-set]').forEach(el => el.addEventListener('change', async () => {
    await api('updateSettings', { patch: setters[el.dataset.set](el.value) });
    renderPanel();
  }));
  $$('#panel .preset').forEach(b => b.onclick = async () => {
    const input = $('#panel input[data-set=leadMinutes]');
    if (input) input.value = b.dataset.v;
    await api('updateSettings', { patch: { leadMinutes: Number(b.dataset.v) } });
    renderPanel();
  });
  function updateDel() {
    const d = $('#histDel');
    if (d) {
      d.textContent = '删除所选' + (ui.historySel.size ? '（' + ui.historySel.size + '）' : '');
      d.disabled = !ui.historySel.size;
    }
  }
  const all = $('#histAll');
  if (all) all.onchange = () => {
    $$('#panel .hck').forEach(c => { c.checked = all.checked; if (all.checked) ui.historySel.add(c.dataset.id); else ui.historySel.delete(c.dataset.id); });
    updateDel();
  };
  $$('#panel .hck').forEach(c => c.onchange = () => {
    if (c.checked) ui.historySel.add(c.dataset.id); else ui.historySel.delete(c.dataset.id);
    updateDel();
  });
  const del = $('#histDel');
  if (del) del.onclick = () => {
    const ids = Array.from(ui.historySel);
    if (!ids.length) return;
    confirmModal('删除选中的 ' + ids.length + ' 条？', async () => {
      await api('deleteMemos', { ids });
      ui.historySel.clear();
      renderPanel();
    });
  };
  updateDel();
  const copy = $('#copySite');
  if (copy) copy.onclick = async () => {
    try { await navigator.clipboard.writeText(siteAddress()); toast('地址已复制'); }
    catch (e) { toast('复制不了，长按地址手动复制'); }
  };
  const qrBtn = $('#showQr');
  if (qrBtn) qrBtn.onclick = () => {
    const box = $('#panelQr');
    if (!box.classList.contains('hidden')) { box.classList.add('hidden'); return; }
    box.innerHTML = '';
    box.classList.remove('hidden');
    try { new QRCode(box, { text: siteAddress(), width: 180, height: 180, correctLevel: QRCode.CorrectLevel.M }); }
    catch (e) { box.textContent = '二维码生成失败'; }
  };
  const forget = $('#ghForget');
  if (forget) forget.onclick = () => confirmModal('退出这台设备的令牌？之后要重新输入才能打开。', () => {
    localStorage.removeItem('memo_gh_token');
    ghToken = ''; S = null; stateSha = ''; stateEtag = '';
    closePanel();
    needAuth();
  });
}

/* ---------- 铃铛 ---------- */
function bindBell() {
  $('#bellBtn').onclick = async () => {
    if (!window.Notification) { toast('这个浏览器不支持通知'); return; }
    if (Notification.permission === 'default') {
      const p = await Notification.requestPermission();
      localStorage.setItem('memo_notif', '1');
      toast(p === 'granted' ? '会提醒了' : '通知没开，提醒就只在页面里');
    } else {
      toast(Notification.permission === 'granted' ? '会提醒了' : '通知被挡了，去浏览器设置里放行');
    }
  };
}

/* ---------- 更新 ---------- */
/* 这一页前端文件的版本号（部署时写在脚本地址上）。切回页面时和网上比一比，换新版了就刷新换上 */
const APP_VER = ((document.currentScript && document.currentScript.src.match(/[?&]v=([a-z0-9]+)/)) || [])[1] || '';
/* 手头没有没存的字、没做完的事，才敢刷新 */
function idleNow() {
  const a = document.activeElement;
  return !!S && !pending && !ui.editingBlock && !ui.dragId && !viewerEl && !qi().value.trim() &&
    !(a && /^(INPUT|TEXTAREA)$/.test(a.tagName)) && $('#connection').hidden &&
    ['#modal', '#panel', '#dropOverlay'].every(sel => $(sel).classList.contains('hidden'));
}
async function checkUpdate() {
  if (!APP_VER || !S) return;
  const j = await fetch('version.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
  if (!j || !j.v || j.v === APP_VER) return;
  /* 这个页面已经为这个新版刷新过一次还是旧的，就不再反复刷 */
  let tried = '';
  try { tried = sessionStorage.getItem('memo_update') || ''; } catch (e) { return; }
  if (tried === j.v) return;
  /* 部署切换的那几秒新旧两边都在：等网上能取到新版首页了再刷新 */
  const home = await fetch('index.html', { cache: 'no-store' }).then(r => r.ok ? r.text() : '').catch(() => '');
  if (home.indexOf('app.js?v=' + j.v) < 0 || !idleNow()) return;
  try { sessionStorage.setItem('memo_update', j.v); } catch (e) { return; }
  location.reload();
}

/* ---------- 同步 ---------- */
/* GitHub 没有实时推送，定时拉一次；带 ETag 问「变没变」，没变不耗接口配额 */
window.addEventListener('online', loadState);
window.addEventListener('pageshow', event => { if (event.persisted) loadState(); });
setInterval(() => { if (document.visibilityState === 'visible') loadState(); }, 20000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { loadState(); tick(); checkUpdate(); }
});
setInterval(tick, 20000);

/* ---------- 启动 ---------- */
(async function init() {
  bindBell();
  $('#gearBtn').onclick = togglePanel;
  $('#sortBtn').onclick = openSortMenu;
  await loadState();
  tick();
})();

/* GitHub 版自动更新验证 */

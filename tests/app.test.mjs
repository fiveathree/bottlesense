// 執行：node --test tests/app.test.mjs   (無需安裝套件)
// 把 app.js / db.js 載入模擬瀏覽器環境，檢查曾經出錯的行為。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

function boot() {
  const els = {};
  const el = () => ({
    value: '', innerHTML: '', textContent: '', style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {}, setAttribute() {}, appendChild() {}, remove() {}, closest: () => null,
    querySelector: () => null, querySelectorAll: () => []
  });
  const store = new Map();
  // 簡化的瀏覽器歷史：back() 會同步觸發 popstate；退到盡頭記為離開 App
  const on = {}, stack = [null]; let at = 0;
  const hist = {
    left: false, get state() { return stack[at]; }, get depth() { return at; },
    replaceState(s) { stack[at] = structuredClone(s); },
    pushState(s) { stack.length = ++at; stack[at] = structuredClone(s); },
    back() { if (!at) { hist.left = true; return; } at--; on.popstate({ state: stack[at] }); }
  };
  const ctx = {
    console: { ...console, warn() {} }, URL, URLSearchParams, TextEncoder, crypto, AbortController, clearTimeout,
    setTimeout: (f, ms) => { const h = setTimeout(f, ms); h.unref?.(); return h; },
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() },
    MutationObserver: class { observe() {} },
    navigator: { onLine: true }, location: { protocol: 'http:', search: '', origin: 'http://x', pathname: '/' }, history: hist, structuredClone, queueMicrotask,
    addEventListener: (k, f) => { on[k] = f; }, scrollTo(x, y) { ctx.scrollY = y; }, scrollX: 0, scrollY: 0,
    document: Object.assign(el(), { documentElement: el(), body: el(), getElementById: id => id === 'dlg-overlay' ? null : (els[id] ??= el()), createElement: el })
  };
  ctx.window = ctx;
  ctx.document.getElementById('crop-modal').style.display = 'none';
  vm.createContext(ctx);
  vm.runInContext(read('db.js'), ctx);
  vm.runInContext(read('app.js'), ctx);
  const t = { ctx, els, store, toasts: [], asks: [], saved: 0, answers: [] };
  ctx.showToast = m => t.toasts.push(m);
  ctx.askConfirm = async m => { t.asks.push(m); return t.answers.length ? t.answers.shift() : true; };
  ctx.saveBottleToDB = async () => { t.saved++; return true; };
  t.real = { renderBottleDetail: ctx.renderBottleDetail, renderHome: ctx.renderHome };
  for (const f of ['renderBottleDetail', 'renderSettings', 'renderHome', 'openMemoryCard', 'refreshMe', 'openSettings']) ctx[f] = () => {};
  t.reply = (status, body = {}) => { ctx.fetch = async () => new Response(JSON.stringify(body), { status }); };
  t.offline = () => { ctx.fetch = async () => { throw new TypeError('Failed to fetch'); }; };
  t.bottle = o => { const b = ctx.normalizeBottle({ id: 'b1', identification: { name: 'A', category: '紅酒', country: '法國', country_en: 'France', region: '波爾多', region_en: 'Bordeaux', vintage: '2015' }, ...o }); ctx.cellar = [b]; return b; };
  return t;
}
const okToast = t => t.toasts.some(m => m.startsWith('✓'));

/* ---- 1. 登出 ---- */
function logoutSetup() {
  const t = boot();
  t.store.set('bottlesense_account_bound', 'a@b.test');
  t.local = [{ id: 'b1' }];
  t.ctx.readAllLocal = async () => t.local;
  t.ctx.clearLocalCellar = async () => { t.local = []; };
  t.ctx.putBottlesLocalRaw = async () => {};
  return t;
}
test('登出：備份失敗並取消，本機酒款保留、維持登入', async () => {
  const t = logoutSetup(); t.offline(); t.answers = [true, false];
  await t.ctx.executeAccountLogout();
  assert.equal(t.local.length, 1);
  assert.equal(t.store.get('bottlesense_account_bound'), 'a@b.test');
  assert.equal(okToast(t), false);
});
test('登出：伺服器錯誤同樣要先警告', async () => {
  const t = logoutSetup(); t.reply(500); t.answers = [true, false];
  await t.ctx.executeAccountLogout();
  assert.equal(t.asks.length, 2);
  assert.equal(t.local.length, 1);
});
test('登出：明確選擇「仍要登出」才清空', async () => {
  const t = logoutSetup(); t.offline(); t.answers = [true, true];
  await t.ctx.executeAccountLogout();
  assert.equal(t.local.length, 0);
});
test('登出：備份成功後直接登出，不多問一次', async () => {
  const t = logoutSetup(); t.reply(200, { cellar: [{ id: 'b1' }] });
  await t.ctx.executeAccountLogout();
  assert.equal(t.asks.length, 1);
  assert.equal(t.local.length, 0);
  assert.equal(t.store.has('bottlesense_account_bound'), false);
});
test('登出：登入已過期時保留本機酒款', async () => {
  const t = logoutSetup(); t.reply(401, { error: 'AUTH_REQUIRED' });
  await t.ctx.executeAccountLogout();
  assert.equal(t.local.length, 1);
});
test('flushSync：等進行中的同步完成，再送出最新資料', async () => {
  const t = logoutSetup(); const sent = [];
  t.ctx.fetch = async (u, o) => { sent.push(JSON.parse(o.body).cellar.length); await new Promise(r => setTimeout(r, 150)); return new Response('{"cellar":[]}'); };
  const first = t.ctx.syncToCloudKV();
  await new Promise(r => setTimeout(r, 20));
  t.local.push({ id: 'b2' });
  assert.equal(await t.ctx.flushSync(), true);
  await first;
  assert.deepEqual(sent, [1, 2]);
});
test('flushSync：唯讀(訪客)模式不可沿用上次成功結果', async () => {
  const t = logoutSetup(); t.reply(200, { cellar: [] });
  assert.equal(await t.ctx.flushSync(), true);
  t.ctx.isReadOnlyMode = () => true;
  assert.equal(await t.ctx.flushSync(), false);
});

/* ---- 2. 註銷 ---- */
for (const [name, fail] of [['斷網', t => t.offline()], ['伺服器錯誤', t => t.reply(500, { error: 'INTERNAL_ERROR' })]]) {
  test(`註銷：${name}時不可顯示成功，亦不清空本機`, async () => {
    const t = logoutSetup(); fail(t);
    await t.ctx.executeDeleteAccountPermanently();
    assert.equal(okToast(t), false);
    assert.equal(t.local.length, 1);
    assert.equal(t.store.has('bottlesense_account_bound'), true);
  });
}
test('註銷：伺服器確認後才清空', async () => {
  const t = logoutSetup(); t.reply(200, { success: true });
  await t.ctx.executeDeleteAccountPermanently();
  assert.equal(okToast(t), true);
  assert.equal(t.local.length, 0);
});

/* ---- 3. 裁切 ---- */
const rect = (left, top, w, h) => ({ left, top, right: left + w, bottom: top + h, width: w, height: h });
function crop(imgRect) {
  const t = boot();
  t.ctx.document.getElementById('cropViewport').getBoundingClientRect = () => rect(0, 60, 375, 690);
  const a = t.ctx.visibleCropArea({ naturalWidth: 1440, naturalHeight: 1920, getBoundingClientRect: () => imgRect });
  return a && { ...a };
}
test('對焦：未縮放時送出整張看得見的相片', () => {
  assert.deepEqual(crop(rect(0, 155, 375, 500)), { x: 0, y: 0, w: 1440, h: 1920 });
});
test('對焦：放大兩倍時只送畫面內的部分', () => {
  assert.deepEqual(crop(rect(-187.5, -95, 750, 1000)), { x: 360, y: 298, w: 720, h: 1324 });
});
test('對焦：相片拖出畫面時改用全圖', () => assert.equal(crop(rect(400, 155, 375, 500)), null));

/* ---- 4. 編輯 ---- */
test('編輯：類別、年份、國家、產區會真正更改', async () => {
  const t = boot(); const b = t.bottle();
  for (const [k, v] of Object.entries({ name: 'B', category: '白酒', vintage: '1999', country: '西班牙', region: '里奧哈' })) t.ctx.document.getElementById('edit-' + k).value = v;
  await t.ctx.saveEditedBottle('b1');
  assert.deepEqual([t.ctx.bottleName(b), t.ctx.bottleCategory(b), t.ctx.bottleVintage(b), t.ctx.bottleCountry(b), t.ctx.bottleRegion(b)], ['B', '白酒', '1999', '西班牙', '里奧哈']);
  vm.runInContext("currentLang = 'en'", t.ctx);
  assert.deepEqual([t.ctx.bottleCountryDisp(b), t.ctx.bottleRegionDisp(b)], ['Spain', 'Rioja']);
});
test('編輯：沒有改動的欄位維持原狀', async () => {
  const t = boot(); const b = t.bottle({ identification: { name: 'A', country: '法國', country_en: 'France' }, tags: {} });
  for (const [k, v] of Object.entries({ name: 'A2', category: t.ctx.bottleCategory(b), vintage: t.ctx.bottleVintage(b), country: '法國', region: '' })) t.ctx.document.getElementById('edit-' + k).value = v;
  await t.ctx.saveEditedBottle('b1');
  assert.deepEqual({ ...b.identification }, { name: 'A2', country: '法國', country_en: 'France' });
});

/* ---- 5. 收回舊版公開紀錄 (公開發布功能已移除) ---- */
test('收回：伺服器未確認前，保留公開標示和紀錄', async () => {
  const t = boot(); const x = { id: 't1', dateStr: '2026-01-01 20:00', rating: 4, st: 'opened', isPublic: true };
  const b = t.bottle({ status: 'opened', tastings: [x] });
  t.store.set('bottlesense_account_bound', 'a@b.test'); t.offline();
  await t.ctx.retractSession('b1', 't1');
  await t.ctx.deleteSession('b1', 't1');
  assert.deepEqual([x.isPublic, b.tastings.length, okToast(t)], [true, 1, false]);
  t.reply(200); await t.ctx.retractSession('b1', 't1');
  assert.equal(x.isPublic, false);
});

/* ---- 7. 筆記與狀態 ---- */
async function editLog(status, oldSt, newSt, tastingId = 't2') {
  const t = boot();
  const b = t.bottle({ status, tastings: [{ id: 't1', dateStr: '2026-01-01 20:00', rating: 3, st: 'opened' }, { id: 't2', dateStr: '2026-02-01 20:00', rating: 4, st: oldSt }] });
  const old = b.tastings.find(x => x.id === tastingId);
  t.ctx.document.getElementById('sess-date').value = old.dateStr.replace(' ', 'T');
  t.ctx.document.getElementById('sess-notes').value = 'new';
  t.ctx._sessEditId = tastingId;
  vm.runInContext(`currentSessStatus = '${newSt}'; currentSessionRating = 4`, t.ctx);
  await t.ctx.saveNewSession('b1');
  assert.equal(b.tastings.find(x => x.id === tastingId).notes, 'new');
  return b.status;
}
test('改筆記：只改文字不會搬走酒款', async () => {
  for (const s of ['gifted', 'kept', 'wishlist', 'finished', 'opened']) assert.equal(await editLog(s, 'opened', 'opened'), s);
});
test('改筆記：在最新一筆主動改狀態仍然有效，舊筆記則不影響', async () => {
  assert.equal(await editLog('opened', 'opened', 'finished'), 'finished');
  assert.equal(await editLog('gifted', 'opened', 'finished', 't1'), 'gifted');
});
test('刪筆記：不會搬走已饋贈的酒；刪除「飲盡」紀錄會還原狀態', async () => {
  for (const [status, want] of [['gifted', 'gifted'], ['finished', 'opened']]) {
    const t = boot();
    const b = t.bottle({ status, tastings: [{ id: 't1', dateStr: '2026-01-01', st: 'opened' }, { id: 't2', dateStr: '2026-02-01', st: 'finished' }] });
    await t.ctx.deleteSession('b1', 't2');
    assert.equal(b.status, want);
  }
});

/* ---- 8. 頁面歷史 ---- */
const tick = () => new Promise(r => setTimeout(r, 5));
function pages() {
  const t = boot(); Object.assign(t.ctx, t.real); t.bottle({ status: 'unopened' });
  t.ctx.refreshQuota = () => {};
  t.key = () => vm.runInContext('navKey', t.ctx);
  t.ctx.modalContainer = vm.runInContext('modalContainer', t.ctx);
  return t;
}
test('頁面：開酒款由頁頂開始，返回時還原酒窖位置，再退回首頁', async () => {
  const t = pages();
  t.ctx.renderHome(); await tick();
  t.ctx.renderCellar(); await tick(); t.ctx.scrollY = 640;
  t.ctx.renderBottleDetail('b1'); await tick();
  assert.equal(t.ctx.scrollY, 0);
  t.ctx.history.back(); await tick();
  assert.deepEqual([t.key(), t.ctx.scrollY], ['cellar', 640]);
  t.ctx.history.back(); await tick();
  assert.equal(t.key(), 'home');
});
test('頁面：同一頁重畫保留位置，不增加歷史', async () => {
  const t = pages();
  t.ctx.renderCellar(); t.ctx.renderBottleDetail('b1'); await tick(); t.ctx.scrollY = 300;
  t.ctx.refreshDetail('b1'); await tick();
  assert.deepEqual([t.ctx.scrollY, t.ctx.history.depth], [300, 1]);
});
test('頁面：儲存完成時用戶已離開，不可拉回詳情頁', async () => {
  const t = pages();
  t.ctx.renderBottleDetail('b1'); t.ctx.renderCellar(); await tick();
  t.ctx.refreshDetail('b1');
  assert.equal(t.key(), 'cellar');
});
test('返回鍵：先關閉彈窗並留在原頁；載入中的彈窗不會被關閉', async () => {
  const t = pages(); let closed = 0; t.ctx.closeModal = () => { closed++; t.ctx.modalContainer.firstElementChild = null; };
  t.ctx.renderHome(); t.ctx.renderCellar();
  t.ctx.modalContainer.firstElementChild = { hasAttribute: () => false };
  t.ctx.history.back(); assert.deepEqual([closed, t.key()], [0, 'cellar']);
  t.ctx.modalContainer.firstElementChild = { hasAttribute: () => true };
  t.ctx.history.back(); assert.deepEqual([closed, t.key()], [1, 'cellar']);
  t.ctx.history.back(); assert.equal(t.key(), 'home');
});
test('返回鍵：首頁開過彈窗後，按一次就離開，不會空按', async () => {
  const t = pages(); t.ctx.renderHome(); t.ctx.ensureBackEntry();
  assert.equal(t.ctx.history.depth, 1);
  t.ctx.history.back();
  assert.equal(t.ctx.history.left, true);
});

/* ---- 9. 辨識流程 ---- */
function scanning() {
  const t = pages(); let finish;
  t.ctx.fetch = (u, o) => String(u).endsWith('/api/scan') ? new Promise((res, rej) => { finish = (st, b) => res(new Response(JSON.stringify(b), { status: st })); o.signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' }))); }) : Promise.resolve(new Response('{}'));
  t.ctx.renderHome();
  t.job = t.ctx.runScan('data:image/jpeg;base64,AAAA');
  t.finish = async (st, b) => { finish(st, b); await t.job; };
  t.failed = () => vm.runInContext('failedScan', t.ctx);
  return t;
}
test('辨識：留在畫面等候會進入詳情，返回時不會回到等候畫面', async () => {
  const t = scanning(); assert.equal(t.key(), 'scan');
  await t.finish(200, { name: 'New' });
  assert.match(t.key(), /^detail:/);
  t.ctx.history.back(); assert.equal(t.key(), 'home');
});
test('辨識：離開後在背景完成，只提示並加入酒窖', async () => {
  const t = scanning(); t.ctx.renderCellar();
  await t.finish(200, { name: 'New' });
  assert.equal(t.key(), 'cellar');
  assert.equal(t.ctx.cellar.length, 2);
  assert.ok(t.toasts.some(m => /辨識完成.*New/.test(m)));
});
test('辨識：取消後不會加入酒窖或顯示錯誤', async () => {
  const t = scanning(); vm.runInContext('cancelScan(scanRun); goBack()', t.ctx); await t.job;
  assert.deepEqual([t.key(), t.ctx.cellar.length, t.toasts.length], ['home', 1, 0]);
});
test('辨識：登出會取消進行中的辨識', async () => {
  const t = scanning(); t.ctx.openDB = async () => { throw new Error('x'); };
  await t.ctx.clearLocalCellar(); await t.job;
  assert.equal(t.ctx.cellar.length, 1);
});
test('辨識：伺服器繁忙可用同一張相重試；非酒類相片不可', async () => {
  let t = scanning(); await t.finish(503, { error: 'AI_BUSY' });
  assert.equal(t.failed(), 'data:image/jpeg;base64,AAAA'); assert.equal(t.key(), 'scan');
  t = scanning(); await t.finish(400, { error: 'NOT_ALCOHOL' });
  assert.equal(t.failed(), null);
});

/* ---- 10. 處理建議 ---- */
test('建議：按狀態顯示下一步，已完成的酒不顯示', () => {
  const t = boot(); const has = (status, key) => t.ctx.verdictActionHTML({ id: 'b1', status }, key);
  assert.match(has('unopened', 'keep'), /移至珍藏/); assert.match(has('kept', 'gift'), /標示為已饋贈/);
  for (const s of ['finished', 'gifted', 'wishlist']) assert.equal(has(s, 'gift'), '');
  assert.equal(has('kept', 'keep'), '');
});

/* ---- 11. 簡化版面 ---- */
const S = { unopened: 'now', opened: 'now', kept: 'now', finished: 'past', gifted: 'past', sold: 'past', wishlist: 'wish' };
test('酒窖：每種狀態都歸入三組之一，沒有酒會消失', () => {
  const t = pages(); const html = {};
  t.ctx.cellar = Object.keys(S).map(status => t.ctx.normalizeBottle({ id: status, status, identification: { name: 'N-' + status } }));
  for (const g of ['now', 'past', 'wish']) { t.ctx.setCellarGroup(g); html[g] = vm.runInContext('main.innerHTML', t.ctx); }
  for (const [st, g] of Object.entries(S)) for (const k in html) assert.equal(html[k].includes('>N-' + st + '<'), k === g, st + '/' + k);
});
test('詳情：每種狀態只有一個金色按鈕，並保留最愛標記', () => {
  for (const status of Object.keys(S)) {
    const t = pages(); const b = t.bottle({ status, isFavorite: true, party: { date: '2026-01-01' } });
    t.ctx.renderBottleDetail('b1');
    assert.equal(vm.runInContext('main.innerHTML', t.ctx).split('btn-primary').length - 1, 1, status);
    assert.deepEqual([b.isFavorite, b.party.date], [true, '2026-01-01']);
  }
});
test('詳情：訪客看不到任何修改或記錄按鈕', () => {
  const t = pages(); t.bottle({ tastings: [{ id: 't1', dateStr: '2026-01-01', rating: 4 }] });
  vm.runInContext('isVisitorMode = true', t.ctx); t.ctx.renderBottleDetail('b1');
  assert.doesNotMatch(vm.runInContext('main.innerHTML', t.ctx), /openAddSessionModal|openStatusSheet|openBottleMenu|deleteSession|setBuyPrice|shareSingle/);
});
test('啟動：有酒開酒窖，沒有酒開掃描', () => {
  const t = pages(); t.ctx.landing(); assert.equal(t.key(), 'cellar');
  t.ctx.cellar = []; t.ctx.landing(); assert.equal(t.key(), 'home');
});
test('返回鍵：由酒窖入「我的」再返回', async () => {
  const t = pages(); t.ctx.renderCellar(); t.ctx.renderMe(); assert.equal(t.key(), 'me');
  t.ctx.history.back(); await tick(); assert.equal(t.key(), 'cellar');
});

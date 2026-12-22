// 執行：node --test tests/   (無需安裝套件)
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
  const ctx = {
    console: { ...console, warn() {} }, URL, URLSearchParams, TextEncoder, crypto, AbortController, clearTimeout,
    setTimeout: (f, ms) => { const h = setTimeout(f, ms); h.unref?.(); return h; },
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() },
    MutationObserver: class { observe() {} },
    navigator: { onLine: true }, location: { protocol: 'http:', search: '', origin: 'http://x', pathname: '/' }, history: { replaceState() {} },
    addEventListener() {}, scrollTo() {}, scrollX: 0, scrollY: 0,
    document: Object.assign(el(), { documentElement: el(), body: el(), getElementById: id => (els[id] ??= el()), createElement: el })
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('db.js'), ctx);
  vm.runInContext(read('app.js'), ctx);
  const t = { ctx, els, store, toasts: [], asks: [], saved: 0, answers: [] };
  ctx.showToast = m => t.toasts.push(m);
  ctx.askConfirm = async m => { t.asks.push(m); return t.answers.length ? t.answers.shift() : true; };
  ctx.saveBottleToDB = async () => { t.saved++; return true; };
  for (const f of ['renderBottleDetail', 'renderExplore', 'renderSettings', 'renderHome', 'openMemoryCard', 'refreshMe', 'updateHeaderGreeting', 'openSettings']) ctx[f] = () => {};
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

/* ---- 5. 探索 ---- */
async function explore(setup) {
  const t = boot(); setup(t);
  await t.ctx.renderRealWorldPinsAndFeed();
  return { html: t.ctx.document.getElementById('explore-feed').innerHTML, pins: t.ctx.document.getElementById('geoPinsContainer').innerHTML };
}
test('探索：沒有分享時顯示空白狀態，不可出現虛構酒友', async () => {
  const r = await explore(t => t.reply(200, []));
  assert.match(r.html, /尚未有酒友公開分享/);
  assert.equal(r.pins, '');
  assert.doesNotMatch(read('app.js'), /id: 'demo-/);
});
test('探索：載入失敗與沒有分享要分開顯示', async () => {
  for (const f of [t => t.reply(500), t => t.offline()]) assert.match((await explore(f)).html, /暫時無法載入/);
});

/* ---- 6. 發布 / 收回 ---- */
function shareSetup(isPublic, bound = true) {
  const t = boot(); t.x = { id: 't1', dateStr: '2026-01-01 20:00', rating: 4, st: 'opened', isPublic };
  t.b = t.bottle({ status: 'opened', tastings: [t.x] });
  if (bound) t.store.set('bottlesense_account_bound', 'a@b.test');
  return t;
}
test('發布：未登入、斷網、被拒絕都不可標示為已公開', async () => {
  for (const [bound, f] of [[false, t => t.reply(200)], [true, t => t.offline()], [true, t => t.reply(403, { error: 'AGE_REQUIRED' })]]) {
    const t = shareSetup(false, bound); f(t);
    await t.ctx.togglePublishSession('b1', 't1');
    assert.equal(!!t.x.isPublic, false);
    assert.equal(okToast(t), false);
    assert.equal(t.toasts.length, 1);
  }
});
test('發布：成功只提示一次；待審核不可說成已發布', async () => {
  for (const [body, re] of [[{}, /已成功發布/], [{ status: 'pending' }, /審核/]]) {
    const t = shareSetup(false); t.reply(200, body);
    await t.ctx.togglePublishSession('b1', 't1');
    assert.equal(t.x.isPublic, true);
    assert.equal(t.toasts.length, 1);
    assert.match(t.toasts[0], re);
  }
});
test('收回或刪除：伺服器未確認前，保留公開標示和紀錄', async () => {
  const t = shareSetup(true); t.offline();
  await t.ctx.togglePublishSession('b1', 't1');
  await t.ctx.deleteSession('b1', 't1');
  assert.equal(t.x.isPublic, true);
  assert.equal(t.b.tastings.length, 1);
  assert.equal(okToast(t), false);
  t.reply(200); await t.ctx.togglePublishSession('b1', 't1');
  assert.equal(t.x.isPublic, false);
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

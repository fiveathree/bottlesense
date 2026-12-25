/* BottleSense app.js：全部畫面與流程。頁面：酒窖 renderCellar、掃描 renderHome、我的 renderMe、酒款詳情 renderBottleDetail */

const main = document.getElementById('main');
const modalContainer = document.getElementById('modal-container');
// 彈窗開住時鎖住背後頁面，避免 iOS 把手勢交給背景捲動
if (modalContainer) new MutationObserver(() => {
  document.documentElement.classList.toggle('modal-open', !!modalContainer.firstElementChild);
  if (modalContainer.firstElementChild) ensureBackEntry();
}).observe(modalContainer, { childList: true });
// iOS 收起鍵盤後，固定喺底部嘅導航列有時會停留喺鍵盤原本嘅位置：輸入時先隱藏導航列，
// 鍵盤收起後再顯示並輕推捲動位置，令瀏覽器重新計算位置 (只切換 class，唔追蹤鍵盤高度)
(function () {
  // 只計會叫出鍵盤的欄位；SELECT (排序選單) 不會
  const isField = el => !!el && ((el.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|range|file|color|image|hidden)$/i.test(el.type)) || el.tagName === 'TEXTAREA' || el.isContentEditable);
  const root = document.documentElement;
  let t = null;
  const settle = () => {
    if (isField(document.activeElement)) return;
    root.classList.remove('kb-open');
    window.scrollTo(window.scrollX, window.scrollY);
  };
  document.addEventListener('focusin', e => { if (isField(e.target)) { clearTimeout(t); root.classList.add('kb-open'); } });
  document.addEventListener('focusout', e => { if (isField(e.target)) { clearTimeout(t); t = setTimeout(settle, 150); } });
  // 有焦點的輸入欄被重畫移除時，iOS 不會發出 focusout，導航列會一直隱藏
  const redraw = new MutationObserver(() => { if (root.classList.contains('kb-open') && !isField(document.activeElement)) { clearTimeout(t); t = setTimeout(settle, 150); } });
  for (const el of [main, modalContainer]) if (el) redraw.observe(el, { childList: true });
  // 鍵盤收起但輸入欄仍有焦點 (例如向下掃收起) 時，等可視範圍回復全高先處理
  if (window.visualViewport) window.visualViewport.addEventListener('resize', () => {
    if (root.classList.contains('kb-open') && window.visualViewport.height >= window.innerHeight - 1) { clearTimeout(t); t = setTimeout(() => { root.classList.remove('kb-open'); window.scrollTo(window.scrollX, window.scrollY); }, 150); }
  });
})();
const cameraInput = document.getElementById('cameraInput');
const galleryInput = document.getElementById('galleryInput');


let currentView = 'home';
let currentGroup = 'now'; // 'now' 現有 | 'past' 已飲用 | 'wish' 願望
let activeFilter = 'all';
let cellarQuery = ''; // 搜尋時跨越三組，避免找不到已飲用的酒
/* ---------------- 搬遷：舊網址 (GitHub Pages) → 新網址 ----------------
   瀏覽器資料綁定網址，帶不過去；登入後由雲端還原。舊網址下架後可刪除 movedNoteHTML / goNewHome。 */
const NEW_HOME = 'https://bottlesense.fiveathree.workers.dev/';
const onOldHome = () => location.hostname === 'fiveathree.github.io';
// 分享和邀請連結一律用新網址
const appUrl = () => (onOldHome() ? NEW_HOME : location.origin + location.pathname);
function movedNoteHTML() {
  if (!onOldHome() || isVisitorMode) return '';
  const zh = currentLang === 'zh';
  const needLogin = !isSignedIn() && (window.cellar || []).length > 0;
  const text = needLogin
    ? (zh ? 'BottleSense 已搬到新網址。請先登入備份酒窖，再到新網址登入。' : 'BottleSense has moved. Sign in here first to back up your cellar, then sign in at the new address.')
    : isSignedIn() ? (zh ? 'BottleSense 已搬到新網址。以同一電郵登入，酒窖便會還原。' : 'BottleSense has moved. Sign in there with the same email to restore your cellar.')
      : (zh ? 'BottleSense 已搬到新網址。' : 'BottleSense has moved.');
  return `<p class="page-note">${text} ${needLogin
    ? `<button class="text-btn" onclick="openSettings('auth')">${zh ? '登入備份' : 'Sign in to back up'}</button>`
    : `<button class="text-btn" onclick="goNewHome()">${zh ? '前往新網址' : 'Go to new address'}</button>`}</p>`;
}
// 已登入時先確認雲端收到最新資料才離開
async function goNewHome() {
  if (isSignedIn()) {
    showToast(currentLang === 'zh' ? '正在備份至雲端…' : 'Backing up to the cloud…');
    if (!(await flushSync())) { showToast(currentLang === 'zh' ? '未能完成備份，請檢查網路後再試' : 'Backup failed, please check your connection and retry'); return; }
  }
  location.href = NEW_HOME;
}

let cellarSort = localStorage.getItem('bottlesense_sort') || 'new';

let isVisitorMode = false;
let visitorCellarData = null;

// 訪客(查看他人分享連結)只可閱讀，所有寫入動作一律攔截
function blockIfVisitor() {
  if (!isVisitorMode) return false;
  showToast(currentLang === 'zh' ? '👀 訪客模式僅供瀏覽，無法修改' : '👀 View-only: visitors cannot make changes');
  return true;
}

// ==========================================
// 繁英雙語字典系統 (i18n)
// ==========================================
let currentLang = localStorage.getItem('bottlesense_lang') || 'zh';

/* ---------------- 專屬碼管理與八維價值合理化校準 ---------------- */
function getOrCreateSyncKey() {
  let key = localStorage.getItem('bottlesense_sync_key');
  if (!key || key.trim() === '' || key === 'undefined' || key === 'null') {
    key = genStrongKey();
    localStorage.setItem('bottlesense_sync_key', key);
  }
  return key;
}


/* ---------------- API 錯誤訊息 / 登入過期 ---------------- */
function apiErrorMessage(code, data) {
  const zh = currentLang === 'zh';
  const map = {
    RATE_LIMITED: zh ? '操作太頻繁，請稍後再試' : 'Too many requests, please try later',
    RATE_LIMITED_IP: zh ? '您的網路操作太頻繁，請稍後再試' : 'Too many requests from your network',
    RATE_LIMITED_EMAIL: zh ? '此電郵一小時內發送次數已達上限' : 'Too many codes sent to this email',
    COOLDOWN: zh ? '請等約 1 分鐘後再重新發送驗證碼' : 'Please wait a minute before resending',
    INVALID_EMAIL: zh ? '電郵格式不正確' : 'Invalid email',
    QUOTA_EXCEEDED: zh
      ? (data && data.tier === 'guest' ? `本月免費 AI 辨識次數已用完 (${data.limit} 次)。登入帳號可獲更多次數。` : `本月 AI 辨識次數已用完 (${data && data.limit} 次)。`)
      : 'Monthly AI scan limit reached',
    SERVICE_BUSY: zh ? '服務今日使用量已滿，請明天再試' : 'Service is busy today, try tomorrow',
    AUTH_REQUIRED: zh ? '請先重新登入' : 'Please sign in again',
    ID_TAKEN: zh ? '此分享編號已被使用' : 'Share id already used',
    PAYLOAD_TOO_LARGE: zh ? '資料太大，無法上傳' : 'Payload too large',
    BAD_IMAGE_SIZE: zh ? '相片太大或太小，請重新拍攝' : 'Bad image size',
    AI_UPSTREAM_ERROR: zh ? 'AI 服務暫時不可用，請稍後再試' : 'AI service unavailable',
    AI_BUSY: zh ? 'AI 服務目前繁忙，請稍候一兩分鐘再試' : 'AI service is busy, please try again in a minute or two',
    INTERNAL_ERROR: zh ? '伺服器發生錯誤，請稍後再試' : 'Server error, please try again later',
    NETWORK_ERROR: zh ? '網絡連線失敗，請檢查網絡後再試' : 'Network error, please check your connection',
    TIMEOUT: zh ? '等候時間過長，請稍後再試' : 'This is taking too long, please try again later',
    AI_NOT_CONFIGURED: zh ? 'AI 服務尚未設定' : 'AI not configured',
    CELLAR_TOO_LARGE: zh ? '酒窖資料太大，請聯絡開發者' : 'Cellar too large',
    UNDER_AGE: zh ? `未滿 ${(data && data.minAge) || 18} 歲不可使用本服務` : 'You must be of legal drinking age',
    BIRTHDAY_REQUIRED: zh ? '請填寫有效生日' : 'Please enter a valid birthday',
    AGE_REQUIRED: zh ? '請先在設定填寫生日（需年滿 18 歲）才可公開發布' : 'Please set your birthday (18+) in Settings to publish',
    CONTENT_REJECTED: zh ? '內容未能通過審查，未能公開發布' : 'Content rejected',
    NOT_ALCOHOL_IMAGE: zh ? '相片似乎不是酒類，請使用酒瓶或酒標相片發布' : 'Photo does not look like an alcoholic drink',
    NOT_ALCOHOL: zh ? '這張相片似乎不是酒瓶或酒標，請重新拍攝（不會扣除額度）' : 'This does not look like a bottle or label (not counted)',
    TEMP_BLOCKED: zh ? '嘗試次數過多，辨識功能暫停 24 小時' : 'Scanning paused for 24 hours',
    BANNED: zh ? '此帳號已被限制，如有疑問請聯絡我們' : 'Account restricted',
    KEY_MISMATCH: zh ? '登入狀態異常，請重新登入' : 'Session mismatch, please sign in again',
    CODE_INVALID: zh ? '兌換碼無效' : 'Invalid code',
    CODE_EXPIRED: zh ? '兌換碼已過期' : 'Code expired',
    CODE_USED_UP: zh ? '兌換碼已被領完' : 'Code fully redeemed',
    CODE_ALREADY: zh ? '您已使用過此兌換碼' : 'You already redeemed this code',
  };
  if (code && map[code]) return map[code];
  if (code && /^EMAIL_SEND_FAILED/.test(code)) return (zh ? '驗證郵件發送失敗：' : 'Email failed: ') + code.replace('EMAIL_SEND_FAILED: ', '');
  return code || '';
}

let _authExpiredShown = false;
// 登入已過期 / 舊版帳號需重新登入：保留本機資料，登出登入狀態，重新驗證後會與雲端合併
function handleAuthExpired() {
  if (_authExpiredShown) return;
  const email = localStorage.getItem('bottlesense_account_bound');
  if (!email) return;
  _authExpiredShown = true;
  setSyncStatus('auth');
  setSessionToken('');
  localStorage.removeItem('bottlesense_account_bound');
  authFlowState = { step: 'email', email, name: '' };
  showToast(currentLang === 'zh' ? '🔒 為保障安全，請重新以電郵登入一次（本機酒款會自動合併）' : '🔒 Please sign in again (local bottles will be merged)');
  setTimeout(() => { try { openSettings('auth'); } catch (e) {} }, 600);
}


async function logoutAllDevices() {
  if (!(await askConfirm(currentLang === 'zh' ? '登出所有裝置並更換同步碼？\n其他裝置需重新登入；您之前分享出去的酒櫃連結會失效，需重新分享。' : 'Sign out all devices and rotate your sync key?\nOther devices must sign in again; previous share links will stop working.', { title: currentLang === 'zh' ? '登出所有裝置' : 'Sign out everywhere', ok: currentLang === 'zh' ? '確認登出' : 'Sign out', danger: true }))) return;
  try {
    const res = await apiFetch('/api/auth/logout-all', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(apiErrorMessage(data.error));
    localStorage.setItem('bottlesense_sync_key', data.syncKey);
    setSessionToken(data.token);
    showToast(currentLang === 'zh' ? '✓ 已登出所有其他裝置並更換同步碼' : '✓ Signed out everywhere');
    syncToCloudKV();
  } catch (e) { showToast((currentLang === 'zh' ? '操作失敗：' : 'Failed: ') + e.message); }
}

// 嚴格修正八維評分：大眾量產啤酒/即飲平價酒杜絕虛高收藏分
function calibrateValueMap(vm, category = '', name = '') {
  if (!vm || typeof vm !== 'object') return {};
  const res = { ...vm };
  const cat = (category || '').toLowerCase();
  const n = (name || '').toLowerCase();

  const isBeer = cat.includes('啤酒') || cat.includes('beer') || cat.includes('lager') || cat.includes('ale') || cat.includes('ipa') || n.includes('yebisu') || n.includes('beer') || n.includes('啤酒') || n.includes('喜力') || n.includes('百威') || n.includes('asahi') || n.includes('kirin') || n.includes('sapporo');

  if (isBeer) {
    // 啤酒為日常快消飲品，絕無高額收藏空間
    // 收藏價值 (cv)：大眾商業啤酒合理評分為 10-18 分，杜絕 70+ 分荒謬評分
    if (Number(res.cv || 0) > 25) res.cv = 15;
    // 保存價值 (sto)：啤酒建議 6-9 個月內趁鮮飲用完畢，保存價值低
    if (Number(res.sto || 0) > 35) res.sto = 25;
    // 市場價值 (mv)：大眾平價罐裝/瓶裝
    if (Number(res.mv || 0) > 40) res.mv = 25;
    // 飲用價值與配餐價值為啤酒強項 (75-85)
    if (!res.dv || Number(res.dv) < 60) res.dv = 80;
    if (!res.pv || Number(res.pv) < 60) res.pv = 82;
    if (!res.ql || Number(res.ql) < 60) res.ql = 78;
    if (Number(res.sv || 0) > 70) res.sv = 55;
    if (Number(res.gv || 0) > 50) res.gv = 30;
  }

  return res;
}


const I18N = {
  zh: {
    nav_scan: "掃描",
    nav_cellar: "酒窖",
    nav_me: "我的",
    group_now: "現有",
    group_past: "已飲用",
    group_wish: "願望",
    hero_title: "識酒，更識珍酒",
    hero_desc: "拍攝酒標，AI 即時鑑識<br>該開、該飲、該藏或是該贈，為您決定",
    choose_album: "從相簿選照片",
    space_cooler: "未開",
    space_wood: "已開",
    space_bar: "飲盡",
    space_kept: "珍藏",
    space_gift: "饋贈",
    space_wish: "願望",
    filter_all: "全部",
    edit_info: "編輯資料",
    btn_add_log: "記錄品鑑",
    no_logs: "尚未有品鑑紀錄。",
    btn_remove: "從酒窖移除",
    zoom_label: "縮放:",
    analyzing_title: "正在辨識酒標",
    analyzing_desc: "AI 正在分析酒款、年份及產區…",
    btn_close: "關閉",
    copied_toast: "✓ 已複製專屬連結至剪貼簿！",
    confirm_delete: "確定要從酒庫移除這瓶酒？",
    btn_cancel: "取消",
    btn_full_scan: "全圖辨識",
    btn_focus_scan: "對焦辨識"
  },
  en: {
    nav_scan: "Scan",
    nav_cellar: "Cellar",
    nav_me: "Me",
    group_now: "In cellar",
    group_past: "Enjoyed",
    group_wish: "Wishlist",
    hero_title: "Know what to do with it",
    hero_desc: "Snap the label for an instant AI appraisal<br>Open, drink, keep or gift - decided for you",
    choose_album: "Upload from Photos",
    space_cooler: "Sealed",
    space_wood: "Opened",
    space_bar: "Finished",
    space_kept: "Treasured",
    space_gift: "Gifted",
    space_wish: "Wishlist",
    filter_all: "All",
    edit_info: "Edit details",
    btn_add_log: "Log a tasting",
    no_logs: "No tasting notes yet.",
    btn_remove: "Remove from cellar",
    zoom_label: "Zoom:",
    analyzing_title: "Analyzing Bottle Label",
    analyzing_desc: "AI is identifying vintage, origin & flavor map…",
    btn_close: "Close",
    copied_toast: "✓ Link copied to clipboard!",
    confirm_delete: "Are you sure you want to remove this bottle from cellar?",
    btn_cancel: "Cancel",
    btn_full_scan: "Full photo",
    btn_focus_scan: "This view",
    confirm_delete: "Are you sure you want to remove this bottle?"
  }
};

function t(k) { return I18N[currentLang]?.[k] || I18N['zh'][k] || k; }

function applyStaticI18n() {
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (key) el.innerHTML = t(key);
  });
  document.documentElement.lang = currentLang === 'zh' ? 'zh-Hant' : 'en';
  if (typeof setSyncStatus === 'function') setSyncStatus(window._syncState || 'ok');
}

function toggleLanguage() {
  currentLang = currentLang === 'zh' ? 'en' : 'zh';
  localStorage.setItem('bottlesense_lang', currentLang);
  applyStaticI18n();
  if (window._detailId && (window.cellar || []).some(x => String(x.id) === String(window._detailId))) renderBottleDetail(window._detailId);
  else if (navKey === 'scan' && scanScreen) scanScreen();
  else rerenderPage();
}
// 重畫目前所在的主頁 (詳情與辨識畫面除外)
function rerenderPage() { ({ cellar: renderCellar, home: renderHome, me: renderMe })[currentView]?.(); }
function landing() { ((window.cellar || []).length ? renderCellar : renderHome)(); }

/* ---- elegant confirm dialog (replaces browser confirm/alert) ---- */
function askConfirm(message, o) {
  o = o || {};
  const zh = currentLang === 'zh';
  return new Promise(resolve => {
    const old = document.getElementById('dlg-overlay'); if (old) old.remove();
    const ov = document.createElement('div');
    ov.id = 'dlg-overlay'; ov.className = 'dlg-overlay';
    const msg = String(message || '').replace(/^\u26a0\ufe0f?\s*/, '');
    ov.innerHTML = `
      <div class="dlg-card ${o.danger ? 'dlg-danger' : ''}" role="alertdialog" aria-modal="true">
        <div class="dlg-orn"><span></span><i></i><span></span></div>
        <div class="dlg-title">${esc(o.title || (zh ? '請確認' : 'Please confirm'))}</div>
        <div class="dlg-msg">${esc(msg).replace(/\n/g, '<br>')}</div>
        <div class="dlg-actions">
          ${o.single ? '' : `<button class="dlg-btn dlg-cancel">${esc(o.cancel || (zh ? '取消' : 'Cancel'))}</button>`}
          <button class="dlg-btn dlg-ok">${esc(o.ok || (zh ? '確定' : 'OK'))}</button>
        </div>
      </div>`;
    const done = v => { document.removeEventListener('keydown', onKey); ov.classList.add('out'); setTimeout(() => ov.remove(), 160); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') done(false); };
    document.addEventListener('keydown', onKey);
    ov.addEventListener('click', e => { if (e.target === ov && !o.single) done(false); });
    ov.querySelector('.dlg-ok').onclick = () => done(true);
    const c = ov.querySelector('.dlg-cancel'); if (c) c.onclick = () => done(false);
    document.body.appendChild(ov);
    setTimeout(() => { const b = ov.querySelector('.dlg-ok'); if (b) b.focus(); }, 30);
  });
}

function showToast(msg) {
  const container = document.getElementById('toast-container');
  const div = document.createElement('div');
  div.className = 'toast';
  div.textContent = msg;
  container.appendChild(div);
  setTimeout(() => div.remove(), 2500);
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[c]));

// 放入 onclick="f('...')" 的值一律用 jsArg：esc 的 &#39; 在屬性內會被瀏覽器還原成引號，擋不住跳出字串
const jsArg = (v) => String(v ?? '').replace(/[^\w.-]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

const uid = () => 'btl-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2,8);

function safeIdentification(b) { return b?.identification || {}; }
function bottleName(b) { const x = safeIdentification(b); return x.name || x.brand || x.productName || b?.name || (currentLang === 'zh' ? '未辨識酒款' : 'Unidentified Bottle'); }
function bottleCategory(b) { const x = safeIdentification(b); return x.category || b?.tags?.category || (currentLang === 'zh' ? '酒類' : 'Liquor'); }
function bottleCountry(b) { const x = safeIdentification(b); return x.country || b?.tags?.country || ''; }
function bottleRegion(b) { const x = safeIdentification(b); return x.region || b?.tags?.region || ''; }
const DZ_EN = {
  '紅酒':'Red Wine','白酒':'White Wine','氣泡酒':'Sparkling','威士忌':'Whisky','清酒':'Sake','啤酒':'Beer','琴酒':'Gin','蘭姆酒':'Rum','白蘭地':'Brandy','泡盛':'Awamori','利口酒':'Liqueur','其他':'Other','酒類':'Liquor','燒酎':'Shochu','伏特加':'Vodka','龍舌蘭':'Tequila','梅酒':'Plum Wine','黃酒':'Huangjiu','白酒(烈酒)':'Baijiu',
  '蘇格蘭':'Scotland','日本':'Japan','法國':'France','意大利':'Italy','義大利':'Italy','西班牙':'Spain','美國':'USA','台灣':'Taiwan','臺灣':'Taiwan','香港':'Hong Kong','德國':'Germany','澳洲':'Australia','澳大利亞':'Australia','智利':'Chile','阿根廷':'Argentina','紐西蘭':'New Zealand','葡萄牙':'Portugal','中國':'China','韓國':'Korea','愛爾蘭':'Ireland','英國':'UK','英格蘭':'England','加拿大':'Canada','南非':'South Africa','墨西哥':'Mexico','古巴':'Cuba','泰國':'Thailand','奧地利':'Austria','瑞士':'Switzerland','希臘':'Greece','匈牙利':'Hungary','牙買加':'Jamaica','巴貝多':'Barbados','委內瑞拉':'Venezuela','瓜地馬拉':'Guatemala','荷蘭':'Netherlands','比利時':'Belgium','捷克':'Czechia','波蘭':'Poland','俄羅斯':'Russia','印度':'India','越南':'Vietnam','新加坡':'Singapore','未知':'Unknown','未知產區':'Unknown',
  '波爾多':'Bordeaux','勃艮第':'Burgundy','香檳':'Champagne','香檳區':'Champagne','納帕':'Napa Valley','納帕谷':'Napa Valley','山崎':'Yamazaki','斯貝賽':'Speyside','宜蘭':'Yilan','沖繩':'Okinawa','里奧哈':'Rioja','杜埃羅':'Duero','托斯卡納':'Tuscany','皮埃蒙特':'Piedmont','隆河谷':'Rhone Valley','盧瓦爾河谷':'Loire Valley','阿爾薩斯':'Alsace','巴羅薩':'Barossa','馬爾堡':'Marlborough','山口':'Yamaguchi','新潟':'Niigata','兵庫':'Hyogo','京都':'Kyoto','北海道':'Hokkaido','艾雷島':'Islay','高地':'Highlands','低地':'Lowlands','坎貝爾鎮':'Campbeltown','島嶼':'Islands','肯塔基':'Kentucky','田納西':'Tennessee','里奧哈/杜埃羅':'Rioja / Duero','無年份':'NV','梅多克':"Medoc",'聖愛美濃':"Saint-Emilion",'波美侯':"Pomerol",'格拉夫':"Graves",'蘇玳':"Sauternes",'夏布利':"Chablis",'薄酒萊':"Beaujolais",'金丘':"Cote d'Or",'馬貢':"Maconnais",'普羅旺斯':"Provence",'朗格多克':"Languedoc",'巴羅洛':"Barolo",'巴巴瑞斯科':"Barbaresco",'奇揚地':"Chianti",'蒙塔爾奇諾':"Montalcino",'威尼托':"Veneto",'西西里':"Sicily",'索諾瑪':"Sonoma",'威拉米特':"Willamette",'巴羅薩谷':"Barossa Valley",'麥克拉倫谷':"McLaren Vale",'獵人谷':"Hunter Valley",'中奧塔哥':"Central Otago",'霍克斯灣':"Hawke's Bay",'蘇格蘭高地':"Scottish Highlands",'高地':"Highlands",'斯貝賽':"Speyside",'艾雷島':"Islay",'艾雷':"Islay",'坎貝爾鎮':"Campbeltown",'奧克尼':"Orkney",'斯凱島':"Skye",'白州':"Hakushu",'余市':"Yoichi",'宮城峽':"Miyagikyo",'秩父':"Chichibu",'山梨':"Yamanashi",'新潟':"Niigata",'廣島':"Hiroshima",'福岡':"Fukuoka",'九州':"Kyushu",'東京':"Tokyo",'大阪':"Osaka",'噶瑪蘭':"Kavalan",'南投':"Nantou",'台北':"Taipei",'葡萄酒':"Wine",'產區':"Region",'貴州':"Guizhou",'茅台':"Moutai",'四川':"Sichuan",'山東':"Shandong",'寧夏':"Ningxia",'摩澤爾':"Mosel",'萊茵高':"Rheingau",'杜羅河':"Douro",'波特':"Porto",'馬德拉':"Madeira",'赫雷斯':"Jerez",'加泰隆尼亞':"Catalonia",'普里奧拉特':"Priorat",'納瓦拉':"Navarra",'加州':"California",'華盛頓州':"Washington State",'俄勒岡':"Oregon",'紐約':"New York",'肯塔基':"Kentucky",'田納西':"Tennessee",'蘇格蘭':"Scotland",'愛爾蘭':"Ireland",'日本':"Japan",'台灣':"Taiwan",'法國':"France",'義大利':"Italy",'意大利':"Italy",'西班牙':"Spain",'德國':"Germany",'美國':"USA",'澳洲':"Australia",'紐西蘭':"New Zealand",'智利':"Chile",'阿根廷':"Argentina",'南非':"South Africa",'葡萄牙':"Portugal",'奧地利':"Austria",'中國':"China",'韓國':"Korea",'英國':"UK",'加拿大':"Canada",'墨西哥':"Mexico",'古巴':"Cuba",'牙買加':"Jamaica",'荷蘭':"Netherlands",'比利時':"Belgium",'瑞士':"Switzerland",'希臘':"Greece",'泰國':"Thailand",'越南':"Vietnam",'新加坡':"Singapore",'無年份':"NV",'年份':"Vintage"
};
function dz(x) {
  const v = String(x == null ? '' : x);
  if (currentLang === 'zh' || !v) return v;
  if (DZ_EN[v]) return DZ_EN[v];
  if (!window._dzKeys) window._dzKeys = Object.keys(DZ_EN).sort((a, b) => b.length - a.length);
  let out = v;
  window._dzKeys.forEach(k => { if (out.includes(k)) out = out.split(k).join(' ' + DZ_EN[k] + ' '); });
  out = out.replace(/(\d)\s*年代/g, "$1s").replace(/(\d)\s*年/g, '$1');
  out = out.replace(/約\s*/g, 'c. ').replace(/\s*[・·]\s*/g, ' · ').replace(/\s*\/\s*/g, ' / ');
  return out.replace(/\s+/g, ' ').replace(/\s+([,，、])/g, '$1').trim();
}
function bottleCountryDisp(b) { const x = safeIdentification(b); return currentLang === 'en' && x.country_en ? x.country_en : dz(bottleCountry(b)); }
function bottleRegionDisp(b) { const x = safeIdentification(b); return currentLang === 'en' && x.region_en ? x.region_en : dz(bottleRegion(b)); }
function bottleVintage(b) { const x = safeIdentification(b); return x.vintage || b?.tags?.vintage || (currentLang === 'zh' ? '無年份' : 'NV'); }
function bottleImage(b) { return b?.image || b?.imageData || b?.photo || b?.imageUrl || ''; }

function categoryEmoji(c) {
  return ({
    '紅酒':'🍷','白酒':'🥂','威士忌':'🥃','清酒':'🍶','氣泡酒':'🥂','啤酒':'🍺','琴酒':'🍸','蘭姆酒':'🥃','白蘭地':'🥃','泡盛':'🍶','利口酒':'🍹',
    'Wine':'🍷','Whisky':'🥃','Whiskey':'🥃','Sake':'🍶','Champagne':'🥂','Beer':'🍺','Gin':'🍸','Rum':'🥃','Brandy':'🥃'
  })[c] || '🍾';
}

/* ---------------- 頁面歷史：手機返回鍵、返回時還原捲動位置 ---------------- */
// navKey：'cellar' | 'home'（掃描）| 'me' | 'scan'（辨識中） | 'detail:<id>'；每頁在 render 開始時呼叫 enterView
let navKey = null, navDepth = 0, navPop = null;
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

function enterView(key) {
  const y = navPop ? (navPop.y || 0) : key === navKey ? window.scrollY : 0;
  if (!navPop && key !== navKey) {
    if (navKey === null) { navDepth = (history.state && history.state.d) || 0; history.replaceState({ v: key, d: navDepth }, ''); }
    else if (navKey === 'scan') history.replaceState({ v: key, d: navDepth }, ''); // 辨識畫面不留在歷史
    else pushEntry(key);
  }
  main.classList.toggle('same-page', key === navKey); // 同頁重畫不再播放淡入
  navKey = key;
  queueMicrotask(() => { if (navKey === key) window.scrollTo(0, y); }); // 等 render 寫入內容後才捲動
}
function pushEntry(key) {
  history.replaceState({ ...history.state, y: window.scrollY }, '');
  history.pushState({ v: key, d: ++navDepth }, '');
}
// 在第一頁打開彈窗時補一格歷史，否則返回鍵會直接離開 App
function ensureBackEntry() { if (navKey && navDepth === 0) pushEntry(navKey); }
// 返回鍵先處理最上層的視窗；載入中、年齡確認等不可略過的彈窗只會攔住返回
function closeTopLayer() {
  const dlg = document.getElementById('dlg-overlay');
  if (dlg && !dlg.classList.contains('out')) { (dlg.querySelector('.dlg-cancel') || dlg.querySelector('.dlg-ok')).click(); return true; }
  if (document.getElementById('crop-modal').style.display !== 'none') { closeCropModal(); return true; }
  const ov = modalContainer.firstElementChild;
  if (ov && ov.hasAttribute('onclick')) closeModal();
  return !!ov;
}
window.addEventListener('popstate', e => {
  if (closeTopLayer()) { history.pushState({ v: navKey, d: navDepth }, ''); return; }
  const s = e.state || {};
  if (s.v && s.v === navKey) { navDepth = s.d || 0; history.back(); return; } // 補上的那一格：直接再退一步
  navPop = s;
  navDepth = navPop.d || 0;
  const v = navPop.v || 'home';
  try {
    if (v.startsWith('detail:')) renderBottleDetail(v.slice(7));
    else if (v === 'cellar') renderCellar();
    else if (v === 'me') renderMe();
    else renderHome();
  } finally { navPop = null; }
});
function goBack() {
  if (navDepth > 0) history.back();
  else landing();
}
// 儲存或連線完成後更新詳情頁；用戶已離開就不可把他拉回來
function refreshDetail(id) { if (navKey === 'detail:' + id) renderBottleDetail(id); }

function setActiveNav(id) {
  document.querySelectorAll('.navbtn').forEach(x => x.classList.remove('active'));
  const el = document.getElementById(id);
  if (el) el.classList.add('active');
}

function normalizeBottle(b) {
  const x = b || {};
  x.id = x.id || uid();
  x.status = x.status || 'unopened';
  x.identification = x.identification || {};
  x.tags = x.tags || {
    category: bottleCategory(x),
    vintage: bottleVintage(x),
    country: bottleCountry(x),
    region: bottleRegion(x)
  };
  x.tastings = Array.isArray(x.tastings) ? x.tastings : [];
  x.isFavorite = !!x.isFavorite;
  x.addedAt = x.addedAt || Date.now();
  return x;
}

async function refreshCellar() {
  if (typeof loadCellarWithMigration === 'function') {
    await loadCellarWithMigration();
  }
  window.cellar = Array.isArray(window.cellar) ? window.cellar.map(normalizeBottle) : [];
  return window.cellar;
}


function goHome() {
  if (isVisitorMode) exitVisitorMode(renderHome); else renderHome();
}

/* ---------------- 首頁 6 格齊整佈局 (含隨機賞味) ---------------- */
function quotaCache() {
  try { return JSON.parse(localStorage.getItem('bottlesense_quota') || 'null'); } catch (e) { return null; }
}
function quotaBarHTML(q) {
  const zh = currentLang === 'zh';
  const guest = !localStorage.getItem('bottlesense_account_bound');
  const c = q || quotaCache() || { tier: guest ? 'guest' : 'free', used: 0, limit: guest ? 8 : 40, bonus: 0 };
  const left = Math.max(0, c.limit - c.used) + (c.bonus || 0);
  const total = Math.max(1, c.limit + (c.bonus || 0));
  const pct = Math.max(0, Math.min(100, Math.round((left / total) * 100)));
  return `
    <div class="quota-head">
      <span>${zh ? '本月 AI 鑑識額度' : 'Monthly AI scans'}</span>
      <span><b>${left}</b> / ${total} ${zh ? '次' : ''}</span>
    </div>
    <div class="quota-track"><div class="quota-fill" style="width:${pct}%"></div></div>
    ${guest ? `<div class="quota-note">${zh ? '登入後可獲得更多額度' : 'Sign in for more scans'}</div>` : ''}`;
}
async function refreshQuota() {
  try {
    const res = await apiFetch('/api/quota');
    if (!res.ok) return;
    const q = await res.json();
    localStorage.setItem('bottlesense_quota', JSON.stringify(q));
    const el = document.getElementById('quotaBar');
    if (el) el.innerHTML = quotaBarHTML(q);
  } catch (e) {}
}

function renderHome() {
  enterView('home');
  window._detailId = null;
  currentView = 'home';
  setActiveNav('nav-home');
  const zh = currentLang === 'zh';

  main.innerHTML = `
    <div class="view home-wrap">
      <div class="wordmark">BOTTLE<span>.</span></div>
      <section class="scan-hero home-hero">
        <h1 class="hero-slogan ${zh ? 'hero-zh' : 'hero-en'}">${t('hero_title')}</h1>
        <p>${t('hero_desc')}</p>
        <div class="scan-center-box">
          <button class="scan-btn" onclick="openCamera()" aria-label="Scan Bottle">
            <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 17.5a3.5 3.5 0 0 1 3.5-3.5h3.2c.8 0 1.5-.4 1.9-1.1l1.1-1.8c.4-.7 1.1-1.1 1.9-1.1h6.8c.8 0 1.5.4 1.9 1.1l1.1 1.8c.4.7 1.1 1.1 1.9 1.1h3.2A3.5 3.5 0 0 1 39 17.5v15A3.5 3.5 0 0 1 35.5 36h-23A3.5 3.5 0 0 1 9 32.5z"/>
              <circle cx="24" cy="25" r="7.2"/>
              <circle cx="24" cy="25" r="3.4" opacity="0.7"/>
              <path d="M33 18.6h1.8" />
              <path d="M21.6 22.4a3.6 3.6 0 0 1 2.4-1" opacity="0.8"/>
            </svg>
          </button>
          <div style="display:flex; justify-content:center; gap:20px;"><button class="text-btn" onclick="openGallery()">${t('choose_album')}</button><button class="text-btn" onclick="openManualAdd('unopened')">${zh ? '手動輸入' : 'Enter by hand'}</button></div>
          ${failedScan ? `<button class="btn btn-ghost btn-sm" style="margin-top:14px;" onclick="runScan(failedScan)">${zh ? '重試上次未完成的相片' : 'Retry the last photo'}</button>` : ''}
        </div>
      </section>

      <div class="quota-bar" id="quotaBar">${quotaBarHTML()}</div>
      ${movedNoteHTML()}
    </div>
  `;
  refreshQuota();
}




/* ---------------- AI 下一支推薦 ---------------- */
function recoPayload() {
  const c = window.cellar || [];
  const usd = b => (b.buy && Number(b.buy.amt) > 0 && CUR_RATE[b.buy.cur]) ? Number(b.buy.amt) / CUR_RATE[b.buy.cur] : 0;
  const owned = c.filter(b => b.status !== 'wishlist');
  return {
    lang: currentLang,
    bottles: owned.slice(0, 80).map(b => ({
      n: bottleName(b), c: bottleCategory(b), k: bottleCountry(b), r: bottleRegion(b),
      v: (String(bottleVintage(b)).match(/(19|20)\d{2}/) || [''])[0], s: b.status,
      star: b.personalRating || 0, usd: usd(b), nt: (b.tastings || []).length
    })),
    wish: c.filter(b => b.status === 'wishlist').map(b => bottleName(b))
  };
}
function recoSig(pl) { return pl.lang + '|' + pl.bottles.length + '|' + pl.wish.length + '|' + pl.bottles.map(b => b.s + b.star).join('').length + '|' + (window.cellar || []).reduce((m, b) => Math.max(m, b.addedAt || 0), 0); }
async function openRecommend(force) {
  if (blockIfVisitor()) return;
  const zh = currentLang === 'zh';
  const pl = recoPayload();
  if (pl.bottles.length < 2) { showToast(zh ? '酒窖至少要有 2 支酒，AI 才能分析口味' : 'Add at least 2 bottles so AI can learn your taste'); return; }
  const sig = recoSig(pl);
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem('bottlesense_reco') || 'null'); } catch (e) {}
  if (!force && cached && cached.sig === sig && cached.data) { showRecoModal(cached.data); return; }
  modalContainer.innerHTML = `<div class="modal-overlay"><div class="modal-card reco-card" role="dialog" aria-modal="true"><div class="reco-loading"><div class="reco-spin"></div><div>${zh ? 'AI 正在分析你的酒窖…' : 'Analysing your cellar…'}</div><small>${zh ? '約需 10 至 20 秒' : 'about 10-20 seconds'}</small></div></div></div>`;
  try {
    const res = await apiFetch('/api/recommend', { method: 'POST', body: JSON.stringify(pl) });
    let data = {}; try { data = await res.json(); } catch (e) {}
    if (!res.ok) throw new Error(apiErrorMessage(data.error, data) || `Error (${res.status})`);
    try { localStorage.setItem('bottlesense_reco', JSON.stringify({ sig, t: Date.now(), data })); } catch (e) {}
    showRecoModal(data);
  } catch (err) {
    if (cached && cached.data) { showRecoModal(cached.data); showToast(err.message || (zh ? '分析失敗' : 'Failed')); return; }
    modalContainer.innerHTML = `<div class="modal-overlay" onclick="closeModal()"><div class="modal-card reco-card" onclick="event.stopPropagation()"><div class="reco-loading"><div>${esc(err.message || (zh ? '分析失敗，請稍後再試' : 'Something went wrong'))}</div></div><button class="btn btn-ghost btn-block" onclick="closeModal()">${zh ? '關閉' : 'Close'}</button></div></div>`;
  }
}
function showRecoModal(d) {
  const zh = currentLang === 'zh', cur = priceCur();
  window._recoPicks = d.picks || [];
  const tagTxt = t0 => ({ '安全牌': zh ? '安全牌' : 'Safe bet', '小跳躍': zh ? '小跳躍' : 'Stretch', '高性價比': zh ? '高性價比' : 'Best value' })[t0] || esc(t0);
  const place = p => [currentLang === 'en' ? (p.country_en || dz(p.country)) : p.country, currentLang === 'en' ? (p.region_en || dz(p.region)) : p.region].filter(Boolean).join(' ・ ');
  const added = new Set((window.cellar || []).filter(b => b.status === 'wishlist').map(b => bottleName(b).toLowerCase()));
  modalContainer.innerHTML = `
    <div class="modal-overlay" onclick="closeModal()">
      <div class="modal-card reco-card" role="dialog" aria-modal="true" onclick="event.stopPropagation()">
        <div class="reco-top"><div class="reco-title">${zh ? '下一支，試這些' : 'Try these next'}</div><button type="button" class="sess-x" aria-label="close" onclick="closeModal()">&times;</button></div>
        ${d.summary ? `<div class="reco-sum">${esc(d.summary)}</div>` : ''}
        ${(d.picks || []).map((p, i) => `
          <div class="reco-pick">
            <div class="reco-row">
            <div class="reco-img" id="reco-img-${i}">${p.img ? `<img src="${esc(p.img)}" alt="" loading="lazy">` : `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3h4v4.2c0 .8.5 1.3 1.2 2A5 5 0 0 1 16.5 12.5V19a2 2 0 0 1-2 2h-5a2 2 0 0 1-2-2v-6.5a5 5 0 0 1 1.3-3.3c.7-.7 1.2-1.2 1.2-2z"/><path d="M8.5 14h7M8.5 17.5h7"/></svg>`}</div>
            <div class="reco-body">
            <div class="reco-pick-head"><span class="reco-tag reco-tag-${i}">${tagTxt(p.tag)}</span>${p.price_usd ? `<span class="reco-price">${fmtMoney(p.price_usd[0], cur)} - ${fmtMoney(p.price_usd[1], cur).replace(CUR_SYM[cur], '')}</span>` : ''}</div>
            <div class="reco-name">${esc(p.name)}${p.vintage && p.vintage !== 'NV' ? ` <span class="reco-vin">${esc(p.vintage)}</span>` : ''}</div>
            <div class="reco-meta">${esc([p.producer, place(p)].filter(Boolean).join(' ・ '))}</div>
            <div class="reco-why">${esc(p.why)}</div>
            <div id="reco-credit-${i}">${commonsCreditHTML(p.img)}</div>
            </div></div>
            <button class="btn btn-ghost btn-sm reco-add" id="reco-add-${i}" ${added.has(String(p.name).toLowerCase()) ? 'disabled' : ''} onclick="addRecoToWishlist(${i})">${added.has(String(p.name).toLowerCase()) ? (zh ? '已在願望清單' : 'In wishlist') : (zh ? '加入願望清單' : 'Add to wishlist')}</button>
          </div>`).join('')}
        <div class="reco-foot">${zh ? 'AI 依你的酒窖屬性推薦，價格僅供參考。' : 'AI suggestions from your cellar attributes; prices are estimates.'} <a href="javascript:void(0)" onclick="openRecommend(true)">${zh ? '重新分析' : 'Re-analyse'}</a></div>
      </div>
    </div>`;
  loadRecoImages();
}
// 維基共享資源的相片多數要求標示作者與授權；檔案頁列明兩者，所以附上連結
function commonsCreditHTML(url) {
  const m = String(url || '').match(/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/(?:thumb\/)?\w\/\w\w\/([^/?#]+)/);
  return m ? `<a class="muted" href="https://commons.wikimedia.org/wiki/File:${esc(m[1])}" target="_blank" rel="noopener">${currentLang === 'zh' ? '相片：維基共享資源（作者與授權）' : 'Photo: Wikimedia Commons (author and licence)'}</a>` : '';
}
async function loadRecoImages() {
  const picks = window._recoPicks || [];
  await Promise.all(picks.map(async (p, i) => {
    if (p.img !== undefined) return;
    try {
      const res = await fetch(`${WORKER_API_URL}/api/bottle-image`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: p.name, producer: p.producer }) });
      const o = res.ok ? await res.json() : {};
      p.img = o.url || '';
    } catch (e) { p.img = ''; }
    const box = document.getElementById('reco-img-' + i);
    if (box && p.img) box.innerHTML = `<img src="${esc(p.img)}" alt="">`;
    const credit = document.getElementById('reco-credit-' + i);
    if (credit) credit.innerHTML = commonsCreditHTML(p.img);
  }));
  try { const c = JSON.parse(localStorage.getItem('bottlesense_reco') || 'null'); if (c && c.data) { c.data.picks = picks; localStorage.setItem('bottlesense_reco', JSON.stringify(c)); } } catch (e) {}
}
async function addRecoToWishlist(i) {
  const p = (window._recoPicks || [])[i]; if (!p) return;
  const ident = { name: p.name, producer: p.producer, category: p.category, country: p.country, region: p.region, country_en: p.country_en, region_en: p.region_en, vintage: p.vintage || 'NV' };
  const nb = normalizeBottle({
    id: uid(), identification: ident, image: p.img || '',
    scan: { ...ident, price: p.price_usd ? { retail_usd: p.price_usd, conf: 'low' } : undefined },
    tags: { category: p.category, vintage: p.vintage || 'NV', country: p.country, region: p.region },
    tastings: [], isFavorite: false, status: 'wishlist', addedAt: Date.now()
  });
  window.cellar.unshift(nb);
  await saveBottleToDB(nb);
  const btn = document.getElementById('reco-add-' + i);
  if (btn) { btn.disabled = true; btn.textContent = currentLang === 'zh' ? '已在願望清單' : 'In wishlist'; }
  showToast(currentLang === 'zh' ? '✓ 已加入願望清單' : '✓ Added to wishlist');
}

/* ---------------- 酒窖 ---------------- */
const svgIcon = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  back: svgIcon('<path d="M19 12H5M11 6l-6 6 6 6"/>'),
  share: svgIcon('<path d="M12 15V3M8 7l4-4 4 4M5 12v8h14v-8"/>'),
  more: svgIcon('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
  down: svgIcon('<path d="m6 9 6 6 6-6"/>'),
  next: svgIcon('<path d="m9 6 6 6-6 6"/>')
};
const STATUS_LABEL = { unopened: 'space_cooler', opened: 'space_wood', kept: 'space_kept', finished: 'space_bar', gifted: 'space_gift', wishlist: 'space_wish' };
const statusName = st => t(STATUS_LABEL[st] || 'space_bar'); // 舊資料的 sold 歸入飲盡
const groupOf = b => b.status === 'wishlist' ? 'wish' : ['finished', 'gifted', 'sold'].includes(b.status) ? 'past' : 'now';

function thumbHTML(b) {
  const img = bottleImage(b);
  return `<span class="thumb">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : categoryEmoji(bottleCategory(b))}</span>`;
}
function vintageText(b) { const v = String(bottleVintage(b) || ''); return /無年份|^N\.?V\.?$/i.test(v) ? '' : dz(v); }

function cellarRowHTML(b, rank) {
  const zh = currentLang === 'zh', group = groupOf(b), q = bottleQty(b);
  const last = group === 'past' && latestTasting(b);
  const sub = [
    cellarQuery || group === 'past' || ['opened', 'kept'].includes(b.status) ? statusName(b.status) : '',
    last ? String(last.dateStr || '').slice(0, 10) : '',
    vintageText(b), bottleRegionDisp(b) || bottleCountryDisp(b) || dz(bottleCategory(b)),
    q > 1 ? qtyText(q) : '', isVisitorMode || group === 'past' ? '' : b.place
  ].filter(Boolean).join(' · ');
  const key = deriveVerdict(b).key, score = bottleScore(b), mid = priceInfo(b).mid;
  const tag = cellarSort === 'score' ? (score ? (zh ? score + ' 分' : String(score)) : (zh ? '未評分' : 'No score'))
    : cellarSort === 'price' ? (mid ? fmtMoney(mid, priceCur()) : (zh ? '未有價格' : 'No price'))
    : group === 'now' && hasAdvice(b) && !(b.status === 'kept' && key === 'keep') ? VERDICTS[key][zh ? 'tagZh' : 'tagEn'] : '';
  return `<button class="row" onclick="renderBottleDetail('${jsArg(b.id)}')">
      ${rank ? `<span class="row-rank" aria-label="${zh ? '第 ' + rank + ' 名' : 'Rank ' + rank}">${rank}</span>` : cellarSort === 'score' ? '<span class="row-rank">-</span>' : ''}
      ${thumbHTML(b)}
      <span class="row-main"><span class="row-title">${esc(bottleName(b))}</span><span class="row-sub">${esc(sub)}</span></span>
      ${tag ? `<span class="row-tag">${tag}</span>` : ''}
    </button>`;
}

const bottleQty = b => Math.min(999, Math.max(1, Math.floor(Number(b.qty)) || 1));
const qtyText = n => currentLang === 'zh' ? n + ' 支' : n + (n === 1 ? ' bottle' : ' bottles');
const SORTS = {
  new: ['最新加入', 'Newest', (a, b) => (b.addedAt || 0) - (a.addedAt || 0)],
  score: ['分數由高至低', 'Top score', (a, b) => bottleScore(b) - bottleScore(a)],
  price: ['價格由高至低', 'Top price', (a, b) => (priceInfo(b).mid || 0) - (priceInfo(a).mid || 0)],
  name: ['名稱', 'Name', (a, b) => bottleName(a).localeCompare(bottleName(b), currentLang === 'zh' ? 'zh-Hant' : 'en')]
};
// 同分同名次 (1, 2, 2, 4)；沒有評分的酒不排名
function rankMap(list) {
  const scores = list.map(bottleScore).filter(Boolean);
  return new Map(list.map(b => { const x = bottleScore(b); return [b, x ? scores.filter(y => y > x).length + 1 : 0]; }));
}
function searchText(b) {
  const x = safeIdentification(b), en = [x.name_en, x.country_en, x.region_en];
  return [bottleName(b), x.producer, bottleCategory(b), bottleCountry(b), bottleRegion(b), bottleVintage(b), ...en,
    dz(bottleCategory(b)), dz(bottleCountry(b)), dz(bottleRegion(b)), isVisitorMode ? '' : b.place].filter(Boolean).join(' ');
}
// 忽略大小寫與重音符號：輸入 chateau 也找到 Château
const foldText = v => String(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function cellarList() {
  const words = foldText(cellarQuery).split(/\s+/).filter(Boolean);
  const all = window.cellar || [];
  const list = words.length ? all.filter(b => { const x = foldText(searchText(b)); return words.every(w => x.includes(w)); })
    : all.filter(b => groupOf(b) === currentGroup && (activeFilter === 'all' || bottleCategory(b) === activeFilter));
  return list.sort((SORTS[cellarSort] || SORTS.new)[2]);
}
function cellarListHTML(list) {
  const zh = currentLang === 'zh';
  const ranks = cellarSort === 'score' ? rankMap(list) : null;
  if (list.length) return list.map(b => cellarRowHTML(b, ranks && ranks.get(b))).join('');
  if (cellarQuery) return `<div class="empty">${zh ? '找不到相符的酒款。' : 'No matching bottles.'}</div>`;
  const empty = {
    now: zh ? '酒窖尚未有酒。拍攝酒標即可加入。' : 'No bottles yet. Scan a label to add one.',
    past: zh ? '飲盡或已饋贈的酒會在這裡。' : 'Finished and gifted bottles appear here.',
    wish: zh ? '想買的酒會在這裡。' : 'Bottles you want appear here.'
  }[currentGroup];
  return `<div class="empty">${isVisitorMode ? (zh ? '這裡未有酒款。' : 'Nothing here yet.') : empty}${currentGroup === 'now' && !isVisitorMode ? `<button class="btn btn-primary" onclick="goHome()">${zh ? '掃描第一支酒' : 'Scan a bottle'}</button>` : ''}</div>`;
}
const countText = list => qtyText(list.reduce((n, b) => n + bottleQty(b), 0));
// 只更新清單：整頁重畫會令搜尋欄失去焦點，並打斷中文輸入法
function searchCellar(v) {
  cellarQuery = v.trim();
  const list = cellarList();
  document.getElementById('cellar-list').innerHTML = cellarListHTML(list);
  document.getElementById('cellar-count').textContent = countText(list);
  document.querySelectorAll('.segment button').forEach(x => x.setAttribute('aria-pressed', String(!cellarQuery && x.dataset.g === currentGroup)));
}
function setCellarSort(v) {
  cellarSort = v;
  localStorage.setItem('bottlesense_sort', v);
  renderCellar();
}

function renderCellar() {
  enterView('cellar');
  window._detailId = null;
  currentView = 'cellar';
  setActiveNav('nav-cellar');
  const zh = currentLang === 'zh';
  const all = window.cellar || [];
  const inGroup = all.filter(b => groupOf(b) === currentGroup);
  // 篩選只在酒款較多時出現，少量酒款一眼看完
  const cats = inGroup.length > 10 ? [...new Set(inGroup.map(bottleCategory).filter(Boolean))] : [];
  if (!cats.includes(activeFilter)) activeFilter = 'all';
  const list = cellarList();
  main.innerHTML = `
    <div class="view">
      <header class="page-head">
        <h1>${isVisitorMode ? (zh ? '朋友的酒窖' : 'Shared cellar') : t('nav_cellar')}</h1>
        <span class="page-count" id="cellar-count">${countText(list)}</span>
        ${isVisitorMode ? `<button class="text-btn" onclick="toggleLanguage()">${zh ? 'English' : '中文'}</button>`
          : all.length ? `<button class="tool-btn" onclick="shareEntireCellar()" aria-label="${zh ? '分享酒窖' : 'Share cellar'}">${ICON.share}</button>` : ''}
      </header>
      ${all.length ? `<div class="find-row">
        <input type="search" class="text-input" value="${esc(cellarQuery)}" oninput="searchCellar(this.value)" enterkeyhint="search" autocomplete="off" placeholder="${zh ? '搜尋酒款' : 'Search'}" aria-label="${zh ? '搜尋酒款' : 'Search bottles'}">
        <select class="text-input" onchange="setCellarSort(this.value)" aria-label="${zh ? '排序' : 'Sort by'}">${Object.keys(SORTS).map(k => `<option value="${k}" ${k === cellarSort ? 'selected' : ''}>${SORTS[k][zh ? 0 : 1]}</option>`).join('')}</select>
      </div>` : ''}
      <div class="segment" role="group" aria-label="${zh ? '分類' : 'Groups'}">
        ${['now', 'past', 'wish'].map(g => `<button data-g="${g}" aria-pressed="${!cellarQuery && g === currentGroup}" onclick="setCellarGroup('${g}')">${t('group_' + g)}</button>`).join('')}
      </div>
      ${cats.length > 1 ? `<div class="filter-row">${['all', ...cats].map(c => `<button class="filter-chip ${c === activeFilter ? 'active' : ''}" aria-pressed="${c === activeFilter}" data-cat="${esc(c)}" onclick="setCellarFilter(this.dataset.cat)">${c === 'all' ? t('filter_all') : esc(dz(c))}</button>`).join('')}</div>` : ''}
      ${currentGroup === 'wish' && !isVisitorMode ? `<button class="row row-link" onclick="openRecommend()"><span class="row-main"><span class="row-title">${zh ? 'AI 推薦下一支' : 'What to try next'}</span><span class="row-sub">${zh ? '按您的酒窖口味與價位分析' : 'Based on your cellar and budget'}</span></span>${ICON.next}</button>` : ''}
      ${movedNoteHTML()}
      <div class="row-list" id="cellar-list">${cellarListHTML(list)}</div>
      ${currentGroup === 'wish' && !isVisitorMode ? `<button class="text-btn" onclick="openManualAdd('wishlist')">${zh ? '手動輸入想買的酒' : 'Add a bottle by hand'}</button>` : ''}
      ${isVisitorMode ? `<button class="btn btn-ghost btn-block" onclick="exitVisitorMode()">${zh ? '返回我的酒窖' : 'Back to my cellar'}</button>`
        : all.length && !isSignedIn() && !onOldHome() ? `<p class="page-note">${zh ? '酒款目前只儲存在這部裝置。' : 'Bottles are stored on this device only.'} <button class="text-btn" onclick="openSettings('auth')">${zh ? '登入備份' : 'Sign in to back up'}</button></p>` : ''}
    </div>`;
}
function setCellarGroup(g) { currentGroup = g; activeFilter = 'all'; cellarQuery = ''; renderCellar(); }
function setCellarFilter(c) { activeFilter = c; cellarQuery = ''; renderCellar(); }



/* ---------------- 開 / 飲 / 藏 / 送：幫唔識酒嘅人決定 ---------------- */
const VERDICTS = {
  open:  { zh: '建議共享', en: 'Open with friends', tagZh: '宜共享', tagEn: 'Share', otherZh: '共享', otherEn: 'Share',
           headZh: '這瓶適合邀約友人共享', headEn: 'Best opened with friends', whenZh: '找個聚會或生日一起開，氣氛最好', whenEn: 'Save it for a gathering' },
  drink: { zh: '建議慢飲', en: 'Drink it', tagZh: '宜慢飲', tagEn: 'Drink', otherZh: '自己飲', otherEn: 'Drink',
           headZh: '這瓶適合自己慢慢品嚐', headEn: 'Great for enjoying yourself', whenZh: '近期開來飲用最合適，不必久留', whenEn: 'Enjoy it soon' },
  keep:  { zh: '建議珍藏', en: 'Keep it', tagZh: '宜珍藏', tagEn: 'Keep', otherZh: '珍藏', otherEn: 'Keep',
           headZh: '這瓶值得珍藏，等待更好的時機', headEn: 'Worth keeping for later', whenZh: '存放於陰涼避光處，遇到重要日子再開', whenEn: 'Store cool and dark, open on a big day' },
  gift:  { zh: '建議送禮', en: 'Give as a gift', tagZh: '宜送禮', tagEn: 'Gift', otherZh: '送禮', otherEn: 'Gift',
           headZh: '這瓶送禮很體面', headEn: 'Makes a great gift', whenZh: '下次送禮或探訪長輩時使用', whenEn: 'Use it for your next gift' }
};
const VERDICT_ORDER = ['open', 'drink', 'keep', 'gift'];

function normVerdictKey(a) {
  a = String(a || '').toLowerCase();
  if (a === 'share' || a === 'open') return 'open';
  if (a === 'drink' || a === 'pair') return 'drink';
  if (a === 'keep' || a === 'store' || a === 'collect' || a === 'sell') return 'keep';
  if (a === 'gift') return 'gift';
  return '';
}

function bottleVM(b) {
  const raw = b.scan?.vm || safeIdentification(b).vm || {};
  // 沒有 AI 評分就不校正：否則手動輸入的啤酒會憑空得到分數
  return Object.values(raw).some(v => Number(v) > 0) ? calibrateValueMap(raw, bottleCategory(b), bottleName(b)) : {};
}
const bottleScore = b => vmTotal(bottleVM(b));
function hasAdvice(b) {
  const rec = b.scan?.rec || safeIdentification(b).rec || {};
  return !!(bottleScore(b) || normVerdictKey(rec.verdict) || normVerdictKey(rec.actions?.[0]?.a));
}

function deriveVerdict(b) {
  const rec = b.scan?.rec || safeIdentification(b).rec || {};
  const vm = bottleVM(b);
  let key = normVerdictKey(rec.verdict) || normVerdictKey(rec.actions?.[0]?.a);
  if (!key) {
    const cv = Number(vm.cv || 0), sto = Number(vm.sto || 0), gv = Number(vm.gv || 0), sv = Number(vm.sv || 0);
    if (cv >= 60 || sto >= 60) key = 'keep';
    else if (gv >= 70 && gv >= sv) key = 'gift';
    else if (sv >= 65) key = 'open';
    else key = 'drink';
  }
  const zh = currentLang === 'zh';
  const v = VERDICTS[key];
  const cjk = /[\u4e00-\u9fff]/;
  const ok = x => x && (zh || !cjk.test(x));
  return {
    key,
    headline: ok(rec.headline) ? rec.headline : (zh ? v.headZh : v.headEn),
    when: ok(rec.when) ? rec.when : (zh ? v.whenZh : v.whenEn),
    reason: ok(rec.reason) ? rec.reason : ''
  };
}



/* ---------------- 價格參考：AI 估算市價 + 自填買入價 + 溢價比 ---------------- */
const CUR_RATE = { HKD: 7.8, TWD: 32, USD: 1 };
const CUR_SYM = { HKD: 'HK$', TWD: 'NT$', USD: 'US$' };
function priceCur() {
  let c = ''; try { c = localStorage.getItem('bottlesense_cur') || ''; } catch (e) {}
  return CUR_RATE[c] ? c : (currentLang === 'zh' ? 'HKD' : 'USD');
}
function cycleCurrency(id) {
  const keys = Object.keys(CUR_RATE);
  const next = keys[(keys.indexOf(priceCur()) + 1) % keys.length];
  try { localStorage.setItem('bottlesense_cur', next); } catch (e) {}
  renderBottleDetail(id);
}
function fmtMoney(usd, cur) {
  const n = usd * CUR_RATE[cur];
  const step = n < 100 ? 5 : n < 1000 ? 10 : n < 10000 ? 50 : 100;
  return CUR_SYM[cur] + (Math.round(n / step) * step).toLocaleString('en-US');
}
function priceRange(r) {
  if (!Array.isArray(r) || r.length < 2) return null;
  const lo = Number(r[0]), hi = Number(r[1]);
  if (!isFinite(lo) || !isFinite(hi) || lo <= 0 || hi < lo) return null;
  return [lo, hi];
}
function priceInfo(b) {
  const pr = (b.scan && b.scan.price) || safeIdentification(b).price || {};
  const retail = priceRange(pr.retail_usd), market = priceRange(pr.market_usd);
  const mid = (market || retail) ? (((market || retail)[0] + (market || retail)[1]) / 2) : null;
  let ratio = null;
  if (mid && b.buy && Number(b.buy.amt) > 0 && CUR_RATE[b.buy.cur]) ratio = mid / (Number(b.buy.amt) / CUR_RATE[b.buy.cur]);
  return { retail, market, mid, ratio, conf: pr.conf || '' };
}
function priceNote(b) {
  const zh = currentLang === 'zh';
  const pi = priceInfo(b);
  if (pi.ratio == null) return '';
  const vm = bottleVM(b);
  const cv = Number(vm.cv || 0);
  if (pi.ratio >= 1.5) return zh ? `市價約為買入價的 ${pi.ratio.toFixed(1)} 倍，${cv >= 50 ? '具增值空間，可考慮繼續珍藏。' : '已有溢價，可考慮出讓或趁機品飲。'}` : `Market is about ${pi.ratio.toFixed(1)}x what you paid - ${cv >= 50 ? 'room to appreciate, worth keeping.' : 'a premium already; sell or enjoy it.'}`;
  if (pi.ratio < 0.9) return zh ? '市價低於買入價，不宜為回本而久藏，可自己飲用或贈予。' : 'Market is below what you paid - no point keeping it just to break even; drink or gift it.';
  return zh ? '市價與買入價相若，按喜好處理即可。' : 'Market is close to what you paid - decide by taste.';
}
function setBuyPrice(id) {
  if (blockIfVisitor()) return;
  const b = (window.cellar || []).find(x => String(x.id) === String(id)); if (!b) return;
  const el = document.getElementById('buy-input'); if (!el) return;
  const v = parseFloat(String(el.value).replace(/,/g, ''));
  if (!isFinite(v) || v <= 0) { delete b.buy; } else { b.buy = { amt: v, cur: priceCur() }; }
  saveBottleToDB(b).then(() => refreshDetail(id));
}

/* ---------------- 評分佐證：專業評價 / 網上口碑 / 與 AI 品質分比對 ---------------- */
const CRIT_TIER = {
  acclaimed: { zh: '備受推崇', en: 'Highly acclaimed' },
  strong: { zh: '評價良好', en: 'Well reviewed' },
  solid: { zh: '中規中矩', en: 'Solid' },
  everyday: { zh: '日常款', en: 'Everyday' },
  unknown: { zh: '暫無可靠資料', en: 'No reliable data' }
};
const CRIT_BUZZ = { high: { zh: '高', en: 'High' }, medium: { zh: '中', en: 'Medium' }, low: { zh: '低', en: 'Low' } };
const CRIT_BAND_RANGE = { '95+': [88, 100], '90-94': [82, 95], '85-89': [75, 89], '80-84': [68, 82], '<80': [0, 74] };
const CRIT_TIER_RANGE = { acclaimed: [85, 100], strong: [76, 92], solid: [66, 82], everyday: [0, 76] };
function criticsOf(b) { const s = b.scan || {}; return s.critics_v || s.critics || null; }
function criticsAgree(c, vm) {
  if (!c || c.tier === 'unknown' || c.conf === 'low') return null;
  const ql = Number(vm && vm.ql); if (!ql) return null;
  const r = CRIT_BAND_RANGE[c.band] || CRIT_TIER_RANGE[c.tier]; if (!r) return null;
  return ql > r[1] ? 'high' : ql < r[0] ? 'low' : 'ok';
}
function criticsBodyHTML(b, vm) {
  const zh = currentLang === 'zh';
  const c = criticsOf(b);
  const tierL = c ? CRIT_TIER[c.tier] || CRIT_TIER.unknown : null;
  const known = c && c.tier !== 'unknown';
  const buzzL = c && CRIT_BUZZ[c.buzz];
  const ag = criticsAgree(c, vm);
  const agT = { ok: zh ? '一致' : 'Consistent', high: zh ? 'AI 品質分偏高' : 'AI score higher', low: zh ? 'AI 品質分偏低' : 'AI score lower' };
  const agTip = ag === 'ok' ? '' : ag === 'high' ? (zh ? '專業共識較 AI 品質分低，建議以專業評價為參考。' : 'Critics rate it lower than the AI quality score; lean on the critics.')
    : ag === 'low' ? (zh ? '專業共識較 AI 品質分高，這支酒可能被低估。' : 'Critics rate it higher than the AI quality score; it may be underrated.') : '';
  const srcs = known && c.src && c.src.length ? c.src.join(' / ') : '';
  const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
  const links = c && c.verified && Array.isArray(c.links) ? c.links.filter(l => l && /^https:\/\//.test(l.url)).map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(host(l.url))}</a>`).join(' ') : '';
  const sum = c && c.verified ? (zh ? c.zh : c.en) : '';
  return `
      <div class="cr-row"><div class="cr-k">${zh ? '專業評價' : 'Critics'}</div>
        <div class="cr-v">${c ? `<span class="cr-tier cr-${esc(c.tier)}">${esc(tierL[zh ? 'zh' : 'en'])}</span>${known && c.band ? `<span class="cr-band">${esc(c.band)}${zh ? ' 分級' : ' pts'}</span>` : ''}` : `<span class="cr-dim">${zh ? '尚未取得，可按下方查證' : 'Not fetched yet - tap Verify below'}</span>`}</div></div>
      ${srcs ? `<div class="cr-src">${esc(srcs)}</div>` : ''}
      <div class="cr-row"><div class="cr-k">${zh ? '網上口碑' : 'Buzz'}</div>
        <div class="cr-v">${buzzL ? `<span class="cr-buzz">${zh ? '話題度 ' : 'Topic buzz: '}${esc(buzzL[zh ? 'zh' : 'en'])}</span>` : `<span class="cr-dim">${zh ? '資料不足' : 'n/a'}</span>`}</div></div>
      <div class="cr-row"><div class="cr-k">${zh ? '對比 AI 品質分' : 'vs AI quality'}</div>
        <div class="cr-v">${ag ? `<span class="cr-ag cr-ag-${ag}">${esc(agT[ag])}</span>` : `<span class="cr-dim">${zh ? '資料不足，未能比對' : 'Not enough data to compare'}</span>`}</div></div>
      ${agTip ? `<div class="cr-tip">${esc(agTip)}</div>` : ''}
      ${sum ? `<div class="cr-sum">${esc(sum)}</div>` : ''}
      ${links ? `<div class="cr-links">${zh ? '出處：' : 'Sources: '}${links}</div>` : ''}
      <div class="fold-foot">
        <span>${c && c.verified ? (zh ? '已上網查證，僅供參考' : 'Web-checked, for reference only') : (zh ? 'AI 整理，僅供參考' : 'AI summary, for reference only')}</span>
        ${infoBtn()}
        ${isVisitorMode ? '' : `<button class="text-btn" id="cr-verify-btn" onclick="verifyCritics('${jsArg(b.id)}')">${c && c.verified ? (zh ? '重新查證' : 'Re-check') : (zh ? '查證評分' : 'Verify')}</button>`}
      </div>`;
}
async function verifyCritics(id) {
  if (blockIfVisitor()) return;
  const b = (window.cellar || []).find(x => String(x.id) === String(id)); if (!b) return;
  const btn = document.getElementById('cr-verify-btn'); const zh = currentLang === 'zh';
  if (btn) { if (btn.disabled) return; btn.disabled = true; btn.textContent = zh ? '查證中…' : 'Checking...'; }
  try {
    const v = String(bottleVintage(b) || '').match(/(19|20)\d{2}/);
    const res = await apiFetch('/api/verify', { method: 'POST', body: JSON.stringify({ name: String(bottleName(b) || '').slice(0, 120), producer: String((b.identification && b.identification.producer) || '').slice(0, 80), category: String(bottleCategory(b) || '').slice(0, 30), vintage: v ? v[0] : '' }) });
    const o = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(o.error === 'RATE_LIMITED' ? (zh ? '今日查證次數已用完，請明天再試' : 'Daily verify limit reached, try tomorrow') : (o.error === 'SERVICE_BUSY' || o.error === 'AI_BUSY') ? (zh ? '查證服務繁忙，請稍後再試' : 'Service busy, try later') : o.error === 'BANNED' ? apiErrorMessage('BANNED') : (zh ? '查證服務暫時不可用，請稍後再試' : 'Verify is unavailable right now, try later'));
      if (btn) { btn.disabled = false; btn.textContent = zh ? '查證評分' : 'Verify'; }
      return;
    }
    b.scan = b.scan || {}; b.scan.critics_v = o;
    await saveBottleToDB(b);
    refreshDetail(id);
    if (o.tier === 'unknown') showToast(zh ? '未能找到可靠的專業評價' : 'No reliable critic info found');
  } catch (e) {
    showToast(zh ? '查證服務暫時不可用，請稍後再試' : 'Verify is unavailable right now, try later');
    if (btn) { btn.disabled = false; btn.textContent = zh ? '查證評分' : 'Verify'; }
  }
}
/* ---------------- 配餐建議 (docs/specs/2026-10-food-pairing.md) ---------------- */
function pairingOf(b) { const p = b && (b.pairing || (b.scan && b.scan.pairing)); return p && Array.isArray(p.foods) ? p : null; }
function pairingBodyHTML(b) {
  const zh = currentLang === 'zh';
  const p = pairingOf(b);
  if (p && p.foods.length) {
    const why = zh ? p.zh : p.en;
    return `
      <div class="pair-pills">${p.foods.map(f => `<span class="pair-pill">${esc(zh ? f.zh : f.en)}</span>`).join('')}</div>
      ${why ? `<div class="cr-sum">${esc(why)}</div>` : ''}
      <div class="fold-foot"><span>${zh ? 'AI 建議，僅供參考' : 'AI suggestion'}</span></div>`;
  }
  if (p) return `<div class="cr-dim pair-empty">${zh ? '暫無配餐建議' : 'No pairing suggestion available'}</div>`;
  return `
      <div class="fold-foot">
        <span>${zh ? '尚未有配餐建議' : 'No pairing suggestion yet'}</span>
        <button class="text-btn" id="pair-btn" onclick="fetchPairing('${jsArg(b.id)}')">${zh ? '取得配餐建議' : 'Get pairing'}</button>
      </div>`;
}
async function fetchPairing(id) {
  if (blockIfVisitor()) return;
  const b = (window.cellar || []).find(x => String(x.id) === String(id)); if (!b) return;
  const btn = document.getElementById('pair-btn'); const zh = currentLang === 'zh';
  if (btn) { if (btn.disabled) return; btn.disabled = true; btn.textContent = zh ? '取得中…' : 'Loading…'; }
  const fail = (msg) => { showToast(msg); if (btn) { btn.disabled = false; btn.textContent = zh ? '取得配餐建議' : 'Get pairing'; } };
  try {
    // 只送酒款屬性，不送相片或個人資料
    const x = safeIdentification(b);
    const v = String(bottleVintage(b) || '').match(/(19|20)\d{2}/);
    const res = await apiFetch('/api/pairing', { method: 'POST', body: JSON.stringify({ name: String(bottleName(b) || '').slice(0, 120), producer: String(x.producer || '').slice(0, 80), category: String(bottleCategory(b) || '').slice(0, 30), country: String(bottleCountry(b) || '').slice(0, 40), region: String(bottleRegion(b) || '').slice(0, 60), vintage: v ? v[0] : '' }) });
    const o = await res.json().catch(() => ({}));
    if (!res.ok) {
      return fail(o.error === 'RATE_LIMITED' ? (zh ? '今日配餐建議次數已用完，請明天再試' : 'Daily pairing limit reached, try tomorrow')
        : (o.error === 'AI_BUSY' || o.error === 'SERVICE_BUSY') ? (zh ? '服務繁忙，請稍後再試' : 'Service busy, please try later')
        : o.error === 'BANNED' ? apiErrorMessage('BANNED')
        : (zh ? '暫時未能取得配餐建議，請稍後再試' : 'Could not get a pairing right now, please try later'));
    }
    b.pairing = { foods: Array.isArray(o.foods) ? o.foods : [], zh: o.zh || '', en: o.en || '', t: o.t || Date.now() };
    await saveBottleToDB(b);
    refreshDetail(id);
  } catch (e) {
    fail(zh ? '網絡連線失敗，請檢查網絡後再試' : 'Network error, please check your connection');
  }
}

function priceBodyHTML(b) {
  const zh = currentLang === 'zh';
  const cur = priceCur();
  const pi = priceInfo(b);
  const rng = r => r ? priceRangeText(r) : (zh ? '暫無資料' : 'n/a');
  const buyLocal = b.buy && CUR_RATE[b.buy.cur] ? Number(b.buy.amt) / CUR_RATE[b.buy.cur] * CUR_RATE[cur] : null;
  const info = zh
    ? '價格由 AI 依酒標與一般市場資料估算，僅供參考；實際價格因地區、年份、保存狀況與真偽而異。市場行情為二手或拍賣價。'
    : 'Prices are AI estimates from the label and general market knowledge. Real prices vary by region, vintage, condition and authenticity. Market means resale or auction price.';
  return `
      <dl class="facts">
        <div><dt>${zh ? '零售參考價' : 'Retail'}</dt><dd>${rng(pi.retail)}</dd></div>
        <div><dt>${zh ? '市場行情' : 'Market'}</dt><dd>${rng(pi.market)}</dd></div>
        ${isVisitorMode ? '' : `<div><dt><label for="buy-input">${zh ? '買入價' : 'You paid'} (${cur})</label></dt><dd><input id="buy-input" class="text-input" type="number" inputmode="decimal" min="0" value="${buyLocal ? Math.round(buyLocal) : ''}" onchange="setBuyPrice('${jsArg(b.id)}')"></dd></div>`}
      </dl>
      ${priceNote(b) ? `<p>${esc(priceNote(b))}</p>` : ''}
      <div class="fold-foot"><span>${!pi.retail && !pi.market ? (zh ? '重新掃描可取得 AI 估價' : 'Rescan to get an AI estimate') : (zh ? 'AI 估算，只供參考' : 'AI estimate')}</span>${infoBtn()}<button class="text-btn" onclick="cycleCurrency('${jsArg(b.id)}')">${zh ? '貨幣' : 'Currency'} ${cur}</button></div>
      <div class="info-text" hidden>${info}</div>`;
}
function priceRangeText(r) { const cur = priceCur(); return `${fmtMoney(r[0], cur)} - ${fmtMoney(r[1], cur).replace(CUR_SYM[cur], '')}`; }
function infoBtn() { return `<button class="info-btn" aria-label="${currentLang === 'zh' ? '說明' : 'About'}" onclick="const x = this.closest('.fold').querySelector('.info-text'); x.hidden = !x.hidden">i</button>`; }


function scoreReason(k, vm, zh) {
  const n = x => { const v = Number(x); return isFinite(v) && v > 0 ? v : 60; };
  const band = (v, hi, mid) => v >= hi ? 0 : v >= mid ? 1 : 2;
  const T = {
    gift: [['包裝、名氣與價位足以體面送禮','Label, name and price suit a proper gift'],['可作心意小禮，送予相熟朋友','A modest gift for close friends'],['不建議作禮物，較適合與朋友一同開來喝','Not a gift - better opened together with friends']],
    keep: [['具收藏與陳放價值，值得留待更好時機','Collectible and cellar-worthy - keep for later'],['略具收藏價值，可短期存放','Some keeping value - short-term storage'],['不具收藏價值，宜趁新鮮早飲','No keeping value - best drunk fresh']],
    drink: [['入口表現佳，適合自己慢慢品嚐','Drinks well - enjoy it at your own pace'],['表現中規中矩，日常小酌即可','Decent - fine for everyday sipping'],['入口表現一般，可留作料理或調飲','Average - use for cooking or mixing']],
    open: [['適合邀約友人共享，帶動話題','Great to open with friends and spark talk'],['小聚分享皆宜','Fine for a small gathering'],['話題性較低，宜自行品飲','Low talking-point - enjoy it alone']]
  };
  let i;
  if (k === 'gift') i = band(n(vm.gv), 70, 50);
  else if (k === 'keep') i = band(Math.max(n(vm.cv), n(vm.sto)), 65, 45);
  else if (k === 'drink') i = band(n(vm.dv), 70, 50);
  else i = band(n(vm.sv), 70, 50);
  return T[k][i][zh ? 0 : 1];
}

function renderVerdictCard(b) {
  if (groupOf(b) === 'past' || !hasAdvice(b)) return ''; // 酒已飲盡、送出，或手動輸入而沒有 AI 分析
  const d = deriveVerdict(b);
  return `
    <section class="verdict">
      <h2>${VERDICTS[d.key][currentLang]}</h2>
      <p>${esc(d.headline)}</p>
      <p class="muted">${esc(d.when)}</p>
      ${d.reason && d.reason !== d.headline ? `<p class="muted">${esc(d.reason)}</p>` : ''}
      ${verdictActionHTML(b, d.key)}
    </section>`;
}

// 建議的下一步；願望清單或已在珍藏的酒沒有可做的動作
function verdictAction(b, key) {
  if (isVisitorMode || groupOf(b) !== 'now' || !hasAdvice(b)) return '';
  if (key === 'keep') return b.status === 'kept' ? '' : 'keep';
  return key === 'gift' ? 'gift' : ''; // 開瓶或慢飲：頁底的「記錄品鑑」就是下一步
}
function verdictActionHTML(b, key) {
  const zh = currentLang === 'zh', id = jsArg(b.id);
  const act = {
    keep: [zh ? '移至珍藏' : 'Move to Treasured', `moveStatus('${id}', 'kept')`],
    gift: [zh ? '標示為已饋贈' : 'Mark as gifted', `moveStatus('${id}', 'gifted')`]
  }[verdictAction(b, key)];
  return act ? `<button class="btn btn-primary btn-block" onclick="${act[1]}">${act[0]}</button>` : '';
}

/* ---------------- 品鑑紀念卡 ---------------- */
function loadImageForCanvas(src) {
  return new Promise(resolve => {
    if (!src) return resolve(null);
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => resolve(im);
    im.onerror = () => resolve(null);
    im.src = src;
  });
}

function wrapCanvasText(ctx, text, maxW, maxLines) {
  const lines = []; let line = '';
  for (const ch of String(text)) {
    if (ctx.measureText(line + ch).width > maxW) { lines.push(line); line = ch; if (lines.length >= maxLines) break; }
    else line += ch;
  }
  if (lines.length < maxLines && line) lines.push(line);
  return lines;
}

async function drawMemoryCard(b, s, withPhoto) {
  const W = 1080, H = 1350;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#1b1410'); g.addColorStop(1, '#0b0907');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#D4AF37'; ctx.lineWidth = 6; ctx.strokeRect(36, 36, W - 72, H - 72);
  ctx.strokeStyle = 'rgba(212,175,55,0.35)'; ctx.lineWidth = 2; ctx.strokeRect(54, 54, W - 108, H - 108);
  let y = 150;
  const zh = currentLang === 'zh';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#D4AF37'; ctx.font = '600 34px sans-serif';
  ctx.fillText(zh ? '— 值得紀念的一刻 —' : '— A moment to remember —', W / 2, y);
  y += 40;
  let drawn = false;
  if (withPhoto) {
    const im = await loadImageForCanvas((s && s.photo) || bottleImage(b));
    if (im) {
      const box = 520, r = Math.min(box / im.width, box / im.height);
      const w = im.width * r, h = im.height * r;
      ctx.save(); ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect((W - w) / 2, y, w, h, 28); else ctx.rect((W - w) / 2, y, w, h);
      ctx.clip(); ctx.drawImage(im, (W - w) / 2, y, w, h); ctx.restore();
      y += h + 40; drawn = true;
    }
  }
  if (!drawn) {
    ctx.save(); ctx.translate(W / 2 - 130, y + 10); ctx.scale(10.8, 10.8);
    ctx.strokeStyle = '#D4AF37'; ctx.lineWidth = 0.35; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.stroke(new Path2D('M10 3h4v4.2c0 .8.5 1.3 1.2 2A5 5 0 0 1 16.5 12.5V19a2 2 0 0 1-2 2h-5a2 2 0 0 1-2-2v-6.5a5 5 0 0 1 1.3-3.3c.7-.7 1.2-1.2 1.2-2zM8.5 14h7M8.5 17.5h7'));
    ctx.restore(); y += 300;
  }
  ctx.fillStyle = '#f5e8c8'; ctx.font = '700 54px serif';
  for (const ln of wrapCanvasText(ctx, bottleName(b), W - 220, 2)) { ctx.fillText(ln, W / 2, y + 50); y += 66; }
  y += 20;
  ctx.fillStyle = '#D4AF37'; ctx.font = '48px serif';
  ctx.fillText('★'.repeat(s.rating || 5), W / 2, y + 40); y += 90;
  ctx.fillStyle = '#e9dcc0'; ctx.font = '36px sans-serif';
  const meta = [s.dateStr ? s.dateStr.slice(0, 10) : '', s.location ? (zh ? '地點：' : 'At ') + s.location : '', s.companions ? (zh ? '同席：' : 'With ') + s.companions : ''].filter(Boolean);
  for (const m of meta) { ctx.fillText(m, W / 2, y + 30); y += 52; }
  if (s.notes) {
    y += 20; ctx.fillStyle = '#cdbf9f'; ctx.font = 'italic 36px serif';
    for (const ln of wrapCanvasText(ctx, '「' + s.notes + '」', W - 240, 3)) { ctx.fillText(ln, W / 2, y + 30); y += 50; }
  }
  ctx.fillStyle = 'rgba(212,175,55,0.8)'; ctx.font = '600 30px sans-serif';
  ctx.fillText('BottleSense · Know what to do with it', W / 2, H - 90);
  return cv;
}

async function openMemoryCard(bottleId, sessionId, fresh) {
  const b = (window.cellar || []).find(x => String(x.id) === String(bottleId));
  if (!b) return;
  const s = (b.tastings || []).find(x => String(x.id) === String(sessionId)) || b.tastings?.[0];
  if (!s) return;
  const zh = currentLang === 'zh';
  let cv;
  try {
    cv = await drawMemoryCard(b, s, true);
    cv.toDataURL('image/png'); // 圖片跨域時會丟錯
  } catch (e) { cv = await drawMemoryCard(b, s, false); }
  window._memoryCanvas = cv;
  modalContainer.innerHTML = `
    <div class="modal-overlay" onclick="closeModal()">
      <div class="modal-card" role="dialog" aria-modal="true" style="max-width:380px; text-align:center;" onclick="event.stopPropagation()">
        <div style="font-size:var(--fs-4); font-weight:700; color:var(--gold); margin-bottom:8px;">${zh ? '這次的品鑑紀念卡' : 'Memory card'}</div>
        <img src="${cv.toDataURL('image/png')}" alt="" style="width:100%; border-radius:12px;">
        <div style="display:flex; gap:8px; margin-top:12px;">
          <button class="btn btn-ghost btn-block" onclick="closeModal(); ${fresh ? `showToast('${zh ? '✓ 紀錄已儲存' : '✓ Log saved'}')` : ''}">${fresh ? (zh ? '儲存' : 'Save') : (zh ? '關閉' : 'Close')}</button>
          <button class="btn btn-primary btn-block" onclick="shareMemoryCard()">${zh ? '分享' : 'Share'}</button>
        </div>
      </div>
    </div>`;
}

async function shareMemoryCard() {
  const cv = window._memoryCanvas; if (!cv) return;
  const zh = currentLang === 'zh';
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  if (!blob) return;
  const file = new File([blob], 'bottlesense-memory.png', { type: 'image/png' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'BottleSense' }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'bottlesense-memory.png';
  document.body.appendChild(a); a.click(); a.remove();
  showToast(zh ? '✓ 已儲存圖片' : '✓ Saved');
}

/* ---------------- Know your bottle: 介紹與建議置頂，品飲歷程與轉移列下移 ---------------- */
let foldState = { id: null, open: new Set() }; // 重畫詳情時保留已展開的項目
function onFold(el) { foldState.open[el.open ? 'add' : 'delete'](el.dataset.fold); }
function foldHTML(key, title, value, body) {
  return `<details class="fold" data-fold="${key}" ${foldState.open.has(key) ? 'open' : ''} ontoggle="onFold(this)">
        <summary><span>${title}</span><span class="fold-value">${esc(value)}</span>${ICON.down}</summary>
        <div class="fold-body">${body}</div>
      </details>`;
}

function renderBottleDetail(id) {
  const b = (window.cellar || []).find(x => String(x.id) === String(id));
  if (!b) { renderCellar(); return; }
  enterView('detail:' + id);
  setActiveNav('nav-cellar');
  window._detailId = id;
  if (foldState.id !== String(id)) foldState = { id: String(id), open: new Set() };

  const zh = currentLang === 'zh', bid = jsArg(b.id);
  const x = safeIdentification(b);
  const conf = Number(x.conf ?? x.confidence ?? 0);
  const vm = bottleVM(b);
  const pi = priceInfo(b), pair = pairingOf(b), total = vmTotal(vm);
  const logs = (b.tastings || []).length;
  const peers = (window.cellar || []).filter(x => groupOf(x) === groupOf(b) && bottleScore(x));
  const rank = peers.length > 1 && rankMap(peers).get(b);
  const price = pi.retail || pi.market;
  const act = verdictAction(b, deriveVerdict(b).key); // 每頁只有一個金色按鈕

  main.innerHTML = `
    <div class="view">
      <div class="detail-bar">
        <button class="tool-btn" onclick="goBack()" aria-label="${zh ? '返回' : 'Back'}">${ICON.back}</button>
        ${isVisitorMode ? '' : `<button class="tool-btn" onclick="shareSingleBottle('${bid}')" aria-label="${zh ? '分享此酒' : 'Share bottle'}">${ICON.share}</button>
        <button class="tool-btn" onclick="openBottleMenu('${bid}')" aria-label="${zh ? '更多' : 'More'}">${ICON.more}</button>`}
      </div>
      <header class="detail-head">
        ${bottleImage(b) ? `<button class="photo-btn" onclick="openPhoto('${bid}')" aria-label="${zh ? '放大相片' : 'Enlarge photo'}">${thumbHTML(b)}</button>` : thumbHTML(b)}
        <div>
          <h1>${esc(bottleName(b))}</h1>
          <p class="muted">${esc([vintageText(b), dz(bottleCategory(b)), bottleRegionDisp(b) || bottleCountryDisp(b)].filter(Boolean).join(' · '))}</p>
          <div>${commonsCreditHTML(bottleImage(b))}</div>
          ${isVisitorMode ? `<span class="muted">${statusName(b.status)}</span>` : `<button class="status-btn" onclick="openStatusSheet('${bid}')">${statusName(b.status)}${ICON.down}</button>`}
        </div>
      </header>
      ${mergeNoteHTML(b)}
      ${conf && conf < 55 && !isVisitorMode ? `<p class="page-note">${zh ? '酒標辨識可信度較低，請核對資料。' : 'Low scan confidence. Please check the details.'} <button class="text-btn" onclick="openEditBottleModal('${bid}')">${t('edit_info')}</button></p>` : ''}
      ${renderVerdictCard(b)}
      <div class="folds">
        ${!isVisitorMode && groupOf(b) === 'now' ? `<button class="menu-row stock-row" onclick="openStockSheet('${bid}')"><span>${zh ? '數量與位置' : 'Quantity and place'}</span><span class="fold-value">${esc([qtyText(bottleQty(b)), b.place].filter(Boolean).join(' · '))}</span>${ICON.next}</button>` : ''}
        ${foldHTML('logs', zh ? '品鑑紀錄' : 'Tasting notes', logs ? (zh ? logs + ' 次' : String(logs)) : (zh ? '未有' : 'None'), timelineHTML(b))}
        ${foldHTML('price', zh ? '價格參考' : 'Price', price ? priceRangeText(price) : (zh ? '暫無資料' : 'n/a'), priceBodyHTML(b))}
        ${total ? foldHTML('score', zh ? '評分與價值' : 'Scores', (zh ? total + ' 分' : String(total)) + (rank ? (zh ? ` · ${t('group_' + groupOf(b))}第 ${rank} 名` : ` · #${rank} of ${peers.length}`) : ''), scoreBodyHTML(b, vm)) : ''}
        ${isVisitorMode && !pair ? '' : foldHTML('pair', zh ? '配餐' : 'Food pairing', pair && pair.foods.length ? pair.foods.slice(0, 2).map(f => zh ? f.zh : f.en).join(zh ? '、' : ', ') : (zh ? '未有' : 'None'), pairingBodyHTML(b))}
      </div>
      ${!isVisitorMode ? `<div class="stick-act"><button class="btn ${act ? 'btn-ghost' : 'btn-primary'} btn-block" onclick="openAddSessionModal('${bid}')">${t('btn_add_log')}</button></div>` : ''}
      ${isVisitorMode ? `<button class="btn btn-ghost btn-block" onclick="exitVisitorMode()">${zh ? '返回我的酒窖' : 'Back to my cellar'}</button>` : ''}
    </div>`;
}

function sheetHTML(title, body) {
  modalContainer.innerHTML = `
    <div class="modal-overlay" onclick="closeModal()">
      <div class="modal-card sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}" onclick="event.stopPropagation()">
        <div class="sheet-head"><h2>${esc(title)}</h2><button class="sess-x" aria-label="${t('btn_close')}" onclick="closeModal()">&times;</button></div>
        ${body}
      </div>
    </div>`;
}
function stockFieldsHTML(b) {
  const zh = currentLang === 'zh';
  const places = [...new Set((window.cellar || []).map(x => x.place).filter(Boolean))];
  return `
    <label class="field-label" for="stock-qty">${zh ? '數量' : 'Quantity'}</label>
    <div class="stepper"><button type="button" onclick="stepQty(-1)" aria-label="${zh ? '減少' : 'Less'}">-</button><input id="stock-qty" class="text-input" type="number" inputmode="numeric" min="1" max="999" value="${bottleQty(b)}"><button type="button" onclick="stepQty(1)" aria-label="${zh ? '增加' : 'More'}">+</button></div>
    <label class="field-label" for="stock-place">${zh ? '存放位置（選填）' : 'Place (optional)'}</label>
    <input id="stock-place" class="text-input" maxlength="40" list="stock-places" autocomplete="off" value="${esc(b.place || '')}" placeholder="${zh ? '例如：酒櫃第二層' : 'e.g. Wine fridge, shelf 2'}">
    <datalist id="stock-places">${places.map(p => `<option value="${esc(p)}">`).join('')}</datalist>`;
}
function stepQty(d) { const el = document.getElementById('stock-qty'); el.value = bottleQty({ qty: bottleQty({ qty: el.value }) + d }); }
function readStock(b) {
  b.qty = bottleQty({ qty: document.getElementById('stock-qty').value });
  b.place = document.getElementById('stock-place').value.trim().slice(0, 40);
}
function openStockSheet(id) {
  const b = (window.cellar || []).find(x => String(x.id) === String(id));
  if (!b || blockIfVisitor()) return;
  const zh = currentLang === 'zh';
  sheetHTML(zh ? '數量與位置' : 'Quantity and place', `${stockFieldsHTML(b)}<button class="btn btn-primary btn-block" onclick="saveStock('${jsArg(b.id)}')">${zh ? '儲存' : 'Save'}</button>`);
}
async function saveStock(id) {
  const b = (window.cellar || []).find(x => String(x.id) === String(id));
  if (!b || blockIfVisitor()) return;
  readStock(b);
  await saveBottleToDB(b);
  closeModal();
  refreshDetail(id);
}

const MANUAL_CATS = ['紅酒', '白酒', '氣泡酒', '威士忌', '清酒', '白蘭地', '琴酒', '蘭姆酒', '啤酒', '其他'];
function openManualAdd(status) {
  if (blockIfVisitor()) return;
  const zh = currentLang === 'zh';
  const field = (id, label, extra = '') => `<div><label class="field-label" for="new-${id}">${label}</label><input id="new-${id}" class="text-input" autocomplete="off" ${extra}></div>`;
  sheetHTML(zh ? '手動輸入' : 'Enter by hand', `
    ${field('name', zh ? '酒款名稱' : 'Name', 'maxlength="120"')}
    <div class="field-pair">
      <div><label class="field-label" for="new-category">${zh ? '類別' : 'Category'}</label><select id="new-category" class="text-input">${MANUAL_CATS.map(c => `<option value="${c}">${esc(dz(c))}</option>`).join('')}</select></div>
      ${field('vintage', zh ? '年份（選填）' : 'Vintage (optional)', 'maxlength="20" inputmode="numeric"')}
      ${field('country', zh ? '國家（選填）' : 'Country (optional)', 'maxlength="40"')}
      ${field('region', zh ? '產區（選填）' : 'Region (optional)', 'maxlength="60"')}
    </div>
    ${status === 'wishlist' ? '' : stockFieldsHTML({})}
    <button class="btn btn-primary btn-block" onclick="saveManualBottle('${status}')">${zh ? '加入' : 'Add'}</button>`);
}
async function saveManualBottle(status) {
  if (blockIfVisitor()) return;
  const zh = currentLang === 'zh';
  const val = k => document.getElementById('new-' + k).value.trim();
  if (!val('name')) { showToast(zh ? '請輸入酒款名稱' : 'Please enter a name'); return; }
  const tags = { category: val('category'), vintage: val('vintage'), country: val('country'), region: val('region') };
  const b = normalizeBottle({ id: uid(), identification: { name: val('name'), ...tags }, tags, status, addedAt: Date.now() });
  if (status !== 'wishlist') readStock(b);
  if (!(await saveBottleToDB(b))) { showToast(zh ? '未能儲存，請再試一次' : 'Could not save, please try again'); return; }
  window.cellar.unshift(b);
  closeModal();
  renderBottleDetail(b.id);
}

function openStatusSheet(id) {
  const b = (window.cellar || []).find(x => String(x.id) === String(id));
  if (!b || blockIfVisitor()) return;
  sheetHTML(currentLang === 'zh' ? '更改狀態' : 'Change status', Object.keys(STATUS_LABEL).map(st =>
    `<button class="menu-row" aria-pressed="${b.status === st}" onclick="closeModal(); moveStatus('${jsArg(b.id)}', '${st}')"><span>${statusName(st)}</span>${b.status === st ? svgIcon('<path d="m5 12 5 5 9-10"/>') : ''}</button>`).join(''));
}
function openBottleMenu(id) {
  const b = (window.cellar || []).find(x => String(x.id) === String(id));
  if (!b || blockIfVisitor()) return;
  sheetHTML(bottleName(b), `
    <button class="menu-row" onclick="openEditBottleModal('${jsArg(b.id)}')"><span>${t('edit_info')}</span>${ICON.next}</button>
    <button class="menu-row menu-danger" onclick="closeModal(); deleteBottle('${jsArg(b.id)}')"><span>${t('btn_remove')}</span></button>`);
}
function openPhoto(id) {
  const b = (window.cellar || []).find(x => String(x.id) === String(id));
  if (b) sheetHTML(bottleName(b), `<img class="sheet-photo" src="${esc(bottleImage(b))}" alt="">`);
}

function timelineHTML(b) {
  const zh = currentLang === 'zh', bid = jsArg(b.id);
  const list = (b.tastings || []).slice().sort((p, q) => String(q.dateStr || q.date || '').localeCompare(String(p.dateStr || p.date || '')));
  if (!list.length) return `<p class="muted">${t('no_logs')}</p>`;
  const shown = foldState.open.has('all-logs') ? list : list.slice(0, 4);
  return shown.map(x => {
    const sid = jsArg(x.id), r = Number(x.rating) || 5;
    const place = [x.location, x.companions].filter(Boolean).join(' · ');
    return `
      <article class="log">
        <div class="log-top"><span>${esc(x.dateStr || x.date || '')}</span><span class="log-stars" aria-label="${r}/5">${'&#9733;'.repeat(r)}</span>${x.st ? `<span>${statusName(x.st)}</span>` : ''}</div>
        ${place ? `<p class="muted">${esc(place)}</p>` : ''}
        ${x.notes ? `<p>${esc(x.notes)}</p>` : ''}
        ${x.photo ? `<img src="${esc(x.photo)}" alt="" loading="lazy">` : ''}
        ${isVisitorMode ? '' : `<div class="log-actions">
          <button class="text-btn" onclick="openMemoryCard('${bid}', '${sid}')">${zh ? '紀念卡' : 'Card'}</button>
          <button class="text-btn" onclick="shareSingleSession('${bid}', '${sid}')">${zh ? '分享' : 'Share'}</button>
          <button class="text-btn" onclick="openAddSessionModal('${bid}', '${sid}')">${zh ? '編輯' : 'Edit'}</button>
          <button class="text-btn" onclick="deleteSession('${bid}', '${sid}')">${zh ? '刪除' : 'Delete'}</button>
          ${x.isPublic ? `<button class="text-btn" onclick="retractSession('${bid}', '${sid}')">${zh ? '收回公開' : 'Unpublish'}</button>` : ''}
        </div>`}
      </article>`;
  }).join('') + (list.length > shown.length ? `<button class="text-btn" onclick="foldState.open.add('all-logs'); refreshDetail('${bid}')">${zh ? '顯示更早的 ' + (list.length - 4) + ' 筆' : 'Show ' + (list.length - 4) + ' earlier'}</button>` : '');
}

function vmTotal(vm) {
  const v = ['mv', 'ql', 'dv', 'pv', 'sv', 'gv', 'cv', 'sto'].map(k => Number(vm?.[k] || 0));
  return v.some(x => x > 0) ? Math.round(v.reduce((a, x) => a + x, 0) / v.length) : 0;
}
function scoreBodyHTML(b, vm) {
  const zh = currentLang === 'zh';
  const best = deriveVerdict(b).key;
  return `${renderRadar(vm)}
      <div class="fold-sub">${zh ? '其他處理方式' : 'Other options'}</div>
      <dl class="facts">${VERDICT_ORDER.filter(k => k !== best).map(k => `<div><dt>${VERDICTS[k][zh ? 'otherZh' : 'otherEn']}</dt><dd>${esc(scoreReason(k, vm, zh))}</dd></div>`).join('')}</dl>
      <div class="fold-sub">${zh ? '評分佐證' : 'Cross-check'}</div>
      ${criticsBodyHTML(b, vm)}
      <div class="info-text" hidden>${zh
        ? '八維分數由 AI 依酒標資訊評估，每項滿分 100，圖中虛線為及格線 60。專業評價為 AI 整理或上網查證所得，只顯示評分級別與來源名稱，並非評審機構的官方評分。'
        : 'The eight scores are AI estimates from the label, out of 100; the dashed ring is the pass mark of 60. Critic info is an AI summary or web-checked result showing score bands and sources only, not an official rating.'}</div>`;
}
function renderRadar(vm) {
  const dimKeys = ['mv','ql','dv','pv','sv','gv','cv','sto'];
  const dimZh = { mv:"市場價值", ql:"品質工藝", dv:"飲用愉悅", pv:"配餐價值", sv:"社交話題", gv:"饋贈體面", cv:"收藏價值", sto:"陳放潛力" };
  const dimEn = { mv:"Market", ql:"Quality", dv:"Drinking", pv:"Pairing", sv:"Social", gv:"Gifting", cv:"Collection", sto:"Storage" };
  const labels = currentLang === 'zh' ? dimZh : dimEn;

  const total = vmTotal(vm);
  if (!total) return '';

  const cx = 140, cy = 140, R = 85;
  const n = dimKeys.length;
  const points = dimKeys.map((k,i)=>{
    const angle = (Math.PI*2*i/n) - Math.PI/2;
    const val = Math.max(5, Math.min(100, Number(vm[k]) || 60));
    const r = (val/100) * R;
    return [cx + r*Math.cos(angle), cy + r*Math.sin(angle)];
  });
  const axisPoints = dimKeys.map((k,i)=>{
    const angle = (Math.PI*2*i/n) - Math.PI/2;
    return [cx + R*Math.cos(angle), cy + R*Math.sin(angle)];
  });

  const polygon = points.map(p=>p.join(',')).join(' ');
  const zhL = currentLang === 'zh';
  const grade = total >= 80 ? { k: 'a', t: zhL ? '優秀' : 'Excellent' } : total >= 60 ? { k: 'b', t: zhL ? '及格' : 'Pass' } : { k: 'c', t: zhL ? '未及格' : 'Below pass' };
  
  // 同心圓刻度線 (50 與 100)
  const rings = [0.6, 1.0].map(f => {
    const ringPts = dimKeys.map((k,i)=>{
      const angle = (Math.PI*2*i/n) - Math.PI/2;
      return [cx + R*f*Math.cos(angle), cy + R*f*Math.sin(angle)].join(',');
    }).join(' ');
    return `<polygon points="${ringPts}" fill="none" stroke="#2a2e1d" stroke-dasharray="${f===0.6?'3,3':'none'}" stroke-width="1"/>`;
  }).join('');

  const axes = axisPoints.map(p => `<line x1="${cx}" y1="${cy}" x2="${p[0]}" y2="${p[1]}" stroke="#333722" stroke-width="1"/>`).join('');

  // 軸尖端外側直接標註維度名稱與金色實時得分
  const textLabels = dimKeys.map((k, i) => {
    const angle = (Math.PI*2*i/n) - Math.PI/2;
    const labelDist = R + 22;
    const lx = cx + labelDist * Math.cos(angle);
    const ly = cy + labelDist * Math.sin(angle) + 4;
    let anchor = "middle";
    if (Math.cos(angle) > 0.3) anchor = "start";
    else if (Math.cos(angle) < -0.3) anchor = "end";

    return `<text x="${lx}" y="${ly}" fill="#D4AF37" font-size="14" font-family="var(--sans)" font-weight="500" text-anchor="${anchor}">${labels[k]}</text>`;
  }).join('');

  const legend = dimKeys.map(k=>`
    <div class="legend-row"><span>${labels[k]}</span><b>${vm[k] ?? '60'}</b></div>
  `).join('');

  return `
    <div class="radar-wrap">
      <div class="radar-total"><b>${total}</b><span>${grade.t} · ${currentLang === 'zh' ? '八項平均，及格線 60' : 'average of eight, pass mark 60'}</span></div>
      <svg width="100%" viewBox="-44 -6 368 292" style="max-width:380px; margin:0 auto; display:block;">
        ${rings}
        ${axes}
        <polygon points="${polygon}" fill="rgba(212,175,55,0.25)" stroke="#D4AF37" stroke-width="2"/>
        ${points.map(p=>`<circle cx="${p[0]}" cy="${p[1]}" r="3.5" fill="#D4AF37" stroke="#000" stroke-width="1"/>`).join('')}
        ${textLabels}
      </svg>
      <div class="radar-legend">${legend}</div>
    </div>
  `;
}


async function moveStatus(id, newStatus, scope) {
  if (blockIfVisitor()) return;
  const b = (window.cellar || []).find(x => String(x.id) === String(id));
  if (!b) return;
  const zh = currentLang === 'zh', qty = bottleQty(b);
  const leaving = groupOf(b) === 'now' && ['finished', 'gifted'].includes(newStatus) && qty > 1;
  if (leaving && !scope) {
    const row = (s, label) => `<button class="menu-row" onclick="closeModal(); moveStatus('${jsArg(b.id)}', '${newStatus}', '${s}')"><span>${label}</span>${ICON.next}</button>`;
    sheetHTML(statusName(newStatus), row('one', zh ? '只計 1 支' : 'Just 1 bottle') + row('all', zh ? `全部 ${qty} 支` : `All ${qty} bottles`));
    return;
  }
  if (scope === 'one' && leaving) b.qty = qty - 1;
  else b.status = newStatus;
  await saveBottleToDB(b);
  showToast(scope === 'one' && leaving ? leftText(b) : (zh ? '✓ 已移至「' : '✓ Moved to ') + statusName(newStatus) + (zh ? '」' : ''));
  refreshDetail(id);
}
const leftText = b => currentLang === 'zh' ? `✓ 已減 1 支，尚餘 ${bottleQty(b)} 支` : `✓ 1 removed, ${bottleQty(b)} left`;
// 記錄「飲盡」時若有多於一支，只減一支；餘下的仍未開封
function finishOne(b) {
  if (groupOf(b) !== 'now' || bottleQty(b) < 2) { b.status = 'finished'; return; }
  b.qty = bottleQty(b) - 1;
  if (b.status !== 'kept') b.status = 'unopened';
  showToast(leftText(b));
}

function openEditBottleModal(id) {
  if (blockIfVisitor()) return;
  const b = (window.cellar || []).find(x => String(x.id) === String(id));
  if (!b) return;

  modalContainer.innerHTML = `
    <div class="modal-overlay" onclick="closeModal()">
      <div class="modal-card" role="dialog" aria-modal="true" style="max-width:380px; text-align:left;" onclick="event.stopPropagation()">
        <div style="font-size:var(--fs-4); font-weight:700; margin-bottom:14px; color:var(--gold);">
          ✏️ ${t('edit_info')}
        </div>
        <div style="font-size:var(--fs-1); color:var(--text-faint);">${currentLang==='zh'?'酒款名稱':'Bottle Name'}</div>
        <input type="text" id="edit-name" class="text-input" value="${esc(bottleName(b))}">

        <div style="display:grid; grid-template-columns: 1fr 1fr; gap:8px; margin-top:8px;">
          <div>
            <div style="font-size:var(--fs-1); color:var(--text-faint);">${currentLang==='zh'?'酒類別':'Category'}</div>
            <input type="text" id="edit-category" class="text-input" value="${esc(bottleCategory(b))}">
          </div>
          <div>
            <div style="font-size:var(--fs-1); color:var(--text-faint);">${currentLang==='zh'?'年份':'Vintage'}</div>
            <input type="text" id="edit-vintage" class="text-input" value="${esc(bottleVintage(b))}">
          </div>
        </div>

        <div style="display:grid; grid-template-columns: 1fr 1fr; gap:8px; margin-top:8px;">
          <div>
            <div style="font-size:var(--fs-1); color:var(--text-faint);">${currentLang==='zh'?'國家':'Country'}</div>
            <input type="text" id="edit-country" class="text-input" value="${esc(bottleCountry(b))}">
          </div>
          <div>
            <div style="font-size:var(--fs-1); color:var(--text-faint);">${currentLang==='zh'?'產區':'Region'}</div>
            <input type="text" id="edit-region" class="text-input" value="${esc(bottleRegion(b))}">
          </div>
        </div>

        <div style="display:flex; gap:10px; margin-top:18px;">
          <button class="btn btn-ghost btn-block" onclick="closeModal()">${currentLang==='zh'?'取消':'Cancel'}</button>
          <button class="btn btn-primary btn-block" onclick="saveEditedBottle('${jsArg(b.id)}')">${currentLang==='zh'?'儲存':'Save'}</button>
        </div>
      </div>
    </div>
  `;
}

async function saveEditedBottle(id) {
  if (blockIfVisitor()) return;
  const b = (window.cellar || []).find(x => String(x.id) === String(id));
  if (!b) return;

  b.identification.name = document.getElementById('edit-name').value.trim();
  const shown = { category: bottleCategory(b), vintage: bottleVintage(b), country: bottleCountry(b), region: bottleRegion(b) };
  for (const k in shown) {
    const v = document.getElementById('edit-' + k).value.trim();
    if (v === shown[k]) continue; // 未改動：不要把「無年份」等顯示用字寫入資料
    b.identification[k] = b.tags[k] = v; // 顯示時以 identification 優先，兩邊要一致
    delete b.identification[k + '_en'];
  }

  await saveBottleToDB(b);
  closeModal();
  refreshDetail(id);
}

let currentSessionRating = 5;
let currentSessStatus = 'opened';
function setSessStatus(st) {
  currentSessStatus = st;
  document.querySelectorAll('#sess-status button').forEach(el => el.classList.toggle('on', el.dataset.st === st));
}

function defaultNowStr() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

function openAddSessionModal(bottleId, editId) {
  if (blockIfVisitor()) return;
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  const defaultIso = now.toISOString().slice(0, 16);
  currentSessionRating = 5;
  currentSessStatus = 'opened';
  window._sessPhoto = null;
  window._sessEditId = editId || null;

  const cities = currentLang === 'zh' ? ['中環', '尖沙咀', '銅鑼灣', '旺角', '台中', '高雄', '台北', '東京', '大阪', '澳門'] : ['Central', 'Tsim Sha Tsui', 'Causeway Bay', 'Mong Kok', 'Taichung', 'Kaohsiung', 'Taipei', 'Tokyo', 'Osaka', 'Macau'];
  const scenes = currentLang === 'zh' ? ['家中陽台', '酒吧', '居酒屋', '露營星空下', '海邊', '朋友聚會', '餐廳'] : ['Home Balcony', 'Bar', 'Izakaya', 'Camping', 'Beach', 'Gathering', 'Restaurant'];

  const chips = [...cities.slice(0, 6), ...scenes.slice(0, 5)];
  modalContainer.innerHTML = `
    <div class="modal-overlay" onclick="closeModal()">
      <div class="modal-card sess-card" role="dialog" aria-modal="true" onclick="event.stopPropagation()">
        <div class="sess-top">
          <div class="sess-title">${t('btn_add_log')}</div>
          <div class="sess-tools">
            <div class="sess-photo-prev" id="sess-photo-prev" style="display:none;"></div>
            <div class="sess-photo-btns" id="sess-photo-btns">
              <button type="button" onclick="document.getElementById('sess-cam').click()" aria-label="${currentLang==='zh' ? '拍照' : 'Take photo'}"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg></button>
              <button type="button" onclick="document.getElementById('sess-pick').click()" aria-label="${currentLang==='zh' ? '相簿' : 'Gallery'}"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="14" rx="2"/><path d="m4 16 4-4 4 4 3-3 5 5"/></svg></button>
            </div>
            <button type="button" class="sess-x" aria-label="close" onclick="closeModal()">&times;</button>
          </div>
          <input type="file" id="sess-cam" accept="image/*" capture="environment" hidden onchange="onSessionPhoto(this)">
          <input type="file" id="sess-pick" accept="image/*" hidden onchange="onSessionPhoto(this)">
        </div>

        <div class="star-row sess-stars">${[1,2,3,4,5].map(n => `<button type="button" class="star-btn filled" id="sess-star-${n}" onclick="setModalRating(${n})">&#9733;</button>`).join('')}</div>
        <div class="sess-status" id="sess-status">
          <button type="button" class="on" data-st="opened" onclick="setSessStatus('opened')">${t('space_wood')}</button>
          <button type="button" data-st="finished" onclick="setSessStatus('finished')">${t('space_bar')}</button>
        </div>

        <input type="text" id="sess-loc" class="text-input" placeholder="${currentLang==='zh' ? '地點，例如：中環 酒吧' : 'Where, e.g. Central bar'}">
        <div class="sess-chips">${chips.map(c => `<button type="button" onclick="sessChip(this)">${c}</button>`).join('')}</div>
        <input type="text" id="sess-comp" class="text-input" placeholder="${currentLang==='zh' ? '同伴 (選填)' : 'With whom (optional)'}">
        <input type="text" id="sess-notes" class="text-input" placeholder="${currentLang==='zh' ? '一句感受 (選填)' : 'A few words (optional)'}">
        <label class="sess-date"><span>${currentLang==='zh' ? '時間' : 'When'}</span><input type="datetime-local" id="sess-date" value="${defaultIso}"></label>

        <div class="sess-actions">
          <button class="btn btn-ghost btn-block" onclick="closeModal()">${currentLang==='zh' ? '取消' : 'Cancel'}</button>
          <button class="btn btn-primary btn-block" onclick="saveNewSession('${jsArg(bottleId)}')">${currentLang==='zh' ? '儲存' : 'Save'}</button>
        </div>
      </div>
    </div>
  `;
  if (editId) {
    const bb = (window.cellar || []).find(x => String(x.id) === String(bottleId));
    const x = bb && (bb.tastings || []).find(q => String(q.id) === String(editId));
    if (x) {
      document.getElementById('sess-loc').value = x.location || '';
      document.getElementById('sess-comp').value = x.companions || '';
      document.getElementById('sess-notes').value = x.notes || '';
      if (x.dateStr) document.getElementById('sess-date').value = String(x.dateStr).replace(' ', 'T').slice(0, 16);
      setModalRating(x.rating || 5);
      setSessStatus(x.st || (bb.status === 'finished' ? 'finished' : 'opened'));
      if (x.photo) {
        window._sessPhoto = x.photo;
        const prev = document.getElementById('sess-photo-prev'), pb = document.getElementById('sess-photo-btns');
        if (prev) { prev.style.display = 'block'; prev.innerHTML = `<img src="${esc(x.photo)}" alt=""><button type="button" onclick="clearSessionPhoto()" aria-label="remove">&times;</button>`; }
        if (pb) pb.style.display = 'none';
      }
      const sv = document.querySelector('.sess-actions .btn-primary'); if (sv) sv.textContent = currentLang === 'zh' ? '更新' : 'Update';
    }
  }
}

function sessChip(btn) {
  const input = document.getElementById('sess-loc'); if (!input) return;
  const w = btn.textContent.trim();
  const parts = input.value.split(/\s+/).filter(Boolean);
  const k = parts.indexOf(w);
  if (k >= 0) parts.splice(k, 1); else parts.push(w);
  input.value = parts.join(' ');
  btn.classList.toggle('on', k < 0);
}




function setModalRating(n) {
  currentSessionRating = n;
  for (let i = 1; i <= 5; i++) {
    const el = document.getElementById(`sess-star-${i}`);
    if (el) el.classList.toggle('filled', i <= n);
  }
}

async function onSessionPhoto(input) {
  const f = input.files && input.files[0];
  input.value = '';
  if (!f) return;
  try {
    const raw = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
    window._sessPhoto = await shrinkDataUrl(raw, 1000, 0.75);
    const prev = document.getElementById('sess-photo-prev');
    if (prev) {
      prev.style.display = 'block';
      const pb = document.getElementById('sess-photo-btns'); if (pb) pb.style.display = 'none';
      prev.innerHTML = `<img src="${window._sessPhoto}" alt=""><button type="button" onclick="clearSessionPhoto()" aria-label="remove">&times;</button>`;
    }
  } catch (e) { showToast(currentLang==='zh'?'相片載入失敗，請重試':'Could not load the photo'); }
}
function clearSessionPhoto() {
  window._sessPhoto = null;
  const prev = document.getElementById('sess-photo-prev');
  if (prev) { prev.style.display = 'none'; prev.innerHTML = ''; }
  const pb = document.getElementById('sess-photo-btns'); if (pb) pb.style.display = '';
}

function latestTasting(b) {
  return (b.tastings || []).slice().sort((p, q) => String(p.dateStr || '').localeCompare(String(q.dateStr || ''))).pop();
}
// 以時間最新的一筆紀錄同步個人評分；用戶可能已自行搬去珍藏／饋贈，所以只在 setStatus 時才改狀態
function syncBottleFromTastings(b, setStatus) {
  const last = latestTasting(b);
  if (!last) return;
  b.personalRating = last.rating || b.personalRating;
  if (setStatus && last.st) b.status = last.st === 'finished' ? 'finished' : 'opened';
}
async function deleteSession(bottleId, sessionId) {
  if (blockIfVisitor()) return;
  const b = (window.cellar || []).find(x => String(x.id) === String(bottleId));
  const x = b && (b.tastings || []).find(q => String(q.id) === String(sessionId));
  if (!x) return;
  const zh = currentLang === 'zh';
  const ok = await askConfirm(zh ? '刪除這筆品鑑紀錄？\n刪除後無法復原。' : 'Delete this tasting log?\nThis cannot be undone.', { danger: true, ok: zh ? '刪除' : 'Delete', title: zh ? '刪除紀錄' : 'Delete log' });
  if (!ok) return;
  if (x.isPublic && !(await unpublishFromCommunityPool(bottleId, sessionId))) return;
  const setStatus = latestTasting(b) === x && b.status === x.st;
  b.tastings = b.tastings.filter(q => String(q.id) !== String(sessionId));
  syncBottleFromTastings(b, setStatus);
  await saveBottleToDB(b);
  refreshDetail(bottleId);
  showToast(zh ? '✓ 已刪除紀錄' : '✓ Log deleted');
}
async function saveNewSession(bottleId) {
  if (blockIfVisitor()) return;
  const b = (window.cellar || []).find(x => String(x.id) === String(bottleId));
  if (!b) return;
  if (typeof uploadPhotoIfNeeded === 'function' && await uploadPhotoIfNeeded(b)) await saveBottleToDB(b);

  const rawDate = document.getElementById('sess-date').value;
  const newSession = {
    id: 't_' + Date.now(),
    dateStr: rawDate ? rawDate.replace('T', ' ') : defaultNowStr(),
    location: document.getElementById('sess-loc').value.trim(),
    companions: document.getElementById('sess-comp').value.trim(),
    rating: currentSessionRating,
    st: currentSessStatus,
    notes: document.getElementById('sess-notes').value.trim()
  };
  const editId = window._sessEditId; window._sessEditId = null;
  const old = editId ? (b.tastings || []).find(q => String(q.id) === String(editId)) : null;
  if (window._sessPhoto) {
    let ph = window._sessPhoto;
    if (!/^https?:/.test(ph)) { try { if (typeof uploadPhotoDataUrl === 'function') ph = (await uploadPhotoDataUrl(ph)) || ph; } catch (e) {} }
    newSession.photo = ph;
    window._sessPhoto = null;
  }
  if (old) {
    newSession.id = old.id;
    if (old.isPublic) newSession.isPublic = old.isPublic;
    Object.keys(old).forEach(k => { if (!(k in newSession) && k !== 'photo') newSession[k] = old[k]; });
    b.tastings[b.tastings.indexOf(old)] = newSession;
    const oldSt = old.st || (b.status === 'finished' ? 'finished' : 'opened'); // 同編輯畫面的預設值一致
    const stChanged = newSession.st !== oldSt && latestTasting(b) === newSession;
    syncBottleFromTastings(b, stChanged && newSession.st !== 'finished');
    if (stChanged && newSession.st === 'finished') finishOne(b);
    await saveBottleToDB(b);
    closeModal();
    refreshDetail(bottleId);
    showToast(currentLang === 'zh' ? '✓ 已更新紀錄' : '✓ Log updated');
    return;
  }
  b.tastings.unshift(newSession);
  b.personalRating = newSession.rating;
  if (currentSessStatus === 'finished') finishOne(b); else b.status = 'opened';
  delete b.party;
  await saveBottleToDB(b);
  closeModal();
  refreshDetail(bottleId);
  openMemoryCard(bottleId, newSession.id, true);
}


// 探索池記錄 id：一筆品飲記錄只對應一個 id，重複發布只會取代
function exploreItemId(bottleId, sessionId) {
  return sessionId ? `${bottleId}_${sessionId}` : String(bottleId);
}


async function unpublishFromCommunityPool(bottleId, sessionId) {
  return retractExploreItems([exploreItemId(bottleId, sessionId), String(bottleId)]);
}
// 回傳是否成功；失敗時顯示原因，呼叫者不可當作已收回
async function retractExploreItems(ids) {
  let msg = '';
  try {
    const res = await apiFetch('/api/explore/delete', {
      method: 'POST',
      body: JSON.stringify({ ids, syncKey: getOrCreateSyncKey() })
    });
    if (res.ok) return true;
    const d = await res.json().catch(() => ({}));
    msg = apiErrorMessage(d.error, d);
  } catch (e) { msg = apiErrorMessage('NETWORK_ERROR'); }
  showToast((currentLang === 'zh' ? '未能收回公開分享。' : 'Could not remove the public share. ') + msg);
  return false;
}



async function publishCellarForShare() {
  const key = getOrCreateSyncKey();
  const ownerName = localStorage.getItem('bottlesense_profile_name') || '品飲家';
  try {
    // 存放位置屬私人資料，不放入分享
    // imageData 只係 image 嘅重複副本 (多數係大型 base64)，分享時唔送，減少上載時間
    const cellar = (window.cellar || []).map(({ imageData, place, ...b }) => (b.image || !imageData ? b : { ...b, image: imageData }));
    // 未登入時相片未上載，會直接放入分享內容，先縮細
    const small = async v => { if (!isDataUrl(v)) return v; try { return await shrinkDataUrl(v, 900, 0.7); } catch (e) { return v; } };
    for (const b of cellar) {
      b.image = await small(b.image);
      if (Array.isArray(b.tastings)) b.tastings = await Promise.all(b.tastings.map(async s => (isDataUrl(s.photo) ? { ...s, photo: await small(s.photo) } : s)));
    }
    const res = await apiFetch('/api/cellar/publish', {
      method: 'POST',
      body: JSON.stringify({ syncKey: key, cellar, ownerName })
    });
    const data = await res.json();
    if (res.ok && data.shareId) return data.shareId;
  } catch(e) {}
  showToast(currentLang === 'zh' ? '分享連結建立失敗，請檢查網路後重試' : 'Could not create share link, please retry');
  return null;
}

let _shareBusy = false;
// 建立連結需時，期間顯示載入；系統分享面板打不開時改為複製連結
async function shareLink(title, text, query = '') {
  if (_shareBusy || blockIfVisitor()) return;
  _shareBusy = true;
  const zh = currentLang === 'zh';
  modalContainer.innerHTML = `<div class="modal-overlay"><div class="modal-card reco-card" role="dialog" aria-modal="true" aria-live="polite"><div class="reco-loading"><div class="reco-spin"></div><div>${zh ? '正在建立分享連結…' : 'Creating share link…'}</div><small>${zh ? '酒款較多時需時數秒' : 'This can take a few seconds for a large cellar'}</small></div></div></div>`;
  let shareId = null;
  try { shareId = await publishCellarForShare(); } finally { _shareBusy = false; closeModal(); }
  if (!shareId) return;
  const url = `${appUrl()}?cellar=${encodeURIComponent(shareId)}${query}${refSuffix()}`;
  if (navigator.share) {
    try { await navigator.share({ title, text, url }); return; }
    catch (err) { if (err && err.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(`${text}\n${url}`);
    showToast(t('copied_toast'));
  } catch (e) {
    showToast(zh ? '未能開啟分享，請稍後再試' : 'Could not open sharing, please try again');
  }
}
async function shareEntireCellar() {
  const n = (window.cellar || []).length;
  if (n) await shareLink('BottleSense', currentLang === 'zh' ? `歡迎參觀我的酒窖，內有 ${n} 款酒。` : `Take a look at my cellar: ${n} bottles.`);
}
async function shareSingleBottle(id) {
  const b = (window.cellar || []).find(x => String(x.id) === String(id));
  if (b) await shareLink(bottleName(b), bottleName(b), '&bottle=' + encodeURIComponent(b.id));
}
async function shareSingleSession(bottleId, sessionId) {
  const b = (window.cellar || []).find(x => String(x.id) === String(bottleId));
  const x = b && (b.tastings || []).find(q => String(q.id) === String(sessionId));
  if (x) await shareLink(bottleName(b), [bottleName(b), String(x.dateStr || '').slice(0, 10) + ' ' + '★'.repeat(x.rating || 5), x.notes].filter(Boolean).join('\n'), '&bottle=' + encodeURIComponent(b.id));
}

async function loadPublicCellar(key, sharedShelf, sharedBottleId) {
  try {
    const res = await fetch(`${WORKER_API_URL}/api/cellar/get?key=${encodeURIComponent(key)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '找不到酒櫃');

    isVisitorMode = true;
    visitorCellarData = data;
    window.cellar = Array.isArray(data.cellar) ? data.cellar.map(normalizeBottle) : [];

    if (sharedBottleId) {
      renderBottleDetail(sharedBottleId);
    } else {
      currentGroup = sharedShelf === 'wishlist' ? 'wish' : ['bar', 'gift'].includes(sharedShelf) ? 'past' : 'now';
      renderCellar();
    }
  } catch(e) {
    await askConfirm(e.message || (currentLang==='zh'?'無法載入公開酒櫃':'Unable to load this cellar'), { single: true, title: currentLang==='zh'?'無法載入':'Unable to load', ok: currentLang==='zh'?'返回':'Back' });
    exitVisitorMode();
  }
}

function exitVisitorMode(next = landing) {
  isVisitorMode = false;
  visitorCellarData = null;
  history.replaceState(history.state, '', location.pathname);
  refreshCellar().then(next);
}

/* ---------------- 拍照對位校準 HUD ---------------- */
let currentRawFile = null;
let cropScale = 1.0;
let cropTranslateX = 0;
let cropTranslateY = 0;
let isPanning = false;
let startPanX = 0, startPanY = 0;
let initialPinchDist = 0;
let initialScaleOnPinch = 1;

function openCamera() { if (cameraInput) cameraInput.click(); }
function openGallery() { if (galleryInput) galleryInput.click(); }

if (cameraInput) cameraInput.addEventListener('change', e => onImageSelected(e.target.files?.[0]));
if (galleryInput) galleryInput.addEventListener('change', e => onImageSelected(e.target.files?.[0]));

function onImageSelected(file) {
  if (!file) return;
  currentRawFile = file;
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      // 相片預縮放防卡死：48MP/12MP巨圖在記憶體內先進行 1920px 快速降採樣，徹底防止手機 Safari 記憶體崩潰
      const maxDim = 1920;
      let w = img.width, h = img.height;
      if (w > maxDim || h > maxDim) {
        if (w > h) { h = Math.round((h * maxDim) / w); w = maxDim; }
        else { w = Math.round((w * maxDim) / h); h = maxDim; }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);

      const cropImg = document.getElementById('cropTargetImage');
      cropImg.src = canvas.toDataURL('image/jpeg', 0.90);
      openCropModal();
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function openCropModal() {
  const modal = document.getElementById('crop-modal');
  modal.style.display = 'flex';
  ensureBackEntry();
  cropScale = 1.0;
  cropTranslateX = 0;
  cropTranslateY = 0;
  document.getElementById('zoomSlider').value = 1;
  updateCropTransform();
  initCropInteractions();
}

function closeCropModal() {
  document.getElementById('crop-modal').style.display = 'none';
  if (cameraInput) cameraInput.value = '';
  if (galleryInput) galleryInput.value = '';
}

function onSliderZoom(val) {
  cropScale = parseFloat(val);
  updateCropTransform();
}

function updateCropTransform() {
  const wrap = document.getElementById('cropImageWrap');
  if (wrap) {
    wrap.style.transform = `translate(${cropTranslateX}px, ${cropTranslateY}px) scale(${cropScale})`;
  }
}

function initCropInteractions() {
  const viewport = document.getElementById('cropViewport');

  viewport.onwheel = (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.1 : -0.1;
    cropScale = Math.min(3, Math.max(0.5, cropScale + delta));
    document.getElementById('zoomSlider').value = cropScale;
    updateCropTransform();
  };

  const onPointerDown = (e) => {
    if (e.touches && e.touches.length === 2) {
      initialPinchDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      initialScaleOnPinch = cropScale;
      return;
    }
    isPanning = true;
    const pt = e.touches ? e.touches[0] : e;
    startPanX = pt.clientX - cropTranslateX;
    startPanY = pt.clientY - cropTranslateY;
  };

  const onPointerMove = (e) => {
    if (e.touches && e.touches.length === 2) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      if (initialPinchDist > 0) {
        cropScale = Math.min(3, Math.max(0.5, initialScaleOnPinch * (dist / initialPinchDist)));
        document.getElementById('zoomSlider').value = cropScale;
        updateCropTransform();
      }
      return;
    }
    if (!isPanning) return;
    const pt = e.touches ? e.touches[0] : e;
    cropTranslateX = pt.clientX - startPanX;
    cropTranslateY = pt.clientY - startPanY;
    updateCropTransform();
  };

  const onPointerUp = () => {
    isPanning = false;
    initialPinchDist = 0;
  };

  viewport.addEventListener('mousedown', onPointerDown);
  window.addEventListener('mousemove', onPointerMove);
  window.addEventListener('mouseup', onPointerUp);

  viewport.addEventListener('touchstart', onPointerDown, { passive: false });
  viewport.addEventListener('touchmove', onPointerMove, { passive: false });
  viewport.addEventListener('touchend', onPointerUp);
}

// 畫面上看得見的範圍，換算為原圖像素；相片被拖離畫面時回傳 null (改用全圖)
function visibleCropArea(img) {
  const r = img.getBoundingClientRect();
  const v = document.getElementById('cropViewport').getBoundingClientRect();
  const k = img.naturalWidth / r.width;
  const x = Math.round(Math.max(0, v.left - r.left) * k), y = Math.round(Math.max(0, v.top - r.top) * k);
  const w = Math.round((Math.min(r.right, v.right) - r.left) * k) - x, h = Math.round((Math.min(r.bottom, v.bottom) - r.top) * k) - y;
  return w >= 100 && h >= 100 ? { x, y, w, h } : null;
}

let scanRun = null;    // 最近一次辨識：{ ctl, cancelled }
const scanRuns = new Set(); // 所有仍在進行的辨識
let failedScan = null; // 可直接重試的相片
let scanScreen = null; // 重畫目前的辨識畫面 (切換語言用)

function confirmCropAndScan(isFullImage = false) {
  const cropImg = document.getElementById('cropTargetImage');
  const area = isFullImage ? null : visibleCropArea(cropImg); // 必須在關閉裁切畫面前量度
  let dataUrl = cropImg.src;
  if (area) {
    const canvas = document.createElement('canvas');
    canvas.width = area.w;
    canvas.height = area.h;
    canvas.getContext('2d').drawImage(cropImg, area.x, area.y, area.w, area.h, 0, 0, area.w, area.h);
    dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  }
  closeCropModal();
  return runScan(dataUrl);
}

// 用戶可在等候時去其他頁面：完成後只在仍停留於辨識畫面時才跳轉，否則以提示通知
// 重複掃描：酒名、年份相同，而酒廠、容量沒有衝突，才當作同一款。寧可漏合併，也不可混淆兩款酒
const plainKey = v => foldText(v || '').replace(/[^\p{L}\p{N}]/gu, '');
const vintageKey = b => (String(bottleVintage(b)).match(/(19|20)\d{2}/) || [plainKey(vintageText(b))])[0];
const volumeMl = v => { const m = String(v || '').toLowerCase().match(/([\d.]+)\s*(ml|cl|l|毫升|公升)/); return m ? Math.round(m[1] * ({ cl: 10, l: 1000, 公升: 1000 }[m[2]] || 1)) : 0; };
function sameBottle(a, b) {
  const x = safeIdentification(a), y = safeIdentification(b), name = plainKey(x.name);
  const p = plainKey(x.producer), q = plainKey(y.producer), v = volumeMl(x.vol), w = volumeMl(y.vol);
  return !!name && name === plainKey(y.name) && vintageKey(a) === vintageKey(b)
    && (!p || !q || p.includes(q) || q.includes(p)) && (!v || !w || v === w);
}
// 已飲用的酒不合併：再買一支要另開紀錄，才不會改動舊紀錄
function findSameBottle(b) {
  const list = (window.cellar || []).filter(x => groupOf(x) === 'now' && sameBottle(x, b));
  return ['unopened', 'kept', 'opened'].map(st => list.find(x => x.status === st)).find(Boolean) || list[0];
}
let lastMerge = null; // 供詳情頁復原；重新開啟 App 後不保留
function mergeScan(old, fresh) {
  // 手動輸入的酒沒有 AI 資料，掃描後補上；已有的資料不覆蓋
  if (!hasAdvice(old)) {
    old.scan = fresh.scan;
    for (const k in fresh.identification) if (!old.identification[k]) old.identification[k] = fresh.identification[k];
    if (!bottleImage(old)) old.image = fresh.image;
    if (!old.pairing && fresh.pairing) old.pairing = fresh.pairing;
  }
  old.qty = bottleQty({ qty: bottleQty(old) + 1 });
  lastMerge = { id: old.id, qty: old.qty, fresh };
}
function mergeNoteHTML(b) {
  if (isVisitorMode || !lastMerge || lastMerge.id !== b.id || lastMerge.qty !== bottleQty(b) || groupOf(b) !== 'now') return '';
  const zh = currentLang === 'zh';
  return `<p class="page-note">${zh ? `已有此酒，數量增至 ${qtyText(lastMerge.qty)}。` : `Already in your cellar. Now ${qtyText(lastMerge.qty)}.`} <button class="text-btn" onclick="undoMerge(false)">${zh ? '不增加' : 'Do not add'}</button> <button class="text-btn" onclick="undoMerge(true)">${zh ? '另存一款' : 'Save separately'}</button></p>`;
}
async function undoMerge(separate) {
  const m = lastMerge, b = m && (window.cellar || []).find(x => x.id === m.id);
  if (!b || blockIfVisitor() || bottleQty(b) !== m.qty) return;
  lastMerge = null;
  b.qty = bottleQty({ qty: m.qty - 1 });
  await saveBottleToDB(b);
  if (separate) { window.cellar.unshift(m.fresh); await saveBottleToDB(m.fresh); }
  refreshDetail(b.id);
  if (separate) renderBottleDetail(m.fresh.id);
  else showToast(currentLang === 'zh' ? `✓ 數量維持 ${qtyText(b.qty)}` : `✓ Still ${qtyText(b.qty)}`);
}

async function runScan(dataUrl) {
  const run = scanRun = { ctl: new AbortController(), cancelled: false };
  scanRuns.add(run);
  const watching = () => navKey === 'scan' && scanRun === run;
  const zh = currentLang === 'zh';
  failedScan = null;
  showScanLoading();

  try {
    const result = await identifyBottle(dataUrl.split(',')[1], 'image/jpeg', run.ctl);
    if (run.cancelled) return;
    if (result && result.vm) {
      result.vm = calibrateValueMap(result.vm, result.category, result.name);
    }

    const bottle = normalizeBottle({
      id: uid(),
      image: dataUrl,
      identification: result,
      scan: result,
      ...(result && result.pairing ? { pairing: result.pairing } : {}),
      tags: {
        category: result.category || '酒類',
        vintage: result.vintage || '',
        country: result.country || '',
        region: result.region || ''
      },
      tastings: [],
      isFavorite: false,
      status: 'unopened',
      addedAt: Date.now()
    });

    const same = findSameBottle(bottle);
    if (same) {
      mergeScan(same, bottle);
      await saveBottleToDB(same);
      if (watching()) { renderBottleDetail(same.id); return; }
      showToast(zh ? `✓ 已有此酒，數量增至 ${qtyText(bottleQty(same))}：${bottleName(same)}` : `✓ Already in your cellar, now ${qtyText(bottleQty(same))}: ${bottleName(same)}`);
      if (navKey === 'cellar' && !modalContainer.firstElementChild) renderCellar();
      return;
    }
    window.cellar.unshift(bottle);
    await saveBottleToDB(bottle);
    if (watching()) { renderBottleDetail(bottle.id); return; }
    showToast((zh ? '✓ 辨識完成，已放入酒窖：' : '✓ Added to your cellar: ') + bottleName(bottle));
    if (navKey === 'cellar' && !modalContainer.firstElementChild) renderCellar();
  } catch(err) {
    if (run.cancelled) return;
    const quota = err && err.code === 'QUOTA_EXCEEDED';
    const msg = err?.message || (zh ? '辨識失敗，請確保酒標清晰後重試。' : 'Recognition failed. Please try again.');
    if (!quota && !SCAN_NO_RETRY.includes(err?.code)) failedScan = dataUrl;
    if (!watching()) {
      showToast((zh ? '辨識失敗：' : 'Scan failed: ') + msg);
      if (navKey === 'home' && !modalContainer.firstElementChild) renderHome(); // 顯示重試按鈕
    } else if (quota) showQuotaExhausted(err.data);
    else showScanError(msg);
  } finally { scanRuns.delete(run); if (scanRun === run) scanRun = null; }
}
// 用同一張相片再試也不會成功的錯誤
const SCAN_NO_RETRY = ['NOT_ALCOHOL', 'BAD_IMAGE_SIZE', 'PAYLOAD_TOO_LARGE', 'TEMP_BLOCKED', 'BANNED'];
function cancelScan(run) {
  if (run) { run.cancelled = true; run.ctl.abort(); }
}

async function identifyBottle(image, mediaType, ctl) {
  // 設上限等候時間，避免上游無回應時畫面一直轉圈
  const timer = setTimeout(() => ctl.abort(), 90000);
  let res;
  try {
    res = await apiFetch('/api/scan', {
      method: 'POST',
      body: JSON.stringify({ image, mediaType, lang: currentLang }),
      signal: ctl.signal
    });
  } catch (e) {
    const code = e && e.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR';
    const er = new Error(apiErrorMessage(code)); er.code = code; throw er;
  } finally { clearTimeout(timer); }
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) { const e = new Error(apiErrorMessage(data.error, data) || `AI API Error (${res.status})`); e.code = data.error; e.data = data; throw e; }
  if (data._quota) {
    try { localStorage.setItem('bottlesense_quota', JSON.stringify({ tier: data._quota.tier, used: data._quota.used, limit: data._quota.limit, bonus: data._quota.bonus || 0 })); } catch (e) {}
    const left = (data._quota.limit - data._quota.used) + (data._quota.bonus || 0);
    if (left <= 2) showToast(currentLang === 'zh' ? `本月餘下 ${left} 次 AI 辨識${data._quota.tier === 'guest' ? '（登入後可獲更多）' : ''}` : `${left} AI scans left this month`);
  }
  return data || {};
}

function enterScanScreen(redraw) {
  enterView('scan');
  window._detailId = null;
  currentView = 'scan';
  setActiveNav('nav-home');
  scanScreen = redraw;
}
function showScanLoading() {
  enterScanScreen(showScanLoading);
  const zh = currentLang === 'zh';
  main.innerHTML = `
    <div class="loading-view">
      <div class="loading-ring"></div>
      <h2 style="font-size:var(--fs-4);">${t('analyzing_title')}</h2>
      <p style="color:var(--text-muted); font-size:var(--fs-2); margin-top:10px;">${t('analyzing_desc')}</p>
      <p style="color:var(--text-faint); font-size:var(--fs-2); margin:18px 0 22px;">${zh ? '您可先瀏覽其他頁面，完成後會通知您。' : 'Feel free to browse; we will let you know when it is done.'}</p>
      <button class="btn btn-ghost" onclick="cancelScan(scanRun); goBack()">${t('btn_cancel')}</button>
    </div>
  `;
}

function showQuotaExhausted(data) {
  enterScanScreen(() => showQuotaExhausted(data));
  const zh = currentLang === 'zh';
  const tier = (data && data.tier) || 'guest';
  const limit = (data && data.limit) || '';
  const now = new Date();
  const reset = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const resetStr = zh ? `${reset.getMonth() + 1} 月 1 日` : reset.toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  const desc = tier === 'guest'
    ? (zh ? `未登入每月可免費鑑識 ${limit} 次<br>本月額度已全數使用<br>登入後可獲更多額度，並可雲端備份酒窖` : `Guests get ${limit} free appraisals a month.<br>This month's allowance is used up.<br>Sign in for more, plus cloud backup.`)
    : (zh ? `本月 ${limit} 次鑑識額度已全數使用<br>可邀請朋友獲取額外額度<br>或等待下月重置` : `Your ${limit} appraisals for this month are used.<br>Invite friends for extra credits,<br>or wait for the monthly reset.`);
  main.innerHTML = `
    <div class="loading-view quota-out">
      <div class="quota-out-ring"><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9"/></svg></div>
      <h2 style="font-size:var(--fs-4); margin-top:6px;">${zh ? '本月鑑識額度已用完' : 'Monthly appraisals used up'}</h2>
      <p style="color:var(--text-muted); font-size:var(--fs-2); line-height:1.9; margin:12px 20px 8px; text-wrap:balance;">${desc}</p>
      <p style="color:var(--text-faint); font-size:var(--fs-1); margin:0 24px 22px;">${zh ? '額度將於 ' + resetStr + ' 重置' : 'Resets on ' + resetStr}</p>
      ${tier === 'guest'
        ? `<button class="btn btn-primary" style="min-width:210px;" onclick="openSettings('auth')">${zh ? '登入 / 註冊，獲取更多額度' : 'Sign in for more'}</button>`
        : `<button class="btn btn-primary" style="min-width:210px;" onclick="openSettings('credits')">${zh ? '邀請朋友，獲取額度' : 'Invite friends for credits'}</button>`}
      <button class="btn btn-ghost" style="margin-top:10px; min-width:210px;" onclick="goHome()">${zh ? '返回' : 'Back'}</button>
    </div>`;
}

function showScanError(msg) {
  enterScanScreen(() => showScanError(msg));
  const zh = currentLang === 'zh';
  main.innerHTML = `
    <div class="loading-view">
      <div style="font-size:var(--fs-5); margin-bottom:16px;">⚠️</div>
      <h2 style="font-size:var(--fs-4);">${zh ? '未能完成辨識' : 'Scan not completed'}</h2>
      <p style="color:var(--text-muted); font-size:var(--fs-2); margin:12px 20px 24px;">${esc(msg)}</p>
      ${failedScan ? `<button class="btn btn-primary" style="min-width:210px;" onclick="runScan(failedScan)">${zh ? '用同一張相片重試' : 'Retry this photo'}</button>` : ''}
      <button class="btn btn-ghost" style="margin-top:10px; min-width:210px;" onclick="openCropModal()">${zh ? '重新對準相片' : 'Reframe the photo'}</button>
      <button class="btn btn-ghost" style="margin-top:10px; min-width:210px; border-color:transparent;" onclick="goBack()">${zh ? '返回' : 'Back'}</button>
    </div>
  `;
}


async function deleteBottle(id) {
  if (blockIfVisitor()) return;
  if (!(await askConfirm(t('confirm_delete'), { title: currentLang==='zh'?'從酒窖移除':'Remove from cellar', ok: currentLang==='zh'?'移除':'Remove', danger: true }))) return;
  const idx = (window.cellar || []).findIndex(x => String(x.id) === String(id));
  if (idx < 0) return;
  window.cellar.splice(idx, 1);
  await deleteBottleFromDB(id);
  goBack();
}


/* =======================================================================
   電郵註冊／OTP免密碼登入與個人問候系統 (Pure Email Auth)
   100% 徹底清除所有手遊專屬碼，全面統一為現代純電郵免密碼登入與註冊體系
======================================================================= */

let authFlowState = {
  step: 'email', // 'email' | 'register_form' | 'register_sent' | 'login_otp'
  email: '',
  name: ''
};

let loginOtpCountdownTimer = null;
let settingsActiveTab = 'auth'; // 'auth' | 'credits' | 'account'


function renderMe() {
  if (isVisitorMode) { exitVisitorMode(renderMe); return; }
  enterView('me');
  window._detailId = null;
  currentView = 'me';
  setActiveNav('nav-me');
  const zh = currentLang === 'zh';
  const bound = localStorage.getItem('bottlesense_account_bound');
  const name = localStorage.getItem('bottlesense_profile_name') || (bound || '').split('@')[0];
  const row = (title, value, act) => `<button class="menu-row" onclick="${act}"><span>${title}</span><span class="fold-value">${esc(value)}</span>${ICON.next}</button>`;
  main.innerHTML = `
    <div class="view">
      <header class="page-head"><h1>${t('nav_me')}</h1></header>
      <section class="me-card">
        ${bound ? `<h2>${esc(name)}</h2><p class="muted">${esc(bound)}</p><p class="muted" id="syncText"></p>`
          : `<h2>${zh ? '尚未登入' : 'Not signed in'}</h2><p class="muted">${zh ? '登入後可備份酒窖，並在不同裝置同步。' : 'Sign in to back up your cellar and sync devices.'}</p><button class="btn btn-primary btn-block" onclick="openSettings('auth')">${zh ? '登入 / 註冊' : 'Sign in'}</button>`}
      </section>
      ${bound ? `<div class="menu-group">
        ${row(zh ? '帳號' : 'Account', '', "openSettings('account')")}
        ${row(zh ? '額度與邀請' : 'Credits and invites', '', "openSettings('credits')")}
      </div>` : ''}
      <div class="menu-group">
        ${row(zh ? '語言' : 'Language', zh ? '中文' : 'English', 'toggleLanguage()')}
        ${row(zh ? '匯出酒窖' : 'Export cellar', 'CSV', 'exportCellarCSV()')}
        ${row(zh ? '加入手機主畫面' : 'Add to home screen', '', 'showPwaInstallModal()')}
        ${row(zh ? '私隱與條款' : 'Privacy and terms', '', 'showPrivacyModal()')}
      </div>
      ${bound ? `<button class="btn btn-ghost btn-block" onclick="executeAccountLogout()">${zh ? '登出' : 'Log out'}</button>` : ''}
    </div>`;
  setSyncStatus(window._syncState || 'ok');
}
function openSettings(page) {
  settingsActiveTab = page;
  renderSettings();
}


// 2. 設定頁面：未登入呈現「電郵登入/註冊」；已登入呈現「個人資料」與「帳號管理」
function renderSettings() {
  const boundAccount = localStorage.getItem('bottlesense_account_bound');
  const zh = currentLang === 'zh';
  const page = boundAccount ? (settingsActiveTab === 'credits' ? 'credits' : 'account') : 'auth';
  let contentHTML = '';
  if (page === 'credits') {
    contentHTML = creditsCardHTML() || `<p class="muted">${zh ? '額度資料載入中，請稍後再開啟。' : 'Loading, please reopen shortly.'}</p>`;
  } else if (page === 'account') {
    contentHTML = `
      <label class="field-label" for="edit-profile-name">${zh ? '名稱' : 'Name'}</label>
      <input type="text" id="edit-profile-name" class="text-input" maxlength="60" value="${esc(localStorage.getItem('bottlesense_profile_name') || boundAccount.split('@')[0])}">
      <button id="btn-save-profile" class="btn btn-primary btn-block" onclick="executeSaveProfile()">${zh ? '儲存' : 'Save'}</button>
      <button class="btn btn-ghost btn-block" onclick="logoutAllDevices()">${zh ? '登出其他裝置' : 'Sign out other devices'}</button>
      <details class="fold">
        <summary><span>${zh ? '永久註銷帳號' : 'Delete account'}</span>${ICON.down}</summary>
        <div class="fold-body">
          <p class="muted">${zh ? '會刪除電郵、所有酒款和筆記，無法復原。' : 'Erases your email, bottles and notes. This cannot be undone.'}</p>
          <label class="check"><input type="checkbox" id="delete-account-confirm-check" onchange="toggleDeleteAccountButton(this.checked)"><span>${zh ? '確認永久註銷並清空所有資料' : 'I want to delete everything'}</span></label>
          <button id="btn-delete-account" class="btn btn-danger btn-block" style="display:none;" onclick="executeDeleteAccountPermanently()">${zh ? '永久刪除' : 'Delete forever'}</button>
        </div>
      </details>`;
  } else {
    if (authFlowState.step === 'email') {
      contentHTML = `
        <div class="form">
          <div style="font-size:var(--fs-1); color:var(--text-faint); margin-bottom:14px; line-height:1.5;">
            ${currentLang === 'zh' ? '輸入您的電郵地址即可快速登入或註冊酒窖：' : 'Enter your email address to sign in or register:'}
          </div>



          <div style="font-size:var(--fs-1); color:var(--text-faint); margin-bottom:4px;">
            ${currentLang === 'zh' ? '電郵地址' : 'Email Address'}
          </div>
          <input type="email" id="auth-email" class="text-input" style="margin-top:0; padding:11px 12px; font-size:var(--fs-2);" value="${esc(authFlowState.email)}" placeholder="${currentLang === 'zh' ? 'name@example.com' : 'name@example.com'}">
          
          <!-- 左邊：註冊帳號 (btn-ghost)；右邊：登入酒窖 (btn-primary) -->
          <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px; margin-top:16px;">
            <button class="btn btn-ghost btn-block" style="padding:11px; font-size:var(--fs-2);" onclick="handleStartRegister()">
              ${currentLang === 'zh' ? '註冊帳號' : 'Register'}
            </button>
            <button class="btn btn-primary btn-block" style="padding:11px; font-size:var(--fs-2);" onclick="handleStartLogin()">
              ${currentLang === 'zh' ? '登入酒窖' : 'Login'}
            </button>
          </div>
        </div>
      `;
    } else if (authFlowState.step === 'register_form') {
      contentHTML = `
        <div class="form">
          <div style="background:rgba(0,0,0,0.3); border:1px solid var(--line); border-radius:8px; padding:8px 10px; font-size:var(--fs-1); color:var(--text-muted); margin-bottom:12px; word-break:break-all;">
            ✉️ ${esc(authFlowState.email)}
          </div>
          <div id="field-wrap-name">
            <div style="font-size:var(--fs-1); font-weight:600; color:var(--text); margin-bottom:4px;">
              ${currentLang === 'zh' ? '姓名' : 'Name'} <span style="color:var(--danger); font-weight:700;">*</span>
            </div>
            <input type="text" id="reg-name" class="text-input" style="margin-top:0; padding:9px 12px; font-size:var(--fs-2);" value="${esc(authFlowState.name)}" placeholder="${currentLang === 'zh' ? '請輸入姓名' : 'Enter name'}" oninput="clearNameFieldError()">
            <div id="reg-name-error" style="display:none; font-size:var(--fs-1); color:var(--danger); margin-top:4px; font-weight:600;">
              ⚠️ ${currentLang === 'zh' ? '請填寫姓名以完成註冊' : 'Please enter your name'}
            </div>
          </div>
          <label style="display:flex; align-items:flex-start; gap:8px; font-size:var(--fs-1); color:var(--text-muted); margin-top:14px; cursor:pointer; line-height:1.4;">
            <input type="checkbox" id="reg-terms-check" style="margin-top:2px; accent-color:var(--gold);">
            <span>
              ${currentLang === 'zh'
                ? '我已年滿 18 歲，並同意 <a href="javascript:void(0)" onclick="showPrivacyModal(true)" style="color:var(--gold); text-decoration:underline;">使用條款</a> 及 <a href="javascript:void(0)" onclick="showPrivacyModal(true)" style="color:var(--gold); text-decoration:underline;">私隱政策</a> <span style="color:var(--danger);">*</span>'
                : 'I am 18 or older and agree to the <a href="javascript:void(0)" onclick="showPrivacyModal(true)" style="color:var(--gold);">Terms</a> and <a href="javascript:void(0)" onclick="showPrivacyModal(true)" style="color:var(--gold);">Privacy</a> <span style="color:var(--danger);">*</span>'}
            </span>
          </label>
          <button class="btn btn-primary btn-block" style="padding:10px; margin-top:14px; font-size:var(--fs-2);" onclick="executeSendVerificationLink()">
            ${currentLang === 'zh' ? '發送驗證碼' : 'Send code'}
          </button>
          <button class="btn btn-ghost btn-block" style="padding:8px; margin-top:8px; font-size:var(--fs-1); border-color:transparent; color:var(--text-faint);" onclick="backToEmailStep()">
            ← ${currentLang === 'zh' ? '返回修改電郵' : 'Back to Email'}
          </button>
        </div>
      `;
    } else if (authFlowState.step === 'login_otp') {
      contentHTML = `
        <div class="form" style="text-align:center;">
          <h3 style="font-size:var(--fs-4); margin-bottom:6px;">
            ${currentLang === 'zh' ? '輸入電郵驗證碼' : 'Enter email code'}
          </h3>
          <div style="font-size:var(--fs-1); color:var(--text-muted); margin-bottom:14px; line-height:1.4;">
            ${currentLang === 'zh' ? '6 位數安全驗證碼已發送至：' : 'A 6-digit code has been sent to:'}<br>
            <strong style="color:var(--text); word-break:break-all;">${esc(authFlowState.email)}</strong>
          </div>
          <div style="margin-bottom:14px;">
            <input type="text" id="login-otp" class="text-input" placeholder="------" maxlength="6" inputmode="numeric" autocomplete="one-time-code" oninput="handleOtpInput(this)" onpaste="handleOtpPaste(event)" style="letter-spacing:8px; font-size:var(--fs-5); font-weight:800; text-align:center; padding:10px; color:var(--gold);">
          </div>
          <button class="btn btn-primary btn-block" style="padding:10px; font-size:var(--fs-2); font-weight:700;" onclick="executeLoginWithOtp()">
            ${currentLang === 'zh' ? '確認登入並載入酒窖' : 'Verify & Load Cellar'}
          </button>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-top:12px;">
            <button id="btn-login-resend" class="btn btn-ghost btn-sm" style="font-size:var(--fs-1); padding:4px 10px;" onclick="resendLoginOtp()">
              ${currentLang === 'zh' ? '重新發送驗證碼' : 'Resend Code'}
            </button>
            <button class="btn btn-ghost btn-sm" style="font-size:var(--fs-1); padding:4px 10px; border-color:transparent; color:var(--text-faint);" onclick="backToEmailStep()">
              ${currentLang === 'zh' ? '返回修改電郵' : 'Change Email'}
            </button>
          </div>
        </div>
      `;
    }
  }

  sheetHTML({ credits: zh ? '額度與邀請' : 'Credits and invites', account: zh ? '帳號' : 'Account', auth: zh ? '登入 / 註冊' : 'Sign in' }[page], contentHTML);
}

// 3. OTP 自動輸入與貼上秒登入
function handleOtpInput(inputEl) {
  if (!inputEl) return;
  const val = (inputEl.value || '').replace(/\D/g, '').slice(0, 6);
  inputEl.value = val;
  if (val.length === 6) executeLoginWithOtp();
}

function handleOtpPaste(e) {
  const pasteData = (e.clipboardData || window.clipboardData)?.getData('text') || '';
  const match = pasteData.match(/\d{6}/);
  if (match) {
    e.preventDefault();
    const inputEl = document.getElementById('login-otp');
    if (inputEl) {
      inputEl.value = match[0];
      executeLoginWithOtp();
    }
  }
}

// 4. 執行 OTP 驗證並自動從雲端還原酒窖
async function executeLoginWithOtp() {
  const otpInput = document.getElementById('login-otp');
  const otp = (otpInput?.value || '').trim();
  const email = (authFlowState.email || '').trim().toLowerCase();
  if (!email || otp.length !== 6) {
    showToast(currentLang === 'zh' ? '請輸入完整的 6 位數驗證碼' : 'Please enter the 6-digit code');
    return;
  }
  showToast(currentLang === 'zh' ? '正在驗證並載入酒窖…' : 'Verifying code & loading cellar...');
  try {
    const clientSyncKey = localStorage.getItem('bottlesense_sync_key') || '';
    // 訪客期間在本機加入的酒款/品飲記錄一併帶入帳號 (與雲端資料合併，不覆蓋)
    const localCellar = (typeof readAllLocal === 'function') ? await readAllLocal() : [];
    const localDeleted = (typeof getDeletedMap === 'function') ? getDeletedMap() : {};
    const res = await apiFetch('/api/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ email, otp, syncKey: clientSyncKey, localCellar: localCellar.map(withoutLocalPhotos), localDeleted, ref: localStorage.getItem('bottlesense_ref') || '' })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(apiErrorMessage(data.error, data) || '驗證失敗');
    setSessionToken(data.token);
    localStorage.setItem('bottlesense_plan', data.plan || 'free');
    try { localStorage.removeItem('bottlesense_ref'); } catch (e) {}
    if (Array.isArray(data.granted)) data.granted.forEach(announceGrant);
    _authExpiredShown = false;

    if (data.cellar) {
      keepLocalPhotos(data.cellar, localCellar);
      await restoreCellarToLocal(data.cellar, data.syncKey, data.name || data.email, data.deleted);
    }
    localStorage.setItem('bottlesense_account_bound', data.email);
    schedulePhotoMigration();
    localStorage.setItem('bottlesense_profile_name', data.name || email.split('@')[0]);
    localStorage.setItem('bottlesense_registered', 'true');
    closeModal();
    refreshMe();
    showToast(currentLang === 'zh' ? '✓ 登入成功！已還原雲端酒窖' : '✓ Logged in! Cloud cellar restored');

    // 首次登入成功彈出 PWA 加入主畫面邀請
    if (!localStorage.getItem('bottlesense_pwa_prompted')) {
      localStorage.setItem('bottlesense_pwa_prompted', 'true');
      setTimeout(() => { showPwaFirstLoginInvite(); }, 800);
    }

    rerenderPage();
  } catch (err) {
    showToast('登入失敗: ' + err.message);
  }
}

// 5. 點擊「登入酒窖」發送 6 位數驗證碼
async function handleStartLogin(overrideEmail) {
  let email = overrideEmail;
  if (!email) {
    const emailInput = document.getElementById('auth-email');
    email = (emailInput?.value || '').trim().toLowerCase();
  }
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!email || !emailRegex.test(email)) {
    showToast(currentLang === 'zh' ? '請輸入有效的電郵地址 (例如 user@gmail.com)' : 'Please enter a valid email address');
    return;
  }
  authFlowState.email = email;
  showToast(currentLang === 'zh' ? '正在發送登入驗證碼…' : 'Sending login code...');
  try {
    const res = await apiFetch('/api/auth/send-otp', {
      method: 'POST',
      body: JSON.stringify({ email })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(apiErrorMessage(data.error, data) || (currentLang === 'zh' ? '發送失敗' : 'Failed to send'));
    authFlowState.step = 'login_otp';
    renderSettings();
    if (data.devOtp) {
      setTimeout(() => {
        const otpEl = document.getElementById('login-otp');
        if (otpEl) {
          otpEl.value = data.devOtp;
        }
      }, 100);
      showToast(currentLang === 'zh' ? `⚠️ 測試驗證碼已自動填入：${data.devOtp}` : `⚠️ Test code auto-filled: ${data.devOtp}`);
    } else {
      showToast(currentLang === 'zh' ? '✓ 驗證碼已發送至您的電郵信箱！' : '✓ Code sent to your inbox!');
    }
    startLoginOtpCountdown();
  } catch (err) {
    showToast('發送失敗: ' + err.message);
  }
}

// 6. 點擊「註冊帳號」防呆檢查
async function handleStartRegister() {
  const emailInput = document.getElementById('auth-email');
  const email = (emailInput?.value || '').trim().toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!email || !emailRegex.test(email)) {
    showToast(currentLang === 'zh' ? '請輸入有效的電郵地址' : 'Please enter a valid email');
    return;
  }
  try {
    const checkRes = await apiFetch('/api/auth/check-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const checkData = await checkRes.json();
    if (checkData.exists) {
      showToast(currentLang === 'zh' ? '⚠️ 此電郵已經註冊過！已自動為您切換至「登入模式」' : '⚠️ Email already registered! Switched to login mode.');
      authFlowState.email = email;
      handleStartLogin(email);
      return;
    }
  } catch (e) {}

  authFlowState.email = email;
  authFlowState.step = 'register_form';
  renderSettings();
}

// 7. 發送註冊認證電郵
async function executeSendVerificationLink() {
  const nameInput = document.getElementById('reg-name');
  const name = (nameInput?.value || '').trim();
  if (!name) {
    const err = document.getElementById('reg-name-error');
    if (err) err.style.display = 'block';
    return;
  }
  const termsCheck = document.getElementById('reg-terms-check');
  if (!termsCheck?.checked) {
    showToast(currentLang === 'zh' ? '請先確認年滿 18 歲並同意條款' : 'Please confirm your age and agree to the terms');
    return;
  }
  authFlowState.name = name;

  showToast(currentLang === 'zh' ? '正在發送註冊驗證碼…' : 'Sending verification code...');
  try {
    const res = await apiFetch('/api/auth/send-otp', {
      method: 'POST',
      body: JSON.stringify({ email: authFlowState.email, name, adult: true, type: 'register' })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(apiErrorMessage(data.error, data) || (currentLang === 'zh' ? '發送失敗' : 'Failed to send'));

    authFlowState.step = 'login_otp';
    renderSettings();
    if (data.devOtp) {
      setTimeout(() => {
        const otpEl = document.getElementById('login-otp');
        if (otpEl) {
          otpEl.value = data.devOtp;
        }
      }, 100);
      showToast(currentLang === 'zh' ? `⚠️ 測試驗證碼已自動填入：${data.devOtp}` : `⚠️ Test code auto-filled: ${data.devOtp}`);
    } else {
      showToast(currentLang === 'zh' ? '✓ 驗證碼已發送至您的信箱，請輸入完成註冊！' : '✓ Verification code sent to email!');
    }
    startLoginOtpCountdown();
  } catch (err) {
    showToast('發送失敗: ' + err.message);
  }
}

function clearNameFieldError() {
  const err = document.getElementById('reg-name-error');
  if (err) err.style.display = 'none';
}

function backToEmailStep() {
  authFlowState.step = 'email';
  if (loginOtpCountdownTimer) clearInterval(loginOtpCountdownTimer);
  renderSettings();
}

function startLoginOtpCountdown() {
  let seconds = 60;
  const btn = document.getElementById('btn-login-resend');
  if (btn) {
    btn.disabled = true;
    btn.textContent = `${currentLang === 'zh' ? '重新發送' : 'Resend'} (${seconds}s)`;
  }
  if (loginOtpCountdownTimer) clearInterval(loginOtpCountdownTimer);
  loginOtpCountdownTimer = setInterval(() => {
    seconds--;
    const b = document.getElementById('btn-login-resend');
    if (seconds <= 0) {
      clearInterval(loginOtpCountdownTimer);
      if (b) {
        b.disabled = false;
        b.textContent = currentLang === 'zh' ? '重新發送驗證碼' : 'Resend Code';
      }
    } else if (b) {
      b.textContent = `${currentLang === 'zh' ? '重新發送' : 'Resend'} (${seconds}s)`;
    }
  }, 1000);
}

function resendLoginOtp() {
  if (authFlowState.email) {
    handleStartLogin(authFlowState.email);
  }
}

// 8. 儲存個人檔案修改
async function executeSaveProfile() {
  const zh = currentLang === 'zh';
  const name = document.getElementById('edit-profile-name')?.value.trim();
  if (!name) { showToast(zh ? '請輸入名稱' : 'Please enter a name'); return; }
  try {
    const res = await apiFetch('/api/profile/update', { method: 'POST', body: JSON.stringify({ name }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(apiErrorMessage(d.error, d) || (zh ? '儲存失敗' : 'Could not save')); return; }
  } catch (e) { showToast(apiErrorMessage('NETWORK_ERROR')); return; }
  localStorage.setItem('bottlesense_profile_name', name);
  localStorage.setItem('bottlesense_owner_name', name);
  showToast(zh ? '✓ 已儲存' : '✓ Saved');
  closeModal();
  rerenderPage();
}

// 9. 登出帳號
async function executeAccountLogout() {
  const confirmMsg = currentLang === 'zh'
    ? '確定要登出帳號？系統會先將酒窖備份至雲端，再清空這部裝置的資料。重新以電郵登入即可再次載入。'
    : 'Log out? Your cellar is backed up to the cloud first, then cleared from this device. Sign in with your email again to restore it.';
  if (!(await askConfirm(confirmMsg, { title: currentLang==='zh'?'登出帳號':'Log out', ok: currentLang==='zh'?'登出':'Log out' }))) return;

  showToast(currentLang === 'zh' ? '正在備份至雲端…' : 'Backing up to the cloud…');
  if (!(await flushSync())) {
    // 登入已過期：handleAuthExpired 已保留本機酒款並要求重新登入
    if (!localStorage.getItem('bottlesense_account_bound')) return;
    const force = await askConfirm(currentLang === 'zh'
      ? '未能連線備份，部分酒款或筆記可能尚未上傳雲端。\n現在登出會清空這部裝置的資料，未備份的內容將無法復原。'
      : 'Backup failed. Some bottles or notes may not be in the cloud yet.\nLogging out now clears this device, and anything not backed up is lost for good.',
      { danger: true, title: currentLang === 'zh' ? '尚未完成備份' : 'Backup not finished', ok: currentLang === 'zh' ? '仍要登出' : 'Log out anyway' });
    if (!force) return;
  }
  try { await apiFetch('/api/auth/logout', { method: 'POST' }); } catch(e) {}
  setSessionToken('');
  localStorage.removeItem('bottlesense_plan');
  localStorage.removeItem('bottlesense_me');
  if (typeof clearLocalCellar === 'function') await clearLocalCellar();
  window.cellar = [];
  localStorage.removeItem('bottlesense_sync_key');
  localStorage.removeItem('bottlesense_deleted');
  getOrCreateSyncKey();
  localStorage.removeItem('bottlesense_account_bound');
  localStorage.removeItem('bottlesense_owner_name');
  localStorage.removeItem('bottlesense_profile_name');
  localStorage.removeItem('bottlesense_profile_birthday');
  localStorage.removeItem('bottlesense_profile_gender');
  localStorage.removeItem('bottlesense_registered');

  authFlowState = { step: 'email', email: '', name: '' };
  showToast(currentLang === 'zh' ? '✓ 已成功登出並清空本機藏酒資料' : '✓ Logged out and cleared local data');
  goHome();
}

function toggleDeleteAccountButton(checked) {
  const btn = document.getElementById('btn-delete-account');
  if (btn) btn.style.display = checked ? 'block' : 'none';
}

async function executeDeleteAccountPermanently() {
  const email = localStorage.getItem('bottlesense_account_bound');
  if (!email) return;
  if (!(await askConfirm(currentLang === 'zh' ? '⚠️ 此操作將永久刪除帳號、清空雲端與本地所有藏酒，且無法復原！確定要執行嗎？' : '⚠️ Permanently delete account and all cellar data? This cannot be undone!', { title: currentLang === 'zh' ? '永久刪除帳號' : 'Delete account permanently', ok: currentLang === 'zh' ? '永久刪除' : 'Delete forever', danger: true }))) return;

  showToast(currentLang === 'zh' ? '正在註銷帳號…' : 'Deleting account...');
  try {
    const clientSyncKey = localStorage.getItem('bottlesense_sync_key');
    const res = await apiFetch('/api/account/delete', {
      method: 'POST',
      body: JSON.stringify({ email, syncKey: clientSyncKey })
    });
    if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(apiErrorMessage(d.error, d) || `Error (${res.status})`); }
  } catch (e) {
    const why = e instanceof TypeError ? apiErrorMessage('NETWORK_ERROR') : e.message;
    await askConfirm((currentLang === 'zh' ? '帳號未能確認註銷，本機資料維持不變。\n' : 'We could not confirm the deletion. Data on this device is unchanged.\n') + why, { single: true, title: currentLang === 'zh' ? '註銷失敗' : 'Deletion failed' });
    return;
  }

  if (typeof clearLocalCellar === 'function') await clearLocalCellar();
  window.cellar = [];
  localStorage.clear();
  authFlowState = { step: 'email', email: '', name: '' };
  showToast(currentLang === 'zh' ? '✓ 帳號已永久註銷' : '✓ Account permanently deleted');
  closeModal();
  goHome();
}

async function restoreCellarToLocal(cellarData, syncKey, name, deleted) {
  if (syncKey) localStorage.setItem('bottlesense_sync_key', syncKey);
  if (name) localStorage.setItem('bottlesense_profile_name', name);
  if (deleted && typeof deleted === 'object') setDeletedMap({ ...getDeletedMap(), ...deleted });
  // 以雲端合併結果為準寫入本機 (不逐筆觸發同步，避免用舊資料覆蓋雲端)
  if (Array.isArray(cellarData)) {
    if (typeof hlcSeen === 'function') hlcSeen(cellarData);
    const keep = new Set(cellarData.map(b => String(b.id)));
    const existing = await readAllLocal();
    const toDel = existing.filter(b => !keep.has(String(b.id)) && deleted && deleted[b.id]).map(b => b.id);
    if (toDel.length) await deleteBottlesLocalRaw(toDel);
    await putBottlesLocalRaw(cellarData);
  }
  await refreshCellar();
}

async function clearLocalCellar() {
  scanRuns.forEach(cancelScan); // 進行中的辨識不可寫入登出後的酒窖
  try {
    const db = await openDB(DB_NAME);
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
  } catch (e) {}
}

function showPwaInstallModal() {
  modalContainer.innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this) closeModal()">
      <div class="modal-card" role="dialog" aria-modal="true" style="max-width:360px; padding:24px 20px; text-align:left;">
        <h2 style="margin-bottom:14px; font-size:var(--fs-4); text-align:center; color:var(--gold);">
          ${currentLang==='zh'?'安裝 BottleSense 到手機主畫面':'Add to Home Screen'}
        </h2>
        
        <div style="display:flex; flex-direction:column; gap:12px; font-size:var(--fs-2); color:var(--text); line-height:1.6;">
          <div style="background:var(--surface-2); padding:12px 14px; border-radius:12px; border:1px solid var(--line);">
            <div style="font-weight:700; color:var(--gold); margin-bottom:4px;">🍎 iOS (Safari)</div>
            <div>${currentLang==='zh'?'點擊下方「<strong style="color:var(--text);">分享</strong>」圖示 <span style="font-size:var(--fs-2);">⎋</span> ➔ 往下滑選擇「<strong style="color:var(--text);">加入主畫面</strong>」即完成。':'Tap bottom <strong style="color:var(--text);">Share</strong> <span style="font-size:var(--fs-2);">⎋</span> ➔ Scroll and select <strong style="color:var(--text);">Add to Home Screen</strong>.'}</div>
          </div>

          <div style="background:var(--surface-2); padding:12px 14px; border-radius:12px; border:1px solid var(--line);">
            <div style="font-weight:700; color:var(--gold); margin-bottom:4px;">🤖 Android (Chrome)</div>
            <div>${currentLang==='zh'?'點擊右上角「<strong style="color:var(--text);">⋮</strong>」選單 ➔ 選擇「<strong style="color:var(--text);">安裝應用程式</strong>」或「新增至主螢幕」。':'Tap top-right <strong style="color:var(--text);">⋮</strong> menu ➔ Select <strong style="color:var(--text);">Install App</strong> or Add to Home Screen.'}</div>
          </div>

          <div style="background:var(--surface-2); padding:12px 14px; border-radius:12px; border:1px solid var(--line);">
            <div style="font-weight:700; color:var(--gold); margin-bottom:4px;">💻 ${currentLang==='zh'?'電腦版':'Desktop'} (Chrome / Edge / Safari)</div>
            <div>${currentLang==='zh'?'點擊網址列右側出現的「<strong style="color:var(--text);">⊕ 安裝</strong>」圖示即可擁有原生桌面體驗。':'Click the <strong style="color:var(--text);">⊕ Install</strong> icon in the browser address bar for desktop app.'}</div>
          </div>
        </div>

        <button class="btn btn-primary btn-block" style="margin-top:16px;" onclick="closeModal()">${t('btn_close')}</button>
      </div>
    </div>
  `;
}

function showPwaFirstLoginInvite() {
  modalContainer.innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this) closeModal()">
      <div class="modal-card" role="dialog" aria-modal="true" style="max-width:350px; text-align:center; padding:22px 18px;">
        <div style="font-size:var(--fs-5); margin-bottom:8px;">🍾</div>
        <h3 style="font-size:var(--fs-4); color:var(--gold); margin-bottom:8px;">
          ${currentLang==='zh'?'加入手機主畫面，體驗秒速開啟':'Add to Home Screen'}
        </h3>
        <p style="font-size:var(--fs-1); color:var(--text-muted); line-height:1.5; margin-bottom:16px;">
          ${currentLang==='zh'?'將 BottleSense 安裝至手機，享受全螢幕酒窖、離線瀏覽與極致順暢的專業品飲手記！':'Install BottleSense on your phone for fullscreen cellar, offline access and instant launch!'}
        </p>
        <button class="btn btn-primary btn-block" style="padding:10px; margin-bottom:8px; font-weight:700;" onclick="showPwaInstallModal()">
          📲 ${currentLang==='zh'?'查看如何安裝':'View Install Guide'}
        </button>
        <button class="btn btn-ghost btn-block" style="border-color:transparent; color:var(--text-faint); padding:8px;" onclick="closeModal()">
          ${currentLang==='zh'?'暫時略過':'Maybe later'}
        </button>
      </div>
    </div>
  `;
}






function closeModal() { modalContainer.innerHTML = ''; }

async function initApp() {
  try {
    captureRefParam();
    applyStaticI18n();
    await refreshCellar();
    const params = new URLSearchParams(location.search);
    const publicKey = params.get('cellar') || params.get('key');
    const sharedShelf = params.get('shelf');
    const sharedBottleId = params.get('bottle');

    if (publicKey) {
      setTimeout(checkAge, 700);
      await loadPublicCellar(publicKey, sharedShelf, sharedBottleId);
      return;
    }
    landing();
    if (params.get('debug') === 'quota') {
      const dt = params.get('tier') === 'guest' ? 'guest' : (params.get('tier') === 'free' ? 'free' : (localStorage.getItem('bottlesense_account_bound') ? 'free' : 'guest'));
      showQuotaExhausted({ tier: dt, limit: dt === 'guest' ? 8 : 40 });
    }
    schedulePhotoMigration();
    setTimeout(checkAge, 900);
    if (getSessionToken()) setTimeout(refreshMe, 1500);
    if (localStorage.getItem('bottlesense_account_bound')) {
      if (!getSessionToken()) handleAuthExpired(); else syncToCloudKV();
    } else setSyncStatus('ok');
    window.addEventListener('online', () => scheduleSync());
    window.addEventListener('offline', () => setSyncStatus('offline'));
  } catch(e) {
    window.cellar = [];
    renderHome();
  }
}

// 酒款已被刪除 (刪除優先)：移出畫面，正在睇佢就返回酒窖
function onBottleGone(id) {
  window.cellar = (window.cellar || []).filter(x => String(x.id) !== String(id));
  showToast(currentLang === 'zh' ? '此酒款已在其他裝置移除' : 'This bottle was removed on another device');
  if (String(window._detailId) === String(id)) {
    if (document.querySelector('.modal-overlay')) closeModal();
    window._detailId = null;
    goBack();
  }
}

// 雲端有較新資料寫入本機後，重新整理畫面
function onCloudCellarChanged() {
  if (isVisitorMode) return;
  window.cellar = Array.isArray(window.cellar) ? window.cellar.map(normalizeBottle) : [];
  // 正在睇嘅酒已喺其他裝置刪除
  if (window._detailId && !window.cellar.some(x => String(x.id) === String(window._detailId))) { onBottleGone(window._detailId); return; }
  // 正在睇酒款詳情：唔重畫 (否則由首頁入嘅詳情會被彈返首頁，亦會打斷輸入)；資料已更新，下次打開就見到
  if (window._detailId) return;
  if (document.querySelector('.modal-overlay')) return;
  rerenderPage();
}

// 切回 App(PWA 回到前景)時拉取其他裝置的更新
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !isVisitorMode && localStorage.getItem('bottlesense_account_bound')) {
    syncToCloudKV();
  }
});

document.addEventListener('DOMContentLoaded', initApp);



// 公開分享功能已移除；舊版曾公開的紀錄仍可在此收回
async function retractSession(bottleId, sessionId) {
  if (blockIfVisitor()) return;
  const b = (window.cellar || []).find(x => String(x.id) === String(bottleId));
  const x = b && (b.tastings || []).find(q => String(q.id) === String(sessionId));
  if (!x || !(await unpublishFromCommunityPool(bottleId, sessionId))) return;
  x.isPublic = false;
  await saveBottleToDB(b);
  showToast(currentLang === 'zh' ? '✓ 已收回公開紀錄' : '✓ Unpublished');
  refreshDetail(bottleId);
}





/* ---------------- PWA service worker ---------------- */
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}



/* ---------------- 匯出 CSV ---------------- */
function exportCellarCSV() {
  const rows = [['名稱', '酒莊/品牌', '類別', '國家', '產區', '年份', '狀態', '收藏', '加入日期', '品飲次數', '最近評分', '最近品飲備註', '數量', '存放位置', 'AI 評分']];
  const stName = { unopened: '未開封', opened: '品鑑中', finished: '已品畢', kept: '典藏', gifted: '已贈送', sold: '已售出', wishlist: '心儀' };
  (window.cellar || []).forEach(b => {
    const last = (b.tastings || [])[0] || {};
    rows.push([bottleName(b), (b.identification && b.identification.producer) || '', bottleCategory(b), bottleCountry(b), bottleRegion(b), bottleVintage(b),
      stName[b.status] || b.status, b.isFavorite ? '是' : '', b.addedAt ? new Date(b.addedAt).toISOString().slice(0, 10) : '', (b.tastings || []).length, last.rating || '', last.notes || '', bottleQty(b), b.place || '', bottleScore(b) || '']);
  });
  const esc2 = v => '"' + String(v ?? '').replace(/"/g, '""').replace(/^([=+\-@])/, "'$1") + '"';
  const csv = '\ufeff' + rows.map(r => r.map(esc2).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'bottlesense-cellar-' + new Date().toISOString().slice(0, 10) + '.csv';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------------- 年齡確認 ---------------- */
function checkAge() {
  if (document.querySelector('.modal-overlay')) return;
  let ageOk = '', blocked = '';
  try { ageOk = localStorage.getItem('bottlesense_age_ok') || ''; blocked = localStorage.getItem('bottlesense_age_blocked') || ''; } catch (e) { return; }
  const zh = currentLang === 'zh';
  if (blocked) { showAgeBlocked(); return; }
  if (!ageOk) {
    modalContainer.innerHTML = `
      <div class="modal-overlay">
        <div class="modal-card" role="dialog" aria-modal="true" style="max-width:360px; text-align:center;">
          <div style="font-size:var(--fs-5); margin-bottom:6px;">🍷</div>
          <h2 style="color:var(--gold); font-size:var(--fs-4); margin-bottom:10px;">${zh ? '年齡確認' : 'Age confirmation'}</h2>
          <p style="font-size:var(--fs-2); color:var(--text-muted); line-height:1.6; margin-bottom:16px;">${zh ? 'BottleSense 與酒類相關，只供年滿 18 歲（及符合所在地法定飲酒年齡）人士使用。您是否已年滿 18 歲？' : 'BottleSense is about alcoholic drinks and is for adults aged 18+ (and of legal drinking age where you live). Are you 18 or older?'}</p>
          <button class="btn btn-primary btn-block" onclick="confirmAge(true)">${zh ? '我已年滿 18 歲' : 'I am 18 or older'}</button>
          <button class="btn btn-ghost btn-block" style="margin-top:8px;" onclick="confirmAge(false)">${zh ? '我未滿 18 歲' : 'I am under 18'}</button>
          <p style="font-size:var(--fs-1); color:var(--text-faint); margin-top:12px;">${zh ? '請適量飲酒，飲酒不駕駛。' : 'Please drink responsibly.'}</p>
        </div>
      </div>`;
    return;
  }
}
function confirmAge(isAdult) {
  try { localStorage.setItem(isAdult ? 'bottlesense_age_ok' : 'bottlesense_age_blocked', '1'); } catch (e) {}
  closeModal();
  if (!isAdult) showAgeBlocked();
}
function showAgeBlocked() {
  const zh = currentLang === 'zh';
  document.body.innerHTML = `<div style="min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px; background:#11120D; color:#e8e6dc; text-align:center; font-family:-apple-system,sans-serif;"><div><div style="font-size:var(--fs-5);">🚫</div><h2 style="color:#D4AF37; margin:10px 0;">${zh ? '未能使用本服務' : 'Not available'}</h2><p style="color:#9a9a8c; line-height:1.6;">${zh ? 'BottleSense 只供年滿 18 歲人士使用。' : 'BottleSense is for adults aged 18+.'}</p></div></div>`;
}


// 私隱政策在 App 內以彈窗顯示 (PWA 全螢幕模式冇返回掣，開新頁會被困住)
async function showPrivacyModal(fromRegister) {
  if (fromRegister) authFlowState.name = document.getElementById('reg-name')?.value || '';
  const close = fromRegister ? "openSettings('auth')" : 'closeModal()'; // 註冊途中閱讀條款，關閉後返回表格
  const zh = currentLang === 'zh';
  modalContainer.innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this) ${close}">
      <div class="modal-card" role="dialog" aria-modal="true" style="max-width:420px; text-align:left; display:flex; flex-direction:column;" onclick="event.stopPropagation()">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
          <h2 style="color:var(--gold); font-size:var(--fs-4); margin:0;">${zh ? '私隱政策與使用條款' : 'Privacy & Terms'}</h2>
          <button class="icon-btn" aria-label="Close" onclick="${close}">✕</button>
        </div>
        <div id="privacy-body" class="privacy-body">${zh ? '載入中…' : 'Loading…'}</div>
      </div>
    </div>`;
  try {
    const res = await fetch('privacy.html');
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('main > p:first-child, script, style').forEach(n => n.remove());
    const el = document.getElementById('privacy-body');
    if (el) el.innerHTML = doc.querySelector('main').innerHTML;
  } catch (e) {
    const el = document.getElementById('privacy-body');
    if (el) el.textContent = zh ? '暫時無法載入，請連線後再試。' : 'Unable to load. Please try again online.';
  }
}


/* ---------------- 年齡 / 額度 / 兌換碼 / 邀請 ---------------- */
function getMe() { try { return JSON.parse(localStorage.getItem('bottlesense_me') || 'null'); } catch (e) { return null; } }
function refSuffix() { const me = getMe(); return me && me.refCode ? '&ref=' + encodeURIComponent(me.refCode) : ''; }
function captureRefParam() {
  try {
    const p = new URLSearchParams(location.search);
    const r = (p.get('ref') || '').toUpperCase();
    if (/^[0-9A-F]{8}$/.test(r) && !localStorage.getItem('bottlesense_account_bound')) localStorage.setItem('bottlesense_ref', r);
  } catch (e) {}
}
function announceGrant(g) {
  const zh = currentLang === 'zh';
  if (!g) return;
  if (g.src === 'birthday') showToast(zh ? `🎂 生日快樂！送您 ${g.n} 次 AI 辨識額度` : `🎂 Happy birthday! +${g.n} scans`);
  else if (g.src === 'campaign') showToast(zh ? `🎁 ${g.name || '活動'}：送您 ${g.n} 次 AI 辨識額度` : `🎁 ${g.name || 'Promo'}: +${g.n} scans`);
  else if (g.src === 'referral') showToast(zh ? `🤝 邀請獎勵：+${g.n} 次 AI 辨識額度` : `🤝 Referral reward: +${g.n} scans`);
}
async function refreshMe() {
  if (!getSessionToken()) return null;
  try {
    const res = await apiFetch('/api/me');
    if (!res.ok) return null;
    const me = await res.json();
    localStorage.setItem('bottlesense_me', JSON.stringify(me));
    localStorage.setItem('bottlesense_plan', me.plan || 'free');
    (me.granted || []).forEach(announceGrant);
    return me;
  } catch (e) { return null; }
}
async function redeemCode() {
  const el = document.getElementById('redeem-code');
  const code = (el && el.value || '').trim();
  if (!code) return;
  try {
    const res = await apiFetch('/api/redeem', { method: 'POST', body: JSON.stringify({ code }) });
    const d = await res.json();
    if (!res.ok) { showToast(apiErrorMessage(d.error, d) || '兌換失敗'); return; }
    const zh = currentLang === 'zh';
    const parts = [];
    if (d.scans) parts.push(zh ? `+${d.scans} 次辨識` : `+${d.scans} scans`);
    if (d.proDays) parts.push(zh ? `Pro ${d.proDays} 日` : `Pro ${d.proDays} days`);
    showToast('🎁 ' + (zh ? '兌換成功：' : 'Redeemed: ') + parts.join(' / '));
    if (d.voucher) setTimeout(() => askConfirm((d.voucher.text || '') + (d.voucher.url ? '\n' + d.voucher.url : ''), { single: true, title: d.voucher.title || (zh ? '禮遇' : 'Reward'), ok: zh ? '好的' : 'OK' }), 400);
    await refreshMe();
    renderSettings();
  } catch (e) { showToast(currentLang === 'zh' ? '兌換失敗，請稍後再試' : 'Failed'); }
}
function inviteLink() {
  const me = getMe();
  return me && me.refCode ? `${appUrl()}?ref=${me.refCode}` : '';
}
async function shareInvite() {
  const link = inviteLink();
  if (!link) return;
  const zh = currentLang === 'zh';
  const text = zh ? '我正在用 BottleSense 管理酒窖，使用我的邀請連結註冊，我們都能獲得額外 AI 辨識額度：' : 'I use BottleSense for my cellar. Sign up with my link and we both get bonus scans:';
  try {
    if (navigator.share) { await navigator.share({ title: 'BottleSense', text, url: link }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text + ' ' + link); showToast(zh ? '✓ 邀請連結已複製' : '✓ Invite link copied'); }
  catch (e) { prompt(zh ? '複製邀請連結：' : 'Copy link:', link); }
}


function creditsCardHTML() {
  const me = getMe();
  if (!me) return '';
  const zh = currentLang === 'zh';
  const pro = me.plan === 'pro';
  const left = Math.max(0, (me.quota?.limit || 0) - (me.quota?.used || 0));
  const proTxt = pro ? (me.proUntil ? (zh ? `Pro 至 ${new Date(me.proUntil).toISOString().slice(0, 10)}` : `Pro until ${new Date(me.proUntil).toISOString().slice(0, 10)}`) : 'Pro') : (zh ? '免費版' : 'Free');
  return `
    <div class="form">
      <div style="font-size:var(--fs-1); font-weight:700; color:var(--gold); margin-bottom:8px;">${zh ? '我的額度' : 'My credits'} · ${proTxt}</div>
      <div style="font-size:var(--fs-1); color:var(--text); line-height:1.7;">
        ${zh ? `本月 AI 辨識：餘 <strong style="color:var(--gold);">${left}</strong> / ${me.quota?.limit || 0} 次` : `Monthly scans left: <strong style="color:var(--gold);">${left}</strong> / ${me.quota?.limit || 0}`}<br>
        ${zh ? `額外額度：<strong style="color:var(--gold);">${me.bonus || 0}</strong> 次（90 日內有效）` : `Bonus scans: <strong style="color:var(--gold);">${me.bonus || 0}</strong>`}
      </div>
      <div style="display:flex; gap:8px; margin-top:10px;">
        <input type="text" id="redeem-code" class="text-input" style="margin-top:0; padding:8px 10px; font-size:var(--fs-2); flex:1; text-transform:uppercase;" placeholder="${zh ? '輸入兌換碼' : 'Gift code'}" autocomplete="off">
        <button class="btn btn-primary btn-sm" style="font-size:var(--fs-1);" onclick="redeemCode()">${zh ? '兌換' : 'Redeem'}</button>
      </div>
      <div style="border-top:1px solid var(--line); margin-top:12px; padding-top:10px;">
        <div style="font-size:var(--fs-1); font-weight:700; color:var(--gold); margin-bottom:4px;">${zh ? '邀請朋友，雙方有獎' : 'Invite friends'}</div>
        <div style="font-size:var(--fs-1); color:var(--text-faint); line-height:1.5; margin-bottom:8px;">
          ${zh ? `朋友使用您的連結註冊、完成首次辨識並滿 3 日，雙方各得 10 次額度（每月上限 10 位）。已成功邀請 ${me.refCount || 0} 位。` : `Friends who join via your link, scan once and stay 3 days: you both get 10 scans. Invited: ${me.refCount || 0}.`}
        </div>
        <button class="btn btn-ghost btn-sm btn-block" style="font-size:var(--fs-1);" onclick="shareInvite()">${zh ? '分享邀請連結' : 'Share invite link'}</button>
      </div>
    </div>`;
}

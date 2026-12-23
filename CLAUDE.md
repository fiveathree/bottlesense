# BottleSense - 交接筆記 (給之後接手的新對話)

BottleSense 係一個酒類「電子酒窖」PWA：影酒標 -> AI 辨識 -> 決定「開 / 飲 / 藏 / 送」。
標語：中文「識酒，更識珍酒」、英文 "Know what to do with it"。品牌 5A3。

> 本檔只記規則、架構同進度。**唔好喺度（或任何 commit）寫密碼、密鑰、Token、電郵或個人資料。**

---

## 1. 同用戶溝通 (最重要)

- 用戶用**廣東話**溝通；回覆用廣東話書面口語，簡潔、直接講結果。唔好長篇大論，唔好覆述步驟。
- 用戶好重視**細節同畫面**，通常會貼手機截圖指出問題；每次改 UI 都要自己截圖睇過先講「改好」。
- 用戶經常**一次提多項**，逐項（1. 2. 3.）答，講清楚每項改咗乜。
- 用戶討厭：版面「彈上彈落」、字太細、佈局擠迫、要上下捲動嘅卡（記錄卡要一個畫面放晒）、emoji 圖示、粵語出現喺 App 介面。
- 用戶偏好：黑金配色、線條圖示（line icon）、介面文字用**書面語繁體中文**或英文，**App 內文案唔可以用粵語**。
- 如實講：做過嘅測試同未驗證嘅部分要分開講（例如 iPhone 真機未試）。唔確定嘅成因要標明係推斷。
- 要用戶自己做嘅嘢（Cloudflare 設定、重新整理、真機測試）要明確列出。
- commit message 結尾要加：
  ```
  Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_018kHkiDdxWiuvSkMdP6x1ND
  ```
  （新對話如系統提示有新嘅 session 連結，用最新嗰個。）

## 2. 架構

純 vanilla JS，**無 build step、無框架**。

| 檔案 | 作用 |
|---|---|
| `index.html` | 入口、OG/Twitter meta、`color-scheme: dark`、腳本用 `?v=N` 做 cache bust |
| `app.js` (~2800 行) | 全部 UI 邏輯、i18n、各頁面渲染 |
| `db.js` | `WORKER_API_URL`、`apiFetch`、同步、相片上傳 (`shrinkDataUrl`, `uploadPhotoDataUrl`) |
| `icons.js` | MutationObserver：把 emoji 換成 SVG 線條圖示 |
| `style.css` | **必須純 ASCII**（中文字只可以放喺 JS/HTML）。字級只用 `--fs-1` 至 `--fs-5`（12/14/16/20/28），唔好喺檔尾疊補丁，直接改原有規則，盡量唔用 `!important` |
| `sw.js` | Service Worker，`VERSION = 'bs-vN'` |
| `admin.html` | 後台（見下），`noindex` |
| `privacy.html` | 私隱政策（App 內以彈窗顯示） |
| `worker/worker.js` | Cloudflare Worker API (`bottlesense-api`)，KV 儲存 |
| `worker/wrangler.jsonc` | Worker 設定（KV 綁定、placement） |

**資料**：用戶酒窖存喺本機 IndexedDB，登入後同步到 Worker KV。每支酒 `bottle` 物件：`identification`、`scan`（含 `vm` 八大價值、`rec`、`price`）、`tastings[]`、`status`（`unopened/opened/finished/kept/gifted/wishlist`）、`buy`（買入價）、`personalRating`。

**i18n**：`I18N.zh/en` + `t()`；`applyStaticI18n()` 處理 `data-i18n`；`dz()` 字典式翻譯產地/類別；語言切換用 `window._detailId` 保持喺詳情頁。新增任何文案**要同時寫中英**，並用 `audit.mjs` 式檢查英文版有冇漏中文。

**版面（2026-12 簡化，規格 docs/specs/2026-12-simplify.md）**：底部三格「酒窖 `renderCellar`／掃描 `renderHome`／我的 `renderMe`」。酒窖分三組（`groupOf()`：現有 = 未開、已開、珍藏；已飲用 = 飲盡、饋贈、舊 sold；願望），六種 `status` 資料不變。詳情頁每頁只有一個金色按鈕；次要資料用 `foldHTML()` 收合成一行，展開狀態記喺 `foldState`。小視窗用 `sheetHTML(title, body)`。確認用 `askConfirm()`。

**搜尋／排名／數量（2026-12，規格 docs/specs/2026-12-find-rank-stock.md）**：`cellarList()` 負責搜尋（跨三組、忽略重音）同排序（`SORTS`）；輸入時只更新 `#cellar-list`，唔好整頁重畫。排名用 `rankMap()`（同分同名次，冇評分唔排）。`bottleScore()` = 八維平均；冇 AI 資料時 `hasAdvice()` 為 false，唔顯示建議。酒款頂層欄位 `qty`（冇 = 1，用 `bottleQty()` 讀）同 `place`（私人，分享時會剔走）。飲盡／饋贈多於一支時只減數量（`finishOne()`、`moveStatus(id, st, 'one'|'all')`）。

**重複掃描（2026-12）**：`findSameBottle()` 只喺「現有」搵酒名、年份相同而酒廠／容量冇衝突嘅酒，搵到就 `mergeScan()` 加一支；詳情頁 `mergeNoteHTML()` 可以復原或另存。唔好放寬去模糊比對（山崎 12 年／白州 12 年會撈亂）。
**底部導航列**：鍵盤打開時用 `kb-open` 隱藏。只有會叫出鍵盤嘅欄位先計，SELECT 唔計；輸入欄被重畫移除時 iOS 冇 focusout，要靠 MutationObserver 還原。

**已移除（要還原可由 git `dbc94ac` 取回）**：探索地圖、公開發布、圖鑑／稀有度、最愛、約飲、性別／生日欄、贊助購買建議、匿名需求／買入價統計。酒款上嘅 `isFavorite`、`party`、品鑑 `isPublic` 資料保留唔清；`isPublic` 紀錄仍可用 `retractSession()` 收回。Worker 相關路由同後台未刪，前端唔再呼叫。

**Worker 主要路由**（`worker/worker.js`）
- 用戶：`/api/scan`（AI 辨識，有配額）、`/api/quota`、OTP 登入、同步、`/api/photo`
- 探索池：`/api/explore*`、發布時自動審查（待覆核會 `h=2`，被舉報 3 次隱藏 `h=1`）
- 商業：`/api/offers`（商家贊助配對，支援特價 `was`+`until`）、`/api/signal`（匿名需求）、`/api/price/report|community`（社群成交價，>=3 人先顯示）
- 評分佐證：掃描結果帶 `critics`（只含級別 tier/band、來源名單、話題度，無具體分數）；`/api/verify` 用 Anthropic web_search 查證（每日 訪客 2 / 免費 5 / Pro 20，`VERIFY_GLOBAL_DAILY` 全站上限，結果按酒款快取 `crit:` `pair:` 30 日）；`/api/heat` 讀匿名需求計數（<3 不顯示）。前端 `criticsBodyHTML()` 喺「評分與價值」入面。
- AI：`/api/recommend`（下一支推薦）、`/api/bottle-image`（推薦用酒瓶相：先搵探索池索引 `expimg:index`，再 Wikimedia Commons）
- 配餐建議（docs/specs/2026-10-food-pairing.md）：掃描結果帶 `pairing`（`foods[{zh,en}]` 3-4 樣 + `zh`/`en` 一句原因；AI 唔肯定時 `foods` 為空，前端顯示「暫無配餐建議」，唔可以寫死預設食物）；舊酒款喺詳情頁撳「取得配餐建議」→ `/api/pairing`（快速模型先、只送酒款屬性、按酒款快取 `pair:` 90 日，每日 訪客 3 / 免費 10 / Pro 30 成功先扣，唔扣辨識額度）。前端存喺酒款頂層 `pairing` 欄位（逐欄位同步）。
- ops 用量總覽 `/api/ops/daily`：以 `Authorization: Bearer <OPS_STATS_TOKEN>` 保護，只回每日掃描／註冊次數同模型計數（`m:<日期>` 入面嘅數字），唔回任何個人資料。
- 後台 `/api/admin/*`：以 `Authorization: Bearer <ADMIN_TOKEN>` 保護（overview、stats、merchants、merchant、explore/flagged|pending|approve|remove、ban、plan、code、campaign、grant、birthday）
- KV key 前綴：`user: account: session: quota: exp: repcount: stat: demand: ban: pubban: merchant: bonus: m:<日期>`（每日計數）`act:` `px:` `pxd:` `expimg:index` `bimg:` `crit:` `ailast` `rl:`（限流）
- 統計：`bumpDay()` 寫 `m:<YYYY-MM-DD>`（香港時間），只記數量，不記個人內容。

**成本/限流**：掃描月額度 訪客 8 / 免費 40 / Pro 1000（環境變數可改）；訪客另有每 IP 每月上限 `SCAN_GUEST_IP_MONTHLY`（24，防止隨機同步碼刷額度）；推薦每日 訪客 2 / 免費 4 / Pro 10；全站每日上限防爆。
- AI 上游 429/529/5xx/連線失敗/JSON 壞咗：自動轉 `SCAN_MODEL_FAST` 再試（scan、recommend）；兩個都繁忙回 `503 AI_BUSY`（前端「AI 服務目前繁忙」），403 等其他錯誤唔重試，回 `AI_UPSTREAM_ERROR`。
- `/api/verify` 每日次數「成功先扣」，另有嘗試上限（每日次數 x3）；web_search 回覆嘅 text 區塊要直接拼接（唔好加換行）。
- **計數用 Durable Object**（`Limiter`，SQLite，Workers 免費方案；綁定 `LIMITER`）：掃描月額度 `quota:`、所有 `rl:` 限流、OTP（`otp:` 驗證碼 + 錯誤次數、`otpcd:` 冷卻）、獎勵次數 `bonus:` 都喺 DO，原子操作，並發唔會超額。每個「計數 + 身分」一個 DO（鍵去掉尾段日期）。「成功先扣」用 `limReserve` → `limCommit`／`limRelease`（預留 5 分鐘自動失效）。第一次讀取時由舊 KV 帶入（遷移）。DO 出錯時退回 KV 計數（盡力），OTP 驗證一律失敗，錯誤寫入 `ailast`（`model: limiter`）。規格：`docs/specs/2026-10-quota-durable-object.md`；測試要 mock `env.LIMITER`（`idFromName`／`get().fetch`）。
- **同步（逐欄位合併）**：每支酒 `_f`（欄位時間戳）、品鑑 `_t`、刪除品鑑 `_td`；刪除酒款 `bottlesense_deleted` 刪除優先（`saveBottleToDB` 唔會清走、已刪酒款唔寫入並觸發 `onBottleGone`）。時間戳用混合邏輯時鐘（`hlcNow`），伺服器把快過伺服器 5 分鐘以上嘅時間戳壓到伺服器時間。合併邏輯 `worker.js` `syncNormalize`／`syncMergeBottle` 同 `db.js` `stampBottle`／`applyServerBottle` 要一齊改，`SYNC_META` 兩邊一致。每個同步碼一個 `UserSync` DO 排隊讀寫 `user:` KV（`userMerge()`），寫 `user:` 記錄一律經佢。`imageData` 已停用：唔寫、唔同步，只有 `imageData` 嘅舊酒款會搬去 `image`。規格：`docs/specs/2026-10-sync-merge.md`。
- 刪帳號：會清走所有舊同步碼上載嘅相片（`photoowners:<email>`，由 `rotateKey` 記錄；記錄前已換碼嘅舊相仍清唔到）、全部探索池項目（分頁）、`expimg:index` 相關項目。
- **頁面歷史**：每個頁面 render 函數第一行要 `enterView(key)`（同一 key = 重畫，保留捲動；新 key = 推入歷史並返到頁頂）。儲存／連線完成後更新詳情頁一律用 `refreshDetail(id)`，唔好直接 `renderBottleDetail`（會將已離開嘅用戶拉返嚟）。返回掣用 `goBack()`。可以用返回鍵關閉嘅彈窗，`.modal-overlay` 要有 `onclick`。
- **辨識**：`runScan()` 可喺背景行；用戶離開咗辨識畫面就只用提示通知。
- **字同掣**：文字最細 12px；細掣用 `::after` 擴大到 44px 高嘅可撳範圍。
- **唔可以假成功**：清空本機前要 `flushSync()` 回 true；註銷／發布／收回要睇 `res.ok` 先當成功；探索頁冇資料就顯示空白狀態，唔可以放虛構分享。
- 前端彈窗：`modal-container` 有內容時 `html.modal-open` 鎖住背景捲動；彈窗高度已扣頂部／底部安全區。

## 3. 部署方法

- **前端**：GitHub Pages，由 `main` 分支根目錄發佈 (`https://fiveathree.github.io/bottlesense/`)。push 到 `main` 即部署。
- **Worker**：Cloudflare **Workers Builds** 由 repo `worker` 資料夾自動部署（push 到 `main` 即觸發）。`wrangler.jsonc` 有 `keep_vars: true`，Dashboard 設定嘅變數/Secret 唔會被覆蓋；`placement.region = aws:us-east-1`（見第 6 節）。
- **Secrets / 變數**（只寫名，值喺 Cloudflare Dashboard，絕對唔好入 repo）：`ANTHROPIC_API_KEY`、`GAS_URL`（OTP 郵件）、`ADMIN_TOKEN`（後台登入）、`OPS_STATS_TOKEN`（ops 用量總覽讀每日數量）；可選：`ALLOWED_ORIGINS`、`SCAN_*`、`RECO_GLOBAL_DAILY`、`MIN_AGE`、`MOD_MODEL`、`DEV_MODE`（**正式環境絕對唔可以設**）。詳見 `worker/README.md`。
- **改完前端必做**：`sw.js` 的 `VERSION` +1、`index.html` 內 `app.js?v=` / `style.css?v=` +1（否則用戶會食舊 cache）。
- **WhatsApp 預覽圖 cache**：改 OG 圖要換 `?v=`，並叫用戶用新連結分享。
- 流程：本地改 -> 測試 -> `git add -A && git commit && git push origin HEAD:main`。**用 `&&` 串連，唔好用 `;`**（曾因 `node --check` 失敗仍然 push 咗壞代碼）。

## 4. 改完要行嘅測試

環境冇現成測試套件；用 Playwright + 內存 mock Worker 做整合測試（腳本放 `/tmp`，易失，要時重建）：

0. **自動測試**：`node --test tests/app.test.mjs`（無需安裝套件；登出、註銷、裁切、編輯、收回公開、筆記狀態、頁面歷史、背景辨識、酒窖分組、詳情按鈕。改到呢啲功能前後都要行，修 bug 要加一條）。
1. **語法檢查**：`node --check app.js`、`node --check worker/worker.js`（commit 前必做）。
2. **Mock 環境**：
   - Playwright：`/opt/npm-tools/node_modules/playwright`，Chromium：`/opt/pw-browsers/chromium-1194/chrome-linux/chrome`（`--no-sandbox`），視窗 `390x800`（手機）。
   - 用 Node `http` 起靜態伺服器（例如 port 8099）服務 repo 根目錄。
   - 把 `worker/worker.js` 複製成 `.mjs`，`import` 後用 `page.route('**/bottlesense-api.fiveathree.workers.dev/**')` 轉發；自寫內存 `KV` class（`get/getWithMetadata/put/delete/list`），env：`{CELLAR_KV, DEV_MODE:'1', ADMIN_TOKEN:'<測試用>', ANTHROPIC_API_KEY:'x'}`；轉發時設 `CF-Connecting-IP` 同 `Origin: http://localhost:8099`（並刪走瀏覽器自帶嘅小寫 `origin`，否則會 403）。
   - 要測 AI：stub `globalThis.fetch` 攔截 `api.anthropic.com`，回傳假 JSON。
   - Worker 單獨測：直接 `worker.fetch(new Request(...), env, {waitUntil:p=>p})`。
3. **截圖並用 Read 睇**：每個改過嘅畫面都要睇（中文版 + 英文版）。modal 開住會擋點擊，測下一步前先 `closeModal()`。
4. **必測情境**：酒窖三組、酒款詳情（四個收合項、狀態、⋯）、掃描、我的（登入前後）、記錄品鑑（一個畫面、無捲動）、紀念卡、AI 推薦、朋友分享連結、`admin.html`。
5. **英文版 CJK 審計**：切英文後掃描畫面文字，確認冇漏譯繁中。
6. **iPhone 真機**行為（鍵盤、日期選擇器）模擬唔到，要明確叫用戶驗證。

## 5. 私隱同安全規則 (必須遵守)

- **只收酒款屬性**：需求訊號、社群價、AI 推薦只送「酒名/品類/產地/年份/價錢」等屬性，**唔送相片、帳號、同步碼、位置**。後台只見數量同匿名統計。
- 前端已冇匿名統計同購買建議；如要再加，必須先有用戶可以關閉嘅設定。
- 社群成交價要 >=3 人先顯示；同一裝置對同一支酒只計一次。
- **年齡**：App 係 18+ 服務。首次進入有年齡確認；註冊要剔選「已年滿 18 歲」，前端送 `adult: true`，Worker 冇呢個聲明就照舊要生日同 `MIN_AGE` 檢查。唔好移除年齡把關。
- 探索池公開前自動審查（非酒類相片拒絕、可疑項目入「待覆核」），被舉報 3 次自動隱藏，後台可通過/移除/封鎖。
- 後台只靠 `ADMIN_TOKEN`；`admin.html` 把 token 放 `sessionStorage`，唔可以 hard-code。新增 admin 路由一定要經 Bearer 驗證。
- CORS：只允許 `https://fiveathree.github.io` 同 localhost（`allowedOrigin`）。
- 唔好 log 或儲存個人內容；`ailast` 只記 AI 錯誤狀態同回應頭 300 字。
- 絕對唔可以：commit 任何密鑰、將 `DEV_MODE` 設喺正式環境、用 `confirm()`/`alert()`、寫粵語入 App 文案。

## 6. 已知問題 / 未完成

**需要用戶確認或驗證**
- **AI 辨識偶發失敗**：已見兩種成因並已修（回覆被 `thinking` 區塊令文字為空 -> 改為合併所有 text 區塊並用快速模型重試；Anthropic `403 Request not allowed` -> 疑似 Worker 由唔受支援地區機房出去，已加 `placement` 固定美國東岸）。**仍需真機/朋友確認**：後台頂部紅卡「AI 最近一次錯誤」會顯示真實 HTTP 狀態同內容，先睇呢度再判斷。
- 之前用戶收過舊 Sonnet 3.5 停用電郵：已確認 Cloudflare 無舊模型變數，預設用 `claude-sonnet-5-5` / `claude-haiku-5-5`。
- 日期欄喺 iOS 嘅行為：已移除 JS 追蹤鍵盤高度並改為記錄卡貼頂，**未在 iPhone 真機驗證**；如仍有問題，下一步改用自訂日期選擇器（避開原生 `datetime-local`）。
- AI「下一支推薦」：剛上線，真實推薦質素、價格準確度未驗證；推薦酒款可能已停產。
- 推薦酒瓶相：搵探索池 -> 維基共享資源 -> 金色酒瓶輪廓；真實命中率未知，探索池細時會多數見輪廓。

- **查證評分**：需要 Anthropic Console 啟用 Web Search 工具先用得；未啟用會 502，後台「AI 最近一次錯誤」會顯示 `verify:` 開頭訊息。真實查證質素、來源命中率未驗證。

**第二期（要先開規格檔）**
- 計數改用 Durable Object：已實作（待 Cloudflare 部署確認同用戶真機掃描）。仍用 KV 讀後寫（範圍外）：`bumpDay()`、`strike:`、`codeuses:`、`refcap:`。
- 同步逐欄位合併 + `imageData` 唔再同步：已實作（待用戶兩部真機測試，規格 AC15）。

**未做 / 構想**
- 商家資料加「圖片連結」欄，推薦同商家貨品吻合時用商家相。
- 後台統計數據由部署當日開始累積，之前冇資料。
- 「用戶需求」後台列表已放寬至顯示所有信號（原先 >=3 才顯示）。

**維護提醒**
- 改 `style.css` 要保持 ASCII；改文案要中英同步。
- 大改動後更新 `sw.js` VERSION 同 `?v=`。
- `app.js` 好大，改前先用 Grep 搵相關函數，唔好整份重寫。

## 多 AI 協作（2026-10 起）

- 分工：**ChatGPT Go 做設計，Claude（Claude Code）寫 code，Gemini Pro（Google）做驗收**，用戶拍板。
- 交流和規格全部經 `docs/specs/`：一個功能一個 Markdown 檔，用 `docs/specs/_template.md` 開新檔；流程和要貼給 ChatGPT／Gemini 的提示在 `docs/specs/README.md`。
- 開工前先確認規格檔有「2. 驗收標準」且用戶已確認；沒有就先同用戶定好，再開始。
- ChatGPT 和 Gemini 不能直接改 repo：用戶會把他們的回覆貼進來，由 Claude 原文寫入對應章節（第 3、5 節），不改寫他們的判斷。
- 實作完填第 4 節，與設計不同的地方要寫原因；Gemini 退回的項目修好後記在第 6 節。
- 細小修改（改字、修 bug）不用開規格檔，照常做。

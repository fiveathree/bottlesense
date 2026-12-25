# BottleSense 新網址（Cloudflare）

新網址：`https://bottlesense.fiveathree.workers.dev`（2026-12-26 開通，等店主用手機確認）。API 仍是 `/worker` 的 `bottlesense-api`，資料不用搬。

## 上線次序（每步先得到店主批准）

1. **API 先行**：部署 `worker/`，令它接受新網址。先用 `npx wrangler deployments list` 記下現版本。push `main` 亦會自動部署 API。
2. **開新網址**：在 `site/` 執行 `npx wrangler deploy`，用手機試登入，確認酒窖齊全。
3. **舊網址加提示**：push `main`，GitHub Pages 會顯示「已搬到新網址」。必須在第 2 步確認後才做，因為之後分享和邀請連結都指向新網址。
4. **過渡期後**：舊網址轉址並保留 `?cellar=` 和 `?ref=`，最後才把 code 轉為私人。

注意：第 1 步和第 3 步都在 `main`，所以先用 `wrangler deploy` 手動部署 API，不要先 push。

## 還原

- 舊網址：`git revert` 後 push。
- API：`npx wrangler rollback <舊版本>`（在 `worker/`）。
- 新網址：停用 `bottlesense` Worker；雲端資料不受影響。

## 不變的規則

- 未登入時酒款和相片不上載（`db.js` 的 `isSignedIn`），畫面和私隱政策都是這樣寫。

## 紀錄

- 2026-12-26：第 1、2 步完成。API `db5cea89-5d1e-4d32-b6f7-a4fd399baf3c`（還原點 `39a0fbb3-1438-425a-9ef5-99e6ea05000c`），新網址 `5712007b-84a7-4812-8656-f73ec39d479a`。舊網站未改。
- `main` 仍是舊 code：在合併這個分支前 push `main`，自動部署會令 API 不再接受新網址。

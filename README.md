# 財經皓角 × 每日股市快報（雲端每日自動更新版）

本專案透過 **GitHub Actions + Gemini API（Google Search Grounding）+ GitHub Pages** 運作：每天台灣時間 **09:30** 於雲端自動查核 YouTube 頻道「游庭皓的財經皓角」過去 24 小時內最新影片／直播，同步彙整最新台美股行情、總經匯市與重點財經新聞，自動更新資料並發布成公開靜態網站——**完全不需開著個人電腦**。

## 雲端運作流程

1. **每日 09:30（Asia/Taipei）**由 `.github/workflows/daily-update.yml` 自動觸發（亦支援隨時手動點擊 `Run workflow`）。
2. `scripts/update_daily.mjs` 呼叫官方 `@google/genai` Interactions API（`gemini-4-hydrogen` 搭配 `google_search` 聯網查證與結構化 JSON Schema 輸出），更新 `data/youtube_brief.json` 與 `data/market_brief.json`。
3. `scripts/build_site_data.mjs` 自動驗證 JSON 並重建 `data/site_data.js`。
4. Workflow 自動將最新資料 commit 回 `main` 分支，並把靜態網站（`index.html`、`styles/`、`js/`、`data/`）發布至 **GitHub Pages**。

---

## 5 步驟完成雲端部署

### 步驟 1：取得 Gemini API Key
1. 前往 [Google AI Studio](https://aistudio.google.com/apikey) 登入 Google 帳號並建立一組 API Key。
2. 複製該組金鑰（切勿直接寫進程式碼或公開分享）。

### 步驟 2：建立 GitHub Repository 並上傳本專案
1. 前往 [GitHub New Repository](https://github.com/new) 建立新倉庫（例如 `yutinghao-finance-daily`，建議設為 **Public** 即可免費使用 GitHub Pages 與無限次 GitHub Actions）。
2. 將整個專案資料夾 `C:\Users\Alex Chen\.gemini\antigravity\scratch\yutinghao-finance-daily` 推送至 `main` 分支（可用 Git CLI、GitHub Desktop，或於 GitHub 網頁點選 **Add file → Upload files** 上傳；請留意需一併包含隱藏資料夾 `.github/workflows/daily-update.yml` 與 `.nojekyll`）。

若電腦已安裝 Git，可在專案資料夾執行：
```bash
git init -b main
git add .
git commit -m "feat: initial finance daily briefing site with cloud auto-update"
git remote add origin https://github.com/<你的GitHub帳號>/yutinghao-finance-daily.git
git push -u origin main
```

### 步驟 3：在 GitHub 設定 `GEMINI_API_KEY` Secret
1. 打開你的 GitHub Repository 頁面 → **Settings** → 左側選單 **Secrets and variables** → **Actions**。
2. 點選 **New repository secret**：
   - **Name**：`GEMINI_API_KEY`
   - **Secret**：貼上步驟 1 取得的 Gemini API Key
3. 點選 **Add secret** 儲存。

### 步驟 4：啟用 GitHub Pages
1. 進入 Repository 的 **Settings** → 左側選單 **Pages**。
2. 在 **Build and deployment → Source** 下拉選單選擇 **`GitHub Actions`**。

### 步驟 5：立即手動測試第一次雲端更新與發布
1. 切換到 Repository 上方的 **Actions** 分頁。
2. 左側點選 **`每日自動更新與部署財經日報`** → 右側點選 **`Run workflow`** → 確認分支為 `main` 後按 **`Run workflow`**。
3. 等待約 1–2 分鐘跑完後，展開 **`deploy-pages`** 工作即可看到你的專屬公開網站網址：
   `https://<你的GitHub帳號>.github.io/yutinghao-finance-daily/`

---

## 調整自動更新時間
編輯 `.github/workflows/daily-update.yml` 中的 `cron`（使用 UTC 時間，台灣時間減 8 小時）：
- 每日台灣時間 `09:30`：`30 1 * * *`（預設）
- 平日台灣時間 `15:30`（台股收盤＋三大法人公布後）：`30 7 * * 1-5`

## 本機開發與測試指令
```bash
npm install
npm run update:dry-run   # 驗證 JSON 結構與設定（免 API Key）
npm run build:data       # 由 JSON 重建 data/site_data.js
npm run check            # 檢查所有腳本與資料檔語法
```

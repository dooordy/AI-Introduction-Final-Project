# YouTube 影片筆記 for Brave

Windows 版 Brave 擴充功能。用本機已登入的 Codex CLI 整理 YouTube 逐字稿，把每支影片的摘要、追問和小考集中在影片庫。

- 依影片主題調整摘要結構，校對有上下文依據的錯字與術語，保留可回看原片的時間碼。
- 每部影片各有一份筆記，顯示影片發布日期及摘要日期。閱讀時可以用目錄跳轉、引用選取文字追問，或比較不同影片。
- 可產生 5、10 或 15 題小考。交卷後會保存分數和錯題解析。

## 安裝與更新

需要 Windows 版 Brave、Node.js 22 或更新版本，以及已用 ChatGPT 登入的 Codex CLI。

1. 將專案 clone 到固定位置。首次使用也可解壓縮 GitHub 的原始碼 ZIP。
2. 在檔案總管執行 `extension/Setup-Brave.cmd`。看到 `Setup complete` 即可關閉視窗。
3. 在 Brave 開啟 `brave://extensions`，打開「開發人員模式」，用「載入未封裝項目」選取含 `manifest.json` 的 extension/ 資料夾。
4. 開啟有字幕的 YouTube 影片，點工具列上的「YouTube 影片筆記」，再點「產生摘要」。

更新時，在 Brave 已載入的 clone 中取得新版本，再到 `brave://extensions` 按「重新載入」。如果更新了 `extension/native/` 內的橋接程式或安裝器，重新載入前再執行一次 `Setup-Brave.cmd`。沿用同一個擴充功能 ID 可接續原 Brave 設定檔的筆記。

完整操作與排錯步驟見 [使用教學](extension/START-HERE.md)。各版本的變更見 [更新紀錄](CHANGELOG.md)。

## 資料與權限

- 擴充功能在你開啟工具列按鈕時讀取目前 YouTube 影片的頁面。讀不到原生轉錄稿時會嘗試播放器的 CC 字幕，也支援手動貼上逐字稿。
- 你送出的字幕、追問和用來出題的摘要會經本機 Codex CLI 交給 OpenAI 處理。影片庫、追問和小考紀錄儲存在 Brave 設定檔內，Codex 工作階段由 CLI 保存在本機。
- GitHub 儲存庫保存原始碼、文件和測試。影片庫資料與本機登入設定不隨原始碼同步。

## 開發與驗證

在專案根目錄開啟 PowerShell，執行 `codex` 可繼續開發。執行 `node --test` 可檢查字幕讀取、筆記、引用提問、小考與本機橋接。測試使用虛構素材和模擬 Codex。

| 位置 | 用途 |
| --- | --- |
| `extension/transcript.mjs`、`extension/captions.mjs` | 讀取 YouTube 轉錄稿及 CC |
| `extension/summary.mjs` | 校稿、摘要格式及時間碼 |
| `extension/chat.mjs`、`extension/quiz-page.mjs` | 影片庫、閱讀、追問與小考介面 |
| `extension/background.mjs`、`extension/library.mjs` | 影片筆記儲存及 Codex 工作階段 |
| `extension/native/` | Windows 安裝及 Codex CLI 橋接 |

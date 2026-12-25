# YouTube 影片筆記｜AI 人工智慧導論個人專題

李彥璋 · 2026 年 12 月 · Windows / Brave · 課程版 v2.2.1

**[閱讀 20 頁專題報告（PDF）](report/YouTube-Study-20.pdf)**　｜　[下載 PowerPoint](report/YouTube-Study-20.pptx)　｜　[原始碼](extension/)　｜　[安裝與使用](extension/START-HERE.md)　｜　[更新紀錄](CHANGELOG.md)

我想節省每天看影片的時間，讓自己即使只有幾分鐘空檔，也能隨時吸收資訊。這個 Brave 擴充功能會將 YouTube 字幕整理成繁中筆記。我可以先讀摘要，再點時間碼回看想了解的片段，或用追問和小考檢查理解。簡報第 5 至 9 頁說明我如何和 AI 一起修改影片庫、小考介面，以及為什麼暫停語音轉錄。

![影片筆記頁，使用虛構雨量案例和固定回覆](report/note.png)

*實際介面搭配模擬瀏覽器資料。這是離線範例畫面，沒有使用私人影片庫。*

## 報告導覽

| 頁次 | 重點 |
| --- | --- |
| 3–4 | 開發動機與使用情境 |
| 5–9 | 我如何與 ChatGPT、Codex 協作，從畫面回饋決定下一版改什麼 |
| 10–11 | 系統架構、提示詞與模型能讀取的資料 |
| 12–16 | 筆記與小考示範、早期實機驗收，以及字幕缺段的反例 |
| 17–20 | 版本歷程、重現步驟與心得 |

[AI 協作紀錄](docs/AI-COLLABORATION.md) 對照當時的需求、程式實作和驗收方式。[測試說明](docs/TESTING.md) 列出實機紀錄、離線測試與尚待評估的項目。

## 不安裝插件也能檢查流程

從 GitHub 的 **Code** 選單選擇 **Download ZIP**，解壓縮後在含有 `package.json` 的資料夾開啟終端機。使用 Node.js 22 以上版本，無需安裝 npm 套件、登入帳號或設定 API 金鑰。

```powershell
node demo/run.mjs
node demo/coverage.mjs
node --test
```

| 步驟 | 預期看到的結果 |
| --- | --- |
| [示範筆記與小考](demo/run.mjs) | 解析 4 筆字幕，建立筆記並核對 5 題。程式故意答錯第 4 題，得到 4/5，錯題解析指回 0:26。 |
| [字幕範圍實驗](demo/coverage.mjs) | 8 組案例符合預期。片中兩筆字幕相隔 580 秒時，首尾檢查仍可能沒有警示。 |
| [專案測試](test/) | Node.js v26.13.1 驗證 21 項通過，0 項失敗。含模擬瀏覽器、模擬 Codex 和已暫停的轉錄模組測試。 |

想看模型實際收到的摘要任務內容，可執行 `node demo/run.mjs --prompt` 查看插件組成的請求。離線示範以[固定教材、摘要和題目](demo/sample.json)代替遠端模型回覆。判分與字幕範圍測試都無法衡量模型的正確率。

## 如何取得真實模型回覆

需要 Windows 版 Brave、Node.js 22 以上版本和已登入的 Codex CLI。先閱讀[安裝說明](GUIDE.md)與[操作教學](extension/START-HERE.md)。正式安裝會將橋接程式放到目前使用者的 `%LOCALAPPDATA%\YouTube-Study-Brave`，並寫入該使用者的 Chromium 和 Chrome 原生訊息主機登錄設定。僅做離線驗證時可略過安裝。

1. 依教學執行 `extension/Setup-Brave.cmd`，在 Brave 載入 `extension/`。本版已停用分頁音訊擷取，無需執行語音轉錄安裝器。
2. 開啟有字幕的公開 YouTube 教學，按插件圖示和「產生摘要」。點選一個時間碼，核對摘要和講者原話。
3. 以另一支同主題影片重複操作，要求比較兩者的做法。再開啟「影片小考」，選 5 題作答並檢查解析。

字幕、追問及出題所需資料會經 Codex CLI 交由 OpenAI 處理，可能耗用帳號額度。筆記和工作階段存於本機。請使用可送出的資料，並回原片核對重要數字、否定句及僅出現在畫面的內容。

## 程式導覽與 AI 協作

| 模組 | 負責工作 |
| --- | --- |
| [popup.mjs](extension/popup.mjs) · [transcript.mjs](extension/transcript.mjs) · [captions.mjs](extension/captions.mjs) | 找到轉錄稿，失敗後提供 CC 或貼稿 |
| [summary.mjs](extension/summary.mjs) | 檢查時間範圍，組合同一次請求中的校稿和摘要指令 |
| [background.mjs](extension/background.mjs) · [host.mjs](extension/native/host.mjs) | 經本機橋接程式呼叫 Codex CLI |
| [library.mjs](extension/library.mjs) · [chat.mjs](extension/chat.mjs) | 按影片保存筆記、顯示追問、接續對話 |
| [quiz.mjs](extension/quiz.mjs) · [quiz-page.mjs](extension/quiz-page.mjs) | 驗證模型出題格式、顯示題目、本機判分與錯題回顧 |

我決定需求與功能取捨，依畫面和使用情境提出修改。ChatGPT 協助原型開發，Codex 協助程式實作、測試、範例、文件和報告撰寫。簡報第 15 至 16 頁區分早期實機驗收和本次離線驗證。

本儲存庫保存 v2.2.1 課程版的原始碼、簡報、文件與測試。原插件的歷次改動見 [CHANGELOG.md](CHANGELOG.md)。本次未量測實際節省的時間或學習成效。
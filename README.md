# 幻術藏閣 Magic Vault｜Google Antigravity 交接

這是給魔術師使用的繁體中文手機網頁 App。核心操作是拍下實體道具，分類後從同一頁找到介紹影片、教學密碼和演出紀錄。

## 交給 Antigravity

解壓縮後，在 Antigravity 開啟包含本檔的 MagicVault 資料夾，貼上以下指令。

> 請先讀 README.md、HANDOFF.md 和 dist/app.js，在本機啟動現有版本並執行測試。沿用繁體中文和現有道具庫，保留 IndexedDB 及 .vault 舊資料相容性。請先用測試資料驗證手機版新增道具、關聯教學與演出、影片播放、加密密碼和備份還原，列出能重現的問題與修正優先順序。標明哪些項目尚未實機驗證。先不要覆蓋正式站或匯入私人資料。

## 本機啟動

在本資料夾執行以下指令，然後用瀏覽器開啟 http://localhost:3000/ 。Windows 可把 python3 換成 py。

    python3 -m http.server 3000 --bind 127.0.0.1 --directory dist

啟動 App 不需安裝 npm 套件。手機實測請用可信任的 HTTPS 測試站，密碼加密及隨機 ID 需要安全環境。手機的 localhost 指向手機本身。

## 開發與測試

- dist/index.html 是入口，dist/style.css 控制響應式版面，dist/app.js 包含介面、資料與備份邏輯。
- dist/art.webp 是六張範例插圖的合圖，兩欄三列。dist/icons.js 是 Lucide 圖示，授權見 LUCIDE-LICENSE.txt。
- 使用 Node.js 24，在專案根目錄執行 npm ci，再執行 npm test。只有修改 tools/icons.js 後才需執行 npm run icons。
- 私人正式站 https://magic-vault-tw-83kd.kindarch15.chatgpt.site
- 對應版本 f0c7ec4ef18958afc19f6ff2cf4236b6959ff8ad。dist 與該版本逐檔一致。交接包另附開發工具、測試及文件，未含部署權限、Git 歷史或個人資料。

**移轉前先備份。** 在舊站原本使用的手機與瀏覽器點「設定 → 匯出備份」。換網址、裝置或瀏覽器不會自動帶入紀錄。請在空白測試環境驗證還原，還原會覆蓋目標端所有紀錄。請將個人備份與程式碼分開保管。

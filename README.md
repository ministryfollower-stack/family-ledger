# 家庭記帳本

家用記帳網頁：記收支和轉帳，看各帳戶餘額、分類統計和每月總表，還有投資持股與再平衡。

網址：https://ministryfollower-stack.github.io/family-ledger/

- `index.html`：網頁。打開時要先登入。
- `data.enc`：歷史紀錄和投資資料，用帳號和密碼加密（AES-256-GCM，金鑰由 PBKDF2 產生）。沒有密碼就讀不出內容。
- `tools/build.js`：從原始的 index.html 和 history.json 重新產生上面兩個檔案，換密碼時使用。

在這個網址上記的帳只會存在那台瀏覽器裡。雲端同步、Google 試算表備份和自動更新現價，只有在 Claude 的頁面裡才能用。

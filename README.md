# OrderTable — 餐廳訂位追蹤桌面程式

支援 **inline** 與 **EZTABLE** 訂位空位監控、Email／Windows 原生桌面通知、右下角系統匣 24 小時背景常駐，以及 **半自動開窗預填＋免訂金第一時間自動送出** 的桌面應用程式。所有日期、餐期與排程一律以 `Asia/Taipei` 時區計算。

## 功能特色

- **多追蹤器獨立管理**：每個餐廳獨立保存訂位網址、平台、勾選分店、指定日期、餐期（午／下午茶／晚）與人數。
- **Playwright 真實瀏覽器檢查**：自動抓取 EZTABLE 與 inline 分店清單及即時可訂時段；新分店預設不勾選，重新辨識保留原勾選。
- **日曆多選（不預設任何日期）**：支援多選日期、星期顯示、過期日期自動略過、「取消所有日期」含數量確認。
- **定時排程與通知去重**：預設每 60 分鐘自動檢查（重啟程式自動恢復），`found_slots` 唯一索引保證同一空位只寄一次 Email，寄信失敗會於下一輪自動重試。
- **Windows 系統匣背景常駐**：關閉視窗會自動縮小到右下角系統匣持續監控；右鍵選單可顯示主視窗、立即檢查所有監控中餐廳或結束程式。
- **情況 B 輔助搶訂**：
  - 查到空位時會跳出 Windows 桌面通知＋寄出 Email，並自動開啟可見 Chrome 視窗預選時段、預填本機聯絡資料。
  - 若開啟「半自動＋免訂金自動送出」且確認**免訂金、免綁卡、免驗證碼**，會第一時間自動送出並自動暫停該追蹤器避免重複下訂；若偵測到付款／訂金／簡訊驗證／CAPTCHA，則自動停在最後一步保留 Chrome 視窗由你人工接手。

## Windows 安裝與啟動步驟

### 1. 環境需求

- Node.js 20+（建議 Node.js 22 LTS）
- Windows 10 / 11，已安裝 Google Chrome 或 Microsoft Edge（若皆未安裝，可執行 `npx playwright install chromium`）

### 2. 安裝相依套件

```bash
npm install
```

### 3. 設定 Email 寄信環境變數（選填）

複製 `.env.example` 為 `.env`，填入你的 SMTP 設定（若使用 Gmail，請至 Google 帳戶產生「應用程式密碼」填入 `SMTP_PASS`；**切勿將 `.env` 提交至 Git**）：

```bash
copy .env.example .env
```

### 4. 啟動桌面程式

```bash
npm run dev
```

啟動後建議先展開上方「**全域設定與本機訂位資料**」：
1. 填入通知 Email 與（選填）自動填表用的姓名、手機、Email（僅儲存在本機 SQLite）。
2. 若要追蹤 EZTABLE 或需要登入的餐廳，點選「**開啟 EZTABLE 登入視窗**」或「**開啟 inline 瀏覽器視窗**」，在開出的 Chrome 視窗登入一次即可長期記住狀態。

### 5. 打包成 Windows 執行檔（`.exe`）

於 Windows 電腦執行：

```bash
npm run dist:win
```

完成後安裝檔與免安裝 `.exe` 會輸出於 `release/` 資料夾。

## 開發與測試指令

```bash
npm run typecheck   # TypeScript 型別檢查
npm test            # 執行資料層、檢查引擎、排程與去重自動化測試
npm run build       # 建置前端與 Electron 主程式
```

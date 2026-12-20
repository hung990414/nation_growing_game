# 文明模擬沙盒（nation_growing_game）

瀏覽器版文明模擬沙盒：村莊出生、成長、遷徙並合併成國家，國家之間貿易、結盟、開戰、分裂，政治傾向隨饑荒、戰爭與繁榮改變甚至引發革命，遊戲自動把這一切寫成編年史。玩家是觀察者／上帝，看歷史自己長出來。

設計文件見 [GDD.md](GDD.md)。目前進度：**里程碑 1（地圖）**——程序生成大陸、海洋、山脈、河流、生態區、資源與宜居度，可拖曳、縮放、切換圖層，同種子逐格相同。

## 線上試玩

GitHub Pages：https://hung990414.github.io/nation_growing_game/（里程碑 1 交付時啟用；若尚未啟用，請用下方本機方式開啟）

## 本機開啟（不需開發環境）

下載交付的 `dist` 壓縮檔解壓後，在該資料夾執行一行指令啟動靜態伺服器，再用瀏覽器打開顯示的網址：

```sh
npx serve .
# 或
python3 -m http.server 8000
```

模擬報告頁面 `reports/milestone-1-report.html` 是單一自包含 HTML，直接用瀏覽器打開即可，不需伺服器。

## 開發

需要 Node 20+（`.nvmrc` 釘住版本）。

```sh
npm ci            # 安裝相依套件
npm run dev       # 開發伺服器
npm test          # Vitest：50 種子批次驗證、確定性、河流掃描、禁用函式掃描
npm run build     # 型別檢查 + Vite 打包到 dist/
npm run test:e2e  # Playwright 冒煙測試（Chromium/Firefox/WebKit；WebKit 為模擬測試，非實機 Safari）
npm run perf      # 量測生成時間與瀏覽器幀率，寫入 reports/perf.json
npm run report    # 重新產生 reports/milestone-1-report.html
```

## 架構原則

- `src/sim/` 純模擬核心，不依賴 DOM，可在 Node 無畫面運行；`src/main.ts` 為 Canvas 畫面層，只讀取模擬狀態。
- 確定性跨引擎寫死：模擬核心禁用 `Math` 超越函式與未種子化隨機，噪聲用整數雜湊，自動掃描測試強制執行（GDD §2.3）。
- 機密禁令：`.env`、API 金鑰、存取權杖一律不得提交（repo 為 Public，見 GDD §2.7）。

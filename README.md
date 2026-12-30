# 香港強積金跨受託人量化管理系統 (HK MPF Multi-Trustee Portfolio Manager & Quant Decision Engine)

一套專為香港強積金 (MPF) 設計的 **100% 本機優先網頁應用程式 (Local-First PWA)**，配合 **Python 量化回測與月報解析引擎** 及 **Cloudflare Worker Telegram 市況警報機器人**，支援「季度紀律檢討」與「突發市況應變」兩大運作模式。

> 🔒 **嚴格私隱及安全原則**：所有持倉與設定 100% 儲存在本機瀏覽器 `localStorage`，絕不要求或儲存任何「積金易 eMPF」或受託人網站登入密碼。支援一鍵 JSON 匯出／匯入作跨裝置備份。

---

## 專案架構

```text
.
├── data/
│   └── mpf_universe.json              # 45 隻跨受託人基金資料庫（活躍池 AIA/HSBC/中銀保誠 + 基準池宏利/永明/BCT）
├── frontend/                          # Phase 1: 本機優先繁體中文 PWA 應用程式（零建置依賴，支援離線 Service Worker）
│   ├── index.html
│   ├── manifest.webmanifest
│   ├── sw.js
│   ├── styles/main.css
│   ├── data/mpf_universe.json
│   └── src/
│       ├── app.js                     # 主控制器、HKT 時鐘與 JSON 匯出／匯入
│       ├── clock.js                   # 即時香港時間 (HKT) 及 16:00 截數倒數計時器（含 2026-2027 香港公眾假期）
│       ├── storage.js                 # localStorage 管理與預設約 HK$650,000 示範組合
│       ├── charts.js                  # 離線 SVG 透視環形圖、偏離度柱狀圖、衝擊影響圖
│       ├── engines/                   # 透視聚合、受託人內部再平衡、衝擊模擬、8 因子評分核心演算法
│       └── tabs/                      # 5 大功能分頁模組
├── scripts/                           # Phase 2A: Python 數據與量化回測引擎
│   ├── requirements.txt
│   ├── daily_nav_scraper.py           # 每日跨受託人 NAV 擷取器（整合 AIA 官方 API + 各受託人範本，支援 GitHub Actions）
│   ├── parse_factsheet_pdf.py         # 季度基金月報 PDF 解析器（提取基金名稱、FER 及 8 因子權重）
│   └── mpf_multi_asset_backtest.py    # 11 年多資產強積金回測引擎（HK$500K + HK$3K/月 DCA、T+2、1日空窗期、每日扣 FER）
├── worker/                            # Phase 2B: Cloudflare Worker + Telegram Bot
│   ├── worker.js                      # 監測 ^HSI / ^GSPC / ^VIX、KV 12 小時防重複、HKT 15:00 截數前提醒
│   ├── wrangler.toml
│   └── README.md
└── .github/workflows/
    └── daily_nav_update.yml           # GitHub Actions 每日自動更新 NAV 工作流程
```

---

## 快速啟動

### 1. 啟動本地 PWA 網頁應用程式 (`/frontend`)
無須安裝 Node.js 或任何前端套件，直接以 Python 內置伺服器啟動：

```bash
python3 -m http.server 8080 --directory frontend
```
於瀏覽器開啟 `http://localhost:8080`（支援安裝為 PWA 桌面應用程式與離線使用）。

### 2. 執行 Python 數據與回測腳本 (`/scripts`)
```bash
pip install -r scripts/requirements.txt

# 1) 解析 AIA 基金表現概覽 PDF
python3 scripts/parse_factsheet_pdf.py \
  --pdf data/aia-mpf-prime-value-choice-fund-performance-review-sep-2026.pdf \
  --trustee AIA

# 2) 同步最新每日 NAV（離線快取同步 / 線上擷取）
python3 scripts/daily_nav_scraper.py --offline-sync
# python3 scripts/daily_nav_scraper.py

# 3) 執行 11 年強積金多資產量化回測（真實 yfinance 數據或離線示範）
python3 scripts/mpf_multi_asset_backtest.py
# python3 scripts/mpf_multi_asset_backtest.py --offline-demo
```

### 3. 部署 Cloudflare Worker 市況警報 (`/worker`)
詳情請參閱 [worker/README.md](worker/README.md)。

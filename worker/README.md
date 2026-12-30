# Cloudflare Worker — 香港強積金市況監測與 Telegram 警報機器人

本模組透過 Cloudflare Workers 的 Cron Triggers 定時監測 `^HSI`、`^GSPC` 與 `^VIX`，並配合 Cloudflare KV 防止 12 小時內重複發送通知，同時於每個香港交易日 **15:00 HKT（07:00 UTC）** 發送 16:00 截數前 1 小時提醒。

## 部署步驟

1. **建立 Cloudflare KV Namespace**：
   ```bash
   cd worker
   npx wrangler kv namespace create MPF_ALERTS_KV
   ```
   將輸出的 `id` 填入 `wrangler.toml` 中的 `REPLACE_WITH_YOUR_KV_NAMESPACE_ID`。

2. **設定 Telegram Bot Secrets**（切勿把 Token 寫死於程式碼或 git）：
   ```bash
   npx wrangler secret put TELEGRAM_BOT_TOKEN
   npx wrangler secret put TELEGRAM_CHAT_ID
   # 選填：保護手動觸發端點 POST /trigger-check
   npx wrangler secret put MANUAL_TRIGGER_SECRET
   ```

3. **本地測試與正式部署**：
   ```bash
   # 本地預覽 Cron 與 HTTP
   npx wrangler dev --test-scheduled

   # 正式部署至 Cloudflare 邊緣網路
   npx wrangler deploy
   ```

4. **健康檢查與手動觸發測試**：
   ```bash
   curl https://<your-worker>.workers.dev/health
   curl -X POST "https://<your-worker>.workers.dev/trigger-check?cron=0%207%20*%20*%201-5" \
     -H "Authorization: Bearer <MANUAL_TRIGGER_SECRET>"
   ```

/**
 * Cloudflare Worker (v2 Hardened): Hong Kong MPF Market Shock Monitor & HKT 15:00 Pre-Cut-Off Telegram Bot
 *
 * v2 Hardening Enhancements:
 *   1) Built-in 2026-2027 Hong Kong Public Holiday Calendar — never sends false 15:00 HKT cut-off reminders on HK holidays.
 *   2) Monitors S&P 500 E-mini Futures (`ES=F`) alongside `^HSI`, `^GSPC`, and `^VIX` so Asian-hours US shocks are caught
 *      before HK's 16:00 HKT MPF cut-off while cash `^GSPC` is closed.
 *   3) Automatic CNBC `ts-api` fallback whenever Yahoo Finance rate-limits (HTTP 429) Cloudflare edge IPs.
 *   4) HTML-safe Telegram Bot API delivery (`parse_mode: "HTML"` with strict escaping) + 12-hour KV deduplication (`expirationTtl: 43200`).
 */

const SYMBOLS = [
  { ticker: '^HSI',  cnbcSymbol: '.HSI',  nameZh: '恒生指數 (HSI)',              kind: 'equity' },
  { ticker: '^GSPC', cnbcSymbol: '.SPX',  nameZh: '標普 500 現貨 (S&P 500)',     kind: 'equity' },
  { ticker: 'ES=F',  cnbcSymbol: '@SP.1', nameZh: '標普 500 期貨 (E-mini ES)',   kind: 'futures' },
  { ticker: '^VIX',  cnbcSymbol: '.VIX',  nameZh: '恐慌指數 (VIX)',              kind: 'vix' }
];

const KV_TTL_SECONDS = 43200; // 12-hour deduplication TTL

// Hong Kong General Holidays (2026-2027) in YYYY-MM-DD (HKT)
const HK_PUBLIC_HOLIDAYS = new Set([
  // 2026
  '2026-01-01',
  '2026-02-17', '2026-02-18', '2026-02-19',
  '2026-04-03', '2026-04-04', '2026-04-06', '2026-04-07',
  '2026-05-01', '2026-05-25',
  '2026-06-19',
  '2026-07-01',
  '2026-09-26',
  '2026-10-01', '2026-10-19',
  '2026-12-25', '2026-12-26',
  // 2027
  '2027-01-01',
  '2027-02-06', '2027-02-08', '2027-02-09',
  '2027-03-26', '2027-03-27', '2027-03-29',
  '2027-04-05',
  '2027-05-01', '2027-05-13',
  '2027-06-09',
  '2027-07-01',
  '2027-09-16',
  '2027-10-01', '2027-10-08',
  '2027-12-25', '2027-12-27'
]);

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getHktNowParts(now = new Date()) {
  const hkt = new Date(now.getTime() + 8 * 3600 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  const dateStr = `${hkt.getUTCFullYear()}-${pad(hkt.getUTCMonth() + 1)}-${pad(hkt.getUTCDate())}`;
  const timeStr = `${pad(hkt.getUTCHours())}:${pad(hkt.getUTCMinutes())}`;
  const weekday = hkt.getUTCDay();
  const isHoliday = HK_PUBLIC_HOLIDAYS.has(dateStr);
  const isWeekend = weekday === 0 || weekday === 6;
  return {
    dateStr,
    timeStr,
    hour: hkt.getUTCHours(),
    minute: hkt.getUTCMinutes(),
    weekday,
    isHoliday,
    isWeekend,
    isHkTradingDay: !isHoliday && !isWeekend
  };
}

/**
 * Primary source: Yahoo Finance v8 Chart API.
 */
async function fetchYahooQuote(ticker) {
  const encoded = encodeURIComponent(ticker);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?interval=1d&range=5d`;
  const resp = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: 'application/json'
    }
  });
  if (!resp.ok) {
    throw new Error(`Yahoo HTTP ${resp.status}`);
  }
  const data = await resp.json();
  const result = data?.chart?.result?.[0];
  if (!result) throw new Error('Yahoo empty chart');

  const meta = result.meta || {};
  const closes = (result.indicators?.quote?.[0]?.close || []).filter((v) => typeof v === 'number' && !Number.isNaN(v));
  const price = typeof meta.regularMarketPrice === 'number'
    ? meta.regularMarketPrice
    : closes[closes.length - 1];

  let prevClose = typeof meta.chartPreviousClose === 'number'
    ? meta.chartPreviousClose
    : meta.previousClose;

  if (closes.length >= 2) {
    const latestBar = closes[closes.length - 1];
    const priorBar = closes[closes.length - 2];
    if (Math.abs(price - latestBar) / Math.max(1e-6, latestBar) < 0.05) {
      prevClose = priorBar;
    }
  }

  const changePct = prevClose ? ((price - prevClose) / prevClose) * 100 : 0;
  return { ticker, price, prevClose, changePct, source: 'Yahoo Finance' };
}

/**
 * Automatic fallback source: CNBC ts-api (proven resilient against Yahoo 429 rate-limits).
 */
async function fetchCnbcFallbackQuote(symObj) {
  const encoded = encodeURIComponent(symObj.cnbcSymbol);
  const url = `https://ts-api.cnbc.com/harmony/app/charts/5D.json?symbol=${encoded}`;
  const resp = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
      Accept: 'application/json'
    }
  });
  if (!resp.ok) throw new Error(`CNBC HTTP ${resp.status}`);
  const payload = await resp.json();
  const bars = payload?.barData?.priceBars || [];
  const validCloses = bars
    .map((b) => Number(b.close))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (validCloses.length < 2) throw new Error('CNBC insufficient bars');

  const price = validCloses[validCloses.length - 1];
  const prevClose = validCloses[validCloses.length - 2];
  const changePct = ((price - prevClose) / prevClose) * 100;
  return { ticker: symObj.ticker, price, prevClose, changePct, source: 'CNBC Fallback' };
}

async function fetchQuoteResilient(symObj) {
  try {
    return await fetchYahooQuote(symObj.ticker);
  } catch (yahooErr) {
    try {
      const fb = await fetchCnbcFallbackQuote(symObj);
      return { ...fb, fallbackFrom: yahooErr.message };
    } catch (cnbcErr) {
      throw new Error(`Yahoo(${yahooErr.message}) & CNBC(${cnbcErr.message})`);
    }
  }
}

/**
 * Send HTML-formatted alert to Telegram Bot API (strictly escaped to prevent formatting errors).
 */
async function sendTelegramHtml(env, htmlText) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.warn('Telegram credentials missing; skipping delivery. Preview:\n', htmlText);
    return { delivered: false, reason: 'missing_credentials' };
  }

  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: htmlText,
      parse_mode: 'HTML',
      disable_web_page_preview: true
    })
  });

  const body = await resp.json();
  if (!resp.ok || !body.ok) {
    throw new Error(`Telegram API error (${resp.status}): ${JSON.stringify(body)}`);
  }
  return { delivered: true, messageId: body.result?.message_id };
}

async function hasAlertBeenSent(env, key) {
  if (!env.MPF_ALERTS_KV) return false;
  return (await env.MPF_ALERTS_KV.get(key)) !== null;
}

async function markAlertSent(env, key, metadata) {
  if (!env.MPF_ALERTS_KV) return;
  await env.MPF_ALERTS_KV.put(key, JSON.stringify(metadata), { expirationTtl: KV_TTL_SECONDS });
}

function fmtSigned(val, decimals = 2) {
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)}%`;
}

async function runMarketCheck(env, cronExpr = '') {
  const hkt = getHktNowParts();
  const thresholdPct = Number(env.THRESHOLD_PCT || 2.5);
  const vixThreshold = Number(env.VIX_THRESHOLD || 25.0);
  const isPreCutoffCron = cronExpr === '0 7 * * 1-5' || (hkt.hour === 15 && hkt.minute < 15);

  const quotes = {};
  const errors = [];
  await Promise.all(
    SYMBOLS.map(async (s) => {
      try {
        quotes[s.ticker] = await fetchQuoteResilient(s);
      } catch (err) {
        errors.push(`${s.ticker}: ${err.message}`);
      }
    })
  );

  const alertsSent = [];
  const skippedNotes = [];

  // 1. Market Shock Threshold Checks (with 12-hour KV deduplication)
  const triggeredItems = [];
  for (const sym of SYMBOLS) {
    const q = quotes[sym.ticker];
    if (!q) continue;

    if ((sym.kind === 'equity' || sym.kind === 'futures') && Math.abs(q.changePct) >= thresholdPct) {
      const direction = q.changePct < 0 ? 'DROP' : 'SURGE';
      const kvKey = `mpf_alert:${hkt.dateStr}:${sym.ticker}:${direction}`;
      if (!(await hasAlertBeenSent(env, kvKey))) {
        triggeredItems.push({ sym, q, direction, kvKey });
      }
    } else if (sym.kind === 'vix' && q.price >= vixThreshold) {
      const kvKey = `mpf_alert:${hkt.dateStr}:^VIX:ELEVATED`;
      if (!(await hasAlertBeenSent(env, kvKey))) {
        triggeredItems.push({ sym, q, direction: 'ELEVATED', kvKey });
      }
    }
  }

  if (triggeredItems.length > 0) {
    const lines = [
      `🚨 <b>香港強積金突發市況警示</b>`,
      `🕒 時間：<code>${escapeHtml(hkt.dateStr)} ${escapeHtml(hkt.timeStr)} HKT</code>`,
      ''
    ];
    for (const item of triggeredItems) {
      if (item.sym.kind === 'vix') {
        lines.push(
          `• <b>${escapeHtml(item.sym.nameZh)}</b>：<code>${item.q.price.toFixed(2)}</code>（突破警戒線 ${vixThreshold}｜${escapeHtml(item.q.source)}）`
        );
      } else {
        const icon = item.q.changePct < 0 ? '🔻' : '🔺';
        lines.push(
          `• ${icon} <b>${escapeHtml(item.sym.nameZh)}</b>：<code>${item.q.price.toLocaleString('en-US', { maximumFractionDigits: 2 })}</code> (<b>${escapeHtml(fmtSigned(item.q.changePct))}</b>｜門檻 ±${thresholdPct}%)`
        );
      }
    }
    const cutoffNote = hkt.isHkTradingDay
      ? `如需執行同受託人基金轉換，請於今日 <b>16:00 HKT</b> 截數前在 eMPF／受託人平台處理。`
      : `今日為香港非交易日（週末／公眾假期），新轉換指示將順延至下一香港交易日 16:00 HKT 處理。`;
    lines.push('', `📋 <b>應變提示</b>：請開啟強積金量化系統「突發市況應變」分頁檢視劇本。${cutoffNote}`);

    await sendTelegramHtml(env, lines.join('\n'));
    for (const item of triggeredItems) {
      await markAlertSent(env, item.kvKey, {
        sentAt: new Date().toISOString(),
        price: item.q.price,
        changePct: item.q.changePct,
        source: item.q.source
      });
      alertsSent.push(item.kvKey);
    }
  }

  // 2. Dedicated HKT 15:00 (07:00 UTC) Pre-Cut-Off Reminder — strictly skipped on HK Public Holidays / Weekends
  if (isPreCutoffCron) {
    if (!hkt.isHkTradingDay) {
      skippedNotes.push(`Skipped 15:00 HKT reminder (${hkt.dateStr} is HK holiday or weekend).`);
    } else {
      const reminderKey = `mpf_cutoff_1500:${hkt.dateStr}`;
      if (!(await hasAlertBeenSent(env, reminderKey))) {
        const hsi = quotes['^HSI'];
        const es = quotes['ES=F'];
        const spx = quotes['^GSPC'];
        const vix = quotes['^VIX'];

        const reminderLines = [
          `⏰ <b>強積金 16:00 HKT 截數前 1 小時提醒</b>`,
          `📅 交易日：<code>${escapeHtml(hkt.dateStr)} ${escapeHtml(hkt.timeStr)} HKT</code>`,
          '',
          `<b>即時核心市場（含亞洲時段美股期貨）</b>：`,
          hsi ? `• 恒生指數 (<code>^HSI</code>)：<code>${hsi.price.toFixed(0)}</code> (${escapeHtml(fmtSigned(hsi.changePct))})` : '• 恒生指數：暫無數據',
          es ? `• 標普 500 期貨 (<code>ES=F</code>)：<code>${es.price.toFixed(1)}</code> (${escapeHtml(fmtSigned(es.changePct))}) <i>[亞洲時段即時]</i>` : '• 標普 500 期貨：暫無數據',
          spx ? `• 標普 500 上日收市 (<code>^GSPC</code>)：<code>${spx.price.toFixed(1)}</code> (${escapeHtml(fmtSigned(spx.changePct))})` : '• 標普 500 現貨：暫無數據',
          vix ? `• 恐慌指數 (<code>^VIX</code>)：<code>${vix.price.toFixed(2)}</code> (${vix.price >= vixThreshold ? '⚠️ 高波動' : '正常'})` : '• VIX：暫無數據',
          '',
          `⏳ 距離今日 <b>16:00 HKT</b> 截數尚餘 <b>1 小時</b>。如須按季度檢討或突發劇本執行同受託人轉換，請儘快提交指示。`
        ];

        await sendTelegramHtml(env, reminderLines.join('\n'));
        await markAlertSent(env, reminderKey, { sentAt: new Date().toISOString(), type: 'pre_cutoff_1500' });
        alertsSent.push(reminderKey);
      }
    }
  }

  return {
    checkedAtHkt: `${hkt.dateStr} ${hkt.timeStr} HKT`,
    isHkTradingDay: hkt.isHkTradingDay,
    cronExpr,
    isPreCutoffCron,
    quotes,
    alertsSent,
    skippedNotes,
    errors
  };
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      runMarketCheck(env, event.cron || '').then((res) => {
        console.log('Scheduled MPF market check complete:', JSON.stringify(res));
      })
    );
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return new Response(
        JSON.stringify({ status: 'ok', version: '2.0', service: 'hk-mpf-quant-alert-worker', hkt: getHktNowParts() }),
        { headers: { 'Content-Type': 'application/json; charset=utf-8' } }
      );
    }

    if (url.pathname === '/trigger-check' && request.method === 'POST') {
      const expected = env.MANUAL_TRIGGER_SECRET;
      const provided = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
      if (expected && provided !== expected) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
      }
      const simulatedCron = url.searchParams.get('cron') || '';
      const result = await runMarketCheck(env, simulatedCron);
      return new Response(JSON.stringify(result, null, 2), {
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      });
    }

    return new Response('HK MPF Quant Alert Worker v2 — GET /health for status.', { status: 200 });
  }
};

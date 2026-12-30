/**
 * Hong Kong Time (HKT / UTC+8) real-time clock & 16:00 HKT cut-off countdown engine.
 */
import { HK_PUBLIC_HOLIDAYS } from './constants.js';

const WEEKDAY_ZH = ['日', '一', '二', '三', '四', '五', '六'];

/**
 * Extract HKT date/time components reliably regardless of local device timezone.
 */
export function getHKTParts(now = new Date()) {
  const utcMs = now.getTime();
  const hktDate = new Date(utcMs + 8 * 3600 * 1000);
  const year = hktDate.getUTCFullYear();
  const month = hktDate.getUTCMonth() + 1;
  const day = hktDate.getUTCDate();
  const hour = hktDate.getUTCHours();
  const minute = hktDate.getUTCMinutes();
  const second = hktDate.getUTCSeconds();
  const weekday = hktDate.getUTCDay(); // 0=Sun..6=Sat
  const pad = (n) => String(n).padStart(2, '0');
  const dateStr = `${year}-${pad(month)}-${pad(day)}`;
  const timeStr = `${pad(hour)}:${pad(minute)}:${pad(second)}`;
  const displayDateZh = `${year}年${pad(month)}月${pad(day)}日 (星期${WEEKDAY_ZH[weekday]})`;

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekday,
    dateStr,
    timeStr,
    displayDateZh,
    hktDate
  };
}

export function isHKTradingDay(dateStr, weekday) {
  if (weekday === 0 || weekday === 6) return false;
  if (HK_PUBLIC_HOLIDAYS.has(dateStr)) return false;
  return true;
}

/**
 * Find next trading day 16:00 HKT timestamp in UTC ms.
 */
function findNextCutoffUtcMs(parts, includeToday) {
  const baseUtcDay = Date.UTC(parts.year, parts.month - 1, parts.day, 0, 0, 0);
  const startOffset = includeToday ? 0 : 1;
  for (let offset = startOffset; offset <= 14; offset += 1) {
    const d = new Date(baseUtcDay + offset * 86400 * 1000);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    const wd = d.getUTCDay();
    const pad = (n) => String(n).padStart(2, '0');
    const ds = `${y}-${pad(m)}-${pad(day)}`;
    if (isHKTradingDay(ds, wd)) {
      // 16:00 HKT == 08:00 UTC on same calendar date
      return {
        cutoffUtcMs: Date.UTC(y, m - 1, day, 8, 0, 0),
        dateStr: ds,
        weekdayZh: WEEKDAY_ZH[wd]
      };
    }
  }
  return null;
}

function formatDuration(totalSeconds) {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
}

/**
 * Compute full HKT cut-off status object for UI banner and badges.
 */
export function getCutoffStatus(now = new Date()) {
  const parts = getHKTParts(now);
  const isHoliday = HK_PUBLIC_HOLIDAYS.has(parts.dateStr);
  const isWeekend = parts.weekday === 0 || parts.weekday === 6;
  const tradingToday = !isHoliday && !isWeekend;

  // 16:00 HKT == 08:00 UTC
  const todayCutoffUtcMs = Date.UTC(parts.year, parts.month - 1, parts.day, 8, 0, 0);
  const nowUtcMs = now.getTime();
  const secsToTodayCutoff = Math.floor((todayCutoffUtcMs - nowUtcMs) / 1000);

  if (!tradingToday) {
    const next = findNextCutoffUtcMs(parts, false);
    const secsToNext = next ? Math.floor((next.cutoffUtcMs - nowUtcMs) / 1000) : 0;
    return {
      mode: 'closed',
      severity: 'neutral',
      statusBadgeZh: isHoliday ? '香港公眾假期休市' : '週末休市',
      headlineZh: isHoliday ? '今日香港公眾假期休市' : '週末休市（非交易日）',
      subtextZh: next
        ? `下一截數日：${next.dateStr} (星期${next.weekdayZh}) 16:00 HKT`
        : '請留意下一香港交易日 16:00 截數',
      countdownStr: formatDuration(secsToNext),
      isFinalHour: false,
      parts
    };
  }

  if (secsToTodayCutoff > 0) {
    const isFinalHour = secsToTodayCutoff <= 3600; // 15:00 - 16:00 HKT
    return {
      mode: isFinalHour ? 'urgent' : 'open',
      severity: isFinalHour ? 'danger' : 'ok',
      statusBadgeZh: isFinalHour ? '最後 1 小時警示' : '交易日接受轉換',
      headlineZh: isFinalHour
        ? '截數前最後 1 小時（15:00–16:00 HKT）'
        : '距離今日 16:00 HKT 截數尚餘',
      subtextZh: isFinalHour
        ? '請儘快於 eMPF／受託人平台完成轉換指示以趕上 T 日截數'
        : '於 16:00 HKT 前提交之基金轉換將按今日截數周期處理',
      countdownStr: formatDuration(secsToTodayCutoff),
      isFinalHour,
      parts
    };
  }

  // Trading day after 16:00 HKT
  const next = findNextCutoffUtcMs(parts, false);
  const secsToNext = next ? Math.floor((next.cutoffUtcMs - nowUtcMs) / 1000) : 0;
  return {
    mode: 'after_cutoff',
    severity: 'warning',
    statusBadgeZh: '已過今日截數',
    headlineZh: '已過今日 16:00 HKT 截數時間',
    subtextZh: next
      ? `新指示將順延至 ${next.dateStr} (星期${next.weekdayZh}) 16:00 HKT 處理`
      : '新指示將順延至下一交易日',
    countdownStr: formatDuration(secsToNext),
    isFinalHour: false,
    parts
  };
}

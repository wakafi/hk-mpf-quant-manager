/**
 * Core domain constants for Hong Kong MPF Multi-Trustee Portfolio Manager.
 * Traditional Chinese (HK) labels, 8 standardized market factors, trustee metadata,
 * and Hong Kong public holidays (2026-2027) for HKT 16:00 cut-off accuracy.
 */

export const STORAGE_KEY = 'hk_mpf_quant_manager_state_v1';

export const TRUSTEES = {
  AIA: {
    id: 'AIA',
    nameZh: '友邦 (AIA)',
    shortZh: '友邦',
    schemeZh: '優選強積金計劃',
    schemeEn: 'Prime Value Choice',
    isActive: true,
    color: '#d31145',
    badgeBg: '#fff1f2',
    badgeText: '#be123c'
  },
  HSBC: {
    id: 'HSBC',
    nameZh: '滙豐 (HSBC)',
    shortZh: '滙豐',
    schemeZh: '智選計劃',
    schemeEn: 'SuperTrust Plus',
    isActive: true,
    color: '#db0011',
    badgeBg: '#fef2f2',
    badgeText: '#b91c1c'
  },
  'BOCI-Prudential': {
    id: 'BOCI-Prudential',
    nameZh: '中銀保誠 (BOCI-Prudential)',
    shortZh: '中銀保誠',
    schemeZh: '簡易強積金計劃',
    schemeEn: 'Easy-Choice',
    isActive: true,
    color: '#9f1239',
    badgeBg: '#fdf2f8',
    badgeText: '#9d174d'
  },
  Manulife: {
    id: 'Manulife',
    nameZh: '宏利 (Manulife)',
    shortZh: '宏利',
    schemeZh: '環球精選計劃',
    schemeEn: 'Global Select',
    isActive: false,
    color: '#00a758',
    badgeBg: '#ecfdf5',
    badgeText: '#047857'
  },
  'Sun Life': {
    id: 'Sun Life',
    nameZh: '永明 (Sun Life)',
    shortZh: '永明',
    schemeZh: '彩虹強積金計劃',
    schemeEn: 'Rainbow',
    isActive: false,
    color: '#d97706',
    badgeBg: '#fffbeb',
    badgeText: '#b45309'
  },
  BCT: {
    id: 'BCT',
    nameZh: '銀聯信託 (BCT)',
    shortZh: '銀聯信託',
    schemeZh: '積金之選',
    schemeEn: 'PRO Choice',
    isActive: false,
    color: '#2563eb',
    badgeBg: '#eff6ff',
    badgeText: '#1d4ed8'
  }
};

export const ACTIVE_TRUSTEE_IDS = ['AIA', 'HSBC', 'BOCI-Prudential'];
export const BENCHMARK_TRUSTEE_IDS = ['Manulife', 'Sun Life', 'BCT'];

export const ACCOUNT_TYPES = [
  { id: 'Contribution', labelZh: '供款賬戶 (Contribution)' },
  { id: 'Personal', labelZh: '個人賬戶 (Personal)' },
  { id: 'TVC', labelZh: '可扣稅自願性供款 (TVC)' }
];

/**
 * 8 Standardized Market Factors mapped to yfinance total-return ETFs.
 */
export const MARKET_FACTORS = [
  {
    key: 'US_EQ',
    labelZh: '美國股票',
    shortZh: '美股',
    etf: 'SPY',
    etfDescZh: 'SPDR 標普500 ETF',
    color: '#2563eb',
    isPrimaryTarget: true,
    hasShockSlider: true,
    defaultDailyMovePct: -0.22
  },
  {
    key: 'HK_CN_EQ',
    labelZh: '中港股票',
    shortZh: '中港股',
    etf: '2800.HK',
    etfDescZh: '盈富基金',
    color: '#dc2626',
    isPrimaryTarget: true,
    hasShockSlider: true,
    defaultDailyMovePct: -0.85
  },
  {
    key: 'JP_EQ',
    labelZh: '日本股票',
    shortZh: '日股',
    etf: 'EWJ',
    etfDescZh: 'iShares MSCI 日本 ETF（美元計價反映日圓匯率）',
    color: '#7c3aed',
    isPrimaryTarget: true,
    hasShockSlider: true,
    defaultDailyMovePct: 0.48
  },
  {
    key: 'ASIA_EQ',
    labelZh: '亞洲(日本除外)股票',
    shortZh: '亞太除日',
    etf: 'AAXJ',
    etfDescZh: 'iShares MSCI 亞洲(日本除外) ETF（正交化代理：已內含約 30% 中港及台韓印澳亞太除日股票）',
    color: '#0891b2',
    isPrimaryTarget: true,
    hasShockSlider: true,
    defaultDailyMovePct: -0.45
  },
  {
    key: 'EU_EQ',
    labelZh: '歐洲股票',
    shortZh: '歐股',
    etf: 'VGK',
    etfDescZh: 'Vanguard 富時歐洲 ETF（美元計價，同步反映歐元／英鎊匯率變動）',
    color: '#4f46e5',
    isPrimaryTarget: false,
    hasShockSlider: true,
    defaultDailyMovePct: 0.14
  },
  {
    key: 'BOND',
    labelZh: '環球／美國債券',
    shortZh: '債券',
    etf: 'AGG',
    etfDescZh: 'iShares 美國綜合債券 ETF（註：DIS 基金債券部分實為 100% 港元對沖）',
    color: '#059669',
    isPrimaryTarget: true,
    hasShockSlider: true,
    defaultDailyMovePct: -0.12
  },
  {
    key: 'CASH',
    labelZh: '保守基金／現金',
    shortZh: '保守／現金',
    etf: 'SHV',
    etfDescZh: 'iShares 短期美國國債 ETF（香港強積金保守基金受積金局收費扣減保障規限）',
    color: '#64748b',
    isPrimaryTarget: true,
    hasShockSlider: false,
    defaultDailyMovePct: 0.01
  },
  {
    key: 'EM_EQ',
    labelZh: '新興市場股票',
    shortZh: '新興市場',
    etf: 'EEM',
    etfDescZh: 'iShares MSCI 新興市場 ETF',
    color: '#ea580c',
    isPrimaryTarget: false,
    hasShockSlider: true,
    defaultDailyMovePct: -0.35
  }
];

export const FACTOR_MAP = Object.fromEntries(MARKET_FACTORS.map((f) => [f.key, f]));

/**
 * Primary 6 Target Allocation Categories (plus optional EU_EQ & EM_EQ).
 */
export const REBALANCE_CATEGORIES = ['US_EQ', 'HK_CN_EQ', 'JP_EQ', 'ASIA_EQ', 'BOND', 'CASH', 'EU_EQ', 'EM_EQ'];

export const ASSET_CATEGORY_OPTIONS = [
  { key: 'US_EQ', labelZh: '美國股票 (US Equity)', defaultProxy: 'SPY' },
  { key: 'HK_CN_EQ', labelZh: '中港股票 (HK/CN Equity)', defaultProxy: '2800.HK' },
  { key: 'JP_EQ', labelZh: '日本股票 (Japan Equity)', defaultProxy: 'EWJ' },
  { key: 'ASIA_EQ', labelZh: '亞洲(日本除外)股票 (Asia ex-JP)', defaultProxy: 'AAXJ' },
  { key: 'EU_EQ', labelZh: '歐洲股票 (Europe Equity)', defaultProxy: 'VGK' },
  { key: 'EM_EQ', labelZh: '新興市場股票 (EM Equity)', defaultProxy: 'EEM' },
  { key: 'BOND', labelZh: '環球／美國債券 (Global/US Bonds)', defaultProxy: 'AGG' },
  { key: 'CASH', labelZh: '保守基金／現金 (Conservative/Cash)', defaultProxy: 'SHV' },
  { key: 'MIXED', labelZh: '混合資產／預設投資 (Mixed / DIS)', defaultProxy: 'SPY' }
];

/**
 * Default fallback look-through weights when a custom holding is not matched in mpf_universe.json.
 */
export const CATEGORY_FALLBACK_ALLOCATION = {
  US_EQ: { US_EQ: 0.98, HK_CN_EQ: 0, JP_EQ: 0, ASIA_EQ: 0, EU_EQ: 0, BOND: 0, CASH: 0.02, EM_EQ: 0 },
  HK_CN_EQ: { US_EQ: 0, HK_CN_EQ: 0.98, JP_EQ: 0, ASIA_EQ: 0, EU_EQ: 0, BOND: 0, CASH: 0.02, EM_EQ: 0 },
  JP_EQ: { US_EQ: 0, HK_CN_EQ: 0, JP_EQ: 0.97, ASIA_EQ: 0, EU_EQ: 0, BOND: 0, CASH: 0.03, EM_EQ: 0 },
  ASIA_EQ: { US_EQ: 0, HK_CN_EQ: 0, JP_EQ: 0, ASIA_EQ: 0.97, EU_EQ: 0, BOND: 0, CASH: 0.03, EM_EQ: 0 },
  EU_EQ: { US_EQ: 0, HK_CN_EQ: 0, JP_EQ: 0, ASIA_EQ: 0, EU_EQ: 0.97, BOND: 0, CASH: 0.03, EM_EQ: 0 },
  EM_EQ: { US_EQ: 0, HK_CN_EQ: 0.25, JP_EQ: 0, ASIA_EQ: 0.20, EU_EQ: 0, BOND: 0, CASH: 0.03, EM_EQ: 0.52 },
  BOND: { US_EQ: 0, HK_CN_EQ: 0, JP_EQ: 0, ASIA_EQ: 0, EU_EQ: 0, BOND: 0.97, CASH: 0.03, EM_EQ: 0 },
  CASH: { US_EQ: 0, HK_CN_EQ: 0, JP_EQ: 0, ASIA_EQ: 0, EU_EQ: 0, BOND: 0, CASH: 1.0, EM_EQ: 0 },
  MIXED: { US_EQ: 0.40, HK_CN_EQ: 0, JP_EQ: 0.04, ASIA_EQ: 0.05, EU_EQ: 0.11, BOND: 0.37, CASH: 0.03, EM_EQ: 0 }
};

/**
 * Hong Kong General Holidays (2026 & 2027) in YYYY-MM-DD (HKT).
 */
export const HK_PUBLIC_HOLIDAYS = new Set([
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

export function formatHKD(amount, decimals = 0) {
  const num = Number(amount) || 0;
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  return `${sign}HK$${abs.toLocaleString('en-HK', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  })}`;
}

export function formatSignedHKD(amount, decimals = 0) {
  const num = Number(amount) || 0;
  const sign = num > 0 ? '+' : num < 0 ? '-' : '';
  const abs = Math.abs(num);
  return `${sign}HK$${abs.toLocaleString('en-HK', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  })}`;
}

export function formatPct(val, decimals = 2, signed = false) {
  const num = Number(val) || 0;
  const sign = signed && num > 0 ? '+' : '';
  return `${sign}${num.toFixed(decimals)}%`;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 100% Local-First browser localStorage state manager (v2 Hardened).
 * STRICT SECURITY RULE: Never requests, accepts, or stores eMPF or trustee credentials/passwords.
 */
import { STORAGE_KEY } from './constants.js';

export function createDefaultHoldings() {
  // Realistic ~HK$650,204 multi-trustee portfolio across AIA (Contribution + TVC), HSBC (Personal), BOCI-Prudential (Personal)
  // AIA NAVs & FERs match real Sep/Dec 2026 AIA Prime Value Choice data in /data.
  return [
    {
      id: 'h_aia_am',
      trustee: 'AIA',
      accountType: 'Contribution',
      fundId: 'aia_am_eq',
      fundName: '美洲基金 (3G)',
      category: 'US_EQ',
      units: 210,
      latestNav: 487.64,
      navDate: '2026-12-24',
      ferPct: 0.83,
      proxyTicker: 'SPY',
      lockedFromRebalance: false
    },
    {
      id: 'h_aia_hk',
      trustee: 'AIA',
      accountType: 'Contribution',
      fundId: 'aia_hk_cn',
      fundName: '中港基金 (3F)',
      category: 'HK_CN_EQ',
      units: 540,
      latestNav: 165.59,
      navDate: '2026-12-24',
      ferPct: 0.86,
      proxyTicker: '2800.HK',
      lockedFromRebalance: false
    },
    {
      id: 'h_aia_cons',
      trustee: 'AIA',
      accountType: 'Contribution',
      fundId: 'aia_cons',
      fundName: '強積金保守基金 (R3)',
      category: 'CASH',
      units: 360,
      latestNav: 127.64,
      navDate: '2026-12-24',
      ferPct: 0.78,
      proxyTicker: 'SHV',
      lockedFromRebalance: false
    },
    {
      id: 'h_aia_tvc_caf',
      trustee: 'AIA',
      accountType: 'TVC',
      fundId: 'aia_caf',
      fundName: '核心累積基金 (NF)',
      category: 'MIXED',
      units: 25700,
      latestNav: 1.8477,
      navDate: '2026-12-24',
      ferPct: 0.79,
      proxyTicker: 'SPY',
      lockedFromRebalance: true
    },
    {
      id: 'h_hsbc_na',
      trustee: 'HSBC',
      accountType: 'Personal',
      fundId: 'hsbc_na_eq',
      fundName: '北美股票基金',
      category: 'US_EQ',
      units: 2300,
      latestNav: 38.62,
      navDate: '2026-12-24',
      ferPct: 0.79,
      proxyTicker: 'SPY',
      lockedFromRebalance: false
    },
    {
      id: 'h_hsbc_hsi',
      trustee: 'HSBC',
      accountType: 'Personal',
      fundId: 'hsbc_hsi',
      fundName: '恒指基金',
      category: 'HK_CN_EQ',
      units: 3150,
      latestNav: 24.18,
      navDate: '2026-12-24',
      ferPct: 0.78,
      proxyTicker: '2800.HK',
      lockedFromRebalance: false
    },
    {
      id: 'h_hsbc_bond',
      trustee: 'HSBC',
      accountType: 'Personal',
      fundId: 'hsbc_glb_bond',
      fundName: '環球債券基金',
      category: 'BOND',
      units: 4460,
      latestNav: 13.42,
      navDate: '2026-12-24',
      ferPct: 0.95,
      proxyTicker: 'AGG',
      lockedFromRebalance: false
    },
    {
      id: 'h_boci_jp',
      trustee: 'BOCI-Prudential',
      accountType: 'Personal',
      fundId: 'boci_jp_eq',
      fundName: '中銀保誠日本股票基金',
      category: 'JP_EQ',
      units: 1420,
      latestNav: 21.58,
      navDate: '2026-12-24',
      ferPct: 1.62,
      proxyTicker: 'EWJ',
      lockedFromRebalance: false
    },
    {
      id: 'h_boci_asia',
      trustee: 'BOCI-Prudential',
      accountType: 'Personal',
      fundId: 'boci_asia_eq',
      fundName: '中銀保誠亞洲股票基金',
      category: 'ASIA_EQ',
      units: 2300,
      latestNav: 27.90,
      navDate: '2026-12-24',
      ferPct: 1.68,
      proxyTicker: 'AAXJ',
      lockedFromRebalance: false
    },
    {
      id: 'h_boci_cons',
      trustee: 'BOCI-Prudential',
      accountType: 'Personal',
      fundId: 'boci_cons',
      fundName: '中銀保誠強積金保守基金',
      category: 'CASH',
      units: 3320,
      latestNav: 13.64,
      navDate: '2026-12-24',
      ferPct: 0.79,
      proxyTicker: 'SHV',
      lockedFromRebalance: false
    }
  ];
}

export function createDefaultPlaybooks() {
  return [
    {
      id: 'pb_us_dip',
      title: '美股急跌逢低分批吸納',
      triggerFactor: 'US_EQ',
      triggerOp: '<=',
      triggerThresholdPct: -3.0,
      vixCondition: '或 VIX > 25',
      conditionText: '標普 500 (SPY) 單日跌幅 > 3% 或 VIX > 25',
      actionText: '於 16:00 HKT 前檢視友邦供款賬戶及中銀保誠個人賬戶之保守基金，於各自子賬戶內將保守基金 20% 資金分批轉入低收費北美／美洲股票基金（如 AIA 3G / HSBC 北美股票）。',
      priority: 'high',
      enabled: true
    },
    {
      id: 'pb_hk_rally',
      title: '中港股市急升鎖定利潤',
      triggerFactor: 'HK_CN_EQ',
      triggerOp: '>=',
      triggerThresholdPct: 4.0,
      vixCondition: '或中港權重超標 +5%',
      conditionText: '盈富基金 (2800.HK) 單日急升 >= 4% 或中港股票權重偏離目標 +5% 以上',
      actionText: '於同一子賬戶內減持超額中港股票，並轉入環球債券基金或強積金保守基金，防止單一市場過度集中。',
      priority: 'medium',
      enabled: true
    },
    {
      id: 'pb_jp_fx',
      title: '日股及日圓匯率劇烈波動應變',
      triggerFactor: 'JP_EQ',
      triggerOp: '<=',
      triggerThresholdPct: -4.0,
      vixCondition: 'USD/JPY 單日波幅 > 2%',
      conditionText: '日本 ETF (EWJ 美元計價) 單日跌幅 >= 4%',
      actionText: '檢視中銀保誠日本股票基金及友邦亞歐基金之日圓風險敞口；若未跌穿 200 天線則維持持倉，否則減倉一半至同賬戶保守基金。',
      priority: 'medium',
      enabled: true
    },
    {
      id: 'pb_bond_shock',
      title: '美債長端急跌／20年期債息飆升應變',
      triggerFactor: 'US_LONG_BOND',
      triggerOp: '<=',
      triggerThresholdPct: -4.0,
      vixCondition: '20Y 美債息單日急升 > 25 bps',
      conditionText: '美國長期國債 (TLT) 單日跌幅 >= 4%（對應 20Y 債息急升約 +25 bps 以上）',
      actionText: '評估環球債券基金及核心累積基金之久期風險；如屬熊陡通脹衝擊，於 16:00 HKT 前將部分長久期債券暫泊至同子賬戶強積金保守基金避險。',
      priority: 'medium',
      enabled: true
    },
    {
      id: 'pb_short_rate_hike',
      title: '美聯儲鷹派加息／短債急挫監察',
      triggerFactor: 'US_SHORT_BOND',
      triggerOp: '<=',
      triggerThresholdPct: -1.5,
      vixCondition: '2Y 美債息單日急抽 > 75 bps',
      conditionText: '美國短期國債 (SHY 1–3Y) 單日跌幅 >= 1.5%',
      actionText: '留意高利率維持更長時間對成長股估值之壓力；檢視強積金保守基金港元定存息率上升機遇，暫緩激進加倉高估值股票。',
      priority: 'low',
      enabled: true
    }
  ];
}

export function createDefaultFactorInputs() {
  // Annualized-vol-adjusted baseline matching data/market_factors_latest.json
  return {
    US_EQ:    { ret1M: 3.05,  ret3M: 5.40, ret6M: 11.20, annVolPct: 25.0, above200MA: true,  dailyMovePct: -0.22, manualOverride: false, manualScore: 15.49 },
    HK_CN_EQ: { ret1M: -0.79, ret3M: 2.10, ret6M: 6.80,  annVolPct: 18.6, above200MA: true,  dailyMovePct: 0.53,  manualOverride: false, manualScore: 8.70 },
    JP_EQ:    { ret1M: 1.14,  ret3M: 6.20, ret6M: 12.60, annVolPct: 32.1, above200MA: true,  dailyMovePct: 1.35,  manualOverride: false, manualScore: 13.67 },
    ASIA_EQ:  { ret1M: -1.36, ret3M: 3.20, ret6M: 7.90,  annVolPct: 24.0, above200MA: true,  dailyMovePct: 2.39,  manualOverride: false, manualScore: 6.97 },
    EU_EQ:    { ret1M: 3.85,  ret3M: 2.80, ret6M: 5.50,  annVolPct: 14.5, above200MA: true,  dailyMovePct: 0.44,  manualOverride: false, manualScore: 15.17 },
    BOND:     { ret1M: -1.22, ret3M: 0.80, ret6M: 2.40,  annVolPct: 5.2,  above200MA: false, dailyMovePct: -0.04, manualOverride: false, manualScore: -1.68 },
    CASH:     { ret1M: 0.28,  ret3M: 0.85, ret6M: 1.75,  annVolPct: 0.6,  above200MA: true,  dailyMovePct: 0.01,  manualOverride: false, manualScore: 3.44 },
    EM_EQ:    { ret1M: 0.03,  ret3M: 1.50, ret6M: 4.20,  annVolPct: 19.2, above200MA: false, dailyMovePct: 0.48,  manualOverride: false, manualScore: 1.97 }
  };
}

export function createDefaultState() {
  return {
    schemaVersion: 2,
    updatedAt: new Date().toISOString(),
    theme: 'light',
    holdings: createDefaultHoldings(),
    targetAllocation: {
      US_EQ: 40,
      HK_CN_EQ: 15,
      JP_EQ: 10,
      ASIA_EQ: 10,
      BOND: 15,
      CASH: 10,
      EU_EQ: 0,
      EM_EQ: 0
    },
    rebalanceConfig: {
      driftThresholdPct: 5.0,
      minSwitchHkd: 3000,
      onlyBreachedCategories: false,
      monthlyContributionHkd: {
        'AIA::Contribution': 3000,
        'AIA::TVC': 1500
      }
    },
    quarterlyReview: {
      lastReviewDate: '2026-11-30',
      nextReviewDate: '2026-12-31',
      checklist: {
        updateNav: true,
        checkLookthrough: true,
        reviewFer: false,
        verifyDrift: false,
        executeBeforeCutoff: false
      },
      notes: '本月底檢視中港股票超重比例，嚴格按各受託人子賬戶獨立計算 eMPF 整數百分比轉換，並同步更新未來供款投資指示。'
    },
    shockSliders: {
      US_EQ: 0,
      HK_CN_EQ: 0,
      JP_EQ: 0,
      ASIA_EQ: 0,
      BOND: 0,
      US_LONG_BOND: 0,
      US_SHORT_BOND: 0,
      EU_EQ: 0,
      EM_EQ: 0
    },
    playbooks: createDefaultPlaybooks(),
    scoringConfig: {
      ferPenaltyAlpha: 1.5,
      alphaWeight: 1.0,
      lastSyncedFactorsDate: null,
      factors: createDefaultFactorInputs()
    }
  };
}

function normalizeHolding(h) {
  return {
    ...h,
    units: Number(h.units) || 0,
    latestNav: Number(h.latestNav) || 0,
    ferPct: Number(h.ferPct) || 0,
    lockedFromRebalance:
      typeof h.lockedFromRebalance === 'boolean'
        ? h.lockedFromRebalance
        : h.category === 'MIXED'
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    const defaults = createDefaultState();
    const mergedFactors = {};
    for (const [k, defF] of Object.entries(defaults.scoringConfig.factors)) {
      mergedFactors[k] = { ...defF, ...(parsed.scoringConfig?.factors?.[k] || {}) };
    }
    return {
      ...defaults,
      ...parsed,
      schemaVersion: 2,
      holdings: Array.isArray(parsed.holdings) ? parsed.holdings.map(normalizeHolding) : defaults.holdings,
      targetAllocation: { ...defaults.targetAllocation, ...(parsed.targetAllocation || {}) },
      rebalanceConfig: {
        ...defaults.rebalanceConfig,
        ...(parsed.rebalanceConfig || {}),
        monthlyContributionHkd: {
          ...defaults.rebalanceConfig.monthlyContributionHkd,
          ...(parsed.rebalanceConfig?.monthlyContributionHkd || {})
        }
      },
      quarterlyReview: {
        ...defaults.quarterlyReview,
        ...(parsed.quarterlyReview || {}),
        checklist: {
          ...defaults.quarterlyReview.checklist,
          ...(parsed.quarterlyReview?.checklist || {})
        }
      },
      shockSliders: { ...defaults.shockSliders, ...(parsed.shockSliders || {}) },
      scoringConfig: {
        ...defaults.scoringConfig,
        ...(parsed.scoringConfig || {}),
        factors: mergedFactors
      }
    };
  } catch (err) {
    console.warn('Failed to parse localStorage state, falling back to defaults:', err);
    return createDefaultState();
  }
}

export function saveState(state) {
  const payload = {
    ...state,
    schemaVersion: 2,
    updatedAt: new Date().toISOString()
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  return payload;
}

/**
 * Find holdings whose matched mpf_universe.json record has a newer navDate or updated NAV/FER.
 * Strictly preserves user units, accountType, and lockedFromRebalance.
 */
export function findAvailableNavUpdates(state, universe) {
  const uMap = new Map(universe.map((f) => [f.id, f]));
  const updates = [];
  for (const h of state.holdings || []) {
    const f = h.fundId ? uMap.get(h.fundId) : null;
    if (!f) continue;
    const isNewerDate = Boolean(f.navDate && (!h.navDate || f.navDate > h.navDate));
    const navChanged = Math.abs((Number(f.latestNav) || 0) - (Number(h.latestNav) || 0)) > 1e-5;
    const ferChanged = Math.abs((Number(f.ferPct) || 0) - (Number(h.ferPct) || 0)) > 1e-4;
    if (isNewerDate || navChanged || ferChanged) {
      updates.push({
        holdingId: h.id,
        fundName: h.fundName,
        oldNav: h.latestNav,
        newNav: f.latestNav,
        oldDate: h.navDate,
        newDate: f.navDate,
        oldFer: h.ferPct,
        newFer: f.ferPct
      });
    }
  }
  return updates;
}

export function applyNavUpdatesFromUniverse(state, universe) {
  const uMap = new Map(universe.map((f) => [f.id, f]));
  let updatedCount = 0;
  state.holdings = (state.holdings || []).map((h) => {
    const f = h.fundId ? uMap.get(h.fundId) : null;
    if (!f) return h;
    const navDiff = Math.abs((Number(f.latestNav) || 0) - (Number(h.latestNav) || 0)) > 1e-5;
    const ferDiff = Math.abs((Number(f.ferPct) || 0) - (Number(h.ferPct) || 0)) > 1e-4;
    const dateNewer = Boolean(f.navDate && (!h.navDate || f.navDate > h.navDate));
    if (navDiff || ferDiff || dateNewer) {
      updatedCount += 1;
      return {
        ...h,
        latestNav: Number(f.latestNav),
        navDate: f.navDate || h.navDate,
        ferPct: Number(f.ferPct)
      };
    }
    return h;
  });
  return updatedCount;
}

/**
 * Hydrate non-overridden market factors from frontend/data/market_factors_latest.json.
 */
export function hydrateMarketFactorsIntoState(state, marketFactorsPayload, force = false) {
  if (!marketFactorsPayload || !marketFactorsPayload.factors) return false;
  const asOf = marketFactorsPayload.asOfDate || null;
  if (!force && state.scoringConfig.lastSyncedFactorsDate === asOf) {
    return false;
  }
  for (const [key, remote] of Object.entries(marketFactorsPayload.factors)) {
    const cur = state.scoringConfig.factors[key] || {};
    const keepOverride = !force && Boolean(cur.manualOverride);
    state.scoringConfig.factors[key] = {
      ...cur,
      ret1M: Number(remote.ret1M) || 0,
      ret3M: Number(remote.ret3M) || 0,
      ret6M: Number(remote.ret6M) || 0,
      annVolPct: Number(remote.annVolPct) || 15.0,
      above200MA: Boolean(remote.above200MA),
      dailyMovePct: Number(remote.dailyMovePct) || 0,
      manualOverride: keepOverride,
      manualScore: keepOverride ? cur.manualScore : Number(remote.score) || 0
    };
  }
  state.scoringConfig.lastSyncedFactorsDate = asOf;
  return true;
}

export function exportStateAsJson(state) {
  const exportObj = {
    app: 'HK-MPF-Multi-Trustee-Quant-Manager',
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    securityNotice: '本備份檔僅包含強積金持倉數據及配置參數，絕不含任何 eMPF 或受託人登入密碼。',
    state
  };
  const blob = new Blob([JSON.stringify(exportObj, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `hk-mpf-backup-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function validateImportedJson(text) {
  const parsed = JSON.parse(text);
  const candidate = parsed.state || parsed;
  if (!candidate || !Array.isArray(candidate.holdings)) {
    throw new Error('JSON 檔案格式不正確：缺少 holdings 持倉陣列。');
  }
  for (const h of candidate.holdings) {
    if (!h.trustee || !h.fundName || Number.isNaN(Number(h.units)) || Number.isNaN(Number(h.latestNav))) {
      throw new Error(`持倉資料欄位缺失或數值無效：${h.fundName || '(未命名基金)'}`);
    }
  }
  const defaults = createDefaultState();
  return {
    ...defaults,
    ...candidate,
    schemaVersion: 2,
    holdings: candidate.holdings.map(normalizeHolding),
    targetAllocation: { ...defaults.targetAllocation, ...(candidate.targetAllocation || {}) },
    rebalanceConfig: {
      ...defaults.rebalanceConfig,
      ...(candidate.rebalanceConfig || {}),
      monthlyContributionHkd: {
        ...defaults.rebalanceConfig.monthlyContributionHkd,
        ...(candidate.rebalanceConfig?.monthlyContributionHkd || {})
      }
    },
    quarterlyReview: {
      ...defaults.quarterlyReview,
      ...(candidate.quarterlyReview || {}),
      checklist: {
        ...defaults.quarterlyReview.checklist,
        ...(candidate.quarterlyReview?.checklist || {})
      }
    },
    scoringConfig: {
      ...defaults.scoringConfig,
      ...(candidate.scoringConfig || {}),
      factors: {
        ...defaults.scoringConfig.factors,
        ...(candidate.scoringConfig?.factors || {})
      }
    }
  };
}

/**
 * Rapid Response Market Shock Simulator & Playbook Trigger Engine (v2.1 — US Treasury Curve Aware).
 *
 * Includes US Long-Term Treasury (TLT, ~16Y duration) & US Short-Term Treasury (SHY, ~1.9Y duration)
 * shock controls, implied bps yield-change conversion, yield-curve regime classification,
 * and transparent duration transmission into BOND & CASH/Conservative look-through exposures.
 */
import { ACTIVE_TRUSTEE_IDS, MARKET_FACTORS, TRUSTEES } from '../constants.js';
import { computePortfolioAnalytics } from './lookthrough.js';

export const TREASURY_FACTORS = {
  US_LONG_BOND: {
    key: 'US_LONG_BOND',
    labelZh: '美國長期國債 (20年期+)',
    shortZh: '美長債',
    etf: 'TLT',
    durationYrs: 16.0,
    min: -15,
    max: 15,
    step: 0.5,
    color: '#0d9488',
    descZh: 'iShares 20+ 年期美國國債 ETF（修正久期約 16 年；價格每跌 1% ≈ 20 年債息升約 6.3 bps）'
  },
  US_SHORT_BOND: {
    key: 'US_SHORT_BOND',
    labelZh: '美國短期國債 (1–3年期)',
    shortZh: '美短債',
    etf: 'SHY',
    durationYrs: 1.9,
    min: -5,
    max: 5,
    step: 0.25,
    color: '#0284c7',
    descZh: 'iShares 1–3 年期美國國債 ETF（修正久期約 1.9 年；價格每跌 1% ≈ 2 年債息升約 53 bps）'
  }
};

export const SHOCK_PRESETS = [
  {
    id: 'reset',
    labelZh: '重置歸零 (0%)',
    shocks: { US_EQ: 0, HK_CN_EQ: 0, JP_EQ: 0, ASIA_EQ: 0, BOND: 0, US_LONG_BOND: 0, US_SHORT_BOND: 0, EU_EQ: 0, EM_EQ: 0 }
  },
  {
    id: 'us_selloff',
    labelZh: '美股急跌 -5%',
    shocks: { US_EQ: -5, HK_CN_EQ: -2.5, JP_EQ: -3.5, ASIA_EQ: -3, BOND: 0.5, US_LONG_BOND: 3.5, US_SHORT_BOND: 0.5, EU_EQ: -3, EM_EQ: -3.5 }
  },
  {
    id: 'us_bear_steepen',
    labelZh: '美債熊陡／長債急跌 (TLT -8%, SHY -0.5%)',
    shocks: { US_EQ: -3.0, HK_CN_EQ: -2.0, JP_EQ: -2.0, ASIA_EQ: -2.5, BOND: -1.5, US_LONG_BOND: -8.0, US_SHORT_BOND: -0.5, EU_EQ: -2.0, EM_EQ: -3.0 }
  },
  {
    id: 'fed_emergency_cut',
    labelZh: '衰退緊急減息避險 (TLT +8%, SHY +2%)',
    shocks: { US_EQ: -5.5, HK_CN_EQ: -3.0, JP_EQ: -4.5, ASIA_EQ: -4.0, BOND: 1.5, US_LONG_BOND: 8.0, US_SHORT_BOND: 2.0, EU_EQ: -4.0, EM_EQ: -4.5 }
  },
  {
    id: 'hawkish_inversion',
    labelZh: '鷹派加息倒掛 (SHY -2.5%, TLT -3%)',
    shocks: { US_EQ: -4.0, HK_CN_EQ: -3.5, JP_EQ: -2.5, ASIA_EQ: -3.5, BOND: -1.0, US_LONG_BOND: -3.0, US_SHORT_BOND: -2.5, EU_EQ: -3.0, EM_EQ: -4.0 }
  },
  {
    id: 'hk_crash',
    labelZh: '中港閃崩 -8%',
    shocks: { US_EQ: -1, HK_CN_EQ: -8, JP_EQ: -1.5, ASIA_EQ: -4.5, BOND: 0.5, US_LONG_BOND: 1.5, US_SHORT_BOND: 0.25, EU_EQ: -1, EM_EQ: -4 }
  },
  {
    id: 'jp_carry_unwind',
    labelZh: '日股暴跌 -10% (拆倉潮)',
    shocks: { US_EQ: -3.5, HK_CN_EQ: -2.5, JP_EQ: -10, ASIA_EQ: -4, BOND: 1.0, US_LONG_BOND: 4.0, US_SHORT_BOND: 0.75, EU_EQ: -2.5, EM_EQ: -3 }
  }
];

export function impliedYieldBpsFromPricePct(pricePct, durationYrs) {
  const p = Number(pricePct) || 0;
  if (Math.abs(p) < 1e-6 || !durationYrs) return 0;
  // ΔP/P ≈ -Duration * Δy  =>  Δy (in bps) ≈ -(pricePct / durationYrs) * 100
  return Math.round((-p / durationYrs) * 100);
}

export function classifyTreasuryCurve(tltPct, shyPct) {
  const longYieldBps = impliedYieldBpsFromPricePct(tltPct, TREASURY_FACTORS.US_LONG_BOND.durationYrs);
  const shortYieldBps = impliedYieldBpsFromPricePct(shyPct, TREASURY_FACTORS.US_SHORT_BOND.durationYrs);
  const slopeShiftBps = longYieldBps - shortYieldBps; // >0 steepening, <0 flattening/inversion

  let regimeZh = '殖利率曲線平穩（無額外美債衝擊）';
  let severity = 'neutral';

  if (longYieldBps >= 8 && shortYieldBps >= 8) {
    if (slopeShiftBps >= 0) {
      regimeZh = '熊陡 (Bear Steepener) — 長端債息急升，久期及高估值股票受壓';
      severity = 'danger';
    } else {
      regimeZh = '熊平／加息倒掛 (Bear Flattener) — 短息急抽，貨幣政策偏鷹';
      severity = 'danger';
    }
  } else if (longYieldBps <= -8 && shortYieldBps <= -8) {
    if (slopeShiftBps >= 0) {
      regimeZh = '牛陡 (Bull Steepener) — 減息預期急升，短端領漲';
      severity = 'ok';
    } else {
      regimeZh = '牛平 (Bull Flattener) — 避險資金湧入長債，債券發揮對沖作用';
      severity = 'info';
    }
  } else if (Math.abs(longYieldBps) >= 8) {
    regimeZh = longYieldBps > 0
      ? '長端美債拋售 — 20 年期債息抽升，環球債券基金承壓'
      : '長端美債避險反彈 — 長息回落，利好債券及 DIS 債券部分';
    severity = longYieldBps > 0 ? 'warning' : 'ok';
  } else if (Math.abs(shortYieldBps) >= 8) {
    regimeZh = shortYieldBps > 0
      ? '短端息率抽升 — 市場重估美聯儲緊縮路徑'
      : '短端息率回落 — 市場押注美聯儲減息';
    severity = shortYieldBps > 0 ? 'warning' : 'info';
  }

  return {
    longYieldBps,
    shortYieldBps,
    slopeShiftBps,
    regimeZh,
    severity
  };
}

export function evaluatePlaybookTrigger(playbook, shocks) {
  if (!playbook.enabled) return false;
  const val = Number(shocks[playbook.triggerFactor] ?? 0);
  const threshold = Number(playbook.triggerThresholdPct ?? 0);
  if (val === 0) return false;
  if (playbook.triggerOp === '<=') return val <= threshold;
  if (playbook.triggerOp === '>=') return val >= threshold;
  return false;
}

export function simulateMarketShock(state, universe) {
  const analytics = computePortfolioAnalytics(state, universe);
  const shocks = {
    US_EQ: Number(state.shockSliders?.US_EQ ?? 0),
    HK_CN_EQ: Number(state.shockSliders?.HK_CN_EQ ?? 0),
    JP_EQ: Number(state.shockSliders?.JP_EQ ?? 0),
    ASIA_EQ: Number(state.shockSliders?.ASIA_EQ ?? 0),
    BOND: Number(state.shockSliders?.BOND ?? 0),
    US_LONG_BOND: Number(state.shockSliders?.US_LONG_BOND ?? 0),
    US_SHORT_BOND: Number(state.shockSliders?.US_SHORT_BOND ?? 0),
    EU_EQ: Number(state.shockSliders?.EU_EQ ?? 0),
    EM_EQ: Number(state.shockSliders?.EM_EQ ?? 0),
    CASH: 0
  };

  // Transparent US Treasury yield-curve transmission into MPF BOND & CASH look-through legs
  const effectiveBondShockPct = shocks.BOND + 0.45 * shocks.US_LONG_BOND + 0.20 * shocks.US_SHORT_BOND;
  const effectiveCashShockPct = 0.25 * shocks.US_SHORT_BOND;
  const effectiveFactorShock = {
    ...shocks,
    BOND: effectiveBondShockPct,
    CASH: effectiveCashShockPct
  };

  const treasuryCurve = classifyTreasuryCurve(shocks.US_LONG_BOND, shocks.US_SHORT_BOND);

  let totalImpactHkd = 0;
  const trusteeMap = {};
  for (const tid of ACTIVE_TRUSTEE_IDS) {
    trusteeMap[tid] = {
      trustee: tid,
      meta: TRUSTEES[tid],
      currentValueHkd: 0,
      impactHkd: 0
    };
  }

  const holdingImpacts = analytics.enrichedHoldings.map((h) => {
    let shockPct = 0;
    for (const f of MARKET_FACTORS) {
      const w = Number(h.allocation?.[f.key]) || 0;
      shockPct += w * (effectiveFactorShock[f.key] || 0);
    }
    const impactHkd = h.valueHkd * (shockPct / 100);
    const projectedValueHkd = h.valueHkd + impactHkd;
    totalImpactHkd += impactHkd;

    if (!trusteeMap[h.trustee]) {
      trusteeMap[h.trustee] = {
        trustee: h.trustee,
        meta: TRUSTEES[h.trustee] || { nameZh: h.trustee, shortZh: h.trustee, color: '#475569' },
        currentValueHkd: 0,
        impactHkd: 0
      };
    }
    trusteeMap[h.trustee].currentValueHkd += h.valueHkd;
    trusteeMap[h.trustee].impactHkd += impactHkd;

    return {
      ...h,
      shockPct,
      impactHkd,
      projectedValueHkd
    };
  });

  const trusteeImpacts = Object.values(trusteeMap).map((t) => ({
    ...t,
    projectedValueHkd: t.currentValueHkd + t.impactHkd,
    impactPct: t.currentValueHkd > 0 ? (t.impactHkd / t.currentValueHkd) * 100 : 0
  }));

  const totalImpactPct = analytics.totalValueHkd > 0 ? (totalImpactHkd / analytics.totalValueHkd) * 100 : 0;
  const projectedTotalHkd = analytics.totalValueHkd + totalImpactHkd;

  const triggeredPlaybooks = (state.playbooks || []).filter((pb) => evaluatePlaybookTrigger(pb, shocks));

  return {
    shocks,
    effectiveBondShockPct,
    effectiveCashShockPct,
    treasuryCurve,
    currentTotalHkd: analytics.totalValueHkd,
    totalImpactHkd,
    totalImpactPct,
    projectedTotalHkd,
    trusteeImpacts,
    holdingImpacts,
    triggeredPlaybooks
  };
}

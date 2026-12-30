/**
 * Cross-Trustee Look-Through Analytics & Portfolio KPI Engine (v2 Hardened).
 * Uses live synced dailyMovePct from market_factors_latest.json when available,
 * and exposes strict (Trustee + Account Type) sub-account silos.
 */
import {
  ACCOUNT_TYPES,
  ACTIVE_TRUSTEE_IDS,
  CATEGORY_FALLBACK_ALLOCATION,
  FACTOR_MAP,
  MARKET_FACTORS,
  TRUSTEES
} from '../constants.js';
import { getHKTParts } from '../clock.js';

const ACCOUNT_LABEL_MAP = Object.fromEntries(ACCOUNT_TYPES.map((a) => [a.id, a.labelZh]));

export function resolveHoldingAllocation(holding, universeMap) {
  if (holding.fundId && universeMap.has(holding.fundId)) {
    return {
      allocation: universeMap.get(holding.fundId).allocation,
      matchedFund: universeMap.get(holding.fundId),
      source: 'fact_sheet'
    };
  }
  for (const fund of universeMap.values()) {
    if (
      fund.trustee === holding.trustee &&
      (holding.fundName.includes(fund.fundName) || fund.fundName.includes(holding.fundName))
    ) {
      return { allocation: fund.allocation, matchedFund: fund, source: 'fact_sheet' };
    }
  }
  const fallback = CATEGORY_FALLBACK_ALLOCATION[holding.category] || CATEGORY_FALLBACK_ALLOCATION.MIXED;
  return { allocation: fallback, matchedFund: null, source: 'category_proxy' };
}

export function computePortfolioAnalytics(state, universe) {
  const universeMap = new Map(universe.map((f) => [f.id, f]));
  const holdings = state.holdings || [];
  const stateFactors = state.scoringConfig?.factors || {};

  let totalValueHkd = 0;
  let weightedFerNum = 0;
  let estimatedDailyPnlHkd = 0;

  const factorValues = Object.fromEntries(MARKET_FACTORS.map((f) => [f.key, 0]));
  const trusteeBuckets = {};
  const subAccountBuckets = {};

  for (const tid of ACTIVE_TRUSTEE_IDS) {
    trusteeBuckets[tid] = {
      trustee: tid,
      meta: TRUSTEES[tid],
      totalValueHkd: 0,
      weightedFerNum: 0,
      dailyPnlHkd: 0,
      holdings: [],
      accountTypes: new Set()
    };
  }

  const enrichedHoldings = holdings.map((h) => {
    const units = Number(h.units) || 0;
    const nav = Number(h.latestNav) || 0;
    const ferPct = Number(h.ferPct) || 0;
    const valueHkd = units * nav;
    const { allocation, matchedFund, source } = resolveHoldingAllocation(h, universeMap);

    let estDailyPct = 0;
    for (const f of MARKET_FACTORS) {
      const w = Number(allocation[f.key]) || 0;
      const movePct = Number.isFinite(Number(stateFactors[f.key]?.dailyMovePct))
        ? Number(stateFactors[f.key].dailyMovePct)
        : f.defaultDailyMovePct;
      factorValues[f.key] += valueHkd * w;
      estDailyPct += w * movePct;
    }
    const dailyPnlHkd = valueHkd * (estDailyPct / 100);

    totalValueHkd += valueHkd;
    weightedFerNum += valueHkd * ferPct;
    estimatedDailyPnlHkd += dailyPnlHkd;

    if (!trusteeBuckets[h.trustee]) {
      trusteeBuckets[h.trustee] = {
        trustee: h.trustee,
        meta: TRUSTEES[h.trustee] || { nameZh: h.trustee, shortZh: h.trustee, schemeZh: '', color: '#475569' },
        totalValueHkd: 0,
        weightedFerNum: 0,
        dailyPnlHkd: 0,
        holdings: [],
        accountTypes: new Set()
      };
    }
    const tb = trusteeBuckets[h.trustee];
    tb.totalValueHkd += valueHkd;
    tb.weightedFerNum += valueHkd * ferPct;
    tb.dailyPnlHkd += dailyPnlHkd;
    tb.accountTypes.add(h.accountType);

    const subKey = `${h.trustee}::${h.accountType}`;
    if (!subAccountBuckets[subKey]) {
      subAccountBuckets[subKey] = {
        key: subKey,
        trustee: h.trustee,
        accountType: h.accountType,
        accountLabelZh: ACCOUNT_LABEL_MAP[h.accountType] || h.accountType,
        meta: TRUSTEES[h.trustee] || { nameZh: h.trustee, shortZh: h.trustee, schemeZh: '', color: '#475569' },
        totalValueHkd: 0,
        holdings: []
      };
    }

    const enriched = {
      ...h,
      units,
      latestNav: nav,
      ferPct,
      lockedFromRebalance: Boolean(h.lockedFromRebalance),
      valueHkd,
      annualFeeHkd: valueHkd * (ferPct / 100),
      estDailyPct,
      dailyPnlHkd,
      allocation,
      matchedFund,
      allocationSource: source,
      subAccountKey: subKey
    };
    tb.holdings.push(enriched);
    subAccountBuckets[subKey].totalValueHkd += valueHkd;
    subAccountBuckets[subKey].holdings.push(enriched);
    return enriched;
  });

  for (const eh of enrichedHoldings) {
    eh.portfolioWeightPct = totalValueHkd > 0 ? (eh.valueHkd / totalValueHkd) * 100 : 0;
  }

  const weightedFerPct = totalValueHkd > 0 ? weightedFerNum / totalValueHkd : 0;
  const annualFeeHkd = totalValueHkd * (weightedFerPct / 100);
  const estimatedDailyPnlPct = totalValueHkd > 0 ? (estimatedDailyPnlHkd / totalValueHkd) * 100 : 0;

  const threshold = Number(state.rebalanceConfig?.driftThresholdPct ?? 5.0);
  const targetMap = state.targetAllocation || {};

  const lookthrough = MARKET_FACTORS.map((f) => {
    const val = factorValues[f.key] || 0;
    const actualPct = totalValueHkd > 0 ? (val / totalValueHkd) * 100 : 0;
    const targetPct = Number(targetMap[f.key]) || 0;
    const driftPct = actualPct - targetPct;
    const breached = Math.abs(driftPct) >= threshold;
    return {
      key: f.key,
      labelZh: f.labelZh,
      shortZh: f.shortZh,
      etf: f.etf,
      etfDescZh: f.etfDescZh,
      color: f.color,
      isPrimaryTarget: f.isPrimaryTarget,
      valueHkd: val,
      actualPct,
      targetPct,
      driftPct,
      breached
    };
  });

  const breachedCount = lookthrough.filter((row) => row.breached).length;

  const byTrustee = Object.values(trusteeBuckets).map((tb) => ({
    trustee: tb.trustee,
    meta: tb.meta,
    totalValueHkd: tb.totalValueHkd,
    sharePct: totalValueHkd > 0 ? (tb.totalValueHkd / totalValueHkd) * 100 : 0,
    weightedFerPct: tb.totalValueHkd > 0 ? tb.weightedFerNum / tb.totalValueHkd : 0,
    annualFeeHkd: tb.totalValueHkd > 0 ? tb.weightedFerNum / 100 : 0,
    dailyPnlHkd: tb.dailyPnlHkd,
    dailyPnlPct: tb.totalValueHkd > 0 ? (tb.dailyPnlHkd / tb.totalValueHkd) * 100 : 0,
    holdingsCount: tb.holdings.length,
    accountTypes: Array.from(tb.accountTypes),
    holdings: tb.holdings
  }));

  const subAccounts = Object.values(subAccountBuckets).sort((a, b) => {
    const ti = ACTIVE_TRUSTEE_IDS.indexOf(a.trustee) - ACTIVE_TRUSTEE_IDS.indexOf(b.trustee);
    if (ti !== 0) return ti;
    return a.accountType.localeCompare(b.accountType);
  });

  const todayStr = getHKTParts().dateStr;
  const nextDateStr = state.quarterlyReview?.nextReviewDate || '2027-01-05';
  const msToday = Date.parse(`${todayStr}T00:00:00Z`);
  const msNext = Date.parse(`${nextDateStr}T00:00:00Z`);
  const daysToNextReview = Number.isFinite(msNext) ? Math.ceil((msNext - msToday) / 86400000) : 0;

  return {
    totalValueHkd,
    weightedFerPct,
    annualFeeHkd,
    estimatedDailyPnlHkd,
    estimatedDailyPnlPct,
    enrichedHoldings,
    lookthrough,
    breachedCount,
    byTrustee,
    subAccounts,
    daysToNextReview,
    nextReviewDate: nextDateStr
  };
}

export function getFactorLabel(key) {
  return FACTOR_MAP[key]?.labelZh || key;
}

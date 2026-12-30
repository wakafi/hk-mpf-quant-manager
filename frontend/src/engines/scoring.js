/**
 * Look-Through Fund Scoring & Two-Tier Recommendation Engine (v2.1 — As-Of Date & Unknown-Price T+1/T+2 Aware).
 *
 * Exact Formula (Annualized % p.a. Commensurate Scale):
 *   Score_f = sum(w_{f,i} * S_i) - (alpha * FER_f) + (beta * Alpha_f)
 *
 * Forward-Pricing (未知價) & Point-in-Time Helpers:
 *   - computeForwardPricingTimeline(asOfDateStr, settlementMode):
 *     Computes exact HK trading-day observable data cut-off (US T-1 / HK T),
 *     T+1 unknown redemption pricing date, optional T+2 CASH_GAP out-of-market day,
 *     and new fund exposure start date while skipping weekends & HK public holidays.
 */
import { ACTIVE_TRUSTEE_IDS, HK_PUBLIC_HOLIDAYS, MARKET_FACTORS } from '../constants.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function formatUtcIsoDate(dt) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function isHkBusinessDate(dt) {
  const wd = dt.getUTCDay();
  if (wd === 0 || wd === 6) return false;
  return !HK_PUBLIC_HOLIDAYS.has(formatUtcIsoDate(dt));
}

function shiftHkBusinessDays(dateStr, deltaDays) {
  const baseMs = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(baseMs)) return dateStr;
  const cur = new Date(baseMs);
  const step = deltaDays >= 0 ? 1 : -1;
  let remaining = Math.abs(deltaDays);
  while (remaining > 0) {
    cur.setUTCDate(cur.getUTCDate() + step);
    if (isHkBusinessDate(cur)) {
      remaining -= 1;
    }
  }
  return formatUtcIsoDate(cur);
}

/**
 * Compute Hong Kong MPF Forward-Pricing (未知價) Timeline for any As-Of Date T and Settlement Mode (T+1 vs T+2).
 */
export function computeForwardPricingTimeline(asOfDateStr, settlementMode = 'T+2') {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(String(asOfDateStr || ''))
    ? asOfDateStr
    : '2026-12-30';

  const baseDt = new Date(Date.parse(`${safeDate}T00:00:00Z`));
  const isTradingDay = isHkBusinessDate(baseDt);
  const effectiveCutoffDate = isTradingDay ? safeDate : shiftHkBusinessDays(safeDate, 1);

  const publishedNavApproxDate = shiftHkBusinessDays(effectiveCutoffDate, -1);
  const usObservableDate = shiftHkBusinessDays(effectiveCutoffDate, -1);
  const t1Date = shiftHkBusinessDays(effectiveCutoffDate, 1);
  const t2Date = shiftHkBusinessDays(effectiveCutoffDate, 2);
  const t3Date = shiftHkBusinessDays(effectiveCutoffDate, 3);

  const isT2 = settlementMode !== 'T+1';
  return {
    asOfDate: safeDate,
    isTradingDay,
    effectiveCutoffDate,
    publishedNavApproxDate,
    usObservableDate,
    settlementMode: isT2 ? 'T+2' : 'T+1',
    redemptionPricingDate: t1Date,
    cashGapDate: isT2 ? t2Date : null,
    subscriptionPricingDate: isT2 ? t2Date : t1Date,
    newExposureStartDate: isT2 ? t3Date : t2Date,
    summaryZh: isT2
      ? `於 ${effectiveCutoffDate} 16:00 HKT 前提交 → ${t1Date} 未知價贖回 → ${t2Date} 空窗日 (CASH_GAP 0% 回報／0% 費) 並按收市未知價認購 → ${t3Date} 起息`
      : `於 ${effectiveCutoffDate} 16:00 HKT 前提交 → ${t1Date} 背對背未知價同步贖回及認購（0 日空窗）→ ${t2Date} 起息`
  };
}

export function computeFactorScore(factorInput, factorKey = '') {
  if (!factorInput) return 0;
  if (factorInput.manualOverride) {
    return Number(factorInput.manualScore) || 0;
  }
  const r1 = Number(factorInput.ret1M) || 0;
  const r3 = Number(factorInput.ret3M) || 0;
  const r6 = Number(factorInput.ret6M) || 0;
  const annVol = Number(factorInput.annVolPct) || 15.0;

  const ann1m = clamp(r1 * 12, -25, 25);
  const ann3m = clamp(r3 * 4, -30, 30);
  const ann6m = clamp(r6 * 2, -30, 30);
  const blendedAnn = 0.15 * ann1m + 0.35 * ann3m + 0.50 * ann6m;

  const effVol = clamp(annVol, 15.0, 30.0);
  const volScale = 15.0 / effVol;
  const maAdj = factorKey === 'CASH' ? 0.0 : (factorInput.above200MA ? 2.0 : -3.0);

  return Math.round(clamp(blendedAnn * volScale + maAdj, -25, 25) * 100) / 100;
}

/**
 * Compute scores for all funds in universe.
 * When `pitSnapshot` is supplied (historical As-Of Date replay), uses that exact Point-in-Time
 * factor snapshot and attaches realized forward 1M T+1 / T+2 returns to each fund.
 */
export function computeFundScores(state, universe, pitSnapshot = null, settlementMode = 'T+2') {
  const scoringConfig = state.scoringConfig || {};
  const ferPenaltyAlpha = Number(scoringConfig.ferPenaltyAlpha ?? 1.5);
  const alphaWeight = Number(scoringConfig.alphaWeight ?? 1.0);
  const factorInputs = pitSnapshot?.factors || scoringConfig.factors || {};
  const isHistoricalReplay = Boolean(pitSnapshot);

  const factorScores = {};
  const factorRows = MARKET_FACTORS.map((f) => {
    const inp = factorInputs[f.key] || {
      ret1M: 0,
      ret3M: 0,
      ret6M: 0,
      annVolPct: 15.0,
      above200MA: true,
      manualOverride: false,
      manualScore: 0
    };
    const score = computeFactorScore(inp, f.key);
    factorScores[f.key] = score;
    return {
      ...f,
      input: inp,
      score
    };
  });

  const fwdMap = pitSnapshot
    ? (settlementMode === 'T+1' ? pitSnapshot.realizedFundFwdT1Pct : pitSnapshot.realizedFundFwdT2Pct) || {}
    : null;

  const scoredFunds = universe.map((fund) => {
    let weightedFactorScore = 0;
    const breakdown = [];
    for (const f of MARKET_FACTORS) {
      const w = Number(fund.allocation?.[f.key]) || 0;
      const contrib = w * (factorScores[f.key] || 0);
      weightedFactorScore += contrib;
      if (w > 0) {
        breakdown.push({
          key: f.key,
          shortZh: f.shortZh,
          etf: f.etf,
          color: f.color,
          weight: w,
          factorScore: factorScores[f.key] || 0,
          contrib
        });
      }
    }
    const ferPenalty = ferPenaltyAlpha * (Number(fund.ferPct) || 0);
    const alphaRaw = Number(fund.alphaScore) || 0;
    const alphaContrib = alphaWeight * alphaRaw;
    const totalScore = weightedFactorScore - ferPenalty + alphaContrib;

    return {
      ...fund,
      alphaSource: fund.alphaSource || 'unverified',
      weightedFactorScore,
      ferPenalty,
      alphaContrib,
      totalScore,
      breakdown,
      realizedFwd1MPct: fwdMap && Number.isFinite(Number(fwdMap[fund.id])) ? Number(fwdMap[fund.id]) : null
    };
  });

  scoredFunds.sort((a, b) => b.totalScore - a.totalScore);
  scoredFunds.forEach((f, idx) => {
    f.globalRank = idx + 1;
  });

  const activeTierByTrustee = {};
  for (const tid of ACTIVE_TRUSTEE_IDS) {
    activeTierByTrustee[tid] = scoredFunds
      .filter((f) => f.trustee === tid)
      .slice(0, 2);
  }

  const top3CrossTrustee = scoredFunds.slice(0, 3);
  const top3BenchmarkEca = scoredFunds.filter((f) => !f.isActiveAccount).slice(0, 3);
  const bestActiveFund = scoredFunds.find((f) => f.isActiveAccount) || null;

  return {
    isHistoricalReplay,
    ferPenaltyAlpha,
    alphaWeight,
    factorScores,
    factorRows,
    scoredFunds,
    activeTierByTrustee,
    top3CrossTrustee,
    top3BenchmarkEca,
    bestActiveFund
  };
}

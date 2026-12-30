/**
 * Sub-Account Siloed Intra-Trustee Rebalancing & Future Contribution Engine (v2 Hardened).
 *
 * Key Hong Kong MPF / eMPF Realism Rules:
 *   1) Strict Sub-Account Siloing: switches NEVER cross trustees OR sub-account types
 *      (e.g. AIA Contribution vs AIA TVC vs HSBC Personal vs BOCI-Prudential Personal
 *      are strictly independent switching silos whose HK$ totals remain invariant).
 *   2) Per-Holding Rebalance Lock: respects `holding.lockedFromRebalance` (default true for DIS/Core Accumulation).
 *   3) eMPF-Ready Integer-% Output: computes post-switch integer-% target allocations summing
 *      to exact 100% per sub-account via largest-remainder rounding, alongside HK$ trade amounts.
 *   4) Future Monthly Contribution Redirection (未來供款投資指示): computes optimal integer-%
 *      mandates for Contribution & TVC sub-accounts to close residual drifts with zero T+2 gap.
 */
import { ACTIVE_TRUSTEE_IDS, FACTOR_MAP, MARKET_FACTORS } from '../constants.js';
import { computePortfolioAnalytics } from './lookthrough.js';

function findBestDestinationFund(trustee, factorKey, universe) {
  const candidates = universe
    .filter((f) => f.trustee === trustee && (Number(f.allocation?.[factorKey]) || 0) >= 0.65)
    .sort((a, b) => {
      if (Math.abs(a.ferPct - b.ferPct) > 0.05) return a.ferPct - b.ferPct;
      return (b.allocation[factorKey] || 0) - (a.allocation[factorKey] || 0);
    });
  return candidates[0] || null;
}

function getDominantFactor(holding) {
  if (holding.category && FACTOR_MAP[holding.category]) {
    return holding.category;
  }
  let bestKey = 'CASH';
  let bestW = -1;
  for (const f of MARKET_FACTORS) {
    const w = Number(holding.allocation?.[f.key]) || 0;
    if (w > bestW) {
      bestW = w;
      bestKey = f.key;
    }
  }
  return bestKey;
}

/**
 * Largest-remainder rounding to integer percentages summing strictly to 100%.
 */
export function roundToExact100Integers(items) {
  const total = items.reduce((s, x) => s + Math.max(0, x.value), 0);
  if (total <= 0 || items.length === 0) {
    return items.map((x) => ({ ...x, intPct: 0, exactPct: 0 }));
  }
  const enriched = items.map((x) => {
    const exactPct = (Math.max(0, x.value) / total) * 100;
    const floored = Math.floor(exactPct);
    return { ...x, exactPct, intPct: floored, remainder: exactPct - floored };
  });
  let residual = 100 - enriched.reduce((s, x) => s + x.intPct, 0);
  const byRem = [...enriched].sort((a, b) => b.remainder - a.remainder);
  for (let i = 0; i < byRem.length && residual > 0; i += 1) {
    byRem[i].intPct += 1;
    residual -= 1;
  }
  return enriched;
}

export function computeIntraTrusteeRebalance(state, universe) {
  const analytics = computePortfolioAnalytics(state, universe);
  const { totalValueHkd, enrichedHoldings, lookthrough, subAccounts } = analytics;
  const thresholdPct = Number(state.rebalanceConfig?.driftThresholdPct ?? 5.0);
  const minSwitchHkd = Math.max(500, Number(state.rebalanceConfig?.minSwitchHkd ?? 3000));
  const onlyBreached = Boolean(state.rebalanceConfig?.onlyBreachedCategories);

  const targetSum = MARKET_FACTORS.reduce((acc, f) => acc + (Number(state.targetAllocation?.[f.key]) || 0), 0);

  if (totalValueHkd <= 0 || Math.abs(targetSum - 100) > 0.11) {
    return {
      validTarget: Math.abs(targetSum - 100) <= 0.11,
      targetSum,
      totalValueHkd,
      thresholdPct,
      minSwitchHkd,
      switches: [],
      subAccountPlans: [],
      futureContributionPlans: [],
      comparison: lookthrough.map((row) => ({
        ...row,
        afterValueHkd: row.valueHkd,
        afterPct: row.actualPct,
        afterDriftPct: row.driftPct,
        afterBreached: row.breached
      })),
      beforeL1DriftPct: lookthrough.reduce((s, r) => s + Math.abs(r.driftPct), 0),
      afterL1DriftPct: lookthrough.reduce((s, r) => s + Math.abs(r.driftPct), 0),
      totalSwitchVolumeHkd: 0,
      residualNotes: []
    };
  }

  const liveFactorVal = Object.fromEntries(lookthrough.map((r) => [r.key, r.valueHkd]));
  const targetFactorVal = Object.fromEntries(
    lookthrough.map((r) => [r.key, totalValueHkd * (r.targetPct / 100)])
  );

  // Track remaining sellable balance per holding (honoring lockedFromRebalance!)
  const remainingHoldings = enrichedHoldings.map((h) => ({
    ...h,
    dominantFactor: getDominantFactor(h),
    remainingHkd: h.lockedFromRebalance ? 0 : h.valueHkd
  }));

  // Map best destination fund per (trustee, factor)
  const destFundMap = {};
  const trusteesOfferingFactor = Object.fromEntries(MARKET_FACTORS.map((f) => [f.key, []]));
  for (const tid of ACTIVE_TRUSTEE_IDS) {
    destFundMap[tid] = {};
    for (const f of MARKET_FACTORS) {
      const best = findBestDestinationFund(tid, f.key, universe);
      if (best) {
        destFundMap[tid][f.key] = best;
        trusteesOfferingFactor[f.key].push(tid);
      }
    }
  }

  // Scarcity-first routing (e.g. JP_EQ offered only by BOCI-Prudential matches first!)
  const deficitOrder = MARKET_FACTORS
    .map((f) => {
      const gap = targetFactorVal[f.key] - liveFactorVal[f.key];
      const driftPct = (liveFactorVal[f.key] / totalValueHkd) * 100 - (Number(state.targetAllocation[f.key]) || 0);
      return {
        key: f.key,
        gap,
        driftPct,
        scarcity: trusteesOfferingFactor[f.key].length || 99
      };
    })
    .filter((item) => item.gap >= minSwitchHkd)
    .sort((a, b) => {
      if (a.scarcity !== b.scarcity) return a.scarcity - b.scarcity;
      return b.gap - a.gap;
    });

  const hasAnyBreach = lookthrough.some((r) => r.breached);
  const switches = [];

  if (!onlyBreached || hasAnyBreach) {
    for (const defItem of deficitOrder) {
      const buyFactor = defItem.key;
      const eligibleTrustees = trusteesOfferingFactor[buyFactor];
      if (!eligibleTrustees || eligibleTrustees.length === 0) continue;

      let needHkd = targetFactorVal[buyFactor] - liveFactorVal[buyFactor];
      if (needHkd < minSwitchHkd) continue;

      const sellCandidates = [];
      for (const h of remainingHoldings) {
        if (!eligibleTrustees.includes(h.trustee)) continue;
        if (h.lockedFromRebalance) continue;
        if (h.remainingHkd < minSwitchHkd) continue;
        const sellFactor = h.dominantFactor;
        if (sellFactor === buyFactor) continue;

        const sellExcess = liveFactorVal[sellFactor] - targetFactorVal[sellFactor];
        const sellDriftPct = (sellExcess / totalValueHkd) * 100;
        if (sellExcess < minSwitchHkd) continue;
        if (onlyBreached && sellDriftPct < thresholdPct && Math.abs(defItem.driftPct) < thresholdPct) {
          continue;
        }
        sellCandidates.push({ holding: h, sellFactor, sellExcess });
      }

      sellCandidates.sort((a, b) => {
        if (Math.abs(b.sellExcess - a.sellExcess) > 10000) return b.sellExcess - a.sellExcess;
        return b.holding.ferPct - a.holding.ferPct;
      });

      for (const cand of sellCandidates) {
        needHkd = targetFactorVal[buyFactor] - liveFactorVal[buyFactor];
        if (needHkd < minSwitchHkd) break;

        const h = cand.holding;
        const sellFactor = cand.sellFactor;
        const currentExcess = liveFactorVal[sellFactor] - targetFactorVal[sellFactor];
        if (currentExcess < minSwitchHkd || h.remainingHkd < minSwitchHkd) continue;

        const toFund = destFundMap[h.trustee][buyFactor];
        if (!toFund || toFund.id === h.fundId) continue;

        const buyPurity = Math.max(0.5, Number(toFund.allocation?.[buyFactor]) || 1);
        const rawTradeHkd = Math.min(needHkd / buyPurity, currentExcess, h.remainingHkd);
        const tradeHkd = Math.floor(rawTradeHkd / 500) * 500;
        if (tradeHkd < minSwitchHkd) continue;

        for (const f of MARKET_FACTORS) {
          const wSell = Number(h.allocation?.[f.key]) || 0;
          const wBuy = Number(toFund.allocation?.[f.key]) || 0;
          liveFactorVal[f.key] = Math.max(0, liveFactorVal[f.key] - tradeHkd * wSell + tradeHkd * wBuy);
        }
        h.remainingHkd -= tradeHkd;

        const subAcctTotal =
          subAccounts.find((sa) => sa.key === h.subAccountKey)?.totalValueHkd || totalValueHkd;

        switches.push({
          id: `sw_${h.subAccountKey}_${h.id}_${toFund.id}`,
          subAccountKey: h.subAccountKey,
          trustee: h.trustee,
          accountType: h.accountType,
          fromHoldingId: h.id,
          fromFundId: h.fundId || h.id,
          fromFundName: h.fundName,
          fromCategory: sellFactor,
          fromFerPct: h.ferPct,
          toFundId: toFund.id,
          toFundName: `${toFund.fundName}${toFund.fundCode ? ` (${toFund.fundCode})` : ''}`,
          toCategory: buyFactor,
          toFerPct: toFund.ferPct,
          amountHkd: tradeHkd,
          pctOfSubAccount: (tradeHkd / subAcctTotal) * 100,
          pctOfSourceHolding: (tradeHkd / h.valueHkd) * 100,
          ferDiffBps: Math.round((toFund.ferPct - h.ferPct) * 100)
        });
      }
    }
  }

  // Build strict Sub-Account Silo Plans + exact eMPF Integer-% Target Splits (summing strictly to 100%)
  const subAccountPlans = subAccounts.map((sa) => {
    const saSwitches = switches.filter((s) => s.subAccountKey === sa.key);
    const lockedCount = sa.holdings.filter((h) => h.lockedFromRebalance).length;

    // Track pre & post dollar balances per fund strictly within THIS sub-account
    const fundLedger = new Map();
    for (const h of sa.holdings) {
      const fKey = h.fundId || h.id;
      const prev = fundLedger.get(fKey) || {
        key: fKey,
        fundName: h.fundName,
        ferPct: h.ferPct,
        locked: h.lockedFromRebalance,
        preHkd: 0,
        postHkd: 0
      };
      prev.preHkd += h.valueHkd;
      prev.postHkd += h.valueHkd;
      prev.locked = prev.locked || h.lockedFromRebalance;
      fundLedger.set(fKey, prev);
    }

    for (const sw of saSwitches) {
      const fromEntry = fundLedger.get(sw.fromFundId);
      if (fromEntry) {
        fromEntry.postHkd = Math.max(0, fromEntry.postHkd - sw.amountHkd);
      }
      const toEntry = fundLedger.get(sw.toFundId) || {
        key: sw.toFundId,
        fundName: sw.toFundName,
        ferPct: sw.toFerPct,
        locked: false,
        preHkd: 0,
        postHkd: 0
      };
      toEntry.postHkd += sw.amountHkd;
      fundLedger.set(sw.toFundId, toEntry);
    }

    const ledgerArr = Array.from(fundLedger.values());
    const preRounded = roundToExact100Integers(ledgerArr.map((x) => ({ ...x, value: x.preHkd })));
    const postRounded = roundToExact100Integers(ledgerArr.map((x) => ({ ...x, value: x.postHkd })));

    const empfTargetSplit = ledgerArr
      .map((entry, idx) => ({
        fundKey: entry.key,
        fundName: entry.fundName,
        ferPct: entry.ferPct,
        locked: entry.locked,
        preHkd: entry.preHkd,
        postHkd: entry.postHkd,
        preIntPct: preRounded[idx].intPct,
        postIntPct: postRounded[idx].intPct,
        deltaIntPct: postRounded[idx].intPct - preRounded[idx].intPct
      }))
      .sort((a, b) => b.postHkd - a.postHkd);

    return {
      ...sa,
      lockedCount,
      switches: saSwitches,
      switchVolumeHkd: saSwitches.reduce((s, x) => s + x.amountHkd, 0),
      empfTargetSplit
    };
  });

  // Before vs After comparison
  const comparison = lookthrough.map((row) => {
    const afterValueHkd = liveFactorVal[row.key] || 0;
    const afterPct = totalValueHkd > 0 ? (afterValueHkd / totalValueHkd) * 100 : 0;
    const afterDriftPct = afterPct - row.targetPct;
    return {
      ...row,
      afterValueHkd,
      afterPct,
      afterDriftPct,
      afterBreached: Math.abs(afterDriftPct) >= thresholdPct
    };
  });

  const beforeL1DriftPct = comparison.reduce((s, r) => s + Math.abs(r.driftPct), 0);
  const afterL1DriftPct = comparison.reduce((s, r) => s + Math.abs(r.afterDriftPct), 0);
  const totalSwitchVolumeHkd = switches.reduce((s, x) => s + x.amountHkd, 0);

  // Future Monthly Contribution Redirection Plans for Contribution & TVC sub-accounts (zero T+2 gap!)
  const monthlyContribMap = state.rebalanceConfig?.monthlyContributionHkd || {};
  const contributionSubAccounts = subAccounts.filter(
    (sa) => sa.accountType === 'Contribution' || sa.accountType === 'TVC'
  );

  const futureContributionPlans = contributionSubAccounts.map((sa) => {
    const monthlyHkd = Math.max(0, Number(monthlyContribMap[sa.key] ?? (sa.accountType === 'TVC' ? 1500 : 3000)));
    // Look at residual post-switch underweight gaps first; if all balanced, follow target weights offered by this trustee
    const eligibleDeficits = comparison
      .filter((r) => r.targetPct > 0 && destFundMap[sa.trustee]?.[r.key])
      .map((r) => {
        const residualUnderHkd = Math.max(0, targetFactorVal[r.key] - liveFactorVal[r.key]);
        return {
          factorKey: r.key,
          labelZh: r.labelZh,
          fund: destFundMap[sa.trustee][r.key],
          residualUnderHkd,
          targetPct: r.targetPct
        };
      });

    const totalResidualUnder = eligibleDeficits.reduce((s, x) => s + x.residualUnderHkd, 0);
    const useGapMode = totalResidualUnder >= 2000;
    const mandateSource = useGapMode
      ? eligibleDeficits.filter((x) => x.residualUnderHkd > 500)
      : eligibleDeficits;

    const roundedMandate = roundToExact100Integers(
      mandateSource.map((x) => ({
        ...x,
        value: useGapMode ? x.residualUnderHkd : x.targetPct
      }))
    )
      .filter((x) => x.intPct > 0)
      .sort((a, b) => b.intPct - a.intPct);

    // Re-normalize if filtering out 0% created any rounding drift (guaranteed exact 100%)
    const finalMandate = roundedMandate.length > 0
      ? roundToExact100Integers(roundedMandate.map((x) => ({ ...x, value: x.intPct })))
      : [];

    const estMonthsToClose =
      useGapMode && monthlyHkd > 0 ? Math.ceil(totalResidualUnder / monthlyHkd) : 0;

    return {
      subAccountKey: sa.key,
      trustee: sa.trustee,
      accountType: sa.accountType,
      accountLabelZh: sa.accountLabelZh,
      meta: sa.meta,
      monthlyHkd,
      mode: useGapMode ? 'close_residual_gap' : 'maintain_target',
      totalResidualUnderHkd: totalResidualUnder,
      estMonthsToClose,
      mandate: finalMandate
    };
  });

  const residualNotes = [];
  for (const row of comparison) {
    if (Math.abs(row.afterDriftPct) >= thresholdPct) {
      if (row.afterDriftPct < 0) {
        const offeredBy = trusteesOfferingFactor[row.key];
        if (!offeredBy || offeredBy.length === 0) {
          residualNotes.push(
            `「${row.labelZh}」仍低配 ${Math.abs(row.afterDriftPct).toFixed(1)}%：目前 3 個活躍受託人未提供純粹對應成分基金，建議於半年檢討考慮僱員自選安排 (ECA)。`
          );
        } else {
          residualNotes.push(
            `「${row.labelZh}」仍低配 ${Math.abs(row.afterDriftPct).toFixed(1)}%：持有該類基金之子賬戶內無足夠未鎖定超重倉位可供轉出，建議改用下方「未來供款投資指示」逐步補足（零 T+2 空窗期）。`
          );
        }
      } else {
        residualNotes.push(
          `「${row.labelZh}」仍超重 +${row.afterDriftPct.toFixed(1)}%：同子賬戶內可匹配之低配目標類別已補滿，建議透過未來新供款稀釋或半年 ECA 檢討調整。`
        );
      }
    }
  }

  return {
    validTarget: true,
    targetSum,
    totalValueHkd,
    thresholdPct,
    minSwitchHkd,
    switches,
    subAccountPlans,
    futureContributionPlans,
    comparison,
    beforeL1DriftPct,
    afterL1DriftPct,
    totalSwitchVolumeHkd,
    residualNotes
  };
}

/**
 * Tab 5: Look-Through Fund Scoring & Recommendation Engine (v2.1)
 * - As-Of Date selector & Hong Kong MPF Forward-Pricing (未知價 T+1 / T+2) Timeline
 * - Point-in-Time Historical Replay across 24 monthly snapshots
 * - Real 2-Year Scoring Engine Accuracy Backtest Dashboard (Rank IC, Hit Rate, Q1-Q5 Spread, T+1 vs T+2 Lag Drag)
 */
import { ACTIVE_TRUSTEE_IDS, TRUSTEES, escapeHtml, formatPct } from '../constants.js';
import { computeForwardPricingTimeline, computeFundScores } from '../engines/scoring.js';
import { renderAllocationMiniBar, renderBacktestNavChart, renderMonthlyIcChart } from '../charts.js';

export function renderScoringTab(state, universe, uiState, marketFactorsMeta, backtestData) {
  const settlementMode = uiState.scoringSettlementMode || 'T+2';
  const latestLiveDate = marketFactorsMeta?.asOfDate || '2026-12-30';
  const selectedAsOf = uiState.scoringAsOfDate || 'LATEST';

  const pitSnapshot = selectedAsOf !== 'LATEST' && backtestData?.asOfSnapshots?.[selectedAsOf]
    ? backtestData.asOfSnapshots[selectedAsOf]
    : null;

  const effectiveAsOfDate = pitSnapshot
    ? pitSnapshot.asOfDate
    : (selectedAsOf === 'LATEST' ? latestLiveDate : selectedAsOf);

  const timeline = computeForwardPricingTimeline(effectiveAsOfDate, settlementMode);
  const res = computeFundScores(state, universe, pitSnapshot, settlementMode);

  const filterPool = uiState.scoringPool || 'ALL';
  const filterTrustee = uiState.scoringTrustee || 'ALL';
  const search = (uiState.scoringSearch || '').trim().toLowerCase();

  const snapshotDates = backtestData?.monthlyRecords
    ? [...backtestData.monthlyRecords].map((r) => r.asOfDate).reverse()
    : [];

  // Forward-Pricing Unknown Price (未知價) Stepper HTML
  const timelineHtml = `
    <div class="fp-timeline">
      <div class="fp-step">
        <span class="fp-step-num">① 截數基準日 T</span>
        <strong class="mono">${escapeHtml(timeline.effectiveCutoffDate)}</strong>
        <small class="muted">16:00 HKT 前提交指示<br/>可見數據：港股 T / 美股 ${escapeHtml(timeline.usObservableDate)}</small>
      </div>
      <div class="fp-arrow">→</div>
      <div class="fp-step fp-step-unknown">
        <span class="fp-step-num">② 未知贖回定價日 (T+1)</span>
        <strong class="mono">${escapeHtml(timeline.redemptionPricingDate)}</strong>
        <small class="muted">舊基金按 T+1 收市<strong>未知價</strong>贖回<br/>（介面所見 NAV 僅為 ${escapeHtml(timeline.publishedNavApproxDate)} 滯後價）</small>
      </div>
      ${timeline.cashGapDate
        ? `
          <div class="fp-arrow">→</div>
          <div class="fp-step fp-step-gap">
            <span class="fp-step-num">③ 空窗日 &amp; 未知認購 (T+2)</span>
            <strong class="mono">${escapeHtml(timeline.cashGapDate)}</strong>
            <small class="muted"><strong>CASH_GAP (0% 回報／0% FER)</strong><br/>收市按 T+2 <strong>未知價</strong>買入新基金</small>
          </div>
        `
        : `
          <div class="fp-arrow">→</div>
          <div class="fp-step fp-step-ok">
            <span class="fp-step-num">③ 背對背認購 (T+1)</span>
            <strong class="mono">${escapeHtml(timeline.subscriptionPricingDate)}</strong>
            <small class="muted"><strong>0 日空窗期</strong><br/>同日按 T+1 收市未知價買入新基金</small>
          </div>
        `}
      <div class="fp-arrow">→</div>
      <div class="fp-step fp-step-ok">
        <span class="fp-step-num">④ 新倉起息首日</span>
        <strong class="mono">${escapeHtml(timeline.newExposureStartDate)}</strong>
        <small class="muted">正式承擔新基金市場波動<br/>（完成 ${escapeHtml(timeline.settlementMode)} 結算周期）</small>
      </div>
    </div>
  `;

  // Historical Replay Banner if user picked one of the 24 historical As-Of Dates
  const replayBannerHtml = pitSnapshot
    ? (() => {
        const rs = pitSnapshot.realizedSummary;
        const portRet = settlementMode === 'T+1' ? rs.activeTop2PortT1Pct : rs.activeTop2PortT2Pct;
        const icVal = settlementMode === 'T+1' ? rs.rankIcT1 : rs.rankIcT2;
        return `
          <div class="callout callout-info sync-banner" style="margin-top:12px;">
            <div>
              <strong>⏪ 歷史時點回放模式 (Point-in-Time Replay)：As-Of ${escapeHtml(pitSnapshot.asOfDate)} → 驗證期末 ${escapeHtml(pitSnapshot.periodEndDate)}</strong>
              <div class="small">
                嚴格只用截至 <code>${escapeHtml(pitSnapshot.usObservableDate)}</code> 美股收市之無前視數據排名；按 <strong>${escapeHtml(settlementMode)} 未知價</strong>執行後，當月 Top-2 活躍組合實得
                <strong class="mono ${portRet >= 0 ? 'text-success' : 'text-danger'}">${formatPct(portRet, 2, true)}</strong>
                （全市場中位數 <span class="mono">${formatPct(rs.universeMedianT1Pct, 2, true)}</span>｜月度 Rank IC：<strong class="mono">${icVal >= 0 ? '+' : ''}${icVal.toFixed(3)}</strong>）
              </div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" data-action="select-as-of-date" data-date="LATEST">返回最新實時基準日 (${escapeHtml(latestLiveDate)})</button>
          </div>
        `;
      })()
    : '';

  // 2-Year Scoring Accuracy Backtest Section
  const backtestSectionHtml = (() => {
    if (!backtestData) {
      return `
        <article class="card">
          <div class="card-head">
            <div>
              <h2>過往 2 年基金評分引擎準繩度回測</h2>
              <p class="muted small">尚未載入 <code>data/scoring_backtest_2y.json</code>，請執行 <code>python3 scripts/backtest_scoring_engine.py</code> 生成。</p>
            </div>
          </div>
        </article>
      `;
    }
    const modeStats = backtestData.modes[settlementMode] || backtestData.modes['T+2'];
    const otherMode = settlementMode === 'T+1' ? 'T+2' : 'T+1';
    const bm = backtestData.benchmarks;
    const alphaVsEw = modeStats.cumReturnPct - bm.universeEqualWeightCumPct;
    const alphaVsDis = modeStats.cumReturnPct - bm.disCoreCumPct;

    const auditRowsHtml = [...backtestData.monthlyRecords].reverse().map((r) => {
      const portRet = settlementMode === 'T+1' ? r.activeTop2PortT1Pct : r.activeTop2PortT2Pct;
      const topPickRet = settlementMode === 'T+1' ? r.topActiveFwdT1Pct : r.topActiveFwdT2Pct;
      const excess = settlementMode === 'T+1' ? r.excessVsMedianT1Pct : r.excessVsMedianT2Pct;
      const ic = settlementMode === 'T+1' ? r.rankIcT1 : r.rankIcT2;
      const execDate = settlementMode === 'T+1' ? r.t1ExecDate : r.t2ExecDate;
      const isActiveRow = selectedAsOf === r.asOfDate;
      return `
        <tr class="${isActiveRow ? 'row-highlighted' : ''}">
          <td class="mono strong">${escapeHtml(r.asOfDate)}</td>
          <td class="mono small muted">${escapeHtml(r.usObservableDate)} → ${escapeHtml(execDate)}</td>
          <td>
            <span class="tag-chip">${escapeHtml(r.topActiveTrustee)}</span>
            <strong>${escapeHtml(r.topActiveFundName)}</strong>
            <small class="mono muted">(${r.topActiveScore.toFixed(1)})</small>
          </td>
          <td class="num mono ${topPickRet >= 0 ? 'text-success' : 'text-danger'}">${formatPct(topPickRet, 2, true)}</td>
          <td class="num mono strong ${portRet >= 0 ? 'text-success' : 'text-danger'}">${formatPct(portRet, 2, true)}</td>
          <td class="num mono muted">${formatPct(r.universeMedianT1Pct, 2, true)}</td>
          <td class="num mono ${excess >= 0 ? 'text-success' : 'text-danger'}">${formatPct(excess, 2, true)}</td>
          <td class="num mono ${ic >= 0 ? 'text-success strong' : 'text-danger'}">${ic >= 0 ? '+' : ''}${ic.toFixed(3)}</td>
          <td class="center">
            <button type="button" class="btn-icon" data-action="select-as-of-date" data-date="${escapeHtml(r.asOfDate)}">
              ${isActiveRow ? '檢視中' : '回放'}
            </button>
          </td>
        </tr>
      `;
    }).join('');

    return `
      <article class="card">
        <div class="card-head wrap-head">
          <div>
            <h2>過往 2 年基金評分引擎準繩度回測 (${escapeHtml(backtestData.windowStart)} → ${escapeHtml(backtestData.windowEnd)}・共 ${backtestData.monthsEvaluated} 個月)</h2>
            <p class="muted small">
              數據來源：${escapeHtml(backtestData.dataSource)}｜
              嚴格無前視偏差（美股 T-1 截點）並模擬 <strong>${escapeHtml(settlementMode)} 未知價結算</strong>（目前顯示模式：<strong>${escapeHtml(settlementMode)}</strong>，切換上方 T+1 / T+2 可即時對比）
            </p>
          </div>
          <span class="pill pill-info mono">未知價延遲 (T+1→T+2)：-${Math.abs(backtestData.t1ToT2SlippagePct).toFixed(2)}%</span>
        </div>

        <div class="bt-kpi-grid">
          <div class="mini-kpi">
            <span class="muted small">2 年累計回報 (${escapeHtml(settlementMode)})</span>
            <strong class="mono bt-kpi-big ${modeStats.cumReturnPct >= 0 ? 'text-success' : 'text-danger'}">${formatPct(modeStats.cumReturnPct, 2, true)}</strong>
            <span class="small muted">跑贏全場等權 <strong class="mono ${alphaVsEw >= 0 ? 'text-success' : 'text-danger'}">${formatPct(alphaVsEw, 2, true)}</strong>｜DIS <strong class="mono ${alphaVsDis >= 0 ? 'text-success' : 'text-danger'}">${formatPct(alphaVsDis, 2, true)}</strong></span>
          </div>
          <div class="mini-kpi">
            <span class="muted small">平均 Rank IC / ICIR</span>
            <strong class="mono bt-kpi-big ${modeStats.meanRankIc > 0 ? 'text-success' : 'text-danger'}">${modeStats.meanRankIc >= 0 ? '+' : ''}${modeStats.meanRankIc.toFixed(3)}</strong>
            <span class="small muted mono">ICIR ${modeStats.icir.toFixed(2)}｜正 IC 月份 ${modeStats.positiveIcMonthsPct.toFixed(1)}%</span>
          </div>
          <div class="mini-kpi">
            <span class="muted small">首 20% − 尾 20% 月均超額</span>
            <strong class="mono bt-kpi-big ${modeStats.avgMonthlyQuintileSpreadPct >= 0 ? 'text-success' : 'text-danger'}">${formatPct(modeStats.avgMonthlyQuintileSpreadPct, 2, true)}/月</strong>
            <span class="small muted mono">24 月累計分組差 ${formatPct(modeStats.cumQuintileSpreadPct, 2, true)}</span>
          </div>
          <div class="mini-kpi">
            <span class="muted small">最大回撤 MaxDD (${escapeHtml(settlementMode)})</span>
            <strong class="mono bt-kpi-big">${modeStats.maxDrawdownPct.toFixed(2)}%</strong>
            <span class="small muted mono">全市場等權 ${bm.universeEqualWeightMaxDdPct.toFixed(2)}%｜DIS ${bm.disCoreMaxDdPct.toFixed(2)}%</span>
          </div>
          <div class="mini-kpi">
            <span class="muted small">T+1 → T+2 未知價空窗損耗</span>
            <strong class="mono bt-kpi-big text-warning">${backtestData.t1ToT2SlippagePct >= 0 ? '-' : '+'}${Math.abs(backtestData.t1ToT2SlippagePct).toFixed(2)}%</strong>
            <span class="small muted mono">共 ${modeStats.totalSlotSwitches} 次切換｜對比 ${escapeHtml(otherMode)} (${formatPct(backtestData.modes[otherMode].cumReturnPct, 2, true)})</span>
          </div>
        </div>

        <div class="two-col-grid" style="margin-top:14px;">
          <div class="bt-panel">
            <h3 class="sub-heading" style="margin-top:0;">2 年累計回報走勢（評分引擎 T+1 / T+2 vs 基準）</h3>
            ${renderBacktestNavChart(backtestData, settlementMode)}
          </div>
          <div class="bt-panel">
            <h3 class="sub-heading" style="margin-top:0;">24 個月 Spearman Rank IC 準繩度分佈（點擊月份可回放）</h3>
            ${renderMonthlyIcChart(backtestData.monthlyRecords, settlementMode, selectedAsOf)}
          </div>
        </div>

        <details class="extra-factors" style="margin-top:14px;">
          <summary class="strong small" style="cursor:pointer;">展開 24 個月逐月評分準繩度審計表（含每期 As-Of Date、未知價執行日與實得回報）</summary>
          <div class="table-wrap" style="margin-top:10px;">
            <table class="data-table compact-table">
              <thead>
                <tr>
                  <th>As-Of Date</th>
                  <th>美股截點 → 未知價日</th>
                  <th>活躍池 #1 推薦基金 (得分)</th>
                  <th class="num">#1 實得 1M</th>
                  <th class="num">Top-2 組合</th>
                  <th class="num">全場中位數</th>
                  <th class="num">跑贏中位數</th>
                  <th class="num">月度 Rank IC</th>
                  <th class="center">時點回放</th>
                </tr>
              </thead>
              <tbody>${auditRowsHtml}</tbody>
            </table>
          </div>
        </details>
      </article>
    `;
  })();

  // 8-Factor Momentum Table
  const factorRowsHtml = res.factorRows.map((fr) => {
    const inp = fr.input;
    const scoreCls = fr.score > 4 ? 'text-success' : fr.score < 0 ? 'text-danger' : 'text-muted';
    const isCash = fr.key === 'CASH';
    const disabledInputs = inp.manualOverride || res.isHistoricalReplay;
    return `
      <tr>
        <td title="${escapeHtml(fr.etfDescZh || '')}">
          <span class="legend-dot" style="background:${fr.color}"></span>
          <strong>${escapeHtml(fr.shortZh)}</strong>
          <div class="muted small mono">${escapeHtml(fr.etf)} ⓘ</div>
        </td>
        <td class="num">
          <input type="number" step="0.5" class="input-mini mono factor-ret-input" data-factor="${fr.key}" data-field="ret1M" value="${inp.ret1M}" ${disabledInputs ? 'disabled' : ''} />
        </td>
        <td class="num">
          <input type="number" step="0.5" class="input-mini mono factor-ret-input" data-factor="${fr.key}" data-field="ret3M" value="${inp.ret3M}" ${disabledInputs ? 'disabled' : ''} />
        </td>
        <td class="num">
          <input type="number" step="0.5" class="input-mini mono factor-ret-input" data-factor="${fr.key}" data-field="ret6M" value="${inp.ret6M}" ${disabledInputs ? 'disabled' : ''} />
        </td>
        <td class="num mono small muted">${(Number(inp.annVolPct) || 15).toFixed(1)}%</td>
        <td class="center">
          ${isCash
            ? '<span class="tag-chip muted">基準現金</span>'
            : `<button
                type="button"
                class="ma-toggle-btn ${inp.above200MA ? 'ma-bull' : 'ma-bear'}"
                data-action="toggle-factor-ma"
                data-factor="${fr.key}"
                ${disabledInputs ? 'disabled' : ''}
              >${inp.above200MA ? '▲ 站上 200MA' : '▼ 跌穿 200MA'}</button>`}
        </td>
        <td class="center">
          <label class="checkbox-center">
            <input type="checkbox" class="factor-override-cb" data-factor="${fr.key}" ${inp.manualOverride ? 'checked' : ''} ${res.isHistoricalReplay ? 'disabled' : ''} />
          </label>
        </td>
        <td>
          <div class="factor-slider-cell">
            <input
              type="range" min="-25" max="25" step="0.5"
              class="range-slider factor-manual-slider"
              data-factor="${fr.key}"
              value="${inp.manualOverride ? inp.manualScore : fr.score}"
              ${res.isHistoricalReplay ? 'disabled' : ''}
            />
            <span class="mono strong ${scoreCls}" style="min-width:54px;text-align:right;">${fr.score >= 0 ? '+' : ''}${fr.score.toFixed(2)}</span>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  // Tier 1: Top 2 per Active Trustee
  const tier1Html = ACTIVE_TRUSTEE_IDS.map((tid) => {
    const tMeta = TRUSTEES[tid];
    const top2 = res.activeTierByTrustee[tid] || [];
    return `
      <div class="rec-card">
        <div class="rec-card-head">
          <div>
            <span class="trustee-pill" style="background:${tMeta.badgeBg};color:${tMeta.badgeText}">${escapeHtml(tMeta.nameZh)}</span>
            <div class="muted small" style="margin-top:4px;">${escapeHtml(tMeta.schemeZh)}</div>
          </div>
          <span class="pill ${res.isHistoricalReplay ? 'pill-info' : 'pill-ok'}">${res.isHistoricalReplay ? `回放 ${escapeHtml(effectiveAsOfDate)}` : `${escapeHtml(settlementMode)} 未知價`}</span>
        </div>
        <div class="rec-rank-list">
          ${top2.map((f, idx) => `
            <div class="rec-rank-item">
              <div class="rec-rank-top">
                <span class="rank-badge rank-${idx + 1}">#${idx + 1}</span>
                <div class="rec-fund-info">
                  <strong title="${escapeHtml(f.fxHedgeNoteZh || '')}">${escapeHtml(f.fundName)} <span class="muted small mono">${escapeHtml(f.fundCode || '')}</span></strong>
                  <div class="muted small mono">
                    因子 ${f.weightedFactorScore.toFixed(2)} − FER扣分 ${f.ferPenalty.toFixed(2)} + Alpha ${f.alphaContrib.toFixed(2)}
                  </div>
                </div>
                <div class="rec-score-col">
                  <div class="rec-score mono">${f.totalScore.toFixed(2)}</div>
                  ${f.realizedFwd1MPct !== null
                    ? `<div class="mono small ${f.realizedFwd1MPct >= 0 ? 'text-success' : 'text-danger'}">實得 ${formatPct(f.realizedFwd1MPct, 2, true)}</div>`
                    : ''}
                </div>
              </div>
              ${renderAllocationMiniBar(f.breakdown)}
              <div class="rec-alloc-tags muted small">
                ${f.breakdown.slice(0, 3).map((b) => `${escapeHtml(b.shortZh)} ${(b.weight * 100).toFixed(0)}%`).join('・')}｜FER ${f.ferPct.toFixed(2)}%
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }).join('');

  // Tier 2: Cross-Trustee Top 3 & Benchmark ECA Comparison
  const bestActiveScore = res.bestActiveFund ? res.bestActiveFund.totalScore : 0;
  const tier2OverallHtml = res.top3CrossTrustee.map((f, idx) => {
    const tMeta = TRUSTEES[f.trustee] || { nameZh: f.trustee, badgeBg: '#f1f5f9', badgeText: '#334155' };
    const poolBadge = f.isActiveAccount
      ? `<span class="pill pill-ok">活躍賬戶</span>`
      : `<span class="pill pill-info">基準受託人 (ECA 參考)</span>`;
    return `
      <div class="benchmark-card">
        <div class="benchmark-top">
          <span class="rank-badge rank-${idx + 1}">全市場 #${idx + 1}</span>
          ${poolBadge}
        </div>
        <div class="benchmark-title">
          <strong>${escapeHtml(f.fundName)}</strong>
          <div class="small muted">${escapeHtml(tMeta.nameZh)}・${escapeHtml(f.scheme)}</div>
        </div>
        <div class="benchmark-score-row">
          <span class="muted small">綜合年化評分</span>
          <strong class="mono benchmark-score">${f.totalScore.toFixed(2)}</strong>
        </div>
        ${f.realizedFwd1MPct !== null
          ? `<div class="mono small ${f.realizedFwd1MPct >= 0 ? 'text-success' : 'text-danger'}">該月 ${escapeHtml(settlementMode)} 未知價實得 1M：${formatPct(f.realizedFwd1MPct, 2, true)}</div>`
          : ''}
        ${renderAllocationMiniBar(f.breakdown)}
        <div class="benchmark-meta mono small muted">
          因子 ${f.weightedFactorScore.toFixed(2)} | FER ${f.ferPct.toFixed(2)}% (-${f.ferPenalty.toFixed(2)}) | Alpha ${f.alphaContrib.toFixed(2)}
        </div>
      </div>
    `;
  }).join('');

  const ecaRowsHtml = res.top3BenchmarkEca.map((f, idx) => {
    const delta = f.totalScore - bestActiveScore;
    const tMeta = TRUSTEES[f.trustee] || { shortZh: f.trustee, badgeBg: '#f1f5f9', badgeText: '#334155' };
    const deltaCls = delta > 0.3 ? 'text-success strong' : delta < -0.3 ? 'text-danger' : 'text-muted';
    const advice = delta > 0.5
      ? '評分顯著領先現有活躍池，半年檢討可考慮 ECA 轉移'
      : delta > 0
        ? '輕微領先，須權衡 ECA 2–4 週空窗期成本'
        : '現有活躍受託人已有同級或更低 FER 選擇（免 ECA 等待）';
    return `
      <tr>
        <td class="mono strong">#${idx + 1}</td>
        <td><span class="trustee-pill" style="background:${tMeta.badgeBg};color:${tMeta.badgeText}">${escapeHtml(tMeta.shortZh)}</span></td>
        <td><strong>${escapeHtml(f.fundName)}</strong></td>
        <td class="num mono">${f.ferPct.toFixed(2)}%</td>
        <td class="num mono strong">${f.totalScore.toFixed(2)}</td>
        <td class="num mono ${deltaCls}">${delta >= 0 ? '+' : ''}${delta.toFixed(2)}</td>
        <td class="small muted">${escapeHtml(advice)}</td>
      </tr>
    `;
  }).join('');

  const filteredFunds = res.scoredFunds.filter((f) => {
    if (filterPool === 'ACTIVE' && !f.isActiveAccount) return false;
    if (filterPool === 'BENCHMARK' && f.isActiveAccount) return false;
    if (filterTrustee !== 'ALL' && f.trustee !== filterTrustee) return false;
    if (search) {
      const hay = `${f.trustee} ${f.trusteeNameZh} ${f.fundName} ${f.fundNameEn} ${f.fundCode}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const matrixRowsHtml = filteredFunds.map((f) => {
    const tMeta = TRUSTEES[f.trustee] || { shortZh: f.trustee, badgeBg: '#f1f5f9', badgeText: '#334155' };
    const alphaBadge = f.alphaSource === 'empirical'
      ? `<span class="mini-badge badge-green">實證</span>`
      : `<span class="mini-badge badge-slate" title="預設 0.00，避免未經實證之主觀 Alpha 偏誤 ECA 排名">預設 0</span>`;
    const priceStatusTag = res.isHistoricalReplay
      ? `<span class="mini-badge badge-blue">歷史 PIT</span>`
      : `<span class="mini-badge badge-amber" title="最新公佈 NAV 為 ${escapeHtml(f.navDate)}，提交轉換將按 ${escapeHtml(timeline.subscriptionPricingDate)} 未知價成交">未知價 (${escapeHtml(settlementMode)})</span>`;
    return `
      <tr>
        <td class="mono muted">#${f.globalRank}</td>
        <td>
          <span class="trustee-pill" style="background:${tMeta.badgeBg};color:${tMeta.badgeText}">${escapeHtml(tMeta.shortZh)}</span>
          ${f.isActiveAccount ? '<span class="mini-badge badge-green">活躍</span>' : '<span class="mini-badge badge-slate">基準</span>'}
        </td>
        <td>
          <strong>${escapeHtml(f.fundName)}</strong>
          ${f.fxHedgeNoteZh ? `<span class="mini-badge badge-blue" title="${escapeHtml(f.fxHedgeNoteZh)}">匯率/對沖 ⓘ</span>` : ''}
          ${priceStatusTag}
          <div class="muted small mono">${escapeHtml(f.fundCode || '')}・${escapeHtml(f.proxyTicker)}</div>
        </td>
        <td style="min-width:140px;">
          ${renderAllocationMiniBar(f.breakdown)}
          <div class="muted small" style="margin-top:3px;">
            ${f.breakdown.slice(0, 3).map((b) => `${escapeHtml(b.shortZh)} ${(b.weight * 100).toFixed(0)}%`).join(' / ')}
          </div>
        </td>
        <td class="num mono">${f.weightedFactorScore.toFixed(2)}</td>
        <td class="num mono">${f.ferPct.toFixed(2)}% <small class="text-danger">(-${f.ferPenalty.toFixed(2)})</small></td>
        <td class="num mono">${f.alphaContrib >= 0 ? '+' : ''}${f.alphaContrib.toFixed(2)} ${alphaBadge}</td>
        <td class="num mono strong score-highlight">${f.totalScore.toFixed(2)}</td>
        ${res.isHistoricalReplay
          ? `<td class="num mono strong ${f.realizedFwd1MPct >= 0 ? 'text-success' : 'text-danger'}">${f.realizedFwd1MPct !== null ? formatPct(f.realizedFwd1MPct, 2, true) : '—'}</td>`
          : ''}
      </tr>
    `;
  }).join('');

  const syncInfo = marketFactorsMeta
    ? `最新實時數據：${marketFactorsMeta.asOfDate}（來源：${marketFactorsMeta.source}）`
    : '使用本機預設因子參數';

  return `
    <section class="tab-section">
      <!-- As-Of Date & Unknown-Price (T+1 / T+2) Control Panel -->
      <article class="card asof-card">
        <div class="card-head wrap-head">
          <div>
            <h2>📅 決策基準日 (As-Of Date) 與強積金「未知價 (Forward Pricing)」結算設定</h2>
            <p class="muted small">處理強積金最新淨值滯後及未知價成交機制：提交轉換時按未來 T+1／T+2 收市未知價定價，絕不使用未來數據產生前視偏差</p>
          </div>
          <div class="asof-controls">
            <label class="form-field compact">
              <span>選擇 As-Of Date（最新或過去 24 個月回放）</span>
              <select id="scoringAsOfSelect" class="input-select mono">
                <option value="LATEST" ${selectedAsOf === 'LATEST' ? 'selected' : ''}>🟢 最新實時數據 (${escapeHtml(latestLiveDate)})</option>
                ${snapshotDates.map((ds) => `
                  <option value="${escapeHtml(ds)}" ${selectedAsOf === ds ? 'selected' : ''}>⏪ 歷史回放：${escapeHtml(ds)} (月結點)</option>
                `).join('')}
              </select>
            </label>
            <div class="form-field compact">
              <span>受託人轉換結算模式（未知價滯後）</span>
              <div class="segmented-control">
                <button type="button" class="seg-btn ${settlementMode === 'T+1' ? 'active' : ''}" data-action="set-settlement-mode" data-mode="T+1">T+1 未知價（0日空窗）</button>
                <button type="button" class="seg-btn ${settlementMode === 'T+2' ? 'active' : ''}" data-action="set-settlement-mode" data-mode="T+2">T+2 未知價（1日 CASH_GAP）</button>
              </div>
            </div>
          </div>
        </div>

        ${timelineHtml}
        ${!timeline.isTradingDay ? `<div class="muted small" style="margin-top:8px;">⚠️ 所選日期 <code>${escapeHtml(timeline.asOfDate)}</code> 為香港週末／公眾假期，有效截數日自動順延至下一交易日 <code>${escapeHtml(timeline.effectiveCutoffDate)}</code>。</div>` : ''}
        ${replayBannerHtml}
      </article>

      <!-- 2-Year Scoring Engine Accuracy Backtest -->
      ${backtestSectionHtml}

      <!-- Formula & Parameters -->
      <article class="card formula-card">
        <div class="formula-head">
          <div>
            <h2>跨受託人底層透視量化評分模型（As-Of ${escapeHtml(effectiveAsOfDate)}・年化波動率標準化版）</h2>
            <div class="formula-box mono">
              Score<sub>f</sub> = Σ( w<sub>f,i</sub> × S<sub>i</sub> ) − ( α × FER<sub>f</sub> ) + ( β × Alpha<sub>f</sub> )
            </div>
            <div class="muted small" style="margin-top:6px;">
              S<sub>i</sub> 與 FER<sub>f</sub> 均統一為<strong>年化百分點 (% p.a.)</strong>量綱，並以 15% 目標波動率抑制高波動市場失真；Alpha<sub>f</sub> 預設為 0.00（僅採實證數據），杜絕主觀偏誤。
            </div>
          </div>
          <div class="formula-params">
            <label class="param-slider">
              <span>FER 年化費率懲罰系數 (α)：<strong class="mono">${res.ferPenaltyAlpha.toFixed(1)}</strong></span>
              <input type="range" id="scoringAlphaSlider" min="0" max="4" step="0.5" value="${res.ferPenaltyAlpha}" />
            </label>
            <label class="param-slider">
              <span>實證 Alpha 權重 (β)：<strong class="mono">${res.alphaWeight.toFixed(1)}</strong></span>
              <input type="range" id="scoringBetaSlider" min="0" max="2" step="0.2" value="${res.alphaWeight}" />
            </label>
          </div>
        </div>
      </article>

      <article class="card">
        <div class="card-head wrap-head">
          <div>
            <h2>8 大標準化市場因子年化動能評分 (S<sub>i</sub>) — ${res.isHistoricalReplay ? `歷史 PIT 快照 (${escapeHtml(effectiveAsOfDate)})` : '實時模式'}</h2>
            <p class="muted small">${res.isHistoricalReplay ? `唯讀歷史快照：嚴格採用 ${escapeHtml(timeline.usObservableDate)} 前可觀察數據，切換回「最新實時數據」即可手動調校參數` : `${escapeHtml(syncInfo)}・自動讀取 market_factors_latest.json，亦可手動覆寫測試`}</p>
          </div>
          <div class="btn-group">
            <button type="button" class="btn btn-secondary btn-sm" data-action="reload-market-factors">🔄 同步最新因子數據</button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="reset-scoring-factors">重置預設</button>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table compact-table">
            <thead>
              <tr>
                <th>市場因子 / ETF</th>
                <th class="num">1M (%)</th>
                <th class="num">3M (%)</th>
                <th class="num">6M (%)</th>
                <th class="num">年化波幅</th>
                <th class="center">200 天線趨勢</th>
                <th class="center">手動覆寫</th>
                <th style="min-width:210px;">標準化年化得分 S<sub>i</sub></th>
              </tr>
            </thead>
            <tbody>${factorRowsHtml}</tbody>
          </table>
        </div>
      </article>

      <div class="section-header-row">
        <div>
          <h2>第一層推薦：即時行動層 — 活躍受託人各自 Top 2（As-Of ${escapeHtml(effectiveAsOfDate)}）</h2>
          <p class="muted small">${res.isHistoricalReplay ? `顯示該歷史基準日之推薦基金及按 ${escapeHtml(settlementMode)} 未知價成交後實得 1 個月回報` : `可於今日 16:00 HKT 截數前提交，並按 ${escapeHtml(settlementMode)} 未知價機制成交`}</p>
        </div>
      </div>
      <div class="three-col-grid">
        ${tier1Html}
      </div>

      <article class="card">
        <div class="card-head">
          <div>
            <h2>第二層推薦：跨受託人基準對比（全市場 Top 3 及 ECA 轉移評估）</h2>
            <p class="muted small">納入宏利 (Manulife)、永明 (Sun Life) 及銀聯信託 (BCT) 基準基金池；所有 Alpha 均以無偏見預設 0.00 公平比較費率與底層配置</p>
          </div>
        </div>
        <div class="three-col-grid" style="margin-bottom:16px;">
          ${tier2OverallHtml}
        </div>

        <h3 class="sub-heading">基準受託人 (宏利 / 永明 / 銀聯) Top 3 對比現有活躍池最佳基金 (${escapeHtml(res.bestActiveFund ? `${res.bestActiveFund.trustee} ${res.bestActiveFund.fundName}: ${res.bestActiveFund.totalScore.toFixed(2)}` : '—')})</h3>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>排名</th>
                <th>基準受託人</th>
                <th>基金名稱</th>
                <th class="num">FER (%)</th>
                <th class="num">綜合評分</th>
                <th class="num">對比活躍池最高分</th>
                <th>ECA 轉移參考建議</th>
              </tr>
            </thead>
            <tbody>${ecaRowsHtml}</tbody>
          </table>
        </div>
      </article>

      <article class="card">
        <div class="card-head wrap-head">
          <div>
            <h2>全市場強積金評分總表 (mpf_universe.json・共 ${universe.length} 隻)</h2>
            <p class="muted small">底層 8 因子權重已完成正交化處理；每隻基金標註「未知價 (${escapeHtml(settlementMode)})」或歷史 PIT 驗證狀態</p>
          </div>
          <div class="filter-inputs">
            <select id="scoringPoolFilter" class="input-select">
              <option value="ALL" ${filterPool === 'ALL' ? 'selected' : ''}>全部受託人池</option>
              <option value="ACTIVE" ${filterPool === 'ACTIVE' ? 'selected' : ''}>僅活躍受託人 (AIA/HSBC/BOCI)</option>
              <option value="BENCHMARK" ${filterPool === 'BENCHMARK' ? 'selected' : ''}>僅基準受託人 (宏利/永明/BCT)</option>
            </select>
            <select id="scoringTrusteeFilter" class="input-select">
              <option value="ALL" ${filterTrustee === 'ALL' ? 'selected' : ''}>全部受託人</option>
              ${Object.values(TRUSTEES).map((t) => `<option value="${t.id}" ${filterTrustee === t.id ? 'selected' : ''}>${escapeHtml(t.nameZh)}</option>`).join('')}
            </select>
            <input type="search" id="scoringSearchInput" class="input-text" placeholder="搜尋基金名稱..." value="${escapeHtml(uiState.scoringSearch || '')}" />
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>全場排名</th>
                <th>受託人</th>
                <th>基金名稱 / 未知價狀態</th>
                <th>底層 8 因子正交權重</th>
                <th class="num">因子得分 Σ(w·S)</th>
                <th class="num">FER / 扣分</th>
                <th class="num">Alpha 加分</th>
                <th class="num">綜合得分 Score<sub>f</sub></th>
                ${res.isHistoricalReplay ? `<th class="num">實得 1M (${escapeHtml(settlementMode)})</th>` : ''}
              </tr>
            </thead>
            <tbody>${matrixRowsHtml}</tbody>
          </table>
        </div>
      </article>
    </section>
  `;
}

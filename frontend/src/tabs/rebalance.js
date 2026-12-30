/**
 * Tab 3: Monthly Review, Sub-Account Siloed eMPF Rebalancing, Future Contribution Redirection
 * & 2-Year Monthly Rebalancing Accuracy Backtest (月度檢討與再平衡)
 */
import {
  FACTOR_MAP,
  escapeHtml,
  formatHKD,
  formatPct
} from '../constants.js';
import { computeIntraTrusteeRebalance } from '../engines/rebalance.js';
import { renderMonthlyBacktestNavChart, renderMonthlyDriftChart } from '../charts.js';

const REVIEW_STEPS = [
  { key: 'updateNav', label: '核對上月新供款入賬單位數，並同步各受託人最新 NAV 與 FER' },
  { key: 'checkLookthrough', label: '檢視跨受託人底層透視資產配置（已正交化消除 AAXJ 中港重疊）' },
  { key: 'reviewFer', label: '檢查高收費主動基金 (FER > 1.5%)，評估轉入低收費指數基金或年度 ECA 轉移' },
  { key: 'verifyDrift', label: '核對各子賬戶獨立計算之 eMPF 整數百分比目標及未來供款投資指示' },
  { key: 'executeBeforeCutoff', label: '於月底香港交易日 16:00 HKT 截數前在 eMPF／受託人平台完成子賬戶內部轉換' }
];

export const TARGET_PRESETS = {
  balanced: {
    labelZh: '均衡全球成長 (預設)',
    weights: { US_EQ: 40, HK_CN_EQ: 15, JP_EQ: 10, ASIA_EQ: 10, BOND: 15, CASH: 10, EU_EQ: 0, EM_EQ: 0 }
  },
  aggressive: {
    labelZh: '進取股票配置 (85/15)',
    weights: { US_EQ: 50, HK_CN_EQ: 15, JP_EQ: 10, ASIA_EQ: 10, BOND: 10, CASH: 5, EU_EQ: 0, EM_EQ: 0 }
  },
  defensive: {
    labelZh: '穩健防守配置 (45/55)',
    weights: { US_EQ: 25, HK_CN_EQ: 10, JP_EQ: 5, ASIA_EQ: 5, BOND: 35, CASH: 20, EU_EQ: 0, EM_EQ: 0 }
  }
};

export function renderRebalanceTab(state, universe, uiState = {}, monthlyBacktestData = null) {
  const reb = computeIntraTrusteeRebalance(state, universe);
  const mbtMode = uiState.rebalanceBacktestMode || 'T+2';
  const qr = state.quarterlyReview || {};
  const checklist = qr.checklist || {};
  const doneCount = REVIEW_STEPS.filter((s) => checklist[s.key]).length;
  const progressPct = Math.round((doneCount / REVIEW_STEPS.length) * 100);

  const primaryKeys = ['US_EQ', 'HK_CN_EQ', 'JP_EQ', 'ASIA_EQ', 'BOND', 'CASH'];
  const extraKeys = ['EU_EQ', 'EM_EQ'];

  const renderTargetRow = (key) => {
    const f = FACTOR_MAP[key];
    const targetVal = Number(state.targetAllocation?.[key]) || 0;
    const comp = reb.comparison.find((c) => c.key === key);
    const actualPct = comp ? comp.actualPct : 0;
    const driftPct = comp ? comp.driftPct : 0;
    return `
      <div class="target-row">
        <div class="target-label">
          <span class="legend-dot" style="background:${f.color}"></span>
          <div>
            <strong>${escapeHtml(f.labelZh)}</strong>
            <div class="muted small mono">實際 ${actualPct.toFixed(1)}% (${formatPct(driftPct, 1, true)})</div>
          </div>
        </div>
        <div class="target-controls">
          <input
            type="range" min="0" max="80" step="1"
            class="range-slider target-slider"
            data-target-key="${key}"
            value="${targetVal}"
          />
          <div class="input-suffix-wrap">
            <input
              type="number" min="0" max="100" step="1"
              class="input-num mono target-num"
              data-target-key="${key}"
              value="${targetVal}"
            />
            <span>%</span>
          </div>
        </div>
      </div>
    `;
  };

  const sumOk = Math.abs(reb.targetSum - 100) <= 0.11;

  const subAccountCardsHtml = (reb.subAccountPlans || []).map((sa) => {
    const tMeta = sa.meta;
    const list = sa.switches || [];
    const postSum = sa.empfTargetSplit.reduce((s, r) => s + r.postIntPct, 0);

    const itemsHtml = list.length === 0
      ? `<div class="empty-inline">${sa.lockedCount === sa.holdings.length ? '此子賬戶所有持倉均已🔒鎖定（不參與自動再平衡）。' : '此子賬戶本月無須進行內部基金轉換。'}</div>`
      : list.map((sw) => {
          const ferBadge = sw.ferDiffBps < 0
            ? `<span class="mini-badge badge-green">節省 FER ${Math.abs(sw.ferDiffBps)} bps</span>`
            : sw.ferDiffBps > 0
              ? `<span class="mini-badge badge-amber">FER +${sw.ferDiffBps} bps</span>`
              : `<span class="mini-badge badge-slate">FER 持平</span>`;
          return `
            <div class="switch-item">
              <div class="switch-route">
                <div class="switch-leg leg-sell">
                  <span class="leg-tag">賣出</span>
                  <strong>${escapeHtml(sw.fromFundName)}</strong>
                  <small class="muted mono">FER ${sw.fromFerPct.toFixed(2)}%・減持原持倉 ${sw.pctOfSourceHolding.toFixed(1)}%</small>
                </div>
                <div class="switch-arrow">→</div>
                <div class="switch-leg leg-buy">
                  <span class="leg-tag">轉入</span>
                  <strong>${escapeHtml(sw.toFundName)}</strong>
                  <small class="muted mono">FER ${sw.toFerPct.toFixed(2)}% ${ferBadge}</small>
                </div>
              </div>
              <div class="switch-metrics">
                <div class="mono strong switch-amt">${formatHKD(sw.amountHkd)}</div>
                <div class="muted small mono">佔此子賬戶 ${sw.pctOfSubAccount.toFixed(1)}%</div>
              </div>
            </div>
          `;
        }).join('');

    const empfRowsHtml = sa.empfTargetSplit.map((row) => {
      const deltaCls = row.deltaIntPct > 0 ? 'text-success strong' : row.deltaIntPct < 0 ? 'text-danger strong' : 'text-muted';
      const deltaTxt = row.deltaIntPct > 0 ? `+${row.deltaIntPct}%` : `${row.deltaIntPct}%`;
      return `
        <tr>
          <td>
            <strong>${escapeHtml(row.fundName)}</strong>
            ${row.locked ? '<span class="mini-badge badge-slate">🔒 鎖定</span>' : ''}
          </td>
          <td class="num mono muted">${row.preIntPct}% <small>(${formatHKD(row.preHkd)})</small></td>
          <td class="num mono ${deltaCls}">${deltaTxt}</td>
          <td class="num mono strong empf-pct-cell">${row.postIntPct}%</td>
          <td class="num mono small muted">${formatHKD(row.postHkd)}</td>
        </tr>
      `;
    }).join('');

    return `
      <div class="trustee-switch-card">
        <div class="trustee-switch-head">
          <div class="silo-head-left">
            <span class="trustee-pill" style="background:${tMeta.badgeBg};color:${tMeta.badgeText}">${escapeHtml(tMeta.nameZh)}</span>
            <span class="tag-chip strong">${escapeHtml(sa.accountLabelZh)}</span>
            <span class="muted small mono">子賬戶市值：${formatHKD(sa.totalValueHkd)}（獨立轉換池・總額守恆）</span>
            ${sa.lockedCount > 0 ? `<span class="mini-badge badge-amber">🔒 ${sa.lockedCount} 項鎖定</span>` : ''}
          </div>
          <div class="mono small">
            ${list.length > 0 ? `共 ${list.length} 筆轉換・調撥 <strong>${formatHKD(sa.switchVolumeHkd)}</strong>` : '維持現有配置'}
          </div>
        </div>
        <div class="switch-list">
          ${itemsHtml}
          <div class="empf-split-box">
            <div class="empf-split-head">
              <strong>📱 eMPF／受託人「現有結餘轉換」即抄目標比例（整數 %）</strong>
              <span class="pill pill-ok mono">合計：${postSum}%</span>
            </div>
            <div class="table-wrap">
              <table class="data-table compact-table">
                <thead>
                  <tr>
                    <th>成分基金</th>
                    <th class="num">調整前 % (市值)</th>
                    <th class="num">變動</th>
                    <th class="num">eMPF 目標比例</th>
                    <th class="num">調整後預計市值</th>
                  </tr>
                </thead>
                <tbody>${empfRowsHtml}</tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    `;
  }).join('');

  const futureContribHtml = (reb.futureContributionPlans || []).length === 0
    ? `<div class="empty-inline">目前未有供款賬戶 (Contribution) 或 TVC 持倉；可於「持倉管理」新增相關賬戶以啟用未來供款配置建議。</div>`
    : reb.futureContributionPlans.map((fp) => {
        const modeBadge = fp.mode === 'close_residual_gap'
          ? `<span class="pill pill-info">修補殘餘缺口（預計約 ${fp.estMonthsToClose || '—'} 個月補平）</span>`
          : `<span class="pill pill-ok">跟隨目標比例持續定投</span>`;
        const mandateSum = fp.mandate.reduce((s, m) => s + m.intPct, 0);
        return `
          <div class="contrib-card">
            <div class="contrib-head">
              <div>
                <span class="trustee-pill" style="background:${fp.meta.badgeBg};color:${fp.meta.badgeText}">${escapeHtml(fp.meta.nameZh)}</span>
                <span class="tag-chip">${escapeHtml(fp.accountLabelZh)}</span>
                ${modeBadge}
              </div>
              <label class="contrib-input-inline">
                <span class="small muted">每月新供款 (HK$)</span>
                <input
                  type="number"
                  min="0"
                  step="500"
                  class="input-num mono monthly-contrib-input"
                  style="width:92px;"
                  data-sub-account="${escapeHtml(fp.subAccountKey)}"
                  value="${fp.monthlyHkd}"
                />
              </label>
            </div>
            <div class="contrib-mandate-list">
              ${fp.mandate.map((m) => `
                <div class="contrib-mandate-row">
                  <div>
                    <strong>${escapeHtml(m.fund.fundName)} (${escapeHtml(m.fund.fundCode)})</strong>
                    <span class="muted small">・${escapeHtml(m.labelZh)}｜FER ${m.fund.ferPct.toFixed(2)}%</span>
                  </div>
                  <div class="mono">
                    <strong class="empf-pct-cell">${m.intPct}%</strong>
                    <span class="muted small"> (${formatHKD((fp.monthlyHkd * m.intPct) / 100)}/月)</span>
                  </div>
                </div>
              `).join('')}
            </div>
            <div class="contrib-foot muted small mono">
              eMPF「未來供款投資指示」整數合計：${mandateSum}%・新資金直接按比例買入，零 T+2 轉換空窗期
            </div>
          </div>
        `;
      }).join('');

  const compRowsHtml = reb.comparison
    .filter((r) => r.actualPct > 0.05 || r.targetPct > 0.05 || r.afterPct > 0.05)
    .map((r) => `
      <tr>
        <td><span class="legend-dot" style="background:${r.color}"></span><strong>${escapeHtml(r.labelZh)}</strong></td>
        <td class="num mono">${r.targetPct.toFixed(1)}%</td>
        <td class="num mono">${r.actualPct.toFixed(1)}%</td>
        <td class="num mono ${r.breached ? 'text-danger' : 'text-muted'}">${formatPct(r.driftPct, 1, true)}</td>
        <td class="num mono strong">${r.afterPct.toFixed(1)}%</td>
        <td class="num mono ${r.afterBreached ? 'text-warning strong' : 'text-success strong'}">${formatPct(r.afterDriftPct, 1, true)}</td>
        <td class="center">
          ${r.afterBreached ? '<span class="pill pill-warning">殘餘偏離</span>' : '<span class="pill pill-ok">達標</span>'}
        </td>
      </tr>
    `).join('');

  const residualHtml = reb.residualNotes.length > 0
    ? `
      <div class="callout callout-info">
        <strong>💡 子賬戶結構性備註：</strong>
        <ul>${reb.residualNotes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul>
      </div>
    `
    : '';

  return `
    <section class="tab-section">
      <div class="two-col-grid asymmetric-grid">
        <article class="card">
          <div class="card-head">
            <div>
              <h2>標準化月度檢討清單 (Monthly Review Mode)</h2>
              <p class="muted small">每月底執行一次紀律檢討（搭配單筆最低額 HK$3,000 門檻，自動過濾無謂微調並緊貼目標配置）</p>
            </div>
            <span class="pill ${progressPct === 100 ? 'pill-ok' : 'pill-info'} mono">${doneCount}/${REVIEW_STEPS.length} (${progressPct}%)</span>
          </div>

          <div class="progress-bar-wrap">
            <div class="progress-bar-fill" style="width:${progressPct}%"></div>
          </div>

          <div class="review-dates-row">
            <label class="form-field compact">
              <span>上次完成月度檢討日期</span>
              <input type="date" id="qrLastDate" class="input-text mono" value="${escapeHtml(qr.lastReviewDate || '')}" />
            </label>
            <label class="form-field compact">
              <span>下次預定月度檢討日期</span>
              <input type="date" id="qrNextDate" class="input-text mono" value="${escapeHtml(qr.nextReviewDate || '')}" />
            </label>
            <div class="review-btn-wrap">
              <button type="button" class="btn btn-secondary btn-sm" data-action="complete-monthly-review">✓ 標記本月檢討完成 (+1個月)</button>
            </div>
          </div>

          <div class="checklist">
            ${REVIEW_STEPS.map((step) => `
              <label class="check-item ${checklist[step.key] ? 'done' : ''}">
                <input type="checkbox" class="qr-check" data-step-key="${step.key}" ${checklist[step.key] ? 'checked' : ''} />
                <span>${escapeHtml(step.label)}</span>
              </label>
            `).join('')}
          </div>

          <label class="form-field compact" style="margin-top:12px;">
            <span>月度檢討備忘錄</span>
            <textarea id="qrNotes" class="input-textarea" rows="2" placeholder="記錄本月資產配置調整理據、新供款核對或 ECA 觀察...">${escapeHtml(qr.notes || '')}</textarea>
          </label>
        </article>

        <article class="card">
          <div class="card-head">
            <div>
              <h2>目標配置與偏離門檻設定</h2>
              <p class="muted small">調整跨受託人目標佔比，總和須等於 100%</p>
            </div>
            <span class="pill ${sumOk ? 'pill-ok' : 'pill-danger'} mono">總和：${reb.targetSum.toFixed(1)}%</span>
          </div>

          <div class="preset-row">
            ${Object.entries(TARGET_PRESETS).map(([pid, p]) => `
              <button type="button" class="btn-chip" data-action="apply-target-preset" data-preset="${pid}">${escapeHtml(p.labelZh)}</button>
            `).join('')}
          </div>

          <div class="target-list">
            ${primaryKeys.map(renderTargetRow).join('')}
            <details class="extra-factors">
              <summary class="muted small">進階設定：歐洲股票 (EU_EQ) 與 新興市場股票 (EM_EQ) 目標佔比</summary>
              <div style="margin-top:8px;">
                ${extraKeys.map(renderTargetRow).join('')}
              </div>
            </details>
          </div>

          <div class="rebalance-params-grid">
            <label class="form-field compact">
              <span>偏離觸發門檻 (±%)</span>
              <input type="number" id="rebThresholdInput" step="0.5" min="1" max="20" class="input-text mono" value="${escapeHtml(state.rebalanceConfig?.driftThresholdPct ?? 5)}" />
            </label>
            <label class="form-field compact">
              <span>最低單筆轉換額 (HK$)</span>
              <input type="number" id="rebMinSwitchInput" step="500" min="500" class="input-text mono" value="${escapeHtml(state.rebalanceConfig?.minSwitchHkd ?? 3000)}" />
            </label>
            <label class="checkbox-inline">
              <input type="checkbox" id="rebOnlyBreached" ${state.rebalanceConfig?.onlyBreachedCategories ? 'checked' : ''} />
              <span>僅針對超標類別轉換</span>
            </label>
          </div>
        </article>
      </div>

      <article class="card">
        <div class="card-head wrap-head">
          <div>
            <h2>受託人子賬戶內部再平衡 (Strict Sub-Account Silos・eMPF 整數 % 輸出)</h2>
            <p class="muted small">嚴格按「受託人 + 賬戶類別」（供款／個人／TVC）獨立計算，絕不跨子賬戶調撥，並輸出可直接輸入 eMPF 之整數 100% 目標比例</p>
          </div>
          <div class="btn-group">
            <button type="button" class="btn btn-primary btn-sm" data-action="copy-switch-plan" ${reb.switches.length === 0 ? 'disabled' : ''}>📋 複製 eMPF 執行清單</button>
          </div>
        </div>

        ${!sumOk
          ? `<div class="callout callout-danger">⚠️ 目標配置總和目前為 <strong>${reb.targetSum.toFixed(1)}%</strong>，請先調整至正好 <strong>100%</strong> 以產生子賬戶轉換指示。</div>`
          : `
            <div class="rebalance-kpi-strip">
              <div class="mini-kpi">
                <span class="muted small">獨立子賬戶數</span>
                <strong class="mono">${reb.subAccountPlans.length} 個子賬戶</strong>
              </div>
              <div class="mini-kpi">
                <span class="muted small">本月建議內部轉換</span>
                <strong class="mono">${reb.switches.length} 筆・${formatHKD(reb.totalSwitchVolumeHkd)}</strong>
              </div>
              <div class="mini-kpi">
                <span class="muted small">總絕對偏離度改善</span>
                <strong class="mono text-success">${reb.beforeL1DriftPct.toFixed(1)}% → ${reb.afterL1DriftPct.toFixed(1)}%</strong>
              </div>
              <div class="mini-kpi">
                <span class="muted small">跨受託人／跨子賬戶轉移</span>
                <strong class="mono">HK$0（零 ECA 等待）</strong>
              </div>
            </div>

            <div class="trustee-switch-grid">
              ${subAccountCardsHtml}
            </div>

            ${residualHtml}

            <h3 class="sub-heading">轉換前 vs 轉換後跨受託人透視配置預測</h3>
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>資產類別</th>
                    <th class="num">目標佔比</th>
                    <th class="num">調整前佔比</th>
                    <th class="num">調整前偏離</th>
                    <th class="num">調整後預計</th>
                    <th class="num">調整後偏離</th>
                    <th class="center">結果</th>
                  </tr>
                </thead>
                <tbody>${compRowsHtml}</tbody>
              </table>
            </div>
          `}
      </article>

      <article class="card">
        <div class="card-head">
          <div>
            <h2>未來每月新供款投資指示 (Future Contribution Redirection)</h2>
            <p class="muted small">針對供款賬戶及 TVC 每月新資金自動導向低配類別，無須賣出舊基金即可平滑修補殘餘偏離（零 T+2 空窗期）</p>
          </div>
          <span class="pill pill-ok">零轉換空窗期</span>
        </div>
        <div class="contrib-grid">
          ${futureContribHtml}
        </div>
      </article>

      ${renderMonthlyBacktestPanel(monthlyBacktestData, mbtMode)}
    </section>
  `;
}

function renderMonthlyBacktestPanel(mbtData, mbtMode) {
  if (!mbtData) {
    return `
      <article class="card">
        <div class="card-head">
          <div>
            <h2>📊 過往 2 年每月再平衡表現與準繩度回測</h2>
            <p class="muted small">尚未載入 <code>data/monthly_rebalance_backtest_2y.json</code>，請執行 <code>python3 scripts/backtest_monthly_rebalance.py</code> 生成。</p>
          </div>
        </div>
      </article>
    `;
  }

  const s = mbtData.modes[mbtMode] || mbtData.modes['T+2'];
  const q2 = mbtData.benchmarks.quarterlyT2;
  const bh = mbtData.benchmarks.noRebalance;
  const ideal = mbtData.benchmarks.idealTarget;
  const diffVsIdeal = s.cumReturnPct - ideal.cumReturnPct;
  const teImprove = bh.trackingErrorVsIdealPct - s.trackingErrorVsIdealPct;
  const activeMonths = (mbtData.monthlyRecords || []).filter((r) => r.switchesT2 > 0).length;

  const mRowsHtml = [...(mbtData.monthlyRecords || [])].reverse().map((r) => {
    const mRet = mbtMode === 'T+1' ? r.nextMoRetT1Pct : r.nextMoRetT2Pct;
    const vsBh = mbtMode === 'T+1' ? r.rebalVsNoRebalT1Pct : r.rebalVsNoRebalT2Pct;
    const vsId = mbtMode === 'T+1' ? r.trackingDiffVsIdealT1Pct : r.trackingDiffVsIdealT2Pct;
    const execDt = mbtMode === 'T+1' ? r.t1ExecDate : r.t2ExecDate;
    return `
      <tr>
        <td class="mono strong">${escapeHtml(r.monthLabel)}</td>
        <td class="mono small">${escapeHtml(r.reviewDate)} <span class="muted">→ ${escapeHtml(execDt)}</span></td>
        <td class="num mono">
          <span class="muted">${r.preL1DriftT2Pct.toFixed(1)}%</span> → <strong class="text-success">${r.postL1DriftT2Pct.toFixed(1)}%</strong>
          <small class="muted">(未調 ${r.noRebalL1DriftPct.toFixed(1)}%)</small>
        </td>
        <td class="num mono">${r.switchesT2 > 0 ? `${r.switchesT2} 筆 <small class="muted">(${formatHKD(r.switchVolumeT2Hkd)})</small>` : '<span class="muted">0 筆 (免調)</span>'}</td>
        <td class="num mono strong ${mRet >= 0 ? 'text-success' : 'text-danger'}">${formatPct(mRet, 2, true)}</td>
        <td class="num mono muted">${formatPct(r.nextMoRetQuarterlyT2Pct, 2, true)}</td>
        <td class="num mono muted">${formatPct(r.nextMoRetNoRebalPct, 2, true)}</td>
        <td class="num mono ${vsBh >= 0 ? 'text-success strong' : 'text-danger'}">${formatPct(vsBh, 2, true)}</td>
        <td class="num mono ${Math.abs(vsId) <= 0.4 ? 'text-success' : 'text-muted'}">${formatPct(vsId, 2, true)}</td>
      </tr>
    `;
  }).join('');

  return `
    <article class="card asof-card">
      <div class="card-head wrap-head">
        <div>
          <h2>📊 過往 2 年「每月子賬戶內部再平衡」表現與準繩度回測 (${escapeHtml(mbtData.windowStart)} → ${escapeHtml(mbtData.windowEnd)}・共 ${mbtData.monthsEvaluated} 個月)</h2>
          <p class="muted small">
            數據來源：${escapeHtml(mbtData.dataSource)}｜
            相同起始組合（${formatHKD(s.initialValueHkd)}・AIA TVC 核心累積基金鎖定・單筆最低額 HK$3,000・零跨受託人轉移），同步並列對比「每季再平衡 T+2」與「不再平衡」
          </p>
        </div>
        <div class="segmented-control">
          <button type="button" class="seg-btn ${mbtMode === 'T+1' ? 'active' : ''}" data-action="set-qbt-mode" data-mode="T+1">T+1 未知價（0日空窗）</button>
          <button type="button" class="seg-btn ${mbtMode === 'T+2' ? 'active' : ''}" data-action="set-qbt-mode" data-mode="T+2">T+2 未知價（1日 CASH_GAP）</button>
        </div>
      </div>

      <div class="bt-kpi-grid">
        <div class="mini-kpi">
          <span class="muted small">2 年累計回報 (每月 ${escapeHtml(mbtMode)})</span>
          <strong class="mono bt-kpi-big ${s.cumReturnPct >= 0 ? 'text-success' : 'text-danger'}">${formatPct(s.cumReturnPct, 2, true)}</strong>
          <span class="small muted mono">期末 ${formatHKD(s.finalValueHkd)}｜對比不再平衡 <strong class="${s.excessVsNoRebalPct >= 0 ? 'text-success' : 'text-danger'}">${formatPct(s.excessVsNoRebalPct, 2, true)}</strong></span>
        </div>

        <div class="mini-kpi">
          <span class="muted small">對比每季再平衡 (T+2: ${formatPct(q2.cumReturnPct, 2, true)})</span>
          <strong class="mono bt-kpi-big ${s.vsQuarterlyT2Pct >= 0 ? 'text-success' : 'text-warning'}">${formatPct(s.vsQuarterlyT2Pct, 2, true)}</strong>
          <span class="small muted mono">平均偏離 ${s.meanL1DriftPct.toFixed(1)}% vs 每季 ${q2.meanL1DriftPct.toFixed(1)}%</span>
        </div>

        <div class="mini-kpi">
          <span class="muted small">平均配置總偏離 / 理想追蹤誤差</span>
          <strong class="mono bt-kpi-big text-success">${s.meanL1DriftPct.toFixed(1)}% / TE ${s.trackingErrorVsIdealPct.toFixed(2)}%</strong>
          <span class="small muted mono">偏離壓縮 -${s.driftReductionPct.toFixed(1)}%｜TE 改善 -${Math.abs(teImprove).toFixed(2)}% (理想差 ${formatPct(diffVsIdeal, 2, true)})</span>
        </div>

        <div class="mini-kpi">
          <span class="muted small">最大回撤 MaxDD / 夏普比率</span>
          <strong class="mono bt-kpi-big">${s.maxDrawdownPct.toFixed(2)}% / ${s.sharpeRatio.toFixed(2)}</strong>
          <span class="small muted mono">每季 ${q2.maxDrawdownPct.toFixed(2)}% / ${q2.sharpeRatio.toFixed(2)}｜不再平衡 ${bh.maxDrawdownPct.toFixed(2)}% / ${bh.sharpeRatio.toFixed(2)}</span>
        </div>

        <div class="mini-kpi">
          <span class="muted small">每月轉換與 T+1→T+2 空窗損耗</span>
          <strong class="mono bt-kpi-big">${s.totalSwitches} 筆 / ${mbtData.t1ToT2LagDragPct >= 0 ? '-' : '+'}${Math.abs(mbtData.t1ToT2LagDragPct).toFixed(2)}%</strong>
          <span class="small muted mono">${activeMonths}/${mbtData.monthsEvaluated} 個月有轉換｜年化換手率 ${s.annTurnoverPct.toFixed(1)}%</span>
        </div>
      </div>

      <div class="two-col-grid" style="margin-top:14px;">
        <div class="bt-panel">
          <h3 class="sub-heading" style="margin-top:0;">2 年累計回報走勢（每月 vs 每季 vs 不再平衡 vs 理想目標）</h3>
          ${renderMonthlyBacktestNavChart(mbtData, mbtMode)}
        </div>
        <div class="bt-panel">
          <h3 class="sub-heading" style="margin-top:0;">2 年每日配置總偏離度 (L1 Drift %) 收斂對照</h3>
          ${renderMonthlyDriftChart(mbtData)}
        </div>
      </div>

      <details class="extra-factors" open style="margin-top:14px;">
        <summary class="strong small" style="cursor:pointer;">24 個月逐月再平衡表現與準繩度審計表（${escapeHtml(mbtMode)} 未知價結算，由最新月份起排列）</summary>
        <div class="table-wrap" style="margin-top:10px;">
          <table class="data-table compact-table">
            <thead>
              <tr>
                <th>月份</th>
                <th>檢討日 → 未知價日</th>
                <th class="num">轉換前 → 後總偏離度</th>
                <th class="num">子賬戶轉換</th>
                <th class="num">每月再平衡</th>
                <th class="num">每季對照</th>
                <th class="num">不再平衡</th>
                <th class="num">跑贏不再平衡</th>
                <th class="num">對比理想差額</th>
              </tr>
            </thead>
            <tbody>${mRowsHtml}</tbody>
          </table>
        </div>
      </details>
    </article>
  `;
}

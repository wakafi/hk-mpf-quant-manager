/**
 * Tab 1: Cross-Trustee Dashboard & Look-Through Analytics (總覽與透視)
 */
import { escapeHtml, formatHKD, formatPct, formatSignedHKD } from '../constants.js';
import { computePortfolioAnalytics } from '../engines/lookthrough.js';
import { renderDriftBarChart, renderLookthroughDoughnut } from '../charts.js';

export function renderDashboardTab(state, universe) {
  const data = computePortfolioAnalytics(state, universe);
  const thresholdPct = Number(state.rebalanceConfig?.driftThresholdPct ?? 5.0);

  const pnlClass = data.estimatedDailyPnlHkd > 0
    ? 'text-success'
    : data.estimatedDailyPnlHkd < 0
      ? 'text-danger'
      : 'text-muted';

  const reviewUrgency = data.daysToNextReview <= 7
    ? 'pill-warning'
    : data.daysToNextReview <= 0
      ? 'pill-danger'
      : 'pill-ok';

  const reviewLabel = data.daysToNextReview > 0
    ? `${data.daysToNextReview} 天`
    : data.daysToNextReview === 0
      ? '今日到期'
      : `已逾期 ${Math.abs(data.daysToNextReview)} 天`;

  const trusteeCardsHtml = data.byTrustee.map((t) => {
    const acctPills = t.accountTypes.map((at) => {
      const map = { Contribution: '供款賬戶', Personal: '個人賬戶', TVC: 'TVC' };
      return `<span class="tag-chip">${escapeHtml(map[at] || at)}</span>`;
    }).join('');
    return `
      <div class="trustee-card">
        <div class="trustee-card-head">
          <div>
            <div class="trustee-title">
              <span class="trustee-dot" style="background:${t.meta.color}"></span>
              <strong>${escapeHtml(t.meta.nameZh)}</strong>
            </div>
            <div class="muted small">${escapeHtml(t.meta.schemeZh || '')}</div>
          </div>
          <span class="pill pill-neutral mono">${t.sharePct.toFixed(1)}%</span>
        </div>
        <div class="trustee-val mono">${formatHKD(t.totalValueHkd)}</div>
        <div class="trustee-stats">
          <div>
            <span class="muted small">加權 FER</span>
            <div class="mono strong">${t.weightedFerPct.toFixed(2)}%</div>
          </div>
          <div>
            <span class="muted small">估算年費</span>
            <div class="mono">${formatHKD(t.annualFeeHkd)}/年</div>
          </div>
          <div>
            <span class="muted small">持倉數</span>
            <div class="mono">${t.holdingsCount} 隻</div>
          </div>
        </div>
        <div class="trustee-foot">
          <div class="chip-row">${acctPills || '<span class="muted small">無持倉</span>'}</div>
          <button class="btn-link" data-action="jump-holdings" data-trustee="${escapeHtml(t.trustee)}">管理持倉 →</button>
        </div>
      </div>
    `;
  }).join('');

  const matrixRowsHtml = data.lookthrough.map((row) => {
    const driftClass = row.breached
      ? (row.driftPct > 0 ? 'text-danger strong' : 'text-warning strong')
      : 'text-muted';
    const badge = row.breached
      ? (row.driftPct > 0
          ? `<span class="pill pill-danger">超重超標</span>`
          : `<span class="pill pill-warning">低配超標</span>`)
      : `<span class="pill pill-ok">正常範圍</span>`;

    return `
      <tr>
        <td>
          <span class="legend-dot" style="background:${row.color}"></span>
          <strong>${escapeHtml(row.labelZh)}</strong>
        </td>
        <td class="mono muted">${escapeHtml(row.etf)}</td>
        <td class="num mono">${formatHKD(row.valueHkd)}</td>
        <td class="num mono strong">${row.actualPct.toFixed(2)}%</td>
        <td class="num mono">${row.targetPct.toFixed(1)}%</td>
        <td class="num mono ${driftClass}">${formatPct(row.driftPct, 2, true)}</td>
        <td class="center">${badge}</td>
      </tr>
    `;
  }).join('');

  return `
    <section class="tab-section">
      <div class="kpi-grid">
        <article class="kpi-card">
          <div class="kpi-label">強積金總資產淨值 (跨受託人)</div>
          <div class="kpi-value mono">${formatHKD(data.totalValueHkd)}</div>
          <div class="kpi-sub muted">橫跨 ${data.byTrustee.filter((t) => t.holdingsCount > 0).length} 間活躍受託人・共 ${data.enrichedHoldings.length} 項持倉</div>
        </article>

        <article class="kpi-card">
          <div class="kpi-label">加權平均基金開支比率 (FER)</div>
          <div class="kpi-value mono">${data.weightedFerPct.toFixed(2)}%</div>
          <div class="kpi-sub muted">估算年度費用拖累：約 <strong class="mono">${formatHKD(data.annualFeeHkd)}</strong>／年</div>
        </article>

        <article class="kpi-card">
          <div class="kpi-label">下次月度檢討倒數</div>
          <div class="kpi-value-row">
            <span class="kpi-value mono">${escapeHtml(reviewLabel)}</span>
            <span class="pill ${reviewUrgency}">下次：${escapeHtml(data.nextReviewDate)}</span>
          </div>
          <div class="kpi-sub muted">
            偏離門檻 ±${thresholdPct.toFixed(1)}%：目前有
            <strong class="${data.breachedCount > 0 ? 'text-danger' : 'text-success'}">${data.breachedCount} 個類別</strong>超標
          </div>
        </article>

        <article class="kpi-card">
          <div class="kpi-label">估算單日盈虧 (ETF 代理推算)</div>
          <div class="kpi-value mono ${pnlClass}">${formatSignedHKD(data.estimatedDailyPnlHkd)}</div>
          <div class="kpi-sub">
            <span class="mono ${pnlClass}">${formatPct(data.estimatedDailyPnlPct, 2, true)}</span>
            <span class="muted">・按 8 因子透視權重估算</span>
            <button class="btn-link-inline" data-action="switch-tab" data-tab="rapid">市況模擬 →</button>
          </div>
        </article>
      </div>

      <div class="two-col-grid">
        <article class="card">
          <div class="card-head">
            <div>
              <h2>跨受託人透視資產配置 (Look-Through)</h2>
              <p class="muted small">合併友邦、滙豐、中銀保誠之同類底層資產（含核心累積基金及區域基金拆解）</p>
            </div>
            <span class="pill pill-info">8 大標準因子</span>
          </div>
          ${renderLookthroughDoughnut(data.lookthrough, data.totalValueHkd)}
        </article>

        <article class="card">
          <div class="card-head">
            <div>
              <h2>實際配置 vs 目標偏離度分析</h2>
              <p class="muted small">紅／橙色條代表偏離幅度已達或超過 ±${thresholdPct.toFixed(1)}% 再平衡門檻</p>
            </div>
            <button class="btn btn-primary btn-sm" data-action="switch-tab" data-tab="rebalance">前往受託人內部再平衡 →</button>
          </div>
          ${renderDriftBarChart(data.lookthrough, thresholdPct)}
        </article>
      </div>

      <div class="section-header-row">
        <div>
          <h2>活躍受託人賬戶分佈 (即時轉換池)</h2>
          <p class="muted small">所有數據 100% 本機計算・受託人內部可於 16:00 HKT 前即時提交轉換指示</p>
        </div>
      </div>
      <div class="three-col-grid">
        ${trusteeCardsHtml}
      </div>

      <article class="card">
        <div class="card-head">
          <div>
            <h2>跨受託人底層資產透視明細表</h2>
            <p class="muted small">依據各基金最新季報底層地區／資產權重計算真實敞口</p>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>資產／市場類別</th>
                <th>基準 ETF</th>
                <th class="num">透視市值 (HK$)</th>
                <th class="num">實際佔比</th>
                <th class="num">目標佔比</th>
                <th class="num">偏離度</th>
                <th class="center">門檻狀態</th>
              </tr>
            </thead>
            <tbody>
              ${matrixRowsHtml}
            </tbody>
          </table>
        </div>
      </article>
    </section>
  `;
}

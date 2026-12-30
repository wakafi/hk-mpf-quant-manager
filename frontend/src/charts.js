/**
 * Self-contained, crisp SVG data visualization components for Local-First Offline PWA.
 * Zero CDN dependency, responsive, with rich Traditional Chinese hover tooltips.
 */
import { escapeHtml, formatHKD, formatPct, formatSignedHKD } from './constants.js';

/**
 * Render an interactive Look-Through Doughnut Chart with center KPI and side legend.
 */
export function renderLookthroughDoughnut(rows, totalValueHkd) {
  const activeRows = rows.filter((r) => r.valueHkd > 0.01);
  if (activeRows.length === 0 || totalValueHkd <= 0) {
    return `<div class="chart-empty">暫無持倉數據，請於「持倉管理」新增強積金基金。</div>`;
  }

  const size = 230;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 84;
  const strokeWidth = 28;
  const circumference = 2 * Math.PI * radius;

  let cumulativePct = 0;
  const segments = activeRows.map((row) => {
    const pct = row.actualPct / 100;
    const dashLen = pct * circumference;
    const dashOffset = -cumulativePct * circumference;
    cumulativePct += pct;
    const tip = `${row.labelZh} (${row.etf})：${formatHKD(row.valueHkd)} (${row.actualPct.toFixed(1)}%)｜目標 ${row.targetPct.toFixed(1)}%`;
    return `
      <circle
        class="donut-seg"
        cx="${cx}" cy="${cy}" r="${radius}"
        fill="transparent"
        stroke="${row.color}"
        stroke-width="${strokeWidth}"
        stroke-dasharray="${dashLen.toFixed(2)} ${circumference.toFixed(2)}"
        stroke-dashoffset="${dashOffset.toFixed(2)}"
        transform="rotate(-90 ${cx} ${cy})"
        data-tooltip="${escapeHtml(tip)}"
      >
        <title>${escapeHtml(tip)}</title>
      </circle>
    `;
  }).join('');

  const legendItems = activeRows
    .sort((a, b) => b.actualPct - a.actualPct)
    .map((row) => `
      <div class="legend-row">
        <span class="legend-dot" style="background:${row.color}"></span>
        <span class="legend-label">${escapeHtml(row.shortZh)} <small class="muted">${escapeHtml(row.etf)}</small></span>
        <span class="legend-val mono">${row.actualPct.toFixed(1)}%</span>
        <span class="legend-hkd mono muted">${formatHKD(row.valueHkd)}</span>
      </div>
    `).join('');

  return `
    <div class="donut-layout">
      <div class="donut-svg-wrap">
        <svg viewBox="0 0 ${size} ${size}" class="donut-svg" role="img" aria-label="跨受託人透視資產配置圖">
          <circle cx="${cx}" cy="${cy}" r="${radius}" fill="transparent" stroke="var(--border-subtle)" stroke-width="${strokeWidth}"/>
          ${segments}
          <text x="${cx}" y="${cy - 8}" text-anchor="middle" class="donut-center-label">透視總資產</text>
          <text x="${cx}" y="${cy + 16}" text-anchor="middle" class="donut-center-val mono">${escapeHtml(formatHKD(totalValueHkd))}</text>
        </svg>
      </div>
      <div class="donut-legend">${legendItems}</div>
    </div>
  `;
}

/**
 * Render an interactive Actual vs Target Drift Bar Chart with ±Threshold warning markers.
 */
export function renderDriftBarChart(rows, thresholdPct = 5.0) {
  const visibleRows = rows.filter((r) => r.actualPct > 0.05 || r.targetPct > 0.05);
  if (visibleRows.length === 0) {
    return `<div class="chart-empty">未設定資產配置目標。</div>`;
  }

  const maxAbsDrift = Math.max(thresholdPct * 1.6, ...visibleRows.map((r) => Math.abs(r.driftPct)), 10);
  const scaleMax = Math.ceil(maxAbsDrift / 5) * 5;
  const thresholdPosPct = (thresholdPct / scaleMax) * 50;

  const barsHtml = visibleRows.map((row) => {
    const clamped = Math.max(-scaleMax, Math.min(scaleMax, row.driftPct));
    const widthPct = (Math.abs(clamped) / scaleMax) * 50;
    const isPos = clamped >= 0;
    const leftPct = isPos ? 50 : 50 - widthPct;
    const barClass = row.breached
      ? (isPos ? 'drift-bar-over' : 'drift-bar-under')
      : 'drift-bar-ok';
    const statusBadge = row.breached
      ? `<span class="pill pill-danger">超標</span>`
      : `<span class="pill pill-ok">正常</span>`;

    return `
      <div class="drift-row">
        <div class="drift-meta">
          <span class="drift-name">
            <span class="legend-dot" style="background:${row.color}"></span>
            ${escapeHtml(row.shortZh)}
          </span>
          <span class="drift-nums mono">
            實際 ${row.actualPct.toFixed(1)}% / 目標 ${row.targetPct.toFixed(1)}%
          </span>
        </div>
        <div class="drift-track-wrap">
          <div class="drift-track">
            <div class="drift-zero-line"></div>
            <div class="drift-thresh-line" style="left:${(50 - thresholdPosPct).toFixed(2)}%" title="-${thresholdPct}% 偏離門檻"></div>
            <div class="drift-thresh-line" style="left:${(50 + thresholdPosPct).toFixed(2)}%" title="+${thresholdPct}% 偏離門檻"></div>
            <div class="drift-fill ${barClass}" style="left:${leftPct.toFixed(2)}%; width:${Math.max(widthPct, 0.8).toFixed(2)}%"
                 title="${escapeHtml(row.labelZh)} 偏離：${formatPct(row.driftPct, 2, true)}"></div>
          </div>
          <div class="drift-val-col">
            <span class="mono ${row.breached ? (isPos ? 'text-danger' : 'text-warning') : 'text-muted'}">${formatPct(row.driftPct, 1, true)}</span>
            ${statusBadge}
          </div>
        </div>
      </div>
    `;
  }).join('');

  return `
    <div class="drift-chart">
      <div class="drift-axis-legend muted">
        <span>← 低配 (-${scaleMax}%)</span>
        <span>偏離門檻：±${thresholdPct.toFixed(1)}%</span>
        <span>超重 (+${scaleMax}%) →</span>
      </div>
      ${barsHtml}
    </div>
  `;
}

/**
 * Render Trustee Market Shock Impact Horizontal Bar Chart.
 */
export function renderShockImpactBars(trusteeImpacts) {
  const maxAbs = Math.max(5000, ...trusteeImpacts.map((t) => Math.abs(t.impactHkd)));
  return `
    <div class="shock-bars">
      ${trusteeImpacts.map((t) => {
        const pctWidth = Math.min(100, (Math.abs(t.impactHkd) / maxAbs) * 100);
        const cls = t.impactHkd > 0 ? 'pos' : t.impactHkd < 0 ? 'neg' : 'flat';
        return `
          <div class="shock-bar-item">
            <div class="shock-bar-head">
              <span class="trustee-pill" style="background:${t.meta.badgeBg};color:${t.meta.badgeText}">${escapeHtml(t.meta.nameZh)}</span>
              <span class="mono ${cls === 'pos' ? 'text-success' : cls === 'neg' ? 'text-danger' : 'text-muted'}">
                ${formatSignedHKD(t.impactHkd)} (${formatPct(t.impactPct, 2, true)})
              </span>
            </div>
            <div class="shock-progress-bg">
              <div class="shock-progress-fill ${cls}" style="width:${pctWidth.toFixed(1)}%"></div>
            </div>
            <div class="shock-bar-foot muted mono">
              現值 ${formatHKD(t.currentValueHkd)} → 模擬後 ${formatHKD(t.projectedValueHkd)}
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

/**
 * Render stacked mini-bar for a fund's 8-factor look-through weights.
 */
export function renderAllocationMiniBar(breakdown) {
  const segments = breakdown
    .map((b) => `
      <span
        class="alloc-seg"
        style="width:${(b.weight * 100).toFixed(1)}%;background:${b.color}"
        title="${escapeHtml(b.shortZh)} (${escapeHtml(b.etf)}): ${(b.weight * 100).toFixed(0)}%"
      ></span>
    `).join('');
  return `<div class="alloc-minibar">${segments}</div>`;
}

/**
 * Render 2-Year Scoring Engine Cumulative NAV Growth Curve (SVG, Offline-Ready).
 */
export function renderBacktestNavChart(backtestData, selectedMode = 'T+2') {
  if (!backtestData?.curves?.dates?.length) {
    return `<div class="chart-empty">尚未載入 2 年回測曲線數據。</div>`;
  }
  const { dates, strategyT1, strategyT2, universeEqualWeight, disCore } = backtestData.curves;
  const allVals = [...strategyT1, ...strategyT2, ...universeEqualWeight, ...disCore];
  const minVal = Math.floor((Math.min(...allVals) - 2) / 5) * 5;
  const maxVal = Math.ceil((Math.max(...allVals) + 2) / 5) * 5;
  const span = Math.max(10, maxVal - minVal);

  const w = 620;
  const h = 235;
  const padL = 46;
  const padR = 30;
  const padT = 16;
  const padB = 30;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const n = dates.length;

  const toX = (i) => padL + (i / Math.max(1, n - 1)) * innerW;
  const toY = (v) => padT + innerH - ((v - minVal) / span) * innerH;
  const toPoints = (arr) => arr.map((v, i) => `${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(' ');

  const ticks = [minVal, minVal + span * 0.33, minVal + span * 0.67, maxVal];
  const gridHtml = ticks.map((tv) => {
    const y = toY(tv).toFixed(1);
    const pct = tv - 100;
    return `
      <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border-subtle)" stroke-dasharray="3,3" />
      <text x="${padL - 6}" y="${Number(y) + 4}" text-anchor="end" class="svg-axis-txt mono">${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%</text>
    `;
  }).join('');

  const xLabelsIdx = [0, Math.floor(n * 0.33), Math.floor(n * 0.66), n - 1];
  const xLabelsHtml = xLabelsIdx.map((idx) => `
    <text x="${toX(idx).toFixed(1)}" y="${h - 8}" text-anchor="middle" class="svg-axis-txt mono">${escapeHtml(dates[idx].slice(0, 7))}</text>
  `).join('');

  const zeroY = toY(100).toFixed(1);
  const t1Width = selectedMode === 'T+1' ? 3 : 1.8;
  const t2Width = selectedMode === 'T+2' ? 3 : 1.8;
  const t1Op = selectedMode === 'T+1' ? 1 : 0.6;
  const t2Op = selectedMode === 'T+2' ? 1 : 0.6;

  const s1Final = strategyT1[n - 1] - 100;
  const s2Final = strategyT2[n - 1] - 100;
  const ewFinal = universeEqualWeight[n - 1] - 100;
  const disFinal = disCore[n - 1] - 100;

  return `
    <div class="bt-chart-wrap">
      <svg viewBox="0 0 ${w} ${h}" class="bt-svg" role="img" aria-label="過往2年評分引擎累計回報對照曲線">
        ${gridHtml}
        <line x1="${padL}" y1="${zeroY}" x2="${w - padR}" y2="${zeroY}" stroke="var(--border-strong)" stroke-width="1" />
        <polyline fill="none" stroke="#64748b" stroke-width="1.6" stroke-dasharray="5,4" points="${toPoints(disCore)}" />
        <polyline fill="none" stroke="#d97706" stroke-width="1.7" stroke-dasharray="3,3" points="${toPoints(universeEqualWeight)}" />
        <polyline fill="none" stroke="#2563eb" stroke-width="${t1Width}" opacity="${t1Op}" points="${toPoints(strategyT1)}" />
        <polyline fill="none" stroke="#059669" stroke-width="${t2Width}" opacity="${t2Op}" points="${toPoints(strategyT2)}" />
        ${xLabelsHtml}
      </svg>
      <div class="bt-legend mono small">
        <span><i class="bt-swatch" style="background:#2563eb"></i>評分引擎 T+1 (${s1Final >= 0 ? '+' : ''}${s1Final.toFixed(1)}%)</span>
        <span><i class="bt-swatch" style="background:#059669"></i>評分引擎 T+2 (${s2Final >= 0 ? '+' : ''}${s2Final.toFixed(1)}%)</span>
        <span><i class="bt-swatch dashed" style="border-color:#d97706"></i>全市場等權 (${ewFinal >= 0 ? '+' : ''}${ewFinal.toFixed(1)}%)</span>
        <span><i class="bt-swatch dashed" style="border-color:#64748b"></i>DIS 60/40 (${disFinal >= 0 ? '+' : ''}${disFinal.toFixed(1)}%)</span>
      </div>
    </div>
  `;
}

/**
 * Render Interactive 24-Month Spearman Rank IC Bar Chart (click any bar to jump As-Of Date replay).
 */
export function renderMonthlyIcChart(monthlyRecords, selectedMode = 'T+2', activeAsOfDate = 'LATEST') {
  if (!Array.isArray(monthlyRecords) || monthlyRecords.length === 0) {
    return `<div class="chart-empty">暫無月度 IC 數據。</div>`;
  }
  const icKey = selectedMode === 'T+1' ? 'rankIcT1' : 'rankIcT2';

  const barsHtml = monthlyRecords.map((rec) => {
    const ic = Number(rec[icKey]) || 0;
    const heightPct = Math.min(48, Math.abs(ic) * 48);
    const isPos = ic >= 0;
    const topPct = isPos ? (50 - heightPct) : 50;
    const isSelected = activeAsOfDate === rec.asOfDate;
    const tip = `${rec.asOfDate} (${selectedMode})｜Rank IC: ${ic >= 0 ? '+' : ''}${ic.toFixed(3)}｜Top-2 實得: ${selectedMode === 'T+1' ? rec.activeTop2PortT1Pct : rec.activeTop2PortT2Pct}%（點擊回放該日評分）`;
    return `
      <button
        type="button"
        class="ic-bar-col ${isSelected ? 'ic-selected' : ''}"
        data-action="select-as-of-date"
        data-date="${escapeHtml(rec.asOfDate)}"
        title="${escapeHtml(tip)}"
      >
        <div class="ic-bar-track">
          <div class="ic-bar-fill ${isPos ? 'pos' : 'neg'}" style="top:${topPct.toFixed(1)}%;height:${Math.max(2, heightPct).toFixed(1)}%"></div>
        </div>
        <span class="ic-bar-lbl mono">${escapeHtml(rec.asOfDate.slice(2, 7))}</span>
      </button>
    `;
  }).join('');

  return `
    <div class="ic-chart-wrap">
      <div class="ic-zero-hint muted small">
        <span>▲ 正 IC（評分與未來 1M 實得排名正相關）</span>
        <span>點擊任意月份柱體即切換 As-Of Date 回放</span>
      </div>
      <div class="ic-bars-grid">
        <div class="ic-zero-axis"></div>
        ${barsHtml}
      </div>
    </div>
  `;
}

/**
 * Render Tab 03: 2-Year Monthly Rebalancing Cumulative NAV Comparison Chart (SVG).
 * Compares Monthly T+2, Monthly T+1, Quarterly T+2 Reference, No Rebalance, and Ideal Monthly Target.
 */
export function renderMonthlyBacktestNavChart(mbtData, selectedMode = 'T+2') {
  if (!mbtData?.curves?.dates?.length) {
    return `<div class="chart-empty">尚未載入 2 年每月再平衡回測曲線。</div>`;
  }
  const { dates, rebalT1Index, rebalT2Index, quarterlyT2Index, noRebalIndex, idealTargetIndex } = mbtData.curves;
  const allVals = [...rebalT1Index, ...rebalT2Index, ...(quarterlyT2Index || []), ...noRebalIndex, ...idealTargetIndex];
  const minVal = Math.floor((Math.min(...allVals) - 2) / 5) * 5;
  const maxVal = Math.ceil((Math.max(...allVals) + 2) / 5) * 5;
  const span = Math.max(10, maxVal - minVal);

  const w = 620;
  const h = 230;
  const padL = 46;
  const padR = 30;
  const padT = 16;
  const padB = 30;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const n = dates.length;

  const toX = (i) => padL + (i / Math.max(1, n - 1)) * innerW;
  const toY = (v) => padT + innerH - ((v - minVal) / span) * innerH;
  const toPoints = (arr) => arr.map((v, i) => `${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(' ');

  const ticks = [minVal, minVal + span * 0.33, minVal + span * 0.67, maxVal];
  const gridHtml = ticks.map((tv) => {
    const y = toY(tv).toFixed(1);
    const pct = tv - 100;
    return `
      <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border-subtle)" stroke-dasharray="3,3" />
      <text x="${padL - 6}" y="${Number(y) + 4}" text-anchor="end" class="svg-axis-txt mono">${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%</text>
    `;
  }).join('');

  const xLabelsIdx = [0, Math.floor(n * 0.33), Math.floor(n * 0.66), n - 1];
  const xLabelsHtml = xLabelsIdx.map((idx) => `
    <text x="${toX(idx).toFixed(1)}" y="${h - 8}" text-anchor="middle" class="svg-axis-txt mono">${escapeHtml(dates[idx].slice(0, 7))}</text>
  `).join('');

  const zeroY = toY(100).toFixed(1);
  const t1Final = rebalT1Index[n - 1] - 100;
  const t2Final = rebalT2Index[n - 1] - 100;
  const q2Final = quarterlyT2Index ? quarterlyT2Index[n - 1] - 100 : null;
  const bhFinal = noRebalIndex[n - 1] - 100;
  const idFinal = idealTargetIndex[n - 1] - 100;

  return `
    <div class="bt-chart-wrap">
      <svg viewBox="0 0 ${w} ${h}" class="bt-svg" role="img" aria-label="過往2年每月再平衡累計回報對照曲線">
        ${gridHtml}
        <line x1="${padL}" y1="${zeroY}" x2="${w - padR}" y2="${zeroY}" stroke="var(--border-strong)" stroke-width="1" />
        <polyline fill="none" stroke="#64748b" stroke-width="1.5" stroke-dasharray="5,4" points="${toPoints(idealTargetIndex)}" />
        <polyline fill="none" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="3,3" points="${toPoints(noRebalIndex)}" />
        ${quarterlyT2Index ? `<polyline fill="none" stroke="#d97706" stroke-width="1.8" stroke-dasharray="6,3" points="${toPoints(quarterlyT2Index)}" />` : ''}
        <polyline fill="none" stroke="#2563eb" stroke-width="${selectedMode === 'T+1' ? 3 : 1.7}" opacity="${selectedMode === 'T+1' ? 1 : 0.55}" points="${toPoints(rebalT1Index)}" />
        <polyline fill="none" stroke="#059669" stroke-width="${selectedMode === 'T+2' ? 3 : 1.7}" opacity="${selectedMode === 'T+2' ? 1 : 0.55}" points="${toPoints(rebalT2Index)}" />
        ${xLabelsHtml}
      </svg>
      <div class="bt-legend mono small">
        <span><i class="bt-swatch" style="background:#059669"></i>每月再平衡 T+2 (${t2Final >= 0 ? '+' : ''}${t2Final.toFixed(1)}%)</span>
        <span><i class="bt-swatch" style="background:#2563eb"></i>每月再平衡 T+1 (${t1Final >= 0 ? '+' : ''}${t1Final.toFixed(1)}%)</span>
        ${q2Final !== null ? `<span><i class="bt-swatch dashed" style="border-color:#d97706"></i>每季對照 T+2 (${q2Final >= 0 ? '+' : ''}${q2Final.toFixed(1)}%)</span>` : ''}
        <span><i class="bt-swatch dashed" style="border-color:#dc2626"></i>不再平衡 (${bhFinal >= 0 ? '+' : ''}${bhFinal.toFixed(1)}%)</span>
        <span><i class="bt-swatch dashed" style="border-color:#64748b"></i>理想目標 (${idFinal >= 0 ? '+' : ''}${idFinal.toFixed(1)}%)</span>
      </div>
    </div>
  `;
}

/**
 * Render Tab 03: 2-Year Total L1 Allocation Drift (%) Comparison Chart (Monthly vs Quarterly vs No Rebalance).
 */
export function renderMonthlyDriftChart(mbtData) {
  if (!mbtData?.curves?.dates?.length) {
    return `<div class="chart-empty">尚未載入配置偏離度走勢。</div>`;
  }
  const { dates, rebalT2DriftPct, quarterlyT2DriftPct, noRebalDriftPct } = mbtData.curves;
  const maxVal = Math.ceil((Math.max(...rebalT2DriftPct, ...(quarterlyT2DriftPct || []), ...noRebalDriftPct, 20) + 4) / 10) * 10;

  const w = 620;
  const h = 230;
  const padL = 46;
  const padR = 30;
  const padT = 16;
  const padB = 30;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const n = dates.length;

  const toX = (i) => padL + (i / Math.max(1, n - 1)) * innerW;
  const toY = (v) => padT + innerH - (v / maxVal) * innerH;
  const toPoints = (arr) => arr.map((v, i) => `${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(' ');

  const ticks = [0, maxVal * 0.25, maxVal * 0.5, maxVal * 0.75, maxVal];
  const gridHtml = ticks.map((tv) => {
    const y = toY(tv).toFixed(1);
    return `
      <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border-subtle)" stroke-dasharray="3,3" />
      <text x="${padL - 6}" y="${Number(y) + 4}" text-anchor="end" class="svg-axis-txt mono">${tv.toFixed(0)}%</text>
    `;
  }).join('');

  const xLabelsIdx = [0, Math.floor(n * 0.33), Math.floor(n * 0.66), n - 1];
  const xLabelsHtml = xLabelsIdx.map((idx) => `
    <text x="${toX(idx).toFixed(1)}" y="${h - 8}" text-anchor="middle" class="svg-axis-txt mono">${escapeHtml(dates[idx].slice(0, 7))}</text>
  `).join('');

  const areaPts = `${toX(0).toFixed(1)},${toY(0).toFixed(1)} ${toPoints(rebalT2DriftPct)} ${toX(n - 1).toFixed(1)},${toY(0).toFixed(1)}`;
  const meanMo = mbtData.modes['T+2'].meanL1DriftPct;
  const meanQtr = mbtData.benchmarks.quarterlyT2?.meanL1DriftPct;
  const meanBh = mbtData.benchmarks.noRebalance.meanL1DriftPct;

  return `
    <div class="bt-chart-wrap">
      <svg viewBox="0 0 ${w} ${h}" class="bt-svg" role="img" aria-label="過往2年每月再平衡配置總偏離度比較圖">
        ${gridHtml}
        <polygon points="${areaPts}" fill="#059669" fill-opacity="0.14" />
        <polyline fill="none" stroke="#dc2626" stroke-width="1.9" stroke-dasharray="4,3" points="${toPoints(noRebalDriftPct)}" />
        ${quarterlyT2DriftPct ? `<polyline fill="none" stroke="#d97706" stroke-width="1.6" stroke-dasharray="5,3" points="${toPoints(quarterlyT2DriftPct)}" />` : ''}
        <polyline fill="none" stroke="#059669" stroke-width="2.5" points="${toPoints(rebalT2DriftPct)}" />
        ${xLabelsHtml}
      </svg>
      <div class="bt-legend mono small">
        <span><i class="bt-swatch" style="background:#059669"></i>每月再平衡平均偏離 (${meanMo.toFixed(1)}%)</span>
        ${meanQtr !== undefined ? `<span><i class="bt-swatch dashed" style="border-color:#d97706"></i>每季對照 (${meanQtr.toFixed(1)}%)</span>` : ''}
        <span><i class="bt-swatch dashed" style="border-color:#dc2626"></i>不再平衡 (${meanBh.toFixed(1)}%)</span>
      </div>
    </div>
  `;
}

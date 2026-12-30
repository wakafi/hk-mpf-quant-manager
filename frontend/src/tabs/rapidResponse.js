/**
 * Tab 4: Rapid Response Simulator & Action Playbooks (突發市況應變 — v2.1 支援美國長短期國債衝擊)
 */
import { FACTOR_MAP, MARKET_FACTORS, TRUSTEES, escapeHtml, formatHKD, formatPct, formatSignedHKD } from '../constants.js';
import {
  SHOCK_PRESETS,
  TREASURY_FACTORS,
  evaluatePlaybookTrigger,
  impliedYieldBpsFromPricePct,
  simulateMarketShock
} from '../engines/shock.js';
import { renderShockImpactBars } from '../charts.js';

const EQUITY_SHOCK_KEYS = ['US_EQ', 'HK_CN_EQ', 'JP_EQ', 'ASIA_EQ'];
const EXTRA_EQUITY_KEYS = ['EU_EQ', 'EM_EQ'];

function fmtBps(bps) {
  if (bps === 0) return '0 bps';
  return `${bps > 0 ? '+' : ''}${bps} bps`;
}

export function renderRapidResponseTab(state, universe, cutoffStatus) {
  const sim = simulateMarketShock(state, universe);
  const totalCls = sim.totalImpactHkd > 0 ? 'text-success' : sim.totalImpactHkd < 0 ? 'text-danger' : 'text-muted';
  const tc = sim.treasuryCurve;

  const renderEquitySlider = (key) => {
    const f = FACTOR_MAP[key];
    const val = Number(state.shockSliders?.[key] ?? 0);
    const valCls = val > 0 ? 'text-success' : val < 0 ? 'text-danger' : 'text-muted';
    return `
      <div class="shock-slider-row">
        <div class="shock-slider-head">
          <div title="${escapeHtml(f.etfDescZh || '')}">
            <span class="legend-dot" style="background:${f.color}"></span>
            <strong>${escapeHtml(f.labelZh)}</strong>
            <span class="mono small muted">(${escapeHtml(f.etf)}) ⓘ</span>
          </div>
          <span class="mono strong shock-val-badge ${valCls}" data-shock-readout="${key}">${formatPct(val, 1, true)}</span>
        </div>
        <input
          type="range"
          min="-15" max="15" step="0.5"
          class="range-slider shock-range"
          data-shock-key="${key}"
          value="${val}"
        />
        <div class="shock-scale muted small mono">
          <span>-15%</span><span>-5%</span><span>0%</span><span>+5%</span><span>+15%</span>
        </div>
      </div>
    `;
  };

  const renderTreasurySlider = (tKey) => {
    const tf = TREASURY_FACTORS[tKey];
    const val = Number(state.shockSliders?.[tKey] ?? 0);
    const bps = impliedYieldBpsFromPricePct(val, tf.durationYrs);
    const valCls = val > 0 ? 'text-success' : val < 0 ? 'text-danger' : 'text-muted';
    const bpsCls = bps > 0 ? 'text-danger' : bps < 0 ? 'text-success' : 'text-muted';
    return `
      <div class="shock-slider-row treasury-slider-row">
        <div class="shock-slider-head">
          <div title="${escapeHtml(tf.descZh)}">
            <span class="legend-dot" style="background:${tf.color}"></span>
            <strong>${escapeHtml(tf.labelZh)}</strong>
            <span class="mono small muted">(${escapeHtml(tf.etf)}) ⓘ</span>
          </div>
          <div class="treasury-readout-group">
            <span class="mono strong shock-val-badge ${valCls}">${formatPct(val, 2, true)}</span>
            <span class="tag-chip mono small ${bpsCls}" title="由 ETF 修正久期推算之對應國債孳息率變動">債息約 ${fmtBps(bps)}</span>
          </div>
        </div>
        <input
          type="range"
          min="${tf.min}" max="${tf.max}" step="${tf.step}"
          class="range-slider shock-range"
          data-shock-key="${tKey}"
          value="${val}"
        />
        <div class="shock-scale muted small mono">
          <span>${tf.min}% (債息急升)</span><span>0%</span><span>+${tf.max}% (債息急跌)</span>
        </div>
      </div>
    `;
  };

  const bondVal = Number(state.shockSliders?.BOND ?? 0);
  const bondCls = bondVal > 0 ? 'text-success' : bondVal < 0 ? 'text-danger' : 'text-muted';
  const bondFactor = FACTOR_MAP.BOND;

  const holdingImpactRows = [...sim.holdingImpacts]
    .sort((a, b) => Math.abs(b.impactHkd) - Math.abs(a.impactHkd))
    .map((h) => {
      const tMeta = TRUSTEES[h.trustee] || { shortZh: h.trustee, badgeBg: '#f1f5f9', badgeText: '#334155' };
      const cls = h.impactHkd > 0 ? 'text-success' : h.impactHkd < 0 ? 'text-danger' : 'text-muted';
      return `
        <tr>
          <td><span class="trustee-pill" style="background:${tMeta.badgeBg};color:${tMeta.badgeText}">${escapeHtml(tMeta.shortZh)}</span></td>
          <td><strong>${escapeHtml(h.fundName)}</strong></td>
          <td class="num mono">${formatHKD(h.valueHkd)}</td>
          <td class="num mono ${cls}">${formatPct(h.shockPct, 2, true)}</td>
          <td class="num mono strong ${cls}">${formatSignedHKD(h.impactHkd)}</td>
          <td class="num mono">${formatHKD(h.projectedValueHkd)}</td>
        </tr>
      `;
    }).join('');

  const playbooksHtml = (state.playbooks || []).map((pb) => {
    const isTriggered = evaluatePlaybookTrigger(pb, sim.shocks);
    const prioMap = {
      high: { cls: 'pill-danger', label: '高優先級' },
      medium: { cls: 'pill-warning', label: '中優先級' },
      low: { cls: 'pill-neutral', label: '觀察監察' }
    };
    const prio = prioMap[pb.priority] || prioMap.medium;
    const fMeta = FACTOR_MAP[pb.triggerFactor] || TREASURY_FACTORS[pb.triggerFactor];
    return `
      <div class="playbook-card ${isTriggered ? 'playbook-triggered' : ''} ${!pb.enabled ? 'playbook-disabled' : ''}">
        <div class="playbook-head">
          <div class="playbook-title-wrap">
            ${isTriggered ? '<span class="pill pill-danger pulse-pill">🚨 已觸發應變劇本</span>' : ''}
            <span class="pill ${prio.cls}">${prio.label}</span>
            <strong>${escapeHtml(pb.title)}</strong>
          </div>
          <div class="playbook-actions">
            <label class="switch-toggle" title="啟用／停用劇本">
              <input type="checkbox" class="pb-toggle" data-id="${escapeHtml(pb.id)}" ${pb.enabled ? 'checked' : ''} />
              <span class="small muted">${pb.enabled ? '啟用中' : '已停用'}</span>
            </label>
            <button type="button" class="btn-icon" data-action="edit-playbook" data-id="${escapeHtml(pb.id)}">編輯</button>
            <button type="button" class="btn-icon btn-icon-danger" data-action="delete-playbook" data-id="${escapeHtml(pb.id)}">刪除</button>
          </div>
        </div>
        <div class="playbook-cond">
          <span class="muted small">觸發條件：</span>
          <span class="mono small">${escapeHtml(fMeta ? `${fMeta.shortZh} (${fMeta.etf})` : pb.triggerFactor)} ${escapeHtml(pb.triggerOp)} ${formatPct(pb.triggerThresholdPct, 1, true)}</span>
          <span class="small">｜${escapeHtml(pb.conditionText)}</span>
        </div>
        <div class="playbook-body">
          <span class="muted small">標準應變行動：</span>${escapeHtml(pb.actionText)}
        </div>
      </div>
    `;
  }).join('');

  const curvePillMap = {
    danger: 'pill-danger',
    warning: 'pill-warning',
    ok: 'pill-ok',
    info: 'pill-info',
    neutral: 'pill-neutral'
  };

  return `
    <section class="tab-section">
      <div class="rapid-banner ${cutoffStatus.isFinalHour ? 'banner-urgent' : 'banner-info'}">
        <div>
          <strong>⚡ 突發市況應變模式 (Event-Driven Rapid Response — 含美國長短期國債殖利率衝擊)</strong>
          <div class="small">
            目前 HKT 截數狀態：<strong>${escapeHtml(cutoffStatus.headlineZh)}</strong>（倒數 <span class="mono">${escapeHtml(cutoffStatus.countdownStr)}</span>）｜
            模擬市況觸發劇本：<strong class="${sim.triggeredPlaybooks.length > 0 ? 'text-danger' : ''}">${sim.triggeredPlaybooks.length} 條</strong>
          </div>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-action="apply-shock-preset" data-preset="reset">重置所有滑桿</button>
      </div>

      <div class="two-col-grid">
        <article class="card">
          <div class="card-head">
            <div>
              <h2>單日市場與美國國債利率壓力測試</h2>
              <p class="muted small">涵蓋環球股市及美國長期 (TLT 20Y+)／短期 (SHY 1–3Y) 國債曲線變動，即時透視換算各受託人損益</p>
            </div>
          </div>

          <div class="preset-row">
            ${SHOCK_PRESETS.map((p) => `
              <button type="button" class="btn-chip" data-action="apply-shock-preset" data-preset="${p.id}">${escapeHtml(p.labelZh)}</button>
            `).join('')}
          </div>

          <h3 class="sub-heading" style="margin-top:6px;">🇺🇸 美國長短期國債與綜合債券衝擊</h3>
          <div class="treasury-regime-bar">
            <span class="pill ${curvePillMap[tc.severity] || 'pill-neutral'}">${escapeHtml(tc.regimeZh)}</span>
            <div class="muted small mono" style="margin-top:6px;">
              20Y 隱含債息 ${fmtBps(tc.longYieldBps)} ｜ 2Y 隱含債息 ${fmtBps(tc.shortYieldBps)} ｜ 曲線斜率 (20Y−2Y) ${fmtBps(tc.slopeShiftBps)}
            </div>
            <div class="muted small mono" style="margin-top:2px;">
              組合實際傳導：債券敞口 <strong>${formatPct(sim.effectiveBondShockPct, 2, true)}</strong>（AGG + 0.45×TLT + 0.20×SHY）｜ 保守／現金 <strong>${formatPct(sim.effectiveCashShockPct, 2, true)}</strong>（0.25×SHY）
            </div>
          </div>

          <div class="shock-slider-list" style="margin-top:10px;">
            ${renderTreasurySlider('US_LONG_BOND')}
            ${renderTreasurySlider('US_SHORT_BOND')}
            <div class="shock-slider-row">
              <div class="shock-slider-head">
                <div title="${escapeHtml(bondFactor.etfDescZh || '')}">
                  <span class="legend-dot" style="background:${bondFactor.color}"></span>
                  <strong>${escapeHtml(bondFactor.labelZh)}（額外信用／息差變動）</strong>
                  <span class="mono small muted">(${escapeHtml(bondFactor.etf)}) ⓘ</span>
                </div>
                <span class="mono strong shock-val-badge ${bondCls}">${formatPct(bondVal, 1, true)}</span>
              </div>
              <input type="range" min="-15" max="15" step="0.5" class="range-slider shock-range" data-shock-key="BOND" value="${bondVal}" />
              <div class="shock-scale muted small mono"><span>-15%</span><span>-5%</span><span>0%</span><span>+5%</span><span>+15%</span></div>
            </div>
          </div>

          <h3 class="sub-heading">📈 環球股票市場衝擊 (-15% 至 +15%)</h3>
          <div class="shock-slider-list">
            ${EQUITY_SHOCK_KEYS.map(renderEquitySlider).join('')}
            <details class="extra-factors">
              <summary class="muted small">更多股票因子：歐洲股市 (VGK) 與 新興市場 (EEM)</summary>
              <div style="margin-top:10px;display:flex;flex-direction:column;gap:12px;">
                ${EXTRA_EQUITY_KEYS.map(renderEquitySlider).join('')}
              </div>
            </details>
          </div>
        </article>

        <article class="card">
          <div class="card-head">
            <div>
              <h2>模擬投資組合即時影響</h2>
              <p class="muted small">已穿透混合基金 (DIS)、環球債券及保守基金之股票與國債久期敏感度</p>
            </div>
          </div>

          <div class="shock-summary-box">
            <div>
              <div class="muted small">估算總盈虧影響</div>
              <div class="shock-big-val mono ${totalCls}">${formatSignedHKD(sim.totalImpactHkd)}</div>
              <div class="mono ${totalCls}">${formatPct(sim.totalImpactPct, 2, true)}</div>
            </div>
            <div class="shock-summary-right">
              <div class="muted small">目前總資產</div>
              <div class="mono">${formatHKD(sim.currentTotalHkd)}</div>
              <div class="muted small" style="margin-top:6px;">模擬衝擊後淨值</div>
              <div class="mono strong">${formatHKD(sim.projectedTotalHkd)}</div>
            </div>
          </div>

          <h3 class="sub-heading">按受託人劃分影響 (HK$ / %)</h3>
          ${renderShockImpactBars(sim.trusteeImpacts)}
        </article>
      </div>

      <article class="card">
        <div class="card-head wrap-head">
          <div>
            <h2>預設計劃應變劇本 (Action Playbooks)</h2>
            <p class="muted small">支援監測環球股市及美國長短期國債 (TLT / SHY)；拖動上方滑桿可即時測試劇本觸發</p>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-action="open-add-playbook">+ 新增應變劇本</button>
        </div>

        <div class="playbook-list">
          ${playbooksHtml || '<div class="empty-inline">尚未建立應變劇本，請點擊「+ 新增應變劇本」。</div>'}
        </div>
      </article>

      <article class="card">
        <div class="card-head">
          <div>
            <h2>個別持倉敏感度估算表</h2>
            <p class="muted small">按受影響金額絕對值由大至小排序</p>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>受託人</th>
                <th>基金名稱</th>
                <th class="num">現值 (HK$)</th>
                <th class="num">模擬單日變動</th>
                <th class="num">模擬盈虧 (HK$)</th>
                <th class="num">模擬後市值</th>
              </tr>
            </thead>
            <tbody>${holdingImpactRows}</tbody>
          </table>
        </div>
      </article>
    </section>
  `;
}

export function renderPlaybookModalBody(editingPb) {
  const pb = editingPb || {
    id: '',
    title: '',
    triggerFactor: 'US_EQ',
    triggerOp: '<=',
    triggerThresholdPct: -3.0,
    conditionText: '',
    actionText: '',
    priority: 'high',
    enabled: true
  };

  const triggerChoices = [
    ...MARKET_FACTORS.filter((f) => f.key !== 'CASH').map((f) => ({
      key: f.key,
      label: `${f.shortZh} (${f.etf})`
    })),
    { key: 'US_LONG_BOND', label: '美長債 20Y+ (TLT)' },
    { key: 'US_SHORT_BOND', label: '美短債 1–3Y (SHY)' }
  ];

  return `
    <form id="playbookForm" class="modal-form" novalidate>
      <input type="hidden" name="id" value="${escapeHtml(pb.id || '')}" />
      <div id="modalFormError" class="callout callout-danger hidden" role="alert"></div>

      <div class="form-grid-2">
        <label class="form-field">
          <span>劇本名稱 *</span>
          <input type="text" name="title" class="input-text" required value="${escapeHtml(pb.title)}" placeholder="例如：美債長端急跌 >4% 防守減債" />
        </label>

        <label class="form-field">
          <span>優先級</span>
          <select name="priority" class="input-select">
            <option value="high" ${pb.priority === 'high' ? 'selected' : ''}>高優先級 (緊急應變)</option>
            <option value="medium" ${pb.priority === 'medium' ? 'selected' : ''}>中優先級 (常規檢視)</option>
            <option value="low" ${pb.priority === 'low' ? 'selected' : ''}>低優先級 (觀察參考)</option>
          </select>
        </label>
      </div>

      <div class="form-grid-3">
        <label class="form-field">
          <span>監測市場／國債因子</span>
          <select name="triggerFactor" class="input-select">
            ${triggerChoices.map((c) => `
              <option value="${c.key}" ${pb.triggerFactor === c.key ? 'selected' : ''}>${escapeHtml(c.label)}</option>
            `).join('')}
          </select>
        </label>

        <label class="form-field">
          <span>觸發方向</span>
          <select name="triggerOp" class="input-select">
            <option value="<=" ${pb.triggerOp === '<=' ? 'selected' : ''}>單日跌幅達 (&lt;=)</option>
            <option value=">=" ${pb.triggerOp === '>=' ? 'selected' : ''}>單日升幅達 (&gt;=)</option>
          </select>
        </label>

        <label class="form-field">
          <span>門檻 (%)</span>
          <input type="text" inputmode="decimal" name="triggerThresholdPct" class="input-text mono" value="${escapeHtml(pb.triggerThresholdPct)}" />
        </label>
      </div>

      <label class="form-field">
        <span>完整觸發條件描述 *</span>
        <input type="text" name="conditionText" class="input-text" value="${escapeHtml(pb.conditionText)}" placeholder="例如：若 TLT 單日跌幅 >= 4%（20Y 債息急升 >25bps）" />
      </label>

      <label class="form-field">
        <span>預定應變執行步驟 *</span>
        <textarea name="actionText" class="input-textarea" rows="3" placeholder="寫明於 16:00 HKT 前檢視哪些受託人、賣出哪隻基金、轉入比例...">${escapeHtml(pb.actionText)}</textarea>
      </label>

      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>
        <button type="submit" class="btn btn-primary">${pb.id ? '儲存劇本' : '確認新增劇本'}</button>
      </div>
    </form>
  `;
}

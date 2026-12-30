/**
 * Tab 2: Multi-Trustee Holdings Manager (持倉管理 — v2 Hardened)
 * Full CRUD across AIA, HSBC, and BOCI-Prudential with:
 *   - Bulletproof novalidate edit/add modal with inline Chinese error feedback & comma-tolerant decimals
 *   - Per-holding "鎖定不參與再平衡" toggle (default locked for DIS / MIXED)
 *   - One-click & auto-prompt NAV/FER sync from mpf_universe.json (preserving user units)
 *   - FX-hedging tooltip indicators
 */
import {
  ACCOUNT_TYPES,
  ACTIVE_TRUSTEE_IDS,
  ASSET_CATEGORY_OPTIONS,
  TRUSTEES,
  escapeHtml,
  formatHKD
} from '../constants.js';
import { computePortfolioAnalytics } from '../engines/lookthrough.js';
import { findAvailableNavUpdates } from '../storage.js';

const ACCOUNT_ZH = Object.fromEntries(ACCOUNT_TYPES.map((a) => [a.id, a.labelZh.split(' ')[0]]));
const CATEGORY_ZH = Object.fromEntries(ASSET_CATEGORY_OPTIONS.map((c) => [c.key, c.labelZh.split(' ')[0]]));

export function renderHoldingsTab(state, universe, uiState) {
  const analytics = computePortfolioAnalytics(state, universe);
  const pendingUpdates = findAvailableNavUpdates(state, universe);
  const filterTrustee = uiState.holdingsFilterTrustee || 'ALL';
  const filterAccount = uiState.holdingsFilterAccount || 'ALL';
  const search = (uiState.holdingsSearch || '').trim().toLowerCase();

  const filtered = analytics.enrichedHoldings.filter((h) => {
    if (filterTrustee !== 'ALL' && h.trustee !== filterTrustee) return false;
    if (filterAccount !== 'ALL' && h.accountType !== filterAccount) return false;
    if (search) {
      const hay = `${h.trustee} ${h.fundName} ${h.proxyTicker} ${h.accountType} ${CATEGORY_ZH[h.category] || ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const subtotalHkd = filtered.reduce((s, h) => s + h.valueHkd, 0);
  const subWeightedFer = subtotalHkd > 0
    ? filtered.reduce((s, h) => s + h.valueHkd * h.ferPct, 0) / subtotalHkd
    : 0;
  const subAnnualFee = filtered.reduce((s, h) => s + h.annualFeeHkd, 0);

  const trusteePills = [
    { id: 'ALL', label: `全部 (${analytics.enrichedHoldings.length})` },
    ...ACTIVE_TRUSTEE_IDS.map((tid) => ({
      id: tid,
      label: `${TRUSTEES[tid].shortZh} (${analytics.enrichedHoldings.filter((h) => h.trustee === tid).length})`
    }))
  ].map((p) => `
    <button
      class="filter-pill ${filterTrustee === p.id ? 'active' : ''}"
      data-action="filter-holdings-trustee"
      data-value="${escapeHtml(p.id)}"
    >${escapeHtml(p.label)}</button>
  `).join('');

  const updatePromptHtml = pendingUpdates.length > 0
    ? `
      <div class="callout callout-info sync-banner">
        <div>
          <strong>🔄 偵測到 ${pendingUpdates.length} 項持倉有較新之基金資料庫 NAV／FER 數據</strong>
          <div class="small muted">同步只會更新最新淨值、日期與 FER，<strong>絕不會改動你的持有單位數、賬戶類別或鎖定設定</strong>。</div>
        </div>
        <button class="btn btn-primary btn-sm" data-action="sync-nav-from-universe">立即同步最新 NAV / FER</button>
      </div>
    `
    : '';

  const rowsHtml = filtered.length === 0
    ? `<tr><td colspan="9" class="empty-cell">找不到符合條件的強積金持倉，請調整篩選或點擊「+ 新增持倉」。</td></tr>`
    : filtered.map((h) => {
        const tMeta = TRUSTEES[h.trustee] || { shortZh: h.trustee, badgeBg: '#f1f5f9', badgeText: '#334155' };
        const sourceTag = h.allocationSource === 'fact_sheet'
          ? `<span class="mini-badge badge-blue" title="${escapeHtml(h.matchedFund?.fxHedgeNoteZh || '已連結基金月報底層透視權重')}">月報透視 ⓘ</span>`
          : `<span class="mini-badge badge-slate" title="以資產類別預設權重估算">類別推算</span>`;
        const isLocked = Boolean(h.lockedFromRebalance);
        return `
          <tr>
            <td>
              <span class="trustee-pill" style="background:${tMeta.badgeBg};color:${tMeta.badgeText}">${escapeHtml(tMeta.shortZh)}</span>
            </td>
            <td>
              <span class="tag-chip">${escapeHtml(ACCOUNT_ZH[h.accountType] || h.accountType)}</span>
            </td>
            <td>
              <div class="fund-name-cell">
                <strong>${escapeHtml(h.fundName)}</strong>
                ${sourceTag}
              </div>
              <div style="margin-top:3px;">
                <button
                  type="button"
                  class="lock-toggle-chip ${isLocked ? 'locked' : ''}"
                  data-action="toggle-holding-lock"
                  data-id="${escapeHtml(h.id)}"
                  title="${isLocked ? '已鎖定：季度再平衡不會自動減持此基金（點擊解鎖）' : '參與再平衡（點擊鎖定不參與自動賣出）'}"
                >${isLocked ? '🔒 已鎖定（不參與再平衡）' : '🔓 參與再平衡'}</button>
              </div>
            </td>
            <td>
              <div>${escapeHtml(CATEGORY_ZH[h.category] || h.category)}</div>
              <div class="mono small muted">${escapeHtml(h.proxyTicker || '—')}</div>
            </td>
            <td class="num mono">${Number(h.units).toLocaleString('en-HK', { maximumFractionDigits: 4 })}</td>
            <td class="num">
              <div class="mono">${Number(h.latestNav).toFixed(h.latestNav < 10 ? 4 : 2)}</div>
              <div class="mono small muted">${escapeHtml(h.navDate || '—')}</div>
            </td>
            <td class="num">
              <div class="mono strong">${formatHKD(h.valueHkd, 0)}</div>
              <div class="mono small muted">${h.portfolioWeightPct.toFixed(1)}%</div>
            </td>
            <td class="num mono ${h.ferPct >= 1.5 ? 'text-warning strong' : ''}">${h.ferPct.toFixed(2)}%</td>
            <td class="actions-cell">
              <button type="button" class="btn-icon" title="編輯持倉" data-action="edit-holding" data-id="${escapeHtml(h.id)}">編輯</button>
              <button type="button" class="btn-icon btn-icon-danger" title="刪除持倉" data-action="delete-holding" data-id="${escapeHtml(h.id)}">刪除</button>
            </td>
          </tr>
        `;
      }).join('');

  return `
    <section class="tab-section">
      <div class="security-banner">
        <span>🔒 <strong>私隱及本機安全原則</strong>：所有強積金賬戶與持倉資料僅儲存於你的瀏覽器 <code>localStorage</code>；本系統<strong>絕不要求亦不會儲存</strong>任何「積金易 eMPF」或受託人網站之登入名稱、密碼或雙重認證碼。</span>
      </div>

      ${updatePromptHtml}

      <article class="card">
        <div class="card-head wrap-head">
          <div>
            <h2>跨受託人持倉管理 (AIA・HSBC・BOCI-Prudential)</h2>
            <p class="muted small">支援新增、編輯、刪除各受託人供款賬戶、個人賬戶及 TVC 持倉；可針對個別基金（如 DIS 核心累積基金）一鍵鎖定不參與自動再平衡</p>
          </div>
          <div class="btn-group">
            <button type="button" class="btn btn-secondary btn-sm" data-action="sync-nav-from-universe" title="從最新 mpf_universe.json 同步最新 NAV 與 FER（保留你的持有單位數）">🔄 同步 NAV / FER</button>
            <button type="button" class="btn btn-primary" data-action="open-add-holding">+ 新增持倉</button>
          </div>
        </div>

        <div class="toolbar-row">
          <div class="filter-group">${trusteePills}</div>
          <div class="filter-inputs">
            <select id="holdingsAccountFilter" class="input-select" aria-label="篩選賬戶類別">
              <option value="ALL" ${filterAccount === 'ALL' ? 'selected' : ''}>全部賬戶類別</option>
              ${ACCOUNT_TYPES.map((a) => `<option value="${a.id}" ${filterAccount === a.id ? 'selected' : ''}>${escapeHtml(a.labelZh)}</option>`).join('')}
            </select>
            <input
              type="search"
              id="holdingsSearchInput"
              class="input-text"
              placeholder="搜尋基金名稱或 ETF..."
              value="${escapeHtml(uiState.holdingsSearch || '')}"
            />
          </div>
        </div>

        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>受託人</th>
                <th>賬戶類別</th>
                <th>基金名稱 / 再平衡鎖定</th>
                <th>資產類別 / ETF</th>
                <th class="num">持有單位</th>
                <th class="num">最新 NAV / 日期</th>
                <th class="num">市值 / 總佔比</th>
                <th class="num">FER (%)</th>
                <th class="center">操作</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
            <tfoot>
              <tr class="summary-row">
                <td colspan="6"><strong>篩選合計（${filtered.length} 項持倉）</strong></td>
                <td class="num">
                  <div class="mono strong">${formatHKD(subtotalHkd, 0)}</div>
                  <div class="mono small muted">${analytics.totalValueHkd > 0 ? ((subtotalHkd / analytics.totalValueHkd) * 100).toFixed(1) : '0.0'}%</div>
                </td>
                <td class="num mono strong">${subWeightedFer.toFixed(2)}%</td>
                <td class="center muted small mono">約 ${formatHKD(subAnnualFee, 0)}/年</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </article>
    </section>
  `;
}

/**
 * Render the Add / Edit Holding Modal Body HTML.
 * Uses `novalidate` + explicit JS validation inside app.js so browser/webview native step/min
 * popups never silently block saving edits.
 */
export function renderHoldingModalBody(editingHolding, universe) {
  const h = editingHolding || {
    id: '',
    trustee: 'AIA',
    accountType: 'Contribution',
    fundId: '',
    fundName: '',
    category: 'US_EQ',
    units: 100,
    latestNav: 100,
    navDate: new Date().toISOString().slice(0, 10),
    ferPct: 0.85,
    proxyTicker: 'SPY',
    lockedFromRebalance: false
  };

  const trusteeFunds = universe.filter((f) => f.trustee === h.trustee);
  const estValue = (Number(h.units) || 0) * (Number(h.latestNav) || 0);

  return `
    <form id="holdingForm" class="modal-form" novalidate>
      <input type="hidden" name="id" id="modalHoldingId" value="${escapeHtml(h.id || '')}" />
      <div id="modalFormError" class="callout callout-danger hidden" role="alert"></div>

      <div class="form-grid-2">
        <label class="form-field">
          <span>受託人 (活躍轉換池)</span>
          <select name="trustee" id="modalHoldingTrustee" class="input-select">
            ${ACTIVE_TRUSTEE_IDS.map((tid) => `
              <option value="${tid}" ${h.trustee === tid ? 'selected' : ''}>${escapeHtml(TRUSTEES[tid].nameZh)} - ${escapeHtml(TRUSTEES[tid].schemeZh)}</option>
            `).join('')}
          </select>
        </label>

        <label class="form-field">
          <span>賬戶類別（子賬戶獨立計算再平衡）</span>
          <select name="accountType" id="modalAccountType" class="input-select">
            ${ACCOUNT_TYPES.map((a) => `
              <option value="${a.id}" ${h.accountType === a.id ? 'selected' : ''}>${escapeHtml(a.labelZh)}</option>
            `).join('')}
          </select>
        </label>
      </div>

      <label class="form-field">
        <span>從基金資料庫快速帶入（可自動填入 FER、NAV 及底層透視權重）</span>
        <select name="fundId" id="modalUniversePicker" class="input-select">
          <option value="">— 自訂基金（手動輸入）—</option>
          ${trusteeFunds.map((f) => `
            <option value="${escapeHtml(f.id)}" ${h.fundId === f.id ? 'selected' : ''}>
              ${escapeHtml(f.fundName)} (${escapeHtml(f.fundCode)}) — FER ${f.ferPct.toFixed(2)}% | NAV ${f.latestNav}
            </option>
          `).join('')}
        </select>
      </label>

      <div class="form-grid-2">
        <label class="form-field">
          <span>基金名稱 *</span>
          <input type="text" name="fundName" id="modalFundName" class="input-text" value="${escapeHtml(h.fundName)}" placeholder="例如：美洲基金 (3G)" />
        </label>

        <label class="form-field">
          <span>資產類別 *</span>
          <select name="category" id="modalCategory" class="input-select">
            ${ASSET_CATEGORY_OPTIONS.map((c) => `
              <option value="${c.key}" ${h.category === c.key ? 'selected' : ''}>${escapeHtml(c.labelZh)}</option>
            `).join('')}
          </select>
        </label>
      </div>

      <div class="form-grid-3">
        <label class="form-field">
          <span>持有單位數 (Units) *</span>
          <input type="text" inputmode="decimal" name="units" id="modalUnits" class="input-text mono" value="${escapeHtml(h.units)}" placeholder="例如：210 或 25,700" />
        </label>

        <label class="form-field">
          <span>最新單位淨值 (HK$) *</span>
          <input type="text" inputmode="decimal" name="latestNav" id="modalNav" class="input-text mono" value="${escapeHtml(h.latestNav)}" placeholder="例如：487.64" />
        </label>

        <label class="form-field">
          <span>淨值日期</span>
          <input type="date" name="navDate" id="modalNavDate" class="input-text mono" value="${escapeHtml(h.navDate || '')}" />
        </label>
      </div>

      <div class="form-grid-2">
        <label class="form-field">
          <span>基金開支比率 FER (%) *</span>
          <input type="text" inputmode="decimal" name="ferPct" id="modalFer" class="input-text mono" value="${escapeHtml(h.ferPct)}" placeholder="例如：0.83 或 0.7928" />
        </label>

        <label class="form-field">
          <span>追蹤基準 ETF 代號</span>
          <input type="text" name="proxyTicker" id="modalProxy" class="input-text mono" value="${escapeHtml(h.proxyTicker || '')}" placeholder="SPY / 2800.HK / EWJ / AGG" />
        </label>
      </div>

      <label class="checkbox-inline" style="padding:4px 0;">
        <input type="checkbox" name="lockedFromRebalance" id="modalLockedFromRebalance" ${h.lockedFromRebalance ? 'checked' : ''} />
        <span>🔒 鎖定此持倉，不參與自動再平衡賣出（建議用於 DIS 預設投資／核心累積基金或保證基金）</span>
      </label>

      <div class="modal-preview-bar">
        <span>估算市值：</span>
        <strong id="modalValuePreview" class="mono">${formatHKD(estValue, 2)}</strong>
      </div>

      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" data-action="close-modal">取消</button>
        <button type="submit" id="btnSaveHolding" class="btn btn-primary">${h.id ? '儲存修改' : '確認新增持倉'}</button>
      </div>
    </form>
  `;
}

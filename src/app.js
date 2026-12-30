/**
 * Main Application Controller for HK MPF Multi-Trustee Portfolio Manager PWA (v2 Hardened).
 */
import { getCutoffStatus, getHKTParts } from './clock.js';
import { ASSET_CATEGORY_OPTIONS, formatHKD } from './constants.js';
import {
  applyNavUpdatesFromUniverse,
  createDefaultFactorInputs,
  createDefaultState,
  exportStateAsJson,
  hydrateMarketFactorsIntoState,
  loadState,
  saveState,
  validateImportedJson
} from './storage.js';
import { computeIntraTrusteeRebalance } from './engines/rebalance.js';
import { SHOCK_PRESETS } from './engines/shock.js';
import { renderDashboardTab } from './tabs/dashboard.js';
import { renderHoldingModalBody, renderHoldingsTab } from './tabs/holdings.js';
import { TARGET_PRESETS, renderRebalanceTab } from './tabs/rebalance.js';
import { renderPlaybookModalBody, renderRapidResponseTab } from './tabs/rapidResponse.js';
import { renderScoringTab } from './tabs/scoring.js';

let appState = loadState();
let universe = [];
let marketFactorsMeta = null;
let backtestData = null;
let monthlyBacktestData = null;
let activeTab = 'dashboard';
const uiState = {
  holdingsFilterTrustee: 'ALL',
  holdingsFilterAccount: 'ALL',
  holdingsSearch: '',
  scoringPool: 'ALL',
  scoringTrustee: 'ALL',
  scoringSearch: '',
  scoringAsOfDate: 'LATEST',
  scoringSettlementMode: 'T+2',
  rebalanceBacktestMode: 'T+2'
};

const appMain = document.getElementById('appMain');
const modalOverlay = document.getElementById('modalOverlay');
const modalTitle = document.getElementById('modalTitle');
const modalBody = document.getElementById('modalBody');
const toastContainer = document.getElementById('toastContainer');

function showToast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  toastContainer.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme === 'dark' ? 'dark' : 'light');
}

function persistAndRender(preserveFocus = false) {
  saveState(appState);
  renderActiveTab(preserveFocus);
}

/**
 * Parse comma-formatted or whitespace-padded decimal inputs reliably (e.g. "25,700.5" -> 25700.5).
 */
function parseFlexibleNumber(raw) {
  const cleaned = String(raw ?? '').replace(/[,\sHK$%]/gi, '').trim();
  if (cleaned === '') return NaN;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
}

function showModalError(msg) {
  const errBox = document.getElementById('modalFormError');
  if (errBox) {
    errBox.textContent = `⚠️ ${msg}`;
    errBox.classList.remove('hidden');
  } else {
    showToast(msg, 'error');
  }
}

function clearModalError() {
  const errBox = document.getElementById('modalFormError');
  if (errBox) {
    errBox.textContent = '';
    errBox.classList.add('hidden');
  }
}

/**
 * Update persistent top bar HKT clock & 16:00 Cut-off Countdown every second.
 */
function updateClockBar() {
  const status = getCutoffStatus(new Date());
  const widget = document.getElementById('cutoffWidget');
  const dateEl = document.getElementById('hktDateDisplay');
  const timeEl = document.getElementById('hktTimeDisplay');
  const badgeEl = document.getElementById('cutoffStatusBadge');
  const headlineEl = document.getElementById('cutoffHeadline');
  const timerEl = document.getElementById('cutoffCountdownDisplay');
  const subEl = document.getElementById('cutoffSubtext');

  if (!widget) return;
  widget.className = `cutoff-widget cutoff-${status.severity}`;
  dateEl.textContent = status.parts.displayDateZh;
  timeEl.textContent = `${status.parts.timeStr} HKT`;
  badgeEl.textContent = status.statusBadgeZh;
  headlineEl.textContent = status.headlineZh;
  timerEl.textContent = status.countdownStr;
  subEl.textContent = status.subtextZh;
}

function captureFocusSignature() {
  const el = document.activeElement;
  if (!el || !appMain.contains(el)) return null;
  return {
    id: el.id || null,
    targetKey: el.dataset?.targetKey || null,
    shockKey: el.dataset?.shockKey || null,
    factor: el.dataset?.factor || null,
    field: el.dataset?.field || null,
    subAccount: el.dataset?.subAccount || null,
    className: el.className || null,
    selectionStart: typeof el.selectionStart === 'number' ? el.selectionStart : null,
    selectionEnd: typeof el.selectionEnd === 'number' ? el.selectionEnd : null
  };
}

function restoreFocusSignature(sig) {
  if (!sig) return;
  let target = null;
  if (sig.id) {
    target = document.getElementById(sig.id);
  } else if (sig.targetKey && sig.className?.includes('target-slider')) {
    target = appMain.querySelector(`.target-slider[data-target-key="${sig.targetKey}"]`);
  } else if (sig.targetKey && sig.className?.includes('target-num')) {
    target = appMain.querySelector(`.target-num[data-target-key="${sig.targetKey}"]`);
  } else if (sig.shockKey) {
    target = appMain.querySelector(`.shock-range[data-shock-key="${sig.shockKey}"]`);
  } else if (sig.factor && sig.field) {
    target = appMain.querySelector(`.factor-ret-input[data-factor="${sig.factor}"][data-field="${sig.field}"]`);
  } else if (sig.factor && sig.className?.includes('factor-manual-slider')) {
    target = appMain.querySelector(`.factor-manual-slider[data-factor="${sig.factor}"]`);
  } else if (sig.subAccount) {
    target = appMain.querySelector(`.monthly-contrib-input[data-sub-account="${sig.subAccount}"]`);
  }
  if (target) {
    target.focus({ preventScroll: true });
    if (sig.selectionStart !== null && typeof target.setSelectionRange === 'function') {
      try {
        target.setSelectionRange(sig.selectionStart, sig.selectionEnd);
      } catch (_) {
        // Ignore input types without selectionRange
      }
    }
  }
}

function renderActiveTab(preserveFocus = false) {
  const focusSig = preserveFocus ? captureFocusSignature() : null;
  const cutoffStatus = getCutoffStatus(new Date());

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const isActive = btn.dataset.tab === activeTab;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });

  if (activeTab === 'dashboard') {
    appMain.innerHTML = renderDashboardTab(appState, universe);
  } else if (activeTab === 'holdings') {
    appMain.innerHTML = renderHoldingsTab(appState, universe, uiState);
  } else if (activeTab === 'rebalance') {
    appMain.innerHTML = renderRebalanceTab(appState, universe, uiState, monthlyBacktestData);
  } else if (activeTab === 'rapid') {
    appMain.innerHTML = renderRapidResponseTab(appState, universe, cutoffStatus);
  } else if (activeTab === 'scoring') {
    appMain.innerHTML = renderScoringTab(appState, universe, uiState, marketFactorsMeta, backtestData);
  }

  if (preserveFocus && focusSig) {
    restoreFocusSignature(focusSig);
  }
}

/**
 * Validate and persist Holding form (Edit or Add).
 * Bound directly on the form upon open so it works reliably across all browsers and webviews.
 */
function handleHoldingFormSubmit(form) {
  clearModalError();
  const existingId = String(form.querySelector('[name="id"]')?.value || '').trim();
  const trustee = String(form.querySelector('[name="trustee"]')?.value || 'AIA').trim();
  const accountType = String(form.querySelector('[name="accountType"]')?.value || 'Contribution').trim();
  const fundId = String(form.querySelector('[name="fundId"]')?.value || '').trim();
  const fundName = String(form.querySelector('[name="fundName"]')?.value || '').trim();
  const category = String(form.querySelector('[name="category"]')?.value || 'US_EQ').trim();
  const units = parseFlexibleNumber(form.querySelector('[name="units"]')?.value);
  const latestNav = parseFlexibleNumber(form.querySelector('[name="latestNav"]')?.value);
  const navDateRaw = String(form.querySelector('[name="navDate"]')?.value || '').trim();
  const ferPct = parseFlexibleNumber(form.querySelector('[name="ferPct"]')?.value);
  const proxyTicker = String(form.querySelector('[name="proxyTicker"]')?.value || '').trim().toUpperCase();
  const lockedFromRebalance = Boolean(form.querySelector('[name="lockedFromRebalance"]')?.checked);

  if (!fundName) {
    showModalError('請輸入基金名稱。');
    return;
  }
  if (Number.isNaN(units) || units < 0) {
    showModalError('持有單位數須為有效的非負數字（例如 210 或 25700）。');
    return;
  }
  if (Number.isNaN(latestNav) || latestNav <= 0) {
    showModalError('最新單位淨值 (NAV) 須為大於 0 的數字。');
    return;
  }
  if (Number.isNaN(ferPct) || ferPct < 0 || ferPct > 10) {
    showModalError('基金開支比率 (FER %) 須介乎 0 至 10 之間。');
    return;
  }

  const navDate = navDateRaw || getHKTParts().dateStr;
  const id = existingId || `h_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const record = {
    id,
    trustee,
    accountType,
    fundId,
    fundName,
    category,
    units,
    latestNav,
    navDate,
    ferPct,
    proxyTicker,
    lockedFromRebalance
  };

  const idx = appState.holdings.findIndex((h) => h.id === id);
  if (idx >= 0) {
    appState.holdings[idx] = record;
    showToast(`已成功更新持倉「${record.fundName}」。`, 'success');
  } else {
    appState.holdings.push(record);
    showToast(`已成功新增持倉「${record.fundName}」。`, 'success');
  }
  closeModal();
  persistAndRender(false);
}

function handlePlaybookFormSubmit(form) {
  clearModalError();
  const existingId = String(form.querySelector('[name="id"]')?.value || '').trim();
  const title = String(form.querySelector('[name="title"]')?.value || '').trim();
  const priority = String(form.querySelector('[name="priority"]')?.value || 'medium');
  const triggerFactor = String(form.querySelector('[name="triggerFactor"]')?.value || 'US_EQ');
  const triggerOp = String(form.querySelector('[name="triggerOp"]')?.value || '<=');
  const triggerThresholdPct = parseFlexibleNumber(form.querySelector('[name="triggerThresholdPct"]')?.value);
  const conditionText = String(form.querySelector('[name="conditionText"]')?.value || '').trim();
  const actionText = String(form.querySelector('[name="actionText"]')?.value || '').trim();

  if (!title || !conditionText || !actionText) {
    showModalError('請填寫劇本名稱、觸發條件描述及應變執行步驟。');
    return;
  }
  if (Number.isNaN(triggerThresholdPct)) {
    showModalError('請輸入有效的觸發門檻百分比數值。');
    return;
  }

  const id = existingId || `pb_${Date.now()}`;
  const existing = appState.playbooks.find((p) => p.id === id);
  const record = {
    id,
    title,
    priority,
    triggerFactor,
    triggerOp,
    triggerThresholdPct,
    conditionText,
    actionText,
    enabled: existing ? existing.enabled : true
  };
  const idx = appState.playbooks.findIndex((p) => p.id === id);
  if (idx >= 0) {
    appState.playbooks[idx] = record;
    showToast(`已更新應變劇本「${record.title}」。`, 'success');
  } else {
    appState.playbooks.push(record);
    showToast(`已新增應變劇本「${record.title}」。`, 'success');
  }
  closeModal();
  persistAndRender(false);
}

function openModal(title, htmlContent) {
  modalTitle.textContent = title;
  modalBody.innerHTML = htmlContent;
  modalOverlay.classList.remove('hidden');

  // Bind submit listener directly onto the newly mounted form for maximum reliability
  const holdingForm = document.getElementById('holdingForm');
  if (holdingForm) {
    holdingForm.addEventListener('submit', (e) => {
      e.preventDefault();
      handleHoldingFormSubmit(holdingForm);
    });
  }
  const playbookForm = document.getElementById('playbookForm');
  if (playbookForm) {
    playbookForm.addEventListener('submit', (e) => {
      e.preventDefault();
      handlePlaybookFormSubmit(playbookForm);
    });
  }
}

function closeModal() {
  modalOverlay.classList.add('hidden');
  modalBody.innerHTML = '';
}

function switchTab(tabId) {
  activeTab = tabId;
  renderActiveTab(false);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/**
 * Copy formatted Sub-Account eMPF Integer-% Rebalance Plan to clipboard.
 */
async function copySwitchPlanToClipboard() {
  const reb = computeIntraTrusteeRebalance(appState, universe);
  if (reb.switches.length === 0) {
    showToast('目前無須轉換指示可複製。', 'info');
    return;
  }
  const hkt = getHKTParts();
  const lines = [
    `【香港強積金子賬戶 eMPF 整數 % 再平衡執行清單】(${hkt.dateStr} ${hkt.timeStr} HKT)`,
    `總內部調撥金額：${formatHKD(reb.totalSwitchVolumeHkd)}（跨受託人／跨子賬戶轉移：HK$0）`,
    ''
  ];
  for (const sa of reb.subAccountPlans) {
    if (sa.switches.length === 0) continue;
    lines.push(`■ ${sa.meta.nameZh} — ${sa.accountLabelZh}（市值 ${formatHKD(sa.totalValueHkd)}）`);
    for (const sw of sa.switches) {
      lines.push(
        `  • 賣出「${sw.fromFundName}」(${sw.pctOfSourceHolding.toFixed(1)}%) → 轉入「${sw.toFundName}」｜${formatHKD(sw.amountHkd)}`
      );
    }
    const splitStr = sa.empfTargetSplit.map((r) => `${r.fundName}: ${r.postIntPct}%`).join(' | ');
    lines.push(`  → eMPF 目標配置（合計 100%）：${splitStr}`, '');
  }
  lines.push('提示：請於香港交易日 16:00 HKT 截數前在 eMPF 或受託人平台手動執行。');
  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    showToast('已複製 eMPF 子賬戶整數 % 執行清單至剪貼簿！', 'success');
  } catch (_) {
    showToast('無法存取剪貼簿，請手動選取清單內容。', 'error');
  }
}

async function fetchFreshMarketFactors(forceHydrate = false) {
  try {
    const resp = await fetch('./data/market_factors_latest.json', { cache: 'no-cache' });
    if (!resp.ok) return false;
    const payload = await resp.json();
    marketFactorsMeta = payload;
    const updated = hydrateMarketFactorsIntoState(appState, payload, forceHydrate);
    if (updated) saveState(appState);
    return true;
  } catch (err) {
    console.warn('market_factors_latest.json unavailable, using local defaults:', err);
    return false;
  }
}

function bindEvents() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('btnToggleTheme').addEventListener('click', () => {
    appState.theme = appState.theme === 'dark' ? 'light' : 'dark';
    applyTheme(appState.theme);
    saveState(appState);
  });

  document.getElementById('btnExportJson').addEventListener('click', () => {
    exportStateAsJson(appState);
    showToast('已匯出本機強積金備份 JSON 檔案。', 'success');
  });

  const fileInput = document.getElementById('importJsonFileInput');
  document.getElementById('btnImportJson').addEventListener('click', () => {
    fileInput.value = '';
    fileInput.click();
  });

  fileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const validated = validateImportedJson(text);
      appState = validated;
      applyTheme(appState.theme);
      persistAndRender(false);
      showToast(`已成功匯入 ${appState.holdings.length} 項強積金持倉與設定！`, 'success');
    } catch (err) {
      showToast(`匯入失敗：${err.message}`, 'error');
    }
  });

  document.getElementById('btnResetDemo').addEventListener('click', () => {
    if (!window.confirm('確定要還原至預設約 HK$650,000 跨受託人示範持倉與配置參數嗎？這將覆蓋本機現有資料。')) {
      return;
    }
    appState = createDefaultState();
    if (marketFactorsMeta) hydrateMarketFactorsIntoState(appState, marketFactorsMeta, true);
    applyTheme(appState.theme);
    persistAndRender(false);
    showToast('已還原預設示範投資組合數據。', 'success');
  });

  modalOverlay.addEventListener('click', (e) => {
    if (e.target === modalOverlay || e.target.closest('[data-action="close-modal"]')) {
      closeModal();
    }
  });

  modalBody.addEventListener('change', (e) => {
    if (e.target.id === 'modalHoldingTrustee') {
      const trustee = e.target.value;
      const picker = document.getElementById('modalUniversePicker');
      const funds = universe.filter((f) => f.trustee === trustee);
      picker.innerHTML = `<option value="">— 自訂基金（手動輸入）—</option>` +
        funds.map((f) => `<option value="${f.id}">${f.fundName} (${f.fundCode}) — FER ${f.ferPct.toFixed(2)}% | NAV ${f.latestNav}</option>`).join('');
    }
    if (e.target.id === 'modalUniversePicker') {
      const fund = universe.find((f) => f.id === e.target.value);
      if (fund) {
        document.getElementById('modalFundName').value = `${fund.fundName} (${fund.fundCode})`;
        document.getElementById('modalCategory').value = fund.category;
        document.getElementById('modalNav').value = fund.latestNav;
        document.getElementById('modalNavDate').value = fund.navDate;
        document.getElementById('modalFer').value = fund.ferPct;
        document.getElementById('modalProxy').value = fund.proxyTicker;
        const lockCb = document.getElementById('modalLockedFromRebalance');
        if (lockCb && fund.category === 'MIXED') lockCb.checked = true;
        updateModalValuePreview();
      }
    }
    if (e.target.id === 'modalCategory') {
      const cat = ASSET_CATEGORY_OPTIONS.find((c) => c.key === e.target.value);
      const proxyInput = document.getElementById('modalProxy');
      if (cat && proxyInput && !proxyInput.value.trim()) {
        proxyInput.value = cat.defaultProxy;
      }
    }
  });

  modalBody.addEventListener('input', (e) => {
    if (e.target.id === 'modalUnits' || e.target.id === 'modalNav') {
      updateModalValuePreview();
    }
  });

  appMain.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;

    if (action === 'switch-tab') {
      switchTab(btn.dataset.tab);
    } else if (action === 'jump-holdings') {
      uiState.holdingsFilterTrustee = btn.dataset.trustee || 'ALL';
      switchTab('holdings');
    } else if (action === 'filter-holdings-trustee') {
      uiState.holdingsFilterTrustee = btn.dataset.value || 'ALL';
      renderActiveTab(false);
    } else if (action === 'open-add-holding') {
      openModal('新增強積金持倉', renderHoldingModalBody(null, universe));
    } else if (action === 'edit-holding') {
      const h = appState.holdings.find((x) => x.id === btn.dataset.id);
      if (h) openModal('編輯強積金持倉', renderHoldingModalBody(h, universe));
    } else if (action === 'toggle-holding-lock') {
      const h = appState.holdings.find((x) => x.id === btn.dataset.id);
      if (h) {
        h.lockedFromRebalance = !h.lockedFromRebalance;
        persistAndRender(false);
        showToast(
          h.lockedFromRebalance
            ? `已鎖定「${h.fundName}」，季度再平衡將不會自動減持此基金。`
            : `已解鎖「${h.fundName}」，可參與子賬戶再平衡。`,
          'info'
        );
      }
    } else if (action === 'sync-nav-from-universe') {
      const n = applyNavUpdatesFromUniverse(appState, universe);
      persistAndRender(false);
      if (n > 0) {
        showToast(`已從基金資料庫同步 ${n} 項持倉的最新 NAV 與 FER（單位數保持不變）。`, 'success');
      } else {
        showToast('所有已連結基金之 NAV 與 FER 均已是最新狀態。', 'info');
      }
    } else if (action === 'delete-holding') {
      const h = appState.holdings.find((x) => x.id === btn.dataset.id);
      if (h && window.confirm(`確定要刪除持倉「${h.fundName}」嗎？`)) {
        appState.holdings = appState.holdings.filter((x) => x.id !== h.id);
        persistAndRender(false);
        showToast(`已刪除持倉「${h.fundName}」。`, 'info');
      }
    } else if (action === 'apply-target-preset') {
      const preset = TARGET_PRESETS[btn.dataset.preset];
      if (preset) {
        appState.targetAllocation = { ...preset.weights };
        persistAndRender(false);
        showToast(`已套用目標配置預設：${preset.labelZh}`, 'success');
      }
    } else if (action === 'complete-monthly-review' || action === 'complete-quarterly-review') {
      const today = getHKTParts();
      const next = new Date(Date.UTC(today.year, today.month, today.day));
      const pad = (n) => String(n).padStart(2, '0');
      const nextStr = `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
      appState.quarterlyReview.lastReviewDate = today.dateStr;
      appState.quarterlyReview.nextReviewDate = nextStr;
      appState.quarterlyReview.checklist = {
        updateNav: false,
        checkLookthrough: false,
        reviewFer: false,
        verifyDrift: false,
        executeBeforeCutoff: false
      };
      persistAndRender(false);
      showToast(`已記錄本月檢討完成！下次月度檢討日期：${nextStr}`, 'success');
    } else if (action === 'copy-switch-plan') {
      copySwitchPlanToClipboard();
    } else if (action === 'apply-shock-preset') {
      const preset = SHOCK_PRESETS.find((p) => p.id === btn.dataset.preset);
      if (preset) {
        appState.shockSliders = { ...preset.shocks };
        persistAndRender(false);
      }
    } else if (action === 'open-add-playbook') {
      openModal('新增突發市況應變劇本', renderPlaybookModalBody(null));
    } else if (action === 'edit-playbook') {
      const pb = appState.playbooks.find((p) => p.id === btn.dataset.id);
      if (pb) openModal('編輯應變劇本', renderPlaybookModalBody(pb));
    } else if (action === 'delete-playbook') {
      const pb = appState.playbooks.find((p) => p.id === btn.dataset.id);
      if (pb && window.confirm(`確定要刪除劇本「${pb.title}」嗎？`)) {
        appState.playbooks = appState.playbooks.filter((p) => p.id !== pb.id);
        persistAndRender(false);
        showToast(`已刪除應變劇本「${pb.title}」。`, 'info');
      }
    } else if (action === 'toggle-factor-ma') {
      const fk = btn.dataset.factor;
      if (appState.scoringConfig.factors[fk]) {
        appState.scoringConfig.factors[fk].above200MA = !appState.scoringConfig.factors[fk].above200MA;
        persistAndRender(false);
      }
    } else if (action === 'set-settlement-mode') {
      uiState.scoringSettlementMode = btn.dataset.mode === 'T+1' ? 'T+1' : 'T+2';
      renderActiveTab(false);
    } else if (action === 'set-qbt-mode') {
      uiState.rebalanceBacktestMode = btn.dataset.mode === 'T+1' ? 'T+1' : 'T+2';
      renderActiveTab(false);
    } else if (action === 'select-as-of-date') {
      uiState.scoringAsOfDate = btn.dataset.date || 'LATEST';
      renderActiveTab(false);
      if (uiState.scoringAsOfDate === 'LATEST') {
        showToast('已切換回最新實時基準日數據。', 'info');
      } else {
        showToast(`已切換至歷史 As-Of Date：${uiState.scoringAsOfDate}（無前視 PIT 回放）`, 'info');
      }
    } else if (action === 'reload-market-factors') {
      const ok = await fetchFreshMarketFactors(true);
      renderActiveTab(false);
      showToast(ok ? '已重新同步最新 market_factors_latest.json 市場動能數據！' : '無法讀取市場因子 JSON，維持本機設定。', ok ? 'success' : 'error');
    } else if (action === 'reset-scoring-factors') {
      appState.scoringConfig.factors = createDefaultFactorInputs();
      appState.scoringConfig.ferPenaltyAlpha = 1.5;
      appState.scoringConfig.alphaWeight = 1.0;
      if (marketFactorsMeta) hydrateMarketFactorsIntoState(appState, marketFactorsMeta, true);
      persistAndRender(false);
      showToast('已重置 8 大市場因子預設動能與評分系數。', 'info');
    }
  });

  appMain.addEventListener('input', (e) => {
    const el = e.target;

    if (el.id === 'holdingsSearchInput') {
      uiState.holdingsSearch = el.value;
      renderActiveTab(true);
    } else if (el.id === 'scoringSearchInput') {
      uiState.scoringSearch = el.value;
      renderActiveTab(true);
    } else if (el.classList.contains('target-slider') || el.classList.contains('target-num')) {
      const key = el.dataset.targetKey;
      appState.targetAllocation[key] = Math.max(0, Math.min(100, Number(el.value) || 0));
      persistAndRender(true);
    } else if (el.classList.contains('shock-range')) {
      const key = el.dataset.shockKey;
      appState.shockSliders[key] = Number(el.value) || 0;
      persistAndRender(true);
    } else if (el.id === 'scoringAlphaSlider') {
      appState.scoringConfig.ferPenaltyAlpha = Number(el.value);
      persistAndRender(true);
    } else if (el.id === 'scoringBetaSlider') {
      appState.scoringConfig.alphaWeight = Number(el.value);
      persistAndRender(true);
    } else if (el.classList.contains('factor-manual-slider')) {
      const fk = el.dataset.factor;
      if (appState.scoringConfig.factors[fk]) {
        appState.scoringConfig.factors[fk].manualOverride = true;
        appState.scoringConfig.factors[fk].manualScore = Number(el.value);
        persistAndRender(true);
      }
    } else if (el.id === 'qrNotes') {
      appState.quarterlyReview.notes = el.value;
      saveState(appState);
    }
  });

  appMain.addEventListener('change', (e) => {
    const el = e.target;

    if (el.id === 'holdingsAccountFilter') {
      uiState.holdingsFilterAccount = el.value;
      renderActiveTab(false);
    } else if (el.id === 'scoringPoolFilter') {
      uiState.scoringPool = el.value;
      renderActiveTab(false);
    } else if (el.id === 'scoringTrusteeFilter') {
      uiState.scoringTrustee = el.value;
      renderActiveTab(false);
    } else if (el.id === 'scoringAsOfSelect') {
      uiState.scoringAsOfDate = el.value || 'LATEST';
      renderActiveTab(false);
    } else if (el.classList.contains('qr-check')) {
      appState.quarterlyReview.checklist[el.dataset.stepKey] = el.checked;
      persistAndRender(false);
    } else if (el.id === 'qrLastDate') {
      appState.quarterlyReview.lastReviewDate = el.value;
      persistAndRender(false);
    } else if (el.id === 'qrNextDate') {
      appState.quarterlyReview.nextReviewDate = el.value;
      persistAndRender(false);
    } else if (el.id === 'rebThresholdInput') {
      appState.rebalanceConfig.driftThresholdPct = Math.max(0.5, Number(el.value) || 5);
      persistAndRender(false);
    } else if (el.id === 'rebMinSwitchInput') {
      appState.rebalanceConfig.minSwitchHkd = Math.max(500, Number(el.value) || 3000);
      persistAndRender(false);
    } else if (el.id === 'rebOnlyBreached') {
      appState.rebalanceConfig.onlyBreachedCategories = el.checked;
      persistAndRender(false);
    } else if (el.classList.contains('monthly-contrib-input')) {
      const saKey = el.dataset.subAccount;
      if (saKey) {
        if (!appState.rebalanceConfig.monthlyContributionHkd) {
          appState.rebalanceConfig.monthlyContributionHkd = {};
        }
        appState.rebalanceConfig.monthlyContributionHkd[saKey] = Math.max(0, Number(el.value) || 0);
        persistAndRender(true);
      }
    } else if (el.classList.contains('pb-toggle')) {
      const pb = appState.playbooks.find((p) => p.id === el.dataset.id);
      if (pb) {
        pb.enabled = el.checked;
        persistAndRender(false);
      }
    } else if (el.classList.contains('factor-override-cb')) {
      const fk = el.dataset.factor;
      if (appState.scoringConfig.factors[fk]) {
        appState.scoringConfig.factors[fk].manualOverride = el.checked;
        persistAndRender(false);
      }
    } else if (el.classList.contains('factor-ret-input')) {
      const fk = el.dataset.factor;
      const field = el.dataset.field;
      if (appState.scoringConfig.factors[fk]) {
        appState.scoringConfig.factors[fk][field] = Number(el.value) || 0;
        persistAndRender(true);
      }
    }
  });
}

function updateModalValuePreview() {
  const units = parseFlexibleNumber(document.getElementById('modalUnits')?.value);
  const nav = parseFlexibleNumber(document.getElementById('modalNav')?.value);
  const preview = document.getElementById('modalValuePreview');
  if (preview) {
    const val = (!Number.isNaN(units) && !Number.isNaN(nav)) ? units * nav : 0;
    preview.textContent = formatHKD(val, 2);
  }
}

async function bootstrap() {
  applyTheme(appState.theme);
  updateClockBar();
  setInterval(updateClockBar, 1000);

  try {
    const resp = await fetch('./data/mpf_universe.json', { cache: 'no-cache' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    universe = await resp.json();
  } catch (err) {
    console.error('Failed to fetch mpf_universe.json:', err);
    appMain.innerHTML = `<div class="callout callout-danger">無法載入 <code>data/mpf_universe.json</code>。請透過本地伺服器（例如 <code>python3 -m http.server 8080 --directory frontend</code>）開啟本 PWA 應用程式。</div>`;
    return;
  }

  await fetchFreshMarketFactors(false);

  try {
    const btResp = await fetch('./data/scoring_backtest_2y.json', { cache: 'no-cache' });
    if (btResp.ok) {
      backtestData = await btResp.json();
    }
  } catch (err) {
    console.warn('scoring_backtest_2y.json unavailable:', err);
  }

  try {
    const mbtResp = await fetch('./data/monthly_rebalance_backtest_2y.json', { cache: 'no-cache' });
    if (mbtResp.ok) {
      monthlyBacktestData = await mbtResp.json();
    }
  } catch (err) {
    console.warn('monthly_rebalance_backtest_2y.json unavailable:', err);
  }

  bindEvents();
  renderActiveTab(false);

  if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').then((reg) => reg.update()).catch((err) => {
      console.warn('Service Worker registration skipped:', err);
    });
  }
}

bootstrap();

import {
  getSettings,
  saveSettings,
  saveApiKey,
  getApiKeys,
  deleteApiKey,
  sanitizeApiKey,
  filterEnabledApiKeys
} from './utils/storage.js';
import { LANGUAGES, AUTO_ALL_PROVIDER_ID } from './utils/constants.js';
import * as providerManager from './providers/provider-manager.js';

let targetLanguageSelect;
let providerSelect;
let providerInfo;
let modeOcr;
let modeText;
let apiKeyGroup;
let apiKeyInput;
let toggleApiKeyBtn;
let deleteApiKeyBtn;
let apiKeyStatus;
let autoAllPanel;
let modelSelect;
let detectModelsBtn;
let detectModelsLabel;
let saveButton;
let getApiKeyLink;
let toastMessage;
let modelStatusDiv;
let providerEnableRow;
let providerEnableDesc;
let providerEnabledToggle;
let providerManagerDetails;
let providerActiveBadge;
let providerManagerList;
let detectedModelsDetails;
let detectedModelsTitle;
let detectedModelsBadge;
let detectedModelsList;

let currentSettings = {};
let apiKeys = {};
let detectRunSeq = 0;
let detectDebounceTimer = null;
let autoAllManagerOpen = false;

const MODEL_CHECK_DELAY_MS = 900;

// Format hint ringan per provider (peringatan saja, tidak memblokir penyimpanan)
const API_KEY_FORMAT = {
  '9router': { prefix: 'sk-', minLength: 10, hint: 'API key 9Router biasanya diawali "sk-".' },
  modelscope: { prefix: 'ms-', minLength: 16, hint: 'Token ModelScope biasanya diawali "ms-".' },
  gemini: { prefix: 'AIza', minLength: 28, hint: 'API key Google Gemini biasanya diawali "AIza".' },
  openrouter: { prefix: 'sk-or-', minLength: 20, hint: 'API key OpenRouter biasanya diawali "sk-or-".' },
  groq: { prefix: 'gsk_', minLength: 20, hint: 'API key Groq biasanya diawali "gsk_".' },
  huggingface: { prefix: 'hf_', minLength: 20, hint: 'Token HuggingFace biasanya diawali "hf_".' },
  alibaba: { prefix: 'sk-', minLength: 20, hint: 'API key Alibaba Cloud biasanya diawali "sk-".' },
  nvidia: { prefix: 'nvapi-', minLength: 20, hint: 'API key NVIDIA NIM biasanya diawali "nvapi-".' },
  'glm-cn': { minLength: 16, hint: 'API key GLM China biasanya berformat "ID.SECRET".' },
  'glm-global': { minLength: 16, hint: 'API key Z.AI GLM biasanya berformat "ID.SECRET".' },
  'glm-coding': { minLength: 16, hint: 'API key Z.AI GLM Coding Plan biasanya berformat "ID.SECRET".' },
  sambanova: { minLength: 20, hint: 'API key SambaNova biasanya panjang lebih dari 20 karakter.' }
};

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function validateApiKeyFormat(providerId, apiKey) {
  const fmt = API_KEY_FORMAT[providerId];
  if (!fmt || !apiKey) return { ok: true };
  if (fmt.prefix && !apiKey.startsWith(fmt.prefix)) {
    return { ok: false, message: fmt.hint };
  }
  if (fmt.minLength && apiKey.length < fmt.minLength) {
    return { ok: false, message: `API key terlalu pendek. ${fmt.hint}` };
  }
  return { ok: true };
}

document.addEventListener('DOMContentLoaded', init);

async function init() {
  targetLanguageSelect = document.getElementById('target-language');
  providerSelect = document.getElementById('provider-select');
  providerInfo = document.getElementById('provider-info');
  modeOcr = document.getElementById('mode-ocr');
  modeText = document.getElementById('mode-text');
  apiKeyGroup = document.getElementById('api-key-group');
  apiKeyInput = document.getElementById('api-key-input');
  toggleApiKeyBtn = document.getElementById('toggle-api-key');
  deleteApiKeyBtn = document.getElementById('delete-api-key');
  apiKeyStatus = document.getElementById('api-key-status');
  autoAllPanel = document.getElementById('auto-all-panel');
  modelSelect = document.getElementById('model-select');
  detectModelsBtn = document.getElementById('detect-models-btn');
  detectModelsLabel = document.getElementById('detect-models-label');
  getApiKeyLink = document.getElementById('get-api-key-link');
  saveButton = document.getElementById('save-button');
  toastMessage = document.getElementById('toast-message');
  modelStatusDiv = document.getElementById('model-status');
  providerEnableRow = document.getElementById('provider-enable-row');
  providerEnableDesc = document.getElementById('provider-enable-desc');
  providerEnabledToggle = document.getElementById('provider-enabled-toggle');
  providerManagerDetails = document.getElementById('provider-manager-details');
  providerActiveBadge = document.getElementById('provider-active-badge');
  providerManagerList = document.getElementById('provider-manager-list');
  detectedModelsDetails = document.getElementById('detected-models-details');
  detectedModelsTitle = document.getElementById('detected-models-title');
  detectedModelsBadge = document.getElementById('detected-models-badge');
  detectedModelsList = document.getElementById('detected-models-list');

  try {
    currentSettings = await getSettings();
    apiKeys = await getApiKeys();

    populateLanguages();
    populateProviders();
    await loadSavedSettings();
    setupEventListeners();
    await triggerAutoDetectForCurrent({ force: false, silent: true });
  } catch (error) {
    console.error('Popup init error:', error);
    showToast(error.message || 'Failed to initialize popup.', 'error');
  }
}

function populateLanguages() {
  targetLanguageSelect.innerHTML = '';
  LANGUAGES.forEach(lang => {
    if (lang.code === 'auto') return;
    const option = document.createElement('option');
    option.value = lang.code;
    option.textContent = lang.name;
    targetLanguageSelect.appendChild(option);
  });
}

function isProviderEnabled(providerId) {
  const pid = String(providerId || '').toLowerCase();
  if (!pid || pid === AUTO_ALL_PROVIDER_ID) return true;
  const disabled = Array.isArray(currentSettings.disabledProviders) ? currentSettings.disabledProviders : [];
  return !disabled.includes(pid);
}

function getEnabledApiKeysMap() {
  return filterEnabledApiKeys(apiKeys, currentSettings.disabledProviders || []);
}

async function setProviderEnabled(providerId, enabled) {
  const pid = String(providerId || '').toLowerCase();
  if (!pid || pid === AUTO_ALL_PROVIDER_ID) return;
  const set = new Set(Array.isArray(currentSettings.disabledProviders) ? currentSettings.disabledProviders : []);
  if (enabled) {
    set.delete(pid);
  } else {
    set.add(pid);
  }
  const nextSettings = {
    ...currentSettings,
    disabledProviders: Array.from(set)
  };
  await saveSettings(nextSettings);
  currentSettings = nextSettings;
  refreshProviderSelectLabels();
  renderProviderManagerList();
  if (providerManager.isAutoAll(providerSelect.value)) {
    await renderAutoAllPanel();
    await renderAutoAllStatus();
  } else if (providerSelect.value === pid) {
    updateSingleProviderToggleUi(pid);
    await renderSingleProviderStatus(pid, getCurrentApiKey());
  }
  const label = providerManager.getProviderLabel(pid);
  showToast(enabled ? `${label} diaktifkan.` : `${label} dimatikan (tidak akan dipanggil).`, enabled ? 'success' : 'info');
}

function updateSingleProviderToggleUi(providerId) {
  if (!providerEnableRow || !providerEnabledToggle || !providerEnableDesc) return;
  const isAutoAll = providerManager.isAutoAll(providerId);
  providerEnableRow.style.display = isAutoAll ? 'none' : 'flex';
  if (isAutoAll) return;
  const enabled = isProviderEnabled(providerId);
  providerEnabledToggle.checked = enabled;
  providerEnableRow.classList.toggle('is-disabled', !enabled);
  providerEnableDesc.textContent = enabled
    ? 'Aktif • Provider & modelnya ikut dipanggil'
    : 'Dimatikan • Provider & modelnya tidak akan dipanggil';
}

function renderProviderManagerList() {
  if (!providerManagerList || !providerActiveBadge) return;
  const allManual = Object.values(providerManager.getAllProviders()).filter(p => !p.isAutoAll);
  const withKey = allManual.filter(p => Boolean(apiKeys[p.id]));
  const enabledWithKey = withKey.filter(p => isProviderEnabled(p.id));
  const totalEnabled = allManual.filter(p => isProviderEnabled(p.id)).length;

  providerActiveBadge.textContent = withKey.length > 0
    ? `${enabledWithKey.length}/${withKey.length} Key Aktif`
    : `${totalEnabled}/${allManual.length} Aktif`;

  providerManagerList.innerHTML = allManual
    .map(p => {
      const enabled = isProviderEnabled(p.id);
      const hasKey = Boolean(apiKeys[p.id]);
      const subText = !enabled
        ? 'Nonaktif • Tidak akan dipanggil'
        : hasKey
          ? 'Aktif • API key tersimpan'
          : 'Aktif • Belum ada API key';
      return `
        <div class="provider-mgr-row ${enabled ? '' : 'is-disabled'}">
          <div class="provider-mgr-info">
            <span class="provider-mgr-name">${escapeHtml(p.name)}</span>
            <span class="provider-mgr-sub ${enabled ? '' : 'off'}">${escapeHtml(subText)}</span>
          </div>
          <label class="mini-toggle" title="${enabled ? 'Matikan' : 'Aktifkan'} ${escapeHtml(p.name)}">
            <input type="checkbox" data-toggle-provider="${escapeHtml(p.id)}" ${enabled ? 'checked' : ''} />
            <span class="mini-slider"></span>
          </label>
        </div>`;
    })
    .join('');
}

function populateProviders() {
  providerSelect.innerHTML = '';
  Object.values(providerManager.getAllProviders()).forEach(provider => {
    const option = document.createElement('option');
    option.value = provider.id;
    const enabled = isProviderEnabled(provider.id);
    const hasKey = !provider.isAutoAll && Boolean(apiKeys[provider.id]);
    if (!provider.isAutoAll && !enabled) {
      option.textContent = `${provider.name} [Nonaktif]`;
    } else {
      option.textContent = hasKey ? `${provider.name} ✓` : provider.name;
    }
    providerSelect.appendChild(option);
  });
}

function refreshProviderSelectLabels() {
  const currentVal = providerSelect.value;
  populateProviders();
  providerSelect.value = currentVal;
}

async function loadSavedSettings() {
  targetLanguageSelect.value = currentSettings.targetLanguage || 'id';

  const savedMode = currentSettings.mode || (currentSettings.textMode === true ? 'text' : 'ocr');
  if (modeOcr) modeOcr.checked = savedMode !== 'text';
  if (modeText) modeText.checked = savedMode === 'text';

  const savedProvider = currentSettings.provider || 'openrouter';
  providerSelect.value = providerManager.getProviderInfo(savedProvider) ? savedProvider : 'openrouter';
  await updateProviderUi(providerSelect.value);
}

function getSavedModelForProvider(providerId) {
  const fromMap = currentSettings.providerModels?.[providerId];
  if (fromMap) return fromMap;
  if (currentSettings.provider === providerId && currentSettings.model) {
    return currentSettings.model;
  }
  return 'auto';
}

async function updateProviderUi(providerId) {
  const provider = providerManager.getProviderInfo(providerId);
  if (!provider) return;

  if (providerInfo) {
    providerInfo.textContent = provider.info || '';
  }

  const isAutoAll = providerManager.isAutoAll(providerId);

  if (apiKeyGroup) {
    apiKeyGroup.style.display = isAutoAll ? 'none' : 'flex';
  }
  if (autoAllPanel) {
    autoAllPanel.style.display = isAutoAll ? 'flex' : 'none';
  }
  if (providerManagerDetails) {
    providerManagerDetails.style.display = isAutoAll ? 'none' : 'block';
  }
  updateSingleProviderToggleUi(providerId);
  renderProviderManagerList();
  if (detectModelsLabel) {
    detectModelsLabel.textContent = isAutoAll ? 'Deteksi Semua' : 'Deteksi Model';
  }

  if (isAutoAll) {
    await renderAutoAllPanel();
    await renderModelDropdown(AUTO_ALL_PROVIDER_ID, '', getSavedModelForProvider(AUTO_ALL_PROVIDER_ID));
    await renderAutoAllStatus();
    return;
  }

  if (getApiKeyLink) {
    getApiKeyLink.href = provider.tutorialUrl || '#';
    getApiKeyLink.textContent = provider.tutorialLabel || 'Get Key';
  }

  const savedKey = apiKeys[providerId] || '';
  apiKeyInput.value = savedKey;
  apiKeyInput.placeholder = API_KEY_FORMAT[providerId]?.prefix
    ? `${API_KEY_FORMAT[providerId].prefix}...`
    : 'Masukkan API key...';
  updateDeleteButtonState(Boolean(savedKey));

  if (savedKey) {
    updateApiKeyStatus('API key tersimpan lokal. Klik Save bila Anda mengubahnya.', 'success');
  } else {
    updateApiKeyStatus('', '');
  }

  await renderModelDropdown(providerId, savedKey, getSavedModelForProvider(providerId));
  await renderSingleProviderStatus(providerId, savedKey);
}

function updateDeleteButtonState(hasSavedKey) {
  if (!deleteApiKeyBtn) return;
  deleteApiKeyBtn.disabled = !hasSavedKey;
  deleteApiKeyBtn.title = hasSavedKey
    ? 'Hapus API key tersimpan untuk provider ini'
    : 'Tidak ada API key tersimpan untuk provider ini';
}

function getCurrentApiKey() {
  return sanitizeApiKey(apiKeyInput?.value || '') || apiKeys[providerSelect.value] || '';
}

function updateApiKeyStatus(message = '', type = '') {
  if (!apiKeyStatus) return;
  apiKeyStatus.textContent = message;
  apiKeyStatus.className = type ? `status-text ${type}` : 'status-text';
}

function setModelStatus(html, type = '') {
  if (!modelStatusDiv) return;
  modelStatusDiv.innerHTML = html;
  modelStatusDiv.className = type ? `model-status ${type}` : 'model-status';
}

function setDetectingState(isDetecting, isAutoAll = false) {
  if (!detectModelsBtn) return;
  detectModelsBtn.disabled = isDetecting;
  detectModelsBtn.classList.toggle('is-spinning', isDetecting);
  if (detectModelsLabel) {
    detectModelsLabel.textContent = isDetecting
      ? 'Mendeteksi...'
      : isAutoAll
        ? 'Deteksi Semua'
        : 'Deteksi Model';
  }
}

async function renderModelDropdown(providerId, apiKey, preferredModel = null) {
  if (!modelSelect) return;
  const options = await providerManager.getDropdownOptions(providerId, apiKey);
  const chosen = preferredModel || getSavedModelForProvider(providerId) || 'auto';

  modelSelect.innerHTML = '';
  for (const opt of options) {
    const el = document.createElement('option');
    el.value = opt.value;
    el.textContent = opt.label;
    modelSelect.appendChild(el);
  }

  const hasMatch = options.some(o => o.value === chosen);
  modelSelect.value = hasMatch ? chosen : 'auto';
}

async function renderAutoAllPanel() {
  if (!autoAllPanel) return;
  const summaries = await providerManager.getConnectedProviderSummaries(apiKeys);

  if (summaries.length === 0) {
    autoAllPanel.innerHTML = `
      <div class="auto-all-empty">
        <strong>Belum ada API key provider yang tersimpan.</strong><br/>
        Pilih salah satu provider di atas (mis. 9Router, ModelScope, Gemini, OpenRouter, Groq), simpan API key-nya, lalu aktifkan mode ini untuk menggabungkan semua provider tercepat.
      </div>`;
    return;
  }

  const enabledSummaries = summaries.filter(s => isProviderEnabled(s.provider));
  const verifiedCount = enabledSummaries.filter(s => s.hasCache && s.totalModels > 0).length;
  const totalModels = enabledSummaries.reduce((sum, s) => sum + (s.totalModels || 0), 0);

  const rowsHtml = summaries
    .map(s => {
      const enabled = isProviderEnabled(s.provider);
      const ok = enabled && s.hasCache && s.totalModels > 0;
      const metaText = !enabled
        ? 'Nonaktif'
        : ok
          ? `${s.totalModels} Vision${s.fastestMs ? ` • ⚡ ${providerManager.formatLatencyDisplay(s.fastestMs)}` : ''}`
          : 'Belum diverifikasi';
      return `
        <div class="auto-all-row ${enabled ? '' : 'is-disabled'}">
          <div class="auto-all-row-left">
            <span class="auto-all-dot ${ok ? 'ok' : ''}"></span>
            <span class="auto-all-name">${escapeHtml(s.label)}</span>
          </div>
          <div class="auto-all-row-right">
            <span class="auto-all-meta">${escapeHtml(metaText)}</span>
            <label class="mini-toggle" title="${enabled ? 'Matikan' : 'Aktifkan'} ${escapeHtml(s.label)}">
              <input type="checkbox" data-toggle-provider="${escapeHtml(s.provider)}" ${enabled ? 'checked' : ''} />
              <span class="mini-slider"></span>
            </label>
          </div>
        </div>`;
    })
    .join('');

  autoAllPanel.innerHTML = `
    <details class="auto-all-details" ${autoAllManagerOpen ? 'open' : ''}>
      <summary class="auto-all-head">
        <span class="summary-title-row">
          <span class="summary-chevron" aria-hidden="true">▾</span>
          <span>Kelola Provider Aktif (${enabledSummaries.length}/${summaries.length})</span>
        </span>
        <span class="auto-all-sub">${verifiedCount} siap • ${totalModels} model</span>
      </summary>
      <div class="auto-all-rows">${rowsHtml}</div>
    </details>`;
  const detailsEl = autoAllPanel.querySelector('details.auto-all-details');
  detailsEl?.addEventListener('toggle', () => {
    autoAllManagerOpen = Boolean(detailsEl.open);
  });
}

function hideDetectedModelsList() {
  if (!detectedModelsDetails || !detectedModelsList) return;
  detectedModelsDetails.style.display = 'none';
  detectedModelsList.innerHTML = '';
}

function buildModelRowHtml(model, { selectable = false, selected = false } = {}) {
  const latTxt = model.latencyMs ? `⚡ ${providerManager.formatLatencyDisplay(model.latencyMs)}` : '';
  const iouPct = Number.isFinite(model.groundingIoU) && model.groundingIoU > 0
    ? `IoU ${Math.round(model.groundingIoU * 100)}%`
    : '';
  const showId = model.id && model.displayName && model.displayName.toLowerCase() !== model.id.toLowerCase();
  const classes = ['detected-model-row'];
  if (selectable) classes.push('is-clickable');
  if (selected) classes.push('is-selected');
  return `
    <div class="${classes.join(' ')}" ${selectable ? `data-select-model="${escapeHtml(model.id)}"` : ''}>
      <div class="detected-model-left">
        <span class="detected-model-name">${selected ? '✓ ' : ''}${escapeHtml(model.displayName || model.id)}</span>
        ${showId ? `<span class="detected-model-id">${escapeHtml(model.id)}</span>` : ''}
      </div>
      <div class="detected-model-pills">
        ${latTxt ? `<span class="model-pill-speed">${escapeHtml(latTxt)}</span>` : ''}
        ${iouPct ? `<span class="model-pill-iou">${escapeHtml(iouPct)}</span>` : ''}
      </div>
    </div>`;
}

async function renderDetectedModelsForSingle(providerId, apiKey) {
  if (!detectedModelsDetails || !detectedModelsList) return;
  if (!apiKey || !isProviderEnabled(providerId)) {
    hideDetectedModelsList();
    return;
  }
  const cached = await providerManager.getCachedProviderEntry(providerId, apiKey);
  const models = cached?.probed && Array.isArray(cached.models) ? cached.models : [];
  if (models.length === 0) {
    hideDetectedModelsList();
    return;
  }

  const currentChoice = modelSelect?.value || getSavedModelForProvider(providerId) || 'auto';
  if (detectedModelsTitle) detectedModelsTitle.textContent = 'Daftar Model Bisa Baca Gambar';
  if (detectedModelsBadge) detectedModelsBadge.textContent = `${models.length} Terdeteksi`;
  detectedModelsList.innerHTML =
    models
      .map(m => buildModelRowHtml(m, { selectable: true, selected: currentChoice === m.id }))
      .join('') +
    `<div class="detected-models-hint">Klik baris model untuk memilih langsung (klik ulang untuk kembali ke Auto).</div>`;
  detectedModelsDetails.style.display = 'block';
}

async function renderDetectedModelsForAutoAll() {
  if (!detectedModelsDetails || !detectedModelsList) return;
  const enabledKeys = getEnabledApiKeysMap();
  const entries = [];
  let totalModels = 0;

  for (const [pid, key] of Object.entries(enabledKeys)) {
    const cached = await providerManager.getCachedProviderEntry(pid, key);
    if (cached?.probed && Array.isArray(cached.models) && cached.models.length > 0) {
      totalModels += cached.models.length;
      entries.push({
        providerId: pid,
        label: providerManager.getProviderLabel(pid),
        models: cached.models
      });
    }
  }

  if (totalModels === 0) {
    hideDetectedModelsList();
    return;
  }

  if (detectedModelsTitle) detectedModelsTitle.textContent = 'Semua Model Bisa Baca Gambar';
  if (detectedModelsBadge) detectedModelsBadge.textContent = `${totalModels} Model`;
  detectedModelsList.innerHTML = entries
    .map(group => {
      const rows = group.models.map(m => buildModelRowHtml(m, { selectable: false })).join('');
      return `
        <div class="detected-model-group-head">
          <span>${escapeHtml(group.label)}</span>
          <span>${group.models.length} model</span>
        </div>
        ${rows}`;
    })
    .join('');
  detectedModelsDetails.style.display = 'block';
}

async function renderAutoAllStatus() {
  const enabledKeys = getEnabledApiKeysMap();
  const summaries = await providerManager.getConnectedProviderSummaries(enabledKeys);
  if (summaries.length === 0) {
    setModelStatus('Aktifkan minimal 1 provider yang memiliki API key untuk memakai mode Auto Semua Provider.', 'warning');
    hideDetectedModelsList();
    return;
  }

  const active = summaries.filter(s => s.hasCache && s.totalModels > 0);
  if (active.length === 0) {
    setModelStatus('Klik <strong>Deteksi Semua</strong> atau <strong>Save Settings</strong> untuk memverifikasi model pembaca gambar di provider aktif.', 'warning');
    hideDetectedModelsList();
    return;
  }

  const totalModels = active.reduce((acc, s) => acc + s.totalModels, 0);
  const fastest = active
    .map(s => s.fastestMs)
    .filter(ms => Number.isFinite(ms) && ms > 0)
    .sort((a, b) => a - b)[0];

  const fastTxt = fastest ? ` • tercepat ⚡ ${providerManager.formatLatencyDisplay(fastest)}` : '';
  setModelStatus(
    `Siap! <strong>${active.length}/${summaries.length}</strong> provider aktif • <strong>${totalModels}</strong> model pembaca gambar${escapeHtml(fastTxt)}.`,
    'success'
  );
  await renderDetectedModelsForAutoAll();
}

async function renderSingleProviderStatus(providerId, apiKey) {
  if (!isProviderEnabled(providerId)) {
    setModelStatus('Provider ini sedang <strong>dimatikan</strong>. Aktifkan toggle di atas bila ingin memakainya.', 'warning');
    hideDetectedModelsList();
    return;
  }
  if (!apiKey) {
    setModelStatus('Masukkan API key untuk mendeteksi otomatis semua model yang bisa baca gambar.', 'warning');
    hideDetectedModelsList();
    return;
  }

  const cached = await providerManager.getCachedProviderEntry(providerId, apiKey);
  if (cached && cached.models.length > 0 && cached.probed) {
    const summary = providerManager.buildSummaryText(cached);
    const age = providerManager.formatRelativeAge(cached.fetchedAt);
    setModelStatus(
      `<strong>Terverifikasi:</strong> ${escapeHtml(summary)}${age ? ` • ${escapeHtml(age)}` : ''}`,
      'success'
    );
    await renderDetectedModelsForSingle(providerId, apiKey);
  } else {
    setModelStatus(
      'Belum diverifikasi untuk API key ini. Klik <strong>Deteksi Model</strong> atau <strong>Save Settings</strong> untuk memindai seluruh model pembaca gambar.',
      'warning'
    );
    hideDetectedModelsList();
  }
}

async function triggerAutoDetectForCurrent({ force = false, silent = false } = {}) {
  const providerId = providerSelect.value;
  const isAutoAll = providerManager.isAutoAll(providerId);
  const mySeq = ++detectRunSeq;

  if (isAutoAll) {
    const enabledKeys = getEnabledApiKeysMap();
    const summaries = await providerManager.getConnectedProviderSummaries(enabledKeys);
    if (summaries.length === 0) {
      await renderAutoAllPanel();
      await renderAutoAllStatus();
      if (!silent) showToast('Aktifkan minimal 1 provider yang memiliki API key terlebih dahulu.', 'error');
      return null;
    }

    if (!force && summaries.every(s => s.hasCache && !s.stale && s.totalModels > 0)) {
      await renderAutoAllPanel();
      await renderAutoAllStatus();
      return { ok: true, fromCache: true };
    }

    setDetectingState(true, true);
    setModelStatus('Memindai & menguji model Vision (<30d) di provider yang diaktifkan...', 'loading');

    try {
      const res = await providerManager.discoverAllProviders(enabledKeys, {
        force,
        probe: true,
        onProgress: msg => {
          if (mySeq !== detectRunSeq || providerSelect.value !== AUTO_ALL_PROVIDER_ID) return;
          setModelStatus(escapeHtml(msg), 'loading');
        }
      });

      if (mySeq !== detectRunSeq || providerSelect.value !== AUTO_ALL_PROVIDER_ID) return res;

      await renderAutoAllPanel();
      if (res.ok) {
        await renderAutoAllStatus();
        if (!silent) showToast(`Deteksi selesai: ${res.summary}`, 'success');
      } else {
        setModelStatus(escapeHtml(res.error || 'Gagal memverifikasi provider.'), 'error');
        hideDetectedModelsList();
        if (!silent) showToast(res.error || 'Gagal mendeteksi model Vision.', 'error');
      }
      return res;
    } finally {
      if (mySeq === detectRunSeq) setDetectingState(false, true);
    }
  }

  // Provider tunggal
  if (!isProviderEnabled(providerId)) {
    await renderSingleProviderStatus(providerId, getCurrentApiKey());
    if (!silent) showToast(`${providerManager.getProviderLabel(providerId)} sedang dimatikan. Aktifkan toggle dulu.`, 'error');
    return null;
  }
  const apiKey = getCurrentApiKey();
  if (!apiKey) {
    updateApiKeyStatus('', '');
    await renderModelDropdown(providerId, '');
    await renderSingleProviderStatus(providerId, '');
    return null;
  }

  if (!force) {
    const cached = await providerManager.getCachedProviderEntry(providerId, apiKey);
    if (cached && !cached.stale && cached.models.length > 0 && cached.probed) {
      await renderModelDropdown(providerId, apiKey, modelSelect?.value || getSavedModelForProvider(providerId));
      await renderSingleProviderStatus(providerId, apiKey);
      updateApiKeyStatus('API key valid & model Vision siap dipakai.', 'success');
      return { ok: true, fromCache: true, models: cached.models };
    }
  }

  setDetectingState(true, false);
  updateApiKeyStatus('Memeriksa API key & menguji model Vision (<30d)...', '');
  setModelStatus('Mengambil daftar model Vision dari server provider...', 'loading');

  try {
    const prevModel = modelSelect?.value || getSavedModelForProvider(providerId) || 'auto';
    const res = await providerManager.discoverProviderModels(providerId, apiKey, {
      force,
      probe: true,
      onProgress: msg => {
        if (mySeq !== detectRunSeq || providerSelect.value !== providerId) return;
        setModelStatus(escapeHtml(msg), 'loading');
      }
    });

    if (
      mySeq !== detectRunSeq ||
      providerSelect.value !== providerId ||
      getCurrentApiKey() !== apiKey
    ) {
      return res;
    }

    if (res.ok && res.models.length > 0) {
      const stillValid =
        prevModel === 'auto' ||
        prevModel === 'auto_round_robin' ||
        res.models.some(m => m.id === prevModel);
      await renderModelDropdown(providerId, apiKey, stillValid ? prevModel : 'auto');
      await renderSingleProviderStatus(providerId, apiKey);
      updateApiKeyStatus('API key valid & model Vision terverifikasi.', 'success');
      if (!silent) showToast(`Berhasil! ${res.summary}`, 'success');
    } else {
      await renderModelDropdown(providerId, apiKey, 'auto');
      setModelStatus(escapeHtml(res.error || 'Tidak ditemukan model pembaca gambar aktif.'), 'error');
      hideDetectedModelsList();
      updateApiKeyStatus(
        res.authFailed ? 'API key ditolak oleh provider.' : 'Gagal menemukan model pembaca gambar aktif.',
        'error'
      );
      if (!silent) showToast(res.error || 'Deteksi model gagal.', 'error');
    }

    return res;
  } catch (error) {
    console.error('Model detection error:', error);
    if (mySeq === detectRunSeq) {
      setModelStatus(escapeHtml(error.message || 'Gagal mendeteksi model.'), 'error');
      hideDetectedModelsList();
      updateApiKeyStatus('Koneksi ke provider gagal.', 'error');
    }
    return { ok: false, error: error.message };
  } finally {
    if (mySeq === detectRunSeq) setDetectingState(false, false);
  }
}

function scheduleModelCheck() {
  window.clearTimeout(detectDebounceTimer);
  detectDebounceTimer = window.setTimeout(() => {
    triggerAutoDetectForCurrent({ force: false, silent: true }).catch(err => {
      console.error('Scheduled detect error:', err);
    });
  }, MODEL_CHECK_DELAY_MS);
}

function setupEventListeners() {
  providerSelect?.addEventListener('change', async () => {
    window.clearTimeout(detectDebounceTimer);
    detectRunSeq++;
    await updateProviderUi(providerSelect.value);
    await triggerAutoDetectForCurrent({ force: false, silent: true });
  });

  toggleApiKeyBtn?.addEventListener('click', event => {
    event.preventDefault();
    apiKeyInput.type = apiKeyInput.type === 'password' ? 'text' : 'password';
  });

  deleteApiKeyBtn?.addEventListener('click', handleDeleteApiKey);

  providerEnabledToggle?.addEventListener('change', () => {
    void setProviderEnabled(providerSelect.value, providerEnabledToggle.checked);
  });

  document.addEventListener('change', event => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.dataset.toggleProvider) {
      void setProviderEnabled(target.dataset.toggleProvider, target.checked);
    }
  });

  detectModelsBtn?.addEventListener('click', async () => {
    const providerId = providerSelect.value;
    if (!providerManager.isAutoAll(providerId) && !isProviderEnabled(providerId)) {
      showToast(`${providerManager.getProviderLabel(providerId)} sedang dimatikan. Aktifkan toggle terlebih dahulu.`, 'error');
      return;
    }
    if (!providerManager.isAutoAll(providerId)) {
      const key = getCurrentApiKey();
      if (!key) {
        showToast('Masukkan API key terlebih dahulu.', 'error');
        apiKeyInput?.focus();
        return;
      }
      // Auto-simpan API key saat klik Deteksi Model agar tidak hilang
      if (apiKeys[providerId] !== key) {
        await saveApiKey(providerId, key);
        apiKeys[providerId] = key;
        refreshProviderSelectLabels();
        renderProviderManagerList();
        updateDeleteButtonState(true);
      }
    }
    void triggerAutoDetectForCurrent({ force: true, silent: false });
  });

  modelSelect?.addEventListener('change', () => {
    const pid = providerSelect.value;
    if (!providerManager.isAutoAll(pid)) {
      void renderDetectedModelsForSingle(pid, getCurrentApiKey());
    }
  });

  detectedModelsList?.addEventListener('click', event => {
    const row = event.target instanceof Element ? event.target.closest('[data-select-model]') : null;
    if (!row || !modelSelect) return;
    const pid = providerSelect.value;
    if (providerManager.isAutoAll(pid)) return;
    const chosenId = row.getAttribute('data-select-model');
    if (!chosenId) return;
    const nextVal = modelSelect.value === chosenId ? 'auto' : chosenId;
    if (Array.from(modelSelect.options).some(opt => opt.value === nextVal)) {
      modelSelect.value = nextVal;
      void renderDetectedModelsForSingle(pid, getCurrentApiKey());
    }
  });

  apiKeyInput?.addEventListener('input', () => {
    window.clearTimeout(detectDebounceTimer);
    detectRunSeq++;
    const key = sanitizeApiKey(apiKeyInput.value);
    if (key) {
      const fmt = validateApiKeyFormat(providerSelect.value, key);
      if (!fmt.ok) {
        updateApiKeyStatus(fmt.message, 'warning');
      } else {
        updateApiKeyStatus('API key terdeteksi. Menunggu pengecekan model Vision...', '');
      }
      scheduleModelCheck();
      return;
    }

    updateApiKeyStatus('', '');
    setModelStatus('Masukkan API key untuk mendeteksi otomatis semua model yang bisa baca gambar.', 'warning');
    hideDetectedModelsList();
  });

  saveButton?.addEventListener('click', handleSaveSettings);
}

async function handleSaveSettings() {
  window.clearTimeout(detectDebounceTimer);

  try {
    saveButton.disabled = true;
    saveButton.textContent = 'Verifikasi & Menyimpan...';

    const providerId = providerSelect.value;
    const isAutoAll = providerManager.isAutoAll(providerId);
    const mode = modeText?.checked ? 'text' : 'ocr';

    if (isAutoAll) {
      const summaries = await providerManager.getConnectedProviderSummaries(getEnabledApiKeysMap());
      if (summaries.length === 0) {
        showToast('Aktifkan minimal 1 provider yang memiliki API key terlebih dahulu.', 'error');
        return;
      }

      const detectRes = await triggerAutoDetectForCurrent({ force: false, silent: true });
      if (detectRes && !detectRes.ok) {
        showToast(detectRes.error || 'Gagal memverifikasi provider aktif.', 'error');
        return;
      }

      const chosenModel = modelSelect?.value === 'auto_round_robin' ? 'auto_round_robin' : 'auto';
      const newSettings = {
        ...currentSettings,
        targetLanguage: targetLanguageSelect.value,
        mode,
        provider: AUTO_ALL_PROVIDER_ID,
        model: chosenModel,
        providerModels: {
          ...(currentSettings.providerModels || {}),
          [AUTO_ALL_PROVIDER_ID]: chosenModel
        }
      };

      await saveSettings(newSettings);
      currentSettings = newSettings;
      showToast('Settings tersimpan. Auto Multi-Provider Vision siap dipakai!', 'success');
      return;
    }

    const apiKey = sanitizeApiKey(apiKeyInput.value);
    if (apiKey !== apiKeyInput.value) {
      apiKeyInput.value = apiKey;
    }

    if (apiKey) {
      const fmt = validateApiKeyFormat(providerId, apiKey);
      if (!fmt.ok) {
        updateApiKeyStatus(fmt.message, 'warning');
      }
      await saveApiKey(providerId, apiKey);
      apiKeys[providerId] = apiKey;
      refreshProviderSelectLabels();
      renderProviderManagerList();
    }

    updateDeleteButtonState(Boolean(apiKeys[providerId]));

    // Pastikan model Vision terdeteksi & terverifikasi jika API key terisi
    let detectRes = null;
    if (apiKey) {
      detectRes = await triggerAutoDetectForCurrent({ force: false, silent: true });
    }

    let selectedModel = modelSelect?.value || 'auto';
    if (
      detectRes?.ok &&
      Array.isArray(detectRes.models) &&
      selectedModel !== 'auto' &&
      selectedModel !== 'auto_round_robin' &&
      !detectRes.models.some(m => m.id === selectedModel)
    ) {
      selectedModel = 'auto';
    }

    const newSettings = {
      ...currentSettings,
      targetLanguage: targetLanguageSelect.value,
      mode,
      provider: providerId,
      model: selectedModel,
      providerModels: {
        ...(currentSettings.providerModels || {}),
        [providerId]: selectedModel
      }
    };

    await saveSettings(newSettings);
    currentSettings = newSettings;

    if (!isProviderEnabled(providerId)) {
      showToast('Settings tersimpan (provider ini sedang dimatikan).', 'info');
    } else if (apiKey && detectRes && !detectRes.ok) {
      showToast(`Settings tersimpan, tapi deteksi gagal: ${detectRes.error}`, 'error');
    } else {
      showToast('Settings tersimpan. Model Vision tercepat siap dipakai!', 'success');
    }
  } catch (error) {
    console.error('Save settings error:', error);
    showToast(error.message || 'Failed to save settings.', 'error');
  } finally {
    saveButton.disabled = false;
    saveButton.textContent = 'Save Settings';
  }
}

async function handleDeleteApiKey() {
  const providerId = providerSelect.value;
  if (!providerId || providerManager.isAutoAll(providerId)) return;

  const confirmed = confirm(
    `Hapus API key untuk ${providerManager.getProviderInfo(providerId)?.name || providerId}? Kamu perlu memasukkan ulang key untuk memakai provider ini.`
  );
  if (!confirmed) return;

  try {
    deleteApiKeyBtn.disabled = true;
    await deleteApiKey(providerId);
    await providerManager.clearModelCache(providerId);
    delete apiKeys[providerId];
    apiKeyInput.value = '';
    refreshProviderSelectLabels();
    renderProviderManagerList();
    updateApiKeyStatus('API key dihapus.', 'warning');
    await renderModelDropdown(providerId, '', 'auto');
    await renderSingleProviderStatus(providerId, '');
    updateDeleteButtonState(false);
    showToast('API key berhasil dihapus.', 'success');
  } catch (error) {
    console.error('Delete API key error:', error);
    showToast(error.message || 'Gagal menghapus API key.', 'error');
    updateDeleteButtonState(Boolean(apiKeys[providerId]));
  }
}

function showToast(message, type = 'info') {
  if (!toastMessage) return;
  toastMessage.textContent = message;
  toastMessage.className = `show ${type}`;
  window.setTimeout(() => {
    toastMessage.className = '';
  }, 3200);
}

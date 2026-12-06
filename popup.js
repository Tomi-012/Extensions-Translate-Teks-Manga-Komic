import {
  getSettings,
  saveSettings,
  saveApiKey,
  getApiKeys,
  deleteApiKey,
  sanitizeApiKey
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

let currentSettings = {};
let apiKeys = {};
let detectRunSeq = 0;
let detectDebounceTimer = null;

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

function populateProviders() {
  providerSelect.innerHTML = '';
  Object.values(providerManager.getAllProviders()).forEach(provider => {
    const option = document.createElement('option');
    option.value = provider.id;
    const hasKey = !provider.isAutoAll && Boolean(apiKeys[provider.id]);
    option.textContent = hasKey ? `${provider.name} ✓` : provider.name;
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

  const verifiedCount = summaries.filter(s => s.hasCache && s.totalModels > 0).length;
  const totalModels = summaries.reduce((sum, s) => sum + (s.totalModels || 0), 0);

  const rowsHtml = summaries
    .map(s => {
      const ok = s.hasCache && s.totalModels > 0;
      const metaText = ok
        ? `${s.totalModels} Vision${s.fastestMs ? ` • ⚡ ${providerManager.formatLatencyDisplay(s.fastestMs)}` : ''}`
        : 'Belum diverifikasi';
      return `
        <div class="auto-all-row">
          <div class="auto-all-row-left">
            <span class="auto-all-dot ${ok ? 'ok' : ''}"></span>
            <span class="auto-all-name">${escapeHtml(s.label)}</span>
          </div>
          <span class="auto-all-meta">${escapeHtml(metaText)}</span>
        </div>`;
    })
    .join('');

  autoAllPanel.innerHTML = `
    <div class="auto-all-head">
      <span>Provider Aktif (${summaries.length})</span>
      <span class="auto-all-sub">${verifiedCount} siap • ${totalModels} model Vision</span>
    </div>
    ${rowsHtml}`;
}

async function renderAutoAllStatus() {
  const summaries = await providerManager.getConnectedProviderSummaries(apiKeys);
  if (summaries.length === 0) {
    setModelStatus('Isi minimal 1 API key provider terlebih dahulu untuk memakai mode Auto Semua Provider.', 'warning');
    return;
  }

  const active = summaries.filter(s => s.hasCache && s.totalModels > 0);
  if (active.length === 0) {
    setModelStatus('Klik <strong>Deteksi Semua</strong> atau <strong>Save Settings</strong> untuk memverifikasi model Vision (<30d) di seluruh provider.', 'warning');
    return;
  }

  const totalModels = active.reduce((acc, s) => acc + s.totalModels, 0);
  const fastest = active
    .map(s => s.fastestMs)
    .filter(ms => Number.isFinite(ms) && ms > 0)
    .sort((a, b) => a - b)[0];

  const fastTxt = fastest ? ` • tercepat ⚡ ${providerManager.formatLatencyDisplay(fastest)}` : '';
  setModelStatus(
    `Siap! <strong>${active.length}/${summaries.length}</strong> provider aktif • <strong>${totalModels}</strong> model Vision (&lt;30d)${escapeHtml(fastTxt)}.`,
    'success'
  );
}

async function renderSingleProviderStatus(providerId, apiKey) {
  if (!apiKey) {
    setModelStatus('Masukkan API key untuk mendeteksi otomatis model Vision (<30d) yang aktif.', 'warning');
    return;
  }

  const cached = await providerManager.getCachedProviderEntry(providerId, apiKey);
  if (cached && cached.models.length > 0 && cached.probed) {
    const summary = providerManager.buildSummaryText(cached);
    const age = providerManager.formatRelativeAge(cached.fetchedAt);
    const topNames = cached.models
      .slice(0, 3)
      .map(m => `${m.displayName} (${providerManager.formatLatencyDisplay(m.latencyMs)})`)
      .join(', ');
    setModelStatus(
      `<strong>Terverifikasi:</strong> ${escapeHtml(summary)}${age ? ` • ${escapeHtml(age)}` : ''}` +
        (topNames ? `<small>Tercepat: ${escapeHtml(topNames)}</small>` : ''),
      'success'
    );
  } else {
    setModelStatus(
      'Belum diverifikasi untuk API key ini. Klik <strong>Deteksi Model</strong> atau <strong>Save Settings</strong> (uji baca gambar &lt; 30d).',
      'warning'
    );
  }
}

async function triggerAutoDetectForCurrent({ force = false, silent = false } = {}) {
  const providerId = providerSelect.value;
  const isAutoAll = providerManager.isAutoAll(providerId);
  const mySeq = ++detectRunSeq;

  if (isAutoAll) {
    const summaries = await providerManager.getConnectedProviderSummaries(apiKeys);
    if (summaries.length === 0) {
      await renderAutoAllPanel();
      await renderAutoAllStatus();
      if (!silent) showToast('Isi minimal 1 API key provider terlebih dahulu.', 'error');
      return null;
    }

    if (!force && summaries.every(s => s.hasCache && !s.stale && s.totalModels > 0)) {
      await renderAutoAllPanel();
      await renderAutoAllStatus();
      return { ok: true, fromCache: true };
    }

    setDetectingState(true, true);
    setModelStatus('Memindai & menguji model Vision (<30d) di seluruh provider tersambung...', 'loading');

    try {
      const res = await providerManager.discoverAllProviders(apiKeys, {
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
        if (!silent) showToast(res.error || 'Gagal mendeteksi model Vision.', 'error');
      }
      return res;
    } finally {
      if (mySeq === detectRunSeq) setDetectingState(false, true);
    }
  }

  // Provider tunggal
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
      setModelStatus(escapeHtml(res.error || 'Tidak ditemukan model Vision aktif (<30d).'), 'error');
      updateApiKeyStatus(
        res.authFailed ? 'API key ditolak oleh provider.' : 'Gagal menemukan model Vision aktif.',
        'error'
      );
      if (!silent) showToast(res.error || 'Deteksi model gagal.', 'error');
    }

    return res;
  } catch (error) {
    console.error('Model detection error:', error);
    if (mySeq === detectRunSeq) {
      setModelStatus(escapeHtml(error.message || 'Gagal mendeteksi model.'), 'error');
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

  detectModelsBtn?.addEventListener('click', () => {
    const providerId = providerSelect.value;
    if (!providerManager.isAutoAll(providerId) && !getCurrentApiKey()) {
      showToast('Masukkan API key terlebih dahulu.', 'error');
      apiKeyInput?.focus();
      return;
    }
    void triggerAutoDetectForCurrent({ force: true, silent: false });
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
    setModelStatus('Masukkan API key untuk mendeteksi otomatis model Vision (<30d) yang aktif.', 'warning');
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
      const summaries = await providerManager.getConnectedProviderSummaries(apiKeys);
      if (summaries.length === 0) {
        showToast('Belum ada provider yang memiliki API key. Simpan minimal 1 provider dulu.', 'error');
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

    if (apiKey && detectRes && !detectRes.ok) {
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

import { getSettings, saveSettings, saveApiKey, getApiKeys, deleteApiKey } from './utils/storage.js';
import { LANGUAGES } from './utils/constants.js';
import * as providerManager from './providers/provider-manager.js';

let targetLanguageSelect;
let providerSelect;
let providerInfo;
let modeOcr;
let modeText;
let apiKeyInput;
let toggleApiKeyBtn;
let deleteApiKeyBtn;
let apiKeyStatus;
let saveButton;
let getApiKeyLink;
let toastMessage;
let modelStatusDiv;

let currentSettings = {};
let apiKeys = {};

const MODEL_CHECK_DELAY_MS = 1200;

// Expected API key format hints per provider (warning only, not blocking)
const API_KEY_FORMAT = {
    '9router': { prefix: 'sk-', minLength: 10, hint: 'API key 9Router biasanya diawali "sk-".' },
    'openrouter': { prefix: 'sk-or-', minLength: 20, hint: 'API key OpenRouter biasanya diawali "sk-or-".' },
    'groq': { prefix: 'gsk_', minLength: 20, hint: 'API key Groq biasanya diawali "gsk_".' },
    'huggingface': { prefix: 'hf_', minLength: 20, hint: 'HuggingFace token biasanya diawali "hf_".' },
    'glm-cn': { minLength: 30, hint: 'API key GLM (bigmodel.cn) biasanya panjang & berformat "id.secret".' },
    'glm-global': { minLength: 30, hint: 'API key Z.AI biasanya panjang & berformat "id.secret".' },
    'sambanova': { minLength: 20, hint: 'API key SambaNova biasanya panjang lebih dari 20 karakter.' }
};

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
  apiKeyInput = document.getElementById('api-key-input');
  toggleApiKeyBtn = document.getElementById('toggle-api-key');
  deleteApiKeyBtn = document.getElementById('delete-api-key');
  apiKeyStatus = document.getElementById('api-key-status');
  getApiKeyLink = document.getElementById('get-api-key-link');
  saveButton = document.getElementById('save-button');
  toastMessage = document.getElementById('toast-message');

  modelStatusDiv = document.getElementById('model-status');
  if (!modelStatusDiv) {
    modelStatusDiv = document.createElement('div');
    modelStatusDiv.id = 'model-status';
    modelStatusDiv.className = 'model-status';
    if (apiKeyStatus?.parentNode) {
      apiKeyStatus.parentNode.insertBefore(modelStatusDiv, apiKeyStatus.nextSibling);
    }
  }

  try {
    currentSettings = await getSettings();
    apiKeys = await getApiKeys();

    populateLanguages();
    populateProviders();
    loadSavedSettings();
    setupEventListeners();
    await checkAvailableModels();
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
    option.textContent = provider.name;
    providerSelect.appendChild(option);
  });
}

function loadSavedSettings() {
  targetLanguageSelect.value = currentSettings.targetLanguage || 'id';

  // Mode is exclusive: either 'ocr' (image) or 'text'. Default 'ocr'.
  // Backward-compat: if legacy textMode=true was saved, honor it once.
  const savedMode = currentSettings.mode
    || (currentSettings.textMode === true ? 'text' : 'ocr');
  if (modeOcr) modeOcr.checked = savedMode !== 'text';
  if (modeText) modeText.checked = savedMode === 'text';

  const savedProvider = currentSettings.provider || 'openrouter';
  providerSelect.value = savedProvider;
  updateProviderInfo(savedProvider);
}

function updateProviderInfo(providerId) {
  const provider = providerManager.getProviderInfo(providerId);
  if (!provider) return;

  if (getApiKeyLink) {
    getApiKeyLink.href = provider.tutorialUrl || '#';
  }

  if (providerInfo) {
    providerInfo.textContent = provider.info || '';
  }

  const savedKey = apiKeys[providerId] || '';
  apiKeyInput.value = savedKey;
  updateDeleteButtonState(Boolean(savedKey));

  if (savedKey) {
    updateApiKeyStatus('API key tersimpan lokal. Klik Save bila Anda mengubahnya.', 'success');
  } else {
    updateApiKeyStatus('', '');
    clearModelStatus();
  }
}

function updateDeleteButtonState(hasSavedKey) {
  if (!deleteApiKeyBtn) return;
  deleteApiKeyBtn.disabled = !hasSavedKey;
  deleteApiKeyBtn.title = hasSavedKey
    ? 'Hapus API key tersimpan untuk provider ini'
    : 'Tidak ada API key tersimpan untuk provider ini';
}

function getCurrentApiKey() {
  return apiKeyInput?.value.trim() || apiKeys[providerSelect.value] || '';
}

function updateApiKeyStatus(message = '', type = '') {
  if (!apiKeyStatus) return;

  apiKeyStatus.textContent = message;
  apiKeyStatus.className = type ? `status-text ${type}` : 'status-text';
}

function clearModelStatus() {
  if (!modelStatusDiv) return;
  modelStatusDiv.textContent = '';
  modelStatusDiv.className = 'model-status';
}

async function checkAvailableModels() {
  const providerId = providerSelect.value;
  const apiKey = getCurrentApiKey();

  if (!modelStatusDiv) return;

  if (!apiKey) {
    updateApiKeyStatus('', '');
    modelStatusDiv.textContent = 'Masukkan API key untuk mengecek koneksi provider.';
    modelStatusDiv.className = 'model-status warning';
    return;
  }

  updateApiKeyStatus('Memeriksa API key dan model yang tersedia...', '');
  modelStatusDiv.textContent = 'Checking provider connection...';
  modelStatusDiv.className = 'model-status loading';

  try {
    const probe = await providerManager.checkConnection(providerId, apiKey);
    if (!probe.ok) {
      throw new Error(probe.message || 'API key tidak valid atau provider menolak koneksi.');
    }

    const models = Array.isArray(probe.models) && probe.models.length > 0
      ? probe.models
      : await providerManager.getAllModels(providerId, apiKey);

    if (!Array.isArray(models) || models.length === 0) {
      throw new Error('Provider terhubung, tetapi tidak ada model chat yang bisa dipakai.');
    }

    const liveModels = models.filter(model => model.source === 'live');
    const visionModels = models.filter(model => model.vision || model.type === 'vision');
    const exampleModels = models.slice(0, 4).map(model => model.id.split('/').pop()).join(', ');
    const warningMap = {
      billing: 'API key diterima, tetapi provider menolak request karena billing/saldo.',
      rate_limit: 'API key valid, tetapi rate limit atau kuota provider sedang bermasalah.',
      model: 'API key valid, tetapi model default provider tidak aktif. Model fallback tetap bisa dipakai.',
      partial: 'API key valid, tetapi test request provider tidak stabil. Model fallback tetap disiapkan.'
    };
    const isWarningState = ['billing', 'rate_limit', 'model', 'partial'].includes(probe.kind);

    if (liveModels.length > 0) {
      modelStatusDiv.innerHTML = `Connected. <strong>${liveModels.length}</strong> model ditemukan dari API.`;
    } else {
      modelStatusDiv.innerHTML = `Connected. Menggunakan <strong>${models.length}</strong> model fallback kurasi.`;
    }

    if (isWarningState && warningMap[probe.kind]) {
      modelStatusDiv.innerHTML += `<br><small>${warningMap[probe.kind]}</small>`;
    }

    if (visionModels.length > 0) {
      modelStatusDiv.innerHTML += `<br><small>${visionModels.length} model mendukung vision/OCR.</small>`;
    } else {
      modelStatusDiv.innerHTML += '<br><small>Provider ini hanya punya model text untuk token Anda.</small>';
    }

    if (exampleModels) {
      modelStatusDiv.innerHTML += `<br><small>Contoh: ${exampleModels}</small>`;
    }

    modelStatusDiv.className = isWarningState ? 'model-status warning' : 'model-status success';

    if (probe.kind === 'billing') {
      updateApiKeyStatus('API key valid, tapi billing/saldo provider bermasalah.', 'warning');
    } else if (probe.kind === 'rate_limit') {
      updateApiKeyStatus('API key valid, tapi kuota/rate limit provider sedang kena.', 'warning');
    } else if (probe.kind === 'model' || probe.kind === 'partial') {
      updateApiKeyStatus('API key valid, tetapi model/provider perlu fallback.', 'warning');
    } else {
      updateApiKeyStatus('API key valid dan siap dipakai.', 'success');
    }
  } catch (error) {
    console.error('Model check error:', error);
    modelStatusDiv.textContent = error.message;
    modelStatusDiv.className = 'model-status error';
    updateApiKeyStatus('Koneksi ke provider gagal.', 'error');
  }
}

function scheduleModelCheck() {
  window.clearTimeout(window.modelCheckTimeout);
  window.modelCheckTimeout = window.setTimeout(() => {
    checkAvailableModels().catch(error => {
      console.error('Scheduled model check error:', error);
    });
  }, MODEL_CHECK_DELAY_MS);
}

function setupEventListeners() {
  providerSelect?.addEventListener('change', async () => {
    updateProviderInfo(providerSelect.value);
    await checkAvailableModels();
  });

  toggleApiKeyBtn?.addEventListener('click', event => {
    event.preventDefault();
    apiKeyInput.type = apiKeyInput.type === 'password' ? 'text' : 'password';
  });

  deleteApiKeyBtn?.addEventListener('click', handleDeleteApiKey);

  apiKeyInput?.addEventListener('input', () => {
    if (apiKeyInput.value.trim()) {
      updateApiKeyStatus('API key terdeteksi. Menunggu pengecekan koneksi...', '');
      scheduleModelCheck();
      return;
    }

    updateApiKeyStatus('', '');
    clearModelStatus();
  });

  saveButton?.addEventListener('click', handleSaveSettings);
}

async function handleSaveSettings() {
  try {
    saveButton.disabled = true;
    saveButton.textContent = 'Saving...';

    const providerId = providerSelect.value;
    const apiKey = apiKeyInput.value.trim();

    // Single exclusive mode: 'ocr' or 'text' (radio group).
    const mode = modeText?.checked ? 'text' : 'ocr';

    // Warn if key format looks wrong (does not block save)
    if (apiKey) {
      const formatCheck = validateApiKeyFormat(providerId, apiKey);
      if (!formatCheck.ok) {
        updateApiKeyStatus(formatCheck.message, 'warning');
      }
    }

    const newSettings = {
      ...currentSettings,
      targetLanguage: targetLanguageSelect.value,
      mode,
      provider: providerId,
      model: 'auto'
    };

    await saveSettings(newSettings);

    if (apiKey) {
      await saveApiKey(providerId, apiKey);
      apiKeys[providerId] = apiKey;
    }
    updateDeleteButtonState(Boolean(apiKeys[providerId]));

    currentSettings = newSettings;
    await checkAvailableModels();
    showToast('Settings saved. Provider is ready.', 'success');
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
  if (!providerId) return;

  const confirmed = confirm(`Hapus API key untuk ${providerManager.getProviderInfo(providerId)?.name || providerId}? Kamu perlu memasukkan ulang key untuk memakai provider ini.`);
  if (!confirmed) return;

  try {
    deleteApiKeyBtn.disabled = true;
    await deleteApiKey(providerId);
    delete apiKeys[providerId];
    apiKeyInput.value = '';
    updateApiKeyStatus('API key dihapus.', 'warning');
    clearModelStatus();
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
  }, 3000);
}

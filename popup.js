// Screen Translator Pro - Popup Script
// Dynamic Model Selection with Provider Status

import { getSettings, saveSettings, getApiKey, saveApiKey, getApiKeys } from './utils/storage.js';
import { LANGUAGES, PROVIDERS } from '../utils/constants.js';
import * as providerManager from './providers/provider-manager.js';

// DOM Elements
let targetLanguageSelect, providerSelect, providerInfo;
let modeOcr, modeText;
let apiKeyInput, toggleApiKeyBtn, apiKeyStatus;
let saveButton, getApiKeyLink, toastMessage;
let modelStatusDiv;

// State
let currentSettings = {};
let apiKeys = {};

document.addEventListener('DOMContentLoaded', init);

async function init() {
  // Get DOM elements
  targetLanguageSelect = document.getElementById('target-language');
  providerSelect = document.getElementById('provider-select');
  providerInfo = document.getElementById('provider-info');

  modeOcr = document.getElementById('mode-ocr');
  modeText = document.getElementById('mode-text');

  apiKeyInput = document.getElementById('api-key-input');
  toggleApiKeyBtn = document.getElementById('toggle-api-key');
  apiKeyStatus = document.getElementById('api-key-status');
  getApiKeyLink = document.getElementById('get-api-key-link');
  saveButton = document.getElementById('save-button');
  toastMessage = document.getElementById('toast-message');

  // Create model status element if not exists
  modelStatusDiv = document.getElementById('model-status');
  if (!modelStatusDiv) {
    modelStatusDiv = document.createElement('div');
    modelStatusDiv.id = 'model-status';
    modelStatusDiv.className = 'model-status';
    
    // Insert after API key status
    if (apiKeyStatus && apiKeyStatus.parentNode) {
      apiKeyStatus.parentNode.insertBefore(modelStatusDiv, apiKeyStatus.nextSibling);
    }
  }

  try {
    currentSettings = await getSettings();
    apiKeys = await getApiKeys();

    // 1. Populate Lists
    populateLanguages();
    populateProviders();

    // 2. Load Settings
    loadSavedSettings();

    setupEventListeners();
    
    // 3. Check available models if API key exists
    await checkAvailableModels();

  } catch (error) {
    console.error('Popup init error:', error);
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
  const providers = providerManager.getAllProviders();
  Object.values(providers).forEach(provider => {
    const option = document.createElement('option');
    option.value = provider.id;
    option.textContent = provider.name;
    providerSelect.appendChild(option);
  });
}

function loadSavedSettings() {
  // Lang
  if (currentSettings.targetLanguage) {
    targetLanguageSelect.value = currentSettings.targetLanguage;
  } else {
    targetLanguageSelect.value = 'id';
  }

  // Modes
  if (modeOcr) modeOcr.checked = currentSettings.ocrMode !== false;
  if (modeText) modeText.checked = currentSettings.textMode !== false;

  // Provider
  const savedProvider = currentSettings.provider || 'openrouter';
  providerSelect.value = savedProvider;

  // Key info
  updateProviderInfo(savedProvider);
}

function updateProviderInfo(providerId) {
  const provider = PROVIDERS[Object.keys(PROVIDERS).find(k => PROVIDERS[k].id === providerId)];
  if (!provider) return;

  // Updates link
  if (getApiKeyLink) {
    getApiKeyLink.href = provider.tutorialUrl || '#';
  }

  // Update info text
  if (providerInfo) {
    providerInfo.textContent = provider.info || '';
  }

  // API Key input
  if (apiKeys[providerId]) {
    apiKeyInput.value = apiKeys[providerId];
    validateApiKeyDisplay(true);
  } else {
    apiKeyInput.value = '';
    apiKeyStatus.textContent = '';
    if (modelStatusDiv) modelStatusDiv.textContent = '';
  }
}

async function checkAvailableModels() {
  const providerId = providerSelect.value;
  const apiKey = apiKeys[providerId];
  const provider = PROVIDERS[Object.keys(PROVIDERS).find(k => PROVIDERS[k].id === providerId)];
  
  if (!modelStatusDiv) return;
  
  if (!apiKey) {
    modelStatusDiv.textContent = '⚠️ Please enter API Key';
    modelStatusDiv.className = 'model-status warning';
    return;
  }
  
  modelStatusDiv.textContent = '🔄 Checking available models...';
  modelStatusDiv.className = 'model-status loading';
  
  try {
    const models = await providerManager.getAvailableModels(providerId, apiKey);
    
    // Get fallback info
    let fallbackText = '';
    if (provider && !provider.supportsVision && providerId === 'huggingface') {
      fallbackText = ' (Text only)';
    }
    
    if (models && models.length > 0) {
      // Count vision models
      const visionModels = models.filter(m => {
        const id = (m.id || m.model || '').toLowerCase();
        return id.includes('vision') || id.includes('gemini') || id.includes('gpt-4o') || 
               id.includes('claude-3') || id.includes('glm-4v') || id.includes('vl');
      });
      
      modelStatusDiv.innerHTML = `✅ <strong>${models.length}</strong> models found${fallbackText}`;
      modelStatusDiv.className = 'model-status success';
      
      // Show vision models info
      if (visionModels.length > 0) {
        const examples = visionModels.slice(0, 2).map(m => {
          const id = m.id || m.model;
          return id.split('/').pop();
        }).join(', ');
        modelStatusDiv.innerHTML += `<br><small>Vision models: ${examples}${visionModels.length > 2 ? '...' : ''}</small>`;
      } else if (provider && provider.supportsVision) {
        modelStatusDiv.innerHTML += `<br><small>Will use fallback vision model</small>`;
      }
    } else {
      // No models fetched, will use fallback
      if (provider && !provider.supportsVision) {
        modelStatusDiv.innerHTML = `⚠️ ${provider.name} doesn't support image translation${fallbackText}`;
        modelStatusDiv.className = 'model-status warning';
      } else {
        modelStatusDiv.innerHTML = `ℹ️ Will use default models (auto-selected)`;
        modelStatusDiv.className = 'model-status info';
      }
    }
  } catch (error) {
    modelStatusDiv.textContent = '⚠️ ' + error.message;
    modelStatusDiv.className = 'model-status error';
  }
}

function setupEventListeners() {
  if (providerSelect) {
    providerSelect.addEventListener('change', async () => {
      const providerId = providerSelect.value;
      updateProviderInfo(providerId);
      await checkAvailableModels();
    });
  }

  if (toggleApiKeyBtn) {
    toggleApiKeyBtn.addEventListener('click', (e) => {
      e.preventDefault();
      apiKeyInput.type = apiKeyInput.type === 'password' ? 'text' : 'password';
    });
  }

  if (apiKeyInput) {
    apiKeyInput.addEventListener('input', () => {
      validateApiKeyDisplay(false);
      // Debounce model check
      clearTimeout(window.modelCheckTimeout);
      window.modelCheckTimeout = setTimeout(checkAvailableModels, 1000);
    });
  }

  if (saveButton) {
    saveButton.addEventListener('click', handleSaveSettings);
  }
}

function validateApiKeyDisplay(isValid) {
  if (!apiKeyStatus || !apiKeyInput) return;

  if (apiKeyInput.value.length === 0) {
    apiKeyStatus.textContent = '';
    apiKeyStatus.className = 'status-text';
    return;
  }

  if (isValid || apiKeyInput.value.length > 8) {
    apiKeyStatus.textContent = '✓ API Key saved';
    apiKeyStatus.className = 'status-text success';
  }
}

async function handleSaveSettings() {
  try {
    saveButton.disabled = true;
    saveButton.textContent = 'Saving...';

    const providerId = providerSelect.value;

    const newSettings = {
      ...currentSettings,
      targetLanguage: targetLanguageSelect.value,
      ocrMode: modeOcr.checked,
      textMode: modeText.checked,
      provider: providerId,
      model: 'auto' // Always use auto - handled by provider manager
    };

    await saveSettings(newSettings);

    // Save API key
    if (apiKeyInput.value.trim().length > 0) {
      await saveApiKey(providerId, apiKeyInput.value.trim());
      apiKeys[providerId] = apiKeyInput.value.trim();
    }

    currentSettings = newSettings;
    showToast('✅ Settings saved! Ready to translate.', 'success');

  } catch (error) {
    console.error('Save error:', error);
    showToast('❌ Failed to save', 'error');
  } finally {
    saveButton.disabled = false;
    saveButton.textContent = 'Save Settings';
  }
}

function showToast(message, type = 'info') {
  if (!toastMessage) return;
  toastMessage.textContent = message;
  toastMessage.className = `show ${type}`;
  setTimeout(() => {
    toastMessage.className = '';
  }, 3000);
}

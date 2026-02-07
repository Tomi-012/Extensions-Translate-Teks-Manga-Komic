// Storage utility for Chrome extension
import { STORAGE_KEYS, DEFAULT_SETTINGS } from './constants.js';

/**
 * Get settings from Chrome storage
 * @returns {Promise<Object>} Settings object
 */
export async function getSettings() {
    try {
        const result = await chrome.storage.sync.get(STORAGE_KEYS.SETTINGS);
        return result[STORAGE_KEYS.SETTINGS] || DEFAULT_SETTINGS;
    } catch (error) {
        console.error('Failed to get settings:', error);
        return DEFAULT_SETTINGS;
    }
}

/**
 * Save settings to Chrome storage
 * @param {Object} settings - Settings object
 * @returns {Promise<void>}
 */
export async function saveSettings(settings) {
    try {
        await chrome.storage.sync.set({
            [STORAGE_KEYS.SETTINGS]: settings
        });
    } catch (error) {
        console.error('Failed to save settings:', error);
        throw error;
    }
}

/**
 * Get API keys from Chrome storage
 * @returns {Promise<Object>} API keys object
 */
export async function getApiKeys() {
    try {
        const result = await chrome.storage.local.get(STORAGE_KEYS.API_KEYS);
        const encoded = result[STORAGE_KEYS.API_KEYS] || {};

        // Decode API keys
        const decoded = {};
        for (const [provider, encodedKey] of Object.entries(encoded)) {
            if (encodedKey) {
                decoded[provider] = atob(encodedKey);
            }
        }

        return decoded;
    } catch (error) {
        console.error('Failed to get API keys:', error);
        return {};
    }
}

/**
 * Save API keys to Chrome storage
 * @param {Object} apiKeys - API keys object
 * @returns {Promise<void>}
 */
export async function saveApiKeys(apiKeys) {
    try {
        // Encode API keys for basic security
        const encoded = {};
        for (const [provider, key] of Object.entries(apiKeys)) {
            if (key) {
                encoded[provider] = btoa(key);
            }
        }

        await chrome.storage.local.set({
            [STORAGE_KEYS.API_KEYS]: encoded
        });
    } catch (error) {
        console.error('Failed to save API keys:', error);
        throw error;
    }
}

/**
 * Get API key for specific provider
 * @param {string} providerId - Provider ID
 * @returns {Promise<string|null>}
 */
export async function getApiKey(providerId) {
    const apiKeys = await getApiKeys();
    return apiKeys[providerId] || null;
}

/**
 * Save API key for specific provider
 * @param {string} providerId - Provider ID
 * @param {string} apiKey - API key
 * @returns {Promise<void>}
 */
export async function saveApiKey(providerId, apiKey) {
    const apiKeys = await getApiKeys();
    apiKeys[providerId] = apiKey;
    await saveApiKeys(apiKeys);
}

/**
 * Get translation history
 * @returns {Promise<Array>}
 */
export async function getHistory() {
    try {
        const result = await chrome.storage.local.get(STORAGE_KEYS.HISTORY);
        return result[STORAGE_KEYS.HISTORY] || [];
    } catch (error) {
        console.error('Failed to get history:', error);
        return [];
    }
}

/**
 * Add translation to history
 * @param {Object} translation - Translation object
 * @returns {Promise<void>}
 */
export async function addToHistory(translation) {
    try {
        const history = await getHistory();

        // Add timestamp
        translation.timestamp = Date.now();

        // Add to beginning of array
        history.unshift(translation);

        // Keep only last 100 translations
        const limitedHistory = history.slice(0, 100);

        await chrome.storage.local.set({
            [STORAGE_KEYS.HISTORY]: limitedHistory
        });
    } catch (error) {
        console.error('Failed to add to history:', error);
    }
}

/**
 * Clear translation history
 * @returns {Promise<void>}
 */
export async function clearHistory() {
    try {
        await chrome.storage.local.set({
            [STORAGE_KEYS.HISTORY]: []
        });
    } catch (error) {
        console.error('Failed to clear history:', error);
        throw error;
    }
}

/**
 * Initialize storage with default values if needed
 * @returns {Promise<void>}
 */
export async function initializeStorage() {
    const settings = await getSettings();

    // If settings is exactly DEFAULT_SETTINGS, it means it's first run
    if (JSON.stringify(settings) === JSON.stringify(DEFAULT_SETTINGS)) {
        await saveSettings(DEFAULT_SETTINGS);
    }
}

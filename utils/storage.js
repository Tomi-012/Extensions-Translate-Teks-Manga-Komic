// Storage utility for Chrome extension
import { STORAGE_KEYS, DEFAULT_SETTINGS } from './constants.js';

// ============================================================
// API key obfuscation (XOR cipher + Base64)
// Format baru diawali marker "e:" setelah base64-decode;
// key lama (plain base64) tetap terbaca untuk backward compat.
// ============================================================
const _XOR_KEY = 'ScreenTranslatorPro2026SecureKey!@#';
const _ENC_MARKER = 'e:';

export function sanitizeApiKey(rawKey) {
    return String(rawKey || '')
        .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, '')
        .trim()
        .replace(/^Bearer\s+/i, '')
        .trim();
}

function xorTransform(text) {
    let result = '';
    for (let i = 0; i < text.length; i++) {
        result += String.fromCharCode(text.charCodeAt(i) ^ _XOR_KEY.charCodeAt(i % _XOR_KEY.length));
    }
    return result;
}

function encodeKey(plainKey) {
    const clean = sanitizeApiKey(plainKey);
    if (!clean) return '';
    try {
        const xored = xorTransform(unescape(encodeURIComponent(clean)));
        return btoa(_ENC_MARKER + xored);
    } catch (error) {
        console.error('Failed to encode API key:', error);
        return '';
    }
}

function decodeKey(encodedKey) {
    if (!encodedKey) return '';
    try {
        const decoded = atob(encodedKey);
        if (decoded.startsWith(_ENC_MARKER)) {
            const xored = decoded.slice(_ENC_MARKER.length);
            return sanitizeApiKey(decodeURIComponent(escape(xorTransform(xored))));
        }
        return sanitizeApiKey(decoded);
    } catch (error) {
        console.warn('Failed to decode API key, ignoring stored value.');
        return '';
    }
}

export async function getSettings() {
    try {
        const result = await chrome.storage.sync.get(STORAGE_KEYS.SETTINGS);
        const stored = result[STORAGE_KEYS.SETTINGS] || {};
        return {
            ...DEFAULT_SETTINGS,
            ...stored,
            disabledProviders: Array.isArray(stored.disabledProviders)
                ? stored.disabledProviders.map(p => String(p).toLowerCase()).filter(Boolean)
                : [],
            providerModels: {
                ...(DEFAULT_SETTINGS.providerModels || {}),
                ...(stored.providerModels || {})
            }
        };
    } catch (error) {
        console.error('Failed to get settings:', error);
        return { ...DEFAULT_SETTINGS, disabledProviders: [], providerModels: {} };
    }
}

export function filterEnabledApiKeys(apiKeysMap = {}, disabledProviders = []) {
    const disabled = new Set(
        (Array.isArray(disabledProviders) ? disabledProviders : []).map(p => String(p).toLowerCase())
    );
    const out = {};
    for (const [providerId, key] of Object.entries(apiKeysMap || {})) {
        const pid = String(providerId || '').toLowerCase();
        if (pid && key && !disabled.has(pid)) {
            out[pid] = key;
        }
    }
    return out;
}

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

export async function getApiKeys() {
    try {
        const result = await chrome.storage.local.get(STORAGE_KEYS.API_KEYS);
        const encoded = result[STORAGE_KEYS.API_KEYS] || {};

        const decoded = {};
        for (const [provider, encodedKey] of Object.entries(encoded)) {
            if (encodedKey) {
                const plain = decodeKey(encodedKey);
                if (plain) {
                    decoded[provider] = plain;
                }
            }
        }

        return decoded;
    } catch (error) {
        console.error('Failed to get API keys:', error);
        return {};
    }
}

export async function saveApiKeys(apiKeys) {
    try {
        const encoded = {};
        for (const [provider, key] of Object.entries(apiKeys)) {
            const clean = sanitizeApiKey(key);
            if (clean) {
                const enc = encodeKey(clean);
                if (enc) encoded[provider] = enc;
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

export async function getApiKey(providerId) {
    const apiKeys = await getApiKeys();
    return apiKeys[providerId] || null;
}

export async function saveApiKey(providerId, apiKey) {
    const apiKeys = await getApiKeys();
    const clean = sanitizeApiKey(apiKey);
    if (clean) {
        apiKeys[providerId] = clean;
    } else {
        delete apiKeys[providerId];
    }
    await saveApiKeys(apiKeys);
}

export async function deleteApiKey(providerId) {
    const apiKeys = await getApiKeys();
    delete apiKeys[providerId];
    await saveApiKeys(apiKeys);
}

export async function getHistory() {
    try {
        const result = await chrome.storage.local.get(STORAGE_KEYS.HISTORY);
        return result[STORAGE_KEYS.HISTORY] || [];
    } catch (error) {
        console.error('Failed to get history:', error);
        return [];
    }
}

export async function addToHistory(translation) {
    try {
        const history = await getHistory();
        translation.timestamp = Date.now();
        history.unshift(translation);
        const limitedHistory = history.slice(0, 100);

        await chrome.storage.local.set({
            [STORAGE_KEYS.HISTORY]: limitedHistory
        });
    } catch (error) {
        console.error('Failed to add to history:', error);
    }
}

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

export async function initializeStorage() {
    const settings = await getSettings();
    if (JSON.stringify(settings) === JSON.stringify(DEFAULT_SETTINGS)) {
        await saveSettings(DEFAULT_SETTINGS);
    }
}

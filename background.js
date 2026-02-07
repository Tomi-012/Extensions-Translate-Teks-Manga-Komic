// Screen Translator Pro - Background Service Worker
// Version: Dynamic Model Selection + Improved Manga/Comic OCR

import { getSettings, getApiKey } from './utils/storage.js';
import { LANGUAGES } from './utils/constants.js';
import * as providerManager from './providers/provider-manager.js';

const log = (...args) => console.log('[Background]', ...args);
const logError = (...args) => console.error('[Background]', ...args);

log('Background service worker active (Dynamic Model Mode)');

// --- Main Message Listener ---
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    const { action, data } = request;

    if (action === 'captureScreen') {
        captureScreen()
            .then(res => sendResponse({ success: true, data: res }))
            .catch(err => sendResponse({ success: false, error: err.message }));
        return true;
    }

    if (action === 'translateScreen') {
        processTranslation(data)
            .then(res => sendResponse({ success: true, data: res }))
            .catch(err => sendResponse({ success: false, error: err.message }));
        return true;
    }

    if (action === 'getSettings') {
        getSettings().then(s => sendResponse({ success: true, data: s }));
        return true;
    }

    if (action === 'validateApiKey') {
        validateKey(data).then(v => sendResponse({ success: true, data: v }));
        return true;
    }

    if (action === 'translateBatch') {
        handleTranslateBatch(data).then(r => sendResponse({ success: true, data: r }));
        return true;
    }

    if (action === 'getAvailableModels') {
        handleGetModels(data).then(r => sendResponse({ success: true, data: r }));
        return true;
    }

    return false;
});

// --- Core Functions ---

async function captureScreen() {
    log('Capturing screen...');
    try {
        // High quality JPEG for better OCR
        return await chrome.tabs.captureVisibleTab(null, { format: 'jpeg', quality: 90 });
    } catch (e) {
        logError('Capture failed:', e);
        throw new Error('Gagal capture screen. Reload halaman ini.');
    }
}

async function processTranslation(data) {
    const { screenshot, targetLang, provider } = data;
    if (!screenshot) throw new Error('No screenshot');

    const apiKey = await getApiKey(provider);
    if (!apiKey) throw new Error(`API Key untuk ${provider} kosong. Cek pengaturan.`);

    const langObj = LANGUAGES.find(l => l.code === targetLang);
    const langName = langObj ? langObj.name : 'Indonesian';

    log(`Translating to ${langName} using ${provider}...`);

    // Improved prompt for manga/comic translation
    const sysPrompt = generateMangaPrompt(langName);

    try {
        // Delegate to Unified Provider Manager with auto model selection
        const rawContent = await providerManager.vision(provider, screenshot, sysPrompt, apiKey, 'auto');

        // Parse Result with improved error handling
        return parseMangaOutput(rawContent);

    } catch (e) {
        logError('API Call Failed:', e);
        throw new Error(e.message);
    }
}

/**
 * Generate optimized prompt for manga/comic text detection and translation
 */
function generateMangaPrompt(targetLang) {
    return `You are an expert manga and comic translator. Analyze the image carefully.

TASK:
1. FIND all text bubbles/containers in the image
2. For each bubble: Determine the CENTER POINT and SIZE
3. EXTRACT text and TRANSLATE to ${targetLang}
4. RETURN coordinates as percentages (0-100)

COORDINATE SYSTEM:
- x = percentage from left edge (0 = left, 100 = right)
- y = percentage from top edge (0 = top, 100 = bottom)
- width = percentage of image width (5% = small, 30% = large)
- height = percentage of image height (5% = small, 25% = large)

BUBBLE SIZING GUIDE (be accurate):
- Small bubble (1-3 words): width 8-15%, height 6-12%
- Medium bubble (one sentence): width 15-25%, height 10-18%
- Horizontal bubble (wide): width 25-40%, height 10-15%
- Vertical bubble (tall/narrow): width 12-20%, height 20-35%
- Large narration box: width 30-50%, height 20-30%

IMPORTANT:
- Center the overlay on the bubble area
- Size should cover the text area
- Don't make bubbles larger than necessary
- Include all visible text containers

DETECT:
- Speech bubbles (ovals, clouds, rounds)
- Rectangular boxes
- Thought bubbles
- Sound effects
- Signs and labels

RETURN FORMAT (JSON Array ONLY):
[
  {"x": 25.5, "y": 35.2, "width": 12.0, "height": 7.5, "original": "Hi!", "translation": "Halo!"},
  {"x": 45.0, "y": 55.0, "width": 25.0, "height": 10.0, "original": "Hello there!", "translation": "Halo!"},
  {"x": 20.0, "y": 65.0, "width": 15.0, "height": 25.0, "original": "Vertical text", "translation": "Teks vertikal"}
]

Respond ONLY with the JSON array.`;
}

/**
 * Parse manga/comic OCR output with better error handling
 */
function parseMangaOutput(text) {
    if (!text) {
        logError('Empty response from AI');
        return [];
    }

    try {
        // Clean the text
        let cleanText = text
            .replace(/```json\s*/gi, '')
            .replace(/```\s*/g, '')
            .trim();

        // Try to find JSON array
        const arrayMatch = cleanText.match(/\[[\s\S]*\]/);
        if (!arrayMatch) {
            logError('No JSON array found in response');
            log('Raw response:', text);
            return [];
        }

        const jsonStr = arrayMatch[0];
        const arr = JSON.parse(jsonStr);

        if (!Array.isArray(arr)) {
            logError('Parsed data is not an array');
            return [];
        }

        // Validate and normalize each item
        const validItems = arr.filter(item => {
            return item && 
                   (item.translation || item.translated || item.text) &&
                   typeof item.x === 'number' || typeof item.x === 'string';
        }).map(item => {
            // Normalize field names
            const original = item.original || item.source || item.text || '';
            const translation = item.translation || item.translated || item.target || item.text || '';
            
            // Parse coordinates
            let x = parseFloat(item.x) || 0;
            let y = parseFloat(item.y) || 0;
            let width = parseFloat(item.width) || 10;
            let height = parseFloat(item.height) || 5;

            // Validate ranges
            x = Math.max(0, Math.min(100, x));
            y = Math.max(0, Math.min(100, y));
            width = Math.max(3, Math.min(100, width));
            height = Math.max(2, Math.min(100, height));

            return {
                x,
                y,
                width,
                height,
                original: String(original).trim(),
                translation: String(translation).trim()
            };
        }).filter(item => item.translation.length > 0);

        log(`Parsed ${validItems.length} valid text blocks from ${arr.length} items`);
        return validItems;

    } catch (e) {
        logError('Parse error:', e.message);
        log('Raw text:', text.substring(0, 500));
        return [];
    }
}

// --- Batch Translation ---
async function handleTranslateBatch(data) {
    const { texts, targetLang, provider } = data;
    if (!texts?.length) return { translations: [] };

    const apiKey = await getApiKey(provider);
    if (!apiKey) return { translations: texts };

    try {
        const translations = [];
        for (const text of texts) {
            try {
                const res = await providerManager.translate(provider, text, targetLang, 'auto', apiKey);
                translations.push(res);
            } catch (e) {
                translations.push(text);
            }
        }
        return { translations };

    } catch (e) {
        return { translations: texts };
    }
}

async function validateKey(data) {
    return await providerManager.validateApiKey(data.provider, data.apiKey);
}

async function handleGetModels(data) {
    const { provider, apiKey } = data;
    if (!apiKey) throw new Error('API key required');
    
    const models = await providerManager.getAvailableModels(provider, apiKey);
    return { models };
}

// Keep alive
chrome.runtime.onInstalled.addListener(() => log('Installed'));
log('Background ready');

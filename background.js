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
    return `You are an expert manga and comic translator. Analyze the image pixel by pixel.

CRITICAL TASK:
1. SCAN the entire image for ALL text containers
2. For EACH bubble/box: Identify the EXACT outer boundary (the edge of the white/colored area)
3. Measure width and height PRECISELY - don't estimate, measure!
4. EXTRACT text and TRANSLATE to ${targetLang}
5. RETURN exact coordinates in percentages

PRECISE MEASUREMENT INSTRUCTIONS:
- x = left edge of bubble (percentage from left of image)
- y = top edge of bubble (percentage from top of image)
- width = right edge minus left edge (actual width of bubble)
- height = bottom edge minus top edge (actual height of bubble)
- Use the OUTERMOST edge of the bubble shape

BUBBLE SIZE EXAMPLES (be precise like these):
- Tiny bubble (1-2 words): width 5-8%, height 4-6%
- Small bubble (short sentence): width 8-15%, height 6-10%
- Horizontal bubble (wide): width 20-40%, height 8-12%
- Vertical bubble (tall): width 10-18%, height 15-30%
- Large narration: width 30-50%, height 15-25%
- Square-ish bubble: width and height similar (10-20%)

IMPORTANT RULES:
✓ Measure the actual white/colored area of the bubble
✓ Horizontal bubbles: width > height (ratio 2:1 to 4:1)
✓ Vertical bubbles: height > width (ratio 2:1 to 3:1)
✓ Include ALL bubbles, even small ones
✓ Position must be ACCURATE to cover the original text

DETECT THESE:
- Speech bubbles (ovals, circles, clouds)
- Rectangular narration boxes
- Thought bubbles
- Sound effect containers
- Sign boards with text

RETURN FORMAT (JSON Array ONLY):
[
  {"x": 25.5, "y": 35.2, "width": 12.0, "height": 7.5, "original": "Hi!", "translation": "Halo!"},
  {"x": 40.0, "y": 55.0, "width": 28.0, "height": 10.0, "original": "Long horizontal text here", "translation": "Teks panjang horizontal di sini"},
  {"x": 15.0, "y": 60.0, "width": 12.0, "height": 22.0, "original": "Vertical text sample", "translation": "Contoh teks vertikal"}
]

RESPOND ONLY with the JSON array.`;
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

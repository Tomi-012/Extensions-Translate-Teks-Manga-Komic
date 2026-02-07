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
        // Get current tab info
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        
        // Capture screenshot
        const screenshot = await chrome.tabs.captureVisibleTab(null, { format: 'png' });
        
        // Get viewport dimensions by executing script in the tab
        const [{ result: viewportInfo }] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => ({
                width: window.innerWidth,
                height: window.innerHeight,
                devicePixelRatio: window.devicePixelRatio || 1
            })
        });
        
        log('Screenshot captured. Viewport:', viewportInfo.width, 'x', viewportInfo.height, 'DPR:', viewportInfo.devicePixelRatio);
        
        return {
            image: screenshot,
            viewport: viewportInfo
        };
    } catch (e) {
        logError('Capture failed:', e);
        throw new Error('Gagal capture screen. Reload halaman ini.');
    }
}

async function processTranslation(data) {
    const { screenshot, targetLang, provider } = data;
    if (!screenshot || !screenshot.image) throw new Error('No screenshot');

    const apiKey = await getApiKey(provider);
    if (!apiKey) throw new Error(`API Key untuk ${provider} kosong. Cek pengaturan.`);

    // Check if provider supports vision
    if (!providerManager.supportsVision(provider)) {
        throw new Error(`${provider} tidak mendukung translate gambar. Gunakan OpenRouter atau Groq.`);
    }

    const langObj = LANGUAGES.find(l => l.code === targetLang);
    const langName = langObj ? langObj.name : 'Indonesian';

    log(`Translating to ${langName} using ${provider}...`);

    // Improved prompt for manga/comic translation
    const sysPrompt = generateMangaPrompt(langName);

    try {
        // Delegate to Unified Provider Manager with auto model selection
        const rawContent = await providerManager.vision(provider, screenshot.image, sysPrompt, apiKey, 'auto');

        // Parse Result with improved error handling
        const textBlocks = parseMangaOutput(rawContent);
        
        if (!textBlocks || textBlocks.length === 0) {
            throw new Error('Tidak ada teks terdeteksi. Coba zoom in pada gambar atau ganti provider.');
        }
        
        // Return both text blocks and viewport info for accurate positioning
        return {
            textBlocks: textBlocks,
            viewport: screenshot.viewport
        };

    } catch (e) {
        logError('API Call Failed:', e);
        throw e;
    }
}

/**
 * Generate optimized prompt for manga/comic text detection and translation
 */
function generateMangaPrompt(targetLang) {
    return `You are analyzing a manga/comic page screenshot. Detect ALL text bubbles and return their positions as JSON.

MEASUREMENT INSTRUCTIONS:
The image shows a webpage with manga/comic content. You need to measure each text bubble's position relative to the VISIBLE AREA of the screenshot.

For each text bubble:
1. x = distance from LEFT edge of VISIBLE AREA to LEFT edge of bubble (percentage 0-100)
2. y = distance from TOP edge of VISIBLE AREA to TOP edge of bubble (percentage 0-100)
3. width = total width of bubble (percentage 0-100)
4. height = total height of bubble (percentage 0-100)

ACCURACY IS CRITICAL:
- Look for speech bubbles, narration boxes, thought bubbles
- Measure the white/colored area containing text
- Include ALL visible bubbles, even small ones
- Be PRECISE - overlay will be placed exactly at these coordinates

OUTPUT FORMAT (JSON array only):
[{"x":25.5,"y":35.2,"width":18.0,"height":10.5,"original":"Hello","translation":"${targetLang}"}]

Return ONLY the JSON array.`;
}

/**
 * Parse manga/comic OCR output with robust error handling
 */
function parseMangaOutput(text) {
    if (!text) {
        logError('Empty response from AI');
        return [];
    }

    log('Raw AI response length:', text.length);
    log('Raw AI response preview:', text.substring(0, 300));

    try {
        // Step 1: Aggressive cleaning
        let cleanText = text
            .replace(/```json\s*/gi, '')
            .replace(/```\s*/g, '')
            .replace(/^\s*json\s*/i, '')
            .replace(/^[^{\[]*/, '') // Remove text before array/object
            .replace(/[^}\]]*$/, '') // Remove text after array/object
            .trim();

        log('Cleaned text preview:', cleanText.substring(0, 200));

        // Step 2: Extract JSON array
        let jsonStr = null;
        
        // Try to find array bounds
        const startIdx = cleanText.indexOf('[');
        const endIdx = cleanText.lastIndexOf(']');
        
        if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
            jsonStr = cleanText.substring(startIdx, endIdx + 1);
            log('Found JSON array from index', startIdx, 'to', endIdx);
        }

        if (!jsonStr) {
            logError('No JSON array brackets found in response');
            log('Full response:', text);
            return [];
        }

        // Step 3: Clean and parse JSON
        let arr;
        try {
            // Remove any non-JSON characters before parsing
            jsonStr = jsonStr.replace(/\n/g, ' ').replace(/\r/g, '');
            arr = JSON.parse(jsonStr);
            log('Successfully parsed JSON');
        } catch (parseError) {
            log('JSON parse error:', parseError.message);
            log('Attempting to fix JSON...');
            
            // Fix common JSON issues
            let fixedJson = jsonStr
                .replace(/,\s*([\]}])/g, '$1') // Remove trailing commas
                .replace(/'/g, '"') // Replace single quotes
                .replace(/([{,]\s*)([a-zA-Z_][a-zA-Z0-9_]*)\s*:/g, '$1"$2":') // Quote unquoted keys
                .replace(/:\s*'([^']*?)'/g, ':"$1"'); // Quote single-quoted values
            
            log('Fixed JSON preview:', fixedJson.substring(0, 200));
            
            try {
                arr = JSON.parse(fixedJson);
                log('Successfully parsed fixed JSON');
            } catch (fixError) {
                logError('Failed to fix JSON:', fixError.message);
                log('Problematic JSON:', jsonStr.substring(0, 500));
                return [];
            }
        }

        if (!Array.isArray(arr)) {
            logError('Parsed data is not an array. Type:', typeof arr);
            return [];
        }

        if (arr.length === 0) {
            log('Empty array returned');
            return [];
        }

        log(`Processing ${arr.length} items from AI response`);

        // Step 4: Validate and normalize each item
        const validItems = arr.filter(item => {
            if (!item || typeof item !== 'object') {
                log('Invalid item (not an object):', item);
                return false;
            }
            
            // Check for translation field
            const translation = item.translation || item.translated || item.target || item.text;
            if (!translation) {
                log('Item missing translation:', item);
                return false;
            }
            
            // Check for coordinates
            const hasX = typeof item.x === 'number' || (typeof item.x === 'string' && !isNaN(parseFloat(item.x)));
            const hasY = typeof item.y === 'number' || (typeof item.y === 'string' && !isNaN(parseFloat(item.y)));
            
            if (!hasX || !hasY) {
                log('Item missing valid coordinates:', item);
                return false;
            }
            
            return true;
        }).map(item => {
            // Normalize field names
            const original = String(item.original || item.source || item.text || '').trim();
            const translation = String(item.translation || item.translated || item.target || item.text || '').trim();
            
            // Parse coordinates with fallbacks
            let x = parseFloat(item.x);
            let y = parseFloat(item.y);
            let width = parseFloat(item.width);
            let height = parseFloat(item.height);

            // Validate and fix coordinates
            if (isNaN(x)) x = 0;
            if (isNaN(y)) y = 0;
            if (isNaN(width) || width <= 0) width = 10;
            if (isNaN(height) || height <= 0) height = 5;

            // Clamp to valid ranges
            x = Math.max(0, Math.min(100, x));
            y = Math.max(0, Math.min(100, y));
            width = Math.max(3, Math.min(100, width));
            height = Math.max(2, Math.min(100, height));

            return {
                x,
                y,
                width,
                height,
                original,
                translation
            };
        }).filter(item => item.translation.length > 0);

        log(`Successfully parsed ${validItems.length} valid text blocks from ${arr.length} items`);
        
        if (validItems.length === 0 && arr.length > 0) {
            logError('No valid items after filtering');
            log('Sample item:', JSON.stringify(arr[0]));
        }
        
        return validItems;

    } catch (e) {
        logError('Unexpected parse error:', e.message);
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

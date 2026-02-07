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
        // Capture viewport at high quality for accurate positioning
        const screenshot = await chrome.tabs.captureVisibleTab(null, { format: 'png' });
        log('Screenshot captured successfully');
        return screenshot;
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
    return `You are an expert manga and comic translator. Analyze the image and return ONLY a JSON array.

STRICT REQUIREMENTS:
1. Output MUST be valid JSON array ONLY - no extra text
2. NO markdown, NO explanations, NO comments

CRITICAL TASK - PRECISE POSITIONING:
Detect ALL text bubbles and return their EXACT coordinates.

COORDINATE SYSTEM (percentages 0-100):
- x = distance from LEFT edge of image to LEFT edge of bubble
- y = distance from TOP edge of image to TOP edge of bubble  
- width = full width of bubble
- height = full height of bubble

MEASUREMENT RULES:
- Use the OUTERMOST edges of each bubble/container
- Measure the complete white/colored area including borders
- x,y = top-left corner of the bubble
- width,height = total size from edge to edge
- Be PRECISE - coordinates must place overlay exactly on the text

JSON FORMAT:
[
  {"x": 25.5, "y": 35.2, "width": 15.0, "height": 10.5, "original": "Hello!", "translation": "Halo!"}
]

EXAMPLES:
Small bubble (1-2 words): {"x": 20.0, "y": 30.0, "width": 12.0, "height": 8.0, ...}
Medium bubble (sentence): {"x": 35.0, "y": 45.0, "width": 25.0, "height": 12.0, ...}
Wide bubble (horizontal): {"x": 25.0, "y": 60.0, "width": 40.0, "height": 10.0, ...}
Tall bubble (vertical): {"x": 10.0, "y": 40.0, "width": 15.0, "height": 30.0, ...}

REMEMBER:
- Measure ACCURATELY from image edges
- x,y = top-left corner (not center)
- width,height = full bubble dimensions
- Return valid JSON array ONLY`;
}

/**
 * Parse manga/comic OCR output with robust error handling
 */
function parseMangaOutput(text) {
    if (!text) {
        logError('Empty response from AI');
        return [];
    }

    log('Raw AI response:', text.substring(0, 200) + '...');

    try {
        // Step 1: Clean the text aggressively
        let cleanText = text
            .replace(/```json\s*/gi, '')
            .replace(/```\s*/g, '')
            .replace(/^\s*json\s*/i, '')
            .trim();

        // Step 2: Find JSON array - try multiple patterns
        let jsonStr = null;
        
        // Pattern 1: Standard array
        const arrayMatch = cleanText.match(/\[[\s\S]*\]/);
        if (arrayMatch) {
            jsonStr = arrayMatch[0];
        }
        
        // Pattern 2: Array with code blocks
        if (!jsonStr) {
            const codeMatch = cleanText.match(/```[\s\S]*?```/);
            if (codeMatch) {
                jsonStr = codeMatch[0].replace(/```/g, '');
            }
        }
        
        // Pattern 3: Try to extract from text that has array-like content
        if (!jsonStr) {
            const startIdx = cleanText.indexOf('[');
            const endIdx = cleanText.lastIndexOf(']');
            if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
                jsonStr = cleanText.substring(startIdx, endIdx + 1);
            }
        }

        if (!jsonStr) {
            logError('No JSON array found in response');
            log('Full response:', text);
            return [];
        }

        // Step 3: Parse JSON
        let arr;
        try {
            arr = JSON.parse(jsonStr);
        } catch (parseError) {
            // Try to fix common JSON issues
            log('JSON parse error, attempting to fix...');
            
            // Fix: Remove trailing commas
            let fixedJson = jsonStr.replace(/,\s*([\]}])/g, '$1');
            // Fix: Add quotes to unquoted keys
            fixedJson = fixedJson.replace(/(\{|,\s*)([a-zA-Z_][a-zA-Z0-9_]*)(\s*:)/g, '$1"$2"$3');
            // Fix: Replace single quotes with double quotes
            fixedJson = fixedJson.replace(/'/g, '"');
            
            try {
                arr = JSON.parse(fixedJson);
                log('Successfully fixed and parsed JSON');
            } catch (fixError) {
                logError('Failed to fix JSON:', fixError.message);
                return [];
            }
        }

        if (!Array.isArray(arr)) {
            logError('Parsed data is not an array');
            return [];
        }

        if (arr.length === 0) {
            log('Empty array returned');
            return [];
        }

        // Step 4: Validate and normalize each item
        const validItems = arr.filter(item => {
            if (!item || typeof item !== 'object') return false;
            
            // Check for required fields
            const hasTranslation = item.translation || item.translated || item.target || item.text;
            const hasCoords = (typeof item.x !== 'undefined' && typeof item.y !== 'undefined') ||
                             (typeof item.x === 'number' || typeof item.x === 'string');
            
            return hasTranslation && hasCoords;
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

// Screen Translator Pro - Background Service Worker
// Version: Dynamic Model Selection + Improved Manga/Comic OCR

import { getSettings, getApiKey } from './utils/storage.js';
import { LANGUAGES } from './utils/constants.js';
import * as providerManager from './providers/provider-manager.js';

const log = (...args) => console.log('[Background]', ...args);
const logError = (...args) => console.error('[Background]', ...args);
const OCR_MAX_IMAGE_DIMENSION = 1600;
const OCR_MAX_IMAGE_BYTES = 2.4 * 1024 * 1024;
const OCR_JPEG_QUALITY = 0.9;

log('Background service worker active (Provider Auto-Discovery Mode)');

function respondWith(sendResponse, work) {
    Promise.resolve()
        .then(work)
        .then(result => sendResponse({ success: true, data: result }))
        .catch(error => {
            logError('Message handling error:', error);
            sendResponse({ success: false, error: error.message || 'Unknown background error' });
        });
}

// --- Main Message Listener ---
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    const { action, data } = request;

    if (action === 'captureScreen') {
        respondWith(sendResponse, () => captureScreen());
        return true;
    }

    if (action === 'translateScreen') {
        respondWith(sendResponse, () => processTranslation(data));
        return true;
    }

    if (action === 'getSettings') {
        respondWith(sendResponse, () => getSettings());
        return true;
    }

    if (action === 'validateApiKey') {
        respondWith(sendResponse, () => validateKey(data));
        return true;
    }

    if (action === 'translateBatch') {
        respondWith(sendResponse, () => handleTranslateBatch(data));
        return true;
    }

    if (action === 'getAvailableModels') {
        respondWith(sendResponse, () => handleGetModels(data));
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
        
        const optimizedImage = await optimizeScreenshotForOcr(screenshot);

        log('Screenshot captured. Viewport:', viewportInfo.width, 'x', viewportInfo.height, 'DPR:', viewportInfo.devicePixelRatio);
        
        return {
            image: optimizedImage,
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
        throw new Error(`${provider} tidak mendukung translate gambar. Pilih provider yang punya model vision.`);
    }

    const langObj = LANGUAGES.find(l => l.code === targetLang);
    const langName = langObj ? langObj.name : 'Indonesian';

    log(`Translating to ${langName} using ${provider}...`);

    try {
        const prompts = [
            generateRecoveryMangaPrompt(langName),
            generateMangaPrompt(langName)
        ];
        let textBlocks = [];
        let lastRawContent = '';

        for (let index = 0; index < prompts.length; index += 1) {
            const rawContent = await providerManager.vision(provider, screenshot.image, prompts[index], apiKey, 'auto');
            lastRawContent = rawContent;
            textBlocks = parseMangaOutput(rawContent);

            if (textBlocks.length > 0) {
                break;
            }

            if (looksLikeNoTextResponse(rawContent)) {
                log(`OCR attempt ${index + 1} returned no readable text`);
                break;
            }

            if (index < prompts.length - 1) {
                log(`OCR parse attempt ${index + 1} produced no valid blocks, retrying with alternate prompt`);
            } else {
                logError(`OCR parse attempt ${index + 1} produced no valid blocks`);
            }
        }

        if (!textBlocks || textBlocks.length === 0) {
            if (looksLikeNoTextResponse(lastRawContent)) {
                throw new Error('Model tidak menemukan teks pada gambar. Coba zoom panel manga yang ingin ditranslate.');
            }

            throw new Error('Respons model vision tidak dalam format yang bisa diproses. Coba provider lain atau ulangi sekali lagi.');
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

async function optimizeScreenshotForOcr(dataUrl) {
    try {
        if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
            return dataUrl;
        }

        const originalBlob = await dataUrlToBlob(dataUrl);
        if (!originalBlob) {
            return dataUrl;
        }

        const imageBitmap = await createImageBitmap(originalBlob);
        const longestSide = Math.max(imageBitmap.width, imageBitmap.height);
        const shouldResize = longestSide > OCR_MAX_IMAGE_DIMENSION;
        const shouldCompress = originalBlob.size > OCR_MAX_IMAGE_BYTES;

        if (!shouldResize && !shouldCompress) {
            imageBitmap.close?.();
            return dataUrl;
        }

        const scale = Math.min(1, OCR_MAX_IMAGE_DIMENSION / longestSide);
        const targetWidth = Math.max(1, Math.round(imageBitmap.width * scale));
        const targetHeight = Math.max(1, Math.round(imageBitmap.height * scale));
        const canvas = new OffscreenCanvas(targetWidth, targetHeight);
        const context = canvas.getContext('2d', { alpha: false });

        if (!context) {
            imageBitmap.close?.();
            return dataUrl;
        }

        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
        context.drawImage(imageBitmap, 0, 0, targetWidth, targetHeight);
        imageBitmap.close?.();

        const optimizedBlob = await canvas.convertToBlob({
            type: 'image/jpeg',
            quality: OCR_JPEG_QUALITY
        });

        if (!optimizedBlob || optimizedBlob.size >= originalBlob.size) {
            return dataUrl;
        }

        log(`Optimized OCR image: ${(originalBlob.size / 1024).toFixed(0)}KB -> ${(optimizedBlob.size / 1024).toFixed(0)}KB (${targetWidth}x${targetHeight})`);
        return await blobToDataUrl(optimizedBlob);
    } catch (error) {
        logError('OCR image optimization failed, using original screenshot:', error);
        return dataUrl;
    }
}

async function dataUrlToBlob(dataUrl) {
    const response = await fetch(dataUrl);
    return response.blob();
}

async function blobToDataUrl(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    const chunkSize = 0x8000;

    for (let index = 0; index < bytes.length; index += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
    }

    return `data:${blob.type};base64,${btoa(binary)}`;
}

/**
 * Generate optimized prompt for manga/comic text detection and translation
 */
function generateMangaPrompt(targetLang) {
    return `You are analyzing a manga/comic page screenshot and must place translated overlays exactly over the ORIGINAL PRINTED TEXT areas.

TASK:
- Detect every visible speech bubble, narration box, caption, or sound-effect text region.
- Translate the original text into ${targetLang}.
- For speech bubbles and narration/caption boxes, return the FULL visible bubble or caption region that contains the text.
- For floating sound effects with no bubble, return a tight text box around the sound effect.
- The returned region should match the original manga bubble or caption size as closely as possible.
- Preserve the original reading layout as much as possible: similar width, line wrapping, and alignment.
- Preserve the original text block proportion. Do not widen a narrow/tall text block into a wide horizontal box.
- If the original text block is narrow and tall, keep the returned region narrow and tall.
- If the original text block is wide and short, keep the returned region wide and short.
- If the bubble is oval or irregular, return the full readable bubble area, not only the inner text cluster.
- If the text is a floating sound effect with no bubble, return a tight text box and set shape to "sfx".

COORDINATES:
- x, y, width, height are percentages relative to the visible screenshot area.
- x and y are the top-left corner of the returned region.
- width and height are the size of the returned region.
- Keep all values between 0 and 100.

OUTPUT FORMAT (JSON array only):
[
  {
    "x": 25.5,
    "y": 35.2,
    "width": 18.0,
    "height": 10.5,
    "shape": "bubble",
    "align": "center",
    "line_count": 4,
    "chars_per_line": 7,
    "font_scale": 0.72,
    "original": "Hello",
    "translation": "${targetLang}"
  }
]

RULES:
- Return JSON array only.
- Include every visible text region.
- Use the original bubble/caption area for bubble text, or a tight box for floating sound effects.
- line_count should estimate how many visible lines the original printed text uses.
- chars_per_line should estimate the average number of visible characters per line in the original printed text.
- font_scale should be a number between 0.35 and 1.0 that estimates the original text size relative to the returned box height.
- No markdown and no explanation.`;
}

function generateRecoveryMangaPrompt(targetLang) {
    return `OCR the visible comic or manga text and translate it to ${targetLang}.

Return ONLY a valid JSON array.
Start with [ and end with ].
If there is no visible text, return [].

Each array item only needs these required keys:
{
  "x": 12.3,
  "y": 45.6,
  "width": 9.8,
  "height": 7.2,
  "translation": "translated text"
}

Optional keys if you can estimate them:
"original", "shape", "align", "line_count", "chars_per_line", "font_scale"

Rules:
- x, y, width, height are percentages from 0 to 100.
- For bubble or caption text, return the full visible bubble/caption area.
- For floating sound effects, return a tight box around the text itself.
- If unsure, still estimate a usable rectangle instead of omitting coordinates.
- Do not wrap the array in another object.
- No markdown.
- No explanation.
- No extra text before or after the JSON array.`;
}

function cleanModelOutput(text) {
    return String(text || '')
        .replace(/```json\s*/gi, '')
        .replace(/```\s*/g, '')
        .replace(/^\s*json\s*/i, '')
        .trim();
}

function tryParseJsonCandidate(candidate) {
    if (!candidate) return null;

    const attempts = [
        candidate,
        candidate
            .replace(/\n/g, ' ')
            .replace(/\r/g, '')
            .replace(/,\s*([\]}])/g, '$1')
            .replace(/'/g, '"')
            .replace(/([{,]\s*)([a-zA-Z_][a-zA-Z0-9_]*)\s*:/g, '$1"$2":')
            .replace(/:\s*'([^']*?)'/g, ':"$1"')
    ];

    for (const attempt of attempts) {
        try {
            return JSON.parse(attempt);
        } catch {
            // try next candidate
        }
    }

    if (candidate.startsWith('"') && candidate.endsWith('"')) {
        try {
            return JSON.parse(JSON.parse(candidate));
        } catch {
            return null;
        }
    }

    return null;
}

function normalizeParsedBlocks(parsed, depth = 0) {
    if (depth > 4 || parsed === null || parsed === undefined) {
        return null;
    }

    if (Array.isArray(parsed)) {
        return parsed;
    }

    if (typeof parsed === 'string') {
        const reparsed = tryParseJsonCandidate(parsed);
        return reparsed === null ? null : normalizeParsedBlocks(reparsed, depth + 1);
    }

    if (parsed && typeof parsed === 'object') {
        for (const key of ['blocks', 'items', 'regions', 'data', 'results', 'translations', 'textBlocks', 'payload', 'response', 'output']) {
            const nested = normalizeParsedBlocks(parsed[key], depth + 1);
            if (nested !== null) {
                return nested;
            }
        }

        if (
            parsed.translation ||
            parsed.translated ||
            parsed.target ||
            parsed.text ||
            parsed.original
        ) {
            return [parsed];
        }
    }

    return null;
}

function extractBalancedJsonChunks(text, openChar, closeChar) {
    const input = String(text || '');
    const chunks = [];
    let depth = 0;
    let start = -1;
    let inString = false;
    let escaped = false;

    for (let index = 0; index < input.length; index += 1) {
        const char = input[index];

        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (char === '\\') {
                escaped = true;
            } else if (char === '"') {
                inString = false;
            }
            continue;
        }

        if (char === '"') {
            inString = true;
            continue;
        }

        if (char === openChar) {
            if (depth === 0) {
                start = index;
            }
            depth += 1;
            continue;
        }

        if (char === closeChar && depth > 0) {
            depth -= 1;
            if (depth === 0 && start !== -1) {
                chunks.push(input.slice(start, index + 1));
                start = -1;
            }
        }
    }

    return chunks;
}

function extractArrayFromObjects(text) {
    const matches = extractBalancedJsonChunks(text, '{', '}');
    if (matches.length === 0) {
        return null;
    }

    const parsedItems = matches
        .map(item => tryParseJsonCandidate(item))
        .filter(item => item && typeof item === 'object' && !Array.isArray(item));

    return parsedItems.length > 0 ? parsedItems : null;
}

function extractJsonBlocks(text) {
    const cleanText = cleanModelOutput(text);
    const candidates = [];
    const seen = new Set();

    function pushCandidate(value) {
        const normalized = String(value || '').trim();
        if (!normalized || seen.has(normalized)) return;
        seen.add(normalized);
        candidates.push(normalized);
    }

    pushCandidate(cleanText);

    for (const candidate of extractBalancedJsonChunks(cleanText, '[', ']')) {
        pushCandidate(candidate);
    }

    for (const candidate of extractBalancedJsonChunks(cleanText, '{', '}')) {
        pushCandidate(candidate);
    }

    for (const candidate of candidates) {
        const parsed = tryParseJsonCandidate(candidate);
        const normalized = normalizeParsedBlocks(parsed);
        if (normalized !== null) {
            return normalized;
        }
    }

    return extractArrayFromObjects(cleanText) || [];
}

function looksLikeNoTextResponse(text) {
    const normalized = String(text || '').trim().toLowerCase();
    return normalized.includes('no text') ||
        normalized.includes('no visible text') ||
        normalized.includes('no readable text') ||
        normalized.includes('unable to detect text') ||
        normalized.includes('cannot detect text') ||
        normalized.includes('could not find any text') ||
        normalized.includes('did not detect any text') ||
        normalized.includes('none detected') ||
        normalized.includes('tidak ada teks') ||
        normalized === '[]' ||
        normalized.startsWith('[]');
}

function getValueByPath(source, path) {
    return String(path || '')
        .split('.')
        .reduce((value, key) => (value && value[key] !== undefined ? value[key] : undefined), source);
}

function getFirstDefinedValue(source, paths) {
    for (const path of paths) {
        const value = getValueByPath(source, path);
        if (value !== undefined && value !== null && value !== '') {
            return value;
        }
    }
    return undefined;
}

function coerceNumber(value) {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }

    if (typeof value === 'string') {
        const cleaned = value.trim().replace(/%/g, '');
        if (!cleaned) return null;
        const parsed = Number.parseFloat(cleaned);
        return Number.isFinite(parsed) ? parsed : null;
    }

    return null;
}

function coerceText(value) {
    if (typeof value === 'string') {
        return value.trim();
    }

    if (typeof value === 'number') {
        return String(value);
    }

    if (Array.isArray(value)) {
        return value.map(coerceText).filter(Boolean).join(' ').trim();
    }

    if (value && typeof value === 'object') {
        return String(value.text || value.content || value.value || '').trim();
    }

    return '';
}

function getFirstTextValue(source, paths) {
    for (const path of paths) {
        const value = coerceText(getValueByPath(source, path));
        if (value) {
            return value;
        }
    }
    return '';
}

function getFirstNumberValue(source, paths) {
    for (const path of paths) {
        const value = coerceNumber(getValueByPath(source, path));
        if (value !== null) {
            return value;
        }
    }
    return null;
}

function resolveArrayGeometry(item) {
    const raw = getFirstDefinedValue(item, [
        'bbox',
        'box',
        'bounds',
        'rect',
        'rectangle',
        'coords',
        'coordinates',
        'position',
        'location',
        'frame',
        'area',
        'text_box',
        'region.bbox',
        'region.box',
        'region.bounds',
        'region.rect',
        'region.position',
        'region.location',
        'region.frame',
        'region.area'
    ]);

    if (!Array.isArray(raw) || raw.length < 4) {
        return null;
    }

    const values = raw.slice(0, 4).map(coerceNumber);
    if (values.some(value => value === null)) {
        return null;
    }

    const [first, second, third, fourth] = values;
    const asWidth = third;
    const asHeight = fourth;
    const asRightWidth = third - first;
    const asBottomHeight = fourth - second;

    if (asRightWidth > 0 && asBottomHeight > 0 && (first + third > 100 || second + fourth > 100)) {
        return {
            x: first,
            y: second,
            width: asRightWidth,
            height: asBottomHeight
        };
    }

    return {
        x: first,
        y: second,
        width: asWidth,
        height: asHeight
    };
}

function resolveGeometry(item) {
    const arrayGeometry = resolveArrayGeometry(item);

    let x = getFirstNumberValue(item, [
        'x',
        'left',
        'x1',
        'minX',
        'min_x',
        'startX',
        'start_x',
        'bbox.x',
        'bbox.left',
        'bbox.x1',
        'box.x',
        'box.left',
        'bounds.x',
        'bounds.left',
        'rect.x',
        'rect.left',
        'position.x',
        'position.left',
        'location.x',
        'location.left',
        'frame.x',
        'frame.left',
        'area.x',
        'area.left',
        'text_box.x',
        'text_box.left',
        'region.x',
        'region.left',
        'region.position.x',
        'region.location.x',
        'region.frame.x',
        'region.area.x'
    ]);
    let y = getFirstNumberValue(item, [
        'y',
        'top',
        'y1',
        'minY',
        'min_y',
        'startY',
        'start_y',
        'bbox.y',
        'bbox.top',
        'bbox.y1',
        'box.y',
        'box.top',
        'bounds.y',
        'bounds.top',
        'rect.y',
        'rect.top',
        'position.y',
        'position.top',
        'location.y',
        'location.top',
        'frame.y',
        'frame.top',
        'area.y',
        'area.top',
        'text_box.y',
        'text_box.top',
        'region.y',
        'region.top',
        'region.position.y',
        'region.location.y',
        'region.frame.y',
        'region.area.y'
    ]);
    let width = getFirstNumberValue(item, [
        'width',
        'w',
        'bbox.width',
        'box.width',
        'bounds.width',
        'rect.width',
        'position.width',
        'location.width',
        'frame.width',
        'area.width',
        'text_box.width',
        'region.width',
        'size.width',
        'region.position.width',
        'region.location.width',
        'region.frame.width',
        'region.area.width'
    ]);
    let height = getFirstNumberValue(item, [
        'height',
        'h',
        'bbox.height',
        'box.height',
        'bounds.height',
        'rect.height',
        'position.height',
        'location.height',
        'frame.height',
        'area.height',
        'text_box.height',
        'region.height',
        'size.height',
        'region.position.height',
        'region.location.height',
        'region.frame.height',
        'region.area.height'
    ]);

    const right = getFirstNumberValue(item, [
        'right',
        'x2',
        'maxX',
        'max_x',
        'endX',
        'end_x',
        'bbox.right',
        'bbox.x2',
        'box.right',
        'bounds.right',
        'rect.right',
        'position.right',
        'location.right',
        'frame.right',
        'area.right',
        'text_box.right',
        'region.right',
        'region.position.right',
        'region.location.right',
        'region.frame.right',
        'region.area.right'
    ]);
    const bottom = getFirstNumberValue(item, [
        'bottom',
        'y2',
        'maxY',
        'max_y',
        'endY',
        'end_y',
        'bbox.bottom',
        'bbox.y2',
        'box.bottom',
        'bounds.bottom',
        'rect.bottom',
        'position.bottom',
        'location.bottom',
        'frame.bottom',
        'area.bottom',
        'text_box.bottom',
        'region.bottom',
        'region.position.bottom',
        'region.location.bottom',
        'region.frame.bottom',
        'region.area.bottom'
    ]);
    const centerX = getFirstNumberValue(item, [
        'cx',
        'centerX',
        'center_x',
        'bbox.cx',
        'bbox.centerX',
        'box.cx',
        'box.centerX',
        'position.cx',
        'position.centerX',
        'location.cx',
        'location.centerX',
        'frame.cx',
        'frame.centerX',
        'area.cx',
        'area.centerX',
        'region.cx',
        'region.centerX',
        'region.position.cx',
        'region.location.cx',
        'region.frame.cx',
        'region.area.cx'
    ]);
    const centerY = getFirstNumberValue(item, [
        'cy',
        'centerY',
        'center_y',
        'bbox.cy',
        'bbox.centerY',
        'box.cy',
        'box.centerY',
        'position.cy',
        'position.centerY',
        'location.cy',
        'location.centerY',
        'frame.cy',
        'frame.centerY',
        'area.cy',
        'area.centerY',
        'region.cy',
        'region.centerY',
        'region.position.cy',
        'region.location.cy',
        'region.frame.cy',
        'region.area.cy'
    ]);

    if (x === null && arrayGeometry) x = arrayGeometry.x;
    if (y === null && arrayGeometry) y = arrayGeometry.y;
    if ((width === null || width <= 0) && arrayGeometry) width = arrayGeometry.width;
    if ((height === null || height <= 0) && arrayGeometry) height = arrayGeometry.height;

    if ((width === null || width <= 0) && x !== null && right !== null) {
        width = right - x;
    }
    if ((height === null || height <= 0) && y !== null && bottom !== null) {
        height = bottom - y;
    }
    if (x === null && centerX !== null && width !== null) {
        x = centerX - (width / 2);
    }
    if (y === null && centerY !== null && height !== null) {
        y = centerY - (height / 2);
    }

    if (x === null || y === null) {
        return null;
    }

    width = width !== null && width > 0 ? width : 10;
    height = height !== null && height > 0 ? height : 5;
    width = Math.max(3, Math.min(100, width));
    height = Math.max(2, Math.min(100, height));
    x = Math.max(0, Math.min(100 - width, x));
    y = Math.max(0, Math.min(100 - height, y));

    return { x, y, width, height };
}

function normalizeShape(value) {
    const shape = String(value || 'bubble').trim().toLowerCase();
    if (shape.includes('sfx') || shape.includes('sound')) return 'sfx';
    if (shape.includes('box') || shape.includes('caption') || shape.includes('narration')) return 'box';
    return 'bubble';
}

function normalizeAlign(value) {
    const align = String(value || 'center').trim().toLowerCase();
    if (align.includes('left')) return 'left';
    if (align.includes('right')) return 'right';
    return 'center';
}

function clampInt(value, min, max) {
    return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : null;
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
        const arr = extractJsonBlocks(text);

        if (!Array.isArray(arr)) {
            logError('No structured OCR JSON found in response');
            log('Full response:', text);
            return [];
        }

        if (arr.length === 0) {
            log('Model returned empty OCR array');
            return [];
        }

        log(`Processing ${arr.length} items from AI response`);

        const validItems = arr.filter(item => {
            if (!item || typeof item !== 'object') {
                log('Invalid item (not an object):', item);
                return false;
            }

            const translation = getFirstTextValue(item, [
                'translation',
                'translation.text',
                'translated',
                'translated.text',
                'translated_text',
                'translatedText',
                'target',
                'target_text',
                'result',
                'output',
                'output.text',
                'content',
                'content.text',
                'message',
                'value',
                'text'
            ]);
            if (!translation) {
                log('Item missing translation:', item);
                return false;
            }

            if (!resolveGeometry(item)) {
                log('Item missing valid coordinates:', item);
                return false;
            }

            return true;
        }).map(item => {
            const geometry = resolveGeometry(item) || { x: 0, y: 0, width: 10, height: 5 };
            const original = getFirstTextValue(item, [
                'original',
                'original.text',
                'source',
                'source_text',
                'sourceText',
                'original_text',
                'originalText',
                'detected_text',
                'detectedText',
                'ocr',
                'ocr_text',
                'content.original',
                'text'
            ]);
            const translation = getFirstTextValue(item, [
                'translation',
                'translation.text',
                'translated',
                'translated.text',
                'translated_text',
                'translatedText',
                'target',
                'target_text',
                'result',
                'output',
                'output.text',
                'content',
                'content.text',
                'message',
                'value',
                'text'
            ]);
            const shape = normalizeShape(getFirstDefinedValue(item, [
                'shape',
                'kind',
                'type',
                'bubbleType',
                'regionType'
            ]));
            const align = normalizeAlign(getFirstDefinedValue(item, [
                'align',
                'alignment',
                'text_align',
                'textAlign'
            ]));
            const parsedLineCount = clampInt(Number.parseInt(getFirstDefinedValue(item, [
                'line_count',
                'lineCount',
                'lines',
                'estimated_lines'
            ]) ?? 0, 10), 1, 12);
            const parsedCharsPerLine = clampInt(Number.parseInt(getFirstDefinedValue(item, [
                'chars_per_line',
                'charsPerLine',
                'avg_chars_per_line',
                'average_chars_per_line'
            ]) ?? 0, 10), 2, 30);
            const parsedFontScale = coerceNumber(getFirstDefinedValue(item, [
                'font_scale',
                'fontScale',
                'text_scale',
                'scale'
            ]));

            return {
                x: geometry.x,
                y: geometry.y,
                width: geometry.width,
                height: geometry.height,
                original,
                translation,
                shape,
                align,
                lineCount: parsedLineCount,
                charsPerLine: parsedCharsPerLine,
                fontScale: parsedFontScale !== null ? Math.max(0.35, Math.min(1, parsedFontScale)) : null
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
    
    const models = await providerManager.getAllModels(provider, apiKey);
    return { models };
}

// Keep alive
chrome.runtime.onInstalled.addListener(() => log('Installed'));
log('Background ready');

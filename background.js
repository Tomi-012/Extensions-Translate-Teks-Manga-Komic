// Screen Translator Pro - Background Service Worker
// Version: Dynamic Model Selection + Improved Manga/Comic OCR

import { getSettings, getApiKey, getApiKeys } from './utils/storage.js';
import { LANGUAGES } from './utils/constants.js';
import * as providerManager from './providers/provider-manager.js';
import { VISION_FALLBACK_ORDER } from './providers/provider-manager.js';

const log = (...args) => console.log('[Background]', ...args);
const logError = (...args) => console.error('[Background]', ...args);
const OCR_MAX_IMAGE_DIMENSION = 2048; // Increased from 1600 for better manga detail
const OCR_MAX_IMAGE_BYTES = 3.5 * 1024 * 1024; // Increased from 2.4MB
const OCR_JPEG_QUALITY = 0.95; // Increased from 0.9 for sharper text

// In-memory cache of recent screenshot translations, keyed by a hash of
// the optimized image data + target language. Avoids paying for the same
// vision call twice when the user clicks FAB again on the same panel.
const OCR_RESULT_CACHE = new Map();
const OCR_RESULT_CACHE_MAX = 12;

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

    // No-op keepalive ping from content script to keep the SW alive
    // during long vision requests (defensive; MV3 also auto-extends
    // while a message is pending).
    if (action === 'keepalive') {
        sendResponse({ success: true });
        return false;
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

// Fast non-crypto hash for cache keying (djb2 variant). Good enough to
// detect "same screenshot" without a heavy SHA computation in the SW.
function hashString(str) {
    let hash = 5381;
    const len = str.length;
    // Sample the string to keep hashing cheap for large data URLs.
    const step = Math.max(1, Math.floor(len / 4096));
    for (let i = 0; i < len; i += step) {
        hash = ((hash << 5) + hash) + str.charCodeAt(i);
        hash |= 0; // force to int32
    }
    return `${len}:${(hash >>> 0).toString(36)}`;
}

function getCachedOcrResult(imageDataUrl, targetLang) {
    const key = `${hashString(imageDataUrl)}:${targetLang}`;
    return OCR_RESULT_CACHE.get(key) || null;
}

function setCachedOcrResult(imageDataUrl, targetLang, result) {
    const key = `${hashString(imageDataUrl)}:${targetLang}`;
    // Evict oldest entry if we're full (Map preserves insertion order).
    if (OCR_RESULT_CACHE.size >= OCR_RESULT_CACHE_MAX) {
        const firstKey = OCR_RESULT_CACHE.keys().next().value;
        OCR_RESULT_CACHE.delete(firstKey);
    }
    OCR_RESULT_CACHE.set(key, result);
}

async function processTranslation(data) {
    const { screenshot, targetLang, provider } = data;
    if (!screenshot || !screenshot.image) throw new Error('No screenshot');

    // --- Cache lookup: same image + same lang = instant result ---
    const cached = getCachedOcrResult(screenshot.image, targetLang);
    if (cached) {
        log('OCR cache hit — returning cached translation');
        return cached;
    }

    const apiKey = await getApiKey(provider);
    if (!apiKey) throw new Error(`API Key untuk ${provider} kosong. Cek pengaturan.`);

    // Check if provider supports vision
    if (!providerManager.supportsVision(provider)) {
        throw new Error(`${provider} tidak mendukung translate gambar. Pilih provider yang punya model vision.`);
    }

    const langObj = LANGUAGES.find(l => l.code === targetLang);
    const langName = langObj ? langObj.name : 'Indonesian';

    log(`Translating to ${langName} using ${provider}...`);

    // --- Build ordered provider list for cross-provider fallback ---
    // Start with the selected provider, then try the others in priority order.
    const allApiKeys = await getApiKeys();
    const fallbackProviders = [
        provider,
        ...VISION_FALLBACK_ORDER.filter(p => p !== provider && allApiKeys[p])
    ];

    // IMPORTANT: full prompt (with precise BOX SIZE RULES) is tried FIRST.
    // The recovery prompt is simpler and tends to produce looser/less
    // accurate box geometry, so we only use it as a fallback when the full
    // prompt fails to parse. This keeps geometry consistent across requests.
    const promptAttempts = [
        generateMangaPrompt(langName),
        generateRecoveryMangaPrompt(langName)
    ];

    // Minimum block count to consider an OCR result "acceptable" on the
    // first hit. If the model returns fewer blocks than this (but did NOT
    // explicitly say "no text"), we keep trying the next prompt / next
    // provider before giving up — this fixes the "only 1-2 bubbles show
    // up" bug where a timeout/truncation produced a partial result that
    // was prematurely accepted.
    const MIN_BLOCKS_FOR_ACCEPT = 3;

    const providerErrors = [];
    // Track the best (most complete) partial result across all attempts.
    // We only fall back to it if EVERY prompt/provider fails to reach the
    // threshold, so the user still sees something instead of nothing.
    let bestPartial = null;

    for (const currentProvider of fallbackProviders) {
        const currentKey = currentProvider === provider ? apiKey : allApiKeys[currentProvider];
        if (!currentKey) continue;
        if (!providerManager.supportsVision(currentProvider)) continue;

        if (currentProvider !== provider) {
            log(`Falling back to provider: ${currentProvider}`);
        }

        try {
            let textBlocks = [];
            let lastRawContent = '';
            let parseMeta = null;

            for (let index = 0; index < promptAttempts.length; index += 1) {
                const rawContent = await providerManager.vision(
                    currentProvider, screenshot.image, promptAttempts[index], currentKey, 'auto'
                );
                lastRawContent = rawContent;
                parseMeta = parseMangaOutput(rawContent);
                textBlocks = parseMeta.blocks || [];

                // Track the most complete partial result seen so far.
                if (textBlocks.length > (bestPartial?.textBlocks.length || 0)) {
                    bestPartial = {
                        textBlocks,
                        viewport: screenshot.viewport,
                        wasTruncated: parseMeta?.wasTruncated === true
                    };
                }

                // If model explicitly says "no text", stop trying entirely.
                if (textBlocks.length === 0 && looksLikeNoTextResponse(rawContent)) {
                    log(`OCR attempt ${index + 1} (${currentProvider}) returned no readable text`);
                    throw new Error('Model tidak menemukan teks pada gambar. Coba zoom panel manga yang ingin ditranslate.');
                }

                // Accept the result if it reaches the threshold OR if we've
                // exhausted all prompts for this provider and have at least
                // something. Below-threshold results fall through to the next
                // prompt attempt (and eventually the next provider).
                if (textBlocks.length >= MIN_BLOCKS_FOR_ACCEPT) {
                    if (currentProvider !== provider) {
                        log(`Cross-provider fallback succeeded with: ${currentProvider} (${textBlocks.length} blocks)`);
                    } else {
                        log(`OCR accepted: ${textBlocks.length} blocks (threshold ${MIN_BLOCKS_FOR_ACCEPT})`);
                    }
                    break;
                }

                if (textBlocks.length > 0) {
                    log(`OCR partial (${textBlocks.length} < ${MIN_BLOCKS_FOR_ACCEPT}), trying next prompt/provider for more`);
                }

                if (index < promptAttempts.length - 1) {
                    log(`OCR parse attempt ${index + 1} (${currentProvider}) produced ${textBlocks.length} blocks, retrying with alternate prompt`);
                } else {
                    logError(`OCR parse attempt ${index + 1} (${currentProvider}) produced ${textBlocks.length} blocks`);
                }
            }

            // Accept this provider's result if it reached the threshold, OR
            // if it's the last provider (use whatever we have rather than
            // showing nothing).
            const isLastProvider = currentProvider === fallbackProviders[fallbackProviders.length - 1];
            if (textBlocks.length >= MIN_BLOCKS_FOR_ACCEPT || (textBlocks.length > 0 && isLastProvider)) {
                const result = {
                    textBlocks: textBlocks,
                    viewport: screenshot.viewport,
                    wasTruncated: parseMeta?.wasTruncated === true
                };

                // BUG FIX: Only cache high-quality, complete results. Caching
                // truncated/partial results caused the "only 1-2 bubbles,
                // retry doesn't help" bug because the cache returned the
                // same bad result forever.
                if (!result.wasTruncated && textBlocks.length >= MIN_BLOCKS_FOR_ACCEPT) {
                    setCachedOcrResult(screenshot.image, targetLang, result);
                } else {
                    log(`Skipping cache: result is partial/truncated (${textBlocks.length} blocks, wasTruncated=${result.wasTruncated})`);
                }
                return result;
            }

            // Below threshold and not last provider -> continue to next provider
            log(`Provider ${currentProvider} returned only ${textBlocks.length} blocks, trying next provider`);

        } catch (e) {
            // Don't fallback to another provider if there's no text in the image,
            // or if the key is auth/billing blocked on this provider.
            if (e.message && e.message.includes('tidak menemukan teks')) {
                throw e;
            }
            if (e.kind === 'auth' || e.kind === 'billing') {
                if (currentProvider === provider) {
                    logError(`Primary provider auth/billing error, not falling back:`, e.message);
                    throw e;
                }
            }
            logError(`Provider ${currentProvider} failed:`, e.message);
            providerErrors.push(`${currentProvider}: ${e.message}`);
        }
    }

    // All providers exhausted. If we collected any partial result along
    // the way, return it rather than showing nothing — the user can
    // always click the FAB again to retry for a fuller result (and since
    // partial/truncated results are never cached, retry will actually
    // hit the model again).
    if (bestPartial && bestPartial.textBlocks.length > 0) {
        log(`All providers fell below threshold; returning best partial: ${bestPartial.textBlocks.length} blocks`);
        return bestPartial;
    }

    // All providers exhausted with no usable result
    const errorSummary = providerErrors.length > 1
        ? `Semua provider gagal:\n${providerErrors.join('\n')}`
        : providerErrors[0] || 'Translate gambar gagal.';
    throw new Error(errorSummary);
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
    return `You are an expert manga/comic translator. You are analyzing a screenshot of a manga/comic page that will be cropped to the VISIBLE VIEWPORT.

CRITICAL TASK: Detect and translate EVERY SINGLE piece of text visible in the image.

REQUIRED - You MUST find ALL of these text types:
- All speech bubbles (round, oval, rectangular, cloud-shaped, thought bubbles)
- All narration/caption boxes (usually at top/bottom/sides of panel)
- All sound effects / SFX (large stylized text)
- All character voiceovers, inner monologues
- All chapter titles, page headers, footers
- All small side-text, signs, banners, writing on objects
- Any other visible text, no matter how small

DO NOT SKIP OR MERGE any text regions. Every distinct bubble/box is a SEPARATE entry.

COORDINATE SYSTEM - EXTREMELY IMPORTANT:
- x, y, width, height are PERCENTAGES (0 to 100) of the VISIBLE screenshot area.
- (0,0) is the TOP-LEFT corner of the screenshot.
- (100,100) is the BOTTOM-RIGHT corner.
- x,y = TOP-LEFT corner of the bubble's bounding box.
- width,height = size of the bubble's bounding box.

BOX SIZE RULES - CRITICAL:
- Return a TIGHT bounding box around the VISIBLE TEXT, NOT the entire bubble shape.
- The box should match the SIZE OF THE TEXT, not the size of the bubble container.
- If the bubble has lots of empty space around the text, return a smaller box that just covers the text.
- If the text is short (e.g. "Yes!"), return a SMALL box, NOT a big one.
- NEVER return a box that is larger than the original text region.
- The box size MUST be proportional to the amount of text it contains.
- Coordinates must be PRECISE — the overlay will be placed EXACTLY at these coordinates.

TRANSLATION RULES:
- Translate into ${targetLang} naturally and idiomatically.
- Keep translations concise to fit in the bubble.
- Preserve tone, emotion, and register.
- For SFX, use onomatopoeia appropriate for ${targetLang}.

OUTPUT FORMAT:
Return ONLY a valid JSON array. No markdown, no code fences, no explanation.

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
    "original": "original text here",
    "translation": "translated text here"
  }
]

shape values: "bubble" | "box" | "sfx" | "thought"
align values: "center" | "left" | "right"

REMEMBER: Return EVERY visible text region. Missing text = failed task.`;
}

function generateRecoveryMangaPrompt(targetLang) {
    return `OCR and translate ALL visible text in this manga/comic image to ${targetLang}.

Return ONLY a valid JSON array. Start with [ and end with ]. No markdown.

Include EVERY text region you can see — bubbles, captions, SFX, titles, signs.

Each item:
{
  "x": 12.3,
  "y": 45.6,
  "width": 9.8,
  "height": 7.2,
  "original": "original text",
  "translation": "translated text"
}

CRITICAL:
- x, y, width, height are PERCENTAGES (0-100) of the image.
- (0,0) = top-left, (100,100) = bottom-right of the visible screenshot.
- x,y is the TOP-LEFT corner of the text bounding box.
- width,height must be a TIGHT box around the TEXT itself (NOT the full bubble shape).
- If text is short, return a SMALL box. Box size must match the text amount.
- NEVER return a box larger than the original text region.
- Return EVERY visible text region as a separate entry.
- If no text exists, return [].`;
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

/**
 * Attempt to repair a JSON array that was truncated by max_tokens limit.
 * Strategy: find the last complete object inside the array and close it.
 */
function repairTruncatedJsonArray(text) {
    let normalized = String(text || '').trim();

    // Strip code fences / leading "json"
    normalized = normalized
        .replace(/```json\s*/gi, '')
        .replace(/```\s*/g, '')
        .replace(/^\s*json\s*/i, '')
        .trim();

    if (!normalized.startsWith('[')) {
        return null;
    }

    // Already valid? no repair needed
    try {
        const parsed = JSON.parse(normalized);
        if (Array.isArray(parsed)) return parsed;
    } catch {
        // continue to repair
    }

    // Find the last complete "}" that closes an object in the array.
    // We walk backward to find the last '}' that is followed only by
    // whitespace / comma / partial next object.
    let lastCompleteEnd = -1;
    let inString = false;
    let escaped = false;
    let depth = 0;

    for (let i = 0; i < normalized.length; i += 1) {
        const ch = normalized[i];
        if (inString) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inString = false;
            continue;
        }
        if (ch === '"') { inString = true; continue; }
        if (ch === '{') depth += 1;
        else if (ch === '}') {
            depth -= 1;
            if (depth === 0) lastCompleteEnd = i;
        }
    }

    if (lastCompleteEnd > 0) {
        const truncated = normalized.slice(0, lastCompleteEnd + 1) + ']';
        try {
            const parsed = JSON.parse(truncated);
            if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        } catch {
            // fall through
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
 * Parse manga/comic OCR output with robust error handling.
 * Returns an object: { blocks, wasTruncated, rawCount } so callers can
 * detect suspiciously short responses and retry if needed.
 */
function parseMangaOutput(text) {
    if (!text) {
        logError('Empty response from AI');
        return { blocks: [], wasTruncated: false, rawCount: 0 };
    }

    log('Raw AI response length:', text.length);
    log('Raw AI response preview:', text.substring(0, 300));

    try {
        let arr = extractJsonBlocks(text);
        let wasTruncated = false;

        // Fallback: response was truncated by max_tokens. Try to recover
        // the complete objects that were returned before truncation.
        if (!Array.isArray(arr) || arr.length === 0) {
            const repaired = repairTruncatedJsonArray(text);
            if (repaired && repaired.length > 0) {
                log(`Recovered ${repaired.length} blocks from truncated JSON response`);
                arr = repaired;
                wasTruncated = true;
            }
        }

        // Secondary truncation signal: the text doesn't end with `]` or `]}`.
        // This catches cases where extractJsonBlocks succeeded by accident
        // on a partial parse but the model still got cut off mid-stream.
        const trimmed = text.trim();
        if (!trimmed.endsWith(']') && !trimmed.endsWith('}')) {
            wasTruncated = true;
            log('Response likely truncated (does not end with ] or })');
        }

        if (!Array.isArray(arr)) {
            logError('No structured OCR JSON found in response');
            log('Full response:', text);
            return { blocks: [], wasTruncated, rawCount: 0 };
        }

        if (arr.length === 0) {
            log('Model returned empty OCR array');
            return { blocks: [], wasTruncated, rawCount: 0 };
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

        return { blocks: validItems, wasTruncated, rawCount: arr.length };

    } catch (e) {
        logError('Unexpected parse error:', e.message);
        log('Raw text:', text.substring(0, 500));
        return { blocks: [], wasTruncated: true, rawCount: 0 };
    }
}

// --- Batch Translation ---
// Single combined request that translates ALL texts at once via a
// numbered-line prompt, with cross-provider fallback for robustness.
async function handleTranslateBatch(data) {
    const { texts, targetLang, provider } = data;
    if (!texts?.length) return { translations: [] };

    const allApiKeys = await getApiKeys();
    const apiKey = allApiKeys[provider];

    // Provider chain: selected first, then others with stored keys.
    const fallbackProviders = [
        provider,
        ...VISION_FALLBACK_ORDER.filter(p => p !== provider && allApiKeys[p])
    ];

    const langObj = LANGUAGES.find(l => l.code === targetLang);
    const langName = langObj ? langObj.name : 'Indonesian';
    const prompt = buildBatchTranslationPrompt(texts, langName);

    let lastError = null;

    for (const currentProvider of fallbackProviders) {
        const currentKey = allApiKeys[currentProvider];
        if (!currentKey) continue;

        try {
            const raw = await providerManager.translate(
                currentProvider, prompt, targetLang, 'auto', currentKey
            );

            const translations = parseBatchTranslationOutput(raw, texts.length);
            if (translations && translations.length === texts.length) {
                return { translations };
            }
            // Mismatch/parse failure -> try next provider
            lastError = new Error(`Batch parse mismatch (${translations?.length || 0}/${texts.length})`);
        } catch (e) {
            lastError = e;
            if (e.kind === 'auth' || e.kind === 'billing') {
                if (currentProvider === provider) break; // primary key broken, stop
            }
        }
    }

    logError('Batch translation failed, returning originals:', lastError?.message);
    return { translations: texts };
}

function buildBatchTranslationPrompt(texts, langName) {
    const lines = texts.map((t, i) => `${i + 1}. ${t}`).join('\n');
    return `Translate each numbered line below into ${langName}.
Rules:
- Return ONLY the translations, one per line, numbered exactly like the input.
- Keep the same numbering "N. " prefix on every output line.
- Do not merge, split, or reorder lines.
- Do not add any explanation, preamble, or markdown.

${lines}`;
}

function parseBatchTranslationOutput(raw, expectedCount) {
    if (!raw || typeof raw !== 'string') return null;

    const lines = raw.split('\n')
        .map(l => l.trim())
        .filter(l => l.length > 0);

    const translations = [];
    for (const line of lines) {
        // Strip leading "N. " or "N)" numbering
        const match = line.match(/^\d+\s*[.)]\s*(.*)$/s);
        const text = match ? match[1].trim() : line;
        translations.push(text);
    }

    // If we got at least the expected count, take the first N.
    if (translations.length >= expectedCount) {
        return translations.slice(0, expectedCount);
    }

    // Edge case: model merged some lines. Return what we have (padded by caller
    // with originals via the fallback return in handleTranslateBatch).
    return translations;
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

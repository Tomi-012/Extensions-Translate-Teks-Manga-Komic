// Screen Translator Pro - Background Service Worker
// Version 2.3: Zero-Hardcode Dynamic Vision Auto-Discovery (<30s) + Multi-Provider Auto + Pixel-Precise Manga Bubble Refinement

import { getSettings, getApiKey, getApiKeys, filterEnabledApiKeys } from './utils/storage.js';
import { LANGUAGES, AUTO_ALL_PROVIDER_ID } from './utils/constants.js';
import * as providerManager from './providers/provider-manager.js';
import { createUserAbortError, isUserAbortError } from './providers/common.js';
import {
  generateMangaPrompt,
  generateRecoveryMangaPrompt,
  parseMangaOutput,
  parseStreamingMangaBlocks,
  looksLikeNoTextResponse
} from './utils/manga-parser.js';
import { refineBlocksFromDataUrl } from './utils/bubble-refiner.js';
import { detectLetterboxCrop, remapBlocksFromCrop } from './utils/manga-cropper.js';

const log = (...args) => console.log('[Background]', ...args);
const logError = (...args) => console.error('[Background]', ...args);

const OCR_MAX_IMAGE_DIMENSION = 1088;
const OCR_JPEG_QUALITY = 0.80;

// In-memory cache of recent screenshot translations
const OCR_RESULT_CACHE = new Map();
const OCR_RESULT_CACHE_MAX = 12;

// Track active AbortControllers per requestId/tabId so pressing Stop aborts live AI fetch() immediately
const ACTIVE_CONTROLLERS = new Map(); // key: requestId -> { controller, tabId }

function registerRequestController(requestId, tabId) {
  const key = requestId || `tab_${tabId ?? 'global'}_${Date.now()}`;
  const controller = new AbortController();
  ACTIVE_CONTROLLERS.set(key, { controller, tabId: tabId ?? null });
  return { key, controller };
}

function releaseRequestController(key) {
  if (key) ACTIVE_CONTROLLERS.delete(key);
}

function abortRequests({ requestId = null, tabId = null } = {}) {
  let abortedCount = 0;
  for (const [key, entry] of ACTIVE_CONTROLLERS.entries()) {
    const matchesReq = requestId && key === requestId;
    const matchesTab = tabId !== null && tabId !== undefined && entry.tabId === tabId;
    if (matchesReq || (!requestId && matchesTab)) {
      try {
        entry.controller.abort();
      } catch {
        // ignore
      }
      ACTIVE_CONTROLLERS.delete(key);
      abortedCount++;
    }
  }
  if (abortedCount > 0) {
    log(`Aborted ${abortedCount} active AI request(s) (requestId=${requestId || '-'}, tabId=${tabId ?? '-'})`);
  }
  return abortedCount;
}

chrome.tabs?.onRemoved?.addListener(tabId => {
  abortRequests({ tabId });
});

log('Background service worker active (Dynamic Vision Auto-Discovery + Bubble Refinement Mode)');

function respondWith(sendResponse, work) {
  Promise.resolve()
    .then(work)
    .then(result => sendResponse({ success: true, data: result }))
    .catch(error => {
      if (isUserAbortError(error)) {
        sendResponse({ success: false, aborted: true, error: 'Terjemahan dihentikan oleh pengguna.' });
        return;
      }
      logError('Message handling error:', error);
      sendResponse({ success: false, error: error.message || 'Unknown background error' });
    });
}

// --- Main Message Listener ---
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  const { action, data } = request;
  const senderTabId = sender?.tab?.id ?? null;

  if (action === 'captureScreen') {
    respondWith(sendResponse, () => captureScreen());
    return true;
  }

  if (action === 'cancelTranslation') {
    const abortedCount = abortRequests({
      requestId: data?.requestId || null,
      tabId: senderTabId
    });
    sendResponse({ success: true, data: { abortedCount } });
    return false;
  }

  if (action === 'translateScreen') {
    const { key, controller } = registerRequestController(data?.requestId, senderTabId);
    respondWith(sendResponse, async () => {
      try {
        return await processTranslation(data, controller.signal, senderTabId);
      } finally {
        releaseRequestController(key);
      }
    });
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
    const { key, controller } = registerRequestController(data?.requestId, senderTabId);
    respondWith(sendResponse, async () => {
      try {
        return await handleTranslateBatch(data, controller.signal);
      } finally {
        releaseRequestController(key);
      }
    });
    return true;
  }

  if (action === 'getAvailableModels') {
    respondWith(sendResponse, () => handleGetModels(data));
    return true;
  }

  if (action === 'keepalive') {
    sendResponse({ success: true });
    return false;
  }

  return false;
});

// --- Screen Capture with Exact Viewport, Scroll & Scrollbar Calibration ---

async function captureScreen() {
  log('Capturing screen...');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    // Ambil metadata viewport & scroll TEPAT sebelum capture agar 1:1 konsisten
    const [{ result: viewportInfo }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => ({
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        clientWidth: document.documentElement.clientWidth || window.innerWidth,
        clientHeight: document.documentElement.clientHeight || window.innerHeight,
        scrollX: window.scrollX || window.pageXOffset || 0,
        scrollY: window.scrollY || window.pageYOffset || 0,
        devicePixelRatio: window.devicePixelRatio || 1,
        visualViewportWidth: window.visualViewport?.width || window.innerWidth,
        visualViewportHeight: window.visualViewport?.height || window.innerHeight
      })
    });

    const screenshot = await chrome.tabs.captureVisibleTab(null, { format: 'jpeg', quality: 92 });
    const optimized = await optimizeScreenshotForOcr(screenshot);

    // Kalibrasi dimensi render CSS aktual dari bitmap hasil captureVisibleTab:
    // Di Windows Chrome, captureVisibleTab sering menangkap clientWidth (tanpa scrollbar)
    // atau innerWidth tergantung OS/zoom. Dengan membagi bitmapWidth / dpr, offset scrollbar
    // 15-17px hilang total!
    const dpr = viewportInfo.devicePixelRatio || 1;
    let renderWidth = viewportInfo.clientWidth;
    let renderHeight = viewportInfo.clientHeight;

    if (optimized.bitmapWidth > 0 && optimized.bitmapHeight > 0) {
      const cssFromBitmapW = optimized.bitmapWidth / dpr;
      const cssFromBitmapH = optimized.bitmapHeight / dpr;

      // Pilih dimensi yang paling dekat dengan bitmap aktual
      if (Math.abs(cssFromBitmapW - viewportInfo.clientWidth) <= 3) {
        renderWidth = viewportInfo.clientWidth;
      } else if (Math.abs(cssFromBitmapW - viewportInfo.innerWidth) <= 3) {
        renderWidth = viewportInfo.innerWidth;
      } else {
        renderWidth = cssFromBitmapW;
      }

      if (Math.abs(cssFromBitmapH - viewportInfo.clientHeight) <= 3) {
        renderHeight = viewportInfo.clientHeight;
      } else if (Math.abs(cssFromBitmapH - viewportInfo.innerHeight) <= 3) {
        renderHeight = viewportInfo.innerHeight;
      } else {
        renderHeight = cssFromBitmapH;
      }
    }

    const calibratedViewport = {
      width: renderWidth,
      height: renderHeight,
      scrollX: viewportInfo.scrollX,
      scrollY: viewportInfo.scrollY,
      devicePixelRatio: dpr,
      bitmapWidth: optimized.bitmapWidth,
      bitmapHeight: optimized.bitmapHeight
    };

    log(
      'Screenshot captured:',
      `${optimized.bitmapWidth}x${optimized.bitmapHeight}px`,
      `CSS render: ${renderWidth.toFixed(1)}x${renderHeight.toFixed(1)}`,
      `scroll: (${viewportInfo.scrollX}, ${viewportInfo.scrollY}) DPR: ${dpr}`,
      optimized.cropNorm?.cropped
        ? `AUTO-CROPPED manga area: x=${(optimized.cropNorm.x * 100).toFixed(1)}% w=${(optimized.cropNorm.width * 100).toFixed(1)}%`
        : 'full-frame'
    );

    return {
      image: optimized.dataUrl,
      viewport: calibratedViewport,
      cropNorm: optimized.cropNorm || { x: 0, y: 0, width: 1, height: 1, cropped: false }
    };
  } catch (e) {
    logError('Capture failed:', e);
    throw new Error('Gagal capture screen. Reload halaman ini.');
  }
}

function hashString(str) {
  let hash = 5381;
  const len = str.length;
  const step = Math.max(1, Math.floor(len / 4096));
  for (let i = 0; i < len; i += step) {
    hash = ((hash << 5) + hash) + str.charCodeAt(i);
    hash |= 0;
  }
  return `${len}:${(hash >>> 0).toString(36)}`;
}

function getCachedOcrResult(imageDataUrl, targetLang) {
  const key = `${hashString(imageDataUrl)}:${targetLang}`;
  return OCR_RESULT_CACHE.get(key) || null;
}

function setCachedOcrResult(imageDataUrl, targetLang, result) {
  const key = `${hashString(imageDataUrl)}:${targetLang}`;
  if (OCR_RESULT_CACHE.size >= OCR_RESULT_CACHE_MAX) {
    const firstKey = OCR_RESULT_CACHE.keys().next().value;
    OCR_RESULT_CACHE.delete(firstKey);
  }
  OCR_RESULT_CACHE.set(key, result);
}

function hasUsableGeometry(blocks) {
  if (!Array.isArray(blocks) || blocks.length === 0) return false;
  // Cek apakah semua block rusak/menumpuk di titik persis sama
  if (blocks.length >= 3) {
    const uniqueCoords = new Set(blocks.map(b => `${Math.round(b.x)},${Math.round(b.y)}`));
    if (uniqueCoords.size === 1) return false;
  }
  const hasBloatedShortBox = blocks.some(
    b => b.shape !== 'sfx' && b.width > 55 && String(b.translation || '').trim().length <= 20
  );
  if (hasBloatedShortBox) return false;
  return true;
}

// --- Core Manga Vision Translation Pipeline ---

async function processTranslation(data, signal = null, senderTabId = null) {
  if (signal?.aborted) throw createUserAbortError();
  const { screenshot, targetLang, provider: requestedProvider, model: requestedModel, requestId } = data;
  if (!screenshot || !screenshot.image) throw new Error('No screenshot');

  // Helper Streaming SSE: kirim bubble bertahap ke tab aktif begitu objek JSON selesai diterima
  const createPartialEmitter = (defaultCoordOrder = 'yx') => {
    if (!senderTabId || !requestId) return null;
    let lastCount = 0;
    let lastEmitMs = 0;
    let emitSeq = 0;
    let inFlight = false;
    return (partialText, meta = null) => {
      if (signal?.aborted || inFlight) return;
      const now = Date.now();
      if (now - lastEmitMs < 180) return;
      const coordOrder = meta?.coordOrder || defaultCoordOrder || 'yx';
      const blocks = parseStreamingMangaBlocks(partialText, { coordOrder });
      if (blocks.length <= lastCount || !hasUsableGeometry(blocks)) return;
      lastCount = blocks.length;
      lastEmitMs = now;
      const mySeq = ++emitSeq;
      inFlight = true;
      refineBlocksFromDataUrl(blocks, screenshot.image)
        .then(refinedOnCrop => {
          if (signal?.aborted || mySeq !== emitSeq) return;
          const refinedBlocks = remapBlocksFromCrop(refinedOnCrop, screenshot.cropNorm);
          chrome.tabs.sendMessage(senderTabId, {
            action: 'streamBubbles',
            requestId,
            data: { textBlocks: refinedBlocks, viewport: screenshot.viewport }
          }).catch(() => {});
        })
        .catch(() => {})
        .finally(() => {
          inFlight = false;
        });
    };
  };

  const settings = await getSettings();
  const disabledProviders = Array.isArray(settings.disabledProviders) ? settings.disabledProviders : [];
  const disabledSet = new Set(disabledProviders.map(p => String(p).toLowerCase()));
  const provider = requestedProvider || settings.provider || 'openrouter';
  const modelId = requestedModel || settings.providerModels?.[provider] || settings.model || 'auto';
  const allApiKeys = await getApiKeys();
  const enabledApiKeys = filterEnabledApiKeys(allApiKeys, disabledProviders);

  const cacheScope = `${targetLang}:${provider}:${[...disabledSet].sort().join(',')}`;
  const cached = getCachedOcrResult(screenshot.image, cacheScope);
  if (cached) {
    log('OCR cache hit — returning cached translation (with fresh capture viewport)');
    return {
      ...cached,
      viewport: screenshot.viewport
    };
  }

  const langObj = LANGUAGES.find(l => l.code === targetLang);
  const langName = langObj ? langObj.name : 'Indonesian';

  const promptAttempts = [
    generateMangaPrompt(langName),
    generateRecoveryMangaPrompt(langName)
  ];

  // ===== MODE 1: AUTO (SEMUA PROVIDER AKTIF) =====
  if (providerManager.isAutoAll(provider)) {
    if (Object.keys(enabledApiKeys).length === 0) {
      throw new Error('Semua provider AI sedang dimatikan atau belum memiliki API key. Aktifkan minimal 1 provider di Pengaturan.');
    }
    log(`Translating to ${langName} using Auto (All Enabled Providers: ${Object.keys(enabledApiKeys).join(', ')}), mode=${modelId}...`);
    let bestPartial = null;
    let lastError = null;

    for (let index = 0; index < promptAttempts.length; index++) {
      if (signal?.aborted) throw createUserAbortError();
      try {
        const onPartialText = index === 0 ? createPartialEmitter('yx') : null;
        const res = await providerManager.visionAutoAll(
          screenshot.image,
          promptAttempts[index],
          enabledApiKeys,
          modelId,
          { signal, onPartialText }
        );
        if (signal?.aborted) throw createUserAbortError();
        const parseMeta = parseMangaOutput(res.content, { coordOrder: res.coordOrder || 'yx' });
        const blocks = parseMeta.blocks || [];

        if (blocks.length === 0 && looksLikeNoTextResponse(res.content)) {
          throw new Error('Model tidak menemukan teks pada gambar. Coba zoom panel manga yang ingin ditranslate.');
        }

        if (blocks.length > (bestPartial?.textBlocks?.length || 0)) {
          bestPartial = {
            textBlocks: blocks,
            viewport: screenshot.viewport,
            wasTruncated: parseMeta.wasTruncated === true,
            usedProvider: res.provider,
            usedModel: res.model
          };
        }

        if (blocks.length > 0 && !parseMeta.wasTruncated && hasUsableGeometry(blocks)) {
          const refinedOnCrop = await refineBlocksFromDataUrl(blocks, screenshot.image);
          if (signal?.aborted) throw createUserAbortError();
          const refinedBlocks = remapBlocksFromCrop(refinedOnCrop, screenshot.cropNorm);
          const result = {
            textBlocks: refinedBlocks,
            viewport: screenshot.viewport,
            wasTruncated: false,
            usedProvider: res.provider,
            usedModel: res.model
          };
          setCachedOcrResult(screenshot.image, cacheScope, result);
          log(`Auto-All OCR success via ${res.provider}/${res.model}: ${refinedBlocks.length} refined blocks`);
          return result;
        }
      } catch (e) {
        if (isUserAbortError(e, signal)) throw createUserAbortError();
        if (e.message && e.message.includes('tidak menemukan teks')) throw e;
        lastError = e;
        logError(`Auto-All attempt ${index + 1} failed:`, e.message);
      }
    }

    if (signal?.aborted) throw createUserAbortError();
    if (bestPartial && bestPartial.textBlocks.length > 0) {
      const refinedOnCrop = await refineBlocksFromDataUrl(bestPartial.textBlocks, screenshot.image);
      bestPartial.textBlocks = remapBlocksFromCrop(refinedOnCrop, screenshot.cropNorm);
      return bestPartial;
    }

    throw lastError || new Error('Semua provider Vision aktif gagal menerjemahkan gambar.');
  }

  // ===== MODE 2: PROVIDER TUNGGAL + DYNAMIC SPEED-ORDERED FALLBACK =====
  if (disabledSet.has(String(provider).toLowerCase())) {
    throw new Error(`${providerManager.getProviderLabel(provider)} sedang dimatikan di Pengaturan AI. Aktifkan terlebih dahulu atau pilih provider lain.`);
  }

  const apiKey = enabledApiKeys[provider] || (await getApiKey(provider));
  if (!apiKey) {
    throw new Error(`API Key untuk ${providerManager.getProviderLabel(provider)} kosong. Cek pengaturan.`);
  }

  log(`Translating to ${langName} using ${provider} (model=${modelId})...`);

  const dynamicOthers = await providerManager.getDynamicFallbackProviders(provider, enabledApiKeys);
  const fallbackProviders = [provider, ...dynamicOthers].filter(pid => !disabledSet.has(String(pid).toLowerCase()));

  const providerErrors = [];
  let bestPartial = null;

  for (const currentProvider of fallbackProviders) {
    if (signal?.aborted) throw createUserAbortError();
    const currentKey = currentProvider === provider ? apiKey : enabledApiKeys[currentProvider];
    if (!currentKey) continue;

    const currentModel = currentProvider === provider
      ? modelId
      : (settings.providerModels?.[currentProvider] || 'auto');

    if (currentProvider !== provider) {
      log(`Falling back to fastest alternate enabled provider: ${currentProvider}`);
    }

    try {
      for (let index = 0; index < promptAttempts.length; index++) {
        if (signal?.aborted) throw createUserAbortError();
        const cachedEntryPre = await providerManager.getCachedProviderEntry(currentProvider, currentKey).catch(() => null);
        const matchedModelPre = cachedEntryPre?.models?.find(m => m.id === currentModel) || cachedEntryPre?.models?.[0];
        const onPartialText = index === 0 ? createPartialEmitter(matchedModelPre?.coordOrder || 'yx') : null;
        const rawContent = await providerManager.vision(
          currentProvider,
          screenshot.image,
          promptAttempts[index],
          currentKey,
          currentModel,
          { signal, onPartialText }
        );
        if (signal?.aborted) throw createUserAbortError();

        const cachedEntry = await providerManager.getCachedProviderEntry(currentProvider, currentKey).catch(() => null);
        const matchedModel = cachedEntry?.models?.find(m => m.id === currentModel) || cachedEntry?.models?.[0];
        const parseMeta = parseMangaOutput(rawContent, { coordOrder: matchedModel?.coordOrder || 'yx' });
        const blocks = parseMeta.blocks || [];

        if (blocks.length === 0 && looksLikeNoTextResponse(rawContent)) {
          throw new Error('Model tidak menemukan teks pada gambar. Coba zoom panel manga yang ingin ditranslate.');
        }

        if (blocks.length > (bestPartial?.textBlocks?.length || 0)) {
          bestPartial = {
            textBlocks: blocks,
            viewport: screenshot.viewport,
            wasTruncated: parseMeta.wasTruncated === true,
            usedProvider: currentProvider
          };
        }

        if (blocks.length > 0 && !parseMeta.wasTruncated && hasUsableGeometry(blocks)) {
          const refinedOnCrop = await refineBlocksFromDataUrl(blocks, screenshot.image);
          if (signal?.aborted) throw createUserAbortError();
          const refinedBlocks = remapBlocksFromCrop(refinedOnCrop, screenshot.cropNorm);
          const result = {
            textBlocks: refinedBlocks,
            viewport: screenshot.viewport,
            wasTruncated: false,
            usedProvider: currentProvider
          };
          setCachedOcrResult(screenshot.image, cacheScope, result);
          log(`OCR accepted via ${currentProvider}: ${refinedBlocks.length} refined blocks`);
          return result;
        }

        log(
          `OCR attempt ${index + 1} (${currentProvider}) incomplete (${blocks.length} blocks, truncated=${parseMeta.wasTruncated}), retrying...`
        );
      }
    } catch (e) {
      if (isUserAbortError(e, signal)) throw createUserAbortError();
      if (e.message && e.message.includes('tidak menemukan teks')) throw e;
      if ((e.kind === 'auth' || e.kind === 'billing') && currentProvider === provider && fallbackProviders.length === 1) {
        throw e;
      }
      logError(`Provider ${currentProvider} failed:`, e.message);
      providerErrors.push(`${providerManager.getProviderLabel(currentProvider)}: ${e.message}`);
    }
  }

  if (signal?.aborted) throw createUserAbortError();
  if (bestPartial && bestPartial.textBlocks.length > 0) {
    const refinedOnCrop = await refineBlocksFromDataUrl(bestPartial.textBlocks, screenshot.image);
    bestPartial.textBlocks = remapBlocksFromCrop(refinedOnCrop, screenshot.cropNorm);
    return bestPartial;
  }

  const errorSummary = providerErrors.length > 1
    ? `Semua provider gagal:\n${providerErrors.join('\n')}`
    : providerErrors[0] || 'Translate gambar gagal.';
  throw new Error(errorSummary);
}

// --- Image Auto-Crop (Remove Letterbox Bars) & Sharp Optimization ---

async function optimizeScreenshotForOcr(dataUrl) {
  const defaultCrop = { x: 0, y: 0, width: 1, height: 1, cropped: false };
  try {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return { dataUrl, bitmapWidth: 0, bitmapHeight: 0, cropNorm: defaultCrop };
    }

    const originalBlob = await dataUrlToBlob(dataUrl);
    if (!originalBlob) {
      return { dataUrl, bitmapWidth: 0, bitmapHeight: 0, cropNorm: defaultCrop };
    }

    const imageBitmap = await createImageBitmap(originalBlob);
    const origW = imageBitmap.width;
    const origH = imageBitmap.height;

    // 1. Deteksi otomatis margin letterbox kiri/kanan/atas/bawah pada resolusi ringan (~480px)
    let cropNorm = defaultCrop;
    try {
      const probeScale = Math.min(1, 480 / Math.max(origW, origH));
      const pw = Math.max(1, Math.round(origW * probeScale));
      const ph = Math.max(1, Math.round(origH * probeScale));
      const probeCanvas = new OffscreenCanvas(pw, ph);
      const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
      if (probeCtx) {
        probeCtx.drawImage(imageBitmap, 0, 0, pw, ph);
        cropNorm = detectLetterboxCrop(probeCtx.getImageData(0, 0, pw, ph));
      }
    } catch (cropErr) {
      logError('Letterbox crop detection skipped:', cropErr?.message || cropErr);
    }

    const sx = cropNorm.cropped ? Math.round(cropNorm.x * origW) : 0;
    const sy = cropNorm.cropped ? Math.round(cropNorm.y * origH) : 0;
    const sw = cropNorm.cropped ? Math.max(1, Math.round(cropNorm.width * origW)) : origW;
    const sh = cropNorm.cropped ? Math.max(1, Math.round(cropNorm.height * origH)) : origH;

    // Update cropNorm dengan rasio piksel bulat eksak agar pemetaan balik 100% sub-pixel akurat
    if (cropNorm.cropped) {
      cropNorm = {
        x: sx / origW,
        y: sy / origH,
        width: sw / origW,
        height: sh / origH,
        cropped: true
      };
    }

    const longestSide = Math.max(sw, sh);
    const scale = Math.min(1, OCR_MAX_IMAGE_DIMENSION / longestSide);
    const targetWidth = Math.max(1, Math.round(sw * scale));
    const targetHeight = Math.max(1, Math.round(sh * scale));
    const canvas = new OffscreenCanvas(targetWidth, targetHeight);
    const context = canvas.getContext('2d', { alpha: false });

    if (!context) {
      imageBitmap.close?.();
      return { dataUrl, bitmapWidth: origW, bitmapHeight: origH, cropNorm: defaultCrop };
    }

    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(imageBitmap, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
    imageBitmap.close?.();

    // Langsung JPEG 88% di <=1440px: 5-6x lebih kecil dari PNG 2MB, upload & proses Vision AI jauh lebih cepat
    // sementara garis hitam & latar putih bubble tetap sangat tajam untuk bubble-refiner.
    const optimizedBlob = await canvas.convertToBlob({
      type: 'image/jpeg',
      quality: OCR_JPEG_QUALITY
    });

    if (!optimizedBlob) {
      return { dataUrl, bitmapWidth: origW, bitmapHeight: origH, cropNorm: defaultCrop };
    }

    log(
      `Optimized OCR image: ${(originalBlob.size / 1024).toFixed(0)}KB -> ${(optimizedBlob.size / 1024).toFixed(0)}KB (${targetWidth}x${targetHeight}, ${optimizedBlob.type}, cropped=${cropNorm.cropped})`
    );
    return {
      dataUrl: await blobToDataUrl(optimizedBlob),
      bitmapWidth: origW,
      bitmapHeight: origH,
      cropNorm
    };
  } catch (error) {
    logError('OCR image optimization failed, using original screenshot:', error);
    return { dataUrl, bitmapWidth: 0, bitmapHeight: 0, cropNorm: defaultCrop };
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

// --- Batch Text Translation (supports Auto-All & Single Provider) ---

async function handleTranslateBatch(data, signal = null) {
  if (signal?.aborted) throw createUserAbortError();
  const { texts, targetLang, provider: requestedProvider, model: requestedModel } = data;
  if (!texts?.length) return { translations: [] };

  const settings = await getSettings();
  const disabledProviders = Array.isArray(settings.disabledProviders) ? settings.disabledProviders : [];
  const disabledSet = new Set(disabledProviders.map(p => String(p).toLowerCase()));
  const provider = requestedProvider || settings.provider || 'openrouter';
  const modelId = requestedModel || settings.providerModels?.[provider] || settings.model || 'auto';
  const allApiKeys = await getApiKeys();
  const enabledApiKeys = filterEnabledApiKeys(allApiKeys, disabledProviders);

  const langObj = LANGUAGES.find(l => l.code === targetLang);
  const langName = langObj ? langObj.name : 'Indonesian';
  const prompt = buildBatchTranslationPrompt(texts, langName);

  if (providerManager.isAutoAll(provider)) {
    if (Object.keys(enabledApiKeys).length === 0) {
      throw new Error('Semua provider AI sedang dimatikan atau belum memiliki API key.');
    }
    try {
      const raw = await providerManager.translateAutoAll(prompt, targetLang, enabledApiKeys, modelId, 'auto', { signal });
      if (signal?.aborted) throw createUserAbortError();
      const translations = parseBatchTranslationOutput(raw, texts.length);
      if (translations && translations.length === texts.length) {
        return { translations };
      }
    } catch (e) {
      if (isUserAbortError(e, signal)) throw createUserAbortError();
      logError('Auto-All batch translation failed:', e.message);
    }
    return { translations: texts };
  }

  if (disabledSet.has(String(provider).toLowerCase())) {
    throw new Error(`${providerManager.getProviderLabel(provider)} sedang dimatikan di Pengaturan AI.`);
  }

  const dynamicOthers = await providerManager.getDynamicFallbackProviders(provider, enabledApiKeys);
  const fallbackProviders = [provider, ...dynamicOthers].filter(pid => !disabledSet.has(String(pid).toLowerCase()));
  let lastError = null;

  for (const currentProvider of fallbackProviders) {
    if (signal?.aborted) throw createUserAbortError();
    const currentKey = enabledApiKeys[currentProvider];
    if (!currentKey) continue;
    const currentModel = currentProvider === provider
      ? modelId
      : (settings.providerModels?.[currentProvider] || 'auto');

    try {
      const raw = await providerManager.translate(
        currentProvider,
        prompt,
        targetLang,
        currentModel,
        currentKey,
        'auto',
        { signal }
      );
      if (signal?.aborted) throw createUserAbortError();
      const translations = parseBatchTranslationOutput(raw, texts.length);
      if (translations && translations.length === texts.length) {
        return { translations };
      }
      lastError = new Error(`Batch parse mismatch (${translations?.length || 0}/${texts.length})`);
    } catch (e) {
      if (isUserAbortError(e, signal)) throw createUserAbortError();
      lastError = e;
      if ((e.kind === 'auth' || e.kind === 'billing') && currentProvider === provider && fallbackProviders.length === 1) {
        break;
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
  const lines = raw
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0);

  const translations = [];
  for (const line of lines) {
    const match = line.match(/^\d+\s*[.)]\s*(.*)$/s);
    translations.push(match ? match[1].trim() : line);
  }

  if (translations.length >= expectedCount) {
    return translations.slice(0, expectedCount);
  }
  return translations;
}

async function validateKey(data) {
  return providerManager.validateApiKey(data.provider, data.apiKey);
}

async function handleGetModels(data) {
  const { provider, apiKey } = data;
  if (!apiKey) throw new Error('API key required');
  const models = await providerManager.getAllModels(provider, apiKey);
  return { models };
}

chrome.runtime.onInstalled.addListener(() => log('Installed v2.3'));
log('Background ready');

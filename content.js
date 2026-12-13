// Screen Translator Pro - Content Script
// Version 2.3.2: Brand Floating Bubble (Matched to Mobile) + Clean Capture + Document-Anchored Precision Overlay

(function () {
  'use strict';

  function getBrandLogoUrl() {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function') {
        return chrome.runtime.getURL('icons/icon128.png');
      }
    } catch {
      // ignore
    }
    return '';
  }

  function buildTranslateIconHtml() {
    const logoUrl = getBrandLogoUrl();
    if (logoUrl) {
      return `<img class="st-fab-logo" src="${logoUrl}" alt="Screen Translator Pro" draggable="false" />`;
    }
    return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ea580c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8l6 6"/><path d="M4 14h6"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="M22 22l-5-10-5 10"/><path d="M14 18h6"/></svg>`;
  }

  const ICONS = {
    get translate() {
      return buildTranslateIconHtml();
    },
    close: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`,
    stop: `<span class="st-stop-wrap"><svg class="st-stop-ring" width="38" height="38" viewBox="0 0 38 38" fill="none"><circle cx="19" cy="19" r="16" stroke="rgba(255,255,255,0.28)" stroke-width="3"/><path d="M19 3 A16 16 0 0 1 35 19" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/></svg><svg class="st-stop-square" width="16" height="16" viewBox="0 0 24 24" fill="#ffffff"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg></span>`
  };

  let floatingBtn = null;
  let overlayContainer = null;
  let closeBtn = null;
  let isProcessing = false;
  let isOverlayVisible = false;
  let currentOverlays = [];
  let sharedMeasureProbe = null;
  let activeRunSeq = 0;
  let activeRequestId = null;
  let abortActiveWait = null;

  const MIN_BOX_W = 24;
  const MIN_BOX_H = 18;

  let isDragging = false;
  let dragOffset = { x: 0, y: 0 };

  const log = (...args) => console.log('[ScreenTranslator]', ...args);
  const logError = (...args) => console.error('[ScreenTranslator]', ...args);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    setTimeout(init, 100);
  }

  function init() {
    createFloatingButton();
    createOverlayContainer();
    loadButtonPosition();
    log('Content script initialized (v2.3.2 Brand Floating Bubble + Precision Overlay)');
  }

  // ==================== FLOATING ACTION BUTTON ====================

  function createFloatingButton() {
    if (document.getElementById('st-fab')) return;
    floatingBtn = document.createElement('div');
    floatingBtn.id = 'st-fab';
    floatingBtn.innerHTML = ICONS.translate;
    floatingBtn.title = 'Click to Translate Manga/Comic';

    floatingBtn.addEventListener('click', () => {
      if (isDragging) return;
      if (isProcessing) {
        stopTranslation();
        return;
      }
      startTranslation();
    });

    floatingBtn.addEventListener('mousedown', startDrag);
    floatingBtn.addEventListener('touchstart', startDrag, { passive: false });

    document.body.appendChild(floatingBtn);
  }

  function startDrag(e) {
    isDragging = false;
    const touch = e.touches?.[0] || e;
    const rect = floatingBtn.getBoundingClientRect();
    dragOffset.x = touch.clientX - rect.left;
    dragOffset.y = touch.clientY - rect.top;

    document.addEventListener('mousemove', onDrag);
    document.addEventListener('mouseup', endDrag);
    document.addEventListener('touchmove', onDrag, { passive: false });
    document.addEventListener('touchend', endDrag);
  }

  function onDrag(e) {
    e.preventDefault();
    isDragging = true;
    const touch = e.touches?.[0] || e;

    const btnSize = 56;
    const x = Math.max(10, Math.min(window.innerWidth - btnSize - 10, touch.clientX - dragOffset.x));
    const y = Math.max(10, Math.min(window.innerHeight - btnSize - 10, touch.clientY - dragOffset.y));

    floatingBtn.style.left = `${x}px`;
    floatingBtn.style.top = `${y}px`;
    floatingBtn.style.right = 'auto';
    floatingBtn.style.bottom = 'auto';
  }

  function endDrag() {
    document.removeEventListener('mousemove', onDrag);
    document.removeEventListener('mouseup', endDrag);
    document.removeEventListener('touchmove', onDrag);
    document.removeEventListener('touchend', endDrag);

    if (isDragging) {
      saveButtonPosition();
      setTimeout(() => {
        isDragging = false;
      }, 100);
    }
  }

  function saveButtonPosition() {
    const rect = floatingBtn.getBoundingClientRect();
    try {
      localStorage.setItem('st-btn-pos', JSON.stringify({ x: rect.left, y: rect.top }));
    } catch {
      // ignore
    }
  }

  function loadButtonPosition() {
    try {
      const saved = localStorage.getItem('st-btn-pos');
      if (saved) {
        const pos = JSON.parse(saved);
        const x = Math.max(10, Math.min(window.innerWidth - 66, Number(pos.x) || 10));
        const y = Math.max(10, Math.min(window.innerHeight - 66, Number(pos.y) || 10));
        floatingBtn.style.left = `${x}px`;
        floatingBtn.style.top = `${y}px`;
        floatingBtn.style.right = 'auto';
        floatingBtn.style.bottom = 'auto';
      }
    } catch {
      // ignore
    }
  }

  function createOverlayContainer() {
    overlayContainer = document.getElementById('st-overlay-container');
    if (!overlayContainer) {
      overlayContainer = document.createElement('div');
      overlayContainer.id = 'st-overlay-container';
      document.documentElement.appendChild(overlayContainer);
    }

    closeBtn = document.getElementById('st-close-btn');
    if (!closeBtn) {
      closeBtn = document.createElement('div');
      closeBtn.id = 'st-close-btn';
      closeBtn.innerHTML = ICONS.close;
      closeBtn.title = 'Clear translations';
      closeBtn.onclick = clearOverlays;
      document.documentElement.appendChild(closeBtn);
    }
  }

  /**
   * Menyembunyikan seluruh UI ekstensi (FAB, Toast, CloseBtn, Overlay) sebelum captureVisibleTab
   * agar toast biru/FAB tidak pernah ikut terfoto atau tersampling warnanya ke bubble manga!
   */
  async function setUiHiddenForCapture(hidden) {
    const toast = document.getElementById('st-toast');
    const els = [floatingBtn, closeBtn, overlayContainer, toast].filter(Boolean);

    for (const el of els) {
      if (hidden) {
        el.style.setProperty('visibility', 'hidden', 'important');
        el.style.setProperty('opacity', '0', 'important');
      } else {
        el.style.removeProperty('visibility');
        el.style.removeProperty('opacity');
        el.style.removeProperty('display');
      }
    }

    if (hidden) {
      // Tunggu 2 frame repaint browser (dengan batas aman 60ms agar tidak pernah hang di tab throttled)
      await Promise.race([
        new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        new Promise(resolve => setTimeout(resolve, 60))
      ]);
    }
  }

  // ==================== MAIN TRANSLATION FLOW ====================

  function setFabLoadingState(loading) {
    isProcessing = loading;
    if (!floatingBtn) return;
    if (loading) {
      floatingBtn.innerHTML = ICONS.stop;
      floatingBtn.classList.add('loading');
      floatingBtn.title = 'Klik untuk menghentikan (Stop) proses translate';
    } else {
      floatingBtn.innerHTML = ICONS.translate;
      floatingBtn.classList.remove('loading');
      floatingBtn.title = 'Click to Translate Manga/Comic';
    }
  }

  function stopTranslation() {
    if (!isProcessing) return;
    const reqIdToCancel = activeRequestId;
    activeRunSeq++;
    activeRequestId = null;

    if (typeof abortActiveWait === 'function') {
      const fn = abortActiveWait;
      abortActiveWait = null;
      fn();
    }

    setFabLoadingState(false);
    try {
      chrome.runtime.sendMessage({
        action: 'cancelTranslation',
        data: { requestId: reqIdToCancel }
      }).catch(() => {});
    } catch {
      // ignore
    }
    showToast('Terjemahan dihentikan.', 'info');
  }

  async function startTranslation() {
    if (isProcessing) {
      stopTranslation();
      return;
    }
    if (isOverlayVisible) {
      clearOverlays();
      return;
    }

    if (!chrome.runtime?.id) {
      showToast('Extension perlu di-reload. Refresh halaman ini.', 'error');
      return;
    }

    const myRunSeq = ++activeRunSeq;
    const myRequestId = `st_${Date.now()}_${myRunSeq}`;
    activeRequestId = myRequestId;
    setFabLoadingState(true);

    const isCancelled = () => myRunSeq !== activeRunSeq;

    try {
      const settings = await getSettings();
      if (isCancelled()) return;

      const targetLang = settings.targetLanguage || 'id';
      const provider = settings.provider || 'openrouter';
      const model = settings.providerModels?.[provider] || settings.model || 'auto';
      const mode = settings.mode || (settings.textMode === true ? 'text' : 'ocr');

      log(`Translation start: mode=${mode}, provider=${provider}, model=${model}, lang=${targetLang}`);

      if (mode === 'ocr') {
        let screenshot;
        try {
          await setUiHiddenForCapture(true);
          if (isCancelled()) return;
          screenshot = await sendMessageWithTimeout({ action: 'captureScreen' }, { runSeq: myRunSeq });
        } finally {
          await setUiHiddenForCapture(false);
        }
        if (isCancelled()) return;

        if (!screenshot?.success) {
          throw new Error(screenshot?.error || 'Capture failed');
        }

        showToast('Menerjemahkan... (klik tombol merah untuk Stop)');
        const ocrResult = await sendMessageWithTimeout(
          {
            action: 'translateScreen',
            data: {
              requestId: myRequestId,
              screenshot: screenshot.data,
              targetLang,
              provider,
              model
            }
          },
          { runSeq: myRunSeq }
        );
        if (isCancelled() || ocrResult?.aborted) return;

        const dataBlocks = ocrResult?.data?.textBlocks || ocrResult?.data;
        if (ocrResult?.success && Array.isArray(dataBlocks) && dataBlocks.length > 0) {
          const capturedViewport = ocrResult?.data?.viewport || screenshot.data?.viewport;
          showOverlays(dataBlocks, capturedViewport);
          showToast(`${dataBlocks.length} bubble berhasil diterjemahkan`, 'success');
        } else if (ocrResult?.error) {
          showToast(`Error: ${ocrResult.error}`, 'error');
        } else {
          showToast('Tidak ada teks terdeteksi. Coba zoom in atau pastikan gambar jelas.', 'error');
        }
      } else {
        showToast('Menerjemahkan teks... (klik tombol merah untuk Stop)');
        await translatePageText(targetLang, provider, model, myRequestId, myRunSeq);
        if (isCancelled()) return;
        showToast('Terjemahan selesai!', 'success');
      }
    } catch (err) {
      if (isCancelled() || err?.isUserAbort) return;
      logError('Translation error:', err);
      if (err.message && err.message.includes('Extension context')) {
        showToast('Extension di-reload. Refresh halaman ini (F5).', 'error');
      } else {
        showToast(err.message || 'Terjadi kesalahan', 'error');
      }
    } finally {
      if (myRunSeq === activeRunSeq) {
        activeRequestId = null;
        abortActiveWait = null;
        setFabLoadingState(false);
      }
    }
  }

  async function sendMessageWithTimeout(message, { timeoutMs = 150000, runSeq = activeRunSeq } = {}) {
    const keepalive = setInterval(() => {
      try {
        chrome.runtime.sendMessage({ action: 'keepalive' }).catch(() => {});
      } catch {
        // ignore
      }
    }, 20000);

    let timeoutId = null;
    try {
      return await Promise.race([
        chrome.runtime.sendMessage(message),
        new Promise((_, reject) => {
          timeoutId = setTimeout(
            () => reject(new Error('Permintaan memakan waktu terlalu lama. Coba lagi.')),
            timeoutMs
          );
          abortActiveWait = () => {
            const abortErr = new Error('Terjemahan dihentikan.');
            abortErr.isUserAbort = true;
            reject(abortErr);
          };
          if (runSeq !== activeRunSeq) {
            abortActiveWait();
          }
        })
      ]);
    } finally {
      clearInterval(keepalive);
      if (timeoutId) clearTimeout(timeoutId);
      if (runSeq === activeRunSeq) abortActiveWait = null;
    }
  }

  // ==================== PAGE TEXT TRANSLATION ====================

  async function translatePageText(targetLang, provider, model, requestId, runSeq) {
    const textNodes = getTextNodes();
    if (textNodes.length === 0) return;

    const batchSize = 25;
    const allEntries = [];
    for (const node of textNodes) {
      const text = node.textContent.trim();
      if (text.length > 0) allEntries.push({ node, text });
    }
    if (allEntries.length === 0) return;

    const batches = [];
    for (let i = 0; i < allEntries.length; i += batchSize) {
      batches.push(allEntries.slice(i, i + batchSize));
    }

    await Promise.all(
      batches.map(async entries => {
        if (runSeq !== activeRunSeq) return;
        const texts = entries.map(e => e.text);
        try {
          const resp = await chrome.runtime.sendMessage({
            action: 'translateBatch',
            data: { requestId, texts, targetLang, provider, model }
          });
          if (runSeq !== activeRunSeq || resp?.aborted) return;
          if (resp?.success && Array.isArray(resp.data?.translations)) {
            entries.forEach((entry, idx) => {
              const translated = resp.data.translations[idx];
              if (typeof translated === 'string' && translated.trim().length > 0) {
                if (!entry.node._originalText) {
                  entry.node._originalText = entry.node.textContent;
                }
                entry.node.textContent = translated;
              }
            });
          }
        } catch (e) {
          log('Batch translate error (non-fatal):', e);
        }
      })
    );
  }

  function getTextNodes() {
    const nodes = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: node => {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        const tag = parent.tagName;
        if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'SVG', 'PATH', 'BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION'].includes(tag)) {
          return NodeFilter.FILTER_REJECT;
        }
        if (parent.closest('#st-fab, #st-overlay-container, #st-toast, #st-close-btn')) {
          return NodeFilter.FILTER_REJECT;
        }
        if (node.textContent.trim().length < 2) return NodeFilter.FILTER_REJECT;

        const rect = parent.getBoundingClientRect();
        const inViewport =
          rect.top < (window.innerHeight || document.documentElement.clientHeight) &&
          rect.bottom > 0 &&
          rect.left < (window.innerWidth || document.documentElement.clientWidth) &&
          rect.right > 0;
        if (!inViewport) return NodeFilter.FILTER_REJECT;

        const style = window.getComputedStyle(parent);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes.slice(0, 50);
  }

  async function getSettings() {
    try {
      const resp = await chrome.runtime.sendMessage({ action: 'getSettings' });
      if (resp?.success && resp.data) return resp.data;
    } catch (error) {
      log('Error getting settings:', error);
    }
    return { targetLanguage: 'id', provider: 'openrouter', model: 'auto', mode: 'ocr' };
  }

  // ==================== PRECISION MANGA OVERLAY ENGINE ====================

  function getSharedMeasureProbe() {
    if (sharedMeasureProbe && sharedMeasureProbe.isConnected) return sharedMeasureProbe;
    const probe = document.createElement('div');
    probe.id = 'st-measure-probe';
    probe.style.cssText = `
      position: fixed !important;
      visibility: hidden !important;
      pointer-events: none !important;
      top: -99999px !important;
      left: -99999px !important;
      box-sizing: border-box !important;
      margin: 0 !important;
      padding: 0 !important;
      border: 0 !important;
      white-space: pre-line !important;
      display: block !important;
    `;
    document.documentElement.appendChild(probe);
    sharedMeasureProbe = probe;
    return probe;
  }

  function removeSharedMeasureProbe() {
    if (sharedMeasureProbe && sharedMeasureProbe.isConnected) {
      sharedMeasureProbe.remove();
    }
    sharedMeasureProbe = null;
  }

  const NON_SPACE_SCRIPT_RE = /[\u3040-\u30FF\u31F0-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uFF65-\uFF9F\u0E00-\u0E7F\u0E80-\u0EFF\u1000-\u109F\u1780-\u17FF\u0F00-\u0FFF]/;
  const RTL_SCRIPT_RE = /[\u0590-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
  const LATIN_VOWEL_RE = /[aeiouyáéíóúàèìòùâêîôûäëïöüAEIOUYÁÉÍÓÚÀÈÌÒÙÂÊÎÔÛÄËÏÖÜ]/;
  const CYRILLIC_VOWEL_RE = /[аеёиоуыэюяАЕЁИОУЫЭЮЯ]/;

  function containsNonSpaceScript(text) {
    return NON_SPACE_SCRIPT_RE.test(String(text || ''));
  }

  function containsRtlScript(text) {
    return RTL_SCRIPT_RE.test(String(text || ''));
  }

  function insertSoftHyphens(text) {
    const str = String(text || '');
    if (str.length < 8 || containsNonSpaceScript(str) || containsRtlScript(str)) return str;
    return str.replace(/[A-Za-zÀ-ÖØ-öø-ÿ\u0400-\u04FF]{8,}/g, (word) => {
      const isCyrillic = /[\u0400-\u04FF]/.test(word);
      const vowelRe = isCyrillic ? CYRILLIC_VOWEL_RE : LATIN_VOWEL_RE;
      let out = '';
      let sinceLast = 0;
      for (let i = 0; i < word.length; i++) {
        out += word[i];
        sinceLast++;
        const rem = word.length - 1 - i;
        if (sinceLast >= 3 && rem >= 3) {
          const curV = vowelRe.test(word[i]);
          const nextV = vowelRe.test(word[i + 1]);
          const next2V = i + 2 < word.length ? vowelRe.test(word[i + 2]) : false;
          const goodSplit =
            (curV && !nextV && next2V) ||
            (!curV && !nextV && next2V && i > 0 && vowelRe.test(word[i - 1])) ||
            sinceLast >= 6;
          if (goodSplit) {
            out += '\u00AD';
            sinceLast = 0;
          }
        }
      }
      return out;
    });
  }

  /**
   * Mengukur apakah teks pada `fontSize` muat secara KEDUA DIMENSI (lebar DAN tinggi)
   * di dalam area innerW x innerH (mendukung seluruh bahasa: Latin, CJK, Thai, Arab RTL, Cyrillic, Hangul).
   */
  function doesTextFit(text, fontSize, innerW, innerH, styleSpec, breakMode = 'none') {
    const probe = getSharedMeasureProbe();
    const lineHeight = fontSize * styleSpec.lineHeightFactor;
    const isNonSpace = containsNonSpaceScript(text);
    const isRtl = containsRtlScript(text);
    const mode = breakMode === true ? 'break' : breakMode === false ? 'none' : breakMode;
    probe.style.width = `${Math.max(8, innerW).toFixed(2)}px`;
    probe.style.fontFamily = styleSpec.fontFamily;
    probe.style.fontSize = `${fontSize.toFixed(2)}px`;
    probe.style.lineHeight = `${lineHeight.toFixed(2)}px`;
    probe.style.fontWeight = String(styleSpec.fontWeight);
    probe.style.fontStyle = styleSpec.fontStyle;
    probe.style.letterSpacing = styleSpec.letterSpacing;
    probe.style.textTransform = styleSpec.textTransform;
    probe.style.textAlign = styleSpec.textAlign;
    probe.style.direction = isRtl ? 'rtl' : 'ltr';
    // 'none' = kata utuh; 'hyphen' = hanya boleh pecah di spasi / tanda hubung / soft-hyphen (\u00AD);
    // 'break' = darurat pecah antar karakter (CJK/Thai atau kata super panjang di kotak mikro)
    probe.style.overflowWrap = mode === 'break' || isNonSpace ? 'break-word' : 'normal';
    probe.style.wordBreak = 'normal';
    probe.style.lineBreak = isNonSpace ? 'strict' : 'auto';
    probe.style.hyphens = (mode === 'hyphen' || mode === 'break') && !isNonSpace && !isRtl ? 'manual' : 'none';
    probe.textContent = text;

    // Safety margin ketat (-1.0px) agar descender (g/y/p) & sub-pixel rounding tidak pernah terpotong!
    const fitsHeight = probe.scrollHeight <= innerH - 1.0;
    const fitsWidth = probe.scrollWidth <= innerW + 0.75;
    return {
      fits: fitsHeight && fitsWidth,
      measuredW: probe.scrollWidth,
      measuredH: probe.scrollHeight
    };
  }

  /**
   * Binary search ukuran font optimal Multi-Bahasa 3-Tahap Readable-First:
   * - Aksara tanpa spasi (Jepang, Mandarin, Thai, Khmer, Lao, Myanmar): wrapping alami penuh sampai `highInit`.
   * - Bahasa berspasi (Indonesia, Inggris, Jerman, Rusia, Korea, Arab, dll.):
   *   1) Tahap 1 (Whole-word): kata utuh >= 11px -> langsung dipakai (kata pendek "HUH?", "Makanan", "Mengapa..."
   *      TIDAK PERNAH dipotong tengah huruf!).
   *   2) Tahap 2A (Soft-hyphen silabis): jika kata panjang >= 8 huruf (mis. "kekalahanmu", "pertarungan") memaksa
   *      font turun < 11px, uji pemecahan silabis rapi (`\u00AD` + `overflow-wrap: normal`) hingga penuh `highInit`.
   *   3) Tahap 2B (Darurat): pecah karakter hanya jika Tahap 1 & 2A sama sekali tidak muat di 7.5px.
   */
  function findOptimalFontSize(text, boxW, boxH, padX, padY, block, styleSpec, vh) {
    const innerW = Math.max(12, boxW - padX * 2);
    const innerH = Math.max(12, boxH - padY * 2);
    const isNonSpace = containsNonSpaceScript(text);

    const minWholeWordFont = 7.5;
    const minEmergencyFont = 5.5;
    const fontScale = Number.isFinite(block.fontScale) ? Math.max(0.65, Math.min(2.0, block.fontScale)) : 1.0;
    const shape = block.shape || 'bubble';

    const baseDialog = Math.max(13.0, Math.min(18.5, vh * 0.020));
    const dialogFloor = Math.max(12.0, Math.min(34, baseDialog * Math.max(0.85, Math.min(1.25, fontScale))));
    const maxCap = shape === 'sfx' ? 44 : 36;

    let naturalCap;
    if (Number.isFinite(block.originalFontRatio) && block.originalFontRatio > 0) {
      const estimatedOrigPx = block.originalFontRatio * vh;
      const origTarget = estimatedOrigPx * 1.18 * Math.max(0.85, Math.min(1.35, fontScale));
      naturalCap = Math.max(12.0, Math.min(maxCap, Math.max(dialogFloor, origTarget)));
    } else {
      naturalCap = Math.max(12.0, Math.min(maxCap, baseDialog * fontScale));
    }

    const boxCap = Math.max(minEmergencyFont, Math.min(maxCap, innerH * 0.78));
    const highInit = Math.max(minEmergencyFont, Math.min(naturalCap, boxCap));
    const preferredReadableFont = Math.min(highInit, 11.0);

    const searchMax = (candText, lowBound, highBound, breakMode) => {
      if (highBound <= lowBound) {
        return { fits: doesTextFit(candText, lowBound, innerW, innerH, styleSpec, breakMode).fits, fontSize: lowBound };
      }
      if (doesTextFit(candText, highBound, innerW, innerH, styleSpec, breakMode).fits) {
        return { fits: true, fontSize: Math.round(highBound * 2) / 2 };
      }
      if (!doesTextFit(candText, lowBound, innerW, innerH, styleSpec, breakMode).fits) {
        return { fits: false, fontSize: lowBound };
      }
      let low = lowBound;
      let high = highBound;
      let best = lowBound;
      for (let iter = 0; iter < 9; iter++) {
        const mid = (low + high) / 2;
        if (doesTextFit(candText, mid, innerW, innerH, styleSpec, breakMode).fits) {
          best = mid;
          low = mid;
        } else {
          high = mid;
        }
        if (high - low < 0.3) break;
      }
      return { fits: true, fontSize: Math.max(lowBound, Math.round(best * 2) / 2) };
    };

    if (isNonSpace) {
      const res = searchMax(text, minEmergencyFont, highInit, 'break');
      return { fontSize: res.fontSize, breakMode: 'break', allowWordBreak: true, renderText: text };
    }

    const s1 = searchMax(text, minWholeWordFont, highInit, 'none');
    if (s1.fits && s1.fontSize >= preferredReadableFont) {
      return { fontSize: s1.fontSize, breakMode: 'none', allowWordBreak: false, renderText: text };
    }

    const hyphenated = insertSoftHyphens(text);
    if (hyphenated !== text) {
      const s2a = searchMax(hyphenated, minWholeWordFont, highInit, 'hyphen');
      if ((!s1.fits && s2a.fits) || (s2a.fits && s2a.fontSize >= s1.fontSize * 1.15)) {
        return { fontSize: s2a.fontSize, breakMode: 'hyphen', allowWordBreak: false, renderText: hyphenated };
      }
    }

    if (s1.fits) {
      return { fontSize: s1.fontSize, breakMode: 'none', allowWordBreak: false, renderText: text };
    }

    const s2b = searchMax(hyphenated, minEmergencyFont, highInit, 'break');
    return { fontSize: s2b.fontSize, breakMode: 'break', allowWordBreak: true, renderText: hyphenated };
  }

  /**
   * Anti-overlap FINAL di ruang CSS piksel:
   * Dijalankan SETELAH seluruh kotak (termasuk inkBox merge) terbentuk,
   * memangkas HANYA sisi yang saling bersentuhan dengan celah 3px sehingga
   * 0 overlay saling menimpa teks tetangganya!
   */
  function resolveFinalPixelOverlaps(items) {
    if (!Array.isArray(items) || items.length < 2) return items || [];

    // Deduplicate nested / near-duplicate items with identical or substring text
    const deduped = [];
    for (const it of items) {
      const x1 = it.left, y1 = it.top, x2 = it.left + it.width, y2 = it.top + it.height;
      const area = Math.max(1, it.width * it.height);
      const normTxt = String(it.block?.translation || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const dupIdx = deduped.findIndex(k => {
        const kx1 = k.left, ky1 = k.top, kx2 = k.left + k.width, ky2 = k.top + k.height;
        const ox = Math.max(0, Math.min(x2, kx2) - Math.max(x1, kx1));
        const oy = Math.max(0, Math.min(y2, ky2) - Math.max(y1, ky1));
        const ratio = (ox * oy) / Math.min(area, Math.max(1, k.width * k.height));
        if (ratio <= 0.72) return false;
        const kTxt = String(k.block?.translation || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        return !normTxt || !kTxt || normTxt === kTxt || normTxt.includes(kTxt) || kTxt.includes(normTxt);
      });
      if (dupIdx === -1) {
        deduped.push(it);
      } else if (String(it.block?.translation || '').length > String(deduped[dupIdx].block?.translation || '').length) {
        deduped[dupIdx] = it;
      }
    }

    const rects = deduped.map(it => ({
      x1: it.left,
      y1: it.top,
      x2: it.left + it.width,
      y2: it.top + it.height,
      trimmed: false,
      item: it
    }));

    const gapPx = 1;
    for (let pass = 0; pass < 8; pass++) {
      let changed = false;
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i];
          const b = rects[j];

          const ox = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
          const oy = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
          if (ox <= 1 || oy <= 1) continue;

          changed = true;
          if (ox < oy) {
            const aCx = (a.x1 + a.x2) / 2;
            const bCx = (b.x1 + b.x2) / 2;
            const mid = (Math.max(a.x1, b.x1) + Math.min(a.x2, b.x2)) / 2;
            if (aCx <= bCx) {
              a.x2 = Math.max(a.x1 + MIN_BOX_W, mid - gapPx / 2);
              b.x1 = Math.min(b.x2 - MIN_BOX_W, mid + gapPx / 2);
            } else {
              b.x2 = Math.max(b.x1 + MIN_BOX_W, mid - gapPx / 2);
              a.x1 = Math.min(a.x2 - MIN_BOX_W, mid + gapPx / 2);
            }
            a.trimmed = true;
            b.trimmed = true;
          } else {
            const aCy = (a.y1 + a.y2) / 2;
            const bCy = (b.y1 + b.y2) / 2;
            const mid = (Math.max(a.y1, b.y1) + Math.min(a.y2, b.y2)) / 2;
            if (aCy <= bCy) {
              a.y2 = Math.max(a.y1 + MIN_BOX_H, mid - gapPx / 2);
              b.y1 = Math.min(b.y2 - MIN_BOX_H, mid + gapPx / 2);
            } else {
              b.y2 = Math.max(b.y1 + MIN_BOX_H, mid - gapPx / 2);
              a.y1 = Math.min(a.y2 - MIN_BOX_H, mid + gapPx / 2);
            }
            a.trimmed = true;
            b.trimmed = true;
          }
        }
      }
      if (!changed) break;
    }

    return rects.map(r => ({
      ...r.item,
      left: r.x1,
      top: r.y1,
      width: Math.max(MIN_BOX_W, r.x2 - r.x1),
      height: Math.max(MIN_BOX_H, r.y2 - r.y1),
      wasTrimmedByOverlap: r.trimmed
    }));
  }

  /**
   * Verifikasi pasca-render langsung di DOM nyata:
   * Jika ada 1px saja overflow pada .st-text-content nyata karena perbedaan sub-pixel font browser,
   * otomatis turunkan fontSize 0.5px hingga 100% bebas clipping!
   */
  function verifyAndFixDomClipping(renderedPairs) {
    for (const pair of renderedPairs) {
      const { overlay, textSpan, padX, padY, lineHeightFactor } = pair;
      let fontSize = parseFloat(textSpan.style.fontSize) || 10;
      const maxAvailW = Math.max(8, overlay.clientWidth - padX * 2 + 0.5);
      const maxAvailH = Math.max(8, overlay.clientHeight - padY * 2 + 0.5);

      let guard = 0;
      while (
        guard < 16 &&
        fontSize > 6.5 &&
        (textSpan.scrollHeight > maxAvailH || textSpan.scrollWidth > maxAvailW)
      ) {
        // Coba turunkan ukuran font dulu (-0.5px) agar kata pendek ("Mengapa...", "I CAN'T.", "CHAPTER")
        // TIDAK pernah terpotong tengah huruf gara-gara sub-pixel rounding 0.5px!
        if (textSpan.scrollWidth > maxAvailW && fontSize <= 9.5 && !textSpan.classList.contains('allow-word-break')) {
          const hyph = insertSoftHyphens(textSpan.textContent || '');
          if (hyph !== (textSpan.textContent || '') && !textSpan.classList.contains('allow-soft-hyphen')) {
            textSpan.classList.add('allow-soft-hyphen');
            textSpan.textContent = hyph;
            if (textSpan.scrollHeight <= maxAvailH && textSpan.scrollWidth <= maxAvailW) break;
          }
          textSpan.classList.add('allow-word-break');
          textSpan.textContent = hyph;
          if (textSpan.scrollHeight <= maxAvailH && textSpan.scrollWidth <= maxAvailW) break;
        }
        fontSize = Math.max(6.5, fontSize - 0.5);
        textSpan.style.setProperty('font-size', `${fontSize.toFixed(1)}px`, 'important');
        textSpan.style.setProperty('line-height', `${(fontSize * lineHeightFactor).toFixed(1)}px`, 'important');
        guard++;
      }

      if (textSpan.scrollWidth > maxAvailW) {
        textSpan.classList.add('allow-word-break');
      }
    }
  }

  function showOverlays(textBlocks, viewport) {
    if (!Array.isArray(textBlocks) || textBlocks.length === 0) {
      log('showOverlays called with empty data');
      return;
    }

    overlayContainer.innerHTML = '';
    currentOverlays = [];
    overlayContainer.classList.add('is-visible');
    if (closeBtn) closeBtn.classList.add('is-visible');
    isOverlayVisible = true;

    const vw = viewport?.width || document.documentElement.clientWidth || window.innerWidth;
    const vh = viewport?.height || document.documentElement.clientHeight || window.innerHeight;
    const captureScrollX = Number.isFinite(viewport?.scrollX) ? viewport.scrollX : (window.scrollX || 0);
    const captureScrollY = Number.isFinite(viewport?.scrollY) ? viewport.scrollY : (window.scrollY || 0);

    const containerRect = overlayContainer.getBoundingClientRect();
    const anchorX = -containerRect.left + (captureScrollX - (window.scrollX || 0));
    const anchorY = -containerRect.top + (captureScrollY - (window.scrollY || 0));

    log(`Rendering ${textBlocks.length} document-anchored overlays on ${vw.toFixed(1)}x${vh.toFixed(1)} (anchor ${anchorX.toFixed(1)},${anchorY.toFixed(1)})`);

    // 1. Konversi seluruh block ke koordinat piksel final dulu (termasuk inkBox merge)
    const pixelItems = [];
    textBlocks.forEach((block, idx) => {
      const translation = String(block.translation || '').trim();
      if (!translation) return;

      let left = anchorX + (block.x / 100) * vw;
      let top = anchorY + (block.y / 100) * vh;
      let width = Math.max(MIN_BOX_W, (block.width / 100) * vw);
      let height = Math.max(MIN_BOX_H, (block.height / 100) * vh);

      const shape = block.shape || 'bubble';
      const isTransparent = (block.bgColor || '') === 'transparent' || shape === 'sfx';
      const isEllipticalBubble = Boolean(block.isElliptical && !isTransparent && (shape === 'bubble' || shape === 'thought'));

      // Untuk non-elips, pastikan seluruh area tinta asli (`inkBox`) tertutup rapat
      if (!isEllipticalBubble && !isTransparent && block.inkBox) {
        const inkL = anchorX + (block.inkBox.x / 100) * vw;
        const inkT = anchorY + (block.inkBox.y / 100) * vh;
        const inkR = inkL + (block.inkBox.width / 100) * vw;
        const inkB = inkT + (block.inkBox.height / 100) * vh;

        const mergedL = Math.min(left, inkL);
        const mergedT = Math.min(top, inkT);
        const mergedR = Math.max(left + width, inkR);
        const mergedB = Math.max(top + height, inkB);
        left = mergedL;
        top = mergedT;
        width = Math.max(MIN_BOX_W, mergedR - mergedL);
        height = Math.max(MIN_BOX_H, mergedB - mergedT);
      }

      pixelItems.push({ block, idx, translation, left, top, width, height });
    });

    // 2. Jalankan anti-overlap FINAL pada koordinat piksel setelah seluruh ukuran terbentuk!
    const resolvedItems = resolveFinalPixelOverlaps(pixelItems);

    // 3. Render setiap overlay + hitung font optimal pada ukuran final bebas-overlap
    const fragment = document.createDocumentFragment();
    const renderedPairs = [];

    for (const item of resolvedItems) {
      const built = buildMangaOverlayElement(item, vw, vh);
      if (built) {
        fragment.appendChild(built.overlay);
        currentOverlays.push(built.overlay);
        renderedPairs.push(built);
      }
    }

    overlayContainer.appendChild(fragment);

    // 4. Verifikasi langsung di DOM nyata: pastikan 0 clipping pada semua bubble!
    verifyAndFixDomClipping(renderedPairs);
    removeSharedMeasureProbe();
  }

  function buildMangaOverlayElement(item, vw, vh) {
    try {
      const { block, idx, translation, left, top, width, height, wasTrimmedByOverlap } = item;
      const shape = block.shape || 'bubble';
      const align = block.align || 'center';
      const bgColor = block.bgColor || (shape === 'sfx' || shape === 'floating' ? 'transparent' : '#ffffff');
      const isTransparent = bgColor === 'transparent';
      const textColor = block.textColor || (block.isDarkBubble ? '#f8fafc' : '#111111');
      // Pertahankan bentuk elips (border-radius 50%/46%) untuk bubble oval agar garis border hitam
      // lengkung di 4 sudut TIDAK PERNAH terhapus kotak tajam!
      const isEllipticalBubble = Boolean(
        block.isElliptical && !isTransparent && (shape === 'bubble' || shape === 'thought')
      );

      const padX = isTransparent
        ? 2
        : isEllipticalBubble
          ? Math.max(4, Math.round(width * (wasTrimmedByOverlap ? 0.105 : 0.125)))
          : width < 58
            ? Math.max(2, Math.min(4, Math.round(width * 0.04)))
            : Math.max(2.5, Math.min(6.5, Math.round(width * 0.05)));
      const padY = isTransparent
        ? 2
        : isEllipticalBubble
          ? Math.max(4, Math.round(height * (wasTrimmedByOverlap ? 0.105 : 0.125)))
          : height < 34
            ? Math.max(1.5, Math.min(3, Math.round(height * 0.04)))
            : Math.max(2.5, Math.min(6.5, Math.round(height * 0.05)));
      const isCompactBox = width < 88 || height < 36;

      const styleSpec = {
        fontFamily: "'Trebuchet MS', 'Segoe UI', 'Noto Sans', Arial, sans-serif",
        fontWeight: shape === 'sfx' ? 800 : shape === 'box' || shape === 'thought' ? 600 : 700,
        fontStyle: shape === 'sfx' || shape === 'thought' ? 'italic' : 'normal',
        letterSpacing: shape === 'sfx' ? '0.03em' : '-0.015em',
        textTransform: shape === 'sfx' ? 'uppercase' : 'none',
        textAlign: align,
        lineHeightFactor: shape === 'sfx' ? 1.06 : isCompactBox ? 1.07 : 1.13
      };

      const { fontSize, breakMode, allowWordBreak, renderText } = findOptimalFontSize(
        translation,
        width,
        height,
        padX,
        padY,
        block,
        styleSpec,
        vh
      );
      const isNonSpace = containsNonSpaceScript(translation);
      const isRtl = containsRtlScript(translation);
      const lineHeight = fontSize * styleSpec.lineHeightFactor;
      const minDim = Math.min(width, height);

      let borderRadiusCss;
      if (isEllipticalBubble) {
        borderRadiusCss = wasTrimmedByOverlap ? '46%' : '50%';
      } else if (shape === 'box') {
        borderRadiusCss = `${Math.max(1, Math.min(minDim * 0.05, 4)).toFixed(1)}px`;
      } else if (shape === 'sfx' || shape === 'floating') {
        borderRadiusCss = '4px';
      } else {
        borderRadiusCss = `${Math.max(8, Math.min(minDim * 0.34, 22)).toFixed(1)}px`;
      }

      const overlay = document.createElement('div');
      overlay.className = `st-text-box is-${shape}`;
      if (isTransparent) {
        overlay.classList.add(block.isDarkBubble ? 'has-halo-dark' : 'has-halo-light');
      }
      overlay.dataset.index = String(idx);

      overlay.style.setProperty('left', `${left.toFixed(1)}px`, 'important');
      overlay.style.setProperty('top', `${top.toFixed(1)}px`, 'important');
      overlay.style.setProperty('width', `${width.toFixed(1)}px`, 'important');
      overlay.style.setProperty('height', `${height.toFixed(1)}px`, 'important');
      overlay.style.setProperty('padding', `${padY}px ${padX}px`, 'important');
      overlay.style.setProperty('border-radius', borderRadiusCss, 'important');
      overlay.style.setProperty('background-color', bgColor, 'important');
      overlay.style.setProperty('color', textColor, 'important');

      if (!isTransparent && !isEllipticalBubble && !block.isClosedBubble && !wasTrimmedByOverlap && (shape === 'bubble' || shape === 'thought')) {
        overlay.style.setProperty('box-shadow', `0 0 2px 1px ${bgColor}`, 'important');
      } else {
        overlay.style.setProperty('box-shadow', 'none', 'important');
      }

      const textSpan = document.createElement('span');
      textSpan.className = allowWordBreak || isNonSpace
        ? 'st-text-content allow-word-break'
        : breakMode === 'hyphen'
          ? 'st-text-content allow-soft-hyphen'
          : 'st-text-content';
      textSpan.textContent = renderText || translation;
      textSpan.style.setProperty('font-size', `${fontSize.toFixed(1)}px`, 'important');
      textSpan.style.setProperty('line-height', `${lineHeight.toFixed(1)}px`, 'important');
      textSpan.style.setProperty('text-align', align, 'important');
      if (isRtl) {
        textSpan.setAttribute('dir', 'rtl');
        textSpan.style.setProperty('direction', 'rtl', 'important');
      }
      if (isNonSpace) {
        textSpan.style.setProperty('line-break', 'strict', 'important');
      }
      overlay.appendChild(textSpan);

      if (block.original) {
        overlay.title = `Original: ${block.original}\nKlik & tarik untuk menggeser`;
      }

      makeDraggable(overlay);

      log(
        `Bubble ${idx} [${shape}${isEllipticalBubble ? ':ellipse' : block.isClosedBubble ? ':snap' : ':tight'}]: ${width.toFixed(0)}x${height.toFixed(0)}px @(${left.toFixed(0)},${top.toFixed(0)}), font=${fontSize.toFixed(1)}px, wordBreak=${allowWordBreak}`
      );

      return {
        overlay,
        textSpan,
        padX,
        padY,
        lineHeightFactor: styleSpec.lineHeightFactor
      };
    } catch (e) {
      logError('Error creating overlay:', e);
      return null;
    }
  }

  // ==================== DRAGGABLE OVERLAY (DOCUMENT-ANCHORED, LEAK-FREE) ====================

  function makeDraggable(element) {
    element.addEventListener('mousedown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      element.classList.add('is-dragging');
      const startPageX = e.pageX;
      const startPageY = e.pageY;
      const initialLeft = parseFloat(element.style.left) || 0;
      const initialTop = parseFloat(element.style.top) || 0;

      const handleMove = moveEvent => {
        moveEvent.preventDefault();
        element.style.setProperty('left', `${(initialLeft + (moveEvent.pageX - startPageX)).toFixed(1)}px`, 'important');
        element.style.setProperty('top', `${(initialTop + (moveEvent.pageY - startPageY)).toFixed(1)}px`, 'important');
      };

      const handleEnd = () => {
        element.classList.remove('is-dragging');
        window.removeEventListener('mousemove', handleMove);
        window.removeEventListener('mouseup', handleEnd);
      };

      window.addEventListener('mousemove', handleMove);
      window.addEventListener('mouseup', handleEnd);
    });
  }

  function clearOverlays() {
    if (overlayContainer) {
      overlayContainer.innerHTML = '';
      overlayContainer.classList.remove('is-visible');
    }
    if (closeBtn) closeBtn.classList.remove('is-visible');
    removeSharedMeasureProbe();
    isOverlayVisible = false;
    currentOverlays = [];

    document.querySelectorAll('[data-st-original]').forEach(el => {
      el.textContent = el.dataset.stOriginal;
    });

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node._originalText) {
        node.textContent = node._originalText;
        delete node._originalText;
      }
    }
  }

  let toastTimer = null;
  function showToast(msg, type = 'info') {
    let toast = document.getElementById('st-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'st-toast';
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.className = 'show ' + type;
    window.clearTimeout(toastTimer);
    const duration = type === 'error' ? 5000 : 3000;
    toastTimer = window.setTimeout(() => {
      toast.className = '';
    }, duration);
  }

  chrome.runtime.onMessage.addListener((req, sender, resp) => {
    if (req.action === 'showOverlays') {
      showOverlays(req.data?.textBlocks || [], req.data?.viewport);
      resp({ success: true });
    } else if (req.action === 'clearOverlays') {
      clearOverlays();
      resp({ success: true });
    }
    return true;
  });
})();

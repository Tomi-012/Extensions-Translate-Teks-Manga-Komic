// Screen Translator Pro - Content Script
// Optimized for Manga/Comic Translation with Accurate Positioning

(function () {
  'use strict';

  // SVG Icons
  const ICONS = {
    translate: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8l6 6"/><path d="M4 14h6"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="M22 22l-5-10-5 10"/><path d="M14 18h6"/></svg>`,
    close: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`,
    loading: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v4"/><path d="M12 18v4"/><path d="M4.93 4.93l2.83 2.83"/><path d="M16.24 16.24l2.83 2.83"/><path d="M2 12h4"/><path d="M18 12h4"/><path d="M4.93 19.07l2.83-2.83"/><path d="M16.24 7.76l2.83-2.83"/></svg>`
  };

  // State
  let floatingBtn = null;
  let overlayContainer = null;
  let closeBtn = null;
  let isProcessing = false;
  let isOverlayVisible = false;
  let currentOverlays = [];

  // Drag state
  let isDragging = false;
  let dragOffset = { x: 0, y: 0 };

  const log = (...args) => console.log('[ScreenTranslator]', ...args);
  const logError = (...args) => console.error('[ScreenTranslator]', ...args);

  // Init
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    setTimeout(init, 100);
  }

  function init() {
    createFloatingButton();
    createOverlayContainer();
    loadButtonPosition();
    log('Content script initialized');
  }

  // Create draggable floating button
  function createFloatingButton() {
    floatingBtn = document.createElement('div');
    floatingBtn.id = 'st-fab';
    floatingBtn.innerHTML = ICONS.translate;
    floatingBtn.title = 'Click to Translate Manga/Comic';

    floatingBtn.addEventListener('click', (e) => {
      if (!isDragging) {
        startTranslation();
      }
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

    let x = touch.clientX - dragOffset.x;
    let y = touch.clientY - dragOffset.y;

    const btnSize = 56;
    x = Math.max(10, Math.min(window.innerWidth - btnSize - 10, x));
    y = Math.max(10, Math.min(window.innerHeight - btnSize - 10, y));

    floatingBtn.style.left = x + 'px';
    floatingBtn.style.top = y + 'px';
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
      setTimeout(() => isDragging = false, 100);
    }
  }

  function saveButtonPosition() {
    const rect = floatingBtn.getBoundingClientRect();
    localStorage.setItem('st-btn-pos', JSON.stringify({
      x: rect.left,
      y: rect.top
    }));
  }

  function loadButtonPosition() {
    try {
      const saved = localStorage.getItem('st-btn-pos');
      if (saved) {
        const pos = JSON.parse(saved);
        floatingBtn.style.left = pos.x + 'px';
        floatingBtn.style.top = pos.y + 'px';
        floatingBtn.style.right = 'auto';
        floatingBtn.style.bottom = 'auto';
      }
    } catch (e) { }
  }

  function createOverlayContainer() {
    overlayContainer = document.createElement('div');
    overlayContainer.id = 'st-overlay-container';
    document.documentElement.appendChild(overlayContainer);

    closeBtn = document.createElement('div');
    closeBtn.id = 'st-close-btn';
    closeBtn.innerHTML = ICONS.close;
    closeBtn.title = 'Clear translations';
    closeBtn.onclick = clearOverlays;
    closeBtn.style.display = 'none';
    document.documentElement.appendChild(closeBtn);
  }

  async function startTranslation() {
    if (isProcessing) return;
    if (isOverlayVisible) {
      clearOverlays();
      return;
    }

    if (!chrome.runtime?.id) {
      showToast('Extension perlu di-reload. Refresh halaman ini.', 'error');
      return;
    }

    isProcessing = true;
    floatingBtn.innerHTML = ICONS.loading;
    floatingBtn.classList.add('loading');

    try {
      const settings = await getSettings();
      const targetLang = settings.targetLanguage || 'id';
      const provider = settings.provider || 'openrouter';

      const doOCR = (settings.ocrMode === undefined) ? true : settings.ocrMode;
      const doText = (settings.textMode === undefined) ? false : settings.textMode;

      if (!doOCR && !doText) {
        showToast('Aktifkan OCR atau Text mode di settings', 'error');
        return;
      }

      if (doOCR) {
        showToast('📸 Capturing screen...');

        const screenshot = await chrome.runtime.sendMessage({ action: 'captureScreen' });

        if (!screenshot?.success) {
          throw new Error(screenshot?.error || 'Capture failed');
        }

        showToast('🤖 AI analyzing...');

        const ocrResult = await chrome.runtime.sendMessage({
          action: 'translateScreen',
          data: { screenshot: screenshot.data, targetLang, provider }
        });

        if (ocrResult?.success && ocrResult.data?.textBlocks && Array.isArray(ocrResult.data.textBlocks) && ocrResult.data.textBlocks.length > 0) {
          showOverlays(ocrResult.data.textBlocks, ocrResult.data.viewport);
          showToast(`✅ Translated ${ocrResult.data.textBlocks.length} bubbles`, 'success');
        } else {
          if (ocrResult?.error) {
            showToast(`Error: ${ocrResult.error}`, 'error');
          } else {
            showToast('Tidak ada teks terdeteksi', 'error');
          }
        }
      }

      if (doText) {
        await translatePageText(targetLang, provider);
      }

    } catch (err) {
      logError('Error:', err);
      showToast(err.message || 'Terjadi kesalahan', 'error');
    } finally {
      isProcessing = false;
      floatingBtn.innerHTML = ICONS.translate;
      floatingBtn.classList.remove('loading');
    }
  }

  async function translatePageText(targetLang, provider) {
    const textNodes = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        const tag = parent.tagName;
        if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'SVG'].includes(tag)) return NodeFilter.FILTER_REJECT;
        if (parent.closest('#st-fab, #st-overlay-container')) return NodeFilter.FILTER_REJECT;
        if (node.textContent.trim().length < 2) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    while (walker.nextNode()) {
      textNodes.push(walker.currentNode);
    }

    for (let i = 0; i < textNodes.length; i += 10) {
      const batch = textNodes.slice(i, i + 10);
      const texts = batch.map(n => n.textContent.trim()).filter(t => t);
      if (texts.length === 0) continue;

      try {
        const resp = await chrome.runtime.sendMessage({
          action: 'translateBatch',
          data: { texts, targetLang, provider }
        });

        if (resp?.success && resp.data?.translations) {
          batch.forEach((node, idx) => {
            if (resp.data.translations[idx]) {
              node.textContent = resp.data.translations[idx];
            }
          });
        }
      } catch (e) { }
    }
  }

  async function getSettings() {
    try {
      const resp = await chrome.runtime.sendMessage({ action: 'getSettings' });
      return resp?.success ? resp.data : { targetLanguage: 'id', provider: 'openrouter', ocrMode: true };
    } catch {
      return { targetLanguage: 'id', provider: 'openrouter', ocrMode: true };
    }
  }

  function showOverlays(textBlocks, screenshotViewport) {
    if (!textBlocks || textBlocks.length === 0) return;

    overlayContainer.innerHTML = '';
    currentOverlays = [];
    overlayContainer.style.display = 'block';

    if (closeBtn) {
      closeBtn.style.display = 'flex';
    }
    isOverlayVisible = true;

    // Use current viewport dimensions
    // The screenshot and overlay happen at the same time, so dimensions should match
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    
    log(`Creating ${textBlocks.length} overlays on viewport ${vw}x${vh}`);

    textBlocks.forEach((block, i) => {
      const overlay = createOverlay(block, i, vw, vh);
      if (overlay) {
        overlayContainer.appendChild(overlay);
        currentOverlays.push(overlay);
      }
    });
  }

  function createOverlay(block, index, vw, vh) {
    try {
      const overlay = document.createElement('div');
      overlay.className = 'st-text-box';
      
      // Convert percentage coordinates to pixels
      // AI returns x,y as percentage (0-100) from top-left corner
      const left = (block.x / 100) * vw;
      const top = (block.y / 100) * vh;
      const width = Math.max((block.width / 100) * vw, 20);
      const height = Math.max((block.height / 100) * vh, 15);

      const translation = String(block.translation || '');
      const charCount = translation.length;
      
      // Calculate font size based on content
      let fontSize = Math.min(height * 0.25, 14);
      if (charCount > 30) fontSize = Math.min(height * 0.2, 11);
      if (charCount > 60) fontSize = Math.min(height * 0.18, 9);
      fontSize = Math.max(8, fontSize);

      overlay.style.cssText = `
        position: fixed !important;
        left: ${left.toFixed(1)}px;
        top: ${top.toFixed(1)}px;
        width: ${width.toFixed(1)}px;
        height: ${height.toFixed(1)}px;
        font-size: ${fontSize.toFixed(1)}px;
        line-height: 1.2;
        padding: 4px;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        justify-content: center;
        background: rgba(255, 255, 255, 0.98);
        color: #000;
        border: 1px solid rgba(0,0,0,0.1);
        border-radius: 6px;
        box-shadow: 0 2px 8px rgba(0,0,0,0.15);
        z-index: 2147483647;
        cursor: grab;
        text-align: center;
        overflow: hidden;
        word-wrap: break-word;
      `;

      overlay.textContent = translation;
      
      if (block.original) {
        overlay.title = `Original: ${block.original}`;
      }

      makeDraggable(overlay);
      return overlay;
    } catch (e) {
      logError('Error creating overlay:', e);
      return null;
    }
  }

  function makeDraggable(element) {
    let isDragging = false;
    let startX, startY, initialLeft, initialTop;

    element.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      isDragging = true;
      element.style.cursor = 'grabbing';
      
      startX = e.clientX;
      startY = e.clientY;
      initialLeft = parseFloat(element.style.left);
      initialTop = parseFloat(element.style.top);
    });

    window.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      element.style.left = (initialLeft + e.clientX - startX) + 'px';
      element.style.top = (initialTop + e.clientY - startY) + 'px';
    });

    window.addEventListener('mouseup', () => {
      if (isDragging) {
        isDragging = false;
        element.style.cursor = 'grab';
      }
    });
  }

  function clearOverlays() {
    overlayContainer.innerHTML = '';
    overlayContainer.style.display = 'none';
    if (closeBtn) closeBtn.style.display = 'none';
    isOverlayVisible = false;
    currentOverlays = [];
  }

  function showToast(msg, type = 'info') {
    let toast = document.getElementById('st-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'st-toast';
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.className = 'show ' + type;
    setTimeout(() => toast.className = '', type === 'error' ? 5000 : 3000);
  }

  chrome.runtime.onMessage.addListener((req, sender, resp) => {
    if (req.action === 'clearOverlays') {
      clearOverlays();
      resp({ success: true });
    }
    return true;
  });
})();

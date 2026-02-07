// Screen Translator Pro - Content Script
// Optimized for Manga/Comic Translation with Precise Positioning

(function () {
  'use strict';

  // SVG Icons
  const ICONS = {
    translate: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8l6 6"/><path d="M4 14h6"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="M22 22l-5-10-5 10"/><path d="M14 18h6"/></svg>`,
    close: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`,
    loading: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v4"/><path d="M12 18v4"/><path d="M4.93 4.93l2.83 2.83"/><path d="M16.24 16.24l2.83 2.83"/><path d="M2 12h4"/><path d="M18 12h4"/><path d="M4.93 19.07l2.83-2.83"/><path d="M16.24 7.76l2.83-2.83"/></svg>`,
    settings: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"></circle><path d="M12 1v6m0 6v6m4.22-10.22l4.24-4.24M6.34 17.66l-4.24 4.24M23 12h-6m-6 0H1m20.24 4.24l-4.24-4.24M6.34 6.34L2.1 2.1"></path></svg>`
  };

  // State
  let floatingBtn = null;
  let overlayContainer = null;
  let closeBtn = null;
  let calibrateBtn = null;
  let isProcessing = false;
  let isOverlayVisible = false;
  let currentOverlays = [];
  let positionOffset = { x: 0, y: 0 }; // Global offset untuk fine-tuning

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

    // Click handler
    floatingBtn.addEventListener('click', (e) => {
      if (!isDragging) {
        startTranslation();
      }
    });

    // Drag handlers
    floatingBtn.addEventListener('mousedown', startDrag);
    floatingBtn.addEventListener('touchstart', startDrag, { passive: false });

    document.body.appendChild(floatingBtn);
  }

  // Drag functions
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

    // Keep within viewport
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

  // Create overlay container
  function createOverlayContainer() {
    overlayContainer = document.createElement('div');
    overlayContainer.id = 'st-overlay-container';
    document.documentElement.appendChild(overlayContainer);

    closeBtn = document.createElement('div');
    closeBtn.id = 'st-close-btn';
    closeBtn.innerHTML = ICONS.close;
    closeBtn.title = 'Clear translations (ESC)';
    closeBtn.onclick = clearOverlays;
    closeBtn.style.display = 'none';
    document.documentElement.appendChild(closeBtn);
    
    // Calibration button for fine-tuning position
    calibrateBtn = document.createElement('div');
    calibrateBtn.id = 'st-calibrate-btn';
    calibrateBtn.innerHTML = ICONS.settings;
    calibrateBtn.title = 'Fine-tune position (Arrow keys)';
    calibrateBtn.onclick = toggleCalibrationMode;
    calibrateBtn.style.display = 'none';
    document.documentElement.appendChild(calibrateBtn);
    
    // Load saved offset
    loadPositionOffset();
    
    // Add keyboard shortcuts for calibration
    document.addEventListener('keydown', handleCalibrationKeys);
  }
  
  // Load saved position offset
  function loadPositionOffset() {
    try {
      const saved = localStorage.getItem('st-position-offset');
      if (saved) {
        positionOffset = JSON.parse(saved);
        log('Loaded position offset:', positionOffset);
      }
    } catch (e) {
      logError('Error loading position offset:', e);
    }
  }
  
  // Save position offset
  function savePositionOffset() {
    try {
      localStorage.setItem('st-position-offset', JSON.stringify(positionOffset));
      log('Saved position offset:', positionOffset);
    } catch (e) {
      logError('Error saving position offset:', e);
    }
  }
  
  // Toggle calibration mode
  function toggleCalibrationMode() {
    if (!isOverlayVisible) return;
    
    const isCalibrating = calibrateBtn.classList.toggle('calibrating');
    if (isCalibrating) {
      showToast('Calibration mode: Use arrow keys to adjust all overlays', 'info');
      document.body.style.cursor = 'crosshair';
    } else {
      showToast('Calibration saved', 'success');
      document.body.style.cursor = '';
    }
  }
  
  // Handle calibration keyboard shortcuts
  function handleCalibrationKeys(e) {
    if (!isOverlayVisible) return;
    
    const step = e.shiftKey ? 5 : 1; // Shift = bigger step
    let moved = false;
    
    switch(e.key) {
      case 'ArrowUp':
        positionOffset.y -= step;
        moved = true;
        break;
      case 'ArrowDown':
        positionOffset.y += step;
        moved = true;
        break;
      case 'ArrowLeft':
        positionOffset.x -= step;
        moved = true;
        break;
      case 'ArrowRight':
        positionOffset.x += step;
        moved = true;
        break;
      case 'Escape':
        if (isOverlayVisible) {
          clearOverlays();
        }
        return;
      case 'r':
      case 'R':
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          // Reset offset
          positionOffset = { x: 0, y: 0 };
          moved = true;
          showToast('Position offset reset', 'info');
        }
        break;
    }
    
    if (moved) {
      e.preventDefault();
      updateAllOverlayPositions();
      savePositionOffset();
      showToast(`Offset: X=${positionOffset.x}, Y=${positionOffset.y}`, 'info');
    }
  }
  
  // Update all overlay positions with current offset
  function updateAllOverlayPositions() {
    currentOverlays.forEach(overlay => {
      const baseLeft = parseFloat(overlay.dataset.baseLeft);
      const baseTop = parseFloat(overlay.dataset.baseTop);
      
      if (!isNaN(baseLeft) && !isNaN(baseTop)) {
        overlay.style.left = (baseLeft + positionOffset.x) + 'px';
        overlay.style.top = (baseTop + positionOffset.y) + 'px';
      }
    });
  }

  // Main translation function
  async function startTranslation() {
    if (isProcessing) return;
    if (isOverlayVisible) {
      clearOverlays();
      return;
    }

    // Check if extension context is valid
    if (!chrome.runtime?.id) {
      showToast('Extension perlu di-reload. Refresh halaman ini.', 'error');
      return;
    }

    isProcessing = true;
    floatingBtn.innerHTML = ICONS.loading;
    floatingBtn.classList.add('loading');

    try {
      const settings = await getSettings();
      log('Loaded settings:', settings);

      const targetLang = settings.targetLanguage || 'id';
      const provider = settings.provider || 'openrouter';

      const doOCR = (settings.ocrMode === undefined) ? true : settings.ocrMode;
      const doText = (settings.textMode === undefined) ? false : settings.textMode;

      log(`Mode status - OCR: ${doOCR}, Text: ${doText}`);

      if (!doOCR && !doText) {
        showToast('Aktifkan OCR atau Text mode di settings', 'error');
        return;
      }

      // 1. Capture Screen (OCR for Manga/Comic)
      if (doOCR) {
        showToast('📸 Capturing screen...');

        const screenshot = await chrome.runtime.sendMessage({ action: 'captureScreen' });

        if (!screenshot?.success) {
          throw new Error(screenshot?.error || 'Capture failed');
        }

        log('Screenshot captured, size:', screenshot.data.length);
        showToast('🤖 AI analyzing manga/comic panels...');

        // 2. Translate with AI Vision
        const ocrResult = await chrome.runtime.sendMessage({
          action: 'translateScreen',
          data: { screenshot: screenshot.data, targetLang, provider }
        });

        log('OCR Result:', ocrResult);

        if (ocrResult?.success && ocrResult.data && Array.isArray(ocrResult.data) && ocrResult.data.length > 0) {
          log('OCR found', ocrResult.data.length, 'text blocks');
          showOverlays(ocrResult.data);
          showToast(`✅ Translated ${ocrResult.data.length} text bubbles`, 'success');
        } else {
          log('OCR result empty or invalid:', ocrResult);

          if (ocrResult?.error) {
            showToast(`Error: ${ocrResult.error}`, 'error');
          } else if (!doText) {
            showToast('Tidak ada teks terdeteksi. Coba zoom in atau pastikan gambar jelas.', 'error');
          } else {
            showToast('Tidak ada teks terdeteksi, mencoba mode teks...', 'info');
          }
        }
      }

      // 3. Text Translation (Optional)
      if (doText) {
        if (!doOCR) showToast('Translating page text...');
        await translatePageText(targetLang, provider);
      }

      // Only show "Done" if we actually did something
      if (isOverlayVisible || doText) {
        if (!isOverlayVisible) {
          showToast('Translation complete!', 'success');
        }
      }

    } catch (err) {
      log('Error:', err);
      console.error('[ScreenTranslator] Full error:', err);

      if (err.message && err.message.includes('Extension context')) {
        showToast('Extension di-reload. Refresh halaman ini (F5).', 'error');
      } else if (err.message && err.message.includes('No suitable vision model')) {
        showToast('Provider tidak memiliki model vision. Gunakan OpenRouter atau Groq.', 'error');
      } else {
        const errorMsg = err.message || 'Terjadi kesalahan';
        showToast(errorMsg, 'error');
      }
    } finally {
      isProcessing = false;
      floatingBtn.innerHTML = ICONS.translate;
      floatingBtn.classList.remove('loading');
    }
  }

  // Translate regular page text
  async function translatePageText(targetLang, provider) {
    const textNodes = getTextNodes();
    if (textNodes.length === 0) return;

    const batchSize = 10;

    for (let i = 0; i < textNodes.length; i += batchSize) {
      const batch = textNodes.slice(i, i + batchSize);
      const texts = batch.map(n => n.textContent.trim()).filter(t => t.length > 0);

      if (texts.length === 0) continue;

      try {
        const resp = await chrome.runtime.sendMessage({
          action: 'translateBatch',
          data: { texts, targetLang, provider }
        });

        if (resp?.success && resp.data?.translations) {
          let idx = 0;
          batch.forEach(node => {
            if (resp.data.translations[idx]) {
              if (!node._originalText) node._originalText = node.textContent;
              node.textContent = resp.data.translations[idx];
            }
            idx++;
          });
        }
      } catch (e) { }
    }
  }

  function getTextNodes() {
    const nodes = [];
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode: (node) => {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;

          const tag = parent.tagName;
          if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'SVG', 'PATH', 'BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION'].includes(tag)) {
            return NodeFilter.FILTER_REJECT;
          }

          if (parent.closest('#st-fab, #st-overlay-container, #st-toast, #st-close-btn')) {
            return NodeFilter.FILTER_REJECT;
          }

          const text = node.textContent.trim();
          if (text.length < 2) return NodeFilter.FILTER_REJECT;

          const rect = parent.getBoundingClientRect();

          const isInViewport = (
            rect.top < (window.innerHeight || document.documentElement.clientHeight) &&
            rect.bottom > 0 &&
            rect.left < (window.innerWidth || document.documentElement.clientWidth) &&
            rect.right > 0
          );

          if (!isInViewport) return NodeFilter.FILTER_REJECT;

          const style = window.getComputedStyle(parent);
          if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
            return NodeFilter.FILTER_REJECT;
          }

          return NodeFilter.FILTER_ACCEPT;
        }
      }
    );

    while (walker.nextNode()) {
      nodes.push(walker.currentNode);
    }

    return nodes.slice(0, 50);
  }

  async function getSettings() {
    try {
      const resp = await chrome.runtime.sendMessage({ action: 'getSettings' });
      if (resp?.success) {
        log('Settings loaded:', resp.data);
        return resp.data;
      } else {
        log('Failed to get settings:', resp?.error);
        return {
          targetLanguage: 'id',
          provider: 'openrouter',
          ocrMode: true,
          textMode: false
        };
      }
    } catch (error) {
      log('Error getting settings:', error);
      return {
        targetLanguage: 'id',
        provider: 'openrouter',
        ocrMode: true,
        textMode: false
      };
    }
  }

  // Show OCR translation overlays - Optimized for Manga/Comic
  function showOverlays(textBlocks) {
    if (!textBlocks || textBlocks.length === 0) {
      log('showOverlays called with empty data');
      return;
    }

    log('showOverlays called with', textBlocks.length, 'blocks');

    overlayContainer.innerHTML = '';
    currentOverlays = [];
    overlayContainer.style.display = 'block';

    if (closeBtn) {
      closeBtn.style.display = 'flex';
      closeBtn.style.visibility = 'visible';
    }
    if (calibrateBtn) {
      calibrateBtn.style.display = 'flex';
      calibrateBtn.classList.remove('calibrating');
    }
    isOverlayVisible = true;

    // Get actual viewport dimensions - use clientWidth/Height for accurate content area
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    
    // Account for page zoom level if any
    const zoomLevel = window.devicePixelRatio || 1;
    log(`Viewport: ${vw}x${vh}, Zoom: ${zoomLevel}`);

    // Create overlays with slight delay to allow measurement
    textBlocks.forEach((block, i) => {
      setTimeout(() => {
        const overlay = createMangaOverlay(block, i, vw, vh, zoomLevel);
        if (overlay) {
          overlayContainer.appendChild(overlay);
          currentOverlays.push(overlay);
          
          // After appending, adjust size based on actual text content
          adjustOverlaySize(overlay, block, i);
        }
      }, i * 10); // Small stagger for better performance
    });

    log('All overlays created successfully');
  }

  /**
   * Create a manga/comic overlay with ACCURATE positioning
   */
  function createMangaOverlay(block, index, vw, vh, zoomLevel = 1) {
    try {
      const overlay = document.createElement('div');
      overlay.className = 'st-text-box st-manga-text';
      overlay.dataset.index = index;

      // Calculate pixel positions from percentages with precision
      // Koordinat x,y dari AI adalah posisi kiri-atas bubble dalam persentase
      // Sesuaikan dengan zoom level untuk akurasi maksimal
      let left = (block.x / 100) * vw;
      let top = (block.y / 100) * vh;
      let bubbleWidth = (block.width / 100) * vw;
      let bubbleHeight = (block.height / 100) * vh;
      
      // Adjust for zoom level if needed
      if (zoomLevel !== 1) {
        left = left / zoomLevel;
        top = top / zoomLevel;
        bubbleWidth = bubbleWidth / zoomLevel;
        bubbleHeight = bubbleHeight / zoomLevel;
      }

      // Pastikan minimum size yang wajar
      bubbleWidth = Math.max(bubbleWidth, 25);
      bubbleHeight = Math.max(bubbleHeight, 18);

      // Get translation text
      const translation = String(block.translation || '');
      
      // Store bubble dimensions for later adjustment
      overlay.dataset.bubbleWidth = bubbleWidth;
      overlay.dataset.bubbleHeight = bubbleHeight;
      overlay.dataset.translation = translation;
      overlay.dataset.baseLeft = left; // Store base position (without offset)
      overlay.dataset.baseTop = top;
      overlay.dataset.zoomLevel = zoomLevel;

      // Apply global offset
      const finalLeft = left + positionOffset.x;
      const finalTop = top + positionOffset.y;

      // Initial styling - posisi harus tepat menimpa bubble asli
      overlay.style.cssText = `
        left: ${finalLeft.toFixed(1)}px;
        top: ${finalTop.toFixed(1)}px;
        width: ${bubbleWidth.toFixed(1)}px;
        height: ${bubbleHeight.toFixed(1)}px;
        min-width: ${bubbleWidth.toFixed(1)}px;
        min-height: ${bubbleHeight.toFixed(1)}px;
        
        position: fixed !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        background-color: rgba(255, 255, 255, 0.98) !important;
        color: #000 !important;
        border: 1px solid rgba(0, 0, 0, 0.1) !important;
        border-radius: 8px !important;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12) !important;
        z-index: 2147483647 !important;
        cursor: grab !important;
        
        padding: 4px 8px !important;
        box-sizing: border-box !important;
        word-wrap: break-word !important;
        word-break: break-word !important;
        overflow: visible !important;
        text-align: center !important;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
        font-weight: 500 !important;
        line-height: 1.2 !important;
        letter-spacing: -0.2px !important;
        
        transition: all 0.15s ease !important;
      `;

      // Set text content
      overlay.textContent = translation;
      
      // Store original for tooltip
      if (block.original) {
        overlay.title = `Original: ${block.original}\nClick and drag to move`;
      }

      // Make draggable
      makeDraggable(overlay);

      // Hover effect
      overlay.addEventListener('mouseenter', () => {
        overlay.style.transform = 'translateZ(0) scale(1.02)';
        overlay.style.boxShadow = '0 2px 8px rgba(0, 0, 0, 0.18)';
        overlay.style.zIndex = '2147483648';
      });

      overlay.addEventListener('mouseleave', () => {
        overlay.style.transform = 'translateZ(0) scale(1)';
        overlay.style.boxShadow = '0 1px 4px rgba(0, 0, 0, 0.12)';
        overlay.style.zIndex = '2147483647';
      });

      return overlay;
    } catch (e) {
      logError('Error creating overlay:', e);
      return null;
    }
  }

  /**
   * Adjust overlay size based on actual text content
   * Tetap menjaga posisi tepat di atas bubble asli dengan global offset
   */
  function adjustOverlaySize(overlay, block, index) {
    try {
      const translation = overlay.dataset.translation || '';
      const charCount = translation.length;
      
      // Get original bubble dimensions and base position
      const bubbleWidth = parseFloat(overlay.dataset.bubbleWidth);
      const bubbleHeight = parseFloat(overlay.dataset.bubbleHeight);
      const baseLeft = parseFloat(overlay.dataset.baseLeft);
      const baseTop = parseFloat(overlay.dataset.baseTop);
      
      if (isNaN(baseLeft) || isNaN(baseTop)) return;
      
      // Calculate optimal font size berdasarkan content
      let fontSize;
      
      if (charCount <= 5) {
        fontSize = Math.min(13, bubbleHeight * 0.38);
      } else if (charCount <= 15) {
        fontSize = Math.min(11, bubbleHeight * 0.32);
      } else if (charCount <= 30) {
        fontSize = Math.min(10, bubbleHeight * 0.28);
      } else if (charCount <= 60) {
        fontSize = Math.min(9, bubbleHeight * 0.24);
      } else {
        fontSize = Math.min(8, bubbleHeight * 0.22);
      }
      
      // Pastikan minimum readability
      fontSize = Math.max(7.5, fontSize);
      
      // Apply font size
      overlay.style.fontSize = fontSize + 'px';
      
      // Calculate text fitting
      const avgCharWidth = fontSize * 0.55;
      const padding = 8;
      const availableWidth = bubbleWidth - (padding * 2);
      const charsPerLine = Math.floor(availableWidth / avgCharWidth);
      const linesNeeded = Math.ceil(charCount / Math.max(charsPerLine, 1));
      const lineHeight = fontSize * 1.25;
      const textHeight = linesNeeded * lineHeight;
      
      // Default: gunakan ukuran bubble asli
      let finalWidth = bubbleWidth;
      let finalHeight = bubbleHeight;
      let adjustedLeft = baseLeft;
      let adjustedTop = baseTop;
      
      // Jika teks terlalu panjang, expand secara proportional
      if (textHeight > bubbleHeight * 0.85) {
        // Hitung berapa kali lipat height yang dibutuhkan
        const heightRatio = textHeight / (bubbleHeight * 0.85);
        finalHeight = Math.min(bubbleHeight * Math.min(heightRatio * 1.1, 1.4), bubbleHeight * 1.3);
        
        // Center vertical expansion
        const heightDiff = finalHeight - bubbleHeight;
        adjustedTop = baseTop - (heightDiff / 2);
      }
      
      // Jika teks sangat panjang horizontal, expand width
      if (charCount > charsPerLine * 2) {
        finalWidth = Math.min(bubbleWidth * 1.2, bubbleWidth + 50);
        const widthDiff = finalWidth - bubbleWidth;
        adjustedLeft = baseLeft - (widthDiff / 2);
      }
      
      // Apply global offset untuk fine-tuning
      const finalLeft = adjustedLeft + positionOffset.x;
      const finalTop = adjustedTop + positionOffset.y;
      
      // Apply final dimensions and position
      overlay.style.width = finalWidth.toFixed(1) + 'px';
      overlay.style.height = finalHeight.toFixed(1) + 'px';
      overlay.style.left = finalLeft.toFixed(1) + 'px';
      overlay.style.top = finalTop.toFixed(1) + 'px';
      
      // Border radius proportional
      const borderRadius = Math.min(10, Math.min(finalWidth, finalHeight) * 0.15);
      overlay.style.borderRadius = borderRadius + 'px';
      
      log(`Adjusted bubble ${index}: pos=(${finalLeft.toFixed(0)},${finalTop.toFixed(0)}) size=${finalWidth.toFixed(0)}x${finalHeight.toFixed(0)} font=${fontSize.toFixed(1)}px`);
      
    } catch (e) {
      logError('Error adjusting overlay:', e);
    }
  }
      
      // Pastikan minimum readability
      fontSize = Math.max(7.5, fontSize);
      
      // Apply font size
      overlay.style.fontSize = fontSize + 'px';
      
      // Calculate text fitting
      const avgCharWidth = fontSize * 0.55;
      const padding = 8;
      const availableWidth = bubbleWidth - (padding * 2);
      const charsPerLine = Math.floor(availableWidth / avgCharWidth);
      const linesNeeded = Math.ceil(charCount / Math.max(charsPerLine, 1));
      const lineHeight = fontSize * 1.25;
      const textHeight = linesNeeded * lineHeight;
      
      // Default: gunakan ukuran bubble asli untuk posisi yang akurat
      let finalWidth = bubbleWidth;
      let finalHeight = bubbleHeight;
      let finalLeft = originalLeft;
      let finalTop = originalTop;
      
      // Jika teks terlalu panjang, expand secara proportional
      if (textHeight > bubbleHeight * 0.85) {
        // Hitung berapa kali lipat height yang dibutuhkan
        const heightRatio = textHeight / (bubbleHeight * 0.85);
        finalHeight = Math.min(bubbleHeight * Math.min(heightRatio * 1.1, 1.4), bubbleHeight * 1.3);
        
        // Center vertical expansion
        const heightDiff = finalHeight - bubbleHeight;
        finalTop = originalTop - (heightDiff / 2);
      }
      
      // Jika teks sangat panjang horizontal, expand width
      if (charCount > charsPerLine * 2) {
        finalWidth = Math.min(bubbleWidth * 1.2, bubbleWidth + 50);
        const widthDiff = finalWidth - bubbleWidth;
        finalLeft = originalLeft - (widthDiff / 2);
      }
      
      // Apply final dimensions and position
      overlay.style.width = finalWidth.toFixed(1) + 'px';
      overlay.style.height = finalHeight.toFixed(1) + 'px';
      overlay.style.left = finalLeft.toFixed(1) + 'px';
      overlay.style.top = finalTop.toFixed(1) + 'px';
      
      // Border radius proportional
      const borderRadius = Math.min(10, Math.min(finalWidth, finalHeight) * 0.15);
      overlay.style.borderRadius = borderRadius + 'px';
      
      log(`Positioned bubble ${index}: ${finalLeft.toFixed(0)},${finalTop.toFixed(0)} ${finalWidth.toFixed(0)}x${finalHeight.toFixed(0)}px, font=${fontSize.toFixed(1)}px`);
      
    } catch (e) {
      logError('Error adjusting overlay:', e);
    }
  }

  // --- Helper: Make Element Draggable ---
  function makeDraggable(element) {
    let isDragging = false;
    let startX, startY, initialLeft, initialTop;

    element.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      isDragging = true;
      element.style.cursor = 'grabbing';
      element.style.zIndex = '2147483650';

      startX = e.clientX;
      startY = e.clientY;

      const rect = element.getBoundingClientRect();
      initialLeft = rect.left;
      initialTop = rect.top;
    });

    const handleMove = (e) => {
      if (!isDragging) return;
      e.preventDefault();

      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      element.style.left = `${initialLeft + dx}px`;
      element.style.top = `${initialTop + dy}px`;
      element.style.bottom = 'auto';
      element.style.right = 'auto';
    };

    const handleEnd = () => {
      if (isDragging) {
        isDragging = false;
        element.style.cursor = 'grab';
        element.style.zIndex = '2147483647';
      }
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleEnd);
  }

  function clearOverlays() {
    overlayContainer.innerHTML = '';
    overlayContainer.style.display = 'none';
    if (closeBtn) closeBtn.style.display = 'none';
    if (calibrateBtn) {
      calibrateBtn.style.display = 'none';
      calibrateBtn.classList.remove('calibrating');
    }
    document.body.style.cursor = '';
    isOverlayVisible = false;
    currentOverlays = [];

    // Restore original text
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

  function showToast(msg, type = 'info') {
    let toast = document.getElementById('st-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'st-toast';
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.className = 'show ' + type;
    const duration = type === 'error' ? 5000 : 3000;
    setTimeout(() => {
      toast.className = toast.className.replace('show', '');
    }, duration);
  }

  // Message listener
  chrome.runtime.onMessage.addListener((req, sender, resp) => {
    if (req.action === 'showOverlays') {
      showOverlays(req.data?.textBlocks || []);
      resp({ success: true });
    } else if (req.action === 'clearOverlays') {
      clearOverlays();
      resp({ success: true });
    }
    return true;
  });
})();

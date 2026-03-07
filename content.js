// Screen Translator Pro - Content Script
// Optimized for Manga/Comic Translation with Precise Bubble Sizing

(function () {
    'use strict';

    // SVG Icons
    const ICONS = {
        translate: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8l6 6"/><path d="M4 14h6"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="M22 22l-5-10-5 10"/><path d="M14 18h6"/></svg>`,
        close: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`,
        loading: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v4"/><path d="M12 18v4"/><path d="M4.93 4.93l2.83 2.83"/><path d="M16.24 16.24l2.83 2.83"/><path d="M2 12h4"/><path d="M18 12h4"/><path d="M4.93 19.07l2.83-2.83"/><path d="M16.24 7.76l2.83-2.83"/></svg>`,
        settings: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M12 1v6m0 6v6m4.22-10.22l4.24-4.24M6.34 17.66l-4.24 4.24M23 12h-6m-6 0H1m20.24 4.24l-4.24-4.24M6.34 6.34L2.1 2.1"></path></svg>`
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
        closeBtn.title = 'Clear translations';
        closeBtn.onclick = clearOverlays;
        closeBtn.style.display = 'none';
        document.documentElement.appendChild(closeBtn);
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

                // 2. Translate with AI Vision
                const ocrResult = await chrome.runtime.sendMessage({
                    action: 'translateScreen',
                    data: { screenshot: screenshot.data, targetLang, provider }
                });

                log('OCR Result:', ocrResult);

                const dataBlocks = ocrResult?.data?.textBlocks || ocrResult?.data;

                if (ocrResult?.success && dataBlocks && Array.isArray(dataBlocks) && dataBlocks.length > 0) {
                    log('OCR found', dataBlocks.length, 'text blocks');
                    showOverlays(dataBlocks);
                    showToast(`✅ Translated ${dataBlocks.length} text bubbles`, 'success');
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
        overlayContainer.classList.add('is-visible');

        if (closeBtn) {
            closeBtn.classList.add('is-visible');
        }
        isOverlayVisible = true;

        // Get actual viewport dimensions (excluding scrollbars)
        const vw = window.innerWidth;
        const vh = window.innerHeight;

        // Get scroll position
        const scrollX = window.scrollX || window.pageXOffset;
        const scrollY = window.scrollY || window.pageYOffset;

        log(`Displaying ${textBlocks.length} overlays on ${vw}x${vh} viewport (scroll ${scrollX},${scrollY})`);

        textBlocks.forEach((block, i) => {
            const overlay = createMangaOverlay(block, i, vw, vh);
            if (overlay) {
                overlayContainer.appendChild(overlay);
                currentOverlays.push(overlay);
            }
        });

        log('All overlays created successfully');
    }

    /**
     * Create a manga/comic overlay with SMART bubble sizing
     * Handles both horizontal (wide) and vertical (tall) bubbles
     */
    function createMangaOverlay(block, index, vw, vh) {
        try {
            const overlay = document.createElement('div');
            overlay.className = 'st-text-box st-manga-text';
            overlay.dataset.index = index;

            // Calculate pixel positions EXACTLY targeting the full viewport, which matches AI processing
            let left = (block.x / 100) * vw;
            let top = (block.y / 100) * vh;
            let width = (block.width / 100) * vw;
            let height = (block.height / 100) * vh;

            // Expand the bounding box marginally to cover the original manga speech bubble.
            // Tidak perlu tambah scroll karena overlay menggunakan position: fixed
            // dan koordinat dari screenshot sudah relatif terhadap viewport

            // Minimum sizes - very small to match actual bubbles
            const MIN_WIDTH = 20;
            const MIN_HEIGHT = 16;

            width = Math.max(width, MIN_WIDTH);
            height = Math.max(height, MIN_HEIGHT);

            // Get translation text
            const translation = String(block.translation || '');
            const charCount = translation.length;

            // Detect bubble orientation
            const aspectRatio = width / height;
            const isHorizontal = aspectRatio > 1.3; // Width > height (memanjang kesamping)
            const isVertical = aspectRatio < 0.7;   // Height > width (memanjang kebawah)
            const isSquare = !isHorizontal && !isVertical; // Hampir persegi

            // Calculate optimal font size based on area and text length
            const area = width * height;

            // Base font calculation from area
            let fontSize = Math.sqrt(area / Math.max(charCount * 0.8, 10));

            // Adjust based on orientation
            if (isHorizontal) {
                // For horizontal bubbles: font can be slightly larger, more lines possible
                fontSize = Math.min(fontSize * 1.1, height * 0.28);
            } else if (isVertical) {
                // For vertical bubbles: font should be smaller to fit narrow width
                fontSize = Math.min(fontSize * 0.9, width * 0.35);
            } else {
                // Square bubbles: balanced
                fontSize = Math.min(fontSize, Math.min(width, height) * 0.25);
            }

            // Clamp font size
            fontSize = Math.max(7, Math.min(fontSize, 16));

            // Calculate padding (dynamic based on bubble size)
            const padding = Math.max(3, Math.min(6, Math.min(width, height) * 0.08));

            // Calculate line height
            const lineHeight = fontSize * 1.2;

            // Calculate how many lines needed
            const availableWidth = width - (padding * 2);
            const availableHeight = height - (padding * 2);
            const avgCharWidth = fontSize * 0.6;
            const charsPerLine = Math.max(3, Math.floor(availableWidth / avgCharWidth));
            const linesNeeded = Math.max(1, Math.ceil(charCount / charsPerLine));
            const linesFit = Math.floor(availableHeight / lineHeight);

            // If text needs more lines than fit, reduce font size
            if (linesNeeded > linesFit && linesFit > 0) {
                const scaleFactor = Math.sqrt(linesFit / linesNeeded);
                fontSize = Math.max(6.5, fontSize * scaleFactor);
            }

            // Border radius based on bubble shape
            const minDimension = Math.min(width, height);
            let borderRadius = minDimension * 0.3;
            borderRadius = Math.max(3, Math.min(borderRadius, 12));

            // Log debug info
            const orientation = isHorizontal ? 'H' : (isVertical ? 'V' : 'S');
            log(`Bubble ${index} [${orientation}]: ${width.toFixed(0)}x${height.toFixed(0)}px at ${left.toFixed(0)},${top.toFixed(0)} (block: ${block.x.toFixed(1)},${block.y.toFixed(1)},${block.width.toFixed(1)}x${block.height.toFixed(1)}), ratio:${aspectRatio.toFixed(1)}, font:${fontSize.toFixed(1)}px, chars:${charCount}, lines:${linesNeeded}/${linesFit}`);

            // Apply styles - IMPORTANT: overflow visible to prevent text cut-off
            overlay.style.cssText = `
        left: ${left.toFixed(1)}px;
        top: ${top.toFixed(1)}px;
        width: ${width.toFixed(1)}px;
        height: ${height.toFixed(1)}px;
        font-size: ${fontSize.toFixed(1)}px;
        line-height: ${lineHeight.toFixed(1)}px;
        padding: ${padding.toFixed(1)}px;
        box-sizing: border-box;
        
        position: fixed !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        background-color: rgba(255, 255, 255, 0.98) !important;
        color: #000 !important;
        border: 1px solid rgba(0, 0, 0, 0.1) !important;
        border-radius: ${borderRadius.toFixed(1)}px !important;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12) !important;
        z-index: 2147483647 !important;
        cursor: grab !important;
        
        backdrop-filter: blur(1px);
        transform: translateZ(0);
        user-select: none !important;
        touch-action: none !important;
        word-wrap: break-word !important;
        word-break: break-word !important;
        overflow: visible !important;
        text-align: center !important;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
        font-weight: 500 !important;
        letter-spacing: -0.2px !important;
        
        transition: transform 0.15s ease, box-shadow 0.15s ease !important;
      `;

            // Set text content
            overlay.textContent = translation;

            // Store original for tooltip
            if (block.original) {
                overlay.title = `Original: ${block.original}\nClick and drag to move`;
            }

            // Make draggable
            makeDraggable(overlay);

            // Hover effect - subtle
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
        overlayContainer.classList.remove('is-visible');
        if (closeBtn) closeBtn.classList.remove('is-visible');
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

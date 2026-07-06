# Screen Translator Pro - Manga/Comic Translator v2.2

AI-powered manga and comic translator using **Vision OCR** with **Dynamic Auto Model Selection**, **Cross-Provider Fallback**, and **Precise Bubble Overlay**.

![Extension Popup Settings](public/img/popup%20settings.png)

## What's New in v2.2

### 🆕 Provider 9Router
- Added **9Router** (`9router.masrori.my.id`) — OpenAI-compatible aggregator with Gemini, Claude, GLM, and MIMO multimodal models
- Only vision-capable models are listed (Gacor, Gemini flash series, Antigravity, GLM-4.6V, MIMO Omni, NVIDIA multimodal passthrough)
- API key starts with `sk-`, get via WhatsApp: https://wa.me/6285890084378

### 🆕 Cross-Provider Auto Fallback
- If the selected provider fails on all of its models, the extension **automatically switches to another configured provider** that has a stored API key and supports vision
- Fallback priority order: 9Router → OpenRouter → GLM Global → GLM China → Groq → SambaNova → HuggingFace
- Minimizes "translate failed" errors

### 🆕 60-Second Failed Model Cooldown
- A model that just failed is **skipped for 60 seconds** in subsequent fallback attempts, so the extension doesn't waste time retrying a dead model
- Successful models are cached (`LAST_WORKING_MODEL`) and reused first on the next request → **faster response** after the first success
- Only model/rate-limit/timeout errors trigger cooldown (auth/billing errors propagate immediately)

### 🆕 API Key Security (XOR + Base64)
- API keys are now obfuscated with **XOR cipher + Base64** (previously plain Base64)
- **Backward-compatible**: keys saved with the old format are auto-migrated to the new format on the next save
- Keys remain in `chrome.storage.local` (never synced to the cloud)

### 🆕 Delete API Key Feature
- Added a trash button next to the API key field to remove the stored key for the selected provider
- Confirmation dialog prevents accidental deletion
- Button auto-disables when no key is stored for the selected provider

### 🆕 API Key Format Validation
- Light validation warns when the key format doesn't match the expected prefix per provider
- 9Router `sk-`, Groq `gsk_`, OpenRouter `sk-or-`, HuggingFace `hf_`
- Warning only — does not block saving

### ⚡ Improved Manga/Comic OCR Quality
- **Larger OCR image** (1600px → **2048px** max dimension) for sharper small text
- **Higher JPEG quality** (0.9 → **0.95**) so text stays readable after compression
- **Higher max image bytes** (2.4MB → **3.5MB**)
- Prompts rewritten to be much stricter: "MUST find ALL text", explicit list of text types (bubbles, captions, SFX, titles, signs, banners), generous bounding boxes

### ⚡ Better Vision Model Recognition
- `inferVisionCapability` regex expanded to recognize `glm-4v`, `gemma-3`, `phi-4-multimodal`, `kosmos`, `neva`, `vila`
- `DEFAULT_VISION_MAX_TOKENS`: 1400 → **4096** (JSON no longer truncated mid-array)
- `DEFAULT_VISION_TIMEOUT_MS`: 45s → **120s** (heavy vision models no longer time out)

### ⚡ Truncated JSON Recovery
- New `repairTruncatedJsonArray()` function: if a model's response gets cut off by `max_tokens`, the parser recovers all **complete** text blocks before the truncation point, instead of discarding the whole response

### 🎯 Precise Bubble Overlay Positioning
- Overlay now uses the **viewport dimensions captured at screenshot time** (sent from the background), so percentage coordinates map 1:1 to the on-screen viewport that was photographed — fixes drift when the window is resized or has scrollbars
- **New font-sizing algorithm** (iterative search): picks the largest font size whose text actually fits inside the box — no more overflowing or tiny text
- `overflow: hidden` so translated text stays inside its bubble
- Adaptive border radius per shape (`bubble` round, `box` squared, `sfx` tight)

### 📦 Updated Vision Model Lists (per provider)
- **GLM China / Global**: added `glm-4v`, `glm-4v-plus`, `glm-4v-flash`, `glm-4.1v-thinking-flash`
- **OpenRouter**: added `gemma-3-27b/12b/4b:free`, `llama-3.2-11b-vision`
- Provider lists now match the reference project, **filtered to vision-capable models only** so fallback doesn't waste attempts on text-only models

---

## Quick Setup

1. **Install**: Load unpacked in `chrome://extensions/`
2. **Get an API Key** (any one of these works):
   - **9Router** (Recommended for vision): https://wa.me/6285890084378 — multimodal Gemini/Claude/GLM/MIMO
   - **OpenRouter**: https://openrouter.ai/keys — free Gemini/Llama vision models
   - **Groq**: https://console.groq.com/keys — fastest, Llama-4 vision
   - **GLM Global/China**: for Chinese-language content
3. **Configure**: Click the extension icon → select provider → paste API Key → choose language → **Save**
4. **Use**: Open a manga/comic page, click the orange floating button, wait for the translation overlays to appear

> 💡 **Tip**: You can save API keys for **multiple** providers. If the selected one fails, the extension will automatically try the others.

## Features

- **7 AI Providers**: 9Router, OpenRouter, Groq, GLM Global, GLM China, SambaNova, HuggingFace
- **Cross-Provider Fallback**: automatic switch between providers with stored keys
- **Auto Model Selection**: automatically picks the best available model per task
- **Failed-Model Cooldown**: 60-second cooldown for models that just failed
- **AI Vision OCR**: detects text in manga/comic screenshots
- **Precise Bubble Overlay**: 1:1 positioning against the captured viewport
- **Smart Font Sizing**: text always fits inside the bubble
- **Draggable Overlays**: click and drag to reposition any translation
- **20+ Languages**: Indonesian, English, Japanese, Chinese, Korean, Spanish, French, German, and more
- **Delete API Key**: per-provider key removal via trash button
- **API Key Obfuscation**: XOR + Base64 (auto-migrates legacy keys)

## Supported Providers

| Provider | Vision/OCR | Auto Model | Free Tier | Best For |
|----------|:---:|:---:|:---:|---|
| **9Router** | ✅ | ✅ | — | Multimodal Gemini/Claude/GLM/MIMO aggregator |
| OpenRouter | ✅ | ✅ | ✅ | Free Gemini/Llama vision models |
| Groq | ✅ | ✅ | ✅ | Fastest inference (Llama-4 vision) |
| GLM Global (Z.AI) | ✅ | ✅ | — | Chinese & multilingual vision |
| GLM China (BigModel) | ✅ | ✅ | — | Chinese mainland endpoint |
| SambaNova | ✅ | ✅ | ✅ | Llama-4 Maverick vision |
| HuggingFace | ✅ | ✅ | ✅ | Live `image-text-to-text` discovery |

## How It Works

```
[User clicks FAB]
        ↓
[captureVisibleTab] → screenshot of visible viewport (PNG)
        ↓
[optimizeScreenshotForOcr] → resize ≤2048px, JPEG q=0.95, ≤3.5MB
        ↓
[Selected Provider] → vision(model, image, prompt)
        ↓ model fails? ───► try next model in provider (with 60s cooldown)
        ↓ all models fail? ─► switch to next provider with stored key
        ↓
[parseMangaOutput] → JSON array of {x,y,w,h,translation,...}
        ↓ JSON truncated? ─► repairTruncatedJsonArray() recovers complete items
        ↓
[content.js showOverlays] → place fixed-position overlays at exact viewport coords
        ↓
[createMangaOverlay] → iterative font-size search → text fits in bubble
```

## Auto-Fallback Logic

**Within a provider** (`providers/common.js`):
1. Try the last-known-working model first (cached)
2. Try curated static fallback models (no API round-trip needed)
3. Discover live models from the provider's `/models` endpoint, ranked by `scoreModel` (vision-capable +35, free +20, flash/mini +10)
4. Skip any model on 60s cooldown
5. Auth/billing errors abort immediately; model/rate-limit/timeout errors fall through

**Across providers** (`background.js`):
1. Start with the user-selected provider
2. If it exhausts all its models, try the next provider in `VISION_FALLBACK_ORDER` that has a stored API key
3. Stop early if the image genuinely has no text, or the primary provider hits an auth/billing error

## Troubleshooting

### "Tidak ada teks terdeteksi"
- Zoom in on the manga/comic panel before capturing (small text needs ≥2048px)
- Make sure the bubbles are fully visible in the viewport (not cut off by scroll)
- Try OpenRouter or 9Router — they have the strongest vision models
- Open DevTools (F12) → Console to see how many blocks the model returned

### Translation works but some bubbles are missing
- The model may have merged or skipped bubbles — re-click the FAB to retry
- If JSON was truncated (long page), the recovery will keep the complete blocks but you'll lose the tail — try a smaller region

### Bubble position is off
- The overlay now uses the **capture-time viewport**, so it should match exactly. If you resize the window between capture and render, positions will drift — just click the FAB again
- You can also drag any overlay to fine-tune

### Overlays are empty / tiny text
- This is fixed in v2.2 (new font-sizing algorithm). Reload the extension to pick up the update
- If still happening, check the console log for `font:Xpx chars:N` to debug

### Extension not working after update
- Go to `chrome://extensions/` → click **Reload** on the extension card
- Refresh the manga page (F5) to re-inject `content.js`

### Vision model errors
- Make sure your API key is valid for vision models (not just text)
- The extension will try alternative models automatically — check the console for the fallback log
- 9Router, OpenRouter, and Groq have the best free vision options

## Privacy

- All API calls go **directly** to your chosen provider — no middleman server
- API keys are stored locally with XOR+Base64 obfuscation and never synced
- Screenshots are processed locally (resize/compress) before being sent to the AI provider
- No analytics, no telemetry

## Files

| File | Role |
|---|---|
| `manifest.json` | MV3 manifest, permissions, content scripts |
| `background.js` | Service worker: screenshot capture, OCR pipeline, cross-provider fallback, JSON parsing |
| `content.js` | Floating button, overlay rendering, draggable bubbles, font sizing |
| `popup.html` / `popup.js` / `popup.css` | Settings UI: provider select, API key, language, modes |
| `providers/common.js` | OpenAI-compatible provider factory, model discovery, fallback + cooldown |
| `providers/provider-manager.js` | Provider registry, error classification, cross-provider order |
| `providers/9router.js` | 9Router provider (multimodal models only) |
| `providers/{glm-cn,glm-global,groq,sambanova,openrouter,huggingface}.js` | Other providers |
| `utils/storage.js` | `chrome.storage` wrappers, XOR+Base64 key obfuscation |
| `utils/constants.js` | Provider metadata, languages, defaults |

## License

MIT

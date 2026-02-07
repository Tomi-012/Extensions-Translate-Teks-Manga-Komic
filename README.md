# Screen Translator Pro - Manga/Comic Translator v2.1

AI-powered manga and comic translator using Vision OCR with **Dynamic Auto Model Selection**.

![Extension Popup Settings](public/img/popup%20settings.png)

## What's New in v2.1

### Auto Model Selection
- **No more hardcoded models!** Extension automatically fetches and selects the best available model from your API provider
- Smart model selection based on task (translation vs vision/OCR)
- Automatically detects vision-capable models for manga/comic translation
- Shows available models count in popup settings

### Improved Manga/Comic OCR
- Enhanced prompt specifically optimized for manga/comic text detection
- Better speech bubble and text box detection
- Improved coordinate accuracy for overlay positioning
- Support for vertical text (Japanese/Chinese)
- Sound effects detection

## Quick Setup

1. **Install**: Load unpacked in `chrome://extensions/`
2. **Get API Key**: 
   - **OpenRouter**: https://openrouter.ai/keys (Recommended - best vision models)
   - **Groq**: https://console.groq.com/keys (Fastest inference)
   - **GLM Global/China**: For Chinese language support
3. **Configure**: Click extension icon, paste API Key, select language, save
4. **Use**: Open manga/comic, click orange button, wait for translation overlays

## Features

- **Auto Model Selection**: Automatically picks best available model from API
- **AI Vision OCR**: Detects text in manga/comic images
- **Draggable Overlays**: Click and drag to reposition translations
- **20+ Languages**: Indonesian, English, Japanese, Chinese, Korean, and more
- **Multiple Providers**: OpenRouter, Groq, GLM, SambaNova, HuggingFace
- **Smart Fallback**: Tries multiple models if one fails

## Supported Providers

| Provider | Vision/OCR | Auto Model | Best For |
|----------|------------|------------|----------|
| OpenRouter | ✅ | ✅ | Manga/Comic (best vision models) |
| Groq | ✅ | ✅ | Fast translation |
| GLM Global | ✅ | ✅ | Chinese content |
| GLM China | ✅ | ✅ | Chinese content |
| SambaNova | ✅ | ✅ | High quality |
| HuggingFace | ❌ | ✅ | Text only, many models |

## How It Works

1. **Auto Model Fetching**: When you enter an API key, the extension fetches available models from the provider's API
2. **Smart Selection**: 
   - For text translation: Selects fast, efficient models
   - For vision/OCR: Selects vision-capable models (Gemini, GPT-4V, Claude-3, etc.)
3. **Automatic Fallback**: If selected model fails, extension will try alternatives

## Troubleshooting

### No text detected
- Zoom in on the manga/comic page for better OCR
- Ensure the image is clearly visible on screen
- Try a different provider (OpenRouter recommended)

### Model errors
- Check your API key is valid
- Extension will auto-select working models
- Some providers may have rate limits

### Overlays in wrong position
- Click and drag overlays to reposition
- Overlays are saved per-session

### Extension not working
- Reload the extension in `chrome://extensions/`
- Refresh the webpage (F5)
- Check browser console for errors

## Privacy

- All API calls go directly to your chosen provider
- No data is stored on our servers
- Screenshots are processed locally then sent to AI provider

## License

MIT

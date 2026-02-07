// Constants for Full Page Translator Pro Extension

// Provider configurations - DYNAMIC MODEL SELECTION
export const PROVIDERS = {
  OPENROUTER: {
    id: 'openrouter',
    name: 'OpenRouter',
    info: 'Best for manga/comic. Auto-selects vision models from available API models.',
    apiEndpoint: 'https://openrouter.ai/api/v1/chat/completions',
    tutorialUrl: 'https://openrouter.ai/keys',
    requiresApiKey: true,
    supportsVision: true,
    models: [] // Fetched dynamically from API
  },
  GROQ: {
    id: 'groq',
    name: 'Groq',
    info: 'Fastest inference. Auto-selects models from API.',
    apiEndpoint: 'https://api.groq.com/openai/v1/chat/completions',
    tutorialUrl: 'https://console.groq.com/keys',
    requiresApiKey: true,
    supportsVision: true,
    models: [] // Fetched dynamically from API
  },
  GLM_GLOBAL: {
    id: 'glm-global',
    name: 'GLM Global',
    info: 'Zhipu AI Global. Auto model selection.',
    apiEndpoint: 'https://api.z.ai/v1/chat/completions',
    tutorialUrl: 'https://z.ai/manage-apikey/apikey-list',
    requiresApiKey: true,
    supportsVision: true,
    models: [] // Fetched dynamically from API
  },
  GLM_CN: {
    id: 'glm-cn',
    name: 'GLM China',
    info: 'Zhipu AI China. Auto model selection.',
    apiEndpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    tutorialUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    requiresApiKey: true,
    supportsVision: true,
    models: [] // Fetched dynamically from API
  },
  SAMBANOVA: {
    id: 'sambanova',
    name: 'SambaNova',
    info: 'Large models. Auto model selection.',
    apiEndpoint: 'https://api.sambanova.ai/v1/chat/completions',
    tutorialUrl: 'https://cloud.sambanova.ai/apis',
    requiresApiKey: true,
    supportsVision: true,
    models: [] // Fetched dynamically from API
  },
  HUGGINGFACE: {
    id: 'huggingface',
    name: 'HuggingFace',
    info: 'Access to thousands of models. Text translation only.',
    apiEndpoint: 'https://api-inference.huggingface.co/models',
    tutorialUrl: 'https://huggingface.co/settings/tokens',
    requiresApiKey: true,
    supportsVision: false,
    models: [] // Fetched dynamically from API
  }
};

// Language codes (ISO 639-1)
export const LANGUAGES = [
  { code: 'auto', name: 'Auto Detect' },
  { code: 'id', name: 'Indonesian (Bahasa Indonesia)' },
  { code: 'en', name: 'English' },
  { code: 'ja', name: 'Japanese (日本語)' },
  { code: 'zh', name: 'Chinese (中文)' },
  { code: 'ko', name: 'Korean (한국어)' },
  { code: 'es', name: 'Spanish (Español)' },
  { code: 'fr', name: 'French (Français)' },
  { code: 'de', name: 'German (Deutsch)' },
  { code: 'pt', name: 'Portuguese (Português)' },
  { code: 'ru', name: 'Russian (Русский)' },
  { code: 'ar', name: 'Arabic (العربية)' },
  { code: 'hi', name: 'Hindi (हिन्दी)' },
  { code: 'th', name: 'Thai (ไทย)' },
  { code: 'vi', name: 'Vietnamese (Tiếng Việt)' },
  { code: 'it', name: 'Italian (Italiano)' },
  { code: 'nl', name: 'Dutch (Nederlands)' },
  { code: 'pl', name: 'Polish (Polski)' },
  { code: 'tr', name: 'Turkish (Türkçe)' },
  { code: 'sv', name: 'Swedish (Svenska)' }
];

// Default settings
export const DEFAULT_SETTINGS = {
  provider: 'openrouter',
  model: 'auto',
  yourLanguage: 'id', // Indonesian
  targetLanguage: 'id', // Target translation language
  theme: 'auto', // auto, light, dark
  apiKeys: {},
  showTranslationHistory: true,
  autoDetectLanguage: true,
  enableOCR: true // Enable OCR for image translation
};

// Storage keys
export const STORAGE_KEYS = {
  SETTINGS: 'translator_settings',
  API_KEYS: 'translator_api_keys',
  HISTORY: 'translator_history'
};

// Translation prompt template
export const TRANSLATION_PROMPT = (text, targetLang, sourceLang = 'auto') => {
  const langName = LANGUAGES.find(l => l.code === targetLang)?.name || targetLang;

  if (sourceLang === 'auto') {
    return `Translate the following text to ${langName}. Only respond with the translation, nothing else:\n\n${text}`;
  }

  const sourceLangName = LANGUAGES.find(l => l.code === sourceLang)?.name || sourceLang;
  return `Translate the following text from ${sourceLangName} to ${langName}. Only respond with the translation, nothing else:\n\n${text}`;
};

// UI Messages
export const UI_MESSAGES = {
  TRANSLATING: 'Menerjemahkan...',
  ERROR: 'Terjadi kesalahan',
  NO_API_KEY: 'API Key belum diatur',
  COPIED: 'Tersalin!',
  SELECT_TEXT: 'Pilih teks untuk menerjemahkan'
};

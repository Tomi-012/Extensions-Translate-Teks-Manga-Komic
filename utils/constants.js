// Constants for Screen Translator Pro Extension

export const PROVIDERS = {
  NINE_ROUTER: {
    id: '9router',
    name: '9Router',
    info: 'OpenAI-compatible aggregator (9router.masrori.my.id) dengan model multimodal Gemini, Claude, GLM, dan MIMO. API key diawali "sk-".',
    apiEndpoint: 'https://9router.masrori.my.id/v1/chat/completions',
    tutorialUrl: 'https://wa.me/6285890084378',
    requiresApiKey: true,
    supportsVision: true,
    models: []
  },
  OPENROUTER: {
    id: 'openrouter',
    name: 'OpenRouter',
    info: 'OpenAI-compatible router with live model discovery and strong multimodal support.',
    apiEndpoint: 'https://openrouter.ai/api/v1/chat/completions',
    tutorialUrl: 'https://openrouter.ai/keys',
    requiresApiKey: true,
    supportsVision: true,
    models: []
  },
  GROQ: {
    id: 'groq',
    name: 'Groq',
    info: 'Fast OpenAI-compatible API with live model discovery.',
    apiEndpoint: 'https://api.groq.com/openai/v1/chat/completions',
    tutorialUrl: 'https://console.groq.com/keys',
    requiresApiKey: true,
    supportsVision: true,
    models: []
  },
  GLM_GLOBAL: {
    id: 'glm-global',
    name: 'GLM Global',
    info: 'Z.AI global endpoint for GLM chat and vision models.',
    apiEndpoint: 'https://api.z.ai/api/paas/v4/chat/completions',
    tutorialUrl: 'https://z.ai/manage-apikey/apikey-list',
    requiresApiKey: true,
    supportsVision: true,
    models: []
  },
  GLM_CN: {
    id: 'glm-cn',
    name: 'GLM China',
    info: 'BigModel China endpoint for GLM chat and vision models.',
    apiEndpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    tutorialUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    requiresApiKey: true,
    supportsVision: true,
    models: []
  },
  SAMBANOVA: {
    id: 'sambanova',
    name: 'SambaNova',
    info: 'OpenAI-compatible inference API with live model discovery.',
    apiEndpoint: 'https://api.sambanova.ai/v1/chat/completions',
    tutorialUrl: 'https://cloud.sambanova.ai/apis',
    requiresApiKey: true,
    supportsVision: true,
    models: []
  },
  HUGGINGFACE: {
    id: 'huggingface',
    name: 'HuggingFace',
    info: 'Inference Providers router with OpenAI-compatible chat completions.',
    apiEndpoint: 'https://router.huggingface.co/v1/chat/completions',
    tutorialUrl: 'https://huggingface.co/settings/tokens',
    requiresApiKey: true,
    supportsVision: true,
    models: []
  }
};

export const LANGUAGES = [
  { code: 'auto', name: 'Auto Detect' },
  { code: 'id', name: 'Indonesian (Bahasa Indonesia)' },
  { code: 'en', name: 'English' },
  { code: 'ja', name: 'Japanese (Nihongo)' },
  { code: 'zh', name: 'Chinese (Zhongwen)' },
  { code: 'ko', name: 'Korean (Hanguk-eo)' },
  { code: 'es', name: 'Spanish (Espanol)' },
  { code: 'fr', name: 'French (Francais)' },
  { code: 'de', name: 'German (Deutsch)' },
  { code: 'pt', name: 'Portuguese (Portugues)' },
  { code: 'ru', name: 'Russian (Russkiy)' },
  { code: 'ar', name: 'Arabic' },
  { code: 'hi', name: 'Hindi' },
  { code: 'th', name: 'Thai' },
  { code: 'vi', name: 'Vietnamese (Tieng Viet)' },
  { code: 'it', name: 'Italian (Italiano)' },
  { code: 'nl', name: 'Dutch (Nederlands)' },
  { code: 'pl', name: 'Polish (Polski)' },
  { code: 'tr', name: 'Turkish (Turkce)' },
  { code: 'sv', name: 'Swedish (Svenska)' }
];

export const DEFAULT_SETTINGS = {
  provider: 'openrouter',
  model: 'auto',
  mode: 'ocr',
  yourLanguage: 'id',
  targetLanguage: 'id',
  theme: 'auto',
  apiKeys: {},
  showTranslationHistory: true,
  autoDetectLanguage: true,
  enableOCR: true
};

export const STORAGE_KEYS = {
  SETTINGS: 'translator_settings',
  API_KEYS: 'translator_api_keys',
  HISTORY: 'translator_history'
};

export const TRANSLATION_PROMPT = (text, targetLang, sourceLang = 'auto') => {
  const langName = LANGUAGES.find(lang => lang.code === targetLang)?.name || targetLang;

  if (sourceLang === 'auto') {
    return `Translate the following text to ${langName}. Only respond with the translation, nothing else:\n\n${text}`;
  }

  const sourceLangName = LANGUAGES.find(lang => lang.code === sourceLang)?.name || sourceLang;
  return `Translate the following text from ${sourceLangName} to ${langName}. Only respond with the translation, nothing else:\n\n${text}`;
};

export const UI_MESSAGES = {
  TRANSLATING: 'Menerjemahkan...',
  ERROR: 'Terjadi kesalahan',
  NO_API_KEY: 'API key belum diatur',
  COPIED: 'Tersalin!',
  SELECT_TEXT: 'Pilih teks untuk menerjemahkan'
};

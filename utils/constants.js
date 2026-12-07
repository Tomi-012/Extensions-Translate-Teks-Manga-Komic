// Constants for Screen Translator Pro Extension

export const AUTO_ALL_PROVIDER_ID = 'auto_all';

export const PROVIDERS = {
  AUTO_ALL: {
    id: AUTO_ALL_PROVIDER_ID,
    name: 'Auto (Semua Provider Aktif)',
    info: 'Otomatis menggabungkan seluruh provider dengan API key aktif, diurutkan dari model Vision tercepat (<30d) dengan fallback & round-robin lintas provider.',
    isAutoAll: true,
    requiresApiKey: false,
    supportsVision: true
  },
  NINE_ROUTER: {
    id: '9router',
    name: '9Router',
    info: 'Aggregator OpenAI-compatible (9router.masrori.my.id). Hanya model Vision aktif pada akun Anda yang dideteksi otomatis & diurutkan tercepat. API key diawali "sk-".',
    apiEndpoint: 'https://9router.masrori.my.id/v1/chat/completions',
    tutorialUrl: 'https://9router.com',
    tutorialLabel: 'Get Key',
    requiresApiKey: true,
    supportsVision: true
  },
  MODELSCOPE: {
    id: 'modelscope',
    name: 'ModelScope (Gratis Vision)',
    info: 'ModelScope API-Inference (otomatis mendeteksi server Global modelscope.ai & China modelscope.cn) dengan kuota harian gratis & model Vision terdeteksi otomatis. Token diawali "ms-".',
    apiEndpoint: 'https://api-inference.modelscope.ai/v1/chat/completions',
    tutorialUrl: 'https://modelscope.ai/my/myaccesstoken',
    tutorialLabel: 'Get Key',
    requiresApiKey: true,
    supportsVision: true
  },
  GEMINI: {
    id: 'gemini',
    name: 'Google Gemini',
    info: 'Google AI Studio API (diawali "AIza"). Model Vision Gemini/Gemma aktif pada API key Anda dideteksi otomatis & diurutkan tercepat.',
    apiEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models',
    tutorialUrl: 'https://aistudio.google.com/apikey',
    tutorialLabel: 'Get Key',
    requiresApiKey: true,
    supportsVision: true
  },
  OPENROUTER: {
    id: 'openrouter',
    name: 'OpenRouter',
    info: 'Gerbang ratusan model AI. Otomatis mendeteksi tier akun (Free / Paid) & hanya memverifikasi model Vision aktif tercepat. API key diawali "sk-or-".',
    apiEndpoint: 'https://openrouter.ai/api/v1/chat/completions',
    tutorialUrl: 'https://openrouter.ai/keys',
    tutorialLabel: 'Get Key',
    requiresApiKey: true,
    supportsVision: true
  },
  GROQ: {
    id: 'groq',
    name: 'Groq',
    info: 'Inferensi super cepat (LPU). Hanya model Vision aktif pada API key Groq Anda yang terdeteksi otomatis. API key diawali "gsk_".',
    apiEndpoint: 'https://api.groq.com/openai/v1/chat/completions',
    tutorialUrl: 'https://console.groq.com/keys',
    tutorialLabel: 'Get Key',
    requiresApiKey: true,
    supportsVision: true
  },
  GLM_GLOBAL: {
    id: 'glm-global',
    name: 'GLM Global (Z.AI)',
    info: 'Server global Z.AI (otomatis mendeteksi Coding Plan & Pay-As-You-Go). Format API key "ID.SECRET".',
    apiEndpoint: 'https://api.z.ai/api/paas/v4/chat/completions',
    tutorialUrl: 'https://z.ai/manage-apikey/apikey-list',
    tutorialLabel: 'Get Key',
    requiresApiKey: true,
    supportsVision: true
  },
  GLM_CODING: {
    id: 'glm-coding',
    name: 'GLM Global (Coding Plan)',
    info: 'Server khusus langganan Z.AI GLM Coding Plan (api.z.ai/api/coding/paas/v4). Salin penuh format "ID.SECRET" dari dashboard z.ai.',
    apiEndpoint: 'https://api.z.ai/api/coding/paas/v4/chat/completions',
    tutorialUrl: 'https://z.ai/manage-apikey/apikey-list',
    tutorialLabel: 'Get Key',
    requiresApiKey: true,
    supportsVision: true
  },
  GLM_CN: {
    id: 'glm-cn',
    name: 'GLM China (BigModel)',
    info: 'Endpoint BigModel China (open.bigmodel.cn). Model Vision GLM aktif pada akun Anda dideteksi otomatis.',
    apiEndpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    tutorialUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    tutorialLabel: 'Get Key',
    requiresApiKey: true,
    supportsVision: true
  },
  ALIBABA: {
    id: 'alibaba',
    name: 'Alibaba Cloud (Qwen)',
    info: 'Alibaba Cloud Model Studio International (DashScope). Model Vision Qwen aktif pada API key Anda dideteksi otomatis. Key diawali "sk-".',
    apiEndpoint: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions',
    tutorialUrl: 'https://modelstudio.console.alibabacloud.com/ap-southeast-1/?tab=api#/api',
    tutorialLabel: 'Get Key',
    requiresApiKey: true,
    supportsVision: true
  },
  NVIDIA: {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    info: 'Akses model Vision via NVIDIA NIM (API key diawali "nvapi-"). Model Vision aktif dideteksi & diuji kecepatan secara otomatis.',
    apiEndpoint: 'https://integrate.api.nvidia.com/v1/chat/completions',
    tutorialUrl: 'https://build.nvidia.com/explore/discover',
    tutorialLabel: 'Get Key',
    requiresApiKey: true,
    supportsVision: true
  },
  SAMBANOVA: {
    id: 'sambanova',
    name: 'SambaNova',
    info: 'API inferensi cepat OpenAI-compatible. Hanya model Vision aktif pada API key Anda yang dideteksi otomatis.',
    apiEndpoint: 'https://api.sambanova.ai/v1/chat/completions',
    tutorialUrl: 'https://cloud.sambanova.ai/apis',
    tutorialLabel: 'Get Key',
    requiresApiKey: true,
    supportsVision: true
  },
  HUGGINGFACE: {
    id: 'huggingface',
    name: 'HuggingFace Router',
    info: 'Inference Providers Router (router.huggingface.co). Model Vision live dengan provider aktif dideteksi otomatis. Token diawali "hf_".',
    apiEndpoint: 'https://router.huggingface.co/v1/chat/completions',
    tutorialUrl: 'https://huggingface.co/settings/tokens',
    tutorialLabel: 'Get Key',
    requiresApiKey: true,
    supportsVision: true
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
  providerModels: {},
  disabledProviders: [],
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
  HISTORY: 'translator_history',
  VISION_MODELS_CACHE: 'translator_vision_models_cache_v1',
  VISION_MODEL_HEALTH: 'translator_vision_model_health_v1',
  VISION_RR_CURSORS: 'translator_vision_rr_cursors_v1'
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

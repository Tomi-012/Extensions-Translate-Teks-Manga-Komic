// providers/vision-model-manager.js
// Smart Auto-Discovery, Strict Vision-Only Filtering, Live Image Probe (< 30s),
// Speed-Sorted Ranking & Runtime Self-Healing untuk semua provider (0 model hardcode).
// Diadaptasi dari arsitektur Extensions-Mentari-Unpam-Mod-Final khusus untuk Vision OCR Manga/Komik.

import { STORAGE_KEYS, AUTO_ALL_PROVIDER_ID } from '../utils/constants.js';
import { sanitizeApiKey } from '../utils/storage.js';

// ==================== KONSTANTA KECEPATAN & CACHE ====================

export const PROBE_FAST_MS = 6000;          // <= 6d: sangat cepat (⚡)
export const PROBE_TARGET_MAX_MS = 12000;   // 6-12d: standar bagus (✓)
export const PROBE_SINGLE_TIMEOUT_MS = 14000; // Batas keras probe 2-bubble: tolak model >14d saat kalibrasi
export const PROBE_HARD_MAX_MS = 25000;     // Batas keras respon penuh: wajib < 25 detik
const CALIBRATION_VERSION = 10;

export function resolveNoThinkStyle(providerId, modelId) {
  const pid = String(providerId || '').toLowerCase();
  const m = String(modelId || '').toLowerCase();
  if (pid === 'gemini') {
    if (/gemini-(?:[3-9]|\d{2})/.test(m)) return 'gemini_level_minimal';
    if (m.includes('gemini-2.5-pro')) return 'gemini_budget_min';
    if (m.includes('gemini-2.5') || m.includes('gemini-flash')) return 'gemini_budget_zero';
    return 'none';
  }
  if (pid === 'glm-global' || pid === 'glm-coding' || pid === 'glm-cn') {
    return 'glm_thinking_disabled';
  }
  if (pid === '9router') {
    return 'reasoning_effort_none';
  }
  if (pid === 'openrouter') {
    return 'openrouter_reasoning_none';
  }
  if (pid === 'nvidia') {
    if (m.includes('kimi')) return 'chat_template_thinking_false';
    return /nemotron|qwen|glm|deepseek|gemma|intern|thinking|reasoning/.test(m)
      ? 'chat_template_enable_thinking_false'
      : 'none';
  }
  if (pid === 'sambanova') {
    return /qwen|deepseek|gemma|glm|kimi|nemotron|thinking|reasoning/.test(m)
      ? 'chat_template_enable_thinking_false'
      : 'none';
  }
  if (pid === 'groq') {
    return /qwen|gpt-oss|deepseek|reasoning|thinking/.test(m) ? 'reasoning_effort_none' : 'none';
  }
  if (pid === 'huggingface') {
    return /qwen|glm|deepseek|kimi|nemotron|gpt-oss|intern|thinking|reasoning/.test(m)
      ? 'reasoning_effort_none'
      : 'none';
  }
  if (pid === 'alibaba' || pid === 'modelscope') {
    return /qwen|qvq|glm|deepseek|kimi|intern|thinking/.test(m) ? 'enable_thinking_false' : 'none';
  }
  return 'none';
}

export function nextFallbackNoThinkStyle(currentStyle, errText) {
  const err = String(errText || '').toLowerCase();
  const isParamErr = /enable_thinking|thinking|reasoning|chat_template|budget|level|effort|extra|unrecognized|unknown|unsupported|invalid|mandatory|minimum|enum|range|思考|关闭思考/.test(err);
  if (!isParamErr) return null;
  switch (currentStyle) {
    case 'none':
      return null;
    case 'gemini_level_minimal':
      if (/unknown|unrecognized/.test(err) && err.includes('thinkinglevel')) return 'gemini_budget_zero';
      if (/minimal|level|enum|unsupported|invalid|pro/.test(err)) return 'gemini_level_low';
      return 'none';
    case 'gemini_level_low':
      return 'none';
    case 'gemini_budget_zero':
      if (/minimum|cannot|must be|range|pro|greater|>\s*0|128/.test(err)) return 'gemini_budget_min';
      if (/thinkinglevel|deprecated|not supported|budget/.test(err) && !/unknown name/.test(err)) {
        return 'gemini_level_minimal';
      }
      return 'none';
    case 'gemini_budget_min':
      return 'none';
    case 'openrouter_reasoning_none':
      return !/unknown|unrecognized|extra/.test(err) ? 'openrouter_reasoning_minimal' : 'none';
    case 'openrouter_reasoning_minimal':
      return 'none';
    case 'reasoning_effort_none':
      if (!/unknown|unrecognized|extra/.test(err) && /none|enum|allowed|invalid|low|effort/.test(err)) {
        return 'reasoning_effort_low';
      }
      return 'none';
    case 'reasoning_effort_low':
      return 'none';
    case 'glm_thinking_disabled':
      if (/low|思考|关闭思考/.test(err)) return 'reasoning_effort_low';
      return 'none';
    case 'chat_template_enable_thinking_false':
    case 'chat_template_thinking_false':
    case 'enable_thinking_false':
      return 'none';
    default:
      return 'none';
  }
}

export function applyGeminiThinkingConfig(generationConfig, style) {
  if (!generationConfig || typeof generationConfig !== 'object') return generationConfig;
  if (style === 'gemini_budget_zero') {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  } else if (style === 'gemini_budget_min') {
    generationConfig.thinkingConfig = { thinkingBudget: 128 };
  } else if (style === 'gemini_level_minimal') {
    generationConfig.thinkingConfig = { thinkingLevel: 'minimal' };
  } else if (style === 'gemini_level_low') {
    generationConfig.thinkingConfig = { thinkingLevel: 'low' };
  }
  return generationConfig;
}

export function applyNoThinkStyleToOpenAiPayload(payload, style) {
  if (!payload || typeof payload !== 'object') return payload;
  if (style === 'reasoning_effort_none') {
    payload.reasoning_effort = 'none';
  } else if (style === 'reasoning_effort_low') {
    payload.reasoning_effort = 'low';
  } else if (style === 'openrouter_reasoning_none') {
    payload.reasoning = { effort: 'none', exclude: true };
  } else if (style === 'openrouter_reasoning_minimal') {
    payload.reasoning = { effort: 'minimal', exclude: true };
  } else if (style === 'glm_thinking_disabled') {
    payload.thinking = { type: 'disabled' };
  } else if (style === 'chat_template_enable_thinking_false') {
    payload.chat_template_kwargs = { enable_thinking: false };
  } else if (style === 'chat_template_thinking_false') {
    payload.chat_template_kwargs = { thinking: false };
  } else if (style === 'enable_thinking_false') {
    payload.enable_thinking = false;
  }
  return payload;
}

const CACHE_TTL_MS = 12 * 60 * 60 * 1000;         // 12 jam
const DEAD_TTL_MS = 24 * 60 * 60 * 1000;          // 24 jam (atau sampai Deteksi Ulang)
const RATE_LIMIT_COOLDOWN_MS = 5 * 60 * 1000;     // 5 menit
const RATE_LIMIT_MAX_COOLDOWN_MS = 15 * 60 * 1000;// 15 menit bila berulang
const TRANSIENT_COOLDOWN_MS = 90 * 1000;          // 90 detik

// PNG 240x180 2-bubble grounding calibration probe:
// Bubble A: [50, 580, 290, 950] ("ALPHA 12"), Bubble B: [680, 50, 930, 440] ("MANGA 42")
export const PROBE_VISION_IMAGE_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAPAAAAC0BAMAAABYsrzbAAAAMFBMVEX////39/fr7vLn5+fX3OTKysqzs7OHh4dYWFhEREQlJSUXFxcPFyoNDQ0DAwMAAAC3EgM+AAAD8ElEQVR42u2cQYgbZRTHf5OZpNtsXEaoHry4lC7eZIRSinpISyliKYzVltqCDOzBoofd07LgYQNFLT0ZEASLMLeC4roeKriCnYtI2y3dHrVa4tnDhppM2zTNeEiySVO139A33WV9c8iGj4/85s335j8vL99/rQNszOF0agCTT/w1t0EBK1jBWxDsiH3Sl0azjolHfDbl6UmBi6YTw95fS0irz9AoG0wrRcz3wPtFtLcYGnGhFMUVSa0OMePS6C+K1Bo3TCeWRZOrmGZyRTTictpLo1qt4K0HltHqscpu47krdypydXUqAenc3DprPNOEix5MJJ3zrLmsucw0AViYZe+N05mBJ+311DkeDA+9VoF3d81lBbZPfOd1391yPpkcHpoLyZ/c03QzAjsT19efFe4DQz/XsL6+crWeVcTtWi/iiXZQYy1x+0MfQOvtwqtZXeqjX3x1tH/LnA9Hhzj1eVZgb6bZy65b9gl42qoPDbHt7EJG4JwPBe9fh+bP1DMC55+zrG/LXEsao0MAzuxCMnxWTm4nAI/3OgZg34fopQfTbTBkr99LXaJMXV0MUzwk4kALAQUreFOCI9OJJVFwvHHfFktpL41QD2SsYtyK6JbVcv3qUmTYfHmnO1+qwRaEpZVU6SC1xsbpFUjfx3OkaynK9TKPmWaDSqaCtQeC/raoyaVgBStYtVq1WsEKVrCCVatVqxWsYAWrVqtWa3IpWMEKVq1WrVawghWsWv0/0urB5oRiaHaq3b1+cmtsyjWfaAgOszG+PNLTVgTDrZUrhIFgxKEpl90yIef6ATdSGH1CyTUuI+6pMgFXyMxX9YiIG1mYqjanRbS3vzrdsZPH3pXd0+qUx02tqxWs4E0Kfj4pb0sqFBKfp2LGa+xd/N6nb9La3hw1aQlG7OWAHB44Ljgfv3Hww3Xf1txDJi058EX3mQj2nJuGfAD5l4+c3NU3aeVnHjJpyWn1n/7aKuz7fQfcmD7HwV+/KbyCM3G9vApTy4cHJi1pre5MuXUL76PT8Nt+mLxK633sdm0fML10eGDSktbqJPdijfzrVy74tD7zgUKSuF2TVuG9JUZNWnJrfO+vQ2AXEt+DH31WDwx8W/bY7eLsiElLDpxcSGAKmIblt7j87KEX/sukJXg71TpwpGqN74BWxL2fFn+52+yatG5b2+NPR0xaguD6D+Ct0rYhWaI9v7h8yr4PkTdi0hL+7xh/BFQBaBXwqVa59Ga3pKwC3BnH0oeEgrWu1rr6H8AlMrCRiX8/jiUvdSTvIjMBxyk+LkKy6xOwgmm7KZZ8OsUYk0UCHqxx8ERTawhs3BsVaqLqb4taCChYwQre/OC/AcKTCBZNiWdkAAAAAElFTkSuQmCC';

export const PROBE_VISION_IMAGE_DATA_URL = `data:image/png;base64,${PROBE_VISION_IMAGE_BASE64}`;

export const PROBE_VISION_PROMPT =
  'Locate both speech bubbles and transcribe the exact text inside each bubble. Return ONLY a JSON array: [{"text":"exact text inside bubble","box_2d":[ymin,xmin,ymax,xmax]}] where box_2d encloses the entire speech bubble in integer coordinates 0..1000 (ymin=top, xmin=left, ymax=bottom, xmax=right). No markdown.';

// ==================== KONFIGURASI ENDPOINT PROVIDER (0 MODEL HARDCODE) ====================

export const PROVIDER_CONFIGS = {
  '9router': {
    id: '9router',
    label: '9Router',
    modelsUrl: () => 'https://9router.masrori.my.id/v1/models',
    headers: (apiKey) => ({
      Accept: 'application/json',
      Authorization: `Bearer ${apiKey}`
    }),
    chatType: 'openai',
    chatUrl: () => 'https://9router.masrori.my.id/v1/chat/completions',
    preAuthOnList: true,
    multiUpstream: true,
    prefixCircuitBreaker: true,
    targetVerified: 6,
    fullTargetVerified: 20,
    waveSize: 6,
    maxProbeTotal: 20,
    fullMaxProbeTotal: 40,
    probeConcurrency: 6,
    maxModels: 30
  },
  modelscope: {
    id: 'modelscope',
    label: 'ModelScope',
    modelsUrl: () => 'https://api-inference.modelscope.ai/v1/models',
    fallbackModelsUrl: () => 'https://api-inference.modelscope.cn/v1/models',
    headers: (apiKey) => ({
      Accept: 'application/json',
      Authorization: `Bearer ${apiKey}`
    }),
    chatType: 'openai',
    chatUrl: () => 'https://api-inference.modelscope.ai/v1/chat/completions',
    fallbackChatUrl: () => 'https://api-inference.modelscope.cn/v1/chat/completions',
    fallbackOnAuth: true,
    regions: [
      {
        name: 'global',
        label: 'Global (.ai)',
        modelsUrl: () => 'https://api-inference.modelscope.ai/v1/models',
        chatUrl: () => 'https://api-inference.modelscope.ai/v1/chat/completions'
      },
      {
        name: 'cn',
        label: 'China (.cn)',
        modelsUrl: () => 'https://api-inference.modelscope.cn/v1/models',
        chatUrl: () => 'https://api-inference.modelscope.cn/v1/chat/completions'
      }
    ],
    preAuthOnList: false,
    multiUpstream: true,
    allowUnmarkedGenerationalVision: true,
    targetVerified: 3,
    waveSize: 3,
    maxProbeTotal: 6,
    probeConcurrency: 2,
    maxModels: 16
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    modelsUrl: (apiKey) =>
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=200`,
    headers: () => ({ Accept: 'application/json' }),
    chatType: 'gemini',
    chatUrl: (apiKey, model) =>
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
    preAuthOnList: true,
    targetVerified: 5,
    waveSize: 4,
    maxProbeTotal: 10,
    probeConcurrency: 3,
    maxModels: 18
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    modelsUrl: () => 'https://openrouter.ai/api/v1/models',
    authCheckUrl: () => 'https://openrouter.ai/api/v1/auth/key',
    headers: (apiKey) => ({
      Accept: 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'HTTP-Referer': 'https://screen-translator.pro',
      'X-Title': 'Screen Translator Pro'
    }),
    chatType: 'openai',
    chatUrl: () => 'https://openrouter.ai/api/v1/chat/completions',
    preAuthOnList: true,
    multiUpstream: true,
    targetVerified: 5,
    waveSize: 4,
    maxProbeTotal: 14,
    probeConcurrency: 4,
    maxModels: 20
  },
  groq: {
    id: 'groq',
    label: 'Groq',
    modelsUrl: () => 'https://api.groq.com/openai/v1/models',
    headers: (apiKey) => ({
      Accept: 'application/json',
      Authorization: `Bearer ${apiKey}`
    }),
    chatType: 'openai',
    chatUrl: () => 'https://api.groq.com/openai/v1/chat/completions',
    preAuthOnList: true,
    targetVerified: 10,
    waveSize: 4,
    maxProbeTotal: 16,
    probeConcurrency: 2,
    maxModels: 16
  },
  'glm-global': {
    id: 'glm-global',
    label: 'GLM Global',
    modelsUrl: () => 'https://api.z.ai/api/paas/v4/models',
    fallbackModelsUrl: () => 'https://api.z.ai/api/coding/paas/v4/models',
    headers: (apiKey) => ({
      Accept: 'application/json',
      'Accept-Language': 'en-US,en;q=0.9',
      Authorization: `Bearer ${apiKey}`
    }),
    chatType: 'openai',
    chatUrl: () => 'https://api.z.ai/api/paas/v4/chat/completions',
    fallbackChatUrl: () => 'https://api.z.ai/api/coding/paas/v4/chat/completions',
    regions: [
      {
        name: 'coding',
        label: 'Coding Plan',
        modelsUrl: () => 'https://api.z.ai/api/coding/paas/v4/models',
        extraModelsUrl: () => 'https://api.z.ai/api/paas/v4/models',
        chatUrl: () => 'https://api.z.ai/api/coding/paas/v4/chat/completions'
      },
      {
        name: 'payg',
        label: 'Pay-As-You-Go',
        modelsUrl: () => 'https://api.z.ai/api/paas/v4/models',
        extraModelsUrl: () => 'https://api.z.ai/api/coding/paas/v4/models',
        chatUrl: () => 'https://api.z.ai/api/paas/v4/chat/completions'
      }
    ],
    preAuthOnList: true,
    targetVerified: 5,
    waveSize: 4,
    maxProbeTotal: 10,
    probeConcurrency: 3,
    maxModels: 18
  },
  'glm-coding': {
    id: 'glm-coding',
    label: 'GLM Coding Plan',
    modelsUrl: () => 'https://api.z.ai/api/coding/paas/v4/models',
    extraModelsUrl: () => 'https://api.z.ai/api/paas/v4/models',
    fallbackModelsUrl: () => 'https://api.z.ai/api/paas/v4/models',
    headers: (apiKey) => ({
      Accept: 'application/json',
      'Accept-Language': 'en-US,en;q=0.9',
      Authorization: `Bearer ${apiKey}`
    }),
    chatType: 'openai',
    chatUrl: () => 'https://api.z.ai/api/coding/paas/v4/chat/completions',
    preAuthOnList: true,
    targetVerified: 5,
    waveSize: 4,
    maxProbeTotal: 10,
    probeConcurrency: 3,
    maxModels: 18
  },
  'glm-cn': {
    id: 'glm-cn',
    label: 'GLM China',
    modelsUrl: () => 'https://open.bigmodel.cn/api/paas/v4/models',
    headers: (apiKey) => ({
      Accept: 'application/json',
      Authorization: `Bearer ${apiKey}`
    }),
    chatType: 'openai',
    chatUrl: () => 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    preAuthOnList: true,
    targetVerified: 10,
    waveSize: 4,
    maxProbeTotal: 18,
    probeConcurrency: 2,
    maxModels: 18
  },
  alibaba: {
    id: 'alibaba',
    label: 'Alibaba Cloud',
    modelsUrl: () => 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/models',
    headers: (apiKey) => ({
      Accept: 'application/json',
      Authorization: `Bearer ${apiKey}`
    }),
    chatType: 'openai',
    chatUrl: () => 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions',
    preAuthOnList: true,
    targetVerified: 5,
    fullTargetVerified: 16,
    waveSize: 5,
    maxProbeTotal: 12,
    fullMaxProbeTotal: 28,
    probeConcurrency: 5,
    maxModels: 24
  },
  nvidia: {
    id: 'nvidia',
    label: 'NVIDIA NIM',
    modelsUrl: () => 'https://integrate.api.nvidia.com/v1/models',
    headers: (apiKey) => ({
      Accept: 'application/json',
      Authorization: `Bearer ${apiKey}`
    }),
    chatType: 'openai',
    chatUrl: () => 'https://integrate.api.nvidia.com/v1/chat/completions',
    preAuthOnList: false,
    allowUnmarkedGenerationalVision: true,
    targetVerified: 6,
    fullTargetVerified: 14,
    waveSize: 5,
    maxProbeTotal: 14,
    fullMaxProbeTotal: 22,
    probeConcurrency: 5,
    maxModels: 24
  },
  sambanova: {
    id: 'sambanova',
    label: 'SambaNova',
    modelsUrl: () => 'https://api.sambanova.ai/v1/models',
    headers: (apiKey) => ({
      Accept: 'application/json',
      Authorization: `Bearer ${apiKey}`
    }),
    chatType: 'openai',
    chatUrl: () => 'https://api.sambanova.ai/v1/chat/completions',
    preAuthOnList: true,
    targetVerified: 8,
    waveSize: 4,
    maxProbeTotal: 16,
    probeConcurrency: 2,
    maxModels: 16
  },
  huggingface: {
    id: 'huggingface',
    label: 'HuggingFace Router',
    modelsUrl: () => 'https://router.huggingface.co/v1/models',
    headers: (apiKey) => ({
      Accept: 'application/json',
      Authorization: `Bearer ${apiKey}`
    }),
    chatType: 'openai',
    chatUrl: () => 'https://router.huggingface.co/v1/chat/completions',
    preAuthOnList: false,
    multiUpstream: true,
    targetVerified: 5,
    fullTargetVerified: 16,
    waveSize: 5,
    maxProbeTotal: 12,
    fullMaxProbeTotal: 28,
    probeConcurrency: 5,
    maxModels: 24
  }
};

export const MANUAL_PROVIDER_IDS = Object.keys(PROVIDER_CONFIGS);

// ==================== ADAPTER STORAGE & FETCH (CHROME + TESTABLE) ====================

const memoryFallbackStore = new Map();
let customStorageAdapter = null;
let customFetchImpl = null;

export function setStorageAdapter(adapter) {
  customStorageAdapter = adapter || null;
}

export function setFetchImpl(fn) {
  customFetchImpl = typeof fn === 'function' ? fn : null;
}

function getFetch() {
  return customFetchImpl || globalThis.fetch;
}

async function storageGet(key, fallback) {
  try {
    if (customStorageAdapter) {
      const val = await customStorageAdapter.get(key);
      return val && typeof val === 'object' ? val : fallback;
    }
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      const res = await chrome.storage.local.get(key);
      const val = res?.[key];
      return val && typeof val === 'object' ? val : fallback;
    }
    const val = memoryFallbackStore.get(key);
    return val && typeof val === 'object' ? structuredClone(val) : fallback;
  } catch {
    return fallback;
  }
}

async function storageSet(key, value) {
  try {
    if (customStorageAdapter) {
      await customStorageAdapter.set(key, value);
      return;
    }
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.set({ [key]: value });
      return;
    }
    memoryFallbackStore.set(key, structuredClone(value));
  } catch {
    // Ignore storage quota errors
  }
}

const inflightDiscoveries = new Map();

// ==================== FINGERPRINT & HELPERS ====================

export function getKeyFingerprint(apiKey) {
  const str = sanitizeApiKey(apiKey);
  if (!str) return '';
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}_${str.length}`;
}

export function isRegisteredProvider(providerId) {
  return Object.prototype.hasOwnProperty.call(
    PROVIDER_CONFIGS,
    String(providerId || '').toLowerCase()
  );
}

export function isAutoAllProvider(providerId) {
  return String(providerId || '').toLowerCase() === AUTO_ALL_PROVIDER_ID;
}

export function getProviderConfig(providerId) {
  return PROVIDER_CONFIGS[String(providerId || '').toLowerCase()] || null;
}

export function formatLatencyDisplay(latencyMs) {
  if (!Number.isFinite(latencyMs) || latencyMs <= 0) return '';
  if (latencyMs < 1000) return `${Math.round(latencyMs)}ms`;
  return `${(latencyMs / 1000).toFixed(1)}d`;
}

export function classifySpeedTier(latencyMs) {
  if (!Number.isFinite(latencyMs) || latencyMs <= 0) return 'normal';
  if (latencyMs <= PROBE_FAST_MS) return 'fast';
  if (latencyMs <= PROBE_TARGET_MAX_MS) return 'normal';
  if (latencyMs < PROBE_HARD_MAX_MS) return 'borderline';
  return 'too_slow';
}

export function formatRelativeAge(ts) {
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'baru saja';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} mnt lalu`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} jam lalu`;
  return `${Math.floor(diffSec / 86400)} hari lalu`;
}

// ==================== FILTERING, VISION DETECTION & DEDUPLICATION ====================

// Pola kategori model non-chat / non-vision / image-gen / audio / guard / usang
const EXCLUDE_PATTERNS = [
  // Guardrail / Moderation / Safety / NER-PII / Judger
  /(?:^|[-_/.:])(guard|nemoguard|llama[-_]?guard|safeguard|shield|content[-_]?safety|topic[-_]?control|content[-_]?control|moderation|safety|toxic|nsfw|aegis|jailbreak|prompt[-_]?guard|gliner\d*|pii|judger|compassjudger)(?:[-_/.:]|$)/i,
  // Embedding / Rerank / Retrieval / Reward / CLIP / Classifier
  /(?:^|[-_/.:])(embed[a-z0-9]*|bge|gte[-_]|e5[-_]|rerank[a-z0-9]*|retrieval|retriever|nv[-_]?embed[a-z0-9]*|nvclip|clip|reward|calibration|classifier|detector|segment)(?:[-_/.:]|$)/i,
  // Audio / Speech / Voice / Realtime / TTS / ASR
  /(?:^|[-_/.:])(whisper\d*|asr|tts|stt|s2s|audio|speech|voice|realtime|live[-_]?audio|livetranslate|tingwu|playai|orpheus|canary|parakeet|kokoro|bark|music|lyria|suno|transcribe|distil[-_]?whisper|native[-_]?audio)(?:[-_/.:]|$)/i,
  // Image / Video / 3D / Diffusion Generation & Editing (bukan VLM pembaca gambar!)
  /(?:^|[-_/.:])(imagen\d*|veo\d*|flux\d*|sdxl|sd3|stable[-_]?diffusion|diffusion|dall[-_]?e|midjourney|wanx?\d*|wan2|cogvideox?|cogview\d*|kling|sora|video|t2i|i2i|t2v|qwen[-_]?image|z[-_]?image|image[-_]?edit|image[-_]?gen|image[-_]?preview|image[-_]?generation|exp[-_]?image|inpaint|upscale|controlnet|cosmos)(?:[-_/.:]|$)/i,
  // Narrow single-purpose non-vision: SQL, code-only, medical-only, roleplay, robotics, translate-text-only
  /(?:^|[-_/.:])(xiyansql|sql|coder|codellama|starcoder\d*|antangelmed|qwen[-_]?mt|mt[-_]?(?:turbo|flash|plus|lite)|translate|translation|robotics|computer[-_]?use|aqa|bison|gecko|unicorn|character|roleplay|stheno|lunaris|heretic|abliterated|uncensored|auto[-_]?review|[-_]review|deep[-_]?research|research[-_]?preview)(?:[-_/.:]|$)/i,
  // Legacy / Usang
  /(?:^|[-_/.])(gemini[-_]?1(?:\.0|\.5)?|gemini[-_]?pro[-_]?vision|gemini[-_]?2\.0[-_]?flash[-_]?exp|learnlm|llama[-_]?2|llama2|mixtral[-_]?8x7b|gemma[-_]?1|gemma[-_]?2|qwen1\.5|qwen[-_]?1(?:\b|-)|glm[-_]?3|glm[-_]?4[-_]?0520|gpt[-_]?3\.5|deepseek[-_]?v2)(?:[-_/.:]|$)/i,
  // Model terlalu kecil (< 2B) yang terlalu lemah untuk OCR JSON bounding box
  /(?:^|[-_/.])(?:0\.3|0\.5|0\.6|1|1\.5|1\.7)b(?:[-_/.:]|$)/i,
  // Meta wrapper "auto" / "free" / "router"
  /(?:^|\/)(?:auto|auto[-_]thinking|mimo[-_]auto|free|router)$/i
];

function toLowerArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.flatMap(toLowerArray);
  if (typeof value === 'string') {
    return value
      .split(/[\s,+->]+/)
      .map(s => s.trim().toLowerCase())
      .filter(Boolean);
  }
  return [];
}

/**
 * Klasifikasi dukungan Vision dari metadata API dulu, baru pola nama model.
 * Mengembalikan:
 *  - 'explicit_yes' : metadata API secara tegas menyatakan input gambar didukung
 *  - 'explicit_no'  : metadata API secara tegas menyatakan input hanya teks (tanpa gambar)
 *  - 'name_yes'     : API tidak memberi metadata modality, tapi nama model jelas keluarga VLM/multimodal
 *  - 'generational' : API tidak memberi metadata modality, model generasi baru yang mungkin native multimodal (hanya untuk provider tertentu seperti ModelScope)
 *  - 'no'           : bukan kandidat vision
 */
export function classifyVisionSupport(providerId, modelId, rawEntry = null, cfg = null) {
  if (rawEntry && typeof rawEntry === 'object') {
    const arch = rawEntry.architecture || {};
    const caps = rawEntry.capabilities || {};
    const mods = rawEntry.modalities || {};

    const explicitInputs = [
      ...toLowerArray(arch.input_modalities),
      ...toLowerArray(rawEntry.input_modalities),
      ...toLowerArray(mods.input),
      ...toLowerArray(caps.input),
      ...toLowerArray(rawEntry.supported_input_modalities)
    ];

    if (explicitInputs.length > 0) {
      return explicitInputs.some(m => m.includes('image') || m.includes('vision') || m.includes('multimodal'))
        ? 'explicit_yes'
        : 'explicit_no';
    }

    if (typeof arch.modality === 'string' && arch.modality.trim()) {
      const modLower = arch.modality.toLowerCase();
      if (/image|vision|multimodal/.test(modLower)) return 'explicit_yes';
      if (/text->text|text\s*to\s*text/.test(modLower)) return 'explicit_no';
    }

    if (rawEntry.vision === true || rawEntry.supports_vision === true || caps.vision === true) {
      return 'explicit_yes';
    }
    if (rawEntry.vision === false || rawEntry.supports_vision === false) {
      return 'explicit_no';
    }

    const tags = [
      ...toLowerArray(rawEntry.pipeline_tag),
      ...toLowerArray(rawEntry.pipelineTag),
      ...toLowerArray(rawEntry.task)
    ];
    if (tags.some(t => t.includes('image-text-to-text') || t.includes('visual-question') || t.includes('multimodal'))) {
      return 'explicit_yes';
    }
  }

  const id = String(modelId || '').toLowerCase();
  if (!id) return 'no';

  if (providerId === 'gemini') {
    if (/gemini-|gemma-[3-9]/.test(id)) return 'name_yes';
    return 'no';
  }
  if (providerId === 'glm-global' || providerId === 'glm-coding' || providerId === 'glm-cn') {
    if (/glm-\d+(?:\.\d+)?v|glm-5\.[3-9]-flash|glm-5\.[4-9]|glm-[6-9]|vision|multimodal/i.test(id)) return 'name_yes';
    return 'no';
  }
  if (providerId === 'alibaba') {
    if (/(?:^|[-_/.])(vl|omni|vision|qvq|ocr)(?:[-_/.:]|$)/.test(id) || /qwen(?:3\.[5-9]|[4-9])/.test(id)) {
      return 'name_yes';
    }
    return 'no';
  }
  if (providerId === 'modelscope') {
    if (/qwen(?:3\.[5-9]|[4-9])|minicpm-[vo]|minimax-[mh][3-9]/.test(id)) {
      return 'name_yes';
    }
  }
  if (providerId === 'groq') {
    if (/llama-4|vision|llava|vl\b|qwen(?:3\.[5-9]|[4-9])|gemma-[3-9]/.test(id)) return 'name_yes';
    return 'no';
  }
  if (providerId === 'sambanova') {
    if (/llama-4|llama-3\.2-\d+b-vision|vision|vl\b|qwen.*vl|qwen(?:3\.[5-9]|[4-9])|gemma-[3-9]|minimax-[mh][3-9]|kimi-k(?:2\.5|[3-9])|nemotron.*vl|multimodal/.test(id)) return 'name_yes';
    return 'no';
  }

  // Pola universal VLM / Native Multimodal resmi (termasuk model tanpa label "vision"/"vl")
  if (
    /(?:^|[-_/.])(vision|vl\d*|vlm|ocr|internvl[\w.]*|omni|multimodal|pixtral|llava|aya-vision|smolvlm|molmo|kosmos|neva|vila|phi-\d+-multimodal|gpt-4o|gpt-4\.1|gpt-[5-9]|claude|gemini|gemma-[3-9]|glm-\d+(?:\.\d+)?v|glm-5\.[3-9]-flashx?|glm-5\.[4-9]|glm-[6-9]|llama-4|llama-3\.2-(?:11b|90b)-vision|qwen(?:2(?:\.5)?|3)?-?vl|qwen(?:3\.[5-9]|[4-9])|qvq|nemotron-3(?:\.\d+)?-(?:bolt|super|nano-omni)|nemotron-parse|minimax-[mh][3-9]|mimo-v\d+|ernie-[\d.]+-vl|mistral-(?:small|medium|large)-[3-9]|minicpm-[vo]|deepseek-vl|deepseek-v4\.[1-9]|deepseek-v[5-9]|grok-[2-9]|particle-\d+)(?:[-_/.:]|$)/i.test(
      id
    )
  ) {
    return 'name_yes';
  }

  // Model generasi baru / tanpa metadata modality yang mungkin native multimodal (uji hanya di urutan akhir)
  if (
    cfg?.allowUnmarkedGenerationalVision &&
    /(?:qwen(?:3\.[5-9]|[4-9])|intern-s[1-9]|step-[3-9]|kimi-k(?:2\.5|[3-9])|minimax-[mh][3-9]|nex-n[2-9])/i.test(
      id
    )
  ) {
    return 'generational';
  }

  // Untuk provider tanpa metadata modality (mis. 9router prefix baru atau NVIDIA), izinkan kandidat chat tak dikenal diuji belakangan saat full scan
  if (providerId === 'nvidia' || providerId === '9router') {
    return 'unknown_chat';
  }

  return 'no';
}

export function detectVisionCapability(providerId, modelId, rawEntry = null) {
  const cls = classifyVisionSupport(providerId, modelId, rawEntry, getProviderConfig(providerId));
  return cls === 'explicit_yes' || cls === 'name_yes' || cls === 'generational';
}

export function detectFastTier(modelId) {
  const id = String(modelId || '').toLowerCase();
  return /(?:^|[-_/.])(flash|flashx|lite|turbo|instant|mini|fast|air|scout|nano|small|haiku)(?:[-_/.:]|$)/i.test(id);
}

export function detectReasoningCapability(modelId) {
  const id = String(modelId || '').toLowerCase();
  return /(?:^|[-_/.])(reasoning|thinking|qwq|qvq|r1|o1|o3|o4)(?:[-_/.:]|$)/i.test(id);
}

export function shouldExcludeModel(providerId, modelId, rawEntry = null) {
  const id = String(modelId || '').trim();
  if (!id || id.length < 2 || id.length > 140) return true;

  if (rawEntry && typeof rawEntry === 'object') {
    if (rawEntry.active === false) return true;
    if (typeof rawEntry.status === 'string' && /^(inactive|deprecated|disabled|archived)$/i.test(rawEntry.status)) {
      return true;
    }
    if (providerId === 'gemini' && Array.isArray(rawEntry.supportedGenerationMethods)) {
      if (!rawEntry.supportedGenerationMethods.includes('generateContent')) return true;
    }
    const outMod = rawEntry.architecture?.output_modalities || rawEntry.output_modalities;
    if (Array.isArray(outMod) && outMod.length > 0 && !outMod.some(m => String(m).toLowerCase().includes('text'))) {
      return true;
    }
    if (providerId === 'huggingface' && Array.isArray(rawEntry.providers)) {
      const liveProviders = rawEntry.providers.filter(
        p => !p || (p.status !== 'error' && p.status !== 'disabled')
      );
      if (liveProviders.length === 0) return true;
    }
    const ctx = Number(rawEntry.context_length || rawEntry.context_window || rawEntry.inputTokenLimit || 0);
    if (ctx > 0 && ctx < 4096) return true;
  }

  // Hanya kecualikan omni-realtime (audio/live streaming), BUKAN model omni teks+gambar (seperti nemotron-3-nano-omni & qwen3.8-omni-flash)
  if (/omni.*realtime|realtime.*omni/i.test(id)) return true;

  for (const pattern of EXCLUDE_PATTERNS) {
    if (pattern.test(id)) return true;
  }

  if (providerId === 'openrouter' && /:(?:batch|online|nitro|floor|exacto|extended)$/i.test(id)) {
    return true;
  }

  if (providerId === 'modelscope' && /^(?:qwen-ambassador|early-access)\//i.test(id)) {
    return true;
  }

  if (providerId === 'gemini') {
    if (/exp-image|native-audio|computer-use|robotics|deep-research|tts|gemma-2-/i.test(id)) {
      return true;
    }
  }

  return false;
}

function canonicalFamilyKey(modelId, providerId = '') {
  let key = String(modelId || '').toLowerCase().trim();
  const isFree = key.endsWith(':free');
  key = key.replace(/:free$/, '');
  if (providerId === 'alibaba') {
    key = key.replace(/^(?:zhipu|kimi|qwen|deepseek)\//i, '');
  }
  key = key.replace(/\[\d+[mk]\]$/i, '');
  key = key.replace(
    /-(?:20\d{2}-\d{2}-\d{2}|20\d{6}|\d{2}-20\d{2}|2[4-9](?:0[1-9]|1[0-2])|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|00\d)$/i,
    ''
  );
  key = key.replace(/-(?:latest|preview)$/i, '');
  return isFree ? `${key}:free` : key;
}

function extractDateRank(modelId) {
  const id = String(modelId || '');
  const m1 = id.match(/(20\d{2})-(\d{2})-(\d{2})/);
  if (m1) return Number(`${m1[1]}${m1[2]}${m1[3]}`);
  const m2 = id.match(/(20\d{2})(\d{2})(\d{2})/);
  if (m2) return Number(`${m2[1]}${m2[2]}${m2[3]}`);
  const m3 = id.match(/-(0[1-9]|1[0-2])-(20\d{2})/);
  if (m3) return Number(`${m3[2]}${m3[1]}01`);
  const m4 = id.match(/-(2[4-9])(0[1-9]|1[0-2])(?:$|[-_:])/);
  if (m4) return Number(`20${m4[1]}${m4[2]}01`);
  const m5 = id.match(/-(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?:$|[-_:])/);
  if (m5) return Number(`2026${m5[1]}${m5[2]}`);
  if (/-latest$/i.test(id)) return 20990101;
  if (!/\d{4}/.test(id)) return 20990102;
  return 0;
}

function hasDatedSuffix(modelId) {
  return /-(?:20\d{2}|2[4-9](?:0[1-9]|1[0-2])|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|00\d)(?:$|[-_:])/.test(
    String(modelId || '')
  );
}

function deduplicateModels(entries, providerId = '') {
  const byExactLower = new Map();
  for (const entry of entries) {
    const lower = entry.id.toLowerCase();
    const existing = byExactLower.get(lower);
    if (!existing || entry.qualityScore > existing.qualityScore) {
      byExactLower.set(lower, entry);
    }
  }

  const byFamily = new Map();
  for (const entry of byExactLower.values()) {
    const fam = canonicalFamilyKey(entry.id, providerId || entry.provider || '');
    const existing = byFamily.get(fam);
    if (!existing) {
      byFamily.set(fam, entry);
      continue;
    }
    const eDated = hasDatedSuffix(entry.id);
    const xDated = hasDatedSuffix(existing.id);
    const ePreview = /-preview(?::free)?$/i.test(entry.id);
    const xPreview = /-preview(?::free)?$/i.test(existing.id);
    const eBracket = /\[\d+[mk]\]/i.test(entry.id);
    const xBracket = /\[\d+[mk]\]/i.test(existing.id);

    let replace = false;
    if (xBracket && !eBracket) {
      replace = true;
    } else if (!eBracket && xDated && !eDated && !ePreview) {
      replace = true;
    } else if (!eBracket && !eDated && xPreview && !ePreview) {
      replace = true;
    } else if (eDated && xDated) {
      const dNew = extractDateRank(entry.id);
      const dOld = extractDateRank(existing.id);
      if (dNew > dOld || (dNew === dOld && entry.qualityScore > existing.qualityScore)) {
        replace = true;
      }
    } else if (eDated === xDated && ePreview === xPreview && entry.qualityScore > existing.qualityScore) {
      replace = true;
    }
    if (replace) byFamily.set(fam, entry);
  }

  return Array.from(byFamily.values());
}

// Skor prioritas AWAL untuk menentukan urutan gelombang probing (BUKAN urutan akhir;
// urutan akhir murni ascending berdasarkan kecepatan respon terukur `latencyMs`).
function computeProbePriorityScore(providerId, entry, rawEntry = null) {
  const id = entry.id.toLowerCase();
  let score = 50;

  // Prioritaskan kandidat yang 100% eksplisit Vision dibanding kandidat ambigu generasi baru / unknown_chat
  if (entry.visionSignal === 'explicit_yes') score += 28;
  else if (entry.visionSignal === 'name_yes') score += 22;
  else if (entry.visionSignal === 'generational') score += 6;
  else if (entry.visionSignal === 'unknown_chat') score -= 18;

  // Keluarga VLM kuat untuk OCR Manga/Komik (multilingual CJK + English + localization)
  if (/gemini-[3-9]/.test(id)) score += 30;
  else if (/gemini-2\.5/.test(id)) score += 26;
  else if (/gemini-/.test(id)) score += 18;

  if (/qwen(?:3\.[5-9]|[4-9])|qwen3-?vl|qwen2\.5-?vl/.test(id)) score += 28;
  else if (/qwen.*(?:vl|omni)/.test(id)) score += 22;

  if (/glm-\d+(?:\.\d+)?v/i.test(id)) score += 30;
  else if (/glm-[5-9]/i.test(id)) score += 16;
  if (/internvl/.test(id)) score += 24;
  if (/claude-(?:haiku|sonnet)-[3-9]/.test(id)) score += 24;
  if (/gpt-4o|gpt-4\.1|gpt-[5-9]/.test(id)) score += 24;
  if (/llama-4-(?:scout|maverick)/.test(id)) score += 24;
  if (/gemma-[3-9]/.test(id)) score += 18;
  if (/pixtral|ernie-.*-vl|mimo-v\d+-omni|aya-vision/.test(id)) score += 18;

  // Utamakan tier cepat agar wave awal cepat menemukan model < 7 detik
  if (detectFastTier(id)) score += 16;

  // Penalti kuat pada varian thinking-only di urutan probe awal agar model cepat non-thinking diuji dulu
  if (/(?:^|[-_/.])(thinking|qwq|qvq|r1)(?:[-_/.:]|$)/i.test(id)) score -= 20;
  else if (detectReasoningCapability(id)) score -= 10;
  if (/(?:opus|ultra|405b|671b)/i.test(id)) score -= 10;
  if (/(?:preview|exp|beta|alpha)/i.test(id)) score -= 3;

  // HF Router: utamakan provider live dengan TTFT cepat & uptime tinggi
  if (providerId === 'huggingface' && Array.isArray(rawEntry?.providers)) {
    const liveFast = rawEntry.providers.some(
      p =>
        p &&
        p.status === 'live' &&
        Number(p.first_token_latency_ms) > 0 &&
        Number(p.first_token_latency_ms) <= 1000 &&
        Number(p.uptime_last_day_percent || 100) >= 95
    );
    if (liveFast) score += 10;
  }

  // OpenRouter: bonus model gratis/hemat biaya
  if (providerId === 'openrouter' && entry.promptPricePerMillion !== null) {
    if (entry.promptPricePerMillion === 0) score += 10;
    else if (entry.promptPricePerMillion <= 2.5) score += 6;
    else if (entry.promptPricePerMillion > 12) score -= 8;
  }

  // 9Router: utamakan routed prefix langsung dibanding alias combo tanpa '/'
  if (providerId === '9router') {
    if (!entry.id.includes('/')) score -= 30;
    if (/-(?:medium|high)$/i.test(id)) score -= 4;
  }

  // ModelScope: utamakan namespace publik resmi Qwen/* ukuran standar cepat (hemat Magicubes & langsung lolos di Gelombang 1)
  if (providerId === 'modelscope') {
    if (/^qwen\//i.test(id)) score += 18;
    if (/(?:^|[-_/])(?:7b|9b|14b|27b|32b|35b)(?:[-_/.:]|$)/i.test(id)) score += 6;
    if (/(?:^|[-_/])(?:122b|241b|397b)(?:[-_/.:]|$)/i.test(id)) score -= 4;
  }

  return Math.round(score * 10) / 10;
}

export function prettifyModelName(modelId, rawName = '') {
  const cleanRaw = typeof rawName === 'string' ? rawName.trim() : '';
  if (
    cleanRaw &&
    cleanRaw.length >= 3 &&
    cleanRaw.length <= 54 &&
    cleanRaw.toLowerCase() !== String(modelId || '').toLowerCase() &&
    !cleanRaw.includes('/')
  ) {
    return cleanRaw.replace(/\s*\(free\)\s*$/i, '').trim();
  }
  const base = String(modelId || '')
    .replace(/:free$/i, '')
    .split('/')
    .pop();
  return base
    .replace(/[-_]+/g, ' ')
    .replace(/\b([a-z])/g, m => m.toUpperCase())
    .replace(/\bGpt\b/g, 'GPT')
    .replace(/\bGlm\b/g, 'GLM')
    .replace(/\bVl\b/g, 'VL')
    .replace(/\bVlm\b/g, 'VLM')
    .replace(/\bIt\b/g, 'IT')
    .replace(/\bAi\b/g, 'AI')
    .replace(/\bErnie\b/g, 'ERNIE')
    .trim();
}

export function formatModelLabel(modelEntry) {
  if (!modelEntry) return '';
  const base = modelEntry.displayName || prettifyModelName(modelEntry.id);
  const tags = [];
  if (modelEntry.verified && Number.isFinite(modelEntry.latencyMs) && modelEntry.latencyMs > 0) {
    const latText = formatLatencyDisplay(modelEntry.latencyMs);
    const speedTag = modelEntry.latencyMs <= PROBE_FAST_MS ? `⚡ ${latText}` : `✓ ${latText}`;
    tags.push(speedTag);
  } else if (modelEntry.verified) {
    tags.push('✓ Aktif');
  }
  tags.push('Vision');
  if (modelEntry.isFree && /:free$/i.test(modelEntry.id)) tags.push('Free');

  let prefix = '';
  if (modelEntry.provider === '9router' && modelEntry.id.includes('/')) {
    prefix = `[${modelEntry.id.split('/')[0].toUpperCase()}] `;
  }
  return `${prefix}${base} (${tags.join(' • ')})`;
}

// ==================== PARSE /MODELS PAYLOAD (STRICT VISION CANDIDATES) ====================

export function parseVisionModelsResponse(providerId, data, context = {}) {
  const cfg = getProviderConfig(providerId);
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      data = null;
    }
  }

  let rawList = [];
  if (providerId === 'gemini') {
    rawList = Array.isArray(data?.models) ? data.models : [];
  } else if (Array.isArray(data?.data)) {
    rawList = data.data;
  } else if (Array.isArray(data?.models)) {
    rawList = data.models;
  } else if (Array.isArray(data)) {
    rawList = data;
  }

  const totalRaw = rawList.length;
  const isOpenRouterFreeOnly = providerId === 'openrouter' && context.tier === 'free';
  const parsed = [];

  for (const item of rawList) {
    if (!item) continue;
    let id = '';
    let rawName = '';
    if (typeof item === 'string') {
      id = item.trim();
    } else if (typeof item === 'object') {
      if (providerId === 'gemini') {
        id = String(item.name || item.id || '').replace(/^models\//, '').trim();
        rawName = String(item.displayName || '');
      } else {
        id = String(item.id || item.name || item.model || '').trim();
        rawName = String(item.name || item.display_name || '');
      }
    }

    if (!id || shouldExcludeModel(providerId, id, item)) continue;

    // STRICT VISION FILTER: hanya izinkan kandidat yang berpotensi / eksplisit Vision
    const visionSignal = classifyVisionSupport(providerId, id, item, cfg);
    if (visionSignal === 'explicit_no' || visionSignal === 'no') {
      continue;
    }

    let promptPricePerMillion = null;
    let isFree = /:free$/i.test(id) || providerId === 'modelscope';
    if (providerId === 'openrouter' && item?.pricing) {
      const p = Number(item.pricing.prompt);
      const c = Number(item.pricing.completion);
      if (Number.isFinite(p) && Number.isFinite(c)) {
        promptPricePerMillion = p * 1_000_000;
        if (p === 0 && c === 0) isFree = true;
      }
    }

    if (isOpenRouterFreeOnly && !isFree) {
      continue;
    }

    const contextLength = Number(
      item?.context_length || item?.context_window || item?.inputTokenLimit || 0
    );

    const entry = {
      id,
      provider: providerId,
      displayName: prettifyModelName(id, rawName),
      contextLength: Number.isFinite(contextLength) ? contextLength : 0,
      supportsVision: true,
      vision: true,
      visionSignal,
      isFast: detectFastTier(id),
      isReasoning: detectReasoningCapability(id),
      isFree,
      promptPricePerMillion,
      verified: false,
      status: 'candidate',
      latencyMs: null,
      qualityScore: 0,
      resolvedChatUrl: null
    };
    entry.qualityScore = computeProbePriorityScore(providerId, entry, item);
    parsed.push(entry);
  }

  const deduped = deduplicateModels(parsed, providerId);
  deduped.sort((a, b) => b.qualityScore - a.qualityScore);

  return {
    totalRaw,
    totalEligible: deduped.length,
    candidates: deduped
  };
}

// ==================== ERROR CLASSIFICATION ====================

export function extractErrorText(resultData, status) {
  if (!resultData) return `HTTP ${status || 0}`;
  if (typeof resultData === 'string') return resultData.slice(0, 260);
  const err = resultData.error;
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const code = err.code ? ` (code: ${err.code})` : '';
    return `${err.message || err.msg || err.type || 'API error'}${code}`;
  }
  const baseMsg = String(resultData.message || resultData.msg || resultData.detail || `HTTP ${status || 0}`);
  return resultData.msgCode ? `${baseMsg} (msgCode: ${resultData.msgCode})` : baseMsg;
}

export function isBillingRestrictionError(message, statusCode) {
  const status = Number(statusCode || 0);
  const msg = String(message || '').toLowerCase();
  return (
    status === 402 ||
    /arrearage|overdue[-_ ]?payment|in good standing|insufficient balance|insufficient credit|insufficient quota.*billing|payment required|no credits|subscription plan does not|does not yet include access|plan does not support|resource package|code:\s*1113|code:\s*1309/i.test(
      msg
    )
  );
}

export function formatAuthErrorMessage(providerId, cleanKey, rawError) {
  const errText = String(rawError || 'Unauthorized');
  if (providerId === 'glm-global' || providerId === 'glm-coding') {
    if (/^sk-/i.test(cleanKey)) {
      return `API key berawalan 'sk-' bukan format Z.AI GLM. Z.AI memakai format ID.SECRET bertitik. (${errText})`;
    }
    return `API key GLM ditolak server Z.AI (${errText}). Pastikan format penuh ID.SECRET (49 karakter bertitik) dari dashboard z.ai.`;
  }
  if (providerId === 'modelscope') {
    return `Token ModelScope ditolak di server Global (.ai) & China (.cn) (${errText}). Pastikan Access Token dari menu My AccessToken masih aktif & akun sudah terverifikasi.`;
  }
  if (providerId === 'alibaba') {
    return `API key Alibaba Cloud ditolak (${errText}). Pastikan key dari Model Studio International (dashscope-intl).`;
  }
  return `API key ${providerId} tidak valid atau expired: ${errText}`;
}

export function classifyError(message, statusCode = 0) {
  const status = Number(statusCode || 0);
  const msg = String(message || '').toLowerCase();

  // 5xx adalah error server/upstream, BUKAN API key user yang salah
  if (status >= 500 && status <= 599) {
    if (
      /upstream.*401|upstream.*403|unauthorized|invalid api key|token expired|not found|does not exist|unsupported|not available|no endpoints|no providers/i.test(
        msg
      )
    ) {
      return 'dead';
    }
    return 'transient';
  }

  // 0. Model-specific 401/403 (mis. ModelScope upstream backend token expired A0211 / invalid_model) -> dead model, BUKAN API key user salah!
  if (
    /invalid_model|model_not_found|model.*not found|does not exist|does not have access to this model|has no provider supported|msgcode:\s*a0211/i.test(
      msg
    )
  ) {
    return 'dead';
  }

  // 1. Auth error
  if (
    status === 401 ||
    /api[_ ]?key not valid|invalid[_ ]?api[_ ]?key|api key required|token expired|unauthorized|authentication failed|incorrect api key|invalid token|invalid credentials/i.test(
      msg
    )
  ) {
    return 'auth';
  }

  // 2. Dead / tidak support vision / billing / timeout keras >= 30d
  if (
    isBillingRestrictionError(msg, status) ||
    status === 403 ||
    status === 404 ||
    status === 408 ||
    status === 410 ||
    /model.*not found|does not exist|unknown model|invalid model|decommissioned|deprecated|no longer available|not supported for generatecontent|is not supported|not a chat model|unsupported model|no endpoints found|no providers available|not enabled|permission denied|tidak mendukung gambar|gagal membaca gambar|bukan model vision|respon terlalu lambat|>= 30d|> 30 detik/i.test(
      msg
    )
  ) {
    return 'dead';
  }

  // 3. Rate limit
  if (
    status === 429 ||
    /429|rate[_ ]?limit|too many requests|quota exceeded|resource[_ ]?exhausted|requests per minute|tokens per minute|overloaded|temporarily rate-limited|capacity|high concurrency/i.test(
      msg
    )
  ) {
    return 'rate_limit';
  }

  // 4. HTTP 400 terkait modality / vision / image / model
  if (
    status === 400 &&
    /model|unsupported|invalid|modality|vision|image|multimodal|content type|does not support|not support/i.test(msg)
  ) {
    return 'dead';
  }

  return 'transient';
}

// ==================== HTTP HELPER WITH HARD TIMEOUT ====================

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 20000) {
  const fetchFn = getFetch();
  const externalSignal = options.signal || null;
  if (externalSignal?.aborted) {
    return { ok: false, status: 499, data: null, aborted: true, userAborted: true, error: 'Dibatalkan oleh pengguna' };
  }
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const { signal: _ignored, ...restOptions } = options;
    const response = await fetchFn(url, {
      cache: 'no-store',
      ...restOptions,
      signal: controller.signal
    });
    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return {
      ok: response.ok,
      status: response.status,
      data,
      error: response.ok ? null : extractErrorText(data, response.status)
    };
  } catch (err) {
    if (externalSignal?.aborted) {
      return { ok: false, status: 499, data: null, aborted: true, userAborted: true, error: 'Dibatalkan oleh pengguna' };
    }
    const isAbort = err?.name === 'AbortError' || /abort|timeout/i.test(err?.message || '');
    return {
      ok: false,
      status: isAbort ? 408 : 0,
      data: null,
      aborted: isAbort,
      error: isAbort ? `Timeout (${Math.round(timeoutMs / 1000)}d)` : (err?.message || 'Network error')
    };
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

// ==================== LIVE VISION IMAGE PROBE (< 30 DETIK) ====================

function extractProbeMeta(chatType, data) {
  if (!data || typeof data !== 'object') return { text: '', fromReasoning: false };
  if (chatType === 'gemini') {
    const parts = data?.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
      const visible = parts
        .filter(p => p && !p.thought && typeof p.text === 'string')
        .map(p => p.text)
        .join('')
        .trim();
      if (visible) return { text: visible, fromReasoning: false };
      const all = parts.map(p => p?.text || '').join('').trim();
      return { text: all, fromReasoning: Boolean(all) };
    }
    return { text: '', fromReasoning: false };
  }

  const choice = data?.choices?.[0] || {};
  const extractFromObj = (obj) => {
    if (!obj || typeof obj !== 'object') return null;
    if (typeof obj.content === 'string' && obj.content.trim()) {
      return { text: obj.content.trim(), fromReasoning: false };
    }
    if (Array.isArray(obj.content)) {
      const joined = obj.content.map(p => p?.text || '').join('').trim();
      if (joined) return { text: joined, fromReasoning: false };
    }
    if (typeof obj.reasoning_content === 'string' && obj.reasoning_content.trim()) {
      return { text: obj.reasoning_content.trim(), fromReasoning: true };
    }
    if (typeof obj.reasoning === 'string' && obj.reasoning.trim()) {
      return { text: obj.reasoning.trim(), fromReasoning: true };
    }
    return null;
  };
  return extractFromObj(choice.message) || extractFromObj(choice.delta) || { text: '', fromReasoning: false };
}

/**
 * Validasi ketat hasil Live Vision Probe terhadap gambar uji "MANGA 42".
 * Memastikan model benar-benar menerima gambar dan berhasil membaca teks di dalamnya.
 */
function computeProbeIoU(a, b) {
  const iy1 = Math.max(a[0], b[0]);
  const ix1 = Math.max(a[1], b[1]);
  const iy2 = Math.min(a[2], b[2]);
  const ix2 = Math.min(a[3], b[3]);
  if (iy2 <= iy1 || ix2 <= ix1) return 0;
  const inter = (iy2 - iy1) * (ix2 - ix1);
  const areaA = Math.max(1, (a[2] - a[0]) * (a[3] - a[1]));
  const areaB = Math.max(1, (b[2] - b[0]) * (b[3] - b[1]));
  return inter / (areaA + areaB - inter);
}

function normalizeProbeBox(rawBox) {
  if (!Array.isArray(rawBox) || rawBox.length < 4) return null;
  const nums = rawBox.slice(0, 4).map(v => Number.parseFloat(v));
  if (nums.some(v => !Number.isFinite(v))) return null;
  const maxVal = Math.max(...nums);
  const scale = maxVal <= 1.05 && maxVal > 0 ? 1000 : maxVal <= 100.5 ? 10 : 1;
  return nums.map(v => v * scale);
}

function extractCalibrationItems(rawText) {
  const cleaned = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<\/?think>/gi, '')
    .replace(/```json|```/gi, '')
    .trim();
  const candidates = [];
  const arrMatch = cleaned.match(/\[[\s\S]*\]/);
  if (arrMatch) candidates.push(arrMatch[0]);
  candidates.push(cleaned);
  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c);
      if (Array.isArray(parsed)) return parsed.filter(x => x && typeof x === 'object');
      if (parsed && typeof parsed === 'object') {
        const arr = parsed.items || parsed.bubbles || parsed.blocks || parsed.data;
        if (Array.isArray(arr)) return arr.filter(x => x && typeof x === 'object');
      }
    } catch {
      // try individual JSON objects
    }
  }
  const objs = [];
  const objRegex = /\{[^{}]*"box_2d"\s*:\s*\[[^\]]+\][^{}]*\}/g;
  let m;
  while ((m = objRegex.exec(cleaned)) !== null) {
    try {
      objs.push(JSON.parse(m[0]));
    } catch {
      // skip
    }
  }
  return objs;
}

export function validateVisionProbeOutput(text, fromReasoning = false) {
  const raw = String(text || '').trim();
  if (!raw) {
    return { ok: false, reason: 'Respon kosong dari model' };
  }

  if (
    /insufficient balance|insufficient credit|rate[_ ]?limit|too many requests|quota exceeded|model is loading|currently loading|service unavailable|unauthorized|invalid api key|access denied|payment required|model not found|cannot (?:see|view|process|read) (?:the )?image|don'?t have the ability to (?:see|view|process)|unable to (?:see|view|process) images?|do not support image/i.test(
      raw
    )
  ) {
    return { ok: false, reason: `Respon menolak gambar / error terselubung: ${raw.slice(0, 90)}` };
  }

  const effective = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<\/?think>/gi, '').trim() || raw;
  if (/^(?:safe|unsafe|benign|harmful|ok|yes|no)\b[.!]?$/i.test(effective)) {
    return { ok: false, reason: `Model tidak membaca gambar (${effective.slice(0, 40)})` };
  }

  const items = extractCalibrationItems(effective);
  const gtAlpha = [50, 580, 290, 950];
  const gtManga = [680, 50, 930, 440];
  let boxAlpha = null;
  let boxManga = null;

  for (const item of items) {
    const txt = String(item.text || item.original || item.translation || item.label || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const coords = normalizeProbeBox(item.box_2d || item.bbox_2d || item.box2d || item.bbox || item.box);
    if (!coords) continue;
    if (!boxAlpha && txt.includes('ALPHA') && txt.includes('12')) boxAlpha = coords;
    else if (!boxManga && txt.includes('MANGA') && txt.includes('42')) boxManga = coords;
  }

  if (!boxAlpha || !boxManga) {
    return {
      ok: false,
      reason: `Gagal kalibrasi 2-bubble JSON ("ALPHA 12" & "MANGA 42"): "${effective.slice(0, 80)}"`
    };
  }

  const iouYx = (computeProbeIoU(boxAlpha, gtAlpha) + computeProbeIoU(boxManga, gtManga)) / 2;
  const swapA = [boxAlpha[1], boxAlpha[0], boxAlpha[3], boxAlpha[2]];
  const swapM = [boxManga[1], boxManga[0], boxManga[3], boxManga[2]];
  const iouXy = (computeProbeIoU(swapA, gtAlpha) + computeProbeIoU(swapM, gtManga)) / 2;
  const bestIoU = Math.max(iouYx, iouXy);

  if (bestIoU < 0.65) {
    return {
      ok: false,
      reason: `Grounding box kurang presisi (IoU=${bestIoU.toFixed(2)} < 0.65)`
    };
  }

  const coordOrder = iouXy > iouYx + 0.15 ? 'xy' : 'yx';
  return {
    ok: true,
    answer: effective,
    coordOrder,
    groundingIoU: Math.round(bestIoU * 1000) / 1000
  };
}

function buildVisionProbeRequest(cfg, apiKey, modelEntry, opts = {}) {
  const targetUrl = opts.chatUrlOverride || cfg.chatUrl(apiKey, modelEntry.id);
  const noThinkStyle = opts.noThinkStyle !== undefined
    ? opts.noThinkStyle
    : resolveNoThinkStyle(cfg.id, modelEntry.id);

  if (cfg.chatType === 'gemini') {
    const generationConfig = {
      temperature: 0,
      maxOutputTokens: 512
    };
    applyGeminiThinkingConfig(generationConfig, noThinkStyle);
    return {
      url: targetUrl,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: PROBE_VISION_PROMPT },
              {
                inlineData: {
                  mimeType: 'image/png',
                  data: PROBE_VISION_IMAGE_BASE64
                }
              }
            ]
          }
        ],
        generationConfig
      })
    };
  }

  const body = {
    model: modelEntry.id,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: PROBE_VISION_PROMPT },
          {
            type: 'image_url',
            image_url: { url: PROBE_VISION_IMAGE_DATA_URL }
          }
        ]
      }
    ],
    stream: false,
    temperature: 0
  };

  if (opts.useMaxCompletionTokens) {
    body.max_completion_tokens = 512;
  } else {
    body.max_tokens = 512;
  }
  if (opts.disableThinking) {
    body.enable_thinking = false;
  } else {
    applyNoThinkStyleToOpenAiPayload(body, noThinkStyle);
  }

  return {
    url: targetUrl,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...cfg.headers(apiKey)
    },
    body: JSON.stringify(body)
  };
}

export async function probeSingleVisionModel(cfg, apiKey, modelEntry, timeoutMs = PROBE_SINGLE_TIMEOUT_MS, signal = null) {
  if (signal?.aborted) {
    return { status: 'user_aborted', latencyMs: 0, error: 'Dibatalkan oleh pengguna' };
  }
  const started = Date.now();
  const hardTimeout = Math.min(PROBE_HARD_MAX_MS, Math.max(5000, Number(timeoutMs) || PROBE_SINGLE_TIMEOUT_MS));
  const initialNoThinkStyle = resolveNoThinkStyle(cfg.id, modelEntry.id);

  let activeChatUrl = cfg.chatUrl(apiKey, modelEntry.id);
  let req = buildVisionProbeRequest(cfg, apiKey, modelEntry, {
    chatUrlOverride: activeChatUrl,
    noThinkStyle: initialNoThinkStyle
  });
  let resp = await fetchJsonWithTimeout(
    req.url,
    { method: req.method, headers: req.headers, body: req.body, signal },
    hardTimeout
  );
  if (resp.userAborted || signal?.aborted) {
    return { status: 'user_aborted', latencyMs: Date.now() - started, error: 'Dibatalkan oleh pengguna' };
  }
  let latencyMs = Date.now() - started;

  // Retry hingga 2x jika HTTP 400 parameter mismatch (thinkingConfig / reasoning / chat_template / thinking / enable_thinking / max_completion_tokens)
  let curNoThinkStyle = initialNoThinkStyle;
  let useMaxCompTokens = false;
  let retryAttempts = 0;
  while (!resp.ok && resp.status === 400 && retryAttempts < 2) {
    const remainingMs = hardTimeout - latencyMs;
    if (remainingMs <= 3000) break;
    const errText = resp.error || '';
    let nextOpts = null;
    if (cfg.chatType === 'gemini') {
      const nextStyle = nextFallbackNoThinkStyle(curNoThinkStyle, errText);
      if (nextStyle !== null) {
        curNoThinkStyle = nextStyle;
        nextOpts = { noThinkStyle: curNoThinkStyle, chatUrlOverride: activeChatUrl };
      }
    } else {
      if (!useMaxCompTokens && /max_completion_tokens|unsupported.*max_tokens/i.test(errText)) {
        useMaxCompTokens = true;
        nextOpts = { useMaxCompletionTokens: true, noThinkStyle: curNoThinkStyle, chatUrlOverride: activeChatUrl };
      } else {
        const nextStyle = nextFallbackNoThinkStyle(curNoThinkStyle, errText);
        if (nextStyle !== null) {
          curNoThinkStyle = nextStyle;
          nextOpts = { useMaxCompletionTokens: useMaxCompTokens, noThinkStyle: curNoThinkStyle, chatUrlOverride: activeChatUrl };
        } else if (curNoThinkStyle !== 'enable_thinking_false' && /enable_thinking/i.test(errText)) {
          curNoThinkStyle = 'enable_thinking_false';
          nextOpts = { useMaxCompletionTokens: useMaxCompTokens, noThinkStyle: curNoThinkStyle, chatUrlOverride: activeChatUrl };
        }
      }
    }
    if (!nextOpts) break;
    retryAttempts++;
    const retryStarted = Date.now();
    req = buildVisionProbeRequest(cfg, apiKey, modelEntry, nextOpts);
    resp = await fetchJsonWithTimeout(
      req.url,
      { method: req.method, headers: req.headers, body: req.body, signal },
      Math.min(hardTimeout, remainingMs)
    );
    if (resp.userAborted || signal?.aborted) {
      return { status: 'user_aborted', latencyMs: Date.now() - started, error: 'Dibatalkan oleh pengguna' };
    }
    latencyMs = Date.now() - retryStarted;
  }

  // Khusus GLM Global: bila endpoint standard ditolak billing/plan (402/1113/1309/404), coba endpoint Coding Plan!
  if (!resp.ok && typeof cfg.fallbackChatUrl === 'function') {
    const errText = resp.error || '';
    const isPlanFallbackCandidate =
      isBillingRestrictionError(errText, resp.status) || resp.status === 404;
    const remainingMs = hardTimeout - latencyMs;
    if (isPlanFallbackCandidate && remainingMs > 3000) {
      const altUrl = cfg.fallbackChatUrl(apiKey, modelEntry.id);
      if (altUrl && altUrl !== activeChatUrl) {
        const retryStarted = Date.now();
        req = buildVisionProbeRequest(cfg, apiKey, modelEntry, {
          chatUrlOverride: altUrl,
          noThinkStyle: initialNoThinkStyle
        });
        const altResp = await fetchJsonWithTimeout(
          req.url,
          { method: req.method, headers: req.headers, body: req.body, signal },
          Math.min(hardTimeout, remainingMs)
        );
        if (altResp.userAborted || signal?.aborted) {
          return { status: 'user_aborted', latencyMs: Date.now() - started, error: 'Dibatalkan oleh pengguna' };
        }
        if (altResp.ok) {
          resp = altResp;
          activeChatUrl = altUrl;
          latencyMs = Date.now() - retryStarted;
        }
      }
    }
  }

  // BATAS KERAS KECEPATAN PROBE: wajib < hardTimeout (14d untuk probe 2-bubble)
  if (resp.aborted || latencyMs >= hardTimeout) {
    return {
      status: 'too_slow',
      errorClass: 'slow',
      error: `Respon terlalu lambat (${formatLatencyDisplay(latencyMs)} >= ${Math.round(hardTimeout / 1000)}d)`,
      latencyMs
    };
  }

  if (resp.ok) {
    const meta = extractProbeMeta(cfg.chatType, resp.data);
    const check = validateVisionProbeOutput(meta.text, meta.fromReasoning);
    if (check.ok) {
      return {
        status: 'verified',
        latencyMs,
        speedTier: classifySpeedTier(latencyMs),
        resolvedChatUrl: activeChatUrl,
        coordOrder: check.coordOrder || 'yx',
        groundingIoU: check.groundingIoU || 0.75
      };
    }
    return {
      status: 'bad_output',
      errorClass: 'dead',
      error: check.reason,
      latencyMs
    };
  }

  const errText = resp.error || `HTTP ${resp.status || 0}`;
  const billingBlocked = isBillingRestrictionError(errText, resp.status);
  const errorClass = classifyError(errText, resp.status);

  if (errorClass === 'auth') return { status: 'auth_failed', errorClass, error: errText, latencyMs };
  if (errorClass === 'dead') return { status: 'dead', errorClass, billingBlocked, error: errText, latencyMs };
  if (errorClass === 'rate_limit') return { status: 'rate_limited', errorClass, error: errText, latencyMs };
  return { status: 'error', errorClass, billingBlocked, error: errText, latencyMs };
}

// ==================== POOL & WAVE QUEUE ====================

async function runPool(items, concurrency, worker, options = {}) {
  const results = new Array(items.length);
  const abortOnAuthFail = options.abortOnAuthFail !== false;
  const externalSignal = options.signal || null;
  let cursor = 0;
  let aborted = false;

  async function runner() {
    while (!aborted && !externalSignal?.aborted) {
      const idx = cursor++;
      if (idx >= items.length) break;
      const res = await worker(items[idx], idx);
      results[idx] = res;
      if (abortOnAuthFail && res && res.status === 'auth_failed') {
        aborted = true;
      }
    }
  }

  const count = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: count }, () => runner()));
  return results;
}

function getUpstreamPrefix(modelId) {
  const id = String(modelId || '').trim();
  const slashIdx = id.indexOf('/');
  return slashIdx > 0 ? id.slice(0, slashIdx).toLowerCase() : '_combo';
}

function getDiversityBucket(entry) {
  const id = String(entry?.id || '').toLowerCase();
  const base = id.split('/').pop() || id;
  if (/gemini/.test(base)) {
    if (/lite/.test(base)) return 'gemini-lite';
    if (/pro/.test(base)) return 'gemini-pro';
    return 'gemini-flash';
  }
  if (/qwen/.test(base)) {
    if (/omni/.test(base)) return 'qwen-omni';
    if (/vl/.test(base)) return 'qwen-vl';
    if (/flash|turbo/.test(base)) return 'qwen-flash';
    return 'qwen-main';
  }
  if (/internvl|intern-s/.test(base)) return 'internvl';
  if (/glm/.test(base)) return /flash|air/.test(base) ? 'glm-fast' : 'glm-v';
  if (/claude/.test(base)) return /haiku/.test(base) ? 'claude-haiku' : 'claude-sonnet';
  if (/gpt/.test(base)) return /mini|nano/.test(base) ? 'gpt-mini' : 'gpt-main';
  if (/llama/.test(base)) return /scout/.test(base) ? 'llama-scout' : 'llama-maverick';
  if (/gemma/.test(base)) return 'gemma';
  if (/ernie/.test(base)) return 'ernie';
  if (/pixtral|mistral/.test(base)) return 'mistral';
  if (/step-/.test(base)) return 'step';
  return base.split(/[-_.:]/)[0] || 'other';
}

function interleaveByDiversityBucket(candidates) {
  const bucketOrder = [];
  const buckets = new Map();
  for (const c of candidates) {
    const key = getDiversityBucket(c);
    if (!buckets.has(key)) {
      buckets.set(key, []);
      bucketOrder.push(key);
    }
    buckets.get(key).push(c);
  }
  const queue = [];
  let added = true;
  while (added) {
    added = false;
    for (const key of bucketOrder) {
      const list = buckets.get(key);
      if (list && list.length > 0) {
        queue.push(list.shift());
        added = true;
      }
    }
  }
  return queue;
}

function buildWaveQueue(candidates, providerId = '') {
  if (!Array.isArray(candidates) || candidates.length <= 2) {
    return [...(candidates || [])];
  }

  if (String(providerId || '').toLowerCase() === '9router') {
    const prefixOrder = [];
    const byPrefix = new Map();
    for (const c of candidates) {
      const prefix = getUpstreamPrefix(c.id);
      if (!byPrefix.has(prefix)) {
        byPrefix.set(prefix, []);
        prefixOrder.push(prefix);
      }
      byPrefix.get(prefix).push(c);
    }
    const directPrefixes = prefixOrder.filter(p => p !== '_combo');
    const orderedPrefixes = byPrefix.has('_combo') ? [...directPrefixes, '_combo'] : directPrefixes;
    for (const prefix of directPrefixes) {
      const list = byPrefix.get(prefix);
      const pStrong = list.filter(c => c.visionSignal === 'explicit_yes' || c.visionSignal === 'name_yes');
      const pGen = list.filter(c => c.visionSignal === 'generational');
      const pUnk = list.filter(c => c.visionSignal === 'unknown_chat');
      byPrefix.set(prefix, [
        ...interleaveByDiversityBucket(pStrong),
        ...interleaveByDiversityBucket(pGen),
        ...pUnk
      ]);
    }
    const queue = [];
    let added = true;
    while (added) {
      added = false;
      for (const prefix of orderedPrefixes) {
        const list = byPrefix.get(prefix);
        if (list && list.length > 0) {
          queue.push(list.shift());
          added = true;
        }
      }
    }
    return queue;
  }

  // Untuk ModelScope: prioritaskan namespace resmi Qwen/* paling depan agar Gelombang 1 langsung lulus & hemat Magicubes
  if (String(providerId || '').toLowerCase() === 'modelscope') {
    const qwenOfficial = candidates.filter(c => /^qwen\//i.test(c.id));
    const others = candidates.filter(c => !/^qwen\//i.test(c.id));
    const otherStrong = others.filter(c => c.visionSignal !== 'generational');
    const otherGen = others.filter(c => c.visionSignal === 'generational');
    return [...qwenOfficial, ...interleaveByDiversityBucket(otherStrong), ...interleaveByDiversityBucket(otherGen)];
  }

  // Untuk provider lain dengan sinyal campuran: uji dulu yang explicit/name_yes, baru generational, lalu unknown_chat
  const strong = candidates.filter(c => c.visionSignal === 'explicit_yes' || c.visionSignal === 'name_yes');
  const gen = candidates.filter(c => c.visionSignal === 'generational');
  const unk = candidates.filter(c => c.visionSignal === 'unknown_chat');
  return [...interleaveByDiversityBucket(strong), ...interleaveByDiversityBucket(gen), ...interleaveByDiversityBucket(unk)];
}

// ==================== HEALTH STORE & LATENCY SORTING ====================

async function getHealthBucket(providerId, apiKey) {
  const all = await storageGet(STORAGE_KEYS.VISION_MODEL_HEALTH, {});
  const key = `${providerId}:${getKeyFingerprint(apiKey)}`;
  const bucket = all[key] && typeof all[key] === 'object'
    ? all[key]
    : { dead: {}, cooldowns: {}, stats: {} };
  if (!bucket.dead) bucket.dead = {};
  if (!bucket.cooldowns) bucket.cooldowns = {};
  if (!bucket.stats) bucket.stats = {};
  return { all, key, bucket };
}

function pruneHealthBucket(bucket) {
  const now = Date.now();
  let changed = false;
  for (const [m, info] of Object.entries(bucket.dead || {})) {
    if (!info || now > (info.until || 0)) {
      delete bucket.dead[m];
      changed = true;
    }
  }
  for (const [m, info] of Object.entries(bucket.cooldowns || {})) {
    if (!info || now > (info.until || 0)) {
      delete bucket.cooldowns[m];
      changed = true;
    }
  }
  return changed;
}

export async function clearProviderHealth(providerId, apiKey) {
  const all = await storageGet(STORAGE_KEYS.VISION_MODEL_HEALTH, {});
  const key = `${providerId}:${getKeyFingerprint(apiKey)}`;
  if (all[key]) {
    delete all[key];
    await storageSet(STORAGE_KEYS.VISION_MODEL_HEALTH, all);
  }
}

export async function clearProviderCache(providerId = null) {
  if (!providerId) {
    await storageSet(STORAGE_KEYS.VISION_MODELS_CACHE, {});
    await storageSet(STORAGE_KEYS.VISION_MODEL_HEALTH, {});
    return;
  }
  const pid = String(providerId).toLowerCase();
  const cache = await storageGet(STORAGE_KEYS.VISION_MODELS_CACHE, {});
  if (cache[pid]) {
    delete cache[pid];
    await storageSet(STORAGE_KEYS.VISION_MODELS_CACHE, cache);
  }
  const health = await storageGet(STORAGE_KEYS.VISION_MODEL_HEALTH, {});
  let changed = false;
  for (const k of Object.keys(health)) {
    if (k.startsWith(`${pid}:`)) {
      delete health[k];
      changed = true;
    }
  }
  if (changed) {
    await storageSet(STORAGE_KEYS.VISION_MODEL_HEALTH, health);
  }
}

const MICRO_EDGE_VLM_RE = /(?:^|[-_/.:])(?:e?[234]b|2\.5b|3\.8b|4b-it|nano-4b)(?:[-_/.:]|$)/i;

function computeEffectiveScore(model, rawLat) {
  const lat = Number.isFinite(rawLat) && rawLat > 0 ? rawLat : PROBE_HARD_MAX_MS;
  const iou = Number.isFinite(model?.groundingIoU) && model.groundingIoU > 0.1 ? model.groundingIoU : 0.75;
  const modelId = String(model?.id || model?.model || '');
  // Model mikro <= 4B (mis. nemotron-3.5-bolt-e4b, gemma-3-4b) rawan berhenti dini pada halaman manga padat 6+ bubble;
  // tetap disimpan sebagai cadangan darurat di tier bawah (+100_000ms) agar semua model penuh yang sehat
  // (120B/Flash/GPT/Gemini) selalu diprioritaskan lebih dulu sebelum fallback ke model mikro.
  const microTierOffset = MICRO_EDGE_VLM_RE.test(modelId) ? 100000 : 0;
  return microTierOffset + lat / (iou * iou);
}

export function sortModelsByLatencyAsc(models, statsMap = null) {
  if (!Array.isArray(models) || models.length <= 1) return models;
  return models.sort((a, b) => {
    const rawLatA = statsMap?.[a.id]?.latencyMs || a.latencyMs;
    const rawLatB = statsMap?.[b.id]?.latencyMs || b.latencyMs;
    const scoreA = computeEffectiveScore(a, rawLatA);
    const scoreB = computeEffectiveScore(b, rawLatB);
    if (scoreA !== scoreB) return scoreA - scoreB;
    return (b.qualityScore || 0) - (a.qualityScore || 0);
  });
}

export async function reportModelSuccess(providerId, apiKey, modelId, latencyMs = null) {
  if (!providerId || !modelId) return;
  const pid = String(providerId).toLowerCase();
  const { all, key, bucket } = await getHealthBucket(pid, apiKey);
  delete bucket.dead[modelId];
  delete bucket.cooldowns[modelId];

  const prev = bucket.stats[modelId] || { ok: 0, fail: 0, latencyMs: null };
  const nextLatency =
    Number.isFinite(latencyMs) && latencyMs > 0
      ? prev.latencyMs
        ? Math.round(prev.latencyMs * 0.65 + latencyMs * 0.35)
        : Math.round(latencyMs)
      : prev.latencyMs;

  bucket.stats[modelId] = {
    ok: (prev.ok || 0) + 1,
    fail: 0,
    latencyMs: nextLatency,
    lastOkAt: Date.now()
  };
  all[key] = bucket;
  await storageSet(STORAGE_KEYS.VISION_MODEL_HEALTH, all);

  // Perbarui cache & urutkan ulang tercepat paling atas
  const cache = await storageGet(STORAGE_KEYS.VISION_MODELS_CACHE, {});
  const entry = cache[pid];
  if (entry && entry.keyFp === getKeyFingerprint(apiKey) && Array.isArray(entry.models)) {
    const target = entry.models.find(m => m.id === modelId);
    if (target) {
      target.verified = true;
      target.status = 'verified';
      if (nextLatency) {
        target.latencyMs = nextLatency;
        target.speedTier = classifySpeedTier(nextLatency);
      }
      sortModelsByLatencyAsc(entry.models, bucket.stats);
      await storageSet(STORAGE_KEYS.VISION_MODELS_CACHE, cache);
    }
  }
}

export async function reportModelFailure(providerId, apiKey, modelId, errorOrMessage, statusCode = 0) {
  const pid = String(providerId || '').toLowerCase();
  const message =
    typeof errorOrMessage === 'string'
      ? errorOrMessage
      : errorOrMessage?.message || String(errorOrMessage || '');
  const status = Number(statusCode || errorOrMessage?.status || 0);
  let kind = classifyError(message, status);

  if (kind === 'auth' && PROVIDER_CONFIGS[pid]?.multiUpstream) {
    const existingCached = await getCachedEntry(pid, apiKey);
    if (pid === '9router' || (existingCached?.models?.length || 0) > 1) {
      kind = 'dead';
    }
  }

  if (!pid || !modelId || kind === 'auth') {
    return kind;
  }

  const { all, key, bucket } = await getHealthBucket(pid, apiKey);
  const now = Date.now();
  const prev = bucket.stats[modelId] || { ok: 0, fail: 0, latencyMs: null };
  const failCount = (prev.fail || 0) + 1;

  if (kind === 'dead') {
    bucket.dead[modelId] = {
      until: now + DEAD_TTL_MS,
      reason: message.slice(0, 140),
      at: now
    };
    delete bucket.cooldowns[modelId];

    // Singkirkan model mati dari daftar cache aktif
    const cache = await storageGet(STORAGE_KEYS.VISION_MODELS_CACHE, {});
    const entry = cache[pid];
    if (entry && entry.keyFp === getKeyFingerprint(apiKey) && Array.isArray(entry.models)) {
      entry.models = entry.models.filter(m => m.id !== modelId);
      await storageSet(STORAGE_KEYS.VISION_MODELS_CACHE, cache);
    }
  } else if (kind === 'rate_limit') {
    const duration = Math.min(RATE_LIMIT_MAX_COOLDOWN_MS, RATE_LIMIT_COOLDOWN_MS * Math.min(3, failCount));
    bucket.cooldowns[modelId] = {
      until: now + duration,
      kind: 'rate_limit',
      reason: message.slice(0, 140)
    };
  } else {
    bucket.cooldowns[modelId] = {
      until: now + TRANSIENT_COOLDOWN_MS,
      kind: 'transient',
      reason: message.slice(0, 140)
    };
  }

  bucket.stats[modelId] = { ...prev, fail: failCount, lastFailAt: now };
  all[key] = bucket;
  await storageSet(STORAGE_KEYS.VISION_MODEL_HEALTH, all);
  return kind;
}

// ==================== DISCOVERY CORE ====================

async function fetchOpenRouterTier(cfg, apiKey) {
  if (!cfg.authCheckUrl) return { tier: 'standard', authOk: true };
  const resp = await fetchJsonWithTimeout(
    cfg.authCheckUrl(),
    { method: 'GET', headers: cfg.headers(apiKey) },
    10000
  );
  if (!resp.ok) {
    if (resp.status === 401 || resp.status === 403) {
      return { tier: 'free', authOk: false, error: resp.error || 'Unauthorized' };
    }
    return { tier: 'free', authOk: true };
  }
  const info = resp.data?.data || resp.data || {};
  const isFreeTier =
    info.is_free_tier === true ||
    (typeof info.limit_remaining === 'number' && info.limit_remaining <= 0 && info.limit !== null);
  return {
    tier: isFreeTier ? 'free' : 'paid',
    authOk: true,
    limitRemaining: info.limit_remaining ?? null
  };
}

export function buildSummaryText(entry) {
  if (!entry || !Array.isArray(entry.models)) return 'Belum terdeteksi';
  const total = entry.models.length;
  const fastest = entry.models
    .map(m => m.latencyMs)
    .filter(ms => Number.isFinite(ms) && ms > 0)
    .sort((a, b) => a - b)[0];

  const parts = [
    entry.strictVerified
      ? `${total} model Vision aktif (<30d)`
      : `${total} kandidat Vision`
  ];
  if (fastest) parts.push(`tercepat ${formatLatencyDisplay(fastest)}`);

  const billingCount = Number(entry.rejectedStats?.billing || 0);
  if (billingCount > 0 && entry.totalRejected > 0) {
    const otherRej = Math.max(0, entry.totalRejected - billingCount);
    parts.push(
      otherRej > 0
        ? `${billingCount} dibatasi saldo/paket, ${otherRej} disaring`
        : `${billingCount} dibatasi saldo/paket`
    );
  } else if (entry.totalRejected > 0) {
    parts.push(`${entry.totalRejected} disaring (non-vision/lambat/mati)`);
  }
  if (entry.provider === 'openrouter' && entry.tier) {
    parts.push(entry.tier === 'free' ? 'Free Tier' : 'Paid Tier');
  }
  if (entry.regionLabel) {
    parts.push(entry.regionLabel);
  }
  return parts.join(' • ');
}

export async function getCachedEntry(providerId, apiKey) {
  const pid = String(providerId || '').toLowerCase();
  const cache = await storageGet(STORAGE_KEYS.VISION_MODELS_CACHE, {});
  const entry = cache[pid];
  if (!entry || !Array.isArray(entry.models) || entry.calibrationVersion !== CALIBRATION_VERSION) return null;
  const fp = getKeyFingerprint(apiKey);
  if (fp && entry.keyFp && entry.keyFp !== fp) return null;

  const { bucket } = await getHealthBucket(pid, apiKey);
  pruneHealthBucket(bucket);

  const liveModels = entry.models
    .filter(m => !bucket.dead?.[m.id] && !shouldExcludeModel(pid, m.id, null))
    .map(m => {
      const latestLat = bucket.stats?.[m.id]?.latencyMs;
      return Number.isFinite(latestLat) && latestLat > 0
        ? { ...m, latencyMs: latestLat, speedTier: classifySpeedTier(latestLat) }
        : m;
    });

  sortModelsByLatencyAsc(liveModels, bucket.stats);

  return {
    ...entry,
    models: liveModels,
    stale: Date.now() - (entry.fetchedAt || 0) > CACHE_TTL_MS
  };
}

export async function discoverModels(providerId, apiKey, options = {}) {
  const pid = String(providerId || '').toLowerCase();
  const cfg = getProviderConfig(pid);
  if (!cfg) {
    return { ok: false, error: `Provider tidak dikenal: ${providerId}`, models: [] };
  }

  const cleanKey = sanitizeApiKey(apiKey);
  if (!cleanKey) {
    return { ok: false, error: 'API key belum diisi.', models: [] };
  }

  const keyFp = getKeyFingerprint(cleanKey);
  const force = Boolean(options.force);
  const shouldProbe = options.probe !== false;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;

  if (!force) {
    const cached = await getCachedEntry(pid, cleanKey);
    if (cached && !cached.stale && cached.models.length > 0 && (!shouldProbe || cached.probed)) {
      return {
        ok: true,
        fromCache: true,
        models: cached.models,
        verifiedCount: cached.models.length,
        totalRaw: cached.totalRaw || cached.models.length,
        totalEligible: cached.totalEligible || cached.models.length,
        tier: cached.tier || 'standard',
        fetchedAt: cached.fetchedAt,
        summary: buildSummaryText(cached)
      };
    }
  }

  const inflightKey = `${pid}:${keyFp}:${shouldProbe ? 'probe' : 'list'}`;
  if (inflightDiscoveries.has(inflightKey)) {
    return inflightDiscoveries.get(inflightKey);
  }

  const task = (async () => {
    try {
      if (force) await clearProviderHealth(pid, cleanKey);

      const regionList = Array.isArray(cfg.regions) && cfg.regions.length > 0
        ? cfg.regions
        : [{ name: null, label: null, modelsUrl: cfg.modelsUrl, extraModelsUrl: cfg.extraModelsUrl, chatUrl: cfg.chatUrl }];

      let lastFailureResult = null;
      let anyRegionAuthenticated = false;

      for (let regionIdx = 0; regionIdx < regionList.length; regionIdx++) {
        const activeRegion = regionList[regionIdx];
        const hasNextRegion = regionIdx < regionList.length - 1;
        const effectiveCfg = activeRegion.name
          ? {
              ...cfg,
              modelsUrl: activeRegion.modelsUrl,
              extraModelsUrl: activeRegion.extraModelsUrl,
              chatUrl: activeRegion.chatUrl,
              // Saat dalam loop multi-region, jangan campur fallbackChatUrl lintas region di dalam 1 probe
              // karena daftar /models antar region berbeda — kita beralih region secara penuh di loop ini!
              fallbackChatUrl: undefined,
              fallbackModelsUrl: undefined
            }
          : cfg;

        const regionSuffix = activeRegion.label ? ` (${activeRegion.label})` : '';
        onProgress?.(`Mengambil daftar model Vision dari ${cfg.label}${regionSuffix}...`);

        const modelsReqPromise = fetchJsonWithTimeout(
          effectiveCfg.modelsUrl(cleanKey),
          { method: 'GET', headers: effectiveCfg.headers(cleanKey) },
          18000
        );
        const extraModelsReqPromise =
          typeof effectiveCfg.extraModelsUrl === 'function'
            ? fetchJsonWithTimeout(
                effectiveCfg.extraModelsUrl(cleanKey),
                { method: 'GET', headers: effectiveCfg.headers(cleanKey) },
                15000
              )
            : Promise.resolve(null);
        const tierPromise = pid === 'openrouter'
          ? fetchOpenRouterTier(effectiveCfg, cleanKey)
          : Promise.resolve({ tier: 'standard', authOk: true });

        let [modelsRes, extraModelsRes, tierInfo] = await Promise.all([
          modelsReqPromise,
          extraModelsReqPromise,
          tierPromise
        ]);

        if (!tierInfo.authOk) {
          lastFailureResult = {
            ok: false,
            authFailed: true,
            error: `API key ${cfg.label} ditolak: ${tierInfo.error || 'Unauthorized'}`,
            models: []
          };
          if (hasNextRegion) continue;
          return lastFailureResult;
        }

        // Jika extraModelsUrl mengembalikan daftar model live tambahan (mis. Z.AI Coding Plan + PaaS /models),
        // gabungkan unik agar seluruh model Vision yang dimiliki akun Z.AI ikut terdeteksi secara dinamis.
        if (extraModelsRes && extraModelsRes.ok) {
          if (!modelsRes.ok && classifyError(modelsRes.error, modelsRes.status) !== 'auth') {
            modelsRes = extraModelsRes;
          } else if (modelsRes.ok) {
            const listA = Array.isArray(modelsRes.data?.data)
              ? modelsRes.data.data
              : Array.isArray(modelsRes.data)
                ? modelsRes.data
                : [];
            const listB = Array.isArray(extraModelsRes.data?.data)
              ? extraModelsRes.data.data
              : Array.isArray(extraModelsRes.data)
                ? extraModelsRes.data
                : [];
            if (listB.length > 0) {
              modelsRes = { ...modelsRes, data: { data: [...listA, ...listB] } };
            }
          }
        }

        // Fallback /models URL bila primary gagal (non-auth)
        if (!modelsRes.ok && typeof effectiveCfg.fallbackModelsUrl === 'function') {
          const isAuth = classifyError(modelsRes.error, modelsRes.status) === 'auth';
          if (!isAuth) {
            const altRes = await fetchJsonWithTimeout(
              effectiveCfg.fallbackModelsUrl(cleanKey),
              { method: 'GET', headers: effectiveCfg.headers(cleanKey) },
              15000
            );
            if (altRes.ok) modelsRes = altRes;
          }
        }

        if (!modelsRes.ok) {
          const errClass = classifyError(modelsRes.error, modelsRes.status);
          lastFailureResult = {
            ok: false,
            authFailed: errClass === 'auth',
            error:
              errClass === 'auth'
                ? formatAuthErrorMessage(pid, cleanKey, modelsRes.error)
                : `Gagal mengambil daftar model (${modelsRes.error})`,
            models: []
          };
          if (hasNextRegion) {
            onProgress?.(`${cfg.label}${regionSuffix} tidak tersedia, mencoba server berikutnya...`);
            continue;
          }
          return lastFailureResult;
        }

        let parsed = parseVisionModelsResponse(pid, modelsRes.data, { tier: tierInfo.tier });

        if (pid === 'openrouter' && tierInfo.tier === 'free' && parsed.candidates.length === 0) {
          parsed = parseVisionModelsResponse(pid, modelsRes.data, { tier: 'paid' });
        }

        if (parsed.candidates.length === 0) {
          lastFailureResult = {
            ok: false,
            error: `Tidak ditemukan kandidat model Vision (baca gambar) di ${cfg.label}${regionSuffix} untuk API key ini.`,
            models: []
          };
          if (hasNextRegion) continue;
          return lastFailureResult;
        }

        let finalModels = parsed.candidates.slice(0, effectiveCfg.maxModels);
        let verifiedCount = 0;
        const rejectedStats = {
          dead: 0,
          billing: 0,
          rateLimited: 0,
          tooSlow: 0,
          inaccurate: 0,
          error: 0
        };
        let sampleError = '';

        let regionAuthRejected = false;

        if (shouldProbe) {
          // Saat user klik "Deteksi Model" (force=true), lakukan scan lebih lengkap agar SELURUH model pembaca gambar
          // (termasuk native multimodal tanpa label vision) ditemukan & disimpan, kecuali ModelScope tetap hemat Magicubes.
          const isManualFullScan = force && pid !== 'modelscope';
          const filteredForMode = isManualFullScan
            ? parsed.candidates
            : parsed.candidates.filter(c => c.visionSignal !== 'unknown_chat');
          const queue = buildWaveQueue(filteredForMode.length > 0 ? filteredForMode : parsed.candidates, pid);
          const defaultTarget = isManualFullScan
            ? (effectiveCfg.fullTargetVerified || Math.max(12, effectiveCfg.targetVerified || 10))
            : (effectiveCfg.targetVerified || 6);
          const defaultMaxProbe = isManualFullScan
            ? (effectiveCfg.fullMaxProbeTotal || Math.max(18, effectiveCfg.maxProbeTotal || 14))
            : (effectiveCfg.maxProbeTotal || 14);
          const targetVerified = Math.min(options.targetVerified || defaultTarget, queue.length);
          const waveSize = Math.max(2, options.waveSize || effectiveCfg.waveSize || 4);
          const maxProbeTotal = Math.min(options.maxProbeTotal || defaultMaxProbe, queue.length);

          const usePrefixBreaker = Boolean(effectiveCfg.prefixCircuitBreaker);
          const prefixStats = new Map();
          const isPrefixTripped = (prefix) => {
            if (!usePrefixBreaker) return false;
            const st = prefixStats.get(prefix);
            if (!st) return false;
            if (prefix === '_combo') return st.ok === 0 && st.fail >= 3;
            // Prefix yang semua request-nya kena auth/billing/rate-limit (mis. glm/) langsung dihentikan cepat
            if (st.ok === 0 && st.hardFail >= 3) return true;
            // Untuk gagal per-model biasa (404/bad_output), beri ruang lebih lebar saat manual full-scan
            // agar prefix seperti gemini/ (3 model beta mati + 2 model aktif) tidak putus terlalu dini
            const softLimit = isManualFullScan ? 6 : 3;
            return (st.ok === 0 && st.fail >= softLimit) || (st.ok > 0 && st.hardFail >= 6 && st.hardFail >= st.ok * 4);
          };

          const verifiedList = [];
          let cursor = 0;
          let waveNum = 0;
          let totalProbed = 0;

          while (
            verifiedList.length < targetVerified &&
            cursor < queue.length &&
            totalProbed < maxProbeTotal
          ) {
            // Early-stop cepat hanya saat prewarm otomatis (force=false) atau ModelScope (hemat Magicubes).
            // Saat user klik manual "Deteksi Model" (force=true), pindai sampai seluruh model aktif di antrean terdeteksi!
            const fastCount = verifiedList.filter(m => m.latencyMs <= PROBE_FAST_MS).length;
            if (pid === 'modelscope' && fastCount >= 1) break;
            if (!isManualFullScan && fastCount >= 3) break;
            const remainingBudget = maxProbeTotal - totalProbed;
            const targetBatch = Math.min(waveSize, remainingBudget);
            const waveBatch = [];
            while (waveBatch.length < targetBatch && cursor < queue.length) {
              const candidate = queue[cursor++];
              if (isPrefixTripped(getUpstreamPrefix(candidate.id))) continue;
              waveBatch.push(candidate);
            }
            if (waveBatch.length === 0) break;

            waveNum++;
            totalProbed += waveBatch.length;

            onProgress?.(
              `Gelombang ${waveNum}${regionSuffix}: uji baca gambar & kecepatan ${waveBatch.length} model (<30d)... (${verifiedList.length}/${targetVerified} aktif)`
            );

            const probeResults = await runPool(
              waveBatch,
              options.probeConcurrency || effectiveCfg.probeConcurrency,
              async entry => {
                if (options.signal?.aborted) {
                  return { status: 'user_aborted' };
                }
                const prefix = getUpstreamPrefix(entry.id);
                if (isPrefixTripped(prefix)) {
                  return { status: 'skipped_circuit' };
                }
                const res = await probeSingleVisionModel(effectiveCfg, cleanKey, entry, PROBE_SINGLE_TIMEOUT_MS, options.signal);
                if (usePrefixBreaker && res) {
                  const st = prefixStats.get(prefix) || { ok: 0, fail: 0, hardFail: 0 };
                  if (res.status === 'verified') {
                    st.ok++;
                  } else if (entry.visionSignal !== 'unknown_chat') {
                    // Jangan biarkan kandidat eksplorasi unknown_chat memutus prefix aktif (mis. oc/)
                    st.fail++;
                    if (res.status === 'auth_failed' || res.billingBlocked || res.status === 'rate_limited') {
                      st.hardFail++;
                    }
                  }
                  prefixStats.set(prefix, st);
                }
                return res;
              },
              { abortOnAuthFail: !effectiveCfg.multiUpstream, signal: options.signal }
            );
            if (options.signal?.aborted) {
              return { ok: false, aborted: true, error: 'Dibatalkan oleh pengguna', models: [] };
            }

            const waveVerified = probeResults.filter(r => r && r.status === 'verified').length;
            const waveNonAuth = probeResults.filter(r => r && r.status !== 'auth_failed' && r.status !== 'skipped_circuit').length;
            const firstAuthFail = probeResults.find(r => r && r.status === 'auth_failed');
            if (waveNonAuth > 0) {
              anyRegionAuthenticated = true;
            }

            if (firstAuthFail) {
              const shouldAbortAuth = effectiveCfg.multiUpstream
                ? !effectiveCfg.preAuthOnList && verifiedList.length === 0 && waveVerified === 0 && waveNonAuth === 0
                : verifiedList.length === 0 && waveVerified === 0 && waveNonAuth === 0;
              if (shouldAbortAuth) {
                if (!anyRegionAuthenticated || !lastFailureResult) {
                  lastFailureResult = {
                    ok: false,
                    authFailed: true,
                    error: formatAuthErrorMessage(pid, cleanKey, firstAuthFail.error),
                    models: []
                  };
                }
                regionAuthRejected = true;
                break;
              }
            }

            for (let i = 0; i < waveBatch.length; i++) {
              const entry = { ...waveBatch[i] };
              const res = probeResults[i];
              if (!res || res.status === 'skipped_circuit') continue;

              if (res.status === 'verified') {
                entry.verified = true;
                entry.status = 'verified';
                entry.latencyMs = res.latencyMs;
                entry.speedTier = res.speedTier || classifySpeedTier(res.latencyMs);
                entry.resolvedChatUrl = res.resolvedChatUrl || effectiveCfg.chatUrl(cleanKey, entry.id);
                entry.coordOrder = res.coordOrder || 'yx';
                entry.groundingIoU = res.groundingIoU || 0.75;
                if (activeRegion.name) entry.region = activeRegion.name;
                verifiedList.push(entry);
                await reportModelSuccess(pid, cleanKey, entry.id, res.latencyMs);
              } else if (res.status === 'dead' || res.status === 'auth_failed') {
                rejectedStats.dead++;
                if (res.billingBlocked) rejectedStats.billing++;
                if (!sampleError && res.error) sampleError = `${entry.id}: ${res.error}`;
                await reportModelFailure(
                  pid,
                  cleanKey,
                  entry.id,
                  res.error || 'Model tidak tersedia / tidak support gambar',
                  res.billingBlocked ? 402 : 404
                );
              } else if (res.status === 'bad_output') {
                rejectedStats.inaccurate++;
                if (!sampleError && res.error) sampleError = `${entry.id}: ${res.error}`;
                await reportModelFailure(pid, cleanKey, entry.id, res.error || 'Gagal membaca gambar uji', 400);
              } else if (res.status === 'too_slow') {
                rejectedStats.tooSlow++;
                if (!sampleError && res.error) sampleError = `${entry.id}: ${res.error}`;
                await reportModelFailure(pid, cleanKey, entry.id, res.error || 'Respon >= 30 detik', 408);
              } else if (res.status === 'rate_limited') {
                rejectedStats.rateLimited++;
                if (!sampleError && res.error) sampleError = `${entry.id}: ${res.error}`;
                await reportModelFailure(pid, cleanKey, entry.id, res.error || 'Rate limit (429)', 429);
              } else {
                rejectedStats.error++;
                if (!sampleError && res.error) sampleError = `${entry.id}: ${res.error}`;
              }
            }
          }

          if (regionAuthRejected) {
            if (hasNextRegion) {
              const nextLabel = regionList[regionIdx + 1]?.label || 'server cadangan';
              onProgress?.(`Token bukan akun ${cfg.label}${regionSuffix}, beralih otomatis ke ${nextLabel}...`);
              continue;
            }
            return lastFailureResult;
          }

          // STRICT VERIFIED VISION ONLY + URUTKAN BERDASARKAN KECEPATAN RESPON (TERCEPAT PALING ATAS, < 30 DETIK)
          sortModelsByLatencyAsc(verifiedList);
          finalModels = verifiedList.slice(0, effectiveCfg.maxModels);
          verifiedCount = finalModels.length;

          if (finalModels.length === 0) {
            const detailNote = sampleError ? ` Detail: ${sampleError.slice(0, 140)}` : '';
            let reasonMsg = `Tidak ada model Vision yang lulus uji baca gambar & kecepatan (< 30 detik) untuk ${cfg.label}${regionSuffix}.${detailNote}`;
            if (rejectedStats.billing > 0) {
              reasonMsg = `${cfg.label}${regionSuffix}: Semua model Vision yang diuji ditolak saldo/paket/kuota akun.${detailNote}`;
            } else if (rejectedStats.rateLimited > 0 && rejectedStats.dead === 0) {
              reasonMsg = `${cfg.label}${regionSuffix}: Semua model Vision yang diuji sedang kena rate-limit (429).${detailNote}`;
            } else if (rejectedStats.tooSlow > 0 && rejectedStats.dead === 0 && rejectedStats.rateLimited === 0) {
              reasonMsg = `${cfg.label}${regionSuffix}: Semua model Vision yang diuji responnya terlalu lambat (>= 30 detik / timeout).${detailNote}`;
            } else if (rejectedStats.inaccurate > 0 && rejectedStats.dead === 0) {
              reasonMsg = `${cfg.label}${regionSuffix}: Model yang diuji gagal membaca teks dari gambar uji.${detailNote}`;
            }
            lastFailureResult = {
              ok: false,
              error: reasonMsg,
              rejectedStats,
              models: []
            };
            if (hasNextRegion) {
              await clearProviderHealth(pid, cleanKey);
              const nextLabel = regionList[regionIdx + 1]?.label || 'server cadangan';
              onProgress?.(`${cfg.label}${regionSuffix} tidak menemukan model Vision aktif, mencoba ${nextLabel}...`);
              continue;
            }
            return lastFailureResult;
          }
        }

        const now = Date.now();
        const totalRejected =
          rejectedStats.dead +
          rejectedStats.rateLimited +
          rejectedStats.tooSlow +
          rejectedStats.inaccurate +
          rejectedStats.error;

        const cacheEntry = {
          provider: pid,
          keyFp,
          tier: tierInfo.tier,
          region: activeRegion.name || null,
          regionLabel: activeRegion.label || null,
          fetchedAt: now,
          calibrationVersion: CALIBRATION_VERSION,
          probed: shouldProbe,
          strictVerified: shouldProbe,
          totalRaw: parsed.totalRaw,
          totalEligible: parsed.totalEligible,
          verifiedCount,
          deadCount: rejectedStats.dead,
          rejectedStats,
          totalRejected,
          models: finalModels
        };

        const cache = await storageGet(STORAGE_KEYS.VISION_MODELS_CACHE, {});
        cache[pid] = cacheEntry;
        await storageSet(STORAGE_KEYS.VISION_MODELS_CACHE, cache);

        return {
          ok: true,
          fromCache: false,
          models: finalModels,
          verifiedCount,
          deadCount: rejectedStats.dead,
          rejectedStats,
          totalRejected,
          totalRaw: parsed.totalRaw,
          totalEligible: parsed.totalEligible,
          tier: tierInfo.tier,
          region: activeRegion.name || null,
          regionLabel: activeRegion.label || null,
          fetchedAt: now,
          summary: buildSummaryText(cacheEntry)
        };
      }

      return lastFailureResult || { ok: false, error: `Gagal mendeteksi model Vision untuk ${cfg.label}.`, models: [] };
    } finally {
      inflightDiscoveries.delete(inflightKey);
    }
  })();

  inflightDiscoveries.set(inflightKey, task);
  return task;
}

export async function ensureModels(providerId, apiKey, options = {}) {
  if (options.signal?.aborted) {
    const abortErr = new Error('Terjemahan dihentikan oleh pengguna.');
    abortErr.name = 'UserAbortError';
    abortErr.isUserAbort = true;
    throw abortErr;
  }
  const pid = String(providerId || '').toLowerCase();
  const cached = await getCachedEntry(pid, apiKey);

  if (cached && cached.models.length > 0 && cached.probed) {
    if (cached.stale && !options.noBackgroundRefresh) {
      void discoverModels(pid, apiKey, { force: false, probe: true }).catch(() => {});
    }
    return {
      ok: true,
      fromCache: true,
      models: cached.models,
      tier: cached.tier,
      fetchedAt: cached.fetchedAt,
      summary: buildSummaryText(cached)
    };
  }

  return discoverModels(pid, apiKey, {
    force: false,
    probe: options.probe !== false,
    targetVerified: options.targetVerified,
    maxProbeTotal: options.maxProbeTotal,
    onProgress: options.onProgress,
    signal: options.signal
  });
}

// ==================== CANDIDATE ORDERING & ROUND-ROBIN ====================

async function nextRoundRobinIndex(cursorKey, length) {
  if (length <= 1) return 0;
  const cursors = await storageGet(STORAGE_KEYS.VISION_RR_CURSORS, {});
  const cur = Number.isInteger(cursors[cursorKey]) ? cursors[cursorKey] : 0;
  const idx = ((cur % length) + length) % length;
  cursors[cursorKey] = (idx + 1) % length;
  await storageSet(STORAGE_KEYS.VISION_RR_CURSORS, cursors);
  return idx;
}

export async function getOrderedCandidates(providerId, apiKey, options = {}) {
  const pid = String(providerId || '').toLowerCase();
  const mode = String(options.mode || 'auto').toLowerCase();
  const isRoundRobin = mode === 'auto_round_robin' || mode === 'round_robin';

  const cached = await getCachedEntry(pid, apiKey);
  const models = cached?.models || [];
  if (models.length === 0) return [];

  const { all, key, bucket } = await getHealthBucket(pid, apiKey);
  if (pruneHealthBucket(bucket)) {
    all[key] = bucket;
    await storageSet(STORAGE_KEYS.VISION_MODEL_HEALTH, all);
  }

  const now = Date.now();
  const pool = models.filter(m => !bucket.dead?.[m.id]);
  if (pool.length === 0) return [];

  const healthy = [];
  const cooling = [];
  for (const m of pool) {
    const cd = bucket.cooldowns?.[m.id];
    if (cd && now < cd.until) {
      cooling.push({ model: m, until: cd.until });
    } else {
      healthy.push(m);
    }
  }

  const getLatency = (m) => {
    const lat = bucket.stats?.[m.id]?.latencyMs || m.latencyMs;
    return Number.isFinite(lat) && lat > 0 ? lat : PROBE_HARD_MAX_MS;
  };

  // Urutkan berdasarkan effectiveScore = (latencyMs * microPenalty) / (groundingIoU^2)
  // Khusus Round-Robin: putar hanya pada model penuh (non-mikro) secara deterministik agar fluktuasi
  // latensi EMA tidak mengacak rotasi & model mikro (<=4B) tidak menurunkan akurasi (tetap jadi fallback ekor).
  let ordered = [];
  const toEntry = (m) => ({
    id: m.id,
    latencyMs: getLatency(m),
    resolvedChatUrl: m.resolvedChatUrl || null,
    coordOrder: m.coordOrder || 'yx',
    groundingIoU: m.groundingIoU || 0.75
  });

  if (isRoundRobin && healthy.length > 1) {
    const fullModels = healthy
      .filter(m => !MICRO_EDGE_VLM_RE.test(String(m.id || '')))
      .sort((a, b) => String(a.id || '').localeCompare(String(b.id || '')));
    const microModels = healthy
      .filter(m => MICRO_EDGE_VLM_RE.test(String(m.id || '')))
      .sort((a, b) => String(a.id || '').localeCompare(String(b.id || '')));
    const ring = fullModels.length > 0 ? fullModels : microModels;
    const tail = fullModels.length > 0 ? microModels : [];
    let rotated = ring.map(toEntry);
    if (rotated.length > 1) {
      const shift = await nextRoundRobinIndex(`${pid}:vision`, rotated.length);
      if (shift > 0) {
        rotated = [...rotated.slice(shift), ...rotated.slice(0, shift)];
      }
    }
    ordered = [...rotated, ...tail.map(toEntry)];
  } else {
    healthy.sort((a, b) => {
      const scoreA = computeEffectiveScore(a, getLatency(a));
      const scoreB = computeEffectiveScore(b, getLatency(b));
      if (scoreA !== scoreB) return scoreA - scoreB;
      return (b.qualityScore || 0) - (a.qualityScore || 0);
    });
    ordered = healthy.map(toEntry);
  }
  cooling.sort((a, b) => a.until - b.until);

  if (cooling.length > 0) {
    ordered = [
      ...ordered,
      ...cooling.map(c => ({
        id: c.model.id,
        latencyMs: getLatency(c.model),
        resolvedChatUrl: c.model.resolvedChatUrl || null,
        coordOrder: c.model.coordOrder || 'yx',
        groundingIoU: c.model.groundingIoU || 0.75
      }))
    ];
  }

  return ordered;
}

export async function resolveCandidateModels(providerId, apiKey, options = {}) {
  if (options.signal?.aborted) {
    const abortErr = new Error('Terjemahan dihentikan oleh pengguna.');
    abortErr.name = 'UserAbortError';
    abortErr.isUserAbort = true;
    throw abortErr;
  }
  const pid = String(providerId || '').toLowerCase();
  const res = await ensureModels(pid, apiKey, {
    probe: options.probe !== false,
    targetVerified: options.targetVerified,
    maxProbeTotal: options.maxProbeTotal,
    onProgress: options.onProgress,
    signal: options.signal
  });
  if (options.signal?.aborted) {
    const abortErr = new Error('Terjemahan dihentikan oleh pengguna.');
    abortErr.name = 'UserAbortError';
    abortErr.isUserAbort = true;
    throw abortErr;
  }

  if (!res.ok && (!res.models || res.models.length === 0)) {
    throw new Error(
      res.error || `Gagal mendeteksi model Vision aktif untuk ${pid}. Cek API key Anda di Pengaturan.`
    );
  }

  const candidates = await getOrderedCandidates(pid, apiKey, options);
  if (candidates.length === 0) {
    throw new Error(
      `Tidak ada model Vision aktif yang lulus uji (<30d) untuk ${pid}. Klik "Deteksi Model" di Pengaturan.`
    );
  }
  return candidates;
}

export async function getDropdownOptions(providerId, apiKey) {
  const pid = String(providerId || '').toLowerCase();
  if (pid === AUTO_ALL_PROVIDER_ID) {
    return [
      { value: 'auto', label: 'Auto (Tercepat & Fallback Lintas Provider)' },
      { value: 'auto_round_robin', label: 'Auto Round-Robin (Putar Provider & Model Cepat)' }
    ];
  }

  const baseOptions = [
    { value: 'auto', label: 'Auto (Tercepat & Fallback)' },
    { value: 'auto_round_robin', label: 'Auto Round-Robin (Putar Model Cepat)' }
  ];

  const cached = await getCachedEntry(pid, apiKey);
  if (!cached || !Array.isArray(cached.models) || cached.models.length === 0) {
    return baseOptions;
  }

  return [
    ...baseOptions,
    ...cached.models.map(m => ({
      value: m.id,
      label: formatModelLabel(m),
      meta: m
    }))
  ];
}

// ==================== MULTI-PROVIDER AUTO ENGINE (AUTO_ALL) ====================

export function normalizeConfiguredProviders(apiKeysMap = {}, providerLabels = {}) {
  if (!apiKeysMap || typeof apiKeysMap !== 'object') return [];
  const valid = [];
  for (const [providerId, rawKey] of Object.entries(apiKeysMap)) {
    const pid = String(providerId || '').toLowerCase();
    const cleanKey = sanitizeApiKey(rawKey);
    if (!pid || !cleanKey || !isRegisteredProvider(pid)) continue;
    valid.push({
      provider: pid,
      label: providerLabels[pid] || PROVIDER_CONFIGS[pid]?.label || pid.toUpperCase(),
      apiKey: cleanKey
    });
  }
  return valid;
}

export async function getConnectedProviderSummaries(apiKeysMap = {}, providerLabels = {}) {
  const valid = normalizeConfiguredProviders(apiKeysMap, providerLabels);
  const summaries = await Promise.all(
    valid.map(async (item) => {
      const cached = await getCachedEntry(item.provider, item.apiKey);
      const models = Array.isArray(cached?.models) ? cached.models : [];
      const latencies = models
        .map(m => m.latencyMs)
        .filter(ms => Number.isFinite(ms) && ms > 0)
        .sort((a, b) => a - b);

      return {
        provider: item.provider,
        label: item.label,
        hasCache: Boolean(cached && models.length > 0 && cached.probed),
        stale: Boolean(cached?.stale),
        verifiedCount: models.filter(m => m.verified).length,
        totalModels: models.length,
        fastestMs: latencies[0] || null,
        summary: cached && models.length > 0 ? buildSummaryText(cached) : 'Belum diverifikasi'
      };
    })
  );

  summaries.sort((a, b) => (a.fastestMs || PROBE_HARD_MAX_MS) - (b.fastestMs || PROBE_HARD_MAX_MS));
  return summaries;
}

export async function discoverAllConfiguredProviders(apiKeysMap = {}, options = {}) {
  const valid = normalizeConfiguredProviders(apiKeysMap, options.providerLabels);
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;

  if (valid.length === 0) {
    return {
      ok: false,
      error: 'Belum ada provider yang memiliki API key. Isi minimal 1 API key provider terlebih dahulu.',
      activeProviders: [],
      failedProviders: [],
      totalModels: 0,
      fastestMs: null
    };
  }

  const activeProviders = [];
  const failedProviders = [];
  let completed = 0;

  await runPool(valid, 4, async (item) => {
    try {
      onProgress?.(`Memeriksa ${item.label} (${completed + 1}/${valid.length})...`);
      const res = await discoverModels(item.provider, item.apiKey, {
        force: Boolean(options.force),
        probe: options.probe !== false,
        onProgress: msg => onProgress?.(`[${item.label}] ${msg}`)
      });
      completed++;
      if (res && res.ok && Array.isArray(res.models) && res.models.length > 0) {
        const latencies = res.models
          .map(m => m.latencyMs)
          .filter(ms => Number.isFinite(ms) && ms > 0)
          .sort((a, b) => a - b);
        activeProviders.push({
          provider: item.provider,
          label: item.label,
          models: res.models,
          verifiedCount: res.models.length,
          fastestMs: latencies[0] || null,
          summary: res.summary || buildSummaryText(res)
        });
      } else {
        failedProviders.push({
          provider: item.provider,
          label: item.label,
          error: res?.error || 'Gagal mendeteksi model Vision aktif.',
          authFailed: Boolean(res?.authFailed)
        });
      }
    } catch (err) {
      completed++;
      failedProviders.push({
        provider: item.provider,
        label: item.label,
        error: err?.message || 'Gagal menghubungi provider.',
        authFailed: false
      });
    }
  }, { abortOnAuthFail: false });

  activeProviders.sort((a, b) => (a.fastestMs || PROBE_HARD_MAX_MS) - (b.fastestMs || PROBE_HARD_MAX_MS));

  const totalModels = activeProviders.reduce((sum, p) => sum + p.models.length, 0);
  const fastestMs =
    activeProviders
      .map(p => p.fastestMs)
      .filter(ms => Number.isFinite(ms) && ms > 0)
      .sort((a, b) => a - b)[0] || null;

  const summaryParts = [
    `${activeProviders.length}/${valid.length} provider aktif`,
    `${totalModels} model Vision (<30d)`
  ];
  if (fastestMs) summaryParts.push(`tercepat ${formatLatencyDisplay(fastestMs)}`);

  return {
    ok: activeProviders.length > 0,
    activeProviders,
    failedProviders,
    totalModels,
    fastestMs,
    summary: summaryParts.join(' • '),
    error:
      activeProviders.length === 0
        ? `Semua provider gagal terverifikasi (${failedProviders.map(f => f.label).join(', ')}): ${failedProviders[0]?.error || 'cek API key & kuota.'}`
        : null
  };
}

export async function resolveMultiProviderCandidates(apiKeysMap = {}, options = {}) {
  if (options.signal?.aborted) {
    const abortErr = new Error('Terjemahan dihentikan oleh pengguna.');
    abortErr.name = 'UserAbortError';
    abortErr.isUserAbort = true;
    throw abortErr;
  }
  const valid = normalizeConfiguredProviders(apiKeysMap, options.providerLabels);
  if (valid.length === 0) {
    throw new Error('Belum ada provider aktif yang memiliki API key. Aktifkan minimal 1 provider di Pengaturan.');
  }

  const mode = String(options.mode || 'auto').toLowerCase();
  const isRoundRobin = mode === 'auto_round_robin' || mode === 'round_robin';
  const shouldProbe = options.probe !== false;

  // Fast-First Cache: jika sudah ada >= 1 provider aktif tercache, langsung pakai (0ms tunggu!)
  // dan panaskan sisa provider yang belum tercache di background.
  const cachedItems = [];
  const uncachedItems = [];
  for (const item of valid) {
    const c = await getCachedEntry(item.provider, item.apiKey);
    if (c && Array.isArray(c.models) && c.models.length > 0 && c.probed) {
      cachedItems.push(item);
    } else {
      uncachedItems.push(item);
    }
  }

  if (cachedItems.length > 0) {
    if (uncachedItems.length > 0) {
      for (const u of uncachedItems) {
        void ensureModels(u.provider, u.apiKey, { probe: shouldProbe }).catch(() => {});
      }
    }
  } else {
    // Cold-start: jalankan paralel dan lanjut begitu 2 provider cepat lolos (atau 1 lolos + 2.5d grace)
    await new Promise(resolve => {
      let finished = 0;
      let okCount = 0;
      let resolved = false;
      let graceTimer = null;
      const done = () => {
        if (resolved) return;
        resolved = true;
        if (graceTimer) clearTimeout(graceTimer);
        resolve();
      };
      if (options.signal) {
        options.signal.addEventListener('abort', done, { once: true });
      }
      for (const item of valid) {
        ensureModels(item.provider, item.apiKey, { probe: shouldProbe, signal: options.signal })
          .then(res => {
            if (res && res.ok && Array.isArray(res.models) && res.models.length > 0) {
              okCount++;
              if (okCount >= 2) {
                done();
              } else if (okCount === 1 && !graceTimer) {
                graceTimer = setTimeout(done, 2500);
              }
            }
          })
          .catch(() => {})
          .finally(() => {
            finished++;
            if (finished >= valid.length) done();
          });
      }
    });
  }
  if (options.signal?.aborted) {
    const abortErr = new Error('Terjemahan dihentikan oleh pengguna.');
    abortErr.name = 'UserAbortError';
    abortErr.isUserAbort = true;
    throw abortErr;
  }

  const now = Date.now();
  const pool = [];

  for (const item of valid) {
    const cached = await getCachedEntry(item.provider, item.apiKey);
    const models = cached?.models || [];
    if (models.length === 0) continue;

    const { all, key, bucket } = await getHealthBucket(item.provider, item.apiKey);
    if (pruneHealthBucket(bucket)) {
      all[key] = bucket;
      await storageSet(STORAGE_KEYS.VISION_MODEL_HEALTH, all);
    }

    for (const m of models) {
      if (bucket.dead?.[m.id]) continue;
      const lat = bucket.stats?.[m.id]?.latencyMs || m.latencyMs;
      const latencyMs = Number.isFinite(lat) && lat > 0 ? lat : PROBE_HARD_MAX_MS;
      const cd = bucket.cooldowns?.[m.id];
      const coolingUntil = cd && now < cd.until ? cd.until : 0;

      pool.push({
        provider: item.provider,
        apiKey: item.apiKey,
        model: m.id,
        latencyMs,
        qualityScore: m.qualityScore || 0,
        resolvedChatUrl: m.resolvedChatUrl || null,
        coordOrder: m.coordOrder || 'yx',
        groundingIoU: m.groundingIoU || 0.75,
        coolingUntil
      });
    }
  }

  const healthy = pool.filter(c => !c.coolingUntil);
  const cooling = pool.filter(c => c.coolingUntil > 0).sort((a, b) => a.coolingUntil - b.coolingUntil);

  const sortBySpeed = (a, b) => {
    const scoreA = computeEffectiveScore(a, a.latencyMs);
    const scoreB = computeEffectiveScore(b, b.latencyMs);
    if (scoreA !== scoreB) return scoreA - scoreB;
    return b.qualityScore - a.qualityScore;
  };

  let ordered = [];
  if (isRoundRobin && healthy.length > 1) {
    // Urutan cincin Round-Robin deterministik lintas provider:
    // putar merata hanya pada model penuh (non-mikro) bila tersedia agar akurasi tidak turun,
    // sementara model mikro (<=4B) tetap di ekor sebagai cadangan darurat.
    const fullPool = healthy.filter(c => !MICRO_EDGE_VLM_RE.test(String(c.model || '')));
    const microPool = healthy
      .filter(c => MICRO_EDGE_VLM_RE.test(String(c.model || '')))
      .sort((a, b) => {
        const pCmp = String(a.provider || '').localeCompare(String(b.provider || ''));
        return pCmp !== 0 ? pCmp : String(a.model || '').localeCompare(String(b.model || ''));
      });
    const ringSource = fullPool.length > 0 ? fullPool : microPool;
    const tailMicro = fullPool.length > 0 ? microPool : [];

    const byProvider = new Map();
    for (const c of ringSource) {
      if (!byProvider.has(c.provider)) byProvider.set(c.provider, []);
      byProvider.get(c.provider).push(c);
    }
    const providerKeys = Array.from(byProvider.keys()).sort((a, b) => a.localeCompare(b));
    const groups = providerKeys.map(pk => {
      const g = byProvider.get(pk);
      g.sort((a, b) => String(a.model || '').localeCompare(String(b.model || '')));
      return g;
    });

    // Interleave lintas provider agar setiap klik bergantian merata ke seluruh provider aktif
    const interleaved = [];
    let added = true;
    while (added) {
      added = false;
      for (const g of groups) {
        if (g.length > 0) {
          interleaved.push(g.shift());
          added = true;
        }
      }
    }

    let rotated = interleaved;
    if (interleaved.length > 1) {
      const shift = await nextRoundRobinIndex(`${AUTO_ALL_PROVIDER_ID}:vision`, interleaved.length);
      rotated = shift > 0 ? [...interleaved.slice(shift), ...interleaved.slice(0, shift)] : interleaved;
    }
    ordered = [...rotated, ...tailMicro];
  } else {
    healthy.sort(sortBySpeed);
    ordered = healthy;
  }

  if (cooling.length > 0) {
    ordered = [...ordered, ...cooling];
  }

  if (ordered.length === 0) {
    throw new Error('Tidak ada model Vision aktif (<30d) di seluruh provider yang tersambung. Klik "Deteksi Semua" di Pengaturan.');
  }

  return ordered.map(({ provider, apiKey, model, latencyMs, resolvedChatUrl, coordOrder, groundingIoU }) => ({
    provider,
    apiKey,
    model,
    latencyMs,
    resolvedChatUrl,
    coordOrder,
    groundingIoU
  }));
}

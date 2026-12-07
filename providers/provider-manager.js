// providers/provider-manager.js
// Registry seluruh provider Vision dinamis (0 hardcode) + Engine Multi-Provider Auto (auto_all).

import * as nineRouter from './9router.js';
import * as modelscope from './modelscope.js';
import * as gemini from './gemini.js';
import * as openrouter from './openrouter.js';
import * as groq from './groq.js';
import * as glmGlobal from './glm-global.js';
import * as glmCoding from './glm-coding.js';
import * as glmCn from './glm-cn.js';
import * as alibaba from './alibaba.js';
import * as nvidia from './nvidia.js';
import * as sambanova from './sambanova.js';
import * as huggingface from './huggingface.js';
import {
  classifyProviderError,
  executeDirectModelRequest,
  buildVisionMessages,
  buildTextTranslateMessages,
  createUserAbortError,
  isUserAbortError
} from './common.js';
import {
  isAutoAllProvider,
  getCachedEntry,
  getDropdownOptions as getManagerDropdownOptions,
  discoverAllConfiguredProviders,
  getConnectedProviderSummaries as getManagerConnectedSummaries,
  resolveMultiProviderCandidates,
  reportModelSuccess,
  reportModelFailure,
  clearProviderCache,
  formatLatencyDisplay,
  formatRelativeAge,
  buildSummaryText,
  PROBE_HARD_MAX_MS
} from './vision-model-manager.js';
import { PROVIDERS, AUTO_ALL_PROVIDER_ID } from '../utils/constants.js';

const providerModules = {
  '9router': nineRouter,
  modelscope,
  gemini,
  openrouter,
  groq,
  'glm-global': glmGlobal,
  'glm-coding': glmCoding,
  'glm-cn': glmCn,
  alibaba,
  nvidia,
  sambanova,
  huggingface
};

export const ALL_MANUAL_PROVIDER_IDS = Object.keys(providerModules);

function getProviderLabelMap() {
  const map = {};
  for (const p of Object.values(PROVIDERS)) {
    map[p.id] = p.name;
  }
  return map;
}

function getProviderModule(providerId) {
  const providerModule = providerModules[providerId];
  if (!providerModule) {
    throw new Error(`Unknown provider: ${providerId}`);
  }
  return providerModule;
}

export function getProviderLabel(providerId) {
  return Object.values(PROVIDERS).find(provider => provider.id === providerId)?.name || providerId;
}

function wrapProviderError(providerId, error, mode = 'vision') {
  const providerLabel = getProviderLabel(providerId);
  const kind = classifyProviderError(error);
  let wrapped;

  if (kind === 'auth') {
    wrapped = new Error(`${providerLabel}: API key tidak valid atau tidak punya akses ke provider ini.`);
  } else if (kind === 'billing') {
    wrapped = new Error(`${providerLabel}: API key valid, tetapi kredit/saldo atau paket provider tidak mencukupi.`);
  } else if (kind === 'rate_limit') {
    wrapped = new Error(`${providerLabel}: Rate limit tercapai atau kuota sementara habis.`);
  } else if (kind === 'model') {
    wrapped = new Error(
      mode === 'vision'
        ? `${providerLabel}: Tidak menemukan model Vision (<30d) yang aktif untuk API key ini.`
        : `${providerLabel}: Tidak menemukan model aktif untuk API key ini.`
    );
  } else {
    wrapped = new Error(`${providerLabel}: ${error?.message || 'Request gagal'}`);
  }

  wrapped.kind = kind;
  wrapped.providerId = providerId;
  return wrapped;
}

export function isAutoAll(providerId) {
  return isAutoAllProvider(providerId);
}

export function supportsVision(providerId) {
  if (isAutoAllProvider(providerId)) return true;
  return providerModules[providerId]?.supportsVision === true;
}

export function getAllProviders() {
  return PROVIDERS;
}

export function getProviderInfo(providerId) {
  return Object.values(PROVIDERS).find(provider => provider.id === providerId) || null;
}

/**
 * Mengurutkan provider fallback lain secara dinamis berdasarkan kecepatan model Vision
 * tercepat yang terukur di cache (tanpa urutan statis hardcode).
 */
export async function getDynamicFallbackProviders(primaryProviderId, apiKeysMap = {}) {
  const otherKeys = {};
  for (const [pid, key] of Object.entries(apiKeysMap || {})) {
    if (pid !== primaryProviderId && key && providerModules[pid]) {
      otherKeys[pid] = key;
    }
  }
  const summaries = await getManagerConnectedSummaries(otherKeys, getProviderLabelMap());
  return summaries
    .sort((a, b) => (a.fastestMs || PROBE_HARD_MAX_MS) - (b.fastestMs || PROBE_HARD_MAX_MS))
    .map(s => s.provider);
}

export async function translate(providerId, text, targetLang, modelId, apiKey, sourceLang = 'auto', options = {}) {
  const providerModule = getProviderModule(providerId);
  if (!apiKey) {
    throw new Error(`${getProviderLabel(providerId)}: API key wajib diisi.`);
  }

  try {
    return await providerModule.translate(text, targetLang, modelId || 'auto', apiKey, sourceLang, options);
  } catch (error) {
    if (isUserAbortError(error, options?.signal)) throw createUserAbortError();
    console.error(`[ProviderManager] ${providerId} translate error:`, error);
    throw wrapProviderError(providerId, error, 'text');
  }
}

export async function vision(providerId, imageBase64, prompt, apiKey, modelId = 'auto', options = {}) {
  const providerModule = getProviderModule(providerId);
  if (!apiKey) {
    throw new Error(`${getProviderLabel(providerId)}: API key wajib diisi.`);
  }

  try {
    return await providerModule.vision(imageBase64, prompt, apiKey, modelId || 'auto', options);
  } catch (error) {
    if (isUserAbortError(error, options?.signal)) throw createUserAbortError();
    console.error(`[ProviderManager] ${providerId} vision error:`, error);
    throw wrapProviderError(providerId, error, 'vision');
  }
}

export async function visionAutoAll(imageBase64, prompt, apiKeysMap = {}, mode = 'auto', options = {}) {
  const signal = options?.signal || null;
  if (signal?.aborted) throw createUserAbortError();

  const candidates = await resolveMultiProviderCandidates(apiKeysMap, {
    mode: mode === 'auto_round_robin' ? 'auto_round_robin' : 'auto',
    probe: true,
    providerLabels: getProviderLabelMap(),
    signal
  });

  const messages = buildVisionMessages(imageBase64, prompt);
  const skippedProviders = new Set();
  let lastError = null;

  for (const item of candidates) {
    if (signal?.aborted) throw createUserAbortError();
    if (skippedProviders.has(item.provider)) continue;
    const started = Date.now();
    try {
      const content = await executeDirectModelRequest(
        item.provider,
        item.apiKey,
        item.model,
        messages,
        'vision',
        {
          ...options,
          chatUrlOverride: item.resolvedChatUrl || undefined
        }
      );
      if (content && content.trim().length > 0) {
        await reportModelSuccess(item.provider, item.apiKey, item.model, Date.now() - started);
        return {
          content,
          provider: item.provider,
          model: item.model,
          latencyMs: Date.now() - started,
          coordOrder: item.coordOrder || 'yx',
          groundingIoU: item.groundingIoU || 1.0
        };
      }
      throw new Error('Empty response');
    } catch (err) {
      if (isUserAbortError(err, signal)) throw createUserAbortError();
      const kind = await reportModelFailure(item.provider, item.apiKey, item.model, err, err?.status);
      lastError = err;
      if (kind === 'auth') {
        skippedProviders.add(item.provider);
      }
    }
  }

  throw new Error(
    `Semua provider Vision aktif gagal merespons. Error terakhir: ${lastError?.message || 'Unknown error'}`
  );
}

export async function translateAutoAll(text, targetLang, apiKeysMap = {}, mode = 'auto', sourceLang = 'auto', options = {}) {
  const signal = options?.signal || null;
  if (signal?.aborted) throw createUserAbortError();

  const candidates = await resolveMultiProviderCandidates(apiKeysMap, {
    mode: mode === 'auto_round_robin' ? 'auto_round_robin' : 'auto',
    probe: true,
    providerLabels: getProviderLabelMap(),
    signal
  });

  const messages = buildTextTranslateMessages(text, targetLang, sourceLang);
  const skippedProviders = new Set();
  let lastError = null;

  for (const item of candidates) {
    if (signal?.aborted) throw createUserAbortError();
    if (skippedProviders.has(item.provider)) continue;
    const started = Date.now();
    try {
      const content = await executeDirectModelRequest(
        item.provider,
        item.apiKey,
        item.model,
        messages,
        'text',
        {
          ...options,
          chatUrlOverride: item.resolvedChatUrl || undefined
        }
      );
      if (content && content.trim().length > 0) {
        await reportModelSuccess(item.provider, item.apiKey, item.model, Date.now() - started);
        return content;
      }
      throw new Error('Empty response');
    } catch (err) {
      if (isUserAbortError(err, signal)) throw createUserAbortError();
      const kind = await reportModelFailure(item.provider, item.apiKey, item.model, err, err?.status);
      lastError = err;
      if (kind === 'auth') {
        skippedProviders.add(item.provider);
      }
    }
  }

  throw new Error(
    `Semua provider aktif gagal menerjemahkan teks. Error terakhir: ${lastError?.message || 'Unknown error'}`
  );
}

export async function discoverProviderModels(providerId, apiKey, options = {}) {
  const providerModule = getProviderModule(providerId);
  return providerModule.discoverModels(apiKey, options);
}

export async function discoverAllProviders(apiKeysMap = {}, options = {}) {
  return discoverAllConfiguredProviders(apiKeysMap, {
    ...options,
    providerLabels: getProviderLabelMap()
  });
}

export async function getConnectedProviderSummaries(apiKeysMap = {}) {
  return getManagerConnectedSummaries(apiKeysMap, getProviderLabelMap());
}

export async function getDropdownOptions(providerId, apiKey) {
  return getManagerDropdownOptions(providerId, apiKey);
}

export async function getCachedProviderEntry(providerId, apiKey) {
  return getCachedEntry(providerId, apiKey);
}

export async function checkConnection(providerId, apiKey, options = {}) {
  if (providerId === AUTO_ALL_PROVIDER_ID) {
    const res = await discoverAllProviders(apiKey && typeof apiKey === 'object' ? apiKey : {}, options);
    return {
      ok: res.ok,
      kind: res.ok ? 'ok' : 'model',
      message: res.ok ? res.summary : res.error,
      summary: res.summary,
      activeProviders: res.activeProviders,
      failedProviders: res.failedProviders,
      totalModels: res.totalModels,
      fastestMs: res.fastestMs,
      usedLiveModels: res.ok
    };
  }

  const providerModule = getProviderModule(providerId);
  if (!apiKey) {
    return {
      ok: false,
      kind: 'missing',
      message: `${getProviderLabel(providerId)}: API key wajib diisi.`,
      models: [],
      usedLiveModels: false
    };
  }

  try {
    return await providerModule.checkConnection(apiKey, options);
  } catch (error) {
    console.error(`[ProviderManager] ${providerId} connection check error:`, error);
    return {
      ok: false,
      kind: classifyProviderError(error),
      message: error.message || `${getProviderLabel(providerId)}: Gagal mengecek koneksi provider.`,
      models: [],
      usedLiveModels: false
    };
  }
}

export async function validateApiKey(providerId, apiKey) {
  const probe = await checkConnection(providerId, apiKey);
  return probe.ok;
}

export async function getAllModels(providerId, apiKey, options = {}) {
  const providerModule = getProviderModule(providerId);
  if (!apiKey) {
    throw new Error('API key required');
  }
  return providerModule.fetchModels(apiKey, options);
}

export async function clearModelCache(providerId = null) {
  await clearProviderCache(providerId);
}

export {
  AUTO_ALL_PROVIDER_ID,
  formatLatencyDisplay,
  formatRelativeAge,
  buildSummaryText
};

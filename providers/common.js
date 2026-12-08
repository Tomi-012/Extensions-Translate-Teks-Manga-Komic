// providers/common.js
// Unified Vision + Text Provider Engine (OpenAI-compatible & Google Gemini native).
// 100% dinamis melalui vision-model-manager.js — TIDAK ADA daftar model hardcode.

import { TRANSLATION_PROMPT } from '../utils/constants.js';
import { sanitizeApiKey } from '../utils/storage.js';
import {
  getProviderConfig,
  discoverModels,
  ensureModels,
  getCachedEntry,
  resolveCandidateModels,
  reportModelSuccess,
  reportModelFailure,
  clearProviderCache,
  classifyError,
  extractErrorText,
  isBillingRestrictionError
} from './vision-model-manager.js';

const DEFAULT_TEXT_MAX_TOKENS = 4096;
const DEFAULT_VISION_MAX_TOKENS = 4096;
const DEFAULT_TEXT_TIMEOUT_MS = 25000;
const DEFAULT_VISION_TIMEOUT_MS = 45000;

const VISION_SYSTEM_PROMPT =
  'You are a strict manga/comic Vision OCR & translation engine. Follow the requested JSON schema precisely and return ONLY compact valid JSON with no markdown, no code fences, and no commentary.';

let customFetchImpl = null;

export function setCommonFetchImpl(fn) {
  customFetchImpl = typeof fn === 'function' ? fn : null;
}

function getFetch() {
  return customFetchImpl || globalThis.fetch;
}

function formatImageData(imageBase64) {
  if (!imageBase64) return imageBase64;
  return imageBase64.startsWith('data:') ? imageBase64 : `data:image/png;base64,${imageBase64}`;
}

function parseDataUrl(dataUrl) {
  const formatted = formatImageData(dataUrl);
  const match = String(formatted || '').match(/^data:([^;]+);base64,(.+)$/);
  if (match) {
    return { mimeType: match[1], data: match[2] };
  }
  return { mimeType: 'image/png', data: String(dataUrl || '') };
}

function extractTextFromMessage(content) {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map(item => {
        if (typeof item === 'string') return item;
        if (!item || typeof item !== 'object') return '';
        return item.text || item.output_text || item.content || '';
      })
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  if (content && typeof content === 'object') {
    return String(content.text || content.output_text || content.content || '').trim();
  }
  return '';
}

function extractChatContent(chatType, payload) {
  if (!payload || typeof payload !== 'object') return '';

  if (chatType === 'gemini') {
    const parts = payload?.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
      const visible = parts
        .filter(p => p && !p.thought && typeof p.text === 'string')
        .map(p => p.text)
        .join('')
        .trim();
      if (visible) return visible;
      return parts.map(p => p?.text || '').join('').trim();
    }
    return '';
  }

  const choice = payload?.choices?.[0];
  if (choice?.message?.content !== undefined) {
    const txt = extractTextFromMessage(choice.message.content);
    if (txt) return txt;
  }
  if (choice?.delta?.content !== undefined) {
    const txt = extractTextFromMessage(choice.delta.content);
    if (txt) return txt;
  }
  if (payload?.output_text) {
    return String(payload.output_text).trim();
  }
  return '';
}

export function createUserAbortError() {
  const err = new Error('Terjemahan dihentikan oleh pengguna.');
  err.name = 'UserAbortError';
  err.isUserAbort = true;
  return err;
}

export function isUserAbortError(err, signal = null) {
  return Boolean(err?.isUserAbort || err?.name === 'UserAbortError' || signal?.aborted);
}

async function requestJson(url, options = {}, timeoutMs = 45000, externalSignal = null) {
  if (externalSignal?.aborted) {
    throw createUserAbortError();
  }
  const fetchFn = getFetch();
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
    if (externalSignal?.aborted) {
      throw createUserAbortError();
    }
    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { raw: text };
      }
    }
    if (!response.ok) {
      const err = new Error(extractErrorText(payload, response.status));
      err.status = response.status;
      err.payload = payload;
      err.url = url;
      throw err;
    }
    return payload ?? {};
  } catch (err) {
    if (isUserAbortError(err, externalSignal)) {
      throw createUserAbortError();
    }
    if (err?.name === 'AbortError') {
      const timeoutErr = new Error(`Request timed out (${Math.round(timeoutMs / 1000)}s)`);
      timeoutErr.status = 408;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function shouldProactivelyDisableThinking(providerId, modelId) {
  const m = String(modelId || '').toLowerCase();
  if (providerId === 'gemini') {
    return /gemini-2\.5|gemini-3|gemini-flash/.test(m);
  }
  if (['alibaba', 'modelscope', 'glm-global', 'glm-coding', 'glm-cn', 'nvidia'].includes(providerId)) {
    return /qwen|glm|nemotron|deepseek|kimi/.test(m);
  }
  return false;
}

function buildGeminiBody(messages, task, maxTokens, { disableThinking = false } = {}) {
  let systemText = '';
  const contents = [];

  for (const msg of messages) {
    if (msg.role === 'system') {
      systemText = systemText ? `${systemText}\n${msg.content}` : String(msg.content || '');
      continue;
    }
    const role = msg.role === 'assistant' ? 'model' : 'user';
    let parts = [];
    if (typeof msg.content === 'string') {
      parts = [{ text: msg.content }];
    } else if (Array.isArray(msg.content)) {
      parts = msg.content.map(part => {
        if (part.type === 'text') return { text: part.text };
        if (part.type === 'image_url') {
          const { mimeType, data } = parseDataUrl(part.image_url?.url || '');
          return { inlineData: { mimeType, data } };
        }
        return { text: '' };
      });
    } else {
      parts = [{ text: String(msg.content || '') }];
    }
    contents.push({ role, parts });
  }

  const generationConfig = {
    temperature: task === 'vision' ? 0 : 0.3,
    maxOutputTokens: maxTokens
  };
  if (disableThinking) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  const body = { contents, generationConfig };
  if (systemText) {
    body.systemInstruction = { parts: [{ text: systemText }] };
  }
  return body;
}

export async function executeDirectModelRequest(providerId, apiKey, modelId, messages, task = 'vision', options = {}) {
  const cfg = getProviderConfig(providerId);
  if (!cfg) {
    throw new Error(`Unknown provider: ${providerId}`);
  }

  const cleanKey = sanitizeApiKey(apiKey);
  if (!cleanKey) {
    throw new Error(`${cfg.label}: API key wajib diisi.`);
  }

  const maxTokens = task === 'vision'
    ? (options.maxTokens || DEFAULT_VISION_MAX_TOKENS)
    : (options.maxTokens || DEFAULT_TEXT_MAX_TOKENS);
  const timeoutMs = task === 'vision'
    ? (options.timeoutMs || DEFAULT_VISION_TIMEOUT_MS)
    : (options.timeoutMs || DEFAULT_TEXT_TIMEOUT_MS);

  const primaryUrl = options.chatUrlOverride || cfg.chatUrl(cleanKey, modelId);
  const externalSignal = options.signal || null;
  if (externalSignal?.aborted) {
    throw createUserAbortError();
  }

  if (cfg.chatType === 'gemini') {
    const tryNoThink = task === 'vision' && shouldProactivelyDisableThinking(providerId, modelId);
    const geminiHeaders = {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    };
    let payload;
    try {
      payload = await requestJson(
        primaryUrl,
        {
          method: 'POST',
          headers: geminiHeaders,
          body: JSON.stringify(buildGeminiBody(messages, task, maxTokens, { disableThinking: tryNoThink }))
        },
        timeoutMs,
        externalSignal
      );
    } catch (firstErr) {
      if (isUserAbortError(firstErr, externalSignal)) throw createUserAbortError();
      if (tryNoThink && firstErr?.status === 400 && /thinking|budget|unknown name/i.test(String(firstErr.message || ''))) {
        payload = await requestJson(
          primaryUrl,
          {
            method: 'POST',
            headers: geminiHeaders,
            body: JSON.stringify(buildGeminiBody(messages, task, maxTokens, { disableThinking: false }))
          },
          timeoutMs,
          externalSignal
        );
      } else {
        throw firstErr;
      }
    }
    const content = extractChatContent('gemini', payload);
    if (!content) {
      const err = new Error(`${cfg.label}: Empty response from ${modelId}`);
      err.status = 502;
      throw err;
    }
    return content;
  }

  // OpenAI-compatible request
  const endpoints = [primaryUrl];
  if (!options.chatUrlOverride && typeof cfg.fallbackChatUrl === 'function') {
    const alt = cfg.fallbackChatUrl(cleanKey, modelId);
    if (alt && !endpoints.includes(alt)) endpoints.push(alt);
  }

  const buildPayloadBody = (opts = {}) => {
    const payload = {
      model: modelId,
      messages,
      stream: false,
      temperature: task === 'vision' ? 0 : 0.3
    };
    if (opts.useMaxCompletionTokens) {
      payload.max_completion_tokens = maxTokens;
    } else {
      payload.max_tokens = maxTokens;
    }
    if (opts.disableThinking) {
      payload.enable_thinking = false;
    }
    return JSON.stringify(payload);
  };

  const proactiveDisableThinking = task === 'vision' && shouldProactivelyDisableThinking(providerId, modelId);
  let lastError = null;
  for (const endpoint of endpoints) {
    if (externalSignal?.aborted) throw createUserAbortError();
    try {
      const headers = {
        'Content-Type': 'application/json',
        ...cfg.headers(cleanKey)
      };
      let payload;
      try {
        payload = await requestJson(
          endpoint,
          { method: 'POST', headers, body: buildPayloadBody({ disableThinking: proactiveDisableThinking }) },
          timeoutMs,
          externalSignal
        );
      } catch (firstErr) {
        if (isUserAbortError(firstErr, externalSignal)) throw createUserAbortError();
        if (firstErr?.status === 400) {
          const msg = String(firstErr.message || '');
          if (proactiveDisableThinking && /enable_thinking|extra|unrecognized|unknown/i.test(msg)) {
            payload = await requestJson(
              endpoint,
              { method: 'POST', headers, body: buildPayloadBody({ disableThinking: false }) },
              timeoutMs,
              externalSignal
            );
          } else if (!proactiveDisableThinking && /enable_thinking/i.test(msg)) {
            payload = await requestJson(
              endpoint,
              { method: 'POST', headers, body: buildPayloadBody({ disableThinking: true }) },
              timeoutMs,
              externalSignal
            );
          } else if (/max_completion_tokens|unsupported.*max_tokens/i.test(msg)) {
            payload = await requestJson(
              endpoint,
              { method: 'POST', headers, body: buildPayloadBody({ useMaxCompletionTokens: true }) },
              timeoutMs,
              externalSignal
            );
          } else {
            throw firstErr;
          }
        } else {
          throw firstErr;
        }
      }

      const content = extractChatContent('openai', payload);
      if (!content) {
        const err = new Error(`${cfg.label}: Empty response from ${modelId}`);
        err.status = 502;
        throw err;
      }
      return content;
    } catch (err) {
      if (isUserAbortError(err, externalSignal)) throw createUserAbortError();
      lastError = err;
      const canTryNextEndpoint =
        endpoints.length > 1 &&
        (isBillingRestrictionError(err?.message, err?.status) ||
          err?.status === 404 ||
          (cfg.fallbackOnAuth === true && err?.status === 401));
      if (!canTryNextEndpoint) {
        throw err;
      }
    }
  }

  throw lastError || new Error(`${cfg.label}: Request failed for ${modelId}`);
}

export function buildVisionMessages(imageBase64, prompt) {
  return [
    { role: 'system', content: VISION_SYSTEM_PROMPT },
    {
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: formatImageData(imageBase64) } }
      ]
    }
  ];
}

export function buildTextTranslateMessages(text, targetLang, sourceLang = 'auto') {
  const prompt = TRANSLATION_PROMPT(text, targetLang, sourceLang);
  return [
    {
      role: 'system',
      content: 'You are a professional translator. Translate accurately and only return the translation.'
    },
    { role: 'user', content: prompt }
  ];
}

export function createVisionProvider(providerId) {
  const cfg = getProviderConfig(providerId);
  if (!cfg) {
    throw new Error(`Provider config missing for: ${providerId}`);
  }

  async function runTask(task, apiKey, requestedModelId, messages, options = {}) {
    const cleanKey = sanitizeApiKey(apiKey);
    if (!cleanKey) {
      throw new Error(`${cfg.label}: API key wajib diisi.`);
    }

    const reqModel = String(requestedModelId || 'auto').trim();
    const isAuto = !reqModel || reqModel === 'auto' || reqModel === 'auto_round_robin';
    const signal = options.signal || null;
    if (signal?.aborted) throw createUserAbortError();

    let candidates;
    if (isAuto) {
      candidates = await resolveCandidateModels(providerId, cleanKey, {
        mode: reqModel || 'auto',
        probe: true,
        signal
      });
    } else {
      const cached = await getCachedEntry(providerId, cleanKey);
      const cachedMatch = cached?.models?.find(m => m.id === reqModel);
      candidates = [
        {
          id: reqModel,
          resolvedChatUrl: cachedMatch?.resolvedChatUrl || null
        }
      ];
    }

    let lastError = null;
    for (const candidate of candidates) {
      if (signal?.aborted) throw createUserAbortError();
      const started = Date.now();
      try {
        const content = await executeDirectModelRequest(
          providerId,
          cleanKey,
          candidate.id,
          messages,
          task,
          {
            ...options,
            chatUrlOverride: candidate.resolvedChatUrl || undefined
          }
        );
        await reportModelSuccess(providerId, cleanKey, candidate.id, Date.now() - started);
        return content;
      } catch (err) {
        if (isUserAbortError(err, signal)) throw createUserAbortError();
        const kind = await reportModelFailure(providerId, cleanKey, candidate.id, err, err?.status);
        lastError = err;
        if (!isAuto || kind === 'auth') {
          throw err;
        }
      }
    }

    throw lastError || new Error(`${cfg.label}: Tidak ada model Vision aktif yang berhasil merespons.`);
  }

  return {
    id: providerId,
    supportsVision: true,

    async discoverModels(apiKey, options = {}) {
      return discoverModels(providerId, apiKey, options);
    },

    async fetchModels(apiKey, options = {}) {
      const res = await ensureModels(providerId, apiKey, {
        probe: options.probe !== false,
        onProgress: options.onProgress
      });
      if (!res.ok && (!res.models || res.models.length === 0)) {
        throw new Error(res.error || `${cfg.label}: Gagal mendeteksi model Vision.`);
      }
      return res.models;
    },

    async checkConnection(apiKey, options = {}) {
      const cleanKey = sanitizeApiKey(apiKey);
      if (!cleanKey) {
        return {
          ok: false,
          kind: 'missing',
          message: `${cfg.label}: API key wajib diisi.`,
          models: [],
          usedLiveModels: false
        };
      }

      const res = await discoverModels(providerId, cleanKey, {
        force: Boolean(options.force),
        probe: options.probe !== false,
        onProgress: options.onProgress
      });

      if (res.ok && Array.isArray(res.models) && res.models.length > 0) {
        return {
          ok: true,
          kind: 'ok',
          message: res.summary || `${res.models.length} model Vision aktif (<30d).`,
          summary: res.summary,
          models: res.models,
          fromCache: Boolean(res.fromCache),
          tier: res.tier || 'standard',
          fetchedAt: res.fetchedAt,
          usedLiveModels: true
        };
      }

      return {
        ok: false,
        kind: res.authFailed ? 'auth' : 'model',
        message: res.error || `${cfg.label}: Tidak ada model Vision aktif (<30d) pada API key ini.`,
        models: [],
        usedLiveModels: false
      };
    },

    async validateApiKey(apiKey) {
      const probe = await this.checkConnection(apiKey, { force: false, probe: true });
      return probe.ok;
    },

    async vision(imageBase64, prompt, apiKey, modelId = 'auto', options = {}) {
      const messages = buildVisionMessages(imageBase64, prompt);
      return runTask('vision', apiKey, modelId, messages, options);
    },

    async translate(text, targetLang, modelId, apiKey, sourceLang = 'auto', options = {}) {
      const messages = buildTextTranslateMessages(text, targetLang, sourceLang);
      return runTask('text', apiKey, modelId, messages, options);
    },

    async clearCache() {
      await clearProviderCache(providerId);
    }
  };
}

export function classifyProviderError(error) {
  const message = error?.message || String(error || '');
  const status = error?.status || 0;
  if (isBillingRestrictionError(message, status)) return 'billing';
  const kind = classifyError(message, status);
  if (kind === 'auth') return 'auth';
  if (kind === 'rate_limit') return 'rate_limit';
  if (kind === 'dead') return 'model';
  return 'unknown';
}

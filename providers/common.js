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
  isBillingRestrictionError,
  resolveNoThinkStyle,
  nextFallbackNoThinkStyle,
  applyGeminiThinkingConfig,
  applyNoThinkStyleToOpenAiPayload
} from './vision-model-manager.js';

const DEFAULT_TEXT_MAX_TOKENS = 4096;
const DEFAULT_VISION_MAX_TOKENS = 2048;
const DEFAULT_TEXT_TIMEOUT_MS = 22000;
const DEFAULT_VISION_TIMEOUT_MS = 22000;
const ADAPTIVE_PRIMARY_TIMEOUT_MS = 14000;

const VISION_SYSTEM_PROMPT =
  'Manga Vision OCR & translator. Output ONLY a compact minified JSON array, no markdown.';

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

async function requestSseOrJson(url, options = {}, timeoutMs = 22000, externalSignal = null, { chatType = 'openai', onPartialText = null } = {}) {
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

    if (!response.ok) {
      const errRaw = await response.text().catch(() => '');
      let errPayload = null;
      if (errRaw) {
        try {
          errPayload = JSON.parse(errRaw);
        } catch {
          errPayload = { raw: errRaw };
        }
      }
      const err = new Error(extractErrorText(errPayload, response.status));
      err.status = response.status;
      err.payload = errPayload;
      err.url = url;
      throw err;
    }

    const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
    const isSse = contentType.includes('text/event-stream');
    if (!isSse || !response.body || typeof response.body.getReader !== 'function') {
      const text = await response.text();
      if (externalSignal?.aborted) throw createUserAbortError();
      let payload = null;
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch {
          payload = { raw: text };
        }
      }
      const content = extractChatContent(chatType, payload);
      if (content && typeof onPartialText === 'function') {
        try { onPartialText(content); } catch {}
      }
      return content;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let sseBuffer = '';
    let accumulated = '';
    let lastEmitLen = 0;

    const processDataLine = (rawLine) => {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) return;
      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') return;
      try {
        const chunk = JSON.parse(dataStr);
        let delta = '';
        if (chatType === 'gemini') {
          const parts = chunk?.candidates?.[0]?.content?.parts;
          if (Array.isArray(parts)) {
            delta = parts
              .filter(p => p && !p.thought && typeof p.text === 'string')
              .map(p => p.text)
              .join('');
          }
        } else {
          const choice = chunk?.choices?.[0];
          const dContent = choice?.delta?.content ?? choice?.message?.content;
          if (typeof dContent === 'string') {
            delta = dContent;
          } else if (Array.isArray(dContent)) {
            delta = dContent.map(p => (typeof p === 'string' ? p : p?.text || '')).join('');
          }
        }
        if (delta) {
          accumulated += delta;
          if (
            typeof onPartialText === 'function' &&
            (lastEmitLen === 0 || (accumulated.length > lastEmitLen && (delta.includes('}') || accumulated.length - lastEmitLen >= 48)))
          ) {
            lastEmitLen = accumulated.length;
            try { onPartialText(accumulated); } catch {}
          }
        }
      } catch {
        // Ignore partial / heartbeat SSE JSON lines
      }
    };

    try {
      while (true) {
        if (externalSignal?.aborted) throw createUserAbortError();
        const { done, value } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        let nlIdx = sseBuffer.indexOf('\n');
        while (nlIdx !== -1) {
          const line = sseBuffer.slice(0, nlIdx);
          sseBuffer = sseBuffer.slice(nlIdx + 1);
          processDataLine(line);
          nlIdx = sseBuffer.indexOf('\n');
        }
      }
      sseBuffer += decoder.decode();
      if (sseBuffer.trim()) {
        for (const rem of sseBuffer.split(/\r?\n/)) {
          processDataLine(rem);
        }
      }
    } finally {
      try { reader.releaseLock(); } catch {}
    }

    if (externalSignal?.aborted) throw createUserAbortError();
    return accumulated.trim();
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

function buildGeminiBody(messages, task, maxTokens, { noThinkStyle = 'none', useJsonMime = true } = {}) {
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
  if (task === 'vision' && useJsonMime) {
    generationConfig.responseMimeType = 'application/json';
  }
  applyGeminiThinkingConfig(generationConfig, noThinkStyle);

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

  const noThinkStyle = task === 'vision' ? resolveNoThinkStyle(providerId, modelId) : 'none';
  const wantStream = task === 'vision' && (options.stream === true || typeof options.onPartialText === 'function') && options.stream !== false;

  if (cfg.chatType === 'gemini') {
    const geminiHeaders = {
      'Content-Type': 'application/json',
      Accept: wantStream ? 'text/event-stream, application/json' : 'application/json'
    };
    const geminiStreamUrl = wantStream && primaryUrl.includes(':generateContent')
      ? primaryUrl.replace(':generateContent', ':streamGenerateContent') + (primaryUrl.includes('?') ? '&alt=sse' : '?alt=sse')
      : primaryUrl;
    let curStyle = noThinkStyle;
    let useJsonMime = true;
    let useStreaming = wantStream && geminiStreamUrl !== primaryUrl;
    let content = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const reqUrl = useStreaming ? geminiStreamUrl : primaryUrl;
        const bodyStr = JSON.stringify(buildGeminiBody(messages, task, maxTokens, { noThinkStyle: curStyle, useJsonMime }));
        if (useStreaming) {
          content = await requestSseOrJson(
            reqUrl,
            { method: 'POST', headers: geminiHeaders, body: bodyStr },
            timeoutMs,
            externalSignal,
            { chatType: 'gemini', onPartialText: options.onPartialText }
          );
        } else {
          const payload = await requestJson(
            reqUrl,
            { method: 'POST', headers: geminiHeaders, body: bodyStr },
            timeoutMs,
            externalSignal
          );
          content = extractChatContent('gemini', payload);
        }
        break;
      } catch (err) {
        if (isUserAbortError(err, externalSignal)) throw createUserAbortError();
        if (err?.status === 400 && attempt < 2) {
          const msg = String(err.message || '');
          if (useJsonMime && /responseMimeType|response_mime_type|json mode|mime/i.test(msg)) {
            useJsonMime = false;
            continue;
          }
          const nextStyle = nextFallbackNoThinkStyle(curStyle, msg);
          if (nextStyle !== null) {
            curStyle = nextStyle;
            continue;
          }
          if (useStreaming) {
            useStreaming = false;
            continue;
          }
        }
        throw err;
      }
    }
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
      stream: Boolean(opts.stream),
      temperature: task === 'vision' ? 0 : 0.3
    };
    if (opts.useMaxCompletionTokens) {
      payload.max_completion_tokens = maxTokens;
    } else {
      payload.max_tokens = maxTokens;
    }
    applyNoThinkStyleToOpenAiPayload(payload, opts.noThinkStyle || 'none');
    return JSON.stringify(payload);
  };

  let lastError = null;
  for (const endpoint of endpoints) {
    if (externalSignal?.aborted) throw createUserAbortError();
    try {
      const headers = {
        'Content-Type': 'application/json',
        ...cfg.headers(cleanKey),
        ...(wantStream ? { Accept: 'text/event-stream, application/json' } : {})
      };
      let curStyle = noThinkStyle;
      let useMaxCompTokens = false;
      let useStreaming = wantStream;
      let content = '';
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const bodyStr = buildPayloadBody({ useMaxCompletionTokens: useMaxCompTokens, noThinkStyle: curStyle, stream: useStreaming });
          if (useStreaming) {
            content = await requestSseOrJson(
              endpoint,
              { method: 'POST', headers, body: bodyStr },
              timeoutMs,
              externalSignal,
              { chatType: 'openai', onPartialText: options.onPartialText }
            );
          } else {
            const payload = await requestJson(
              endpoint,
              { method: 'POST', headers, body: bodyStr },
              timeoutMs,
              externalSignal
            );
            content = extractChatContent('openai', payload);
          }
          break;
        } catch (err) {
          if (isUserAbortError(err, externalSignal)) throw createUserAbortError();
          if (err?.status === 400 && attempt < 2) {
            const msg = String(err.message || '');
            if (!useMaxCompTokens && /max_completion_tokens|unsupported.*max_tokens/i.test(msg)) {
              useMaxCompTokens = true;
              continue;
            }
            const nextStyle = nextFallbackNoThinkStyle(curStyle, msg);
            if (nextStyle !== null) {
              curStyle = nextStyle;
              continue;
            }
            if (curStyle !== 'enable_thinking_false' && /enable_thinking/i.test(msg)) {
              curStyle = 'enable_thinking_false';
              continue;
            }
            if (useStreaming && /stream/i.test(msg)) {
              useStreaming = false;
              continue;
            }
          }
          throw err;
        }
      }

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
          resolvedChatUrl: cachedMatch?.resolvedChatUrl || null,
          coordOrder: cachedMatch?.coordOrder || 'yx',
          groundingIoU: cachedMatch?.groundingIoU || 0.75
        }
      ];
    }

    let lastError = null;
    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (signal?.aborted) throw createUserAbortError();
      const hasBackup = i < candidates.length - 1;
      const adaptiveTimeout = options.timeoutMs || (hasBackup ? ADAPTIVE_PRIMARY_TIMEOUT_MS : DEFAULT_VISION_TIMEOUT_MS);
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
            timeoutMs: adaptiveTimeout,
            chatUrlOverride: candidate.resolvedChatUrl || undefined
          }
        );
        await reportModelSuccess(providerId, cleanKey, candidate.id, Date.now() - started);
        if (typeof options.onModelResolved === 'function') {
          try {
            options.onModelResolved({
              id: candidate.id,
              coordOrder: candidate.coordOrder || 'yx',
              groundingIoU: candidate.groundingIoU || 0.75
            });
          } catch {}
        }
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

import { TRANSLATION_PROMPT } from '../utils/constants.js';

const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
const MODEL_CACHE = new Map();
const LAST_WORKING_MODEL = new Map();
// Models that just failed are put on a short cooldown so fallback attempts
// don't waste time retrying a dead model within the same burst of requests.
const FAILED_MODEL_COOLDOWN = new Map();
const FAILED_MODEL_COOLDOWN_MS = 60 * 1000;       // light quota / model errors
const FAILED_MODEL_COOLDOWN_HEAVY_MS = 90 * 1000; // 429 / overload / throttle
const DEFAULT_TEXT_MAX_TOKENS = 4096;
// Vision OCR for manga returns one JSON object per bubble. Manga pages often
// have 8-15+ bubbles, and CJK text tokenizes 1 char = ~2-3 tokens. 4096 was
// truncating responses mid-array (causing "only 1-2 bubbles show up").
// 8000 comfortably fits ~25 bubbles of translated JSON.
const DEFAULT_VISION_MAX_TOKENS = 8000;
const DEFAULT_TEXT_TIMEOUT_MS = 30000;
const DEFAULT_VISION_TIMEOUT_MS = 120000;
const VISION_SYSTEM_PROMPT = 'You are a strict OCR translation engine. Follow the requested schema exactly and return only compact valid JSON with no markdown or explanation.';

function toArray(value) {
    if (!value) return [];
    if (Array.isArray(value)) {
        return value.flatMap(toArray);
    }
    if (typeof value === 'string') {
        return value
            .split(/[\s,]+/)
            .map(item => item.trim())
            .filter(Boolean);
    }
    return [];
}

function unique(values) {
    return [...new Set(values.filter(Boolean))];
}

function normalizeToken(value) {
    return String(value || '').trim().toLowerCase();
}

function getCacheKey(providerId, apiKey) {
    return `${providerId}:${String(apiKey || '').trim()}`;
}

function getWorkingModelKey(providerId, apiKey, task) {
    return `${providerId}:${task}:${String(apiKey || '').trim()}`;
}

function coerceNumber(value) {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function getErrorMessage(payload, fallback = 'Request failed') {
    if (!payload) return fallback;
    if (typeof payload === 'string') return payload;
    if (Array.isArray(payload)) {
        return getErrorMessage(payload[0], fallback);
    }

    return (
        payload.error?.message ||
        payload.error?.details ||
        payload.error ||
        payload.message ||
        payload.detail ||
        payload.raw ||
        fallback
    );
}

async function requestJson(url, options = {}) {
    const response = await fetch(url, {
        cache: 'no-store',
        ...options
    });

    const text = await response.text();
    let payload = null;

    if (text) {
        try {
            payload = JSON.parse(text);
        } catch {
            payload = { raw: text };
        }
    }

    if (!response.ok) {
        const error = new Error(getErrorMessage(payload, `HTTP ${response.status}`));
        error.status = response.status;
        error.payload = payload;
        error.url = url;
        throw error;
    }

    return payload ?? {};
}

function isAuthError(error) {
    const message = normalizeToken(error?.message);
    return error?.status === 401 ||
        error?.status === 403 ||
        message.includes('invalid api key') ||
        message.includes('invalid token') ||
        message.includes('unauthorized') ||
        message.includes('authentication') ||
        message.includes('permission denied') ||
        message.includes('forbidden');
}

// Comprehensive rate-limit / throttling / quota detection.
// Covers the many ways providers phrase this (too many requests,
// ratelimited without space, throttled, retry later, etc.).
const RATE_LIMIT_REGEX = /rate[ _-]?limit|rate[ _-]?exceeded|too many requests|toomanyrequests|ratelimited|throttl|retry[ _-]?(later|after|again)|slow[ _-]?down|overload|capacity|temporarily unavailable|quota|exceeded.*limit|limit.*exceeded|concurrent|daily.*limit|per.*minute|requests? per/i;

function isRateLimitError(error) {
    if (error?.status === 429 || error?.status === 503) return true;
    const message = normalizeToken(error?.message);
    return RATE_LIMIT_REGEX.test(message);
}

// Detect severity of rate limiting for adaptive cooldown.
// Returns 'heavy' (429 status or explicit overload) or 'light' (soft quota).
function getRateLimitSeverity(error) {
    if (error?.status === 429) return 'heavy';
    const message = normalizeToken(error?.message);
    if (/overload|capacity|temporarily unavailable|slow[ _-]?down|too many requests/.test(message)) {
        return 'heavy';
    }
    return 'light';
}

function isBillingError(error) {
    const message = normalizeToken(error?.message);
    return error?.status === 402 ||
        message.includes('payment required') ||
        message.includes('insufficient credit') ||
        message.includes('insufficient balance') ||
        message.includes('low balance') ||
        message.includes('no credits') ||
        message.includes('billing');
}

function isModelError(error) {
    const message = normalizeToken(error?.message);
    return error?.status === 404 ||
        message.includes('model') ||
        message.includes('not found') ||
        message.includes('unsupported') ||
        message.includes('does not exist');
}

function shouldTryNextModel(error) {
    return !isAuthError(error) && !isBillingError(error);
}

function resolveEndpointList(endpointConfig, apiKey) {
    if (!endpointConfig) return [];

    if (Array.isArray(endpointConfig)) {
        return endpointConfig.flatMap(item => resolveEndpointList(item, apiKey));
    }

    if (typeof endpointConfig === 'function') {
        return resolveEndpointList(endpointConfig(apiKey), apiKey);
    }

    return [String(endpointConfig).trim()].filter(Boolean);
}

function getModalities(rawModel) {
    const architecture = rawModel?.architecture || {};
    const capabilities = rawModel?.capabilities || {};
    const modalities = rawModel?.modalities || {};

    return {
        input: unique([
            ...toArray(architecture.input_modalities),
            ...toArray(rawModel?.input_modalities),
            ...toArray(modalities.input),
            ...toArray(capabilities.input),
            ...toArray(rawModel?.supported_input_modalities)
        ]),
        output: unique([
            ...toArray(architecture.output_modalities),
            ...toArray(rawModel?.output_modalities),
            ...toArray(modalities.output),
            ...toArray(capabilities.output),
            ...toArray(rawModel?.supported_output_modalities)
        ]),
        hints: unique([
            ...toArray(architecture.modality),
            ...toArray(rawModel?.task),
            ...toArray(rawModel?.type),
            ...toArray(rawModel?.tags),
            ...toArray(rawModel?.pipeline_tag),
            ...toArray(rawModel?.pipelineTag)
        ])
    };
}

function inferVisionCapability(id, name, modalities) {
    const corpus = `${normalizeToken(id)} ${normalizeToken(name)} ${modalities.input.join(' ')} ${modalities.output.join(' ')} ${modalities.hints.join(' ')}`;

    if (modalities.input.some(item => item.includes('image'))) {
        return true;
    }

    return /vision|vlm|multimodal|image-text-to-text|pixtral|llava|aya-vision|smolvlm|internvl|molmo|maverick|scout|gpt-4o|gpt-4\.1|4\.6v|4\.5v|qwen[\w.-]*-vl|llama-3\.2-(11b|90b)-vision|glm-4v|gemma-3|phi-4-multimodal|kosmos|neva|vila/.test(corpus);
}

function inferTextCapability(id, name, modalities) {
    const corpus = `${normalizeToken(id)} ${normalizeToken(name)} ${modalities.input.join(' ')} ${modalities.output.join(' ')} ${modalities.hints.join(' ')}`;

    if (modalities.output.length > 0 && !modalities.output.some(item => item.includes('text'))) {
        return false;
    }

    return !/embedding|rerank|re-rank|moderat|whisper|tts|speech|transcri|audio-only|image-generation|diffusion/.test(corpus);
}

function normalizeModel(rawModel, source = 'live') {
    if (!rawModel) return null;

    const id = String(rawModel.id || rawModel.model || rawModel.name || rawModel.slug || '').trim();
    if (!id) return null;

    const name = String(rawModel.name || rawModel.display_name || rawModel.label || id).trim();
    const modalities = getModalities(rawModel);
    const vision = inferVisionCapability(id, name, modalities);
    const textCapable = inferTextCapability(id, name, modalities);

    return {
        id,
        name,
        type: vision ? 'vision' : 'text',
        vision,
        textCapable,
        source,
        contextLength: rawModel.context_length || rawModel.context_window || rawModel.max_context_length || rawModel.max_input_tokens || null,
        raw: rawModel
    };
}

function normalizeStaticModels(models = []) {
    return models
        .map(model => normalizeModel(model, 'fallback'))
        .filter(Boolean);
}

function dedupeModels(models = []) {
    const byId = new Map();

    for (const model of models) {
        const key = normalizeToken(model.id);
        const existing = byId.get(key);

        if (!existing || (existing.source !== 'live' && model.source === 'live')) {
            byId.set(key, model);
        }
    }

    return [...byId.values()];
}

function matchPreference(modelId, preference) {
    const normalizedId = normalizeToken(modelId);
    const normalizedPreference = normalizeToken(preference);

    return normalizedId === normalizedPreference ||
        normalizedId.includes(normalizedPreference) ||
        normalizedPreference.includes(normalizedId);
}

function looksFreeModel(model) {
    const pricing = model?.raw?.pricing || {};
    const promptCost = coerceNumber(pricing.prompt ?? pricing.input);
    const completionCost = coerceNumber(pricing.completion ?? pricing.output);

    if (promptCost === 0 && completionCost === 0) {
        return true;
    }

    return normalizeToken(model?.id).includes(':free');
}

function scoreModel(task, model, config) {
    const corpus = `${normalizeToken(model.id)} ${normalizeToken(model.name)}`;
    let score = 0;

    if (task === 'vision') {
        if (model.vision) score += 100;
        if (/gemini|vision|vl|pixtral|llava|aya-vision|smolvlm|internvl|molmo|maverick|scout|gpt-4o|gpt-4\.1|4\.6v|4\.5v/.test(corpus)) {
            score += 35;
        }
        if (/flash|mini|lite|haiku|turbo|scout|air|flashx/.test(corpus)) {
            score += 40; // strong preference for fast models (was 10)
        }
        // Penalize heavy reasoning models for vision OCR — they are slow and
        // overkill for manga translation. We prefer fast flash-class models.
        if (/opus|sonnet|pro(?!-agent)|ultra|gpt-4\b|o1\b|o3\b|r1\b|thinking|reason/.test(corpus)) {
            score -= 35;
        }
    } else {
        if (model.textCapable !== false) score += 100;
        if (/flash|mini|instant|haiku|instruct|versatile|chat|scout/.test(corpus)) {
            score += 25;
        }
        if (/reasoning|r1/.test(corpus)) {
            score -= 10;
        }
    }

    if (looksFreeModel(model)) {
        score += 20;
    }

    if (/preview|experimental|exp/.test(corpus)) {
        score -= 20;
    }

    const contextLength = coerceNumber(model.contextLength);
    if (contextLength) {
        score += Math.min(contextLength / 200000, 10);
    }

    if (typeof config.rankModel === 'function') {
        score += config.rankModel(task, model);
    }

    return score;
}

function getCandidatePool(task, models) {
    if (task === 'vision') {
        return models.filter(model => model.vision);
    }

    return models.filter(model => model.textCapable !== false);
}

function formatImageData(imageBase64) {
    if (!imageBase64) return imageBase64;
    return imageBase64.startsWith('data:') ? imageBase64 : `data:image/png;base64,${imageBase64}`;
}

function extractTextFromMessage(content) {
    if (typeof content === 'string') {
        return content.trim();
    }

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

function extractChatContent(payload) {
    const choice = payload?.choices?.[0];
    if (choice?.message?.content !== undefined) {
        return extractTextFromMessage(choice.message.content);
    }

    if (choice?.delta?.content !== undefined) {
        return extractTextFromMessage(choice.delta.content);
    }

    if (payload?.output_text) {
        return String(payload.output_text).trim();
    }

    return '';
}

export function createOpenAiCompatibleProvider(config) {
    const staticModels = normalizeStaticModels(config.fallbackModels || []);

    function getStaticCandidateModels(task) {
        const pool = staticModels.filter(model => (task === 'vision' ? model.vision : model.textCapable !== false));
        const ordered = [];
        const seen = new Set();
        const preferences = config.preferredModels?.[task] || [];

        for (const preference of preferences) {
            const matched = pool.find(model => matchPreference(model.id, preference));
            if (matched && !seen.has(normalizeToken(matched.id))) {
                ordered.push(matched.id);
                seen.add(normalizeToken(matched.id));
            }
        }

        pool
            .sort((left, right) => scoreModel(task, right, config) - scoreModel(task, left, config))
            .forEach(model => {
                const key = normalizeToken(model.id);
                if (!seen.has(key)) {
                    ordered.push(model.id);
                    seen.add(key);
                }
            });

        return ordered;
    }

    async function loadModels(apiKey, { forceRefresh = false } = {}) {
        const trimmedKey = String(apiKey || '').trim();
        if (!trimmedKey) {
            throw new Error('API key is required');
        }

        const cacheKey = getCacheKey(config.id, trimmedKey);
        const cached = MODEL_CACHE.get(cacheKey);

        if (!forceRefresh && cached && (Date.now() - cached.fetchedAt) < MODEL_CACHE_TTL_MS) {
            return cached;
        }

        let liveModels = [];
        let usedLiveModels = false;
        const modelEndpoints = resolveEndpointList(config.modelsEndpoint, trimmedKey);

        if (modelEndpoints.length > 0) {
            // Fetch endpoints concurrently and take the first that returns
            // live models. This cuts cold-start latency when a provider has
            // multiple model endpoints (e.g. GLM global + coding).
            const results = await Promise.allSettled(
                modelEndpoints.map(endpoint => requestJson(endpoint, {
                    method: 'GET',
                    headers: {
                        'Authorization': `Bearer ${trimmedKey}`,
                        ...(typeof config.getHeaders === 'function' ? config.getHeaders(trimmedKey) : {})
                    }
                }))
            );

            for (const res of results) {
                if (res.status !== 'fulfilled') continue;
                const items = Array.isArray(res.value)
                    ? res.value
                    : res.value.data || res.value.models || res.value.results || [];
                const models = dedupeModels(items.map(item => normalizeModel(item, 'live')).filter(Boolean));
                if (models.length > 0) {
                    liveModels = models;
                    usedLiveModels = true;
                    break;
                }
            }

            // If every endpoint failed with an auth error, propagate it.
            if (!usedLiveModels && results.every(r => r.status === 'rejected' && isAuthError(r.reason))) {
                throw results.find(r => r.status === 'rejected').reason;
            }
        }

        const models = dedupeModels([
            ...liveModels,
            ...staticModels
        ]);

        const result = {
            models,
            usedLiveModels,
            fetchedAt: Date.now()
        };

        MODEL_CACHE.set(cacheKey, result);
        return result;
    }

    async function resolveCandidateModels(task, apiKey, requestedModelId = 'auto') {
        const trimmedRequestedModelId = String(requestedModelId || '').trim();
        if (trimmedRequestedModelId && trimmedRequestedModelId !== 'auto') {
            return [trimmedRequestedModelId];
        }

        const { models } = await loadModels(apiKey);
        const pool = getCandidatePool(task, models);
        const livePool = pool.filter(model => model.source === 'live');
        const fallbackPool = pool.filter(model => model.source !== 'live');
        
        // Filter out models on cooldown (recently failed)
        const now = Date.now();
        const poolFiltered = pool.filter(model => {
            const cooldownKey = `${config.id}:${normalizeToken(model.id)}`;
            const cooldownUntil = FAILED_MODEL_COOLDOWN.get(cooldownKey);
            if (cooldownUntil && now < cooldownUntil) {
                return false; // skip this model, still on cooldown
            }
            return true;
        });

        const livePoolFiltered = poolFiltered.filter(model => model.source === 'live');
        const fallbackPoolFiltered = poolFiltered.filter(model => model.source !== 'live');

        const ordered = [];
        const seen = new Set();
        const preferences = config.preferredModels?.[task] || [];

        for (const preference of preferences) {
            const matched = livePoolFiltered.find(model => matchPreference(model.id, preference)) ||
                fallbackPoolFiltered.find(model => matchPreference(model.id, preference));
            if (matched && !seen.has(normalizeToken(matched.id))) {
                ordered.push(matched.id);
                seen.add(normalizeToken(matched.id));
            }
        }

        livePoolFiltered
            .sort((left, right) => scoreModel(task, right, config) - scoreModel(task, left, config))
            .forEach(model => {
                const key = normalizeToken(model.id);
                if (!seen.has(key)) {
                    ordered.push(model.id);
                    seen.add(key);
                }
            });

        fallbackPoolFiltered
            .sort((left, right) => scoreModel(task, right, config) - scoreModel(task, left, config))
            .forEach(model => {
                const key = normalizeToken(model.id);
                if (!seen.has(key)) {
                    ordered.push(model.id);
                    seen.add(key);
                }
            });

        const fallbackPreferences = staticModels
            .filter(model => (task === 'vision' ? model.vision : model.textCapable !== false))
            .map(model => model.id);

        for (const fallbackId of fallbackPreferences) {
            const key = normalizeToken(fallbackId);
            if (!seen.has(key)) {
                // Check cooldown for fallback models too
                const cooldownKey = `${config.id}:${key}`;
                const cooldownUntil = FAILED_MODEL_COOLDOWN.get(cooldownKey);
                if (!cooldownUntil || now >= cooldownUntil) {
                    ordered.push(fallbackId);
                    seen.add(key);
                }
            }
        }

        return ordered;
    }

    async function requestChatCompletion(apiKey, model, messages, task) {
        const trimmedKey = String(apiKey).trim();
        const chatEndpoints = resolveEndpointList(config.chatEndpoint, trimmedKey);
        const maxTokens = task === 'vision'
            ? (config.visionMaxTokens || Math.min(config.maxTokens || DEFAULT_TEXT_MAX_TOKENS, DEFAULT_VISION_MAX_TOKENS))
            : (config.maxTokens || DEFAULT_TEXT_MAX_TOKENS);

        // Adaptive timeout: fast models (flash/mini/lite) get a shorter
        // budget so a slow response fails fast and the fallback chain can
        // move on quickly. Heavy/reasoning models keep the full budget.
        // NOTE: vision OCR of a manga page with many bubbles realistically
        // takes 25-70s even on fast models when the provider is congested.
        // 90s is a safe cap that avoids aborting legitimate in-progress
        // responses (which would otherwise cause model-switching and
        // inconsistent geometry between requests).
        const baseTimeout = task === 'vision'
            ? (config.visionTimeoutMs || DEFAULT_VISION_TIMEOUT_MS)
            : (config.requestTimeoutMs || DEFAULT_TEXT_TIMEOUT_MS);
        const modelCorpus = normalizeToken(model);
        const isFastModel = /flash|mini|lite|haiku|turbo|air|scout|instant|flashx/.test(modelCorpus);
        const timeoutMs = (task === 'vision' && isFastModel)
            ? Math.min(baseTimeout, 90000) // cap fast vision models at 90s
            : baseTimeout;

        if (!chatEndpoints.length) {
            throw new Error(`${config.label}: Chat endpoint is not configured`);
        }

        let lastError = null;

        for (const endpoint of chatEndpoints) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

            try {
                const payload = await requestJson(endpoint, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${trimmedKey}`,
                        ...(typeof config.getHeaders === 'function' ? config.getHeaders(trimmedKey) : {})
                    },
                    signal: controller.signal,
                    body: JSON.stringify({
                        model,
                        messages,
                        stream: false,
                        // Vision OCR must be DETERMINISTIC so the same image
                        // always yields the same box geometry regardless of
                        // when the request is made. temperature 0 disables
                        // sampling variance.
                        temperature: task === 'vision' ? 0 : 0.3,
                        max_tokens: maxTokens
                    })
                });
                clearTimeout(timeoutId);

                const content = extractChatContent(payload);
                if (!content) {
                    const error = new Error(`${config.label}: Empty response from ${model}`);
                    error.status = 502;
                    throw error;
                }

                return content;
            } catch (error) {
                if (error?.name === 'AbortError') {
                    const timeoutError = new Error(`${config.label}: ${task === 'vision' ? 'Vision' : 'Chat'} request timed out`);
                    timeoutError.status = 408;
                    lastError = timeoutError;
                } else {
                    lastError = error;
                }
            } finally {
                clearTimeout(timeoutId);
            }
        }

        throw lastError || new Error(`${config.label}: Request failed for ${model}`);
    }

    async function runTask(task, apiKey, requestedModelId, buildMessages) {
        let lastError = null;
        const strictModel = requestedModelId && requestedModelId !== 'auto';
        const tried = new Set();
        const workingModelKey = getWorkingModelKey(config.id, apiKey, task);
        const cachedWorkingModel = strictModel ? null : LAST_WORKING_MODEL.get(workingModelKey);

        async function tryCandidate(model) {
            const normalized = normalizeToken(model);
            if (!model || tried.has(normalized)) {
                return null;
            }

            tried.add(normalized);

            // Skip if this model is on cooldown from a recent failure (unless
            // the caller explicitly requested this specific model).
            if (!strictModel) {
                const cooldownKey = `${config.id}:${normalized}`;
                const cooldownUntil = FAILED_MODEL_COOLDOWN.get(cooldownKey);
                if (cooldownUntil && Date.now() < cooldownUntil) {
                    return null;
                }
            }

            try {
                const result = await requestChatCompletion(apiKey, model, buildMessages(model), task);
                LAST_WORKING_MODEL.set(workingModelKey, model);
                // Clear any prior cooldown for this model since it just succeeded.
                FAILED_MODEL_COOLDOWN.delete(`${config.id}:${normalized}`);
                return result;
            } catch (error) {
                lastError = error;
                if (strictModel || !shouldTryNextModel(error)) {
                    throw error;
                }
                // Adaptive cooldown based on error type:
                // - Heavy rate limit (429/overload): longer cooldown so we
                //   don't hammer a throttled model.
                // - Light quota / model not found: shorter cooldown.
                // - Network/timeout: short cooldown, may be transient.
                if (isRateLimitError(error)) {
                    const severity = getRateLimitSeverity(error);
                    const cooldownMs = severity === 'heavy'
                        ? FAILED_MODEL_COOLDOWN_HEAVY_MS
                        : FAILED_MODEL_COOLDOWN_MS;
                    FAILED_MODEL_COOLDOWN.set(`${config.id}:${normalized}`, Date.now() + cooldownMs);
                } else if (isModelError(error) || error?.status === 502 || error?.status === 408) {
                    FAILED_MODEL_COOLDOWN.set(`${config.id}:${normalized}`, Date.now() + FAILED_MODEL_COOLDOWN_MS);
                }
                return null;
            }
        }

        if (cachedWorkingModel) {
            const cachedResult = await tryCandidate(cachedWorkingModel);
            if (cachedResult) {
                return cachedResult;
            }
        }

        if (!strictModel) {
            for (const model of getStaticCandidateModels(task)) {
                const quickResult = await tryCandidate(model);
                if (quickResult) {
                    return quickResult;
                }
            }
        }

        const candidates = await resolveCandidateModels(task, apiKey, requestedModelId);
        if (!candidates.length) {
            throw new Error(`${config.label}: No ${task} model available`);
        }

        for (const model of candidates) {
            const result = await tryCandidate(model);
            if (result) {
                return result;
            }
        }

        throw lastError || new Error(`${config.label}: No working ${task} model found`);
    }

    async function checkConnection(apiKey) {
        const trimmedKey = String(apiKey || '').trim();
        if (!trimmedKey) {
            return {
                ok: false,
                kind: 'missing',
                message: 'API key is required',
                models: [],
                usedLiveModels: false
            };
        }

        let models = [];
        let usedLiveModels = false;

        try {
            const modelSnapshot = await loadModels(trimmedKey, { forceRefresh: true });
            models = modelSnapshot.models || [];
            usedLiveModels = modelSnapshot.usedLiveModels === true;
        } catch (error) {
            if (isAuthError(error)) {
                return {
                    ok: false,
                    kind: 'auth',
                    message: error.message,
                    models: [],
                    usedLiveModels: false
                };
            }
        }

        try {
            await runTask('text', trimmedKey, 'auto', () => ([
                {
                    role: 'system',
                    content: 'Reply with the exact word OK.'
                },
                {
                    role: 'user',
                    content: 'OK'
                }
            ]));

            return {
                ok: true,
                kind: 'ok',
                message: '',
                models,
                usedLiveModels
            };
        } catch (error) {
            if (isAuthError(error)) {
                return {
                    ok: false,
                    kind: 'auth',
                    message: error.message,
                    models,
                    usedLiveModels
                };
            }

            if (isBillingError(error)) {
                return {
                    ok: true,
                    kind: 'billing',
                    message: error.message,
                    models,
                    usedLiveModels
                };
            }

            if (isRateLimitError(error)) {
                return {
                    ok: true,
                    kind: 'rate_limit',
                    message: error.message,
                    models,
                    usedLiveModels
                };
            }

            if (isModelError(error)) {
                return {
                    ok: true,
                    kind: 'model',
                    message: error.message,
                    models,
                    usedLiveModels
                };
            }

            if (models.length > 0) {
                return {
                    ok: true,
                    kind: 'partial',
                    message: error.message,
                    models,
                    usedLiveModels
                };
            }

            return {
                ok: false,
                kind: 'unknown',
                message: error.message,
                models,
                usedLiveModels
            };
        }
    }

    return {
        supportsVision: config.supportsVision === true,

        async fetchModels(apiKey) {
            const { models } = await loadModels(apiKey, { forceRefresh: true });
            return models.map(model => ({
                id: model.id,
                name: model.name,
                type: model.type,
                vision: model.vision,
                source: model.source
            }));
        },

        async translate(text, targetLang, modelId, apiKey, sourceLang = 'auto') {
            const prompt = TRANSLATION_PROMPT(text, targetLang, sourceLang);

            return runTask('text', apiKey, modelId, () => ([
                {
                    role: 'system',
                    content: 'You are a professional translator. Translate accurately and only return the translation.'
                },
                {
                    role: 'user',
                    content: prompt
                }
            ]));
        },

        async checkConnection(apiKey) {
            return checkConnection(apiKey);
        },

        async validateApiKey(apiKey) {
            const probe = await checkConnection(apiKey);
            return probe.ok;
        },

        async vision(imageBase64, prompt, apiKey, modelId = 'auto') {
            if (config.supportsVision !== true) {
                throw new Error(`${config.label} does not support vision/OCR`);
            }

            return runTask('vision', apiKey, modelId, () => ([
                {
                    role: 'system',
                    content: VISION_SYSTEM_PROMPT
                },
                {
                    role: 'user',
                    content: [
                        { type: 'text', text: prompt },
                        { type: 'image_url', image_url: { url: formatImageData(imageBase64) } }
                    ]
                }
            ]));
        },

        clearCache(apiKey = null) {
            if (!apiKey) {
                for (const key of [...MODEL_CACHE.keys()]) {
                    if (key.startsWith(`${config.id}:`)) {
                        MODEL_CACHE.delete(key);
                    }
                }
                for (const key of [...LAST_WORKING_MODEL.keys()]) {
                    if (key.startsWith(`${config.id}:`)) {
                        LAST_WORKING_MODEL.delete(key);
                    }
                }
                return;
            }

            MODEL_CACHE.delete(getCacheKey(config.id, apiKey));
            for (const key of [...LAST_WORKING_MODEL.keys()]) {
                if (key.startsWith(`${config.id}:`) && key.includes(`:${String(apiKey || '').trim()}`)) {
                    LAST_WORKING_MODEL.delete(key);
                }
            }
        }
    };
}

export function classifyProviderError(error) {
    if (isAuthError(error)) return 'auth';
    if (isBillingError(error)) return 'billing';
    if (isRateLimitError(error)) return 'rate_limit';
    if (isModelError(error)) return 'model';
    return 'unknown';
}

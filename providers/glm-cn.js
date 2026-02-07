// GLM China Provider (Zhipu AI China) - with Fallback Models
// API Endpoint: https://open.bigmodel.cn/api/paas/v4

import { TRANSLATION_PROMPT } from '../utils/constants.js';

const API_ENDPOINT = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
const MODELS_ENDPOINT = 'https://open.bigmodel.cn/api/paas/v4/models';

// Fallback models for GLM China
const FALLBACK_TEXT_MODEL = 'GLM-4-Flash';
const FALLBACK_VISION_MODEL = 'glm-4v';

/**
 * Fetch all available models from GLM China
 * @param {string} apiKey - API key
 * @returns {Promise<Array>} Array of model objects
 */
export async function fetchModels(apiKey) {
    if (!apiKey) {
        console.warn('[GLM-CN] No API key provided');
        return [];
    }

    try {
        const response = await fetch(MODELS_ENDPOINT, {
            headers: { 
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
            }
        });

        if (!response.ok) {
            console.warn(`[GLM-CN] Models endpoint not available: HTTP ${response.status}`);
            return [];
        }

        const data = await response.json();
        const models = data.data || [];
        
        console.log(`[GLM-CN] Fetched ${models.length} models`);
        return models;
    } catch (error) {
        console.warn('[GLM-CN] Error fetching models:', error.message);
        return [];
    }
}

export async function translate(text, targetLang, modelId, apiKey, sourceLang = 'auto') {
    if (!apiKey) {
        throw new Error('API key is required');
    }

    const model = modelId || FALLBACK_TEXT_MODEL;

    const prompt = TRANSLATION_PROMPT(text, targetLang, sourceLang);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);

    try {
        const response = await fetch(API_ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`
            },
            body: JSON.stringify({
                model: model,
                messages: [
                    {
                        role: 'system',
                        content: 'You are a professional translator. Translate accurately. Only output the translation.'
                    },
                    {
                        role: 'user',
                        content: prompt
                    }
                ],
                temperature: 0.3,
                max_tokens: 4096
            }),
            signal: controller.signal
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            const errorMsg = error.error?.message || `HTTP ${response.status}`;
            throw new Error(`GLM-CN: ${errorMsg}`);
        }

        const data = await response.json();

        if (!data.choices?.[0]?.message?.content) {
            throw new Error('GLM-CN: Invalid response format');
        }

        return data.choices[0].message.content.trim();

    } catch (error) {
        clearTimeout(timeoutId);
        if (error.name === 'AbortError') {
            throw new Error('GLM-CN: Request timeout');
        }
        throw error;
    }
}

export async function validateApiKey(apiKey) {
    try {
        // Try to fetch models first
        const models = await fetchModels(apiKey);
        if (models.length > 0) return true;
        
        // Try simple translation
        await translate('Hi', 'id', FALLBACK_TEXT_MODEL, apiKey, 'en');
        return true;
    } catch (error) {
        console.error('[GLM-CN] Validation error:', error.message);
        // If model not found, API key might still be valid
        if (error.message.includes('model') || error.message.includes('Model')) {
            return true;
        }
        return false;
    }
}

export async function vision(imageBase64, prompt, apiKey, modelId = null) {
    if (!apiKey) throw new Error('API key is required');

    const model = modelId || FALLBACK_VISION_MODEL;
    
    console.log(`[GLM-CN] Vision using model: ${model}`);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 60000);

    try {
        const response = await fetch(API_ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`
            },
            body: JSON.stringify({
                model: model,
                messages: [
                    {
                        role: 'user',
                        content: [
                            { 
                                type: 'image_url', 
                                image_url: { 
                                    url: imageBase64.startsWith('data:') ? imageBase64 : `data:image/jpeg;base64,${imageBase64}`
                                } 
                            },
                            { type: 'text', text: prompt }
                        ]
                    }
                ],
                temperature: 0.1,
                max_tokens: 4096
            }),
            signal: controller.signal
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            const errorMsg = error.error?.message || `HTTP ${response.status}`;
            throw new Error(`GLM-CN Vision: ${errorMsg}`);
        }

        const data = await response.json();

        if (!data.choices?.[0]?.message?.content) {
            throw new Error('GLM-CN Vision: Empty response');
        }

        return data.choices[0].message.content;

    } catch (error) {
        clearTimeout(timeoutId);
        if (error.name === 'AbortError') {
            throw new Error('GLM-CN Vision: Timeout');
        }
        throw error;
    }
}

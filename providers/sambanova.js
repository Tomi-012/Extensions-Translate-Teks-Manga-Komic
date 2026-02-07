// SambaNova Provider - with Fallback Models
// API Endpoint: https://api.sambanova.ai/v1

import { TRANSLATION_PROMPT } from '../utils/constants.js';

const API_ENDPOINT = 'https://api.sambanova.ai/v1/chat/completions';
const MODELS_ENDPOINT = 'https://api.sambanova.ai/v1/models';

// Fallback models for SambaNova
const FALLBACK_TEXT_MODEL = 'Meta-Llama-3.1-405B-Instruct';
const FALLBACK_VISION_MODEL = 'Llama-3.2-11B-Vision-Instruct';

/**
 * Fetch all available models from SambaNova
 * @param {string} apiKey - API key
 * @returns {Promise<Array>} Array of model objects
 */
export async function fetchModels(apiKey) {
    if (!apiKey) {
        console.warn('[SambaNova] No API key provided');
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
            console.warn(`[SambaNova] Failed to fetch models: HTTP ${response.status}`);
            return [];
        }

        const data = await response.json();
        const models = data.data || [];
        
        console.log(`[SambaNova] Fetched ${models.length} models`);
        return models;
    } catch (error) {
        console.warn('[SambaNova] Error fetching models:', error.message);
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
            throw new Error(`SambaNova: ${errorMsg}`);
        }

        const data = await response.json();

        if (!data.choices?.[0]?.message?.content) {
            throw new Error('SambaNova: Invalid response format');
        }

        return data.choices[0].message.content.trim();

    } catch (error) {
        clearTimeout(timeoutId);
        if (error.name === 'AbortError') {
            throw new Error('SambaNova: Request timeout');
        }
        throw error;
    }
}

export async function validateApiKey(apiKey) {
    try {
        // Try to fetch models as validation
        const models = await fetchModels(apiKey);
        if (models.length > 0) return true;
        
        // Try a simple translation
        await translate('Hi', 'id', FALLBACK_TEXT_MODEL, apiKey, 'en');
        return true;
    } catch (error) {
        console.error('[SambaNova] Validation error:', error.message);
        return false;
    }
}

export async function vision(imageBase64, prompt, apiKey, modelId = null) {
    if (!apiKey) throw new Error('API key is required');

    const model = modelId || FALLBACK_VISION_MODEL;
    
    console.log(`[SambaNova] Vision using model: ${model}`);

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
                            { type: 'text', text: prompt },
                            { 
                                type: 'image_url', 
                                image_url: { 
                                    url: imageBase64.startsWith('data:') ? imageBase64 : `data:image/jpeg;base64,${imageBase64}`
                                } 
                            }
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
            throw new Error(`SambaNova Vision: ${errorMsg}`);
        }

        const data = await response.json();
        const content = data.choices?.[0]?.message?.content;

        if (!content) {
            throw new Error('SambaNova Vision: Empty response');
        }

        return content;

    } catch (error) {
        clearTimeout(timeoutId);
        if (error.name === 'AbortError') {
            throw new Error('SambaNova Vision: Timeout');
        }
        throw error;
    }
}

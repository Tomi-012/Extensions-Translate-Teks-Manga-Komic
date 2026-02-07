// OpenRouter Provider - with Fallback Models
// API Endpoint: https://openrouter.ai/api/v1

import { TRANSLATION_PROMPT } from '../utils/constants.js';

const API_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const MODELS_ENDPOINT = 'https://openrouter.ai/api/v1/models';

// Fallback models for OpenRouter (free tier options)
const FALLBACK_TEXT_MODELS = [
    'google/gemini-2.0-flash-exp:free',
    'google/gemini-flash-1.5-8b-exp:free',
    'meta-llama/llama-3.3-70b-instruct:free'
];

const FALLBACK_VISION_MODELS = [
    'google/gemini-2.0-flash-exp:free',
    'google/gemini-flash-1.5-8b-exp:free',
    'meta-llama/llama-3.2-90b-vision-instruct:free'
];

/**
 * Fetch all available models from OpenRouter
 * @param {string} apiKey - API key
 * @returns {Promise<Array>} Array of model objects
 */
export async function fetchModels(apiKey) {
    if (!apiKey) {
        console.warn('[OpenRouter] No API key provided');
        return [];
    }

    try {
        const response = await fetch(MODELS_ENDPOINT, {
            headers: { 
                'Authorization': `Bearer ${apiKey}`,
                'HTTP-Referer': 'https://screen-translator.com',
                'X-Title': 'Screen Translator Pro'
            }
        });

        if (!response.ok) {
            console.warn(`[OpenRouter] Failed to fetch models: HTTP ${response.status}`);
            return [];
        }

        const data = await response.json();
        const models = data.data || [];
        
        console.log(`[OpenRouter] Fetched ${models.length} models`);
        return models;
    } catch (error) {
        console.warn('[OpenRouter] Error fetching models:', error.message);
        return [];
    }
}

export async function translate(text, targetLang, modelId, apiKey, sourceLang = 'auto') {
    if (!apiKey) {
        throw new Error('API key is required');
    }

    // Use provided model or fallback list
    const modelsToTry = modelId ? [modelId] : FALLBACK_TEXT_MODELS;

    const prompt = TRANSLATION_PROMPT(text, targetLang, sourceLang);
    let lastError = null;

    for (const model of modelsToTry) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30000);

        try {
            const response = await fetch(API_ENDPOINT, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${apiKey}`,
                    'HTTP-Referer': 'https://screen-translator.com',
                    'X-Title': 'Screen Translator Pro'
                },
                body: JSON.stringify({
                    model: model,
                    messages: [
                        {
                            role: 'system',
                            content: 'You are a professional translator. Translate accurately while preserving meaning. Only output the translation.'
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
                const errorMsg = error.error?.message || error.message || `HTTP ${response.status}`;
                
                // Skip to next model if this one fails
                if (modelsToTry.length > 1) {
                    console.warn(`[OpenRouter] Model ${model} failed: ${errorMsg}, trying next...`);
                    lastError = new Error(errorMsg);
                    continue;
                }
                throw new Error(`OpenRouter: ${errorMsg}`);
            }

            const data = await response.json();

            if (!data.choices?.[0]?.message?.content) {
                throw new Error('OpenRouter: Invalid response format');
            }

            console.log(`[OpenRouter] Successfully used model: ${model}`);
            return data.choices[0].message.content.trim();

        } catch (error) {
            clearTimeout(timeoutId);
            if (error.name === 'AbortError') {
                throw new Error('OpenRouter: Request timeout');
            }
            
            // If it's the last model, throw error
            if (model === modelsToTry[modelsToTry.length - 1]) {
                throw error;
            }
            
            lastError = error;
            console.warn(`[OpenRouter] Model ${model} error: ${error.message}, trying fallback...`);
        }
    }

    throw lastError || new Error('OpenRouter: All models failed');
}

export async function validateApiKey(apiKey) {
    try {
        // Try to fetch models first
        const models = await fetchModels(apiKey);
        if (models.length > 0) return true;
        
        // Try a simple translation with fallback
        await translate('Hi', 'id', null, apiKey, 'en');
        return true;
    } catch {
        return false;
    }
}

export async function vision(imageBase64, prompt, apiKey, modelId = null) {
    if (!apiKey) throw new Error('API key is required');

    // Use provided model or fallback vision models
    const modelsToTry = modelId ? [modelId] : FALLBACK_VISION_MODELS;
    let lastError = null;

    for (const model of modelsToTry) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 60000);

        try {
            console.log(`[OpenRouter] Trying vision model: ${model}`);

            const response = await fetch(API_ENDPOINT, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${apiKey.trim()}`,
                    'HTTP-Referer': 'https://screen-translator.com',
                    'X-Title': 'Screen Translator Pro'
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
                const errorMsg = error.error?.message || error.message || `HTTP ${response.status}`;
                
                // Try next model if available
                if (modelsToTry.length > 1) {
                    console.warn(`[OpenRouter] Vision model ${model} failed: ${errorMsg}, trying next...`);
                    lastError = new Error(errorMsg);
                    continue;
                }
                throw new Error(errorMsg);
            }

            const data = await response.json();
            const content = data.choices?.[0]?.message?.content;

            if (!content) {
                throw new Error('Empty response');
            }

            console.log(`[OpenRouter] Vision success with model: ${model}`);
            return content;

        } catch (error) {
            clearTimeout(timeoutId);
            if (error.name === 'AbortError') {
                throw new Error('OpenRouter Vision: Timeout');
            }
            
            // If it's the last model, throw error
            if (model === modelsToTry[modelsToTry.length - 1]) {
                throw error;
            }
            
            lastError = error;
        }
    }

    throw lastError || new Error('OpenRouter Vision: All models failed');
}

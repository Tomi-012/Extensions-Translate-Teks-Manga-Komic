// Groq Provider - Fully Dynamic Model Selection with Fallback
// API Endpoint: https://api.groq.com/openai/v1

import { TRANSLATION_PROMPT } from '../utils/constants.js';

const API_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const MODELS_ENDPOINT = 'https://api.groq.com/openai/v1/models';

// Fallback models if API fetch fails
const FALLBACK_TEXT_MODEL = 'llama-3.3-70b-versatile';
const FALLBACK_VISION_MODEL = 'llama-3.2-90b-vision-preview';

/**
 * Fetch all available models from Groq
 * @param {string} apiKey - API key
 * @returns {Promise<Array>} Array of model objects
 */
export async function fetchModels(apiKey) {
    if (!apiKey) {
        console.warn('[Groq] No API key provided');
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
            console.warn(`[Groq] Failed to fetch models: HTTP ${response.status}`);
            return [];
        }

        const data = await response.json();
        const models = data.data || [];
        
        console.log(`[Groq] Fetched ${models.length} models`);
        return models;
    } catch (error) {
        console.warn('[Groq] Error fetching models:', error.message);
        return [];
    }
}

export async function translate(text, targetLang, modelId, apiKey, sourceLang = 'auto') {
    if (!apiKey) {
        throw new Error('API key is required');
    }

    // Use provided model or fallback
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
            throw new Error(`Groq: ${errorMsg}`);
        }

        const data = await response.json();

        if (!data.choices?.[0]?.message?.content) {
            throw new Error('Groq: Invalid response format');
        }

        return data.choices[0].message.content.trim();

    } catch (error) {
        clearTimeout(timeoutId);
        if (error.name === 'AbortError') {
            throw new Error('Groq: Request timeout');
        }
        throw error;
    }
}

export async function validateApiKey(apiKey) {
    try {
        // Try to fetch models as validation
        const models = await fetchModels(apiKey);
        if (models.length > 0) return true;
        
        // If no models returned, try a simple translation
        await translate('Hi', 'id', FALLBACK_TEXT_MODEL, apiKey, 'en');
        return true;
    } catch (error) {
        console.error('[Groq] Validation error:', error.message);
        return false;
    }
}

export async function vision(imageBase64, prompt, apiKey, modelId = null) {
    if (!apiKey) throw new Error('API key is required');

    // Use provided model or fallback vision model
    const model = modelId || FALLBACK_VISION_MODEL;

    console.log(`[Groq] Vision using model: ${model}`);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 60000);

    try {
        const response = await fetch(API_ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey.trim()}`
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
            
            // Jika model vision tidak tersedia, beri pesan error yang jelas
            if (errorMsg.includes('model') || response.status === 404) {
                throw new Error(`Vision model ${model} not available. Try using OpenRouter for vision tasks.`);
            }
            
            throw new Error(`Groq Vision: ${errorMsg}`);
        }

        const data = await response.json();
        const content = data.choices?.[0]?.message?.content;

        if (!content) {
            throw new Error('Groq Vision: Empty response');
        }

        return content;

    } catch (error) {
        clearTimeout(timeoutId);
        if (error.name === 'AbortError') {
            throw new Error('Groq Vision: Timeout');
        }
        throw error;
    }
}

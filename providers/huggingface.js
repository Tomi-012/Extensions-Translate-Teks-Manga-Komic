// Hugging Face Provider - with Fallback Models
// API Endpoint: https://api-inference.huggingface.co

import { LANGUAGES } from '../utils/constants.js';

const API_BASE = 'https://api-inference.huggingface.co/models';

// Fallback models for HuggingFace
const FALLBACK_TEXT_MODELS = [
    'google/gemma-2-2b-it',
    'meta-llama/Llama-3.2-1B-Instruct',
    'microsoft/Phi-3-mini-4k-instruct'
];

/**
 * Fetch available models from HuggingFace
 * @param {string} apiKey - API key
 * @returns {Promise<Array>} Array of model objects
 */
export async function fetchModels(apiKey) {
    // HuggingFace models API is limited, return fallback list
    // These are known working models for translation
    return [
        { id: 'google/gemma-2-2b-it', name: 'Gemma 2 2B' },
        { id: 'google/gemma-2-9b-it', name: 'Gemma 2 9B' },
        { id: 'meta-llama/Llama-3.2-1B-Instruct', name: 'Llama 3.2 1B' },
        { id: 'meta-llama/Llama-3.2-3B-Instruct', name: 'Llama 3.2 3B' },
        { id: 'microsoft/Phi-3-mini-4k-instruct', name: 'Phi-3 Mini' },
        { id: 'mistralai/Mistral-7B-Instruct-v0.3', name: 'Mistral 7B' }
    ];
}

export async function translate(text, targetLang, modelId, apiKey, sourceLang = 'auto') {
    if (!apiKey) {
        throw new Error('API key is required');
    }

    // Use provided model or try fallbacks
    const modelsToTry = modelId ? [modelId] : FALLBACK_TEXT_MODELS;
    
    const langName = LANGUAGES.find(l => l.code === targetLang)?.name || targetLang;
    const prompt = `Translate to ${langName}. Only output the translation:\n\n${text}`;

    let lastError = null;

    for (const model of modelsToTry) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 45000);

        try {
            console.log(`[HuggingFace] Trying model: ${model}`);

            const response = await fetch(`${API_BASE}/${model}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${apiKey}`
                },
                body: JSON.stringify({
                    inputs: prompt,
                    parameters: {
                        max_new_tokens: 2048,
                        temperature: 0.3,
                        return_full_text: false
                    }
                }),
                signal: controller.signal
            });

            clearTimeout(timeoutId);

            if (!response.ok) {
                const error = await response.json().catch(() => ({}));

                if (response.status === 503) {
                    console.warn(`[HuggingFace] Model ${model} loading...`);
                    lastError = new Error('Model loading, please try again');
                    continue; // Try next model
                }

                const errorMsg = error.error || `HTTP ${response.status}`;
                lastError = new Error(`HuggingFace: ${errorMsg}`);
                continue; // Try next model
            }

            const data = await response.json();

            let result;
            if (Array.isArray(data)) {
                result = data[0]?.generated_text;
            } else {
                result = data.generated_text;
            }

            if (!result) {
                lastError = new Error('HuggingFace: Invalid response format');
                continue;
            }

            // Clean output
            result = result.trim();
            if (result.includes(':\n\n')) {
                result = result.split(':\n\n').pop().trim();
            }

            return result;

        } catch (error) {
            clearTimeout(timeoutId);
            lastError = error;
            if (error.name === 'AbortError') {
                lastError = new Error('HuggingFace: Request timeout');
            }
            // Continue to next model
        }
    }

    // If all models failed
    throw lastError || new Error('HuggingFace: All models failed');
}

export async function validateApiKey(apiKey) {
    try {
        // Try each fallback model
        for (const model of FALLBACK_TEXT_MODELS) {
            try {
                await translate('Hi', 'id', model, apiKey, 'en');
                return true;
            } catch (error) {
                // Model loading is OK
                if (error.message.includes('loading')) return true;
                // Continue to next model
            }
        }
        return false;
    } catch {
        return false;
    }
}

// HuggingFace Inference API tidak support vision untuk model-model umum
// Vision memerlukan model khusus dan setup yang berbeda
export async function vision(imageBase64, prompt, apiKey, modelId = null) {
    throw new Error('HuggingFace provider does not support vision/OCR through Inference API. Please use OpenRouter, Groq, or other providers for manga/comic translation.');
}

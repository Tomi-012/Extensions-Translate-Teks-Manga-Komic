// Groq Provider - Complete Model List
// API: https://api.groq.com/openai/v1
// Docs: https://console.groq.com/docs/models

import { TRANSLATION_PROMPT } from '../utils/constants.js';

const API_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const MODELS_ENDPOINT = 'https://api.groq.com/openai/v1/models';

// ALL Groq Models (from documentation)
const ALL_MODELS = [
    // Production Models
    { id: 'llama-3.1-8b-instant', name: 'Llama 3.1 8B', type: 'text', speed: '560 TPS' },
    { id: 'llama-3.3-70b-versatile', name: 'Llama 3.3 70B', type: 'text', speed: '280 TPS' },
    { id: 'meta-llama/llama-guard-4-12b', name: 'Llama Guard 4 12B', type: 'text', speed: '1200 TPS' },
    { id: 'openai/gpt-oss-120b', name: 'GPT OSS 120B', type: 'text', speed: '500 TPS' },
    { id: 'openai/gpt-oss-20b', name: 'GPT OSS 20B', type: 'text', speed: '1000 TPS' },
    
    // Vision Models (Preview)
    { id: 'meta-llama/llama-4-maverick-17b-128e-instruct', name: 'Llama 4 Maverick', type: 'vision', vision: true },
    { id: 'meta-llama/llama-4-scout-17b-16e-instruct', name: 'Llama 4 Scout', type: 'vision', vision: true },
    { id: 'llama-3.2-90b-vision-preview', name: 'Llama 3.2 90B Vision', type: 'vision', vision: true },
    { id: 'llama-3.2-11b-vision-preview', name: 'Llama 3.2 11B Vision', type: 'vision', vision: true },
    { id: 'llama-3.2-1b-preview', name: 'Llama 3.2 1B', type: 'text' },
    { id: 'llama-3.2-3b-preview', name: 'Llama 3.2 3B', type: 'text' },
    
    // Other Models
    { id: 'moonshotai/kimi-k2-instruct-0905', name: 'Kimi K2', type: 'text' },
    { id: 'qwen/qwen3-32b', name: 'Qwen3 32B', type: 'text' },
    { id: 'whisper-large-v3', name: 'Whisper Large V3', type: 'audio' },
    { id: 'whisper-large-v3-turbo', name: 'Whisper Large V3 Turbo', type: 'audio' },
];

export async function fetchModels(apiKey) {
    if (!apiKey) return ALL_MODELS;
    
    try {
        const response = await fetch(MODELS_ENDPOINT, {
            headers: { 
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
            }
        });

        if (!response.ok) {
            console.warn(`[Groq] Using static model list`);
            return ALL_MODELS;
        }

        const data = await response.json();
        const apiModels = data.data || [];
        
        // Merge API models with our list
        const merged = apiModels.map(m => {
            const existing = ALL_MODELS.find(em => em.id === (m.id || m.model));
            return {
                id: m.id || m.model,
                name: existing?.name || (m.id || m.model).split('/').pop(),
                type: existing?.type || 'text',
                vision: existing?.vision || false,
                ...m
            };
        });
        
        return merged.length > 0 ? merged : ALL_MODELS;
    } catch (error) {
        console.warn('[Groq] Using static model list:', error.message);
        return ALL_MODELS;
    }
}

export async function translate(text, targetLang, modelId, apiKey, sourceLang = 'auto') {
    if (!apiKey) throw new Error('API key is required');

    const model = modelId || 'llama-3.3-70b-versatile';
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
                    { role: 'system', content: 'You are a professional translator. Translate accurately. Only output the translation.' },
                    { role: 'user', content: prompt }
                ],
                temperature: 0.3,
                max_tokens: 4096
            }),
            signal: controller.signal
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(`Groq: ${error.error?.message || `HTTP ${response.status}`}`);
        }

        const data = await response.json();
        if (!data.choices?.[0]?.message?.content) {
            throw new Error('Groq: Invalid response');
        }

        return data.choices[0].message.content.trim();
    } catch (error) {
        clearTimeout(timeoutId);
        throw error;
    }
}

export async function validateApiKey(apiKey) {
    try {
        const models = await fetchModels(apiKey);
        return models.length > 0;
    } catch {
        return false;
    }
}

export async function vision(imageBase64, prompt, apiKey, modelId = null) {
    if (!apiKey) throw new Error('API key is required');

    // Vision models available on Groq
    const visionModels = [
        'meta-llama/llama-4-maverick-17b-128e-instruct',
        'meta-llama/llama-4-scout-17b-16e-instruct',
        'llama-3.2-90b-vision-preview',
        'llama-3.2-11b-vision-preview'
    ];
    
    const model = modelId || visionModels[0];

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
                            { type: 'image_url', image_url: { url: imageBase64.startsWith('data:') ? imageBase64 : `data:image/jpeg;base64,${imageBase64}` } }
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
            throw new Error(`Groq Vision: ${error.error?.message || `HTTP ${response.status}`}`);
        }

        const data = await response.json();
        const content = data.choices?.[0]?.message?.content;
        if (!content) throw new Error('Empty response');
        return content;

    } catch (error) {
        clearTimeout(timeoutId);
        throw error;
    }
}

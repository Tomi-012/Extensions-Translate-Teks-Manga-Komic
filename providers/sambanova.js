// SambaNova Provider - Complete Model List
// API: https://api.sambanova.ai/v1
// Docs: https://docs.sambanova.ai/docs/en/models/sambacloud-models

import { TRANSLATION_PROMPT } from '../utils/constants.js';

const API_ENDPOINT = 'https://api.sambanova.ai/v1/chat/completions';
const MODELS_ENDPOINT = 'https://api.sambanova.ai/v1/models';

// ALL SambaNova Models (from documentation)
const ALL_MODELS = [
    // Production Models
    { id: 'DeepSeek-R1-0528', name: 'DeepSeek R1', type: 'text', context: '128k' },
    { id: 'DeepSeek-V3-0324', name: 'DeepSeek V3', type: 'text', context: '128k' },
    { id: 'DeepSeek-V3.1', name: 'DeepSeek V3.1', type: 'text', context: '128k' },
    { id: 'DeepSeek-R1-Distill-Llama-70B', name: 'DeepSeek R1 Distill 70B', type: 'text', context: '128k' },
    { id: 'Meta-Llama-3.3-70B-Instruct', name: 'Llama 3.3 70B', type: 'text', context: '128k' },
    { id: 'Meta-Llama-3.1-8B-Instruct', name: 'Llama 3.1 8B', type: 'text', context: '16k' },
    
    // Preview/Vision Models
    { id: 'Llama-4-Maverick-17B-128E-Instruct', name: 'Llama 4 Maverick', type: 'vision', vision: true, context: '128k' },
    { id: 'gpt-oss-120b', name: 'GPT OSS 120B', type: 'text', context: '128k' },
    { id: 'Qwen3-235B-A22B-Instruct-2507', name: 'Qwen3 235B', type: 'text', context: '64k' },
    { id: 'Qwen3-32B', name: 'Qwen3 32B', type: 'text', context: '8k' },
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
            console.warn(`[SambaNova] Using static model list`);
            return ALL_MODELS;
        }

        const data = await response.json();
        const apiModels = data.data || [];
        
        const merged = apiModels.map(m => {
            const existing = ALL_MODELS.find(em => em.id === (m.id || m.model));
            return {
                id: m.id || m.model,
                name: existing?.name || (m.id || m.model),
                type: existing?.type || 'text',
                vision: existing?.vision || false,
                ...m
            };
        });
        
        return merged.length > 0 ? merged : ALL_MODELS;
    } catch (error) {
        console.warn('[SambaNova] Using static model list:', error.message);
        return ALL_MODELS;
    }
}

export async function translate(text, targetLang, modelId, apiKey, sourceLang = 'auto') {
    if (!apiKey) throw new Error('API key is required');

    const model = modelId || 'Meta-Llama-3.3-70B-Instruct';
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
            throw new Error(`SambaNova: ${error.error?.message || `HTTP ${response.status}`}`);
        }

        const data = await response.json();
        if (!data.choices?.[0]?.message?.content) {
            throw new Error('SambaNova: Invalid response');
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

    // SambaNova vision models
    const visionModels = [
        'Llama-4-Maverick-17B-128E-Instruct'
    ];
    
    const model = modelId || visionModels[0];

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
            throw new Error(`SambaNova Vision: ${error.error?.message || `HTTP ${response.status}`}`);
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

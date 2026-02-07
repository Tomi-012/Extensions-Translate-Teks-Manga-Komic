// GLM China Provider (Zhipu AI China) - Complete Model List
// API: https://open.bigmodel.cn/api/paas/v4
// Docs: https://docs.bigmodel.cn/cn/guide/start/model-overview

import { TRANSLATION_PROMPT } from '../utils/constants.js';

const API_ENDPOINT = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
const MODELS_ENDPOINT = 'https://open.bigmodel.cn/api/paas/v4/models';

// ALL GLM China Models (from documentation)
const ALL_MODELS = [
    // Flagship Text Models
    { id: 'glm-4.7', name: 'GLM-4.7', type: 'text', context: '200k' },
    { id: 'glm-4.6', name: 'GLM-4.6', type: 'text', context: '200k' },
    { id: 'glm-4.5-air', name: 'GLM-4.5 Air', type: 'text', context: '128k' },
    { id: 'glm-4.5-airx', name: 'GLM-4.5 AirX', type: 'text', context: '128k' },
    
    // Vision Models
    { id: 'glm-4.6v', name: 'GLM-4.6V', type: 'vision', vision: true, context: '128k' },
    { id: 'glm-ocr', name: 'GLM-OCR', type: 'vision', vision: true },
    { id: 'glm-4.1v-thinking-flashx', name: 'GLM-4.1V Thinking FlashX', type: 'vision', vision: true, context: '64k' },
    { id: 'glm-4.6v-flash', name: 'GLM-4.6V Flash', type: 'vision', vision: true, context: '128k' },
    { id: 'glm-4.1v-thinking-flash', name: 'GLM-4.1V Thinking Flash', type: 'vision', vision: true, context: '64k' },
    { id: 'glm-4v-flash', name: 'GLM-4V Flash', type: 'vision', vision: true, context: '16k' },
    { id: 'autoglm-phone', name: 'AutoGLM Phone', type: 'vision', vision: true, context: '20k' },
    
    // Free Models
    { id: 'glm-4.7-flash', name: 'GLM-4.7 Flash (Free)', type: 'text', context: '200k' },
    { id: 'glm-4.5-flash', name: 'GLM-4.5 Flash (Free)', type: 'text', context: '128k' },
    { id: 'glm-4-flash-250414', name: 'GLM-4 Flash (Free)', type: 'text', context: '128k' },
    
    // Long Context
    { id: 'glm-4-long', name: 'GLM-4 Long', type: 'text', context: '1M' },
    { id: 'glm-4.7-flashx-250414', name: 'GLM-4.7 FlashX', type: 'text', context: '128k' },
    
    // Other Models
    { id: 'charglm-4', name: 'CharGLM-4', type: 'text', context: '8k' },
    { id: 'codegeex-4', name: 'CodeGeeX-4', type: 'text', context: '128k' },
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
            console.warn(`[GLM-CN] Using static model list`);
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
        console.warn('[GLM-CN] Using static model list:', error.message);
        return ALL_MODELS;
    }
}

export async function translate(text, targetLang, modelId, apiKey, sourceLang = 'auto') {
    if (!apiKey) throw new Error('API key is required');

    const model = modelId || 'glm-4.7-flash';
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
            throw new Error(`GLM-CN: ${error.error?.message || `HTTP ${response.status}`}`);
        }

        const data = await response.json();
        if (!data.choices?.[0]?.message?.content) {
            throw new Error('GLM-CN: Invalid response');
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

    const visionModels = [
        'glm-4.6v',
        'glm-ocr',
        'glm-4.6v-flash',
        'glm-4v-flash'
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
                            { 
                                type: 'image_url', 
                                image_url: { url: imageBase64.startsWith('data:') ? imageBase64 : `data:image/jpeg;base64,${imageBase64}` }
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
            throw new Error(`GLM-CN Vision: ${error.error?.message || `HTTP ${response.status}`}`);
        }

        const data = await response.json();
        if (!data.choices?.[0]?.message?.content) {
            throw new Error('GLM-CN Vision: Empty response');
        }

        return data.choices[0].message.content;

    } catch (error) {
        clearTimeout(timeoutId);
        throw error;
    }
}

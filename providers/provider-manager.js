// Provider Manager - Uses ALL available models from each provider

import * as glmCn from './glm-cn.js';
import * as glmGlobal from './glm-global.js';
import * as groq from './groq.js';
import * as sambanova from './sambanova.js';
import * as openrouter from './openrouter.js';
import * as huggingface from './huggingface.js';
import { PROVIDERS } from '../utils/constants.js';

const providerModules = {
    'glm-cn': glmCn,
    'glm-global': glmGlobal,
    'groq': groq,
    'sambanova': sambanova,
    'openrouter': openrouter,
    'huggingface': huggingface
};

// Model cache
const modelCache = new Map();
const CACHE_DURATION = 10 * 60 * 1000; // 10 minutes

/**
 * Get ALL available models from provider API
 */
export async function getAllModels(providerId, apiKey) {
    const cacheKey = `${providerId}_all_models`;
    const cached = modelCache.get(cacheKey);
    
    if (cached && (Date.now() - cached.timestamp) < CACHE_DURATION) {
        console.log(`[ProviderManager] Using cached models for ${providerId}: ${cached.models.length} models`);
        return cached.models;
    }

    const providerModule = providerModules[providerId];
    if (!providerModule || !providerModule.fetchModels) {
        return [];
    }

    try {
        const models = await providerModule.fetchModels(apiKey);
        if (models && models.length > 0) {
            console.log(`[ProviderManager] Fetched ${models.length} models from ${providerId}`);
            modelCache.set(cacheKey, { models, timestamp: Date.now() });
            return models;
        }
    } catch (error) {
        console.warn(`[ProviderManager] Failed to fetch models for ${providerId}:`, error.message);
    }
    
    return [];
}

/**
 * Select ANY available model (no filtering - use what API provides)
 */
function selectAnyModel(models, type = 'text') {
    if (!models || models.length === 0) return null;
    
    // For vision, prefer models with vision capability
    if (type === 'vision') {
        const visionKeywords = ['vision', 'vl', 'multimodal', 'gemini', 'claude-3', 'gpt-4o', 'llava', 'qwen-vl', 'glm-4v', '4v'];
        
        const visionModels = models.filter(model => {
            const id = (model.id || model.model || '').toLowerCase();
            return visionKeywords.some(kw => id.includes(kw.toLowerCase()));
        });
        
        if (visionModels.length > 0) {
            const selected = visionModels[0].id || visionModels[0].model;
            console.log(`[ProviderManager] Selected vision model: ${selected}`);
            return selected;
        }
    }
    
    // Return first available model
    const selected = models[0].id || models[0].model;
    console.log(`[ProviderManager] Selected model: ${selected}`);
    return selected;
}

/**
 * Check if provider has any models
 */
export function hasModels(providerId, models) {
    return models && models.length > 0;
}

/**
 * Check if provider supports vision with available models
 */
export function supportsVision(providerId, models) {
    if (!models || models.length === 0) return false;
    
    const visionKeywords = ['vision', 'vl', 'multimodal', 'gemini', 'claude-3', 'gpt-4o', 'llava', 'qwen-vl', 'glm-4v', '4v'];
    
    return models.some(model => {
        const id = (model.id || model.model || '').toLowerCase();
        return visionKeywords.some(kw => id.includes(kw.toLowerCase()));
    });
}

/**
 * Translate text
 */
export async function translate(providerId, text, targetLang, modelId, apiKey, sourceLang = 'auto') {
    const providerModule = providerModules[providerId];

    if (!providerModule) {
        throw new Error(`Unknown provider: ${providerId}`);
    }

    if (!apiKey) {
        throw new Error(`API key is required for ${providerId}`);
    }

    try {
        let effectiveModelId = modelId;
        
        // If auto, fetch and use any available model
        if (!modelId || modelId === 'auto') {
            const models = await getAllModels(providerId, apiKey);
            effectiveModelId = selectAnyModel(models, 'text');
            
            if (!effectiveModelId) {
                throw new Error(`No models available for ${providerId}. Check your API key.`);
            }
        }

        return await providerModule.translate(text, targetLang, effectiveModelId, apiKey, sourceLang);
    } catch (e) {
        console.error(`[ProviderManager] Translation error for ${providerId}:`, e);
        throw new Error(`Translation failed: ${e.message}`);
    }
}

/**
 * Perform Vision/OCR
 */
export async function vision(providerId, imageBase64, prompt, apiKey, modelId = 'auto') {
    const providerModule = providerModules[providerId];

    if (!providerModule) {
        throw new Error(`Unknown provider: ${providerId}`);
    }

    if (!providerModule.vision) {
        throw new Error(`Provider ${providerId} does not support vision/OCR`);
    }

    if (!apiKey) {
        throw new Error(`API key is required for ${providerId}`);
    }

    try {
        let effectiveModelId = modelId;
        
        // If auto, fetch and use any available vision model
        if (!modelId || modelId === 'auto') {
            const models = await getAllModels(providerId, apiKey);
            
            if (!supportsVision(providerId, models)) {
                const modelList = models.slice(0, 5).map(m => m.id || m.model).join(', ');
                throw new Error(`${providerId} tidak memiliki model vision. Model tersedia: ${modelList}. Gunakan OpenRouter untuk vision.`);
            }
            
            effectiveModelId = selectAnyModel(models, 'vision');
            
            if (!effectiveModelId) {
                throw new Error(`No vision models available for ${providerId}`);
            }
        }

        return await providerModule.vision(imageBase64, prompt, apiKey, effectiveModelId);
    } catch (e) {
        console.error(`[ProviderManager] Vision error for ${providerId}:`, e);
        
        if (e.message.includes('model') || e.message.includes('not found')) {
            throw new Error(`${providerId}: Model tidak tersedia. Coba provider lain (OpenRouter direkomendasikan).`);
        }
        if (e.message.includes('401') || e.message.includes('unauthorized')) {
            throw new Error(`${providerId}: API key tidak valid.`);
        }
        if (e.message.includes('429') || e.message.includes('rate limit')) {
            throw new Error(`${providerId}: Rate limit. Tunggu sebentar dan coba lagi.`);
        }
        
        throw e;
    }
}

/**
 * Get all providers
 */
export function getAllProviders() {
    return PROVIDERS;
}

/**
 * Get provider info
 */
export function getProviderInfo(providerId) {
    return Object.values(PROVIDERS).find(p => p.id === providerId) || null;
}

/**
 * Validate API key
 */
export async function validateApiKey(providerId, apiKey) {
    const providerModule = providerModules[providerId];

    if (!providerModule || !providerModule.validateApiKey) {
        return false;
    }

    try {
        return await providerModule.validateApiKey(apiKey);
    } catch (error) {
        console.error(`API key validation failed for ${providerId}:`, error);
        return false;
    }
}

/**
 * Clear model cache
 */
export function clearModelCache() {
    modelCache.clear();
}

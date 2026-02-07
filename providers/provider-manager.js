// Provider Manager - Unified interface for all AI providers
// Smart Auto Model Selection with Fallback Models

import * as glmCn from './glm-cn.js';
import * as glmGlobal from './glm-global.js';
import * as groq from './groq.js';
import * as sambanova from './sambanova.js';
import * as openrouter from './openrouter.js';
import * as huggingface from './huggingface.js';
import { PROVIDERS } from '../utils/constants.js';

// Map provider IDs to modules
const providerModules = {
    'glm-cn': glmCn,
    'glm-global': glmGlobal,
    'groq': groq,
    'sambanova': sambanova,
    'openrouter': openrouter,
    'huggingface': huggingface
};

// Fallback models for each provider (used when API fetch fails)
const FALLBACK_MODELS = {
    'openrouter': {
        text: 'google/gemini-2.0-flash-exp:free',
        vision: 'google/gemini-2.0-flash-exp:free'
    },
    'groq': {
        text: 'llama-3.3-70b-versatile',
        vision: 'llama-3.2-90b-vision-preview'
    },
    'glm-global': {
        text: 'GLM-4-Flash',
        vision: 'glm-4v'
    },
    'glm-cn': {
        text: 'GLM-4-Flash',
        vision: 'glm-4v'
    },
    'sambanova': {
        text: 'Meta-Llama-3.1-405B-Instruct',
        vision: 'Llama-3.2-11B-Vision-Instruct'
    },
    'huggingface': {
        text: 'google/gemma-2-2b-it',
        vision: null // HuggingFace tidak support vision
    }
};

// Cache for available models
const modelCache = new Map();
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

/**
 * Get available models from provider API
 * @param {string} providerId - Provider ID
 * @param {string} apiKey - API key
 * @returns {Promise<Array>} Array of available models
 */
export async function getAvailableModels(providerId, apiKey) {
    const cacheKey = `${providerId}_models`;
    const cached = modelCache.get(cacheKey);
    
    if (cached && (Date.now() - cached.timestamp) < CACHE_DURATION) {
        return cached.models;
    }

    const providerModule = providerModules[providerId];
    if (!providerModule || !providerModule.fetchModels) {
        return [];
    }

    try {
        const models = await providerModule.fetchModels(apiKey);
        // Cache hasil jika berhasil
        if (models && models.length > 0) {
            modelCache.set(cacheKey, { models, timestamp: Date.now() });
        }
        return models;
    } catch (error) {
        console.warn(`[ProviderManager] Failed to fetch models for ${providerId}:`, error.message);
        // Return empty array, akan menggunakan fallback
        return [];
    }
}

/**
 * Get fallback model for provider
 * @param {string} providerId - Provider ID
 * @param {string} type - 'text' or 'vision'
 * @returns {string|null} Fallback model ID
 */
function getFallbackModel(providerId, type = 'text') {
    return FALLBACK_MODELS[providerId]?.[type] || null;
}

/**
 * Smart model selection for text translation
 * Prioritizes: speed > quality > cost
 * @param {Array} models - Available models
 * @param {string} providerId - Provider ID for fallback
 * @returns {string|null} Best model ID
 */
function selectBestTranslationModel(models, providerId) {
    // Jika ada models dari API, pilih yang terbaik
    if (models && models.length > 0) {
        // Priority keywords for translation (fast and good quality)
        const priorityPatterns = [
            /flash/i, /fast/i, /mini/i, /8b/i, /7b/i,
            /llama-3/i, /gemma-2/i, /qwen-2.5/i,
            /gpt-4o-mini/i, /claude-3-haiku/i
        ];

        // Score each model
        const scoredModels = models.map(model => {
            const id = (model.id || model.model || '').toLowerCase();
            let score = 0;
            
            // Check priority patterns
            priorityPatterns.forEach((pattern, index) => {
                if (pattern.test(id)) {
                    score += (priorityPatterns.length - index);
                }
            });

            // Avoid vision-only models for text translation
            if (/vision/i.test(id) && !/llama-3.2/i.test(id)) {
                score -= 10;
            }

            // Prefer smaller models for speed
            if (/405b|70b/i.test(id)) score -= 5;
            if (/8b|7b/i.test(id)) score += 3;

            return { model, score };
        });

        // Sort by score descending
        scoredModels.sort((a, b) => b.score - a.score);
        
        const selected = scoredModels[0]?.model?.id || scoredModels[0]?.model?.model || models[0]?.id || models[0]?.model;
        if (selected) return selected;
    }
    
    // Fallback ke default model
    const fallback = getFallbackModel(providerId, 'text');
    if (fallback) {
        console.log(`[ProviderManager] Using fallback text model for ${providerId}: ${fallback}`);
        return fallback;
    }
    
    return null;
}

/**
 * Smart model selection for vision/OCR
 * Prioritizes: vision capability > speed > quality
 * @param {Array} models - Available models
 * @param {string} providerId - Provider ID for fallback
 * @returns {string|null} Best vision model ID
 */
function selectBestVisionModel(models, providerId) {
    // Jika ada models dari API, cari yang support vision
    if (models && models.length > 0) {
        // Look for vision-capable models
        const visionKeywords = ['vision', 'vl', 'multimodal', 'gemini', 'claude-3', 'gpt-4o', 'llava', 'qwen-vl', 'glm-4v'];
        
        const visionModels = models.filter(model => {
            const id = (model.id || model.model || '').toLowerCase();
            return visionKeywords.some(kw => id.includes(kw.toLowerCase()));
        });

        if (visionModels.length > 0) {
            // Prioritize fast vision models
            const priorityPatterns = [
                /flash/i, /mini/i, /8b/i, /11b/i, /7b/i,
                /gemini-2/i, /gpt-4o/i, /llama-3.2-11b/i,
                /claude-3-haiku/i, /claude-3-5-sonnet/i
            ];

            const scoredModels = visionModels.map(model => {
                const id = (model.id || model.model || '').toLowerCase();
                let score = 0;
                
                priorityPatterns.forEach((pattern, index) => {
                    if (pattern.test(id)) {
                        score += (priorityPatterns.length - index);
                    }
                });

                // Avoid very large models for speed
                if (/405b|175b/i.test(id)) score -= 10;

                return { model, score };
            });

            scoredModels.sort((a, b) => b.score - a.score);
            
            const selected = scoredModels[0]?.model?.id || scoredModels[0]?.model?.model || visionModels[0]?.id || visionModels[0]?.model;
            if (selected) return selected;
        }
    }
    
    // Fallback ke default vision model
    const fallback = getFallbackModel(providerId, 'vision');
    if (fallback) {
        console.log(`[ProviderManager] Using fallback vision model for ${providerId}: ${fallback}`);
        return fallback;
    }
    
    // Jika tidak ada vision fallback, coba text fallback (beberapa model support both)
    const textFallback = getFallbackModel(providerId, 'text');
    if (textFallback) {
        console.log(`[ProviderManager] Using text model as fallback for vision ${providerId}: ${textFallback}`);
        return textFallback;
    }
    
    return null;
}

/**
 * Translate text using the specified provider with auto model selection
 * @param {string} providerId - Provider ID
 * @param {string} text - Text to translate
 * @param {string} targetLang - Target language code
 * @param {string} modelId - Model ID (or 'auto')
 * @param {string} apiKey - API key
 * @param {string} sourceLang - Source language code
 * @returns {Promise<string>} Translated text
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
        
        // If auto or no model specified, fetch and select best model
        if (!modelId || modelId === 'auto') {
            const availableModels = await getAvailableModels(providerId, apiKey);
            effectiveModelId = selectBestTranslationModel(availableModels, providerId);
            
            if (!effectiveModelId) {
                throw new Error(`No suitable model found for ${providerId}`);
            }
            
            console.log(`[ProviderManager] Using translation model for ${providerId}: ${effectiveModelId}`);
        }

        return await providerModule.translate(text, targetLang, effectiveModelId, apiKey, sourceLang);
    } catch (e) {
        console.error(`[ProviderManager] Translation error for ${providerId}:`, e);
        throw new Error(`Translation failed: ${e.message}`);
    }
}

/**
 * Perform Vision/OCR task using the specified provider with auto model selection
 * @param {string} providerId - Provider ID
 * @param {string} imageBase64 - Base64 image string
 * @param {string} prompt - Prompt for the vision model
 * @param {string} apiKey - API key
 * @param {string} modelId - Model ID (or 'auto')
 * @returns {Promise<string>} Model response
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
        
        // If auto or no model specified, fetch and select best vision model
        if (!modelId || modelId === 'auto') {
            const availableModels = await getAvailableModels(providerId, apiKey);
            effectiveModelId = selectBestVisionModel(availableModels, providerId);
            
            if (!effectiveModelId) {
                throw new Error(`No vision model available for ${providerId}`);
            }
            
            console.log(`[ProviderManager] Using vision model for ${providerId}: ${effectiveModelId}`);
        }

        return await providerModule.vision(imageBase64, prompt, apiKey, effectiveModelId);
    } catch (e) {
        console.error(`[ProviderManager] Vision error for ${providerId}:`, e);
        throw new Error(`Vision failed: ${e.message}`);
    }
}

/**
 * Get all providers
 * @returns {Object} Providers object
 */
export function getAllProviders() {
    return PROVIDERS;
}

/**
 * Get provider info
 * @param {string} providerId - Provider ID
 * @returns {Object|null} Provider info
 */
export function getProviderInfo(providerId) {
    return Object.values(PROVIDERS).find(p => p.id === providerId) || null;
}

/**
 * Validate API key for a provider
 * @param {string} providerId - Provider ID
 * @param {string} apiKey - API key
 * @returns {Promise<boolean>} True if valid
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
 * Clear model cache (useful for testing or when models update)
 */
export function clearModelCache() {
    modelCache.clear();
}

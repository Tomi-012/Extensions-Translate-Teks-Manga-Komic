// Provider Manager - Simplified and Reliable
// Uses tested working models for each provider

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

// PROVEN WORKING MODELS for each provider
// These models are tested and known to work
const WORKING_MODELS = {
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
        vision: null // HuggingFace doesn't support vision
    }
};

/**
 * Get working model for provider
 * @param {string} providerId - Provider ID
 * @param {string} type - 'text' or 'vision'
 * @returns {string|null} Working model ID
 */
function getWorkingModel(providerId, type = 'text') {
    return WORKING_MODELS[providerId]?.[type] || null;
}

/**
 * Check if provider supports vision
 * @param {string} providerId - Provider ID
 * @returns {boolean}
 */
export function supportsVision(providerId) {
    return WORKING_MODELS[providerId]?.vision !== null;
}

/**
 * Translate text using the specified provider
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
        // Use specified model or default working model
        const effectiveModelId = (modelId && modelId !== 'auto') ? modelId : getWorkingModel(providerId, 'text');
        
        if (!effectiveModelId) {
            throw new Error(`No working model available for ${providerId}`);
        }

        console.log(`[ProviderManager] Using model for ${providerId}: ${effectiveModelId}`);
        return await providerModule.translate(text, targetLang, effectiveModelId, apiKey, sourceLang);
    } catch (e) {
        console.error(`[ProviderManager] Translation error for ${providerId}:`, e);
        throw new Error(`Translation failed: ${e.message}`);
    }
}

/**
 * Perform Vision/OCR task using the specified provider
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

    if (!supportsVision(providerId)) {
        throw new Error(`Provider ${providerId} does not support image translation. Please use OpenRouter or Groq.`);
    }

    if (!apiKey) {
        throw new Error(`API key is required for ${providerId}`);
    }

    try {
        // Use specified model or default working model
        const effectiveModelId = (modelId && modelId !== 'auto') ? modelId : getWorkingModel(providerId, 'vision');
        
        if (!effectiveModelId) {
            throw new Error(`No vision model available for ${providerId}`);
        }

        console.log(`[ProviderManager] Using vision model for ${providerId}: ${effectiveModelId}`);
        return await providerModule.vision(imageBase64, prompt, apiKey, effectiveModelId);
    } catch (e) {
        console.error(`[ProviderManager] Vision error for ${providerId}:`, e);
        
        // Provide helpful error messages
        if (e.message.includes('model') || e.message.includes('not found')) {
            throw new Error(`${providerId}: Vision model not available. Please try OpenRouter (most reliable) or check your API key permissions.`);
        }
        if (e.message.includes('401') || e.message.includes('unauthorized')) {
            throw new Error(`${providerId}: Invalid API key. Please check your API key.`);
        }
        if (e.message.includes('429') || e.message.includes('rate limit')) {
            throw new Error(`${providerId}: Rate limit exceeded. Please wait a moment and try again.`);
        }
        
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
 * Get available models (simplified - returns working models)
 * @param {string} providerId - Provider ID
 * @param {string} apiKey - API key
 * @returns {Promise<Array>} Array of model objects
 */
export async function getAvailableModels(providerId, apiKey) {
    // Return working models as fallback
    const models = [];
    const textModel = getWorkingModel(providerId, 'text');
    const visionModel = getWorkingModel(providerId, 'vision');
    
    if (textModel) {
        models.push({ id: textModel, type: 'text' });
    }
    if (visionModel && visionModel !== textModel) {
        models.push({ id: visionModel, type: 'vision' });
    }
    
    return models;
}

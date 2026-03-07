import * as glmCn from './glm-cn.js';
import * as glmGlobal from './glm-global.js';
import * as groq from './groq.js';
import * as sambanova from './sambanova.js';
import * as openrouter from './openrouter.js';
import * as huggingface from './huggingface.js';
import { classifyProviderError } from './common.js';
import { PROVIDERS } from '../utils/constants.js';

const providerModules = {
    'glm-cn': glmCn,
    'glm-global': glmGlobal,
    'groq': groq,
    'sambanova': sambanova,
    'openrouter': openrouter,
    'huggingface': huggingface
};

function getProviderModule(providerId) {
    const providerModule = providerModules[providerId];
    if (!providerModule) {
        throw new Error(`Unknown provider: ${providerId}`);
    }
    return providerModule;
}

function getProviderLabel(providerId) {
    return Object.values(PROVIDERS).find(provider => provider.id === providerId)?.name || providerId;
}

function wrapProviderError(providerId, error, mode = 'text') {
    const providerLabel = getProviderLabel(providerId);
    const kind = classifyProviderError(error);

    if (kind === 'auth') {
        return new Error(`${providerLabel}: API key tidak valid atau tidak punya akses ke provider ini.`);
    }
    if (kind === 'billing') {
        return new Error(`${providerLabel}: API key valid, tetapi kredit/saldo atau billing provider bermasalah.`);
    }
    if (kind === 'rate_limit') {
        return new Error(`${providerLabel}: Rate limit tercapai atau kuota habis.`);
    }
    if (kind === 'model') {
        if (mode === 'vision') {
            return new Error(`${providerLabel}: Tidak menemukan model vision yang aktif untuk akun ini.`);
        }
        return new Error(`${providerLabel}: Tidak menemukan model chat yang aktif untuk akun ini.`);
    }

    return new Error(`${providerLabel}: ${error.message}`);
}

export function supportsVision(providerId) {
    return getProviderModule(providerId).supportsVision === true;
}

export function getAllProviders() {
    return PROVIDERS;
}

export function getProviderInfo(providerId) {
    return Object.values(PROVIDERS).find(provider => provider.id === providerId) || null;
}

export async function translate(providerId, text, targetLang, modelId, apiKey, sourceLang = 'auto') {
    const providerModule = getProviderModule(providerId);

    if (!apiKey) {
        throw new Error(`${getProviderLabel(providerId)}: API key wajib diisi.`);
    }

    try {
        return await providerModule.translate(text, targetLang, modelId, apiKey, sourceLang);
    } catch (error) {
        console.error(`[ProviderManager] ${providerId} translate error:`, error);
        throw wrapProviderError(providerId, error, 'text');
    }
}

export async function vision(providerId, imageBase64, prompt, apiKey, modelId = 'auto') {
    const providerModule = getProviderModule(providerId);

    if (providerModule.supportsVision !== true || typeof providerModule.vision !== 'function') {
        throw new Error(`${getProviderLabel(providerId)} tidak mendukung vision/OCR.`);
    }

    if (!apiKey) {
        throw new Error(`${getProviderLabel(providerId)}: API key wajib diisi.`);
    }

    try {
        return await providerModule.vision(imageBase64, prompt, apiKey, modelId);
    } catch (error) {
        console.error(`[ProviderManager] ${providerId} vision error:`, error);
        throw wrapProviderError(providerId, error, 'vision');
    }
}

export async function validateApiKey(providerId, apiKey) {
    const probe = await checkConnection(providerId, apiKey);
    return probe.ok;
}

export async function checkConnection(providerId, apiKey) {
    const providerModule = getProviderModule(providerId);

    if (!apiKey) {
        return {
            ok: false,
            kind: 'missing',
            message: `${getProviderLabel(providerId)}: API key wajib diisi.`,
            models: [],
            usedLiveModels: false
        };
    }

    try {
        if (typeof providerModule.checkConnection === 'function') {
            return await providerModule.checkConnection(apiKey);
        }

        const ok = await providerModule.validateApiKey(apiKey);
        return {
            ok,
            kind: ok ? 'ok' : 'auth',
            message: ok ? '' : `${getProviderLabel(providerId)}: API key tidak valid atau provider menolak koneksi.`,
            models: [],
            usedLiveModels: false
        };
    } catch (error) {
        console.error(`[ProviderManager] ${providerId} connection check error:`, error);
        return {
            ok: false,
            kind: classifyProviderError(error),
            message: error.message || `${getProviderLabel(providerId)}: Gagal mengecek koneksi provider.`,
            models: [],
            usedLiveModels: false
        };
    }
}

export async function getAllModels(providerId, apiKey) {
    const providerModule = getProviderModule(providerId);

    if (!apiKey) {
        throw new Error('API key required');
    }

    return providerModule.fetchModels(apiKey);
}

export function clearModelCache(providerId = null) {
    if (providerId) {
        const providerModule = providerModules[providerId];
        providerModule?.clearCache?.();
        return;
    }

    Object.values(providerModules).forEach(providerModule => {
        providerModule?.clearCache?.();
    });
}

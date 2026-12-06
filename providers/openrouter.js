import { createVisionProvider } from './common.js';

// OpenRouter: 100% live dynamic Vision model discovery + Free/Paid tier detection (0 hardcoded models).
const provider = createVisionProvider('openrouter');

export const supportsVision = provider.supportsVision;
export const discoverModels = provider.discoverModels;
export const fetchModels = provider.fetchModels;
export const translate = provider.translate;
export const checkConnection = provider.checkConnection;
export const validateApiKey = provider.validateApiKey;
export const vision = provider.vision;
export const clearCache = provider.clearCache;

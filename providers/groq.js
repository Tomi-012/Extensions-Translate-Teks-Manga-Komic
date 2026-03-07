import { createOpenAiCompatibleProvider } from './common.js';

const provider = createOpenAiCompatibleProvider({
    id: 'groq',
    label: 'Groq',
    chatEndpoint: 'https://api.groq.com/openai/v1/chat/completions',
    modelsEndpoint: 'https://api.groq.com/openai/v1/models',
    supportsVision: true,
    preferredModels: {
        text: [
            'meta-llama/llama-4-scout-17b-16e-instruct',
            'meta-llama/llama-4-maverick-17b-128e-instruct',
            'llama-3.3-70b',
            'llama-3.1-8b'
        ],
        vision: [
            'meta-llama/llama-4-scout-17b-16e-instruct',
            'meta-llama/llama-4-maverick-17b-128e-instruct'
        ]
    },
    fallbackModels: [
        {
            id: 'meta-llama/llama-4-scout-17b-16e-instruct',
            name: 'Llama 4 Scout',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'meta-llama/llama-4-maverick-17b-128e-instruct',
            name: 'Llama 4 Maverick',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'llama-3.3-70b-versatile',
            name: 'Llama 3.3 70B Versatile',
            input_modalities: ['text'],
            output_modalities: ['text']
        }
    ]
});

export const supportsVision = provider.supportsVision;
export const fetchModels = provider.fetchModels;
export const translate = provider.translate;
export const checkConnection = provider.checkConnection;
export const validateApiKey = provider.validateApiKey;
export const vision = provider.vision;
export const clearCache = provider.clearCache;

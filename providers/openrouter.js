import { createOpenAiCompatibleProvider } from './common.js';

const provider = createOpenAiCompatibleProvider({
    id: 'openrouter',
    label: 'OpenRouter',
    chatEndpoint: 'https://openrouter.ai/api/v1/chat/completions',
    modelsEndpoint: 'https://openrouter.ai/api/v1/models/user',
    supportsVision: true,
    getHeaders: () => ({
        'HTTP-Referer': 'https://screen-translator.pro',
        'X-Title': 'Screen Translator Pro'
    }),
    preferredModels: {
        text: [
            'gemini-2.5-flash',
            'gemini-2.0-flash',
            'claude-3.5-haiku',
            'llama-3.3-70b-instruct'
        ],
        vision: [
            'gemini-2.5-flash',
            'gemini-2.0-flash',
            'gemma-3-27b',
            'gemma-3-12b',
            'gemma-3-4b',
            'gpt-4o-mini',
            'llama-3.2-90b-vision',
            'llama-3.2-11b-vision'
        ]
    },
    fallbackModels: [
        {
            id: 'google/gemini-2.0-flash-001',
            name: 'Gemini 2.0 Flash',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'google/gemini-2.0-flash-exp:free',
            name: 'Gemini 2.0 Flash Experimental Free',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'meta-llama/llama-3.3-70b-instruct:free',
            name: 'Llama 3.3 70B Free',
            input_modalities: ['text'],
            output_modalities: ['text']
        },
        {
            id: 'meta-llama/llama-3.2-90b-vision-instruct:free',
            name: 'Llama 3.2 90B Vision Free',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'meta-llama/llama-3.2-11b-vision-instruct:free',
            name: 'Llama 3.2 11B Vision Free',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'google/gemma-3-27b-it:free',
            name: 'Gemma 3 27B Free',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'google/gemma-3-12b-it:free',
            name: 'Gemma 3 12B Free',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'google/gemma-3-4b-it:free',
            name: 'Gemma 3 4B Free',
            input_modalities: ['text', 'image'],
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

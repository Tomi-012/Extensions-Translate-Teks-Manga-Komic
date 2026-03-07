import { createOpenAiCompatibleProvider } from './common.js';

const provider = createOpenAiCompatibleProvider({
    id: 'sambanova',
    label: 'SambaNova',
    chatEndpoint: 'https://api.sambanova.ai/v1/chat/completions',
    modelsEndpoint: 'https://api.sambanova.ai/v1/models',
    supportsVision: true,
    preferredModels: {
        text: [
            'Meta-Llama-3.3-70B-Instruct',
            'DeepSeek-V3',
            'Qwen2.5-72B-Instruct'
        ],
        vision: [
            'Llama-4-Maverick-17B-128E-Instruct'
        ]
    },
    fallbackModels: [
        {
            id: 'Meta-Llama-3.3-70B-Instruct',
            name: 'Meta Llama 3.3 70B Instruct',
            input_modalities: ['text'],
            output_modalities: ['text']
        },
        {
            id: 'Meta-Llama-3.1-8B-Instruct',
            name: 'Meta Llama 3.1 8B Instruct',
            input_modalities: ['text'],
            output_modalities: ['text']
        },
        {
            id: 'Llama-4-Maverick-17B-128E-Instruct',
            name: 'Llama 4 Maverick',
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

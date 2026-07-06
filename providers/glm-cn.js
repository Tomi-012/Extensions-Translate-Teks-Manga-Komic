import { createOpenAiCompatibleProvider } from './common.js';

const provider = createOpenAiCompatibleProvider({
    id: 'glm-cn',
    label: 'GLM China',
    chatEndpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    modelsEndpoint: 'https://open.bigmodel.cn/api/paas/v4/models',
    supportsVision: true,
    preferredModels: {
        text: ['glm-5', 'glm-4.7', 'glm-4.7-flash', 'glm-4.6', 'glm-4.5-air', 'glm-4.5'],
        vision: ['glm-4.6v', 'glm-4.6v-flashx', 'glm-4.6v-flash', 'glm-4.5v', 'glm-4v-flash', 'glm-4.1v-thinking-flash']
    },
    fallbackModels: [
        {
            id: 'glm-5',
            name: 'GLM 5',
            input_modalities: ['text'],
            output_modalities: ['text']
        },
        {
            id: 'glm-4.7-flash',
            name: 'GLM 4.7 Flash',
            input_modalities: ['text'],
            output_modalities: ['text']
        },
        {
            id: 'glm-4.7',
            name: 'GLM 4.7',
            input_modalities: ['text'],
            output_modalities: ['text']
        },
        {
            id: 'glm-4.6',
            name: 'GLM 4.6',
            input_modalities: ['text'],
            output_modalities: ['text']
        },
        {
            id: 'glm-4.5-air',
            name: 'GLM 4.5 Air',
            input_modalities: ['text'],
            output_modalities: ['text']
        },
        {
            id: 'glm-4.5',
            name: 'GLM 4.5',
            input_modalities: ['text'],
            output_modalities: ['text']
        },
        {
            id: 'glm-4.5v',
            name: 'GLM 4.5V',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'glm-4.6v-flash',
            name: 'GLM 4.6V Flash',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'glm-4.6v-flashx',
            name: 'GLM 4.6V FlashX',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'glm-4.6v',
            name: 'GLM 4.6V',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'glm-4v-flash',
            name: 'GLM 4V Flash',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'glm-4.1v-thinking-flash',
            name: 'GLM 4.1V Thinking Flash',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'glm-4v-plus',
            name: 'GLM 4V Plus',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'glm-4v',
            name: 'GLM 4V',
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

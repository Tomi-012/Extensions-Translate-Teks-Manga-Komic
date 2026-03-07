import { createOpenAiCompatibleProvider } from './common.js';

const provider = createOpenAiCompatibleProvider({
    id: 'huggingface',
    label: 'HuggingFace',
    chatEndpoint: 'https://router.huggingface.co/v1/chat/completions',
    modelsEndpoint: 'https://huggingface.co/api/models?inference_provider=all&pipeline_tag=image-text-to-text&limit=200',
    supportsVision: true,
    preferredModels: {
        text: [
            'zai-org/GLM-4.5V',
            'CohereLabs/aya-vision-32b:cohere',
            'Qwen/Qwen2-VL-72B-Instruct',
            'meta-llama/Llama-3.2-90B-Vision-Instruct'
        ],
        vision: [
            'zai-org/GLM-4.5V',
            'CohereLabs/aya-vision-32b:cohere',
            'Qwen/Qwen2-VL-72B-Instruct',
            'meta-llama/Llama-3.2-90B-Vision-Instruct',
            'meta-llama/Llama-3.2-11B-Vision-Instruct'
        ]
    },
    fallbackModels: [
        {
            id: 'zai-org/GLM-4.5V',
            name: 'GLM 4.5V',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'CohereLabs/aya-vision-32b:cohere',
            name: 'Aya Vision 32B',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'Qwen/Qwen2-VL-72B-Instruct',
            name: 'Qwen2 VL 72B Instruct',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'meta-llama/Llama-3.2-90B-Vision-Instruct',
            name: 'Llama 3.2 90B Vision Instruct',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'meta-llama/Llama-3.2-11B-Vision-Instruct',
            name: 'Llama 3.2 11B Vision Instruct',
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

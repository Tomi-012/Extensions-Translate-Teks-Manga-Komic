import { createOpenAiCompatibleProvider } from './common.js';

// 9Router: OpenAI-compatible aggregator (9router.masrori.my.id).
// Only multimodal/vision-capable models are listed here so manga OCR
// requests never land on a text-only model.
const provider = createOpenAiCompatibleProvider({
    id: '9router',
    label: '9Router',
    chatEndpoint: 'https://9router.masrori.my.id/v1/chat/completions',
    modelsEndpoint: 'https://9router.masrori.my.id/v1/models',
    supportsVision: true,
    preferredModels: {
        text: [
            'ag/gemini-3-flash',
            'gemini/gemini-2.5-flash',
            'Gacor', // Keep common alias if it works
            'glm/glm-4.6v',
            'ag/claude-sonnet-4-6',
            'mimo/mimo-v2-omni'
        ],
        vision: [
            'ag/gemini-3-flash',
            'gemini/gemini-2.5-flash',
            'gemini/gemini-2.5-flash-lite',
            'gemini/gemini-3-flash-preview',
            'Gacor', // Keep common alias if it works
            'glm/glm-4.6v',
            'ag/gemini-3.5-flash-low',
            'mimo/mimo-v2-omni'
        ]
    },
    fallbackModels: [
        // Multimodal aliases
        {
            id: 'Gacor',
            name: 'Gacor (Multimodal)',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'GLM',
            name: 'GLM (Multimodal)',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'Antigravity',
            name: 'Antigravity (Multimodal)',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'MIMO',
            name: 'MIMO (Multimodal)',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'Qwen',
            name: 'Qwen (Multimodal)',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'NVIDIA',
            name: 'NVIDIA (Multimodal)',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        // Gemini
        {
            id: 'gemini/gemini-2.5-flash',
            name: 'Gemini 2.5 Flash',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'gemini/gemini-2.5-flash-lite',
            name: 'Gemini 2.5 Flash Lite',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'gemini/gemini-3-flash-preview',
            name: 'Gemini 3 Flash Preview',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'gemini/gemini-3.1-flash-lite-preview',
            name: 'Gemini 3.1 Flash Lite Preview',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        // Antigravity (Gemini/Claude via ag/)
        {
            id: 'ag/gemini-3-flash',
            name: 'AG Gemini 3 Flash',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'ag/gemini-3-flash-agent',
            name: 'AG Gemini 3 Flash Agent',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'ag/gemini-3.5-flash-low',
            name: 'AG Gemini 3.5 Flash Low',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'ag/gemini-3.5-flash-extra-low',
            name: 'AG Gemini 3.5 Flash Extra Low',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'ag/gemini-pro-agent',
            name: 'AG Gemini Pro Agent',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'ag/gemini-3.1-pro-low',
            name: 'AG Gemini 3.1 Pro Low',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'ag/claude-sonnet-4-6',
            name: 'AG Claude Sonnet 4.6',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'ag/claude-opus-4-6-thinking',
            name: 'AG Claude Opus 4.6 Thinking',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        // GLM vision
        {
            id: 'glm/glm-4.6v',
            name: 'GLM 4.6V',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        // MIMO omni
        {
            id: 'mimo/mimo-v2-omni',
            name: 'MIMO V2 Omni',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        // NVIDIA passthrough multimodal
        {
            id: 'nvidia/meta/llama-4-maverick-17b-128e-instruct',
            name: 'Llama 4 Maverick 17B (NVIDIA)',
            input_modalities: ['text', 'image'],
            output_modalities: ['text']
        },
        {
            id: 'nvidia/mistralai/mistral-small-4-119b-2603',
            name: 'Mistral Small 4 119B (NVIDIA)',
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

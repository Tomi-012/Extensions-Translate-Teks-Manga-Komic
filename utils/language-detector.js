// Language detection utility

/**
 * Detect language from text using simple character-based detection
 * @param {string} text - Text to detect language from
 * @returns {string} Language code (ISO 639-1)
 */
export function detectLanguage(text) {
    if (!text || text.trim().length === 0) {
        return 'auto';
    }

    const trimmedText = text.trim();

    // Japanese detection (Hiragana, Katakana, Kanji)
    const japaneseRegex = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/;
    if (japaneseRegex.test(trimmedText)) {
        return 'ja';
    }

    // Korean detection (Hangul)
    const koreanRegex = /[\uAC00-\uD7AF\u1100-\u11FF]/;
    if (koreanRegex.test(trimmedText)) {
        return 'ko';
    }

    // Chinese detection (CJK Unified Ideographs)
    // Check if majority of characters are Chinese
    const chineseRegex = /[\u4E00-\u9FFF]/g;
    const chineseMatches = trimmedText.match(chineseRegex);
    if (chineseMatches && chineseMatches.length / trimmedText.length > 0.3) {
        return 'zh';
    }

    // Arabic detection
    const arabicRegex = /[\u0600-\u06FF]/;
    if (arabicRegex.test(trimmedText)) {
        return 'ar';
    }

    // Thai detection
    const thaiRegex = /[\u0E00-\u0E7F]/;
    if (thaiRegex.test(trimmedText)) {
        return 'th';
    }

    // Cyrillic detection (Russian, etc.)
    const cyrillicRegex = /[\u0400-\u04FF]/;
    if (cyrillicRegex.test(trimmedText)) {
        return 'ru';
    }

    // Greek detection
    const greekRegex = /[\u0370-\u03FF]/;
    if (greekRegex.test(trimmedText)) {
        return 'el';
    }

    // Hebrew detection
    const hebrewRegex = /[\u0590-\u05FF]/;
    if (hebrewRegex.test(trimmedText)) {
        return 'he';
    }

    // Devanagari detection (Hindi, etc.)
    const devanagariRegex = /[\u0900-\u097F]/;
    if (devanagariRegex.test(trimmedText)) {
        return 'hi';
    }

    // Indonesian/Malay specific words
    const indonesianWords = ['yang', 'dan', 'untuk', 'di', 'dengan', 'dari', 'ini', 'itu', 'adalah', 'tidak', 'pada', 'ke'];
    const lowerText = trimmedText.toLowerCase();
    const indonesianMatches = indonesianWords.filter(word =>
        lowerText.includes(` ${word} `) || lowerText.startsWith(`${word} `) || lowerText.endsWith(` ${word}`)
    );
    if (indonesianMatches.length >= 2) {
        return 'id';
    }

    // Common English words
    const englishWords = ['the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'her', 'was', 'one', 'our', 'out'];
    const englishMatches = englishWords.filter(word =>
        lowerText.includes(` ${word} `) || lowerText.startsWith(`${word} `) || lowerText.endsWith(` ${word}`)
    );
    if (englishMatches.length >= 2) {
        return 'en';
    }

    // Spanish specific characters and words
    const spanishRegex = /[áéíóúñü¿¡]/i;
    const spanishWords = ['que', 'los', 'una', 'por', 'con', 'para', 'sus', 'como'];
    const spanishWordMatches = spanishWords.filter(word =>
        lowerText.includes(` ${word} `) || lowerText.startsWith(`${word} `) || lowerText.endsWith(` ${word}`)
    );
    if (spanishRegex.test(trimmedText) || spanishWordMatches.length >= 2) {
        return 'es';
    }

    // French specific characters and words
    const frenchRegex = /[àâäæçéèêëïîôùûü]/i;
    const frenchWords = ['les', 'des', 'une', 'pour', 'dans', 'qui', 'sur', 'avec'];
    const frenchWordMatches = frenchWords.filter(word =>
        lowerText.includes(` ${word} `) || lowerText.startsWith(`${word} `) || lowerText.endsWith(` ${word}`)
    );
    if (frenchRegex.test(trimmedText) || frenchWordMatches.length >= 2) {
        return 'fr';
    }

    // German specific characters
    const germanRegex = /[äöüß]/i;
    const germanWords = ['der', 'die', 'das', 'und', 'ist', 'ein', 'eine', 'nicht', 'sie', 'mit'];
    const germanWordMatches = germanWords.filter(word =>
        lowerText.includes(` ${word} `) || lowerText.startsWith(`${word} `) || lowerText.endsWith(` ${word}`)
    );
    if (germanRegex.test(trimmedText) || germanWordMatches.length >= 2) {
        return 'de';
    }

    // Portuguese specific
    const portugueseRegex = /[ãõçáéíóú]/i;
    const portugueseWords = ['que', 'não', 'uma', 'para', 'com', 'por', 'como', 'mais'];
    const portugueseWordMatches = portugueseWords.filter(word =>
        lowerText.includes(` ${word} `) || lowerText.startsWith(`${word} `) || lowerText.endsWith(` ${word}`)
    );
    if (portugueseRegex.test(trimmedText) || portugueseWordMatches.length >= 2) {
        return 'pt';
    }

    // If Latin script but no specific language detected, default to English
    const latinRegex = /^[a-zA-Z0-9\s.,!?;:'"()\-]+$/;
    if (latinRegex.test(trimmedText)) {
        return 'en';
    }

    // Default to auto if cannot detect
    return 'auto';
}

/**
 * Get language name from code
 * @param {string} code - Language code
 * @returns {string} Language name
 */
export function getLanguageName(code) {
    const languages = {
        'auto': 'Auto Detect',
        'id': 'Indonesian',
        'en': 'English',
        'ja': 'Japanese',
        'zh': 'Chinese',
        'ko': 'Korean',
        'es': 'Spanish',
        'fr': 'French',
        'de': 'German',
        'pt': 'Portuguese',
        'ru': 'Russian',
        'ar': 'Arabic',
        'hi': 'Hindi',
        'th': 'Thai',
        'vi': 'Vietnamese',
        'it': 'Italian',
        'nl': 'Dutch',
        'pl': 'Polish',
        'tr': 'Turkish',
        'sv': 'Swedish'
    };

    return languages[code] || code;
}

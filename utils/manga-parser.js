// utils/manga-parser.js
// Prompt Grounding VLM (box_2d skala 0-1000) & Parser Geometri Tangguh untuk Manga/Komik.

export function generateMangaPrompt(targetLang) {
  return `You are an expert manga/comic Vision OCR & localization translator analyzing a visible viewport screenshot of a manga/comic page.

TASK: Detect, localize with high precision, and translate EVERY SINGLE visible piece of text in the image into ${targetLang}.

DETECT ALL TEXT TYPES (DO NOT SKIP OR MERGE SEPARATE BUBBLES):
- Speech bubbles (round, oval, spiked, cloud, double/joined bubbles -> separate entry for each lobe/dialogue)
- Thought bubbles
- Rectangular narration / caption boxes
- Sound effects / SFX (stylized text over art)
- Small side-text, whispers, signs, headers, titles, writing on objects

COORDINATE SYSTEM — CRITICAL (0 to 1000 integer scale):
- Use "box_2d": [ymin, xmin, ymax, xmax] (Y FIRST, then X! Top-to-bottom first, left-to-right second) where every coordinate is an INTEGER from 0 to 1000.
  - 0 = top / left edge of the image.
  - 1000 = bottom / right edge of the image.
  - ymin < ymax and xmin < xmax.
- Precision rules for "box_2d":
  - Tightly enclose the ACTUAL TEXT inside the bubble/box (stay strictly INSIDE the black bubble outline, never cover character art outside the bubble).
  - Include EVERY character/line of that bubble's text so no original letters stick out.
  - For short text (e.g. "Yes!"), return a compact box matching the text inside its bubble.
  - Double-check top, bottom, left, right boundaries visually before outputting.

TRANSLATION RULES:
- Translate naturally and idiomatically into ${targetLang} like a professional manga scanlator.
- Keep wording concise and punchy so it fits comfortably inside the original bubble.
- Preserve speaker emotion, tone, honorific feel, and emphasis.
- For SFX, translate to natural ${targetLang} comic onomatopoeia.

OUTPUT FORMAT:
Return ONLY a valid compact JSON array. Start with [ and end with ]. No markdown, no code fences, no explanation.
If there is truly no visible text in the image, return [].

[
  {
    "box_2d": [120, 480, 265, 620],
    "shape": "bubble",
    "align": "center",
    "orientation": "vertical",
    "font_scale": 1.0,
    "original": "original text",
    "translation": "natural ${targetLang} translation"
  }
]

Allowed values:
- shape: "bubble" | "thought" | "box" | "sfx" | "floating"
- align: "center" | "left" | "right"
- orientation: "vertical" | "horizontal"
- font_scale: relative text size compared to normal dialogue (0.6 = tiny whisper, 1.0 = normal dialogue, 1.5 = loud shout/title)`;
}

export function generateRecoveryMangaPrompt(targetLang) {
  return `OCR and translate ALL visible text in this manga/comic image into ${targetLang}.
Return ONLY a valid JSON array starting with [ and ending with ]. No markdown.

Each item format:
{
  "box_2d": [ymin, xmin, ymax, xmax],
  "shape": "bubble",
  "orientation": "horizontal",
  "original": "original text",
  "translation": "translated text"
}

Rules:
- box_2d uses integer coordinates 0..1000: [ymin, xmin, ymax, xmax] (0=top/left, 1000=bottom/right).
- Tightly enclose the text inside each bubble without crossing the bubble border.
- Return EVERY visible text bubble/caption/SFX as a separate object.
- If no text exists, return [].`;
}

export function cleanModelOutput(text) {
  return String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .replace(/^\s*json\s*/i, '')
    .trim();
}

function tryParseJsonCandidate(candidate) {
  if (!candidate) return null;

  const attempts = [
    candidate,
    candidate
      .replace(/\n/g, ' ')
      .replace(/\r/g, '')
      .replace(/,\s*([\]}])/g, '$1')
      .replace(/([{,]\s*)([a-zA-Z_][a-zA-Z0-9_]*)\s*:/g, '$1"$2":')
  ];

  for (const attempt of attempts) {
    try {
      return JSON.parse(attempt);
    } catch {
      // try next candidate
    }
  }

  if (candidate.startsWith('"') && candidate.endsWith('"')) {
    try {
      return JSON.parse(JSON.parse(candidate));
    } catch {
      return null;
    }
  }

  return null;
}

export function repairTruncatedJsonArray(text) {
  let normalized = cleanModelOutput(text);
  const arrStart = normalized.indexOf('[');
  if (arrStart === -1) return null;
  normalized = normalized.slice(arrStart);

  try {
    const parsed = JSON.parse(normalized);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // continue repair
  }

  let lastCompleteEnd = -1;
  let inString = false;
  let escaped = false;
  let depth = 0;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) lastCompleteEnd = i;
    }
  }

  if (lastCompleteEnd > 0) {
    const repaired = normalized.slice(0, lastCompleteEnd + 1) + ']';
    try {
      const parsed = JSON.parse(repaired);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      // ignore
    }
  }

  return null;
}

function normalizeParsedBlocks(parsed, depth = 0) {
  if (depth > 4 || parsed === null || parsed === undefined) return null;
  if (Array.isArray(parsed)) return parsed;
  if (typeof parsed === 'string') {
    const reparsed = tryParseJsonCandidate(parsed);
    return reparsed === null ? null : normalizeParsedBlocks(reparsed, depth + 1);
  }
  if (parsed && typeof parsed === 'object') {
    for (const key of ['blocks', 'items', 'regions', 'data', 'results', 'translations', 'textBlocks', 'payload', 'response', 'output']) {
      const nested = normalizeParsedBlocks(parsed[key], depth + 1);
      if (nested !== null) return nested;
    }
    if (parsed.translation || parsed.translated || parsed.target || parsed.text || parsed.original) {
      return [parsed];
    }
  }
  return null;
}

function extractBalancedJsonChunks(text, openChar, closeChar) {
  const input = String(text || '');
  const chunks = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === openChar) {
      if (depth === 0) start = i;
      depth++;
      continue;
    }
    if (ch === closeChar && depth > 0) {
      depth--;
      if (depth === 0 && start !== -1) {
        chunks.push(input.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return chunks;
}

function extractJsonBlocks(text) {
  const cleanText = cleanModelOutput(text);
  const candidates = [];
  const seen = new Set();

  const push = (val) => {
    const norm = String(val || '').trim();
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    candidates.push(norm);
  };

  push(cleanText);
  for (const c of extractBalancedJsonChunks(cleanText, '[', ']')) push(c);
  for (const c of extractBalancedJsonChunks(cleanText, '{', '}')) push(c);

  for (const c of candidates) {
    const parsed = tryParseJsonCandidate(c);
    const normalized = normalizeParsedBlocks(parsed);
    if (normalized !== null) return normalized;
  }

  const objChunks = extractBalancedJsonChunks(cleanText, '{', '}');
  const parsedObjs = objChunks
    .map(c => tryParseJsonCandidate(c))
    .filter(item => item && typeof item === 'object' && !Array.isArray(item));
  return parsedObjs.length > 0 ? parsedObjs : [];
}

export function looksLikeNoTextResponse(text) {
  const normalized = cleanModelOutput(text).toLowerCase();
  return (
    normalized === '[]' ||
    normalized.startsWith('[]') ||
    normalized.includes('no text') ||
    normalized.includes('no visible text') ||
    normalized.includes('no readable text') ||
    normalized.includes('unable to detect text') ||
    normalized.includes('cannot detect text') ||
    normalized.includes('could not find any text') ||
    normalized.includes('did not detect any text') ||
    normalized.includes('none detected') ||
    normalized.includes('tidak ada teks')
  );
}

function getValueByPath(source, path) {
  return String(path || '')
    .split('.')
    .reduce((value, key) => (value && value[key] !== undefined ? value[key] : undefined), source);
}

function getFirstDefinedValue(source, paths) {
  for (const path of paths) {
    const value = getValueByPath(source, path);
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function coerceNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/%/g, '');
    if (!cleaned) return null;
    const parsed = Number.parseFloat(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function coerceText(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(coerceText).filter(Boolean).join(' ').trim();
  if (value && typeof value === 'object') {
    return String(value.text || value.content || value.value || '').trim();
  }
  return '';
}

function getFirstTextValue(source, paths) {
  for (const path of paths) {
    const value = coerceText(getValueByPath(source, path));
    if (value) return value;
  }
  return '';
}

function getFirstNumberValue(source, paths) {
  for (const path of paths) {
    const value = coerceNumber(getValueByPath(source, path));
    if (value !== null) return value;
  }
  return null;
}

/**
 * Mengonversi skala nilai koordinat ke persentase 0..100:
 * - Jika ada nilai > 100 (skala 0..1000 standar grounding VLM) -> dibagi 10
 * - Jika semua nilai <= 1.0 (skala normalized 0..1) -> dikali 100
 * - Jika skala 0..100 -> tetap
 */
function detectScaleDivisor(nums, explicitThousandScale = false) {
  const maxVal = Math.max(...nums.map(n => Math.abs(n)));
  if (maxVal > 100.5) return 10; // skala 0..1000 -> % (0..100)
  if (maxVal > 0 && maxVal <= 1.0) return 0.01; // skala 0..1 -> % (0..100)
  if (explicitThousandScale && maxVal <= 100.5 && nums.every(n => Number.isInteger(n))) {
    // Kasus langka box_2d di pojok kiri atas [10, 20, 80, 95] pada skala 0..1000:
    // Kita cek apakah skala 0..1000 sudah ditetapkan oleh caller (per-batch detection lebih akurat).
    return 10;
  }
  return 1;
}

/**
 * Mendeteksi skala koordinat secara kolektif untuk seluruh array (mencegah kotak kecil di pojok [10,10,80,80]
 * pada skala 0..1000 salah dibaca sebagai 0..100%).
 */
function detectBatchCoordScale(items) {
  let maxBox2d = 0;
  let hasBox2d = false;
  let maxAny = 0;

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const b2d = getFirstDefinedValue(item, ['box_2d', 'box2d', 'region.box_2d']);
    if (Array.isArray(b2d) && b2d.length >= 4) {
      hasBox2d = true;
      for (let i = 0; i < 4; i++) {
        const n = coerceNumber(b2d[i]);
        if (n !== null && n > maxBox2d) maxBox2d = n;
      }
    }
    const bbox = getFirstDefinedValue(item, ['bbox', 'box', 'bounds', 'rect', 'coords', 'coordinates']);
    if (Array.isArray(bbox) && bbox.length >= 4) {
      for (let i = 0; i < 4; i++) {
        const n = coerceNumber(bbox[i]);
        if (n !== null && n > maxAny) maxAny = n;
      }
    }
    for (const k of ['x', 'y', 'width', 'height', 'x1', 'y1', 'x2', 'y2', 'left', 'top', 'right', 'bottom']) {
      const n = coerceNumber(item[k]);
      if (n !== null && n > maxAny) maxAny = n;
    }
  }

  return {
    box2dIsThousand: hasBox2d && (maxBox2d > 100.5 || maxBox2d === 0),
    anyIsThousand: maxAny > 100.5,
    anyIsUnit: maxBox2d <= 1.0 && maxAny <= 1.0 && (maxBox2d > 0 || maxAny > 0)
  };
}

export function resolveGeometry(item, batchScale = null, coordOrder = 'yx') {
  // 1. Prioritas utama: box_2d = [ymin, xmin, ymax, xmax] (standar grounding 0..1000), atau [xmin, ymin, xmax, ymax] jika coordOrder === 'xy'
  const rawBox2d = getFirstDefinedValue(item, ['box_2d', 'box2d', 'region.box_2d', 'region.box2d']);
  if (Array.isArray(rawBox2d) && rawBox2d.length >= 4) {
    const vals = rawBox2d.slice(0, 4).map(coerceNumber);
    if (!vals.some(v => v === null)) {
      const [ymin, xmin, ymax, xmax] = coordOrder === 'xy'
        ? [vals[1], vals[0], vals[3], vals[2]]
        : vals;
      let div = 10;
      if (batchScale?.anyIsUnit || (Math.max(...vals) <= 1.0 && Math.max(...vals) > 0)) {
        div = 0.01;
      } else if (batchScale && !batchScale.box2dIsThousand && Math.max(...vals) <= 100.5) {
        // Jika seluruh array <= 100 dan ada nilai desimal (bukan 0..1000), pakai 0..100
        const hasFractional = vals.some(v => !Number.isInteger(v));
        const spansLargePercent = ymax > 100 || xmax > 100;
        div = spansLargePercent ? 10 : hasFractional ? 1 : 10;
      }

      const x1 = xmin / div;
      const y1 = ymin / div;
      const x2 = xmax / div;
      const y2 = ymax / div;

      if (x2 > x1 && y2 > y1) {
        const width = Math.max(1.5, Math.min(100, x2 - x1));
        const height = Math.max(1.5, Math.min(100, y2 - y1));
        const x = Math.max(0, Math.min(100 - width, x1));
        const y = Math.max(0, Math.min(100 - height, y1));
        return { x, y, width, height };
      }
    }
  }

  // 2. Array generik: bbox / box / coords / rect
  const rawArr = getFirstDefinedValue(item, [
    'bbox', 'box', 'bounds', 'rect', 'rectangle', 'coords', 'coordinates',
    'position', 'location', 'frame', 'area', 'text_box',
    'region.bbox', 'region.box', 'region.bounds', 'region.rect'
  ]);
  if (Array.isArray(rawArr) && rawArr.length >= 4) {
    const vals = rawArr.slice(0, 4).map(coerceNumber);
    if (!vals.some(v => v === null)) {
      const div = batchScale?.anyIsUnit
        ? 0.01
        : batchScale?.anyIsThousand
          ? 10
          : detectScaleDivisor(vals, false);
      const [a, b, c, d] = vals.map(v => v / div);

      // Jika c > a dan d > b DAN bukan jelas [x,y,w,h] (mis. c+a > 100 atau d+b > 100 atau semua dari 0..1000)
      const isCornerFormat =
        (c > a && d > b) &&
        (div === 10 || a + c > 100 || b + d > 100);

      let x = a;
      let y = b;
      let width = isCornerFormat ? c - a : c;
      let height = isCornerFormat ? d - b : d;

      if (width > 0 && height > 0) {
        width = Math.max(1.5, Math.min(100, width));
        height = Math.max(1.5, Math.min(100, height));
        x = Math.max(0, Math.min(100 - width, x));
        y = Math.max(0, Math.min(100 - height, y));
        return { x, y, width, height };
      }
    }
  }

  // 3. Field objek eksplisit: x, y, width, height / left, top, right, bottom / x1, y1, x2, y2
  let x = getFirstNumberValue(item, ['x', 'left', 'x1', 'minX', 'min_x', 'xmin', 'bbox.x', 'bbox.left', 'bbox.x1', 'box.x', 'box.left', 'position.x', 'region.x']);
  let y = getFirstNumberValue(item, ['y', 'top', 'y1', 'minY', 'min_y', 'ymin', 'bbox.y', 'bbox.top', 'bbox.y1', 'box.y', 'box.top', 'position.y', 'region.y']);
  let width = getFirstNumberValue(item, ['width', 'w', 'bbox.width', 'box.width', 'position.width', 'region.width', 'size.width']);
  let height = getFirstNumberValue(item, ['height', 'h', 'bbox.height', 'box.height', 'position.height', 'region.height', 'size.height']);
  const right = getFirstNumberValue(item, ['right', 'x2', 'maxX', 'max_x', 'xmax', 'bbox.right', 'bbox.x2', 'box.right', 'region.right']);
  const bottom = getFirstNumberValue(item, ['bottom', 'y2', 'maxY', 'max_y', 'ymax', 'bbox.bottom', 'bbox.y2', 'box.bottom', 'region.bottom']);
  const cx = getFirstNumberValue(item, ['cx', 'centerX', 'center_x']);
  const cy = getFirstNumberValue(item, ['cy', 'centerY', 'center_y']);

  const allNums = [x, y, width, height, right, bottom, cx, cy].filter(n => n !== null);
  if (allNums.length === 0) return null;

  const div = batchScale?.anyIsUnit
    ? 0.01
    : batchScale?.anyIsThousand
      ? 10
      : detectScaleDivisor(allNums, false);

  if (x !== null) x /= div;
  if (y !== null) y /= div;
  if (width !== null) width /= div;
  if (height !== null) height /= div;
  const rScaled = right !== null ? right / div : null;
  const bScaled = bottom !== null ? bottom / div : null;
  const cxScaled = cx !== null ? cx / div : null;
  const cyScaled = cy !== null ? cy / div : null;

  if ((width === null || width <= 0) && x !== null && rScaled !== null) width = rScaled - x;
  if ((height === null || height <= 0) && y !== null && bScaled !== null) height = bScaled - y;
  if (x === null && cxScaled !== null && width !== null) x = cxScaled - width / 2;
  if (y === null && cyScaled !== null && height !== null) y = cyScaled - height / 2;

  if (x === null || y === null) return null;

  width = width !== null && width > 0 ? width : 10;
  height = height !== null && height > 0 ? height : 5;
  width = Math.max(1.5, Math.min(100, width));
  height = Math.max(1.5, Math.min(100, height));
  x = Math.max(0, Math.min(100 - width, x));
  y = Math.max(0, Math.min(100 - height, y));

  return { x, y, width, height };
}

function normalizeShape(value) {
  const shape = String(value || 'bubble').trim().toLowerCase();
  if (shape.includes('sfx') || shape.includes('sound')) return 'sfx';
  if (shape.includes('float') || shape.includes('sign') || shape.includes('free')) return 'floating';
  if (shape.includes('thought') || shape.includes('cloud')) return 'thought';
  if (shape.includes('box') || shape.includes('caption') || shape.includes('narration') || shape.includes('rect')) return 'box';
  return 'bubble';
}

function normalizeAlign(value) {
  const align = String(value || 'center').trim().toLowerCase();
  if (align.includes('left')) return 'left';
  if (align.includes('right')) return 'right';
  return 'center';
}

function normalizeOrientation(value, width, height) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw.includes('vert')) return 'vertical';
  if (raw.includes('horiz')) return 'horizontal';
  return height / Math.max(0.1, width) > 1.6 ? 'vertical' : 'horizontal';
}

function clampInt(value, min, max) {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : null;
}

function computeBlockIoU(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return 0;
  const inter = (x2 - x1) * (y2 - y1);
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

function deduplicateParsedBlocks(blocks) {
  if (blocks.length <= 1) return blocks;
  const kept = [];
  for (const b of blocks) {
    const dupIdx = kept.findIndex(k => computeBlockIoU(k, b) > 0.78);
    if (dupIdx === -1) {
      kept.push(b);
    } else if ((b.translation || '').length > (kept[dupIdx].translation || '').length) {
      kept[dupIdx] = b;
    }
  }
  return kept;
}

export function parseMangaOutput(text, options = {}) {
  const coordOrder = options?.coordOrder === 'xy' ? 'xy' : 'yx';
  if (!text) {
    return { blocks: [], wasTruncated: false, rawCount: 0 };
  }

  try {
    let arr = extractJsonBlocks(text);
    let wasTruncated = false;

    if (!Array.isArray(arr) || arr.length === 0) {
      const repaired = repairTruncatedJsonArray(text);
      if (repaired && repaired.length > 0) {
        arr = repaired;
        wasTruncated = true;
      }
    }

    const trimmed = cleanModelOutput(text);
    if (!trimmed.endsWith(']') && !trimmed.endsWith('}')) {
      wasTruncated = true;
    }

    if (!Array.isArray(arr) || arr.length === 0) {
      return { blocks: [], wasTruncated, rawCount: 0 };
    }

    const batchScale = detectBatchCoordScale(arr);

    const validItems = arr
      .filter(item => item && typeof item === 'object')
      .map(item => {
        const translation = getFirstTextValue(item, [
          'translation', 'translation.text', 'translated', 'translated.text',
          'translated_text', 'translatedText', 'target', 'target_text',
          'result', 'output', 'output.text', 'content', 'content.text',
          'message', 'value', 'text'
        ]);
        if (!translation) return null;

        const geometry = resolveGeometry(item, batchScale, coordOrder);
        if (!geometry) return null;

        const original = getFirstTextValue(item, [
          'original', 'original.text', 'source', 'source_text', 'sourceText',
          'original_text', 'originalText', 'detected_text', 'detectedText',
          'ocr', 'ocr_text', 'content.original', 'text'
        ]);

        const shape = normalizeShape(
          getFirstDefinedValue(item, ['shape', 'kind', 'type', 'bubbleType', 'regionType'])
        );
        const align = normalizeAlign(
          getFirstDefinedValue(item, ['align', 'alignment', 'text_align', 'textAlign'])
        );
        const orientation = normalizeOrientation(
          getFirstDefinedValue(item, ['orientation', 'direction', 'writing_mode']),
          geometry.width,
          geometry.height
        );
        const parsedLineCount = clampInt(
          Number.parseInt(getFirstDefinedValue(item, ['line_count', 'lineCount', 'lines']) ?? 0, 10),
          1,
          16
        );
        const parsedCharsPerLine = clampInt(
          Number.parseInt(getFirstDefinedValue(item, ['chars_per_line', 'charsPerLine']) ?? 0, 10),
          2,
          40
        );
        const parsedFontScale = coerceNumber(
          getFirstDefinedValue(item, ['font_scale', 'fontScale', 'text_scale', 'scale'])
        );

        return {
          x: Math.round(geometry.x * 100) / 100,
          y: Math.round(geometry.y * 100) / 100,
          width: Math.round(geometry.width * 100) / 100,
          height: Math.round(geometry.height * 100) / 100,
          original,
          translation,
          shape,
          align,
          orientation,
          lineCount: parsedLineCount,
          charsPerLine: parsedCharsPerLine,
          fontScale: parsedFontScale !== null ? Math.max(0.5, Math.min(2.2, parsedFontScale)) : 1.0
        };
      })
      .filter(Boolean);

    return {
      blocks: deduplicateParsedBlocks(validItems),
      wasTruncated,
      rawCount: arr.length
    };
  } catch {
    return { blocks: [], wasTruncated: true, rawCount: 0 };
  }
}

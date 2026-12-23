'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT_DIR = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'gemini-config.json');
const ANALYSES_PATH = path.join(DATA_DIR, 'frame-analyses.json');
const MAX_SAVED_ANALYSES = 40;

const AVAILABLE_MODELS = [
  { id: 'gemini-helium', label: 'Gemini Helium (Fast, default)' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon (Frontier balanced)' },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon (Deepest reasoning)' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (Workhorse)' }
];

const DEFAULT_MODEL = 'gemini-helium';

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function writeJsonAtomic(filePath, data) {
  ensureDataDir();
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function readRawConfig() {
  ensureDataDir();
  if (!fs.existsSync(CONFIG_PATH)) {
    return { apiKey: '', model: DEFAULT_MODEL };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    const validModel = AVAILABLE_MODELS.some((m) => m.id === parsed.model)
      ? parsed.model
      : DEFAULT_MODEL;
    return {
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '',
      model: validModel
    };
  } catch {
    return { apiKey: '', model: DEFAULT_MODEL };
  }
}

function resolveApiKey() {
  const envKey = (process.env.GEMINI_API_KEY || '').trim();
  if (envKey) return { apiKey: envKey, source: 'env' };
  const cfg = readRawConfig();
  if (cfg.apiKey) return { apiKey: cfg.apiKey, source: 'config' };
  return { apiKey: '', source: 'none' };
}

function maskKey(key) {
  if (!key) return '';
  if (key.length <= 8) return '••••••••';
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

function getPublicConfig() {
  const cfg = readRawConfig();
  const resolved = resolveApiKey();
  return {
    hasKey: Boolean(resolved.apiKey),
    keySource: resolved.source,
    maskedKey: maskKey(resolved.apiKey),
    hasConfigFileKey: Boolean(cfg.apiKey),
    model: cfg.model,
    models: AVAILABLE_MODELS
  };
}

function saveConfig(input = {}) {
  const prev = readRawConfig();
  const next = { ...prev };

  if (input.clearKey === true) {
    next.apiKey = '';
  } else if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
    next.apiKey = input.apiKey.trim();
  }

  if (typeof input.model === 'string' && AVAILABLE_MODELS.some((m) => m.id === input.model)) {
    next.model = input.model;
  }

  writeJsonAtomic(CONFIG_PATH, next);
  return getPublicConfig();
}

function readAnalyses() {
  ensureDataDir();
  if (!fs.existsSync(ANALYSES_PATH)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(ANALYSES_PATH, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveAnalysis(record) {
  const rec = record && typeof record === 'object' ? record : {};
  const list = readAnalyses();
  const id = rec.id && typeof rec.id === 'string' && rec.id.trim()
    ? rec.id.trim()
    : `fa_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const entry = {
    id,
    createdAt: new Date().toISOString(),
    imdbId: rec.imdbId || null,
    title: String(rec.title || rec.narrative?.identifiedTitle || rec.visual?.detectedTitle || 'Untitled Frame').slice(0, 200),
    year: String(rec.year || rec.narrative?.identifiedYear || rec.visual?.detectedYear || '').slice(0, 12),
    type: rec.type || rec.narrative?.identifiedType || rec.visual?.detectedType || '',
    thumbnail: typeof rec.thumbnail === 'string' && rec.thumbnail.startsWith('data:image/')
      ? rec.thumbnail.slice(0, 280000)
      : '',
    visual: rec.visual || null,
    narrative: rec.narrative || null
  };
  const next = [entry, ...list.filter((item) => item.id !== id)].slice(0, MAX_SAVED_ANALYSES);
  writeJsonAtomic(ANALYSES_PATH, next);
  return entry;
}

function deleteAnalysis(id) {
  const list = readAnalyses();
  const next = list.filter((item) => item.id !== id);
  writeJsonAtomic(ANALYSES_PATH, next);
  return { ok: true, count: next.length };
}

function normalizeImageInput(imageBase64, mimeType) {
  if (!imageBase64 || typeof imageBase64 !== 'string') {
    const err = new Error('Screenshot image data is required.');
    err.statusCode = 400;
    throw err;
  }
  let raw = imageBase64.trim();
  let mime = typeof mimeType === 'string' && mimeType.startsWith('image/') ? mimeType : 'image/jpeg';

  const dataUrlMatch = raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (dataUrlMatch) {
    mime = dataUrlMatch[1];
    raw = dataUrlMatch[2];
  }
  raw = raw.replace(/\s+/g, '');
  if (raw.length < 64) {
    const err = new Error('Image data appears empty or invalid.');
    err.statusCode = 400;
    throw err;
  }
  return { data: raw, mimeType: mime };
}

function sanitizeHex(val) {
  const s = String(val || '').trim();
  const hex6 = s.match(/#?([0-9a-fA-F]{6})\b/);
  if (hex6) return `#${hex6[1]}`.toUpperCase();
  const hex3 = s.match(/^#?([0-9a-fA-F]{3})$/);
  if (hex3) {
    const h = hex3[1];
    return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`.toUpperCase();
  }
  const rgb = s.match(/rgb\s*\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)/i);
  if (rgb) {
    const toHex = (n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
    return `#${toHex(rgb[1])}${toHex(rgb[2])}${toHex(rgb[3])}`.toUpperCase();
  }
  return '#8A7FA8';
}

function clamp(n, min, max, fallback = 50) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function extractTextFromCandidate(candidate) {
  const parts = candidate?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p) => typeof p?.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('\n')
    .trim();
}

function isPlainObject(val) {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function extractJsonObject(text) {
  if (!text) return null;
  const cleaned = text.trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (isPlainObject(parsed)) return parsed;
  } catch {
    // ignore and try fenced / braced extraction
  }
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    try {
      const parsed = JSON.parse(fenceMatch[1].trim());
      if (isPlainObject(parsed)) return parsed;
    } catch {
      // continue
    }
  }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) {
    const slice = cleaned.slice(start, end + 1);
    try {
      const parsed = JSON.parse(slice);
      if (isPlainObject(parsed)) return parsed;
    } catch {
      // try trimming trailing commas
      try {
        const parsed = JSON.parse(slice.replace(/,\s*([}\]])/g, '$1'));
        return isPlainObject(parsed) ? parsed : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

function extractGroundingCitations(candidate) {
  const chunks = candidate?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const seen = new Set();
  const out = [];
  for (const chunk of chunks) {
    const web = chunk?.web;
    if (!web?.uri || typeof web.uri !== 'string') continue;
    if (!/^https?:\/\//i.test(web.uri)) continue;
    const key = web.uri.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    let host = '';
    try {
      host = new URL(web.uri).hostname.replace(/^www\./, '');
    } catch {
      host = '';
    }
    out.push({
      title: String(web.title || host || 'Source').trim(),
      url: web.uri,
      source: host
    });
    if (out.length >= 8) break;
  }
  return out;
}

async function callGemini({ model, body, timeoutMs = 45000 }) {
  const { apiKey } = resolveApiKey();
  if (!apiKey) {
    const err = new Error('Gemini API key not configured. Open Settings to add your key or set GEMINI_API_KEY.');
    err.statusCode = 401;
    throw err;
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  let res;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (err) {
    const safeErrMsg = String(err?.message || 'Unknown error').split(apiKey).join('[redacted]');
    const outErr = new Error(
      err?.name === 'TimeoutError'
        ? 'Gemini request timed out. Try again or switch to Gemini Helium.'
        : `Network error calling Gemini API: ${safeErrMsg}`
    );
    outErr.statusCode = 504;
    throw outErr;
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const rawMsg = data?.error?.message || `Gemini API returned status ${res.status}`;
    // Ensure key never appears in error messages
    const safeMsg = rawMsg.split(apiKey).join('[redacted]');
    const err = new Error(safeMsg);
    err.statusCode = res.status === 401 || res.status === 403 ? 401 : (res.status === 429 ? 429 : 502);
    throw err;
  }

  const candidate = data?.candidates?.[0];
  if (!candidate) {
    const reason = data?.promptFeedback?.blockReason || 'No candidate returned';
    const err = new Error(`Gemini did not return an analysis (${reason}).`);
    err.statusCode = 502;
    throw err;
  }
  return candidate;
}

const VISUAL_SCHEMA = {
  type: 'OBJECT',
  properties: {
    detectedTitle: { type: 'STRING' },
    detectedYear: { type: 'STRING' },
    detectedType: { type: 'STRING' },
    confidence: { type: 'STRING' },
    sceneSummary: { type: 'STRING' },
    colors: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          hex: { type: 'STRING' },
          percentage: { type: 'NUMBER' },
          role: { type: 'STRING' }
        },
        required: ['name', 'hex', 'percentage', 'role']
      }
    },
    colorHarmony: {
      type: 'OBJECT',
      properties: {
        type: { type: 'STRING' },
        explanation: { type: 'STRING' }
      },
      required: ['type', 'explanation']
    },
    composition: {
      type: 'OBJECT',
      properties: {
        style: { type: 'STRING' },
        techniques: { type: 'ARRAY', items: { type: 'STRING' } },
        framing: { type: 'STRING' },
        aspectRatioEstimate: { type: 'STRING' },
        depthLayers: { type: 'ARRAY', items: { type: 'STRING' } },
        focalPoint: {
          type: 'OBJECT',
          properties: {
            x: { type: 'NUMBER' },
            y: { type: 'NUMBER' },
            description: { type: 'STRING' }
          },
          required: ['x', 'y', 'description']
        },
        note: { type: 'STRING' }
      },
      required: ['style', 'techniques', 'framing', 'aspectRatioEstimate', 'depthLayers', 'focalPoint', 'note']
    },
    lighting: {
      type: 'OBJECT',
      properties: {
        style: { type: 'STRING' },
        mood: { type: 'STRING' },
        keyDirection: { type: 'STRING' },
        contrastRatio: { type: 'STRING' },
        colorTemperature: { type: 'STRING' },
        quality: { type: 'STRING' },
        practicalSources: { type: 'ARRAY', items: { type: 'STRING' } },
        note: { type: 'STRING' }
      },
      required: ['style', 'mood', 'keyDirection', 'contrastRatio', 'colorTemperature', 'quality', 'practicalSources', 'note']
    },
    lensSpecs: {
      type: 'OBJECT',
      properties: {
        focalLengthEstimate: { type: 'STRING' },
        apertureEstimate: { type: 'STRING' },
        depthOfField: { type: 'STRING' },
        shotScale: { type: 'STRING' },
        cameraAngle: { type: 'STRING' },
        cameraMovementCues: { type: 'STRING' },
        filmLookEstimate: { type: 'STRING' },
        note: { type: 'STRING' }
      },
      required: [
        'focalLengthEstimate',
        'apertureEstimate',
        'depthOfField',
        'shotScale',
        'cameraAngle',
        'cameraMovementCues',
        'filmLookEstimate',
        'note'
      ]
    }
  },
  required: [
    'detectedTitle',
    'detectedYear',
    'detectedType',
    'confidence',
    'sceneSummary',
    'colors',
    'colorHarmony',
    'composition',
    'lighting',
    'lensSpecs'
  ]
};

async function analyzeVisual({ imageBase64, mimeType, titleHint, yearHint, typeHint, modelOverride, thinkingLevel }) {
  const img = normalizeImageInput(imageBase64, mimeType);
  const cfg = readRawConfig();
  const model = AVAILABLE_MODELS.some((m) => m.id === modelOverride) ? modelOverride : cfg.model;

  const hintLines = [];
  if (titleHint) hintLines.push(`User-provided title hint: "${titleHint}"`);
  if (yearHint) hintLines.push(`Year hint: ${yearHint}`);
  if (typeHint) hintLines.push(`Media type hint: ${typeHint}`);

  const prompt = [
    'You are a friendly film analyst writing for a casual movie fan / beginner.',
    'Analyze this movie or TV show frame strictly from what is visible.',
    hintLines.length ? hintLines.join('\n') : 'No title was provided. If you recognize the film or series, name it in detectedTitle; otherwise set detectedTitle to "Unknown".',
    '',
    'CRITICAL STYLE RULES:',
    '- Write short, scannable, beginner-friendly UI labels — NEVER paragraphs, NEVER jargon walls, NEVER think out loud.',
    '- Keep every single field ultra-tight so it fits neatly in a small dashboard card.',
    '',
    'Return structured JSON matching the schema:',
    '- detectedTitle: exact film/series name (prefer user hint if it fits, else best match or "Unknown")',
    '- detectedYear: 4-digit year string or ""',
    '- detectedType: "movie", "series", or "unknown"',
    '- confidence: "high", "medium", or "low"',
    '- sceneSummary: 1 short sentence (max 14 words) describing what is visibly happening.',
    '- colors: 5 to 6 prominent colors ordered by share. Short evocative names (2 words max, e.g., "Amber Glow", "Teal Shadow"), exact #RRGGBB hex string with leading "#" matching the actual frame pixels (e.g., "#C97E2E", "#1A2B2E" — NEVER repeat the same hex), integer percentage summing near 100, role ("dominant", "secondary", "accent", "shadow", or "highlight").',
    '- colorHarmony: type ("Complementary", "Split-Complementary", "Analogous", "Triadic", "Monochromatic", "Tetradic", or "Neutral + Accent") and 1 short plain-English sentence (max 16 words) on the mood it creates.',
    '- composition:',
    '  - style: 2-4 words (e.g., "Peek-Through Two-Shot")',
    '  - techniques: 2-4 short pills (2-3 words each, e.g., "Frame in frame", "Blurred foreground")',
    '  - framing: max 10 words in plain English (e.g., "Tight shot peering past cluttered wires at both faces")',
    '  - aspectRatioEstimate: short ratio (e.g., "16:9" or "2.39:1")',
    '  - depthLayers: 3 short chips (max 5 words each, e.g., "FG: Glowing amber glass", "MG: Two reacting faces", "BG: Soft dim wall")',
    '  - focalPoint: { x: 0-100, y: 0-100, description: max 6 words (e.g., "Dirk\'s wide eyes through gap") }',
    '  - note: 1 plain-English takeaway (max 15 words) explaining what the framing makes you feel.',
    '- lighting:',
    '  - style: 2-4 words (e.g., "Low-Key Sci-Fi Uplight")',
    '  - mood: 2 WORDS MAX (e.g., "Eerie wonder" or "Quiet tension")',
    '  - keyDirection: 2-4 words (e.g., "From below, center")',
    '  - contrastRatio: 2-3 words (e.g., "High (8:1)")',
    '  - colorTemperature: 2-5 words (e.g., "Warm 3000K + Cool 6500K")',
    '  - quality: 2-4 words (e.g., "Soft glow, crisp glints")',
    '  - practicalSources: 2-3 short tags (2-4 words each, e.g., "Amber glass block", "Off-frame cyan core")',
    '  - note: 1 plain-English takeaway (max 15 words) explaining why the lighting sets this mood.',
    '- lensSpecs:',
    '  - focalLengthEstimate: short value ONLY (e.g., "50–85mm")',
    '  - apertureEstimate: short value ONLY (e.g., "f/2.0–2.8")',
    '  - depthOfField: 1-3 words ONLY (e.g., "Shallow bokeh")',
    '  - shotScale: 1-3 words ONLY (e.g., "Close-Up")',
    '  - cameraAngle: 1-2 words ONLY (e.g., "Eye-level")',
    '  - cameraMovementCues: 2-3 words ONLY (e.g., "Static tripod")',
    '  - filmLookEstimate: 2-3 words ONLY (e.g., "Clean digital")',
    '  - note: 1 short honest sentence (max 14 words) saying these are visual estimates from a single frame.'
  ].join('\n');

  const candidate = await callGemini({
    model,
    timeoutMs: 45000,
    body: {
      contents: [
        {
          role: 'user',
          parts: [
            { inline_data: { mime_type: img.mimeType, data: img.data } },
            { text: prompt }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 2500,
        thinkingConfig: { thinkingLevel: (thinkingLevel === 'high' ? 'high' : (thinkingLevel === 'medium' ? 'medium' : 'minimal')) },
        responseMimeType: 'application/json',
        responseSchema: VISUAL_SCHEMA
      }
    }
  });

  const text = extractTextFromCandidate(candidate);
  const parsed = extractJsonObject(text);
  if (!parsed) {
    const err = new Error('Could not parse visual analysis JSON from Gemini.');
    err.statusCode = 502;
    throw err;
  }

  const colors = Array.isArray(parsed.colors)
    ? parsed.colors.slice(0, 6).map((c) => ({
      name: String(c?.name || 'Color').trim(),
      hex: sanitizeHex(c?.hex),
      percentage: Math.round(clamp(c?.percentage, 1, 100, 15)),
      role: String(c?.role || 'accent').trim().toLowerCase()
    }))
    : [];

  return {
    model,
    detectedTitle: String(parsed.detectedTitle || titleHint || 'Unknown').trim(),
    detectedYear: String(parsed.detectedYear || yearHint || '').trim(),
    detectedType: String(parsed.detectedType || typeHint || 'unknown').toLowerCase(),
    confidence: String(parsed.confidence || 'medium').toLowerCase(),
    sceneSummary: String(parsed.sceneSummary || '').trim(),
    colors,
    colorHarmony: {
      type: String(parsed.colorHarmony?.type || 'Neutral + Accent').trim(),
      explanation: String(parsed.colorHarmony?.explanation || '').trim()
    },
    composition: {
      style: String(parsed.composition?.style || '').trim(),
      techniques: Array.isArray(parsed.composition?.techniques) ? parsed.composition.techniques.map(String).slice(0, 5) : [],
      framing: String(parsed.composition?.framing || '').trim(),
      aspectRatioEstimate: String(parsed.composition?.aspectRatioEstimate || '').trim(),
      depthLayers: Array.isArray(parsed.composition?.depthLayers) ? parsed.composition.depthLayers.map(String).slice(0, 4) : [],
      focalPoint: {
        x: Math.round(clamp(parsed.composition?.focalPoint?.x, 4, 96, 50)),
        y: Math.round(clamp(parsed.composition?.focalPoint?.y, 4, 96, 50)),
        description: String(parsed.composition?.focalPoint?.description || '').trim()
      },
      note: String(parsed.composition?.note || '').trim()
    },
    lighting: {
      style: String(parsed.lighting?.style || '').trim(),
      mood: String(parsed.lighting?.mood || '').trim(),
      keyDirection: String(parsed.lighting?.keyDirection || '').trim(),
      contrastRatio: String(parsed.lighting?.contrastRatio || '').trim(),
      colorTemperature: String(parsed.lighting?.colorTemperature || '').trim(),
      quality: String(parsed.lighting?.quality || '').trim(),
      practicalSources: Array.isArray(parsed.lighting?.practicalSources) ? parsed.lighting.practicalSources.map(String).slice(0, 5) : [],
      note: String(parsed.lighting?.note || '').trim()
    },
    lensSpecs: {
      focalLengthEstimate: String(parsed.lensSpecs?.focalLengthEstimate || '').trim(),
      apertureEstimate: String(parsed.lensSpecs?.apertureEstimate || '').trim(),
      depthOfField: String(parsed.lensSpecs?.depthOfField || '').trim(),
      shotScale: String(parsed.lensSpecs?.shotScale || '').trim(),
      cameraAngle: String(parsed.lensSpecs?.cameraAngle || '').trim(),
      cameraMovementCues: String(parsed.lensSpecs?.cameraMovementCues || '').trim(),
      filmLookEstimate: String(parsed.lensSpecs?.filmLookEstimate || '').trim(),
      note: String(parsed.lensSpecs?.note || '').trim()
    }
  };
}

async function analyzeNarrative({
  imageBase64,
  mimeType,
  titleHint,
  yearHint,
  typeHint,
  visualSummary,
  directorHint,
  modelOverride,
  thinkingLevel
}) {
  const img = normalizeImageInput(imageBase64, mimeType);
  const cfg = readRawConfig();
  const model = AVAILABLE_MODELS.some((m) => m.id === modelOverride) ? modelOverride : cfg.model;

  const targetLabel = [titleHint, yearHint ? `(${yearHint})` : ''].filter(Boolean).join(' ').trim();
  const prompt = [
    'You are a film historian and story analyst with Google Search access.',
    'Use Google Search to ground your answer in real, verifiable information about the movie or TV show depicted in this frame.',
    targetLabel ? `Target title: ${targetLabel}${typeHint ? ` [${typeHint}]` : ''}` : 'No title was supplied — identify the movie or TV show from the frame and verify with Google Search.',
    directorHint ? `Director/creator hint: ${directorHint}` : '',
    visualSummary ? `Visual description of the frame: ${visualSummary}` : '',
    '',
    'Search the web for the plot summary, scene breakdown, characters, actors, and critical reception so you accurately link this frame to the story.',
    'Then output ONLY a single valid JSON object (no markdown commentary outside JSON) with this exact shape:',
    '{',
    '  "identifiedTitle": "Exact Title",',
    '  "identifiedYear": "YYYY",',
    '  "identifiedType": "movie" | "series" | "unknown",',
    '  "episodeOrTimestamp": "e.g. Act II (~01:12:00) or S01E05 • The Grim Barbarity",',
    '  "sceneContext": "2-3 sentences explaining what is happening right here in the story (keep it clear for a casual viewer).",',
    '  "spoilerText": "1-2 sentences covering the bigger twist/consequence this scene sets up or pays off (empty string if none).",',
    '  "narrativeSignificance": "1-2 sentences on why this frame matters thematically or emotionally.",',
    '  "plainEnglishTakeaway": "1 short, layperson-friendly sentence summarizing the tension/pacing feeling of this moment.",',
    '  "pacingLabel": "e.g. Slow-burn simmer | Rising suspense | Peak confrontation | Quiet aftermath",',
    '  "emotionalTone": "e.g. Dread & curiosity | Triumphant relief | Bittersweet stillness",',
    '  "currentFramePositionPct": 48,',
    '  "characters": [',
    '    {',
    '      "name": "Character Name",',
    '      "actor": "Actor Name",',
    '      "roleInScene": "1 concise sentence on what they are doing or feeling here",',
    '      "arcNote": "1 short phrase on their story arc at this moment",',
    '      "isSpoiler": false',
    '    }',
    '  ],',
    '  "storyBeats": [',
    '    {',
    '      "label": "Short Beat Name (2-4 words)",',
    '      "positionPct": 12,',
    '      "tension": 25,',
    '      "description": "1 concise sentence explaining this beat.",',
    '      "isCurrentFrame": false,',
    '      "isSpoiler": false',
    '    }',
    '  ],',
    '  "tensionCurve": [',
    '    {',
    '      "positionPct": 0,',
    '      "tension": 20,',
    '      "phase": "Setup",',
    '      "label": "Opening"',
    '    }',
    '  ]',
    '}',
    '',
    'Rules:',
    '- Keep every text value crisp, beginner-friendly, and scannable — short sentences, no academic essays or walls of text.',
    '- Provide 10 to 12 points in tensionCurve spanning positionPct 0 to 100 smoothly (tension 0 to 100), so a layperson can instantly read the pacing rollercoaster.',
    '- Provide 5 to 7 storyBeats ordered from 0 to 100. Mark EXACTLY ONE beat with "isCurrentFrame": true, matching currentFramePositionPct.',
    '- Mark beats/character notes containing major twists, deaths, or endings with "isSpoiler": true.',
    '- Do NOT invent citations inside JSON; real web links come from Google Search grounding metadata.',
    '- Output strictly valid JSON only.'
  ].filter(Boolean).join('\n');

  const candidate = await callGemini({
    model,
    timeoutMs: 60000,
    body: {
      contents: [
        {
          role: 'user',
          parts: [
            { inline_data: { mime_type: img.mimeType, data: img.data } },
            { text: prompt }
          ]
        }
      ],
      tools: [{ google_search: {} }],
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: 4096,
        thinkingConfig: { thinkingLevel: (thinkingLevel === 'high' ? 'high' : (thinkingLevel === 'medium' ? 'medium' : 'low')) }
      }
    }
  });

  const text = extractTextFromCandidate(candidate);
  const parsed = extractJsonObject(text);
  const citations = extractGroundingCitations(candidate);
  const searchQueries = Array.isArray(candidate?.groundingMetadata?.webSearchQueries)
    ? candidate.groundingMetadata.webSearchQueries.slice(0, 5)
    : [];

  if (!parsed) {
    // Return graceful partial narrative so citations & summary aren't lost
    return {
      model,
      identifiedTitle: titleHint || 'Unknown',
      identifiedYear: yearHint || '',
      identifiedType: typeHint || 'unknown',
      episodeOrTimestamp: '',
      sceneContext: text.slice(0, 600) || 'Unable to retrieve structured narrative context for this frame.',
      spoilerText: '',
      narrativeSignificance: '',
      plainEnglishTakeaway: '',
      pacingLabel: '',
      emotionalTone: '',
      currentFramePositionPct: 50,
      characters: [],
      storyBeats: [],
      tensionCurve: [],
      citations,
      searchQueries
    };
  }

  const curve = Array.isArray(parsed.tensionCurve)
    ? parsed.tensionCurve
      .map((p) => ({
        positionPct: Math.round(clamp(p?.positionPct, 0, 100, 0)),
        tension: Math.round(clamp(p?.tension, 0, 100, 50)),
        phase: String(p?.phase || '').trim(),
        label: String(p?.label || '').trim()
      }))
      .sort((a, b) => a.positionPct - b.positionPct)
    : [];

  const beats = Array.isArray(parsed.storyBeats)
    ? parsed.storyBeats
      .map((b) => ({
        label: String(b?.label || 'Story Beat').trim(),
        positionPct: Math.round(clamp(b?.positionPct, 0, 100, 50)),
        tension: Math.round(clamp(b?.tension, 0, 100, 50)),
        description: String(b?.description || '').trim(),
        isCurrentFrame: Boolean(b?.isCurrentFrame),
        isSpoiler: Boolean(b?.isSpoiler)
      }))
      .sort((a, b) => a.positionPct - b.positionPct)
    : [];

  const framePos = Math.round(clamp(parsed.currentFramePositionPct, 0, 100, beats.find((b) => b.isCurrentFrame)?.positionPct ?? 50));

  if (beats.length && !beats.some((b) => b.isCurrentFrame)) {
    let closestIdx = 0;
    let bestDist = Infinity;
    beats.forEach((b, i) => {
      const d = Math.abs(b.positionPct - framePos);
      if (d < bestDist) {
        bestDist = d;
        closestIdx = i;
      }
    });
    beats[closestIdx].isCurrentFrame = true;
  }

  const characters = Array.isArray(parsed.characters)
    ? parsed.characters.slice(0, 8).map((c) => ({
      name: String(c?.name || 'Unknown').trim(),
      actor: String(c?.actor || '').trim(),
      roleInScene: String(c?.roleInScene || '').trim(),
      arcNote: String(c?.arcNote || '').trim(),
      isSpoiler: Boolean(c?.isSpoiler)
    }))
    : [];

  return {
    model,
    identifiedTitle: String(parsed.identifiedTitle || titleHint || 'Unknown').trim(),
    identifiedYear: String(parsed.identifiedYear || yearHint || '').trim(),
    identifiedType: String(parsed.identifiedType || typeHint || 'unknown').toLowerCase(),
    episodeOrTimestamp: String(parsed.episodeOrTimestamp || '').trim(),
    sceneContext: String(parsed.sceneContext || '').trim(),
    spoilerText: String(parsed.spoilerText || '').trim(),
    narrativeSignificance: String(parsed.narrativeSignificance || '').trim(),
    plainEnglishTakeaway: String(parsed.plainEnglishTakeaway || '').trim(),
    pacingLabel: String(parsed.pacingLabel || '').trim(),
    emotionalTone: String(parsed.emotionalTone || '').trim(),
    currentFramePositionPct: framePos,
    characters,
    storyBeats: beats,
    tensionCurve: curve,
    citations,
    searchQueries
  };
}

module.exports = {
  getPublicConfig,
  saveConfig,
  readAnalyses,
  saveAnalysis,
  deleteAnalysis,
  analyzeVisual,
  analyzeNarrative
};

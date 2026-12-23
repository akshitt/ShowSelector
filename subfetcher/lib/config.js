import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHOWFETCHER_ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(SHOWFETCHER_ROOT, 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'subtitles-config.json');
const LEGACY_CONFIG_PATH = path.resolve(SHOWFETCHER_ROOT, '..', 'SubFetcher', 'config.json');

export const DEFAULT_CONFIG = {
  defaultLanguage: 'en',
  namingMode: 'same', // 'same' (<stem>.srt) | 'lang' (<stem>.<lang2>.srt)
  overwriteMode: 'suffix', // 'suffix' | 'overwrite'
  includeSubfolders: true,
  recentFolders: [],
  enabledProviders: {
    opensubtitlesV3: true,
    gestdown: true,
    subf2m: true,
    tvsubtitles: true,
    yify: true,
    ytssubs: true,
    moviesubtitles: true,
    opensubtitlesOfficial: true,
    subdl: true,
  },
  apiKeys: {
    opensubtitles: '',
    subdl: '',
  },
};

function mergeConfig(raw = {}) {
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    recentFolders: Array.isArray(raw.recentFolders)
      ? raw.recentFolders.filter((p) => typeof p === 'string' && p.trim()).slice(0, 10)
      : [],
    enabledProviders: {
      ...DEFAULT_CONFIG.enabledProviders,
      ...(raw.enabledProviders && typeof raw.enabledProviders === 'object' ? raw.enabledProviders : {}),
    },
    apiKeys: {
      ...DEFAULT_CONFIG.apiKeys,
      ...(raw.apiKeys && typeof raw.apiKeys === 'object' ? raw.apiKeys : {}),
    },
  };
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function seedFromLegacyIfNeeded() {
  ensureDataDir();
  if (fs.existsSync(CONFIG_PATH) || !fs.existsSync(LEGACY_CONFIG_PATH)) {
    return;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(LEGACY_CONFIG_PATH, 'utf8'));
    const seeded = mergeConfig(raw);
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(seeded, null, 2) + '\n', 'utf8');
  } catch {
    // Ignore malformed legacy config and fall back to defaults
  }
}

export function loadConfig() {
  try {
    seedFromLegacyIfNeeded();
    if (!fs.existsSync(CONFIG_PATH)) {
      return mergeConfig({});
    }
    const text = fs.readFileSync(CONFIG_PATH, 'utf8');
    return mergeConfig(JSON.parse(text));
  } catch {
    return mergeConfig({});
  }
}

export function saveConfig(partialOrFull) {
  ensureDataDir();
  const current = loadConfig();
  const next = mergeConfig({
    ...current,
    ...partialOrFull,
    enabledProviders: {
      ...current.enabledProviders,
      ...(partialOrFull?.enabledProviders || {}),
    },
    apiKeys: {
      ...current.apiKeys,
      ...(partialOrFull?.apiKeys || {}),
    },
  });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return next;
}

export function addRecentFolder(folderPath) {
  const normalized = path.resolve(folderPath);
  const current = loadConfig();
  const filtered = current.recentFolders.filter(
    (p) => p.toLowerCase() !== normalized.toLowerCase()
  );
  const recentFolders = [normalized, ...filtered].slice(0, 10);
  return saveConfig({ recentFolders });
}

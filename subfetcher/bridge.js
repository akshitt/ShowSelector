import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { addRecentFolder, loadConfig, saveConfig } from './lib/config.js';
import { LANGUAGES } from './lib/languages.js';
import { resolveMedia } from './lib/metadata.js';
import { fetchSubtitleContent, searchAllProviders } from './lib/providers/index.js';
import {
  computeOpenSubtitlesHash,
  findExistingSubtitles,
  isVideoFile,
  parseVideoFilename,
  scanFolder as scanVideoFolder,
} from './lib/scanner.js';
import { pickFolder as openFolderDialog, revealInExplorer as revealPathInExplorer } from './lib/winDialog.js';
import { decodeSubtitleText } from './lib/zip.js';

const hashCache = new Map();

function createHttpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

async function getCachedHash(videoPath) {
  try {
    const st = await fsp.stat(videoPath);
    const key = `${videoPath}|${st.mtimeMs}|${st.size}`;
    if (hashCache.has(key)) return hashCache.get(key);
    const hash = await computeOpenSubtitlesHash(videoPath);
    hashCache.set(key, hash);
    return hash;
  } catch {
    return null;
  }
}

function sanitizeFilenamePart(str) {
  return String(str || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();
}

function resolveDestinationPath(dir, baseName, ext, languageCode, namingMode, overwriteMode) {
  const cleanExt = ext && ext.startsWith('.') ? ext.toLowerCase() : '.srt';
  const langSuffix =
    languageCode && languageCode !== 'all' && languageCode !== 'und' ? `.${languageCode}` : '';

  const targetName =
    namingMode === 'lang' && langSuffix
      ? `${baseName}${langSuffix}${cleanExt}`
      : `${baseName}${cleanExt}`;
  const targetPath = path.join(dir, targetName);

  if (overwriteMode === 'overwrite' || !fs.existsSync(targetPath)) {
    return targetPath;
  }

  // Try language suffix first if currently in 'same' mode
  if (namingMode !== 'lang' && langSuffix) {
    const withLang = path.join(dir, `${baseName}${langSuffix}${cleanExt}`);
    if (!fs.existsSync(withLang)) return withLang;
  }

  for (let i = 1; i <= 99; i++) {
    const candidate = path.join(
      dir,
      `${baseName}${namingMode === 'lang' && langSuffix ? langSuffix : ''}.${i}${cleanExt}`
    );
    if (!fs.existsSync(candidate)) return candidate;
  }
  return targetPath;
}

function buildSubtitleDestination(videoPath, ext, languageCode, namingMode, overwriteMode) {
  const parsed = path.parse(videoPath);
  return resolveDestinationPath(parsed.dir, parsed.name, ext, languageCode, namingMode, overwriteMode);
}

function buildManualSubtitleDestination(
  downloadsDir,
  { title, year, type, season, episode, ext, languageCode, releaseName, innerFilename, namingMode, overwriteMode }
) {
  const cleanTitle = sanitizeFilenamePart(title);
  let baseName = '';
  if (cleanTitle) {
    if (type === 'series' && season != null && episode != null) {
      const s2 = String(season).padStart(2, '0');
      const e2 = String(episode).padStart(2, '0');
      baseName = `${cleanTitle} S${s2}E${e2}`;
    } else if (year) {
      baseName = `${cleanTitle} (${year})`;
    } else {
      baseName = cleanTitle;
    }
  } else {
    const fallbackName = path.parse(innerFilename || releaseName || 'subtitle').name;
    baseName = sanitizeFilenamePart(fallbackName) || 'subtitle';
  }

  return resolveDestinationPath(downloadsDir, baseName, ext, languageCode, namingMode, overwriteMode);
}

export function parseQuickQuery(rawQuery) {
  const raw = String(rawQuery || '').trim();
  if (!raw) {
    return { title: '', imdbId: null, type: null, year: null, season: null, episode: null };
  }

  if (/^tt\d+$/i.test(raw)) {
    return {
      title: '',
      imdbId: raw.toLowerCase(),
      type: null,
      year: null,
      season: null,
      episode: null,
    };
  }

  let working = raw;
  let season = null;
  let episode = null;
  let type = null;
  let year = null;

  const seMatch = working.match(
    /(?:^|[\s._-])(?:s(\d{1,2})\s*[._x-]?\s*e(\d{1,3})|(\d{1,2})x(\d{1,3}))(?=$|[\s._-])/i
  );
  if (seMatch) {
    season = Number(seMatch[1] ?? seMatch[3]);
    episode = Number(seMatch[2] ?? seMatch[4]);
    type = 'series';
    working = working.replace(seMatch[0], ' ');
  }

  const yearMatch = working.match(/(?:^|\s|\()(19\d{2}|20\d{2})(?:\)?)(?=\s*$)/);
  if (yearMatch) {
    year = Number(yearMatch[1]);
    working =
      working.slice(0, yearMatch.index) + working.slice(yearMatch.index + yearMatch[0].length);
  }

  const title = working
    .replace(/[._]+/g, ' ')
    .replace(/\s*[-|]+\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return { title, imdbId: null, type, year, season, episode };
}

export function getSubConfig() {
  return loadConfig();
}

export function saveSubConfig(patch) {
  return saveConfig(patch || {});
}

export function getLanguages() {
  return LANGUAGES;
}

export function getDownloadsDir() {
  const dir = path.join(os.homedir(), 'Downloads');
  try {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  } catch {
    return os.homedir();
  }
}

export async function pickFolder(initialDir = '') {
  const config = loadConfig();
  const effectiveInitial = initialDir || config.recentFolders[0] || '';
  return openFolderDialog(effectiveInitial);
}

export function revealInExplorer(filePath) {
  const target = String(filePath || '').trim();
  if (!target) {
    throw createHttpError(400, 'filePath is required');
  }
  revealPathInExplorer(target);
}

export function scanFolder(folderPath, opts = {}) {
  const cleanFolder = String(folderPath || '').trim();
  if (!cleanFolder) {
    throw createHttpError(400, 'folderPath is required');
  }
  const config = loadConfig();
  const recursive = opts.recursive !== undefined ? Boolean(opts.recursive) : config.includeSubfolders;
  const files = scanVideoFolder(cleanFolder, { recursive });
  const updatedConfig = addRecentFolder(cleanFolder);
  return {
    folderPath: path.resolve(cleanFolder),
    files,
    recentFolders: updatedConfig.recentFolders,
  };
}

async function resolveSearchContext({ videoPath, query, override, language } = {}) {
  const cleanVideoPath = String(videoPath || '').trim();
  const config = loadConfig();
  const effectiveLanguage = language || config.defaultLanguage || 'en';
  const ov = override || {};

  if (cleanVideoPath) {
    if (!fs.existsSync(cleanVideoPath)) {
      throw createHttpError(400, 'Valid videoPath is required');
    }

    const stat = fs.statSync(cleanVideoPath);
    const parsed = parseVideoFilename(cleanVideoPath, stat.size);

    const videoInfo = {
      ...parsed,
      title: ov.title ? String(ov.title).trim() : parsed.title,
      year: ov.year ? Number(ov.year) : parsed.year,
      type: ov.type === 'series' || ov.type === 'movie' ? ov.type : parsed.type,
      season:
        ov.season !== undefined && ov.season !== '' && ov.season !== null
          ? Number(ov.season)
          : parsed.season,
      episode:
        ov.episode !== undefined && ov.episode !== '' && ov.episode !== null
          ? Number(ov.episode)
          : parsed.episode,
      movieHash: await getCachedHash(cleanVideoPath),
    };

    const media = await resolveMedia({
      title: videoInfo.title,
      folderTitle: ov.title ? null : parsed.folderTitle,
      year: videoInfo.year,
      type: videoInfo.type,
      imdbId: ov.imdbId || null,
    });

    return {
      videoInfo,
      media,
      hash: videoInfo.movieHash,
      language: effectiveLanguage,
      config,
      isManual: false,
    };
  }

  const parsedQuery = parseQuickQuery(query || '');
  const imdbId = ov.imdbId ? String(ov.imdbId).trim() : parsedQuery.imdbId;
  const title =
    ov.title !== undefined && ov.title !== null && String(ov.title).trim() !== ''
      ? String(ov.title).trim()
      : parsedQuery.title;

  if (!title && !imdbId) {
    throw createHttpError(400, 'Search query, title, or IMDb ID is required');
  }

  const year =
    ov.year !== undefined && ov.year !== '' && ov.year !== null ? Number(ov.year) : parsedQuery.year;
  let season =
    ov.season !== undefined && ov.season !== '' && ov.season !== null
      ? Number(ov.season)
      : parsedQuery.season;
  let episode =
    ov.episode !== undefined && ov.episode !== '' && ov.episode !== null
      ? Number(ov.episode)
      : parsedQuery.episode;

  const explicitType =
    ov.type === 'series' || ov.type === 'movie'
      ? ov.type
      : season != null || episode != null
      ? 'series'
      : parsedQuery.type || 'auto';

  const media = await resolveMedia({
    title: title || imdbId,
    folderTitle: null,
    year,
    type: explicitType,
    imdbId,
  });

  const finalType = explicitType !== 'auto' ? explicitType : media.type || 'movie';
  if (finalType === 'series') {
    if (season == null) season = 1;
    if (episode == null) episode = 1;
  } else {
    season = null;
    episode = null;
  }

  const resolvedTitle = media.title || title || imdbId;
  const videoInfo = {
    filePath: null,
    dir: null,
    relativeDir: '',
    fileName: '',
    stem: resolvedTitle,
    ext: '',
    fileSize: 0,
    title: resolvedTitle,
    folderTitle: null,
    year: year || media.year || null,
    type: finalType,
    season,
    episode,
    resolution: null,
    source: null,
    codec: null,
    releaseGroup: null,
    movieHash: null,
    isManual: true,
  };

  return {
    videoInfo,
    media,
    hash: null,
    language: effectiveLanguage,
    config,
    isManual: true,
  };
}

export async function searchSubtitles({ videoPath, query, override, language } = {}) {
  const ctx = await resolveSearchContext({ videoPath, query, override, language });
  const { results, providerStats } = await searchAllProviders({
    videoInfo: ctx.videoInfo,
    media: ctx.media,
    language: ctx.language,
    config: ctx.config,
  });

  return {
    videoInfo: ctx.videoInfo,
    media: ctx.media,
    hash: ctx.hash,
    results,
    providerStats,
    isManual: ctx.isManual,
  };
}

export async function searchSubtitlesStream({ videoPath, query, override, language, signal = null, onEvent } = {}) {
  const ctx = await resolveSearchContext({ videoPath, query, override, language });
  if (signal?.aborted) return;

  const { results } = await searchAllProviders({
    videoInfo: ctx.videoInfo,
    media: ctx.media,
    language: ctx.language,
    config: ctx.config,
    signal,
    onProviderStart: (providerStats) => {
      onEvent?.({
        type: 'meta',
        videoInfo: ctx.videoInfo,
        media: ctx.media,
        hash: ctx.hash,
        providerStats,
        isManual: ctx.isManual,
      });
    },
    onProviderResult: ({ stat, items }) => {
      onEvent?.({ type: 'provider', stat, items });
    },
  });

  if (!signal?.aborted) {
    onEvent?.({ type: 'done', totalCount: results.length });
  }
}

export async function previewSubtitle({ item, videoFilename, season, episode } = {}) {
  if (!item) {
    throw createHttpError(400, 'item is required');
  }
  const config = loadConfig();
  const extracted = await fetchSubtitleContent(item, config, {
    videoFilename: videoFilename || '',
    season: season ?? null,
    episode: episode ?? null,
  });
  const fullText = decodeSubtitleText(extracted.content);
  const lines = fullText.replace(/\r\n/g, '\n').split('\n');
  const cuesCount = (fullText.match(/-->/g) || []).length;
  const previewLines = lines.slice(0, 140).join('\n');

  return {
    text: previewLines,
    truncated: lines.length > 140,
    totalLines: lines.length,
    cuesCount,
    innerFilename: extracted.innerFilename,
    ext: extracted.ext,
    allEntries: extracted.allEntries,
  };
}

export async function downloadSubtitle({
  videoPath,
  item,
  season,
  episode,
  manualMeta,
  namingMode,
  overwriteMode,
} = {}) {
  if (!item) {
    throw createHttpError(400, 'item is required');
  }
  const cleanVideoPath = String(videoPath || '').trim();
  const config = loadConfig();
  const effectiveNamingMode = namingMode || config.namingMode || 'same';
  const effectiveOverwriteMode = overwriteMode || config.overwriteMode || 'suffix';

  if (cleanVideoPath) {
    if (!fs.existsSync(cleanVideoPath) || !isVideoFile(cleanVideoPath)) {
      throw createHttpError(400, 'Target must be an existing video file');
    }

    const parsed = parseVideoFilename(cleanVideoPath);
    const extracted = await fetchSubtitleContent(item, config, {
      videoFilename: parsed.fileName,
      season: season ?? parsed.season,
      episode: episode ?? parsed.episode,
    });

    const destPath = buildSubtitleDestination(
      cleanVideoPath,
      extracted.ext,
      item?.language,
      effectiveNamingMode,
      effectiveOverwriteMode
    );

    await fsp.writeFile(destPath, extracted.content);

    return {
      savedPath: destPath,
      savedName: path.basename(destPath),
      savedDir: path.dirname(destPath),
      innerFilename: extracted.innerFilename,
      bytes: extracted.content.length,
      existingSubtitles: findExistingSubtitles(cleanVideoPath),
    };
  }

  const extracted = await fetchSubtitleContent(item, config, {
    videoFilename: '',
    season: season ?? null,
    episode: episode ?? null,
  });

  const downloadsDir = getDownloadsDir();
  const meta = manualMeta || {};
  const destPath = buildManualSubtitleDestination(downloadsDir, {
    ...meta,
    season: season ?? meta.season ?? null,
    episode: episode ?? meta.episode ?? null,
    ext: extracted.ext,
    languageCode: item?.language,
    releaseName: item?.releaseName,
    innerFilename: extracted.innerFilename,
    namingMode: effectiveNamingMode,
    overwriteMode: effectiveOverwriteMode,
  });

  await fsp.writeFile(destPath, extracted.content);

  return {
    savedPath: destPath,
    savedName: path.basename(destPath),
    savedDir: path.dirname(destPath),
    innerFilename: extracted.innerFilename,
    bytes: extracted.content.length,
    existingSubtitles: [],
  };
}

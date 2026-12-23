import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export const VIDEO_EXTENSIONS = new Set([
  '.mkv',
  '.mp4',
  '.avi',
  '.mov',
  '.m4v',
  '.wmv',
  '.webm',
  '.ts',
  '.flv',
  '.mpg',
  '.mpeg',
]);

export const SUBTITLE_EXTENSIONS = new Set([
  '.srt',
  '.ass',
  '.ssa',
  '.vtt',
  '.sub',
]);

const KNOWN_GROUPS = new Set([
  'yify', 'yts', 'yts.mx', 'yts.lt', 'rarbg', 'sparks', 'ntb', 'flux',
  'fgt', 'evo', 'epsilon', 'framestor', 'tigole', 'qxr', 'galaxyrg',
  'psa', 'megusta', 'cmrg', 'syncopy', 'amiable', 'geckos', 'dimension',
  'lol', 'killers', '0tv', 'orpheus', 'fov', 'rovers', 'etrg', 'shaanig',
  'juggs', 'vyndros', 'joy', 'utr', 'deimos', 'ion10', 'cakes', 'kogs',
]);

const SOURCE_REGEX = /\b(Blu-?Ray|BDRip|BRRip|WEB-?DL|WEBRip|HDRip|HDTV|DVDRip|DVDScr|REMUX|CAMRip|HDCAM|TELESYNC|TS|TC)\b/i;
const RESOLUTION_REGEX = /\b(2160p|1080p|720p|480p|360p|4K|UHD)\b/i;
const CODEC_REGEX = /\b(x264|x265|H\.?264|H\.?265|HEVC|AV1|XviD|DivX|10bit|AAC|AC3|DTS|DDP5\.1|HDR10?)\b/i;

const LEADING_NOISE_REGEX =
  /^(?:watching|watch|stream|streaming|download|free|full\s+movie|full\s+episode|online|hd|official|www\.[a-z0-9.-]+|[a-z0-9-]+\.(?:com|net|org|io|to|cc|tv|me|sx|vc|mx|gg))\b[\s:–—-]+/i;
const TRAILING_NOISE_REGEX =
  /[\s|–—-]+(?:watch\s+online|free\s+stream|full\s+hd|netflix|prime\s+video|hulu|disney\+?|apple\s+tv\+?|hbo\s+max|youtube)$/i;

const GENERIC_FOLDERS = new Set([
  'downloads', 'download', 'videos', 'video', 'movies', 'movie',
  'tv', 'tv shows', 'series', 'shows', 'films', 'desktop', 'documents',
  'media', 'torrents', 'torrent', 'complete', 'completed', 'incoming',
  'new folder', 'temp', 'tmp', 'anime', 'users', 'misc', 'watch', 'watching',
]);

export function isVideoFile(filePath) {
  return VIDEO_EXTENSIONS.has(path.extname(String(filePath || '')).toLowerCase());
}

function cleanTitleText(raw) {
  let s = String(raw || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  for (let i = 0; i < 4; i++) {
    const next = s.replace(LEADING_NOISE_REGEX, '').trim();
    if (next === s) break;
    s = next;
  }

  s = s.replace(TRAILING_NOISE_REGEX, '').replace(/\s*-\s*$/g, '').replace(/\s+/g, ' ').trim();
  return s;
}

function extractFolderTitle(parentName, grandParentName) {
  const isSeasonFolder = /^(?:season|s)\s*\d+$|^episodes?$|^disc\s*\d+$/i.test(parentName);
  const candidateDir = isSeasonFolder ? grandParentName : parentName;
  if (!candidateDir || /^[A-Za-z]:\\?$/.test(candidateDir)) return null;

  const stripped = candidateDir
    .replace(/\b(?:19\d{2}|20[0-3]\d|2160p|1080p|720p|480p|4K|Blu-?Ray|WEB-?DL|WEBRip|HDTV|x264|x265|HEVC)\b.*$/i, '')
    .trim();
  const cleaned = cleanTitleText(stripped);
  if (!cleaned || GENERIC_FOLDERS.has(cleaned.toLowerCase())) {
    return null;
  }
  return cleaned;
}

export function parseVideoFilename(filePath, fileSize = null) {
  const parsed = path.parse(filePath);
  const stem = parsed.name;
  const dir = parsed.dir;
  const parentName = path.basename(dir);
  const grandParentName = path.basename(path.dirname(dir));

  let season = null;
  let episode = null;
  let cutIndex = stem.length;

  // 1. Standard S01E02 or S1E2 (including multi-ep S01E01E02 -> take first)
  const seMatch = stem.match(/(?:^|[.\s_\-([ ])S(\d{1,2})[.\s_-]?E(\d{1,3})\b/i);
  if (seMatch) {
    season = Number(seMatch[1]);
    episode = Number(seMatch[2]);
    cutIndex = Math.min(cutIndex, seMatch.index);
  } else {
    // 2. 1x02 format
    const xMatch = stem.match(/(?:^|[.\s_\-([ ])(\d{1,2})x(\d{2,3})\b/i);
    if (xMatch) {
      season = Number(xMatch[1]);
      episode = Number(xMatch[2]);
      cutIndex = Math.min(cutIndex, xMatch.index);
    } else {
      // 3. "Season 1 Episode 2"
      const wordMatch = stem.match(/\bSeason\s*(\d{1,2})[\s._-]*Episode\s*(\d{1,3})\b/i);
      if (wordMatch) {
        season = Number(wordMatch[1]);
        episode = Number(wordMatch[2]);
        cutIndex = Math.min(cutIndex, wordMatch.index);
      } else {
        // 4. Parent folder "Season 01" + file "E01" or "01 - Title"
        const parentSeasonMatch = parentName.match(/\b(?:Season|S)\s*0?(\d{1,2})\b/i);
        if (parentSeasonMatch) {
          const epOnly =
            stem.match(/(?:^|[.\s_-])E(?:p(?:isode)?)?\s*0?(\d{1,3})\b/i) ||
            stem.match(/^(\d{1,2})(?:[.\s_-]|$)/);
          if (epOnly) {
            season = Number(parentSeasonMatch[1]);
            episode = Number(epOnly[1]);
            cutIndex = 0;
          }
        }
      }
    }
  }

  // Year extraction (avoid matching title if title itself starts with a year like 1917 or 2001)
  const yearMatches = [...stem.matchAll(/(?:^|[.\s_(\[-])(19\d{2}|20[0-3]\d)(?=$|[.\s_)\]-])/g)];
  let year = null;
  if (yearMatches.length > 0) {
    const candidate =
      yearMatches.length > 1 && yearMatches[0].index === 0
        ? yearMatches[1]
        : yearMatches[0];
    if (candidate.index > 0 || yearMatches.length > 1) {
      year = Number(candidate[1]);
      cutIndex = Math.min(cutIndex, candidate.index);
    }
  }

  // Resolution, source, codec cutpoints
  const resMatch = stem.match(RESOLUTION_REGEX);
  const srcMatch = stem.match(SOURCE_REGEX);
  const codecMatch = stem.match(CODEC_REGEX);

  for (const m of [resMatch, srcMatch, codecMatch]) {
    if (m && m.index > 1) {
      cutIndex = Math.min(cutIndex, m.index);
    }
  }

  let title = cleanTitleText(stem.slice(0, cutIndex));
  if (!title) {
    // Fallback to parent folder (e.g., "Show Name/Season 1/01.mkv")
    const isSeasonFolder = /^(?:Season|S)\s*\d+$/i.test(parentName);
    const fallbackDir = isSeasonFolder ? grandParentName : parentName;
    const dirYear = fallbackDir.match(/(19\d{2}|20[0-3]\d)/);
    if (!year && dirYear) year = Number(dirYear[1]);
    title = cleanTitleText(
      fallbackDir.replace(/\b(19\d{2}|20[0-3]\d)\b.*$/, '')
    );
  }

  // Release group extraction
  let releaseGroup = null;
  const dashGroup = stem.match(/-([A-Za-z0-9]{2,16})(?:\[[^\]]+\])?$/);
  const bracketGroup = stem.match(/\[([A-Za-z0-9._-]{2,20})\]$/);
  if (dashGroup && !/^\d{3,4}p$/i.test(dashGroup[1])) {
    releaseGroup = dashGroup[1];
  } else if (bracketGroup && !RESOLUTION_REGEX.test(bracketGroup[1])) {
    releaseGroup = bracketGroup[1];
  } else {
    const tokens = stem.split(/[.\s_-]+/);
    for (let i = tokens.length - 1; i >= 0; i--) {
      if (KNOWN_GROUPS.has(tokens[i].toLowerCase())) {
        releaseGroup = tokens[i];
        break;
      }
    }
  }

  const type = season != null && episode != null ? 'series' : 'movie';

  const folderTitle = extractFolderTitle(parentName, grandParentName);

  return {
    filePath,
    fileName: parsed.base,
    stem,
    dir,
    ext: parsed.ext.toLowerCase(),
    fileSize,
    title: title || folderTitle || stem,
    folderTitle,
    year,
    type,
    season,
    episode,
    resolution: resMatch ? resMatch[1] : null,
    source: srcMatch ? srcMatch[1] : null,
    codec: codecMatch ? codecMatch[1] : null,
    releaseGroup,
  };
}

export function findExistingSubtitles(videoPath) {
  const { dir, name } = path.parse(videoPath);
  const stemLower = name.toLowerCase();
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const subs = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!SUBTITLE_EXTENSIONS.has(ext)) continue;
    const subStemLower = path.basename(entry.name, ext).toLowerCase();
    if (subStemLower === stemLower || subStemLower.startsWith(stemLower + '.')) {
      subs.push({
        fileName: entry.name,
        filePath: path.join(dir, entry.name),
        ext,
      });
    }
  }
  return subs;
}

export function scanFolder(folderPath, { recursive = true, maxDepth = 4 } = {}) {
  const resolved = path.resolve(folderPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Folder does not exist: ${resolved}`);
  }
  const rootStat = fs.statSync(resolved);
  if (!rootStat.isDirectory()) {
    throw new Error(`Not a directory: ${resolved}`);
  }

  const results = [];

  function walk(currentDir, depth) {
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    const dirs = [];
    const filesInDir = [];

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.name.startsWith('.')) continue;
      if (entry.isDirectory()) {
        dirs.push(entry.name);
      } else if (entry.isFile()) {
        filesInDir.push(entry.name);
      }
    }

    // Index subtitle files in this directory once for O(1)-ish matching
    const subFiles = filesInDir.filter((f) =>
      SUBTITLE_EXTENSIONS.has(path.extname(f).toLowerCase())
    );

    for (const fileName of filesInDir) {
      const ext = path.extname(fileName).toLowerCase();
      if (!VIDEO_EXTENSIONS.has(ext)) continue;
      const fullPath = path.join(currentDir, fileName);
      let fileSize = 0;
      let mtimeMs = 0;
      try {
        const st = fs.statSync(fullPath);
        fileSize = st.size;
        mtimeMs = st.mtimeMs;
      } catch {
        continue;
      }

      const stemLower = path.basename(fileName, ext).toLowerCase();
      const existingSubtitles = [];
      for (const subName of subFiles) {
        const subExt = path.extname(subName).toLowerCase();
        const subStemLower = path.basename(subName, subExt).toLowerCase();
        if (subStemLower === stemLower || subStemLower.startsWith(stemLower + '.')) {
          existingSubtitles.push({
            fileName: subName,
            filePath: path.join(currentDir, subName),
            ext: subExt,
          });
        }
      }

      const parsed = parseVideoFilename(fullPath, fileSize);
      const relativeDir = path.relative(resolved, currentDir);

      results.push({
        ...parsed,
        mtimeMs,
        relativeDir: relativeDir || '.',
        existingSubtitles,
      });
    }

    if (recursive && depth < maxDepth) {
      dirs.sort((a, b) => a.localeCompare(b));
      for (const d of dirs) {
        walk(path.join(currentDir, d), depth + 1);
      }
    }
  }

  walk(resolved, 0);

  results.sort((a, b) => a.filePath.localeCompare(b.filePath, undefined, { numeric: true }));
  return results;
}

export async function computeOpenSubtitlesHash(filePath) {
  const CHUNK_SIZE = 65536;
  const MASK_64 = (1n << 64n) - 1n;

  const stat = await fsp.stat(filePath);
  const fileSize = stat.size;
  if (fileSize < CHUNK_SIZE) {
    return null;
  }

  const fh = await fsp.open(filePath, 'r');
  try {
    const headBuf = Buffer.allocUnsafe(CHUNK_SIZE);
    const tailBuf = Buffer.allocUnsafe(CHUNK_SIZE);
    await fh.read(headBuf, 0, CHUNK_SIZE, 0);
    await fh.read(tailBuf, 0, CHUNK_SIZE, fileSize - CHUNK_SIZE);

    let hash = BigInt(fileSize);
    for (let i = 0; i < CHUNK_SIZE; i += 8) {
      hash = (hash + headBuf.readBigUInt64LE(i)) & MASK_64;
      hash = (hash + tailBuf.readBigUInt64LE(i)) & MASK_64;
    }

    return hash.toString(16).padStart(16, '0');
  } finally {
    await fh.close();
  }
}

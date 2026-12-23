import { normalizeLanguage } from '../languages.js';

const API_BASE = 'https://api.opensubtitles.com/api/v1';
const UA = 'SubFetcher v1.0';

export async function searchOpenSubtitlesOfficial({ videoInfo, media, language, config, signal }) {
  const apiKey = config?.apiKeys?.opensubtitles?.trim();
  if (!apiKey) return [];

  const params = new URLSearchParams();
  if (media?.imdbId) {
    params.set('imdb_id', media.imdbId.replace(/^tt/i, ''));
  } else if (videoInfo.title) {
    params.set('query', videoInfo.title);
  }

  if (videoInfo.movieHash) {
    params.set('moviehash', videoInfo.movieHash);
  }
  if (language && language !== 'all') {
    params.set('languages', language === 'pb' ? 'pt-br' : language);
  }
  if (videoInfo.type === 'series' && videoInfo.season != null && videoInfo.episode != null) {
    params.set('season_number', String(videoInfo.season));
    params.set('episode_number', String(videoInfo.episode));
  }

  const res = await fetch(`${API_BASE}/subtitles?${params.toString()}`, {
    signal,
    headers: {
      'Api-Key': apiKey,
      'User-Agent': UA,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error(`OpenSubtitles API HTTP ${res.status}`);
  }
  const data = await res.json();
  const list = Array.isArray(data?.data) ? data.data : [];

  return list
    .map((entry) => {
      const attr = entry.attributes || {};
      const file = Array.isArray(attr.files) ? attr.files[0] : null;
      if (!file?.file_id) return null;
      const lang = normalizeLanguage(attr.language);
      return {
        id: `osapi:${entry.id}`,
        provider: 'opensubtitlesOfficial',
        providerLabel: 'OpenSubtitles API',
        language: lang.code2,
        languageName: lang.name,
        releaseName: attr.release || file.file_name || 'OpenSubtitles',
        fileName: file.file_name || `${file.file_id}.srt`,
        rating: typeof attr.ratings === 'number' ? attr.ratings : null,
        downloads: typeof attr.download_count === 'number' ? attr.download_count : null,
        hearingImpaired: Boolean(attr.hearing_impaired),
        fps: attr.fps || null,
        isHashMatch: Boolean(attr.moviehash_match),
        uploader: attr.uploader?.name || null,
        format: 'srt',
        downloadUrl: `${API_BASE}/download`,
        downloadMeta: {
          kind: 'opensubtitles-api',
          fileId: file.file_id,
        },
      };
    })
    .filter(Boolean);
}

export async function downloadOpenSubtitlesOfficial(fileId, apiKey) {
  const res = await fetch(`${API_BASE}/download`, {
    method: 'POST',
    headers: {
      'Api-Key': apiKey,
      'User-Agent': UA,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ file_id: fileId }),
  });
  if (!res.ok) {
    throw new Error(`OpenSubtitles download link error: HTTP ${res.status}`);
  }
  const data = await res.json();
  if (!data?.link) {
    throw new Error(data?.message || 'OpenSubtitles did not return a download link');
  }
  const fileRes = await fetch(data.link, { headers: { 'User-Agent': UA } });
  if (!fileRes.ok) {
    throw new Error(`Failed to fetch OpenSubtitles file: HTTP ${fileRes.status}`);
  }
  return Buffer.from(await fileRes.arrayBuffer());
}

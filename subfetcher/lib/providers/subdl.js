import { normalizeLanguage } from '../languages.js';

const API_BASE = 'https://api.subdl.com/api/v1/subtitles';
const UA = 'SubFetcher/1.0 (Windows NT 10.0)';

export async function searchSubdl({ videoInfo, media, language, config, signal }) {
  const apiKey = config?.apiKeys?.subdl?.trim();
  if (!apiKey) return [];

  const params = new URLSearchParams({ api_key: apiKey, subs_per_page: '30' });
  if (media?.imdbId) {
    params.set('imdb_id', media.imdbId);
  } else if (videoInfo.title) {
    params.set('film_name', videoInfo.title);
    if (videoInfo.year) params.set('year', String(videoInfo.year));
  }

  params.set('type', videoInfo.type === 'series' ? 'tv' : 'movie');
  if (videoInfo.type === 'series' && videoInfo.season != null && videoInfo.episode != null) {
    params.set('season_number', String(videoInfo.season));
    params.set('episode_number', String(videoInfo.episode));
  }
  if (language && language !== 'all') {
    params.set('languages', language === 'pb' ? 'BR_PT' : language.toUpperCase());
  }

  const res = await fetch(`${API_BASE}?${params.toString()}`, {
    signal,
    headers: { 'User-Agent': UA, Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`SubDL HTTP ${res.status}`);
  }
  const data = await res.json();
  if (data?.status === false) {
    throw new Error(data?.message || data?.error || 'SubDL API error');
  }
  const subs = Array.isArray(data?.subtitles) ? data.subtitles : [];

  return subs
    .filter((s) => s && s.url)
    .map((s, idx) => {
      const lang = normalizeLanguage(s.language || s.lang);
      const dlUrl = s.url.startsWith('http') ? s.url : `https://dl.subdl.com${s.url}`;
      return {
        id: `subdl:${s.sd_id || idx}:${s.url}`,
        provider: 'subdl',
        providerLabel: 'SubDL',
        language: lang.code2,
        languageName: lang.name,
        releaseName: s.release_name || s.name || 'SubDL Release',
        fileName: `${(s.release_name || 'subtitle').slice(0, 80)}.zip`,
        rating: null,
        downloads: null,
        hearingImpaired: Boolean(s.hi),
        fps: null,
        isHashMatch: false,
        uploader: s.author || null,
        format: 'zip',
        downloadUrl: dlUrl,
        downloadMeta: { kind: 'direct' },
      };
    });
}

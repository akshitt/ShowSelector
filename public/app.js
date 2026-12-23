'use strict';

const CURATED_TITLES = [
  { id: 'tt11280740', type: 'series', title: 'Severance', year: '2022' },
  { id: 'tt15239678', type: 'movie', title: 'Dune: Part Two', year: '2024' },
  { id: 'tt7660850', type: 'series', title: 'Succession', year: '2018' },
  { id: 'tt15398776', type: 'movie', title: 'Oppenheimer', year: '2023' },
  { id: 'tt14452776', type: 'series', title: 'The Bear', year: '2022' },
  { id: 'tt1856101', type: 'movie', title: 'Blade Runner 2049', year: '2017' },
  { id: 'tt0903747', type: 'series', title: 'Breaking Bad', year: '2008' },
  { id: 'tt9253284', type: 'series', title: 'Andor', year: '2022' }
];

const GENRE_FALLBACK_THEMES = {
  scifi: { pH: 192, sH: 235 },
  horror: { pH: 354, sH: 22 },
  action: { pH: 34, sH: 356 },
  crime: { pH: 32, sH: 348 },
  thriller: { pH: 202, sH: 346 },
  drama: { pH: 33, sH: 214 },
  comedy: { pH: 332, sH: 42 },
  fantasy: { pH: 271, sH: 174 },
  mystery: { pH: 175, sH: 258 },
  default: { pH: 258, sH: 330 }
};

const THEME_VAR_NAMES = [
  '--theme-surface',
  '--theme-surface-2',
  '--theme-surface-soft',
  '--theme-border',
  '--text-main',
  '--text-muted',
  '--theme-primary',
  '--theme-secondary',
  '--theme-glow',
  '--theme-on-primary'
];

const SVG_TOMATO_FRESH =
  '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><circle cx="12" cy="13.5" r="8" fill="#ef4444"/><path d="M12 5.5c-1.5-2-3.8-2.2-5-1.4 1.8.8 2.8 1.6 3.5 2.4-2.1-.3-3.7.4-4.5 1.5 2-.1 3.7.3 5 1 1.3-.7 3-1.1 5-1-.8-1.1-2.4-1.8-4.5-1.5.7-.8 1.7-1.6 3.5-2.4-1.2-.8-3.5-.6-5 1.4z" fill="#22c55e"/></svg>';
const SVG_TOMATO_ROTTEN =
  '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 4l2.4 3.6 4.1-1.3-1.5 4.2 3.5 2.5-3.9 1.9.7 4.2-4.1-1.6-3.2 3.1-1.3-4.1-4.2-.6 2.7-3.4-2.1-3.8 4.2.9z" fill="#84cc16"/></svg>';
const SVG_POPCORN =
  '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M6 10h12l-1.5 10h-9L6 10z" fill="#ef4444"/><path d="M9.5 10v10M14.5 10v10" stroke="#fef2f2" stroke-width="1.5"/><circle cx="8.5" cy="7.5" r="2.2" fill="#fde047"/><circle cx="12" cy="6.5" r="2.4" fill="#fef08a"/><circle cx="15.5" cy="7.5" r="2.2" fill="#fde047"/></svg>';

const state = {
  currentTitle: null,
  selectedSeason: null,
  library: { settings: {}, items: {}, history: [] },
  searchResults: [],
  activeDropdownIdx: -1,
  searchAbort: null,
  libraryFilter: 'all',
  syncChannel: typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('showfetcher_sync') : null
};

const $ = (id) => document.getElementById(id);

function showToast(msg, type = 'info') {
  const container = $('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast${type ? ` toast-${type}` : ''}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}
window.showToast = showToast;

function setSyncState(isSyncing, label) {
  const pill = $('sync-pill');
  pill.classList.toggle('syncing', isSyncing);
  $('sync-text').textContent = label || (isSyncing ? 'Syncing…' : 'Synced');
}

// Color & Dynamic Theme Engine
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return [h * 360, s * 100, l * 100];
}

function hslToRgb(h, s, l) {
  h /= 360; s /= 100; l /= 100;
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255)
  ];
}

function relativeLuminance(r, g, b) {
  const conv = (v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * conv(r) + 0.7152 * conv(g) + 0.0722 * conv(b);
}

function applyThemeVars({ pH, sH }) {
  const root = document.documentElement;
  const hue = Math.round(((Number(pH) || 258) % 360 + 360) % 360);
  const secHue = Math.round((((sH != null ? Number(sH) : hue + 45)) % 360 + 360) % 360);

  root.style.setProperty('--theme-surface', `hsl(${hue}, 22%, 10.5%)`);
  root.style.setProperty('--theme-surface-2', `hsla(${hue}, 20%, 15.5%, 0.86)`);
  root.style.setProperty('--theme-surface-soft', `hsl(${hue}, 20%, 19%)`);
  root.style.setProperty('--theme-border', `hsla(${hue}, 30%, 82%, 0.12)`);
  root.style.setProperty('--text-main', `hsl(${hue}, 25%, 94%)`);
  root.style.setProperty('--text-muted', `hsl(${hue}, 16%, 68%)`);
  root.style.setProperty('--theme-primary', `hsl(${hue}, 62%, 78%)`);
  root.style.setProperty('--theme-secondary', `hsl(${secHue}, 58%, 78%)`);
  root.style.setProperty('--theme-glow', `hsla(${hue}, 65%, 68%, 0.24)`);
  root.style.setProperty('--theme-on-primary', `hsl(${hue}, 28%, 11%)`);
}

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16)
  ];
}

function classifyMood(genres = []) {
  const joined = genres.join(' ').toLowerCase();
  if (/sci-fi|science|cyber/.test(joined)) return 'scifi';
  if (/horror/.test(joined)) return 'horror';
  if (/mystery|noir/.test(joined)) return 'mystery';
  if (/crime|thriller/.test(joined)) return 'crime';
  if (/action|adventure|war/.test(joined)) return 'action';
  if (/fantasy/.test(joined)) return 'fantasy';
  if (/comedy|animation|family/.test(joined)) return 'comedy';
  if (/drama|romance|history|biography/.test(joined)) return 'drama';
  return 'default';
}

function extractThemeFromImage(imageUrl) {
  return new Promise((resolve) => {
    if (!imageUrl) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 4500);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 48;
        canvas.height = 48;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, 48, 48);
        const { data } = ctx.getImageData(0, 0, 48, 48);

        const bins = Array.from({ length: 12 }, () => ({ weight: 0, hSum: 0, sSum: 0, lSum: 0, count: 0 }));
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const [h, s, l] = rgbToHsl(r, g, b);
          if (l < 8 || l > 92) continue;
          const idx = Math.floor(h / 30) % 12;
          const w = (s / 100) * (1 - Math.abs(l - 50) / 60) + 0.08;
          bins[idx].weight += w;
          bins[idx].hSum += h * w;
          bins[idx].sSum += s * w;
          bins[idx].lSum += l * w;
          bins[idx].count += 1;
        }

        const sorted = bins.filter((b) => b.count > 4).sort((a, b) => b.weight - a.weight);
        if (!sorted.length) return resolve(null);

        const top = sorted[0];
        const pH = top.hSum / top.weight;

        const alt = sorted.find((b) => {
          const ah = b.hSum / b.weight;
          const diff = Math.abs(ah - pH);
          return Math.min(diff, 360 - diff) >= 40;
        });

        const sH = alt ? alt.hSum / alt.weight : (pH + 45) % 360;

        resolve({ pH, sH });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = `/api/image?url=${encodeURIComponent(imageUrl)}`;
  });
}

function detectDarkLogo(logoUrl) {
  return new Promise((resolve) => {
    if (!logoUrl) return resolve(false);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(false), 3500);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const c = document.createElement('canvas');
        c.width = 48;
        c.height = 24;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, 48, 24);
        const { data } = ctx.getImageData(0, 0, 48, 24);
        let lumSum = 0;
        let satSum = 0;
        let opaqueCount = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 40) continue;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const [, s] = rgbToHsl(r, g, b);
          lumSum += relativeLuminance(r, g, b);
          satSum += s / 100;
          opaqueCount++;
        }
        if (opaqueCount <= 10) return resolve(false);
        const avgLum = lumSum / opaqueCount;
        const avgSat = satSum / opaqueCount;
        // Only box near-black neutral logos (e.g. Severance), keep colored logos (e.g. crimson) transparent
        resolve(avgLum < 0.16 && avgSat < 0.25);
      } catch {
        resolve(false);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(false);
    };
    img.src = `/api/image?url=${encodeURIComponent(logoUrl)}`;
  });
}

function resetHomeTheme() {
  document.body.dataset.mood = 'default';
  document.body.dataset.mediaType = 'none';
  $('ambient-backdrop').style.backgroundImage = 'none';
  const root = document.documentElement;
  THEME_VAR_NAMES.forEach((prop) => root.style.removeProperty(prop));
}

// Library & Sync
async function loadLibrary() {
  try {
    const res = await fetch('/api/library');
    if (!res.ok) return;
    state.library = await res.json();
    updateLibraryUi();
    populateSettingsForm();
  } catch {
    // ignore
  }
}

function updateLibraryUi() {
  const items = Object.values(state.library.items || {});
  $('library-count-badge').textContent = String(items.length);
  renderHomeHistory(state.library.history || []);
  renderHomeShelf(items);
  if (!$('library-drawer').classList.contains('hidden')) {
    renderLibraryList();
  }
}

async function recordHistory(t) {
  if (!t || !t.imdbId || !t.title) return;
  try {
    const res = await fetch('/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imdbId: t.imdbId,
        type: t.type,
        title: t.title,
        year: t.year,
        poster: t.artwork?.poster || '',
        imdbRating: t.ratings?.imdb?.score || null
      })
    });
    if (!res.ok) return;
    const data = await res.json();
    state.library.history = Array.isArray(data.history) ? data.history : [];
    updateLibraryUi();
    if (state.syncChannel) {
      state.syncChannel.postMessage({ kind: 'library_updated', imdbId: t.imdbId });
    }
  } catch {
    // ignore background history write error
  }
}

async function removeHistoryItem(imdbId) {
  try {
    const res = await fetch(`/api/history/${encodeURIComponent(imdbId)}`, { method: 'DELETE' });
    if (!res.ok) return;
    const data = await res.json();
    state.library.history = Array.isArray(data.history) ? data.history : [];
    updateLibraryUi();
    if (!$('search-dropdown').classList.contains('hidden') && $('search-input').value.trim().length < 2) {
      renderHistoryDropdown();
    }
    if (state.syncChannel) {
      state.syncChannel.postMessage({ kind: 'library_updated', imdbId });
    }
  } catch {
    // ignore
  }
}

async function clearHistory() {
  try {
    const res = await fetch('/api/history', { method: 'DELETE' });
    if (!res.ok) return;
    state.library.history = [];
    updateLibraryUi();
    if (!$('search-dropdown').classList.contains('hidden') && $('search-input').value.trim().length < 2) {
      closeDropdown();
    }
    if (state.syncChannel) {
      state.syncChannel.postMessage({ kind: 'library_updated', imdbId: '' });
    }
    showToast('History cleared');
  } catch {
    // ignore
  }
}

function populateSettingsForm() {
  const s = state.library.settings || {};
  $('cfg-letterboxd').value = s.letterboxdUsername || '';
  $('cfg-serializd').value = s.serializdUsername || '';
  $('cfg-mdblist').value = s.mdblistApiKey || '';
  $('cfg-omdb').value = s.omdbApiKey || '';
  $('cfg-guardian').value = s.guardianApiKey || '';
  const link = $('serializd-profile-link');
  if (s.serializdUsername) {
    link.href = `https://www.serializd.com/user/${encodeURIComponent(s.serializdUsername)}/profile`;
    link.classList.remove('hidden');
  } else {
    link.classList.add('hidden');
  }
}

async function saveCurrentEntry(patch) {
  if (!state.currentTitle) return;
  const t = state.currentTitle;
  setSyncState(true, 'Syncing…');
  try {
    const res = await fetch('/api/library/item', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imdbId: t.imdbId,
        tmdbId: t.tmdbId,
        type: t.type,
        title: t.title,
        year: t.year,
        poster: t.artwork.poster,
        ...patch
      })
    });
    if (!res.ok) throw new Error('Sync failed');
    const data = await res.json();
    state.library.items[t.imdbId] = data.item;
    state.currentTitle.userEntry = data.item;
    updateLibraryUi();
    renderUserActions();
    renderSocialRatingCard(t);
    if (t.type === 'series' && Array.isArray(t.seasons) && t.seasons.length) {
      renderSeasons();
    }
    setSyncState(false, 'Synced');
    if (state.syncChannel) {
      state.syncChannel.postMessage({ kind: 'library_updated', imdbId: t.imdbId });
    }
  } catch (err) {
    setSyncState(false, 'Sync error');
    showToast(`Could not save: ${err.message}`);
  }
}

// Search Autocomplete
function highlightMatch(text, query) {
  const safe = text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cleanQ = query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!cleanQ) return safe;
  return safe.replace(new RegExp(`(${cleanQ})`, 'ig'), '<mark>$1</mark>');
}

function closeDropdown() {
  $('search-dropdown').classList.add('hidden');
  $('search-input').setAttribute('aria-expanded', 'false');
  state.activeDropdownIdx = -1;
}

function renderDropdown(results, query) {
  const dd = $('search-dropdown');
  dd.innerHTML = '';
  if (!results.length) {
    dd.innerHTML = `<div class="dd-empty">No matching films or series for "${query}"</div>`;
    dd.classList.remove('hidden');
    $('search-input').setAttribute('aria-expanded', 'true');
    return;
  }

  results.forEach((item, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dd-item';
    btn.setAttribute('role', 'option');
    btn.dataset.index = String(idx);

    const img = document.createElement('img');
    img.className = 'dd-poster';
    img.alt = '';
    if (item.poster) img.src = item.poster;

    const meta = document.createElement('div');
    meta.className = 'dd-meta';

    const titleEl = document.createElement('div');
    titleEl.className = 'dd-title';
    titleEl.innerHTML = highlightMatch(item.title, query);

    const subEl = document.createElement('div');
    subEl.className = 'dd-sub';
    subEl.textContent = [item.yearRange || item.year, item.cast].filter(Boolean).join(' · ');

    meta.append(titleEl, subEl);

    const badge = document.createElement('span');
    badge.className = `dd-type ${item.type}`;
    badge.textContent = item.type === 'series' ? 'SERIES' : 'FILM';

    btn.append(img, meta, badge);
    btn.addEventListener('click', () => {
      closeDropdown();
      selectTitle(item.type, item.id);
    });
    dd.appendChild(btn);
  });

  dd.classList.remove('hidden');
  $('search-input').setAttribute('aria-expanded', 'true');
  state.activeDropdownIdx = -1;
}

function setActiveDropdownItem(idx) {
  const items = [...$('search-dropdown').querySelectorAll('.dd-item')];
  if (!items.length) return;
  const wrapped = ((idx % items.length) + items.length) % items.length;
  items.forEach((el, i) => el.classList.toggle('active', i === wrapped));
  state.activeDropdownIdx = wrapped;
  items[wrapped].scrollIntoView({ block: 'nearest' });
}

function renderHistoryDropdown() {
  const dd = $('search-dropdown');
  const history = (state.library.history || []).slice(0, 8);
  dd.innerHTML = '';
  if (!history.length) {
    closeDropdown();
    return;
  }

  state.searchResults = history.map((h) => ({ id: h.imdbId, type: h.type, title: h.title }));

  const head = document.createElement('div');
  head.className = 'dd-section-head';
  const label = document.createElement('span');
  label.textContent = 'Recent';
  const clrBtn = document.createElement('button');
  clrBtn.type = 'button';
  clrBtn.className = 'dd-clear-btn';
  clrBtn.textContent = 'Clear';
  clrBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    clearHistory();
  });
  head.append(label, clrBtn);
  dd.appendChild(head);

  history.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'dd-item';
    row.setAttribute('role', 'option');
    row.dataset.index = String(idx);

    const img = document.createElement('img');
    img.className = 'dd-poster';
    img.alt = '';
    if (item.poster) img.src = item.poster;

    const meta = document.createElement('div');
    meta.className = 'dd-meta';

    const titleEl = document.createElement('div');
    titleEl.className = 'dd-title';
    titleEl.textContent = item.title || item.imdbId;

    const subEl = document.createElement('div');
    subEl.className = 'dd-sub';
    subEl.textContent = [item.year, item.imdbRating ? `IMDb ${item.imdbRating}` : ''].filter(Boolean).join(' · ');

    meta.append(titleEl, subEl);

    const badge = document.createElement('span');
    badge.className = `dd-type ${item.type}`;
    badge.textContent = item.type === 'series' ? 'SERIES' : 'FILM';

    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'dd-remove-btn';
    rmBtn.title = 'Remove from history';
    rmBtn.setAttribute('aria-label', `Remove ${item.title} from history`);
    rmBtn.innerHTML = '&times;';
    rmBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      removeHistoryItem(item.imdbId);
    });

    row.append(img, meta, badge, rmBtn);
    row.addEventListener('click', () => {
      closeDropdown();
      selectTitle(item.type || 'movie', item.imdbId);
    });
    dd.appendChild(row);
  });

  dd.classList.remove('hidden');
  $('search-input').setAttribute('aria-expanded', 'true');
  state.activeDropdownIdx = -1;
}

let searchTimer = null;
function handleSearchInput(val) {
  const q = val.trim();
  $('search-clear').classList.toggle('hidden', !q);
  clearTimeout(searchTimer);

  if (q.length < 2) {
    if (document.activeElement === $('search-input')) {
      renderHistoryDropdown();
    } else {
      closeDropdown();
    }
    return;
  }

  searchTimer = setTimeout(async () => {
    if (state.searchAbort) state.searchAbort.abort();
    state.searchAbort = new AbortController();
    $('search-spinner').classList.remove('hidden');
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: state.searchAbort.signal });
      if (!res.ok) throw new Error('Search failed');
      const data = await res.json();
      state.searchResults = data.results || [];
      renderDropdown(state.searchResults, q);
    } catch (err) {
      if (err.name !== 'AbortError') closeDropdown();
    } finally {
      $('search-spinner').classList.add('hidden');
    }
  }, 210);
}

// Title Selection & UI Adaptation
let currentEnrichAbort = null;
let currentSeasonReviewAbort = null;

async function selectTitle(type, imdbId, pushHash = true) {
  if (currentEnrichAbort) currentEnrichAbort.abort();
  if (currentSeasonReviewAbort) currentSeasonReviewAbort.abort();

  $('home-stage').classList.add('hidden');
  $('title-stage').classList.add('hidden');
  $('frames-stage')?.classList.add('hidden');
  $('open-frames-btn')?.classList.remove('active');
  $('loading-stage').classList.remove('hidden');
  $('title-poster').removeAttribute('src');
  $('title-logo').removeAttribute('src');
  $('title-logo').classList.add('hidden');

  if (pushHash) {
    const nextHash = `#${type}/${imdbId}`;
    if (location.hash !== nextHash) history.pushState(null, '', nextHash);
  }

  try {
    const res = await fetch(`/api/title/${encodeURIComponent(type)}/${encodeURIComponent(imdbId)}?fast=1`);
    if (!res.ok) throw new Error('Failed to load title details');
    const data = await res.json();
    data.seasonReviews = {};
    state.currentTitle = data;
    if (data.userEntry) {
      state.library.items[data.imdbId] = data.userEntry;
    }

    const mood = classifyMood(data.genres);
    document.body.dataset.mood = mood;
    document.body.dataset.mediaType = data.type;
    const fb = GENRE_FALLBACK_THEMES[mood] || GENRE_FALLBACK_THEMES.default;
    applyThemeVars(fb);

    const backdropUrl = data.artwork.background || data.artwork.poster;
    $('ambient-backdrop').style.backgroundImage = backdropUrl ? `url("${backdropUrl}")` : 'none';

    renderTitleStage(data);
    $('loading-stage').classList.add('hidden');
    $('title-stage').classList.remove('hidden');
    recordHistory(data);

    // Kick off slower enrichment (RT, Letterboxd, Wikipedia, Critic Reviews) without blocking UI
    if (data.enrichmentPending) {
      currentEnrichAbort = new AbortController();
      const { signal } = currentEnrichAbort;
      fetch(`/api/title/${encodeURIComponent(type)}/${encodeURIComponent(imdbId)}/enrich`, { signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((enriched) => {
          if (!enriched || state.currentTitle?.imdbId !== imdbId) return;
          const prevSeasonReviews = state.currentTitle.seasonReviews || {};
          state.currentTitle = {
            ...enriched,
            enrichmentPending: false,
            seasonReviews: prevSeasonReviews
          };
          if (enriched.description) {
            $('title-description').textContent = enriched.description;
          }
          renderRatingsCards(state.currentTitle);
          const seasonVal = $('review-season-select')?.value || 'all';
          if (seasonVal === 'all') {
            renderCriticReviews(enriched.reviews, enriched.title);
          }
        })
        .catch(() => {
          if (state.currentTitle?.imdbId === imdbId && state.currentTitle.enrichmentPending) {
            state.currentTitle.enrichmentPending = false;
            renderRatingsCards(state.currentTitle);
            if (($('review-season-select')?.value || 'all') === 'all') {
              renderCriticReviews(state.currentTitle.reviews, state.currentTitle.title);
            }
          }
        });
    }

    const extracted = await extractThemeFromImage(data.artwork.poster || data.artwork.background);
    if (extracted && state.currentTitle?.imdbId === data.imdbId) {
      applyThemeVars(extracted);
    }
  } catch (err) {
    $('loading-stage').classList.add('hidden');
    $('home-stage').classList.remove('hidden');
    showToast(`Error: ${err.message}`);
  }
}

function formatCompactCount(n) {
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

function renderSocialRatingCard(t) {
  if (!t?.ratings?.social) return;
  const social = t.ratings.social;
  $('card-social').href = social.url;
  $('social-brand').textContent = social.platform;
  const userRating = t.userEntry?.userRating;
  const community = social.communityScore;
  const scoreEl = $('social-score');
  const denomEl = $('social-denom');

  if (community != null) {
    scoreEl.textContent = Number(community).toFixed(2);
    scoreEl.classList.remove('rc-score-action');
    denomEl.classList.remove('hidden');
    const countStr = formatCompactCount(social.communityCount);
    const parts = [];
    if (countStr) parts.push(`${countStr} ratings`);
    else parts.push('Community avg');
    if (userRating != null) parts.push(`Yours: ${Number(userRating).toFixed(1)}★`);
    $('social-sub').textContent = parts.join(' · ');
  } else if (userRating != null) {
    scoreEl.textContent = Number(userRating).toFixed(1);
    scoreEl.classList.remove('rc-score-action');
    denomEl.classList.remove('hidden');
    $('social-sub').textContent = 'Your rating';
  } else {
    scoreEl.textContent = 'Open ↗';
    scoreEl.classList.add('rc-score-action');
    denomEl.classList.add('hidden');
    $('social-sub').textContent = 'View in Chrome · Rate above to log';
  }
}

function renderRatingsCards(t) {
  renderSocialRatingCard(t);

  $('card-imdb').href = t.ratings.imdb.url;
  $('imdb-score').textContent = t.ratings.imdb.score || '—';

  const rt = t.ratings.rottenTomatoes;
  $('card-rt').href = rt.url;
  $('rt-score').textContent = rt.tomatometer || '—';
  const tomNum = rt.tomatometer ? parseInt(rt.tomatometer, 10) : NaN;
  $('rt-icon').innerHTML = Number.isFinite(tomNum) && tomNum < 60 ? SVG_TOMATO_ROTTEN : SVG_TOMATO_FRESH;
  if (rt.audienceScore) {
    $('rt-audience-badge').innerHTML = `${SVG_POPCORN}<span>${rt.audienceScore}</span>`;
    $('rt-audience-badge').classList.remove('hidden');
  } else {
    $('rt-audience-badge').classList.add('hidden');
  }
  $('rt-sub').textContent = rt.tomatometer
    ? (rt.reviewCount ? `${rt.certified ? 'Certified Fresh' : 'Tomatometer'} · ${rt.reviewCount} reviews` : 'Tomatometer')
    : (t.enrichmentPending ? 'Fetching RT…' : 'No RT score yet');

  const mc = t.ratings.metacritic.score;
  const tvm = t.ratings.tvmaze;
  const cardMeta = $('card-meta');
  const mcBox = $('meta-badge');
  if (mc != null) {
    cardMeta.removeAttribute('href');
    $('meta-brand').textContent = 'Metacritic';
    $('mc-score').textContent = String(mc);
    $('meta-denom').textContent = '/ 100';
    $('meta-denom').classList.remove('hidden');
    $('meta-sub').textContent = 'Metascore';
    mcBox.textContent = String(mc);
    mcBox.className = `mc-box ${mc >= 61 ? 'high' : mc >= 40 ? 'mid' : 'low'}`;
  } else if (t.type === 'series' && tvm?.score) {
    if (tvm.url) cardMeta.href = tvm.url;
    else cardMeta.removeAttribute('href');
    $('meta-brand').textContent = 'TVMaze';
    $('mc-score').textContent = tvm.score;
    $('meta-denom').textContent = '/ 10';
    $('meta-denom').classList.remove('hidden');
    $('meta-sub').textContent = 'TVMaze rating';
    mcBox.className = 'mc-box hidden';
  } else {
    cardMeta.removeAttribute('href');
    $('meta-brand').textContent = 'Metacritic';
    $('mc-score').textContent = '—';
    $('meta-denom').classList.add('hidden');
    $('meta-sub').textContent = t.enrichmentPending ? 'Checking…' : 'No Metascore yet';
    mcBox.className = 'mc-box hidden';
  }
}

function renderTitleStage(t) {
  document.title = `${t.title}${t.year ? ` (${t.year})` : ''} — ShowSelector`;

  const metaParts = [
    t.type === 'series' ? 'Series' : 'Film',
    t.releaseInfo || t.year,
    t.runtime,
    t.network,
    t.status
  ].filter(Boolean);
  $('meta-line').textContent = metaParts.join('  ·  ');

  const posterEl = $('title-poster');
  posterEl.src = t.artwork.poster || '';
  posterEl.alt = `${t.title} poster`;

  const logoEl = $('title-logo');
  const headingEl = $('title-heading');
  headingEl.textContent = t.title;
  logoEl.classList.remove('logo-dark-ink');
  if (t.artwork.logo) {
    logoEl.src = t.artwork.logo;
    logoEl.alt = t.title;
    logoEl.classList.remove('hidden');
    headingEl.style.fontSize = '1.15rem';
    headingEl.style.opacity = '0.82';
    logoEl.onerror = () => {
      logoEl.classList.add('hidden');
      headingEl.style.fontSize = '';
      headingEl.style.opacity = '1';
    };
    detectDarkLogo(t.artwork.logo).then((isDark) => {
      if (state.currentTitle?.imdbId === t.imdbId && isDark) {
        logoEl.classList.add('logo-dark-ink');
      }
    });
  } else {
    logoEl.classList.add('hidden');
    headingEl.style.fontSize = '';
    headingEl.style.opacity = '1';
  }

  const gp = $('genre-pills');
  gp.innerHTML = '';
  (t.genres || []).forEach((g) => {
    const span = document.createElement('span');
    span.className = 'genre-pill';
    span.textContent = g;
    gp.appendChild(span);
  });

  // Ratings
  renderRatingsCards(t);

  // Overview & Credits
  $('title-description').textContent = t.description || 'No synopsis available.';
  if (t.awards) {
    $('awards-pill').textContent = t.awards;
    $('awards-pill').classList.remove('hidden');
  } else {
    $('awards-pill').classList.add('hidden');
  }

  const cl = $('credits-list');
  cl.innerHTML = '';
  const creditRows = [
    [t.type === 'series' ? 'Creators' : 'Director', (t.director || []).join(', ')],
    ['Writers', (t.writer || []).slice(0, 4).join(', ')],
    ['Cast', (t.cast || []).slice(0, 6).join(', ')],
    ['Country', t.country]
  ];
  creditRows.forEach(([label, val]) => {
    if (!val) return;
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = val;
    cl.append(dt, dd);
  });

  // Critic Reviews & Season Filter
  renderReviewSeasonDropdown(t);
  if (t.enrichmentPending) {
    renderCriticReviewsLoading();
  } else {
    renderCriticReviews(t.reviews, t.title);
  }

  // Episodes (Series)
  const sp = $('seasons-panel');
  if (t.type === 'series' && Array.isArray(t.seasons) && t.seasons.length) {
    sp.classList.remove('hidden');
    state.selectedSeason = t.seasons[0].season;
    renderSeasons();
  } else {
    sp.classList.add('hidden');
  }

  $('status-watching-btn').classList.toggle('hidden', t.type !== 'series');
  $('user-notes').value = t.userEntry?.notes || '';
  $('note-save-state').textContent = '';
  renderUserActions();
}

function renderReviewSeasonDropdown(t) {
  const select = $('review-season-select');
  if (!select) return;
  const regularSeasons =
    t.type === 'series' && Array.isArray(t.seasons)
      ? t.seasons.filter((s) => Number(s.season) > 0)
      : [];

  if (regularSeasons.length > 1) {
    select.innerHTML = '<option value="all">Overall</option>';
    regularSeasons.forEach((s) => {
      const opt = document.createElement('option');
      opt.value = String(s.season);
      opt.textContent = `Season ${s.season}`;
      select.appendChild(opt);
    });
    select.value = 'all';
    select.classList.remove('hidden');
  } else {
    select.innerHTML = '<option value="all">Overall</option>';
    select.value = 'all';
    select.classList.add('hidden');
  }
}

function renderCriticReviewsLoading(label = 'Fetching critic reviews…') {
  const container = $('critic-cards');
  container.innerHTML = `
    <div class="critic-card critic-skeleton">
      <div class="critic-skeleton-line short"></div>
      <div class="critic-skeleton-line long"></div>
    </div>
    <div class="critic-card critic-skeleton">
      <div class="critic-skeleton-line short"></div>
      <div class="critic-skeleton-line long"></div>
    </div>
    <span class="critic-missing">${label}</span>
  `;
}

function renderCriticReviews(reviews, title, season = null) {
  const container = $('critic-cards');
  container.innerHTML = '';
  const items = Array.isArray(reviews?.items)
    ? reviews.items.filter((item) => item && item.primary)
    : [];

  if (!items.length) {
    const fallbackCard = document.createElement('div');
    fallbackCard.className = 'critic-card';
    const seasonSuffix = season != null ? ` season ${season}` : '';
    const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(`"${title}"${seasonSuffix} review`)}`;
    const safeTitle = title.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const labelText = season != null ? `${safeTitle} (Season ${season})` : safeTitle;
    fallbackCard.innerHTML = `
      <div class="critic-masthead">
        <span class="masthead-name">Critic Reviews</span>
      </div>
      <div class="critic-body">
        <a class="critic-link" target="_blank" rel="noopener noreferrer">Search critic reviews for ${labelText} &#8599;</a>
      </div>
    `;
    fallbackCard.querySelector('a').href = searchUrl;
    container.appendChild(fallbackCard);
    return;
  }

  items.forEach((data) => {
    const card = document.createElement('div');
    const roleClass = data.id === 'guardian' ? 'guardian-card' : data.id === 'ebert' ? 'ebert-card' : '';
    card.className = `critic-card ${roleClass}`.trim();
    if (data.accent) {
      card.style.setProperty('--critic-accent', data.accent);
    }

    const masthead = document.createElement('div');
    masthead.className = 'critic-masthead';
    const outletSpan = document.createElement('span');
    outletSpan.className = 'masthead-name';
    outletSpan.textContent = data.outlet || 'Critic Review';
    const dateSpan = document.createElement('span');
    dateSpan.className = 'critic-date';
    dateSpan.textContent = data.primary?.publishedAt || '';
    masthead.append(outletSpan, dateSpan);

    const bodyEl = document.createElement('div');
    bodyEl.className = 'critic-body';
    const a = document.createElement('a');
    a.className = 'critic-link';
    a.href = data.primary.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = `${data.primary.title} ↗`;
    bodyEl.appendChild(a);

    if (data.primary.starSnippet) {
      const stars = document.createElement('span');
      stars.className = 'critic-stars';
      stars.textContent = data.primary.starSnippet;
      bodyEl.appendChild(stars);
    }

    const altEl = document.createElement('div');
    altEl.className = 'critic-alternates';
    (data.alternates || []).forEach((alt) => {
      const altLink = document.createElement('a');
      altLink.className = 'critic-alt-link';
      altLink.href = alt.url;
      altLink.target = '_blank';
      altLink.rel = 'noopener noreferrer';
      altLink.textContent = `• ${alt.title}${alt.publishedAt ? ` (${alt.publishedAt})` : ''}`;
      altEl.appendChild(altLink);
    });

    const footer = document.createElement('div');
    footer.className = 'critic-footer';
    const searchLink = document.createElement('a');
    searchLink.className = 'critic-search-link';
    searchLink.href = data.searchUrl || '#';
    searchLink.target = '_blank';
    searchLink.rel = 'noopener noreferrer';
    searchLink.textContent = `More on ${data.outlet || 'critic site'} ↗`;
    footer.appendChild(searchLink);

    card.append(masthead, bodyEl, altEl, footer);
    container.appendChild(card);
  });
}

function renderUserActions() {
  const entry = state.currentTitle?.userEntry || {};
  document.querySelectorAll('.status-btn').forEach((btn) => {
    btn.classList.toggle('active', entry.status === btn.dataset.status);
  });

  const likeBtn = $('like-btn');
  likeBtn.classList.toggle('active', Boolean(entry.liked));
  likeBtn.setAttribute('aria-pressed', entry.liked ? 'true' : 'false');
  $('like-label').textContent = entry.liked ? 'Liked' : 'Like';

  renderStarWidget(entry.userRating ?? null);
}

function renderStarWidget(rating) {
  const container = $('star-buttons');
  container.innerHTML = '';
  const val = Number(rating) || 0;
  $('star-value').textContent = rating != null ? val.toFixed(1) : '—';

  for (let s = 1; s <= 5; s++) {
    const slot = document.createElement('span');
    slot.className = 'star-slot';
    if (val >= s) slot.classList.add('full');
    else if (val >= s - 0.5) slot.classList.add('half');
    slot.textContent = '★';

    const leftHit = document.createElement('button');
    leftHit.type = 'button';
    leftHit.className = 'star-hit left';
    leftHit.title = `${s - 0.5} stars`;
    leftHit.addEventListener('click', () => {
      const next = val === s - 0.5 ? null : s - 0.5;
      saveCurrentEntry({ userRating: next, status: state.currentTitle?.userEntry?.status || 'watched' });
    });

    const rightHit = document.createElement('button');
    rightHit.type = 'button';
    rightHit.className = 'star-hit right';
    rightHit.title = `${s} stars`;
    rightHit.addEventListener('click', () => {
      const next = val === s ? null : s;
      saveCurrentEntry({ userRating: next, status: state.currentTitle?.userEntry?.status || 'watched' });
    });

    slot.append(leftHit, rightHit);
    container.appendChild(slot);
  }
}

// Episodes
function renderSeasons() {
  const t = state.currentTitle;
  if (!t || !t.seasons?.length) return;

  const watchedSet = new Set(t.userEntry?.watchedEpisodes || []);
  const tabsEl = $('season-tabs');
  tabsEl.innerHTML = '';

  t.seasons.forEach((s) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `season-tab ${s.season === state.selectedSeason ? 'active' : ''}`;
    const doneCount = s.episodes.filter((e) => watchedSet.has(e.id)).length;
    btn.textContent = `Season ${s.season} (${doneCount}/${s.episodes.length})`;
    btn.addEventListener('click', () => {
      state.selectedSeason = s.season;
      renderSeasons();
    });
    tabsEl.appendChild(btn);
  });

  const activeSeason = t.seasons.find((s) => s.season === state.selectedSeason) || t.seasons[0];
  const watchedInSeason = activeSeason.episodes.filter((e) => watchedSet.has(e.id)).length;
  const pct = activeSeason.episodes.length ? Math.round((watchedInSeason / activeSeason.episodes.length) * 100) : 0;

  $('season-progress-text').textContent = `Season ${activeSeason.season}: ${watchedInSeason} of ${activeSeason.episodes.length} watched (${pct}%)`;
  $('season-progress-bar').style.width = `${pct}%`;

  const allDone = watchedInSeason === activeSeason.episodes.length && activeSeason.episodes.length > 0;
  $('mark-season-btn').textContent = allDone ? 'Unmark Season' : 'Mark Season Watched';
  $('mark-season-btn').onclick = () => {
    const next = new Set(t.userEntry?.watchedEpisodes || []);
    activeSeason.episodes.forEach((ep) => {
      if (allDone) next.delete(ep.id);
      else next.add(ep.id);
    });
    saveCurrentEntry({
      watchedEpisodes: [...next],
      status: next.size > 0 ? (t.userEntry?.status || 'watching') : t.userEntry?.status || ''
    });
  };

  const grid = $('episodes-grid');
  grid.innerHTML = '';
  activeSeason.episodes.forEach((ep) => {
    const isWatched = watchedSet.has(ep.id);
    const card = document.createElement('div');
    card.className = `episode-card ${isWatched ? 'watched' : ''}`;

    if (ep.thumbnail) {
      const img = document.createElement('img');
      img.className = 'ep-thumb';
      img.src = ep.thumbnail;
      img.alt = '';
      img.loading = 'lazy';
      card.appendChild(img);
    }

    const body = document.createElement('div');
    body.className = 'ep-body';

    const top = document.createElement('div');
    top.className = 'ep-top';

    const code = document.createElement('span');
    code.className = 'ep-code';
    code.textContent = `S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}`;

    const subBtn = document.createElement('button');
    subBtn.type = 'button';
    subBtn.className = 'ep-sub-btn';
    subBtn.textContent = 'CC';
    subBtn.title = `Subtitles for S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}`;
    subBtn.setAttribute('aria-label', subBtn.title);
    subBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.ShowSubtitles?.openForTitle({
        imdbId: t.imdbId,
        title: t.title,
        year: t.year,
        type: 'series',
        season: ep.season,
        episode: ep.episode
      });
    });

    const chk = document.createElement('button');
    chk.type = 'button';
    chk.className = 'ep-check';
    chk.textContent = isWatched ? '✓' : '+';
    chk.title = isWatched ? 'Mark unwatched' : 'Mark episode watched';
    chk.addEventListener('click', () => {
      const next = new Set(t.userEntry?.watchedEpisodes || []);
      if (next.has(ep.id)) next.delete(ep.id);
      else next.add(ep.id);
      saveCurrentEntry({
        watchedEpisodes: [...next],
        status: next.size > 0 ? (t.userEntry?.status || 'watching') : t.userEntry?.status || ''
      });
    });

    top.append(code, subBtn, chk);

    const epTitle = document.createElement('div');
    epTitle.className = 'ep-title';
    epTitle.textContent = ep.name;

    const epOv = document.createElement('div');
    epOv.className = 'ep-overview';
    epOv.textContent = ep.overview || '';

    body.append(top, epTitle, epOv);
    card.appendChild(body);
    grid.appendChild(card);
  });
}

// Home Grids & Diary Drawer
function createPosterTile(item, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'poster-tile';
  const posterSrc = item.poster || `https://images.metahub.space/poster/small/${item.id || item.imdbId}/img`;
  btn.innerHTML = `
    <div class="poster-tile-img-wrap">
      <img src="${posterSrc}" alt="" loading="lazy" />
    </div>
    <div class="poster-tile-info">
      <div class="poster-tile-title"></div>
      <div class="poster-tile-sub">
        <span>${item.year || ''}</span>
        <span>${item.userRating != null ? `★ ${item.userRating}` : item.type === 'series' ? 'Series' : 'Film'}</span>
      </div>
    </div>
  `;
  btn.querySelector('.poster-tile-title').textContent = item.title || item.imdbId;
  btn.addEventListener('click', onClick);
  return btn;
}

function initCuratedGrid() {
  const container = $('quick-picks');
  container.innerHTML = '';
  CURATED_TITLES.forEach((pick) => {
    container.appendChild(createPosterTile(pick, () => selectTitle(pick.type, pick.id)));
  });
}

function renderHomeHistory(history) {
  const wrap = $('home-history-wrap');
  const grid = $('home-history');
  if (!wrap || !grid) return;
  if (!Array.isArray(history) || !history.length) {
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  grid.innerHTML = '';

  history.slice(0, 12).forEach((item) => {
    grid.appendChild(
      createPosterTile(item, () => selectTitle(item.type || 'movie', item.imdbId))
    );
  });
}

function renderHomeShelf(items) {
  const wrap = $('home-shelf-wrap');
  const shelf = $('home-shelf');
  if (!items.length) {
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  shelf.innerHTML = '';

  const sorted = [...items].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')).slice(0, 12);
  sorted.forEach((item) => {
    shelf.appendChild(
      createPosterTile(item, () => {
        if (String(item.imdbId).startsWith('tt')) {
          selectTitle(item.type || 'movie', item.imdbId);
        } else {
          $('search-input').value = item.title;
          handleSearchInput(item.title);
          $('search-input').focus();
        }
      })
    );
  });
}

function renderLibraryList() {
  const listEl = $('library-list');
  listEl.innerHTML = '';

  if (state.libraryFilter === 'history') {
    const history = state.library.history || [];
    if (!history.length) {
      listEl.innerHTML = '<div class="dd-empty">No search history yet.</div>';
      return;
    }
    history.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'lib-row';

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'lib-row-main';
      mainBtn.innerHTML = `
        <img src="${item.poster || ''}" alt="" />
        <div style="min-width:0;flex:1;">
          <div class="lib-title"></div>
          <div class="lib-meta">${[
            item.type === 'series' ? 'Series' : 'Film',
            item.year,
            item.imdbRating ? `IMDb ${item.imdbRating}` : ''
          ].filter(Boolean).join(' · ')}</div>
        </div>
      `;
      mainBtn.querySelector('.lib-title').textContent = item.title || item.imdbId;
      mainBtn.addEventListener('click', () => {
        closeOverlays();
        selectTitle(item.type || 'movie', item.imdbId);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-btn';
      delBtn.title = 'Remove from history';
      delBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M18 6L6 18M6 6l12 12"/></svg>';
      delBtn.addEventListener('click', () => removeHistoryItem(item.imdbId));

      row.append(mainBtn, delBtn);
      listEl.appendChild(row);
    });
    return;
  }

  const all = Object.values(state.library.items || {}).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

  const filtered = all.filter((item) => {
    if (state.libraryFilter === 'all') return true;
    if (state.libraryFilter === 'liked') return Boolean(item.liked);
    if (state.libraryFilter === 'letterboxd') return item.source === 'letterboxd_rss';
    return item.status === state.libraryFilter;
  });

  if (!filtered.length) {
    listEl.innerHTML = '<div class="dd-empty">No entries in this view yet.</div>';
    return;
  }

  filtered.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'lib-row';

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'lib-row-main';
    mainBtn.innerHTML = `
      <img src="${item.poster || ''}" alt="" />
      <div style="min-width:0;flex:1;">
        <div class="lib-title"></div>
        <div class="lib-meta">${[
          item.type === 'series' ? 'Series' : 'Film',
          item.year,
          item.status,
          item.userRating != null ? `★ ${item.userRating}` : '',
          item.liked ? 'Liked' : ''
        ].filter(Boolean).join(' · ')}</div>
      </div>
    `;
    mainBtn.querySelector('.lib-title').textContent = item.title || item.imdbId;
    mainBtn.addEventListener('click', () => {
      closeOverlays();
      if (String(item.imdbId).startsWith('tt')) {
        selectTitle(item.type || 'movie', item.imdbId);
      } else {
        $('search-input').value = item.title;
        handleSearchInput(item.title);
        $('search-input').focus();
      }
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'icon-btn';
    delBtn.title = 'Remove from diary';
    delBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M18 6L6 18M6 6l12 12"/></svg>';
    delBtn.addEventListener('click', async () => {
      await fetch(`/api/library/item/${encodeURIComponent(item.imdbId)}`, { method: 'DELETE' });
      delete state.library.items[item.imdbId];
      if (state.currentTitle?.imdbId === item.imdbId) {
        state.currentTitle.userEntry = null;
        renderUserActions();
        renderSocialRatingCard(state.currentTitle);
        if (state.currentTitle.type === 'series') renderSeasons();
      }
      updateLibraryUi();
      showToast(`Removed ${item.title}`);
    });

    row.append(mainBtn, delBtn);
    listEl.appendChild(row);
  });
}

function closeOverlays() {
  $('library-drawer').classList.add('hidden');
  $('sync-modal').classList.add('hidden');
  window.ShowSubtitles?.closeAll();
}

function handleRouteFromHash() {
  const m = location.hash.match(/^#(movie|series)\/(tt\d+)$/);
  if (m) {
    $('frames-stage')?.classList.add('hidden');
    $('open-frames-btn')?.classList.remove('active');
    selectTitle(m[1], m[2], false);
  } else if (location.hash === '#frames') {
    state.currentTitle = null;
    document.title = 'Frame Analyzer — ShowSelector';
    $('home-stage').classList.add('hidden');
    $('title-stage').classList.add('hidden');
    $('loading-stage').classList.add('hidden');
    $('frames-stage')?.classList.remove('hidden');
    $('open-frames-btn')?.classList.add('active');
    window.ShowFrames?.onOpen();
  } else {
    state.currentTitle = null;
    document.title = 'ShowSelector — Film & Series Tracker';
    $('title-stage').classList.add('hidden');
    $('frames-stage')?.classList.add('hidden');
    $('open-frames-btn')?.classList.remove('active');
    $('loading-stage').classList.add('hidden');
    $('home-stage').classList.remove('hidden');
    resetHomeTheme();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initCuratedGrid();
  loadLibrary();
  handleRouteFromHash();
  window.ShowSubtitles?.init();
  window.ShowFrames?.init({ applyThemeVars });

  window.addEventListener('hashchange', handleRouteFromHash);

  $('brand-home-btn').addEventListener('click', () => {
    history.pushState(null, '', '#');
    handleRouteFromHash();
  });

  const searchInput = $('search-input');
  searchInput.addEventListener('focus', () => {
    if (searchInput.value.trim().length < 2) {
      renderHistoryDropdown();
    }
  });
  searchInput.addEventListener('input', (e) => handleSearchInput(e.target.value));
  searchInput.addEventListener('keydown', (e) => {
    if ($('search-dropdown').classList.contains('hidden')) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveDropdownItem(state.activeDropdownIdx + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveDropdownItem(state.activeDropdownIdx - 1);
    } else if (e.key === 'Enter') {
      const idx = state.activeDropdownIdx >= 0 ? state.activeDropdownIdx : 0;
      const picked = state.searchResults[idx];
      if (picked) {
        e.preventDefault();
        closeDropdown();
        selectTitle(picked.type, picked.id);
      }
    } else if (e.key === 'Escape') {
      closeDropdown();
    }
  });

  $('search-clear').addEventListener('click', () => {
    searchInput.value = '';
    $('search-clear').classList.add('hidden');
    searchInput.focus();
    renderHistoryDropdown();
  });

  $('clear-history-btn').addEventListener('click', clearHistory);

  document.addEventListener('click', (e) => {
    if (!$('search-wrap').contains(e.target)) closeDropdown();
  });

  // Route all external links exclusively through Google Chrome
  document.addEventListener('click', async (e) => {
    if (e.defaultPrevented) return;
    const link = e.target.closest('a[href^="http"]');
    if (!link) return;
    const rawHref = link.getAttribute('href') || '';
    if (!rawHref || rawHref.startsWith('#')) return;
    let parsed;
    try {
      parsed = new URL(link.href, location.href);
    } catch {
      return;
    }
    if (parsed.origin === location.origin) return;
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
    e.preventDefault();
    try {
      const res = await fetch('/api/open-chrome', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: link.href })
      });
      if (!res.ok) {
        let msg = 'Could not open link in Google Chrome';
        try {
          const data = await res.json();
          if (data?.error) msg = data.error;
        } catch {
          // ignore parse error
        }
        showToast(msg);
      }
    } catch (err) {
      showToast(`Could not open link in Google Chrome: ${err.message}`);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement !== searchInput && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
      e.preventDefault();
      searchInput.focus();
    }
  });

  document.querySelectorAll('.status-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cur = state.currentTitle?.userEntry?.status || '';
      const next = cur === btn.dataset.status ? '' : btn.dataset.status;
      saveCurrentEntry({ status: next });
    });
  });

  $('like-btn').addEventListener('click', () => {
    const cur = Boolean(state.currentTitle?.userEntry?.liked);
    saveCurrentEntry({ liked: !cur });
  });

  let noteTimer = null;
  $('user-notes').addEventListener('input', (e) => {
    $('note-save-state').textContent = 'Saving…';
    clearTimeout(noteTimer);
    noteTimer = setTimeout(async () => {
      await saveCurrentEntry({ notes: e.target.value });
      $('note-save-state').textContent = 'Saved';
    }, 550);
  });

  const openLib = () => {
    renderLibraryList();
    $('library-drawer').classList.remove('hidden');
  };
  $('open-library-btn').addEventListener('click', openLib);
  $('shelf-view-all').addEventListener('click', openLib);
  $('open-local-subs-btn')?.addEventListener('click', () => {
    $('library-drawer').classList.add('hidden');
    $('sync-modal').classList.add('hidden');
    window.ShowSubtitles?.openLocalDrawer();
  });
  $('open-subs-btn')?.addEventListener('click', () => {
    const t = state.currentTitle;
    if (!t) return;
    const isSeries = t.type === 'series';
    const season = isSeries ? (state.selectedSeason || t.seasons?.[0]?.season || 1) : null;
    window.ShowSubtitles?.openForTitle({
      imdbId: t.imdbId,
      title: t.title,
      year: t.year,
      type: t.type || 'movie',
      season,
      episode: isSeries ? 1 : null
    });
  });
  $('open-frames-btn')?.addEventListener('click', () => {
    window.ShowFrames?.open();
  });
  $('open-frame-analyze-btn')?.addEventListener('click', () => {
    const t = state.currentTitle;
    if (!t) return;
    window.ShowFrames?.open({
      imdbId: t.imdbId,
      title: t.title,
      year: t.year,
      type: t.type || 'movie',
      director: Array.isArray(t.director) ? t.director.join(', ') : ''
    });
  });
  $('open-sync-btn').addEventListener('click', () => {
    populateSettingsForm();
    window.ShowSubtitles?.loadSettingsIntoModal();
    window.ShowFrames?.loadSettingsIntoModal();
    $('sync-modal').classList.remove('hidden');
  });

  document.querySelectorAll('[data-close]').forEach((el) => {
    el.addEventListener('click', () => {
      const target = el.dataset.close;
      if (target === 'library') {
        $('library-drawer').classList.add('hidden');
      } else if (target === 'sync') {
        $('sync-modal').classList.add('hidden');
      } else if (target === 'subs' || target === 'local-subs' || target === 'sub-preview') {
        if (!window.ShowSubtitles) {
          $('subs-drawer')?.classList.add('hidden');
          $('local-subs-drawer')?.classList.add('hidden');
          $('sub-preview-modal')?.classList.add('hidden');
        }
      } else {
        closeOverlays();
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('sync-modal').classList.contains('hidden')) {
      $('sync-modal').classList.add('hidden');
      return;
    }
    if (!$('library-drawer').classList.contains('hidden')) {
      $('library-drawer').classList.add('hidden');
      return;
    }
    if (!window.ShowSubtitles) {
      $('sub-preview-modal')?.classList.add('hidden');
      $('subs-drawer')?.classList.add('hidden');
      $('local-subs-drawer')?.classList.add('hidden');
    }
  });

  document.querySelectorAll('#library-filters .filter-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#library-filters .filter-chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      state.libraryFilter = chip.dataset.filter;
      renderLibraryList();
    });
  });

  $('save-settings-btn').addEventListener('click', async () => {
    const res = await fetch('/api/library/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        letterboxdUsername: $('cfg-letterboxd').value,
        serializdUsername: $('cfg-serializd').value,
        mdblistApiKey: $('cfg-mdblist').value,
        omdbApiKey: $('cfg-omdb').value,
        guardianApiKey: $('cfg-guardian').value
      })
    });
    await window.ShowSubtitles?.saveSettingsFromModal();
    await window.ShowFrames?.saveSettingsFromModal();
    if (res.ok) {
      const d = await res.json();
      state.library.settings = d.settings;
      populateSettingsForm();
      showToast('Settings saved');
      if (state.currentTitle) {
        selectTitle(state.currentTitle.type, state.currentTitle.imdbId, false);
      }
    }
  });

  $('sync-letterboxd-btn').addEventListener('click', async () => {
    const username = $('cfg-letterboxd').value.trim();
    if (!username) return showToast('Enter a Letterboxd username first');
    const btn = $('sync-letterboxd-btn');
    btn.disabled = true;
    btn.textContent = 'Importing…';
    try {
      const res = await fetch('/api/sync/letterboxd', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username })
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Import failed');
      state.library = d.library;
      updateLibraryUi();
      showToast(`Imported ${d.syncedCount} entries from Letterboxd`);
    } catch (err) {
      showToast(`Import error: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Import RSS';
    }
  });

  $('export-library-btn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state.library, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `showselector-diary-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  $('review-season-select')?.addEventListener('change', async (e) => {
    const t = state.currentTitle;
    if (!t || t.type !== 'series') return;
    const val = e.target.value;
    if (currentSeasonReviewAbort) currentSeasonReviewAbort.abort();

    if (val === 'all') {
      if (t.enrichmentPending) renderCriticReviewsLoading();
      else renderCriticReviews(t.reviews, t.title);
      return;
    }

    const seasonNum = Number(val);
    if (!Number.isFinite(seasonNum)) return;
    if (t.seasonReviews?.[seasonNum]) {
      renderCriticReviews(t.seasonReviews[seasonNum], t.title, seasonNum);
      return;
    }

    renderCriticReviewsLoading(`Fetching Season ${seasonNum} reviews…`);
    currentSeasonReviewAbort = new AbortController();
    const { signal } = currentSeasonReviewAbort;
    const targetImdbId = t.imdbId;
    try {
      const res = await fetch(
        `/api/title/series/${encodeURIComponent(targetImdbId)}/reviews?season=${encodeURIComponent(seasonNum)}`,
        { signal }
      );
      if (!res.ok) throw new Error('Failed to fetch season reviews');
      const reviews = await res.json();
      if (state.currentTitle?.imdbId !== targetImdbId) return;
      state.currentTitle.seasonReviews = state.currentTitle.seasonReviews || {};
      state.currentTitle.seasonReviews[seasonNum] = reviews;
      if ($('review-season-select')?.value === String(seasonNum)) {
        renderCriticReviews(reviews, state.currentTitle.title, seasonNum);
      }
    } catch (err) {
      if (err?.name === 'AbortError') return;
      if (state.currentTitle?.imdbId === targetImdbId && $('review-season-select')?.value === String(seasonNum)) {
        renderCriticReviews({ items: [] }, state.currentTitle.title, seasonNum);
      }
    }
  });

  $('import-library-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const res = await fetch('/api/library/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed)
      });
      if (!res.ok) throw new Error('Invalid JSON backup');
      const d = await res.json();
      state.library = d.library;
      updateLibraryUi();
      showToast('Diary imported');
    } catch (err) {
      showToast(`Import failed: ${err.message}`);
    }
  });

  if (state.syncChannel) {
    state.syncChannel.onmessage = (ev) => {
      if (ev.data?.kind === 'library_updated') {
        loadLibrary().then(() => {
          if (state.currentTitle && state.currentTitle.imdbId === ev.data.imdbId) {
            state.currentTitle.userEntry = state.library.items[ev.data.imdbId] || null;
            renderUserActions();
            renderSocialRatingCard(state.currentTitle);
            if (state.currentTitle.type === 'series') renderSeasons();
          }
        });
      }
    };
  }

  // Keep lightweight SSE heartbeat open so auto-shutdown servers detect when the last window closes
  if (typeof EventSource !== 'undefined') {
    try {
      const evSource = new EventSource('/api/events');
      window.addEventListener('beforeunload', () => evSource.close());
    } catch {
      // ignore
    }
  }
});

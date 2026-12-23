(function () {
  'use strict';

  const DEFAULT_PROVIDERS = {
    opensubtitlesV3: true,
    gestdown: true,
    subf2m: true,
    tvsubtitles: true,
    yify: true,
    ytssubs: true,
    moviesubtitles: true,
    opensubtitlesOfficial: true,
    subdl: true,
  };

  const PROVIDER_CHECKBOX_MAP = [
    ['cfg-prov-osv3', 'opensubtitlesV3'],
    ['cfg-prov-gestdown', 'gestdown'],
    ['cfg-prov-subf2m', 'subf2m'],
    ['cfg-prov-tvsubtitles', 'tvsubtitles'],
    ['cfg-prov-yify', 'yify'],
    ['cfg-prov-ytssubs', 'ytssubs'],
    ['cfg-prov-moviesubtitles', 'moviesubtitles'],
    ['cfg-prov-osapi', 'opensubtitlesOfficial'],
    ['cfg-prov-subdl', 'subdl'],
  ];

  const state = {
    initialized: false,
    initPromise: null,
    eventsBound: false,
    config: null,
    downloadsDir: '',
    languages: [],
    currentFolder: '',
    videos: [],
    videoFilter: 'all',
    videoSearch: '',
    autoFetching: false,
    autoFetchBaseHtml: null,
    target: null,
    searchSeq: 0,
    searchAbortController: null,
    searchCache: new Map(),
    currentSearch: null,
    searching: false,
    activeProviderFilter: 'all',
    resultFilterText: '',
    sortBy: 'score',
    previewItem: null,
    savedIds: new Set(),
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let idx = 0;
    let val = bytes;
    while (val >= 1024 && idx < units.length - 1) {
      val /= 1024;
      idx++;
    }
    return `${val.toFixed(idx >= 2 ? 1 : 0)} ${units[idx]}`;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toast(msg, type = 'info') {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, type);
      return;
    }
    const container = $('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast${type ? ` toast-${type}` : ''}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      method: options.method || 'GET',
      headers: options.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  function setOverlayOpen(el, open) {
    if (!el) return;
    el.classList.toggle('hidden', !open);
    el.setAttribute('aria-hidden', open ? 'false' : 'true');
  }

  function closeSubsDrawer() {
    if (state.searchAbortController) {
      state.searchAbortController.abort();
      state.searchAbortController = null;
    }
    setOverlayOpen($('subs-drawer'), false);
  }

  function closeLocalDrawer() {
    setOverlayOpen($('local-subs-drawer'), false);
    const dd = $('local-recent-dropdown');
    if (dd) dd.classList.add('hidden');
  }

  function closePreviewModal() {
    setOverlayOpen($('sub-preview-modal'), false);
  }

  function closeAll() {
    closePreviewModal();
    closeSubsDrawer();
    closeLocalDrawer();
  }

  function populateLanguageSelect(selectEl, selectedCode) {
    if (!selectEl) return;
    const langs = state.languages.length
      ? state.languages
      : [{ code2: 'en', name: 'English' }];
    if (selectEl.tagName === 'SELECT') {
      selectEl.innerHTML = langs
        .map((l) => {
          const code = l.code2 ?? l.code ?? 'en';
          const label = l.name ?? l.label ?? code;
          return `<option value="${escapeHtml(code)}">${escapeHtml(label)}</option>`;
        })
        .join('');
    }
    const targetVal = selectedCode || state.config?.defaultLanguage || 'en';
    selectEl.value = targetVal;
    if (selectEl.tagName === 'SELECT' && !selectEl.value && langs.length) {
      selectEl.value = langs[0].code2 ?? langs[0].code ?? 'en';
    }
  }

  async function loadConfig(force = false) {
    if (state.config && !force) return;
    const data = await api('/api/subs/config');
    state.config = data.config || {};
    state.downloadsDir = data.downloadsDir || '';
    state.languages = Array.isArray(data.languages) ? data.languages : [];

    populateLanguageSelect($('subs-lang-select'), state.config.defaultLanguage || 'en');
    const chkRecursive = $('local-recursive-chk');
    if (chkRecursive) {
      chkRecursive.checked = state.config.includeSubfolders !== false;
    }
    renderRecentDropdown();
  }

  async function ensureConfigLoaded() {
    if (state.initPromise) {
      await state.initPromise;
    }
    if (!state.config) {
      await loadConfig().catch(() => {});
    }
  }

  function getActiveLanguage() {
    const sel = $('subs-lang-select');
    return (sel && sel.value) || state.config?.defaultLanguage || 'en';
  }

  function getTargetKey(target = state.target) {
    if (!target) return 'none';
    if (target.mode === 'local') {
      return `local:${target.video?.filePath || ''}`;
    }
    const s = target.season != null ? `S${target.season}` : '';
    const e = target.episode != null ? `E${target.episode}` : '';
    return `title:${target.imdbId || target.title || ''}:${target.type}:${s}${e}`;
  }

  function updateSubsDrawerHeader(searchData = null) {
    const target = state.target;
    if (!target) return;

    const titleEl = $('subs-drawer-title');
    const subEl = $('subs-drawer-sub');
    const badgeEl = $('subs-mode-badge');
    const openDestBtn = $('subs-open-dest-btn');
    const seRow = $('subs-se-row');
    const seasonInput = $('subs-season-input');
    const episodeInput = $('subs-episode-input');

    const isLocal = target.mode === 'local';
    const media = searchData?.media;

    if (isLocal) {
      const v = target.video;
      const isSeries = v.type === 'series';
      const seText =
        isSeries && target.season != null && target.episode != null
          ? ` · S${pad2(target.season)}E${pad2(target.episode)}`
          : '';
      if (titleEl) {
        titleEl.textContent = `${media?.title || v.title || v.fileName || 'Local Video'}${seText}`;
      }
      if (subEl) {
        const subCount = Array.isArray(v.existingSubtitles) ? v.existingSubtitles.length : 0;
        const subStatus = subCount > 0 ? `✓ ${subCount} local sub${subCount > 1 ? 's' : ''}` : 'No local sub';
        const parts = [v.fileName, subStatus];
        if (v.resolution) parts.push(v.resolution);
        if (v.releaseGroup) parts.push(v.releaseGroup);
        subEl.textContent = parts.filter(Boolean).join(' · ');
        subEl.title = v.filePath || '';
      }
      if (badgeEl) {
        badgeEl.textContent = 'Saves beside video';
        badgeEl.classList.remove('mode-downloads');
        badgeEl.classList.add('mode-local');
      }
      if (openDestBtn) {
        openDestBtn.title = 'Open video folder';
      }
      if (seRow) {
        seRow.classList.toggle('hidden', !isSeries);
      }
      if (isSeries) {
        if (seasonInput) seasonInput.value = target.season ?? '';
        if (episodeInput) episodeInput.value = target.episode ?? '';
      }
      return;
    }

    // Title / Episode mode -> Downloads
    const isSeries = target.type === 'series';
    const seText =
      isSeries && target.season != null && target.episode != null
        ? ` · S${pad2(target.season)}E${pad2(target.episode)}`
        : '';
    const displayTitle = media?.title || target.title || target.imdbId || 'Subtitles';
    const displayYear = media?.year || target.year;
    const imdbId = media?.imdbId || target.imdbId;

    if (titleEl) {
      titleEl.textContent = `${displayTitle}${seText}`;
    }
    if (subEl) {
      const parts = [isSeries ? 'Series' : 'Film'];
      if (displayYear) parts.push(String(displayYear));
      if (imdbId) parts.push(imdbId);
      if (state.downloadsDir) parts.push(`Downloads: ${state.downloadsDir}`);
      subEl.textContent = parts.join(' · ');
      subEl.title = state.downloadsDir || '';
    }
    if (badgeEl) {
      badgeEl.textContent = 'Saves to Downloads';
      badgeEl.classList.remove('mode-local');
      badgeEl.classList.add('mode-downloads');
    }
    if (openDestBtn) {
      openDestBtn.title = 'Open Downloads folder';
    }
    if (seRow) {
      seRow.classList.toggle('hidden', !isSeries);
    }
    if (isSeries) {
      if (seasonInput) seasonInput.value = target.season ?? 1;
      if (episodeInput) episodeInput.value = target.episode ?? 1;
    }
  }

  function renderSubsLoading() {
    const chipsEl = $('subs-provider-chips');
    const resultsEl = $('subs-results');
    if (chipsEl) {
      chipsEl.innerHTML = '<span class="pill pill-muted">Querying subtitle providers…</span>';
    }
    if (resultsEl) {
      resultsEl.innerHTML =
        '<div class="results-state"><div class="subs-spinner"></div><div>Searching subtitle providers…</div></div>';
    }
  }

  function renderSubsResults() {
    const data = state.currentSearch;
    const chipsEl = $('subs-provider-chips');
    const resultsEl = $('subs-results');
    if (!data) return;

    const allResults = Array.isArray(data.results) ? data.results : [];
    const stats = Array.isArray(data.providerStats) ? data.providerStats : [];

    if (chipsEl) {
      const chipsHtml = [
        `<button type="button" class="provider-chip ${state.activeProviderFilter === 'all' ? 'active' : ''}" data-prov="all">All (${allResults.length})</button>`,
        ...stats.map((st) => {
          const isLoading = st.status === 'loading';
          const cls = st.status === 'error' ? 'error' : isLoading ? 'loading' : '';
          const active = state.activeProviderFilter === st.id ? 'active' : '';
          const titleAttr = st.status === 'error' && st.error ? `title="${escapeHtml(st.error)}"` : '';
          const countText = st.status === 'error' ? 'err' : isLoading ? '…' : st.count;
          return `<button type="button" class="provider-chip ${cls} ${active}" data-prov="${escapeHtml(st.id)}" ${titleAttr}>${escapeHtml(st.label)} (${countText})</button>`;
        }),
      ].join('');

      chipsEl.innerHTML = chipsHtml;
      chipsEl.querySelectorAll('.provider-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.activeProviderFilter = btn.dataset.prov || 'all';
          renderSubsResults();
        });
      });
    }

    if (!resultsEl) return;

    const textFilter = state.resultFilterText.trim().toLowerCase();
    let visible = allResults.filter((item) => {
      if (state.activeProviderFilter !== 'all' && item.provider !== state.activeProviderFilter) {
        return false;
      }
      if (textFilter) {
        const hay = `${item.releaseName || ''} ${item.fileName || ''} ${item.uploader || ''} ${item.languageName || ''}`.toLowerCase();
        if (!hay.includes(textFilter)) return false;
      }
      return true;
    });

    visible = [...visible].sort((a, b) => {
      if (state.sortBy === 'rating') {
        return (b.rating ?? -1) - (a.rating ?? -1) || (b.score ?? 0) - (a.score ?? 0);
      }
      if (state.sortBy === 'downloads') {
        return (b.downloads ?? -1) - (a.downloads ?? -1) || (b.score ?? 0) - (a.score ?? 0);
      }
      if (state.sortBy === 'provider') {
        return String(a.providerLabel || '').localeCompare(String(b.providerLabel || '')) || (b.score ?? 0) - (a.score ?? 0);
      }
      return (b.score ?? 0) - (a.score ?? 0);
    });

    if (visible.length === 0) {
      resultsEl.innerHTML = state.searching
        ? '<div class="results-state"><div class="subs-spinner"></div><div>Searching subtitle sites…</div></div>'
        : '<div class="results-state">No matching subtitles found. Try switching language or adjusting Season/Episode.</div>';
      return;
    }

    const targetKey = getTargetKey();
    resultsEl.innerHTML = visible
      .map((item, idx) => {
        const score = Number(item.score ?? 0);
        const scoreClass = score >= 80 ? 'score-high' : score >= 60 ? 'score-mid' : 'score-low';
        const itemKey = String(item.id || `${item.provider || 'sub'}:${idx}`);
        const isSaved = state.savedIds.has(`${targetKey}|${itemKey}`);
        const reasons = (item.matchReasons || [])
          .map((r) => `<span class="pill pill-green">${escapeHtml(r)}</span>`)
          .join('');

        const metaBits = [item.providerLabel, item.languageName].filter(Boolean);
        if (item.fps) metaBits.push(`${item.fps} fps`);
        if (item.rating != null) metaBits.push(`★ ${item.rating}`);
        if (item.downloads != null) metaBits.push(`↓ ${item.downloads}`);
        if (item.uploader) metaBits.push(`by ${item.uploader}`);
        const metaLine = metaBits
          .map((b) => `<span>${escapeHtml(b)}</span>`)
          .join('<span class="sub-meta-dot">·</span>');

        return `
          <div class="sub-card" data-sub-idx="${idx}">
            <div class="score-box ${scoreClass}">
              <span class="score-num">${score}%</span>
              <span class="score-lbl">match</span>
            </div>
            <div class="sub-main">
              <div class="sub-release">${escapeHtml(item.releaseName || item.fileName || 'Subtitle')}</div>
              <div class="sub-meta-row">
                ${metaLine}
                ${reasons}
                ${item.hearingImpaired ? '<span class="pill pill-muted">HI</span>' : ''}
              </div>
            </div>
            <div class="sub-actions">
              <button type="button" class="small-btn btn-preview">Preview</button>
              <button type="button" class="small-btn btn-fetch ${isSaved ? 'btn-saved' : 'nav-btn-accent'}">
                ${isSaved ? '✓ Saved' : 'Fetch'}
              </button>
            </div>
          </div>
        `;
      })
      .join('');

    resultsEl.querySelectorAll('.sub-card').forEach((card) => {
      const idx = Number(card.dataset.subIdx);
      const item = visible[idx];
      if (!item) return;
      const itemKey = String(item.id || `${item.provider || 'sub'}:${idx}`);
      const prevBtn = card.querySelector('.btn-preview');
      const fetchBtn = card.querySelector('.btn-fetch');
      if (prevBtn) prevBtn.addEventListener('click', () => openPreview(item, itemKey));
      if (fetchBtn) fetchBtn.addEventListener('click', () => fetchAndSave(item, fetchBtn, itemKey));
    });
  }

  async function runSearch({ bypassCache = false } = {}) {
    const target = state.target;
    if (!target) return;

    const language = getActiveLanguage();
    const isLocal = target.mode === 'local';
    const override = isLocal
      ? target.video.type === 'series' && (target.season != null || target.episode != null)
        ? {
            title: target.video.title,
            type: target.video.type,
            year: target.video.year || null,
            season: target.season,
            episode: target.episode,
          }
        : undefined
      : {
          imdbId: target.imdbId || null,
          title: target.title || '',
          year: target.year ? Number(target.year) : null,
          type: target.type,
          season: target.season,
          episode: target.episode,
        };

    const cacheKey = isLocal
      ? `local|${target.video.filePath}|${language}|${target.season ?? ''}|${target.episode ?? ''}`
      : `title|${target.imdbId || target.title}|${target.type}|${target.season ?? ''}|${target.episode ?? ''}|${language}`;

    if (!bypassCache && state.searchCache.has(cacheKey)) {
      const cached = state.searchCache.get(cacheKey);
      state.currentSearch = cached;
      state.searching = false;
      updateSubsDrawerHeader(cached);
      renderSubsResults();
      return;
    }

    if (state.searchAbortController) {
      state.searchAbortController.abort();
      state.searchAbortController = null;
    }

    const seq = ++state.searchSeq;
    const ctrl = new AbortController();
    state.searchAbortController = ctrl;
    state.searching = true;
    renderSubsLoading();

    const handleStreamEvent = (ev) => {
      if (!ev || seq !== state.searchSeq) return;
      if (ev.type === 'meta') {
        state.currentSearch = {
          videoInfo: ev.videoInfo,
          media: ev.media,
          hash: ev.hash ?? null,
          results: [],
          providerStats: Array.isArray(ev.providerStats) ? ev.providerStats : [],
          isManual: Boolean(ev.isManual),
        };
        updateSubsDrawerHeader(state.currentSearch);
        renderSubsResults();
      } else if (ev.type === 'provider') {
        if (!state.currentSearch) return;
        const stats = state.currentSearch.providerStats || [];
        const idx = stats.findIndex((s) => s.id === ev.stat?.id);
        if (idx !== -1) stats[idx] = ev.stat;
        else if (ev.stat) stats.push(ev.stat);

        const existingIds = new Set(state.currentSearch.results.map((r) => r.id).filter(Boolean));
        for (const item of ev.items || []) {
          if (item.id && existingIds.has(item.id)) continue;
          if (item.id) existingIds.add(item.id);
          state.currentSearch.results.push(item);
        }
        state.currentSearch.results.sort(
          (a, b) =>
            (b.score ?? 0) - (a.score ?? 0) ||
            (b.rating ?? -1) - (a.rating ?? -1) ||
            (b.downloads ?? 0) - (a.downloads ?? 0)
        );
        renderSubsResults();
      } else if (ev.type === 'done') {
        state.searching = false;
        if (state.currentSearch) {
          state.searchCache.set(cacheKey, state.currentSearch);
          renderSubsResults();
        }
      } else if (ev.type === 'error') {
        throw new Error(ev.error || 'Subtitle search failed');
      }
    };

    try {
      const body = isLocal
        ? { videoPath: target.video.filePath, language, ...(override ? { override } : {}) }
        : { language, override };

      const res = await fetch('/api/subs/search-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });

      if (res.status === 404) {
        const fallbackRes = await fetch('/api/subs/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
        const data = await fallbackRes.json().catch(() => ({}));
        if (!fallbackRes.ok) {
          throw new Error(data.error || `HTTP ${fallbackRes.status}`);
        }
        if (seq !== state.searchSeq) return;
        state.searchCache.set(cacheKey, data);
        state.currentSearch = data;
        state.searching = false;
        updateSubsDrawerHeader(data);
        renderSubsResults();
        return;
      }

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${res.status}`);
      }

      if (!res.body || typeof res.body.getReader !== 'function') {
        const data = await res.json();
        if (seq !== state.searchSeq) return;
        state.searchCache.set(cacheKey, data);
        state.currentSearch = data;
        state.searching = false;
        updateSubsDrawerHeader(data);
        renderSubsResults();
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (seq !== state.searchSeq) {
          reader.cancel().catch(() => {});
          return;
        }
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          handleStreamEvent(JSON.parse(trimmed));
        }
      }

      buf += decoder.decode();
      if (buf.trim() && seq === state.searchSeq) {
        handleStreamEvent(JSON.parse(buf.trim()));
      }

      if (seq === state.searchSeq && state.searching) {
        state.searching = false;
        if (state.currentSearch) {
          state.searchCache.set(cacheKey, state.currentSearch);
          renderSubsResults();
        }
      }
    } catch (err) {
      if (err?.name === 'AbortError' || seq !== state.searchSeq) return;
      state.searching = false;
      const chipsEl = $('subs-provider-chips');
      const resultsEl = $('subs-results');
      if (chipsEl) chipsEl.innerHTML = '';
      if (resultsEl) {
        resultsEl.innerHTML = `<div class="results-state">Search error: ${escapeHtml(err.message)}</div>`;
      }
    } finally {
      if (state.searchAbortController === ctrl) {
        state.searchAbortController = null;
      }
    }
  }

  async function openForTitle(opts = {}) {
    await ensureConfigLoaded();

    const { imdbId = null, title = '', year = null, type = 'movie', season = null, episode = null } = opts || {};
    const isSeries = type === 'series' || season != null || episode != null;
    const normType = isSeries ? 'series' : 'movie';
    const normSeason = isSeries ? (season !== null && season !== undefined && season !== '' ? Number(season) : 1) : null;
    const normEpisode = isSeries ? (episode !== null && episode !== undefined && episode !== '' ? Number(episode) : 1) : null;

    state.target = {
      mode: 'title',
      imdbId: imdbId || null,
      title: title || '',
      year: year || null,
      type: normType,
      season: normSeason,
      episode: normEpisode,
    };
    state.activeProviderFilter = 'all';
    state.resultFilterText = '';
    const filterInput = $('subs-filter-input');
    if (filterInput) filterInput.value = '';

    closeLocalDrawer();
    closePreviewModal();
    setOverlayOpen($('subs-drawer'), true);
    updateSubsDrawerHeader(null);

    await runSearch();
  }

  async function openForLocalVideo(videoInput) {
    await ensureConfigLoaded();

    let video = videoInput;
    if (typeof videoInput === 'string') {
      video = state.videos.find((v) => v.filePath === videoInput) || {
        filePath: videoInput,
        fileName: videoInput.split(/[\\/]/).pop() || videoInput,
        title: videoInput.split(/[\\/]/).pop() || videoInput,
        type: 'movie',
        existingSubtitles: [],
      };
    }
    if (!video || !video.filePath) return;

    state.target = {
      mode: 'local',
      video,
      season: video.season ?? null,
      episode: video.episode ?? null,
    };
    state.activeProviderFilter = 'all';
    state.resultFilterText = '';
    const filterInput = $('subs-filter-input');
    if (filterInput) filterInput.value = '';

    closeLocalDrawer();
    closePreviewModal();
    setOverlayOpen($('subs-drawer'), true);
    updateSubsDrawerHeader(null);

    await runSearch();
  }

  async function openPreview(item, itemKey = null) {
    const target = state.target;
    if (!target || !item) return;

    state.previewItem = { item, itemKey: itemKey || String(item.id || '') };

    const titleEl = $('sub-preview-title');
    const metaEl = $('sub-preview-meta');
    const contentEl = $('sub-preview-content');
    const fetchBtn = $('sub-preview-fetch-btn');

    if (titleEl) titleEl.textContent = item.releaseName || item.fileName || 'Subtitle Preview';
    if (metaEl) metaEl.textContent = `Loading preview from ${item.providerLabel || 'provider'}…`;
    if (contentEl) contentEl.textContent = 'Downloading and extracting subtitle…';
    if (fetchBtn) fetchBtn.disabled = false;

    setOverlayOpen($('sub-preview-modal'), true);

    try {
      const data = await api('/api/subs/preview', {
        method: 'POST',
        body: {
          item,
          videoFilename: target.mode === 'local' ? target.video?.fileName || '' : '',
          season: target.season,
          episode: target.episode,
        },
      });
      if (metaEl) {
        metaEl.textContent = `${item.providerLabel || 'Provider'} • ${data.innerFilename || 'subtitle'} • ${data.cuesCount ?? 0} cues (${data.totalLines ?? 0} lines${data.truncated ? ', showing first 140' : ''})`;
      }
      if (contentEl) {
        contentEl.textContent = data.text || '(Empty subtitle file)';
      }
    } catch (err) {
      if (metaEl) metaEl.textContent = 'Preview failed';
      if (contentEl) contentEl.textContent = err.message;
    }
  }

  async function fetchAndSave(item, btnEl = null, itemKey = null) {
    const target = state.target;
    if (!target || !item) return;

    const isLocal = target.mode === 'local';
    const prevHtml = btnEl ? btnEl.innerHTML : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = 'Saving…';
    }

    try {
      const body = isLocal
        ? {
            videoPath: target.video.filePath,
            item,
            season: target.season,
            episode: target.episode,
            namingMode: state.config?.namingMode,
            overwriteMode: state.config?.overwriteMode,
          }
        : {
            item,
            season: target.season,
            episode: target.episode,
            manualMeta: {
              imdbId: target.imdbId || state.currentSearch?.media?.imdbId || null,
              title: state.currentSearch?.media?.title || target.title,
              year: state.currentSearch?.media?.year || target.year || null,
              type: target.type,
              season: target.season,
              episode: target.episode,
            },
            namingMode: state.config?.namingMode,
            overwriteMode: state.config?.overwriteMode,
          };

      const data = await api('/api/subs/download', { method: 'POST', body });
      const resolvedKey = itemKey || String(item.id || item.releaseName || '');
      state.savedIds.add(`${getTargetKey(target)}|${resolvedKey}`);

      if (isLocal) {
        const nextSubs = data.existingSubtitles || target.video.existingSubtitles || [];
        target.video.existingSubtitles = nextSubs;
        const listed = state.videos.find((v) => v.filePath === target.video.filePath);
        if (listed && listed !== target.video) {
          listed.existingSubtitles = nextSubs;
        }
        updateSubsDrawerHeader(state.currentSearch);
        renderLocalVideoList();
      }

      if (btnEl) {
        btnEl.disabled = false;
        btnEl.className = 'small-btn btn-fetch btn-saved';
        btnEl.textContent = '✓ Saved';
      } else {
        renderSubsResults();
      }

      toast(isLocal ? `Saved ${data.savedName}` : `Saved ${data.savedName} to Downloads`, 'success');
    } catch (err) {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.innerHTML = prevHtml || 'Fetch';
      }
      toast(`Download failed: ${err.message}`, 'error');
    }
  }

  // --- Local Files Drawer ---

  function renderRecentDropdown() {
    const dropdown = $('local-recent-dropdown');
    if (!dropdown) return;
    const recents = state.config?.recentFolders || [];
    if (recents.length === 0) {
      dropdown.innerHTML = '<div class="dd-empty">No recent folders</div>';
      return;
    }
    dropdown.innerHTML = recents
      .map(
        (dir) =>
          `<button type="button" class="dropdown-item" data-folder="${escapeHtml(dir)}" title="${escapeHtml(dir)}">${escapeHtml(dir)}</button>`
      )
      .join('');
    dropdown.querySelectorAll('.dropdown-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        dropdown.classList.add('hidden');
        scanFolderPath(btn.dataset.folder);
      });
    });
  }

  function updateLocalCountsAndAutoFetch() {
    const all = state.videos.length;
    const has = state.videos.filter((v) => Array.isArray(v.existingSubtitles) && v.existingSubtitles.length > 0).length;
    const missing = all - has;

    const elAll = $('local-count-all');
    const elMissing = $('local-count-missing');
    const elHas = $('local-count-has');
    if (elAll) elAll.textContent = String(all);
    if (elMissing) elMissing.textContent = String(missing);
    if (elHas) elHas.textContent = String(has);

    const btnAuto = $('local-autofetch-btn');
    const countAuto = $('local-autofetch-count');
    if (countAuto) countAuto.textContent = String(missing);
    if (btnAuto && !state.autoFetching) {
      btnAuto.classList.toggle('hidden', missing === 0);
    }
  }

  function getFilteredLocalVideos() {
    const query = state.videoSearch.trim().toLowerCase();
    return state.videos.filter((v) => {
      const hasSub = Array.isArray(v.existingSubtitles) && v.existingSubtitles.length > 0;
      if (state.videoFilter === 'missing' && hasSub) return false;
      if (state.videoFilter === 'has' && !hasSub) return false;
      if (query) {
        const hay = `${v.title || ''} ${v.fileName || ''} ${v.relativeDir || ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }

  function renderLocalVideoList() {
    updateLocalCountsAndAutoFetch();
    const listEl = $('local-video-list');
    if (!listEl) return;

    if (!state.currentFolder && state.videos.length === 0) {
      listEl.innerHTML = '<div class="dd-empty">Pick or paste a folder path to scan local videos.</div>';
      return;
    }

    const filtered = getFilteredLocalVideos();
    if (state.videos.length === 0) {
      listEl.innerHTML = '<div class="dd-empty">No video files found in this folder.</div>';
      return;
    }
    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="dd-empty">No videos match the current filter.</div>';
      return;
    }

    const activePath = state.target?.mode === 'local' ? state.target.video?.filePath : null;

    listEl.innerHTML = filtered
      .map((v, idx) => {
        const isSelected = v.filePath === activePath;
        const hasSub = Array.isArray(v.existingSubtitles) && v.existingSubtitles.length > 0;
        const epTag =
          v.type === 'series' && v.season != null && v.episode != null
            ? `S${pad2(v.season)}E${pad2(v.episode)}`
            : v.year
            ? String(v.year)
            : 'MOVIE';

        const metaParts = [epTag];
        if (v.resolution) metaParts.push(v.resolution);
        if (v.releaseGroup) metaParts.push(v.releaseGroup);
        if (v.fileSize) metaParts.push(formatBytes(v.fileSize));

        return `
          <div class="local-video-item ${isSelected ? 'selected' : ''}" data-video-idx="${idx}">
            <div class="local-video-top">
              <span class="local-video-title">${escapeHtml(v.title || v.fileName)}</span>
              <span class="pill ${hasSub ? 'pill-green' : 'pill-amber'}">${hasSub ? 'SUB ✓' : 'NO SUB'}</span>
            </div>
            <div class="local-video-meta">${escapeHtml(metaParts.join(' · '))}</div>
            <div class="local-video-file" title="${escapeHtml(v.fileName || '')}">${escapeHtml(v.fileName || '')}</div>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('.local-video-item').forEach((el) => {
      const idx = Number(el.dataset.videoIdx);
      const video = filtered[idx];
      if (!video) return;
      el.addEventListener('click', () => openForLocalVideo(video));
    });
  }

  async function scanFolderPath(folderPath) {
    const clean = String(folderPath || '').trim();
    if (!clean) return;
    try {
      const chkRecursive = $('local-recursive-chk');
      const recursive = chkRecursive ? chkRecursive.checked : true;
      const data = await api('/api/subs/scan', {
        method: 'POST',
        body: { folderPath: clean, recursive },
      });
      state.currentFolder = data.folderPath || clean;
      state.videos = Array.isArray(data.files) ? data.files : [];
      if (!state.config) state.config = {};
      if (Array.isArray(data.recentFolders)) {
        state.config.recentFolders = data.recentFolders;
      }
      const folderInput = $('local-folder-input');
      if (folderInput) folderInput.value = state.currentFolder;
      renderRecentDropdown();
      renderLocalVideoList();
    } catch (err) {
      toast(`Scan failed: ${err.message}`, 'error');
    }
  }

  async function pickFolderAction() {
    const btn = $('local-pick-folder-btn');
    if (btn) btn.disabled = true;
    try {
      const { path: chosen } = await api('/api/subs/pick-folder', {
        method: 'POST',
        body: { initialDir: state.currentFolder },
      });
      if (chosen) {
        await scanFolderPath(chosen);
      }
    } catch (err) {
      toast(`Folder picker error: ${err.message}`, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function autoFetchMissing() {
    const missing = state.videos.filter(
      (v) => !Array.isArray(v.existingSubtitles) || v.existingSubtitles.length === 0
    );
    if (missing.length === 0 || state.autoFetching) return;

    state.autoFetching = true;
    const btn = $('local-autofetch-btn');
    if (btn) {
      if (state.autoFetchBaseHtml === null) {
        state.autoFetchBaseHtml = btn.innerHTML;
      }
      btn.disabled = true;
    }

    let savedCount = 0;
    let failedCount = 0;
    const language = getActiveLanguage();

    for (let i = 0; i < missing.length; i++) {
      const video = missing[i];
      if (btn) {
        btn.textContent = `Fetching ${i + 1}/${missing.length}: ${video.title || video.fileName}…`;
      }
      try {
        const searchRes = await api('/api/subs/search', {
          method: 'POST',
          body: { videoPath: video.filePath, language },
        });
        const best = searchRes.results?.[0];
        if (!best) {
          failedCount++;
          continue;
        }
        const dlRes = await api('/api/subs/download', {
          method: 'POST',
          body: {
            videoPath: video.filePath,
            item: best,
            season: video.season,
            episode: video.episode,
            namingMode: state.config?.namingMode,
            overwriteMode: state.config?.overwriteMode,
          },
        });
        video.existingSubtitles = dlRes.existingSubtitles || video.existingSubtitles || [];
        savedCount++;
        renderLocalVideoList();
      } catch {
        failedCount++;
      }
    }

    state.autoFetching = false;
    if (btn) {
      btn.disabled = false;
      if (state.autoFetchBaseHtml !== null) {
        btn.innerHTML = state.autoFetchBaseHtml;
      }
    }
    updateLocalCountsAndAutoFetch();

    toast(
      `Auto-fetch finished: ${savedCount} saved, ${failedCount} skipped/failed`,
      savedCount > 0 ? 'success' : 'info'
    );
  }

  async function openLocalDrawer() {
    await ensureConfigLoaded();
    closeSubsDrawer();
    closePreviewModal();
    renderRecentDropdown();
    renderLocalVideoList();
    setOverlayOpen($('local-subs-drawer'), true);
  }

  // --- Settings Modal Integration (#sync-modal) ---

  async function loadSettingsIntoModal() {
    await ensureConfigLoaded();
    const cfg = state.config || {};

    populateLanguageSelect($('cfg-sub-lang'), cfg.defaultLanguage || 'en');

    const namingEl = $('cfg-sub-naming');
    if (namingEl) namingEl.value = cfg.namingMode || 'same';

    const overwriteEl = $('cfg-sub-overwrite');
    if (overwriteEl) overwriteEl.value = cfg.overwriteMode || 'suffix';

    const enabled = cfg.enabledProviders || DEFAULT_PROVIDERS;
    PROVIDER_CHECKBOX_MAP.forEach(([domId, key]) => {
      const el = $(domId);
      if (el) el.checked = enabled[key] !== false;
    });

    const keyOs = $('cfg-key-opensubtitles');
    if (keyOs) keyOs.value = cfg.apiKeys?.opensubtitles || '';

    const keySubdl = $('cfg-key-subdl');
    if (keySubdl) keySubdl.value = cfg.apiKeys?.subdl || '';
  }

  async function saveSettingsFromModal() {
    await ensureConfigLoaded();
    const prev = state.config || {};
    const prevProviders = prev.enabledProviders || DEFAULT_PROVIDERS;
    const prevKeys = prev.apiKeys || {};

    const enabledProviders = { ...prevProviders };
    PROVIDER_CHECKBOX_MAP.forEach(([domId, key]) => {
      const el = $(domId);
      if (el) enabledProviders[key] = Boolean(el.checked);
    });

    const langEl = $('cfg-sub-lang');
    const namingEl = $('cfg-sub-naming');
    const overwriteEl = $('cfg-sub-overwrite');
    const keyOs = $('cfg-key-opensubtitles');
    const keySubdl = $('cfg-key-subdl');

    const payload = {
      defaultLanguage: langEl ? langEl.value : prev.defaultLanguage || 'en',
      namingMode: namingEl ? namingEl.value : prev.namingMode || 'same',
      overwriteMode: overwriteEl ? overwriteEl.value : prev.overwriteMode || 'suffix',
      enabledProviders,
      apiKeys: {
        opensubtitles: keyOs ? keyOs.value.trim() : prevKeys.opensubtitles || '',
        subdl: keySubdl ? keySubdl.value.trim() : prevKeys.subdl || '',
      },
    };

    try {
      const data = await api('/api/subs/config', { method: 'POST', body: payload });
      state.config = data.config || { ...prev, ...payload };
      state.searchCache.clear();
      populateLanguageSelect($('subs-lang-select'), state.config.defaultLanguage || 'en');

      const subsDrawer = $('subs-drawer');
      if (subsDrawer && !subsDrawer.classList.contains('hidden') && state.target) {
        runSearch({ bypassCache: true });
      }
      return state.config;
    } catch (err) {
      toast(`Failed to save subtitle settings: ${err.message}`, 'error');
      return null;
    }
  }

  // --- Event Binding & Init ---

  function bindEvents() {
    if (state.eventsBound) return;
    state.eventsBound = true;

    document.querySelectorAll('[data-close="subs"]').forEach((el) => {
      el.addEventListener('click', closeSubsDrawer);
    });
    document.querySelectorAll('[data-close="local-subs"]').forEach((el) => {
      el.addEventListener('click', closeLocalDrawer);
    });
    document.querySelectorAll('[data-close="sub-preview"]').forEach((el) => {
      el.addEventListener('click', closePreviewModal);
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const previewModal = $('sub-preview-modal');
      if (previewModal && !previewModal.classList.contains('hidden')) {
        closePreviewModal();
        return;
      }
      const subsDrawer = $('subs-drawer');
      const localDrawer = $('local-subs-drawer');
      if (
        (subsDrawer && !subsDrawer.classList.contains('hidden')) ||
        (localDrawer && !localDrawer.classList.contains('hidden'))
      ) {
        closeAll();
      }
    });

    const openDestBtn = $('subs-open-dest-btn');
    if (openDestBtn) {
      openDestBtn.addEventListener('click', async () => {
        try {
          if (state.target?.mode === 'local' && state.target.video?.filePath) {
            await api('/api/subs/reveal', {
              method: 'POST',
              body: { filePath: state.target.video.filePath },
            });
            return;
          }
          if (!state.downloadsDir) {
            await loadConfig(true);
          }
          if (!state.downloadsDir) {
            toast('Downloads folder path is unavailable', 'error');
            return;
          }
          await api('/api/subs/reveal', {
            method: 'POST',
            body: { filePath: state.downloadsDir },
          });
        } catch (err) {
          toast(`Could not open folder: ${err.message}`, 'error');
        }
      });
    }

    const langSelect = $('subs-lang-select');
    if (langSelect) {
      langSelect.addEventListener('change', async () => {
        const defaultLanguage = langSelect.value;
        if (!state.config) state.config = {};
        state.config.defaultLanguage = defaultLanguage;
        api('/api/subs/config', { method: 'POST', body: { defaultLanguage } }).catch(() => {});
        if (state.target) {
          await runSearch();
        }
      });
    }

    const triggerSeSearch = async () => {
      if (!state.target) return;
      const sEl = $('subs-season-input');
      const eEl = $('subs-episode-input');
      const sVal = sEl && sEl.value !== '' ? Math.max(0, Number(sEl.value)) : 1;
      const eVal = eEl && eEl.value !== '' ? Math.max(0, Number(eEl.value)) : 1;
      state.target.season = Number.isFinite(sVal) ? sVal : 1;
      state.target.episode = Number.isFinite(eVal) ? eVal : 1;
      updateSubsDrawerHeader(state.currentSearch);
      await runSearch({ bypassCache: true });
    };

    const seBtn = $('subs-se-search-btn');
    if (seBtn) seBtn.addEventListener('click', triggerSeSearch);

    [$('subs-season-input'), $('subs-episode-input')].forEach((inp) => {
      if (!inp) return;
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          triggerSeSearch();
        }
      });
    });

    const filterInput = $('subs-filter-input');
    if (filterInput) {
      filterInput.addEventListener('input', (e) => {
        state.resultFilterText = e.target.value || '';
        renderSubsResults();
      });
    }

    const sortSelect = $('subs-sort-select');
    if (sortSelect) {
      sortSelect.addEventListener('change', (e) => {
        state.sortBy = e.target.value || 'score';
        renderSubsResults();
      });
    }

    const previewFetchBtn = $('sub-preview-fetch-btn');
    if (previewFetchBtn) {
      previewFetchBtn.addEventListener('click', () => {
        if (state.previewItem?.item) {
          const { item, itemKey } = state.previewItem;
          closePreviewModal();
          fetchAndSave(item, null, itemKey);
        }
      });
    }

    // Local Files drawer controls
    const pickBtn = $('local-pick-folder-btn');
    if (pickBtn) pickBtn.addEventListener('click', pickFolderAction);

    const folderInput = $('local-folder-input');
    if (folderInput) {
      folderInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          scanFolderPath(folderInput.value);
        }
      });
    }

    const recentBtn = $('local-recent-btn');
    const recentDropdown = $('local-recent-dropdown');
    if (recentBtn && recentDropdown) {
      recentBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        renderRecentDropdown();
        recentDropdown.classList.toggle('hidden');
      });
      document.addEventListener('click', (e) => {
        if (!recentDropdown.contains(e.target) && !recentBtn.contains(e.target)) {
          recentDropdown.classList.add('hidden');
        }
      });
    }

    const chkRecursive = $('local-recursive-chk');
    if (chkRecursive) {
      chkRecursive.addEventListener('change', async () => {
        const includeSubfolders = chkRecursive.checked;
        if (!state.config) state.config = {};
        state.config.includeSubfolders = includeSubfolders;
        api('/api/subs/config', { method: 'POST', body: { includeSubfolders } }).catch(() => {});
        if (state.currentFolder) {
          await scanFolderPath(state.currentFolder);
        }
      });
    }

    const refreshBtn = $('local-refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => {
        const dir = state.currentFolder || $('local-folder-input')?.value.trim();
        if (dir) {
          state.searchCache.clear();
          scanFolderPath(dir);
        }
      });
    }

    const filterTabs = $('local-filter-tabs');
    if (filterTabs) {
      filterTabs.addEventListener('click', (e) => {
        const tab = e.target.closest('[data-filter]');
        if (!tab) return;
        filterTabs.querySelectorAll('[data-filter]').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        state.videoFilter = tab.dataset.filter || 'all';
        renderLocalVideoList();
      });
    }

    const videoSearchInput = $('local-video-search');
    if (videoSearchInput) {
      videoSearchInput.addEventListener('input', (e) => {
        state.videoSearch = e.target.value || '';
        renderLocalVideoList();
      });
    }

    const autoFetchBtn = $('local-autofetch-btn');
    if (autoFetchBtn) {
      autoFetchBtn.addEventListener('click', autoFetchMissing);
    }
  }

  function init() {
    if (state.initPromise) return state.initPromise;
    state.initialized = true;
    bindEvents();
    state.initPromise = loadConfig().catch((err) => {
      console.warn('[ShowSubtitles] Failed to load subtitle config:', err.message);
    });
    return state.initPromise;
  }

  window.ShowSubtitles = {
    init,
    openForTitle,
    openForLocalVideo,
    openLocalDrawer,
    loadSettingsIntoModal,
    saveSettingsFromModal,
    closeAll,
  };
})();

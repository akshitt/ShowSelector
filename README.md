# ShowSelector — Film & Series Tracker

Lightweight, zero-dependency local Node.js movie & TV series app (`server.js` + vanilla HTML/CSS/JS) with artwork-driven dynamic theming, real ratings, critic review links, synced diary, subtitle fetching, and a Gemini-powered Frame Analyzer.

## Quick Launch
- **Desktop App Mode:** Double-click `Launch_ShowSelector.vbs` — starts the local Node server silently in the background (`--auto-shutdown`) and opens ShowSelector in a dedicated Chrome `--app` window. Closing that window automatically shuts down the server.
- **Console Mode:** Run `npm start` or `start.bat` (listens on `http://localhost:3456`, override via `PORT`).
- **Syntax Checks:** `node --check server.js; node --check lib/gemini_frames.js; node --check public/frames.js; node --check public/app.js`

## Features
- **Live Autocomplete:** Search films and series with instant poster thumbnails and keyboard navigation (`/` to focus, `↑`/`↓` + `Enter`).
- **Dynamic UI:** Extracts color palettes from artwork (or analyzed frames) and adapts typography by genre.
- **Ratings & Reviews:** Live Letterboxd community scores for films, Serializd links for series, IMDb, Rotten Tomatoes (Tomatometer + Audience), Metacritic, TVMaze, plus **The Guardian** and **RogerEbert.com** critic links.
- **Frame Analyzer (`#frames`):** Drop, browse, or paste a movie/show screenshot for a two-step Gemini analysis:
  1. Visual breakdown (color harmony wheel, palette, composition overlays `thirds`/`symmetry`/`golden`, lighting, estimated lens specs).
  2. Web-grounded narrative context (Google Search citations, story beats, characters, interactive tension & pacing curve, optional Spoiler Shield).
  - Supports optional title linking via `/api/search` and saved analysis history (max 40 entries with JPEG thumbnails).
- **Synced Diary & Letterboxd Import:** Watch statuses, star ratings, episode progress, and notes persist to `data/library.json` and sync across open tabs. Diary JSON exports only include `data/library.json` (never Gemini keys or frame analyses).
- **Subtitles:** Local folder scanning and multi-provider subtitle search/preview/download via `subfetcher/bridge.js`.

## File Map
- `server.js` (~2.2K lines) — HTTP router, external metadata/review fetchers, `/api/library*`, `/api/subs/*`, `/api/frames*`, static server.
- `lib/gemini_frames.js` (~720 lines) — Gemini API client (`gemini-helium` default, `gemini-4-neon`, `gemini-4-carbon`, `gemini-3.8-flash`), JSON extraction/sanitization, grounded citations, config & saved analysis storage.
- `public/index.html` / `public/styles.css` / `public/app.js` — Main SPA shell, dynamic theming, diary/settings modals, Chrome external link routing.
- `public/frames.js` / `public/frames.css` — Frame Analyzer UI (`window.ShowFrames`), SVG color wheel & tension curve, Spoiler Shield, Settings modal integration.
- `public/subtitles.js` / `subfetcher/bridge.js` — Subtitles drawer and provider bridge.

## Data & Config (`data/`)
- `data/library.json` — Diary items, view history, Letterboxd/Serializd/MDBList/OMDb/Guardian settings (used by Diary Export JSON).
- `data/gemini-config.json` — Saved Gemini key & selected model (`{ apiKey, model }`). Excluded from Diary JSON exports; **`GEMINI_API_KEY` env var takes precedence** if set.
- `data/frame-analyses.json` — Saved Frame Analyzer entries (`[{ id, createdAt, imdbId, title, year, type, thumbnail, visual, narrative }]`, capped at 40).
- `data/subtitles-config.json` — Subtitle provider & folder settings.

## Frame Analyzer API
- `GET /api/frames/config` → `{ hasKey, keySource, maskedKey, hasConfigFileKey, model, models }` (never returns raw key).
- `POST /api/frames/config` — body `{ apiKey?, model?, clearKey? }` → returns public config.
- `GET /api/frames` → `{ items: [...] }`.
- `POST /api/frames` — body `{ id?, imdbId?, title, year, type, thumbnail, visual, narrative }` → `{ item }`.
- `DELETE /api/frames/:id` → `{ ok, count }`.
- `POST /api/frames/analyze/visual` — body `{ imageBase64, mimeType, titleHint, yearHint, typeHint, modelOverride }` → `{ visual }` (returns `401` JSON when no key is configured).
- `POST /api/frames/analyze/narrative` — body `{ imageBase64, mimeType, titleHint, yearHint, typeHint, visualSummary, directorHint, modelOverride }` → `{ narrative }`.

## Gotchas
- **Key safety:** Never return raw `apiKey` in API responses or error messages; `lib/gemini_frames.js` redacts it and `getPublicConfig()` only exposes `maskedKey`.
- **No shortcut labels in UI:** Keep Frame Analyzer controls free of displayed keyboard shortcut text (paste works silently when `#frames-stage` is open).

## Deploy & Share (Keep Your Gemini Key Hidden)
Never put `GEMINI_API_KEY` in GitHub or frontend code. To share ShowSelector with friends using your own key:
1. Deploy this repo as a Node Web Service on **Render**, **Railway**, or **Fly.io** (start command: `npm start`).
2. Add secret Environment Variables on the host:
   - `GEMINI_API_KEY` = your Google AI Studio key
   - `HOST` = `0.0.0.0`
3. Share the hosted URL — all Gemini calls stay server-side and your key is never sent to browsers.

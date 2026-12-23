---
name: subfetcher-learnings
description: >-
  Project-specific scraping, ZIP extraction, title-resolution, and E2E testing
  gotchas for SubFetcher. Activate when modifying providers, metadata matching,
  archive extraction, or UI scripts in SubFetcher.
---

# SubFetcher Project Learnings

Operational gotchas distilled from building and debugging SubFetcher.

## 1. Provider Reachability & Scraping Quirks
- **Verified zero-API-key providers**: OpenSubtitles v3, Gestdown, Subf2m (`subf2m.co`), TVsubtitles.net, and MovieSubtitles.org. `Podnapisi` fails DNS resolution (`ENOTFOUND`) on this host—do not spend turns probing it unless network/DNS changes.
- **Subf2m HTML attribute quoting (`lib/providers/subf2m.js`)**: `subf2m.co` renders list items with single-quoted attributes (`<li class='item ...'>`). Always match both quote styles when splitting blocks (`/<li\s+class=['"]item\b[^'"]*['"][^>]*>/i`) and truncate each block at `</section>|<footer\b/i` to avoid matching footer links.

## 2. Season-Pack ZIP Matching (`lib/zip.js`)
- Season packs (especially from Subf2m) frequently use mixed separators such as `S01xE01` or `S01.E01` instead of standard `S01E01` or `1x01`.
- Keep ``new RegExp(`s0?${s}[._ x-]?e0?${e}\\b`, 'i')`` alongside standard `s01e01` and `1x01` patterns when selecting episode entries from downloaded archives.

## 3. Metadata & Folder-Name Resolution (`lib/metadata.js`, `lib/scanner.js`)
- User folders often include personal prefixes (e.g., `"Watching Bodkin"`), which can cause IMDb Suggest to match an unrelated title (`tt0365767`, *The Snatching of Bookie Bob*) if passed verbatim.
- Strip conversational/status prefixes and fall back across cleaned tokens/candidates rather than trusting a single raw-string lookup.

## 4. Frontend Modularity & Synchronous E2E Verification
- `public/app.js` is ~860 lines; read only targeted line ranges when editing, or extract new UI features into separate modules instead of rewriting it monolithically.
- Run multi-provider E2E verification scripts in parallel using `Promise.allSettled` with 4–5s `AbortController` timeouts per site so live-network checks finish synchronously (`<8s`) without background-task wakeups.

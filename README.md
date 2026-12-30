# NOIR

A dark-minimalist, local-first music discovery and audio player built with React, TypeScript (strict), and Vite.

## Setup

```bash
npm install
copy .env.example .env
```

Optionally set `VITE_JAMENDO_CLIENT_ID` in `.env` to enable Jamendo API v3.0 search. Internet Archive and Local Library work without an API key.

> **Security note:** Any `VITE_` environment variable is bundled as **public browser configuration**, not a private secret. Never commit `.env` files.

## Commands

```bash
npm run dev      # Start Vite dev server
npm test         # Run Vitest unit & integration tests
npm run build    # Type-check (tsc -b) and build production bundle
npm run preview  # Preview production dist/ bundle
npm audit        # Check dependency vulnerabilities
```

## Architecture

```text
src/
├── types/          # Shared strict TypeScript models (track, source, library)
├── utils/          # audioFormat (honest lossless detection), format, env, http
├── storage/        # db.ts — versioned IndexedDB ("NOIR" v1)
├── sources/        # localAdapter, jamendoAdapter, internetArchiveAdapter, SourceManager
├── audio/          # PlaybackEngine — single shared HTMLAudioElement + Media Session
├── state/          # useNoirStore — useSyncExternalStore connecting DB, sources, and audio
├── styles/         # tokens.css (design palette & scales) and noir.css
├── components/
│   ├── common/     # Button, IconButton, Input, Modal, Dropdown, Empty/Loading/Error states, ErrorBoundary
│   ├── layout/     # AppLayout, Sidebar, MobileNav, TopBar, MainContent, BottomPlayerBar
│   ├── player/     # TrackInfo, PlayerControls, ProgressBar, VolumeControl, QueuePanel
│   ├── tracks/     # TrackArtwork, TrackContextMenu, TrackRow, TrackList, TrackGrid
│   └── views/      # HomeView, DiscoverView, LibraryView, FavoritesView, PlaylistsView, SettingsView
├── App.tsx         # Integrated application shell
└── main.tsx        # Entry point importing tokens.css then noir.css
```

## Audio Quality & Licensing Integrity

- Only verified lossless containers/codecs (`FLAC`, `ALAC`, `WAV`, `AIFF`) are labeled `Lossless`.
- `MP3`, `AAC`, `OGG Vorbis`, `Opus`, and `WMA` are always labeled `Lossy`.
- Unknown or ambiguous formats (e.g., bare `.m4a` without codec proof) are labeled `Unverified`.
- Sample rate, bit depth, and bitrate are displayed **only** when genuinely reported by file headers or provider metadata.
- Download actions are enabled **only** when both source and item licence metadata explicitly permit downloads.
- Jamendo API v3.0 streams are served as lossy MP3 and excluded when **Lossless only** is active.
- Internet Archive items with unspecified rights are treated conservatively as non-downloadable.
- Browser `HTMLAudioElement` playback is not guaranteed bit-perfect or exclusive DAC output; codec support varies by browser.

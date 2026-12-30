import { useSyncExternalStore } from 'react';
import { PlaybackEngine } from '../audio/PlaybackEngine';
import { NoirDatabase, noirDb } from '../storage/db';
import {
  LocalSourceAdapter,
  type LocalImportResult,
  type LocalTrackAccessState,
} from '../sources/localAdapter';
import { SourceManager, createDefaultSourceManager } from '../sources/SourceManager';
import type {
  AppView,
  HistoryEntry,
  PlaybackState,
  Playlist,
  RepeatMode,
} from '../types/library';
import type { SearchSortBy, SourceError, SourceStatus } from '../types/source';
import type { SourceId, Track } from '../types/track';
import { isSourceError } from '../utils/http';

export type InitStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface NoirSettingsState {
  losslessOnly: boolean;
  sortBy: SearchSortBy;
  volume: number;
  playbackRate: number;
  repeat: RepeatMode;
  shuffle: boolean;
}

export interface LibraryImportSummary {
  status: 'idle' | 'importing' | 'done' | 'error';
  imported: number;
  skipped: number;
  failed: number;
  errors: SourceError[];
}

export interface NoirStoreState {
  initStatus: InitStatus;
  activeView: AppView;
  // Library
  libraryTracks: Track[];
  libraryLoading: boolean;
  libraryImport: LibraryImportSummary;
  /** Access state for local tracks, keyed by track id. */
  localTrackAccess: Record<string, LocalTrackAccessState>;
  // Discovery / Search
  searchQuery: string;
  searchResults: Track[];
  searchLoading: boolean;
  searchPage: number;
  searchHasMore: boolean;
  searchTotal: number;
  activeSources: SourceId[];
  losslessOnly: boolean;
  sortBy: SearchSortBy;
  discoveryErrors: SourceError[];
  discoveryWarnings: string[];
  // Playlists, Favorites, History
  playlists: Playlist[];
  selectedPlaylistId: string | null;
  favorites: string[];
  history: HistoryEntry[];
  // Sources
  sourceStatuses: Partial<Record<SourceId, SourceStatus>>;
  // Playback (single source of truth from PlaybackEngine)
  playback: PlaybackState;
  // Storage errors kept separate from playback & discovery errors
  storageError: string | null;
}

export interface NoirStoreOptions {
  db?: NoirDatabase;
  sourceManager?: SourceManager;
  playbackEngine?: PlaybackEngine;
  localAdapter?: LocalSourceAdapter;
}

export type StoreListener = () => void;

const DEFAULT_ACTIVE_SOURCES: SourceId[] = ['local', 'jamendo', 'archive'];
const VALID_SORT_BY = new Set<SearchSortBy>(['relevance', 'title', 'artist', 'duration', 'source', 'quality']);
const VALID_REPEAT = new Set<RepeatMode>(['off', 'all', 'one']);
const HISTORY_DEDUPE_WINDOW_MS = 10_000;

function isValidVolume(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

function isValidPlaybackRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0.25 && value <= 4;
}

function formatErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (isSourceError(error)) return error.message;
  return fallback;
}

export class NoirStore {
  readonly db: NoirDatabase;
  readonly sourceManager: SourceManager;
  readonly playbackEngine: PlaybackEngine;
  readonly localAdapter: LocalSourceAdapter | undefined;

  private readonly listeners = new Set<StoreListener>();
  private snapshot: NoirStoreState;
  private initPromise: Promise<void> | null = null;
  private playbackUnsubscribe: (() => void) | null = null;
  private searchRequestSeq = 0;
  private lastRecordedTrackId: string | null = null;
  private lastRecordedAt = 0;
  private disposed = false;
  private importSeq = 0;

  constructor(options: NoirStoreOptions = {}) {
    this.db = options.db ?? noirDb;
    this.sourceManager = options.sourceManager ?? createDefaultSourceManager({ local: { db: this.db } });

    const registeredLocal = this.sourceManager.getSource('local');
    this.localAdapter =
      options.localAdapter ??
      (registeredLocal instanceof LocalSourceAdapter ? registeredLocal : undefined);

    this.playbackEngine =
      options.playbackEngine ??
      new PlaybackEngine({
        localAdapter: this.localAdapter,
        onTrackPlayed: (track) => {
          void this.recordPlaybackHistory(track);
        },
      });

    this.snapshot = {
      initStatus: 'idle',
      activeView: 'discover',
      libraryTracks: [],
      libraryLoading: false,
      libraryImport: { status: 'idle', imported: 0, skipped: 0, failed: 0, errors: [] },
      localTrackAccess: {},
      searchQuery: '',
      searchResults: [],
      searchLoading: false,
      searchPage: 1,
      searchHasMore: false,
      searchTotal: 0,
      activeSources: [...DEFAULT_ACTIVE_SOURCES],
      losslessOnly: false,
      sortBy: 'relevance',
      discoveryErrors: [],
      discoveryWarnings: [],
      playlists: [],
      selectedPlaylistId: null,
      favorites: [],
      history: [],
      sourceStatuses: this.sourceManager.getAllStatuses(),
      playback: this.playbackEngine.getPlaybackState(),
      storageError: null,
    };
  }

  // --- useSyncExternalStore contract ---

  subscribe = (listener: StoreListener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): NoirStoreState => {
    return this.snapshot;
  };

  private setState(patch: Partial<NoirStoreState>): void {
    this.snapshot = {
      ...this.snapshot,
      ...patch,
    };
    for (const listener of this.listeners) {
      listener();
    }
  }

  // --- Initialization & Lifecycle ---

  private attachPlaybackSubscription(): void {
    if (this.playbackUnsubscribe) return;
    this.playbackUnsubscribe = this.playbackEngine.subscribe((playback) => {
      this.setState({ playback });
    });
  }

  async init(): Promise<void> {
    if (this.disposed) return;
    if (this.snapshot.initStatus === 'ready') return;
    if (this.initPromise) return this.initPromise;

    this.setState({ initStatus: 'loading', storageError: null });
    this.attachPlaybackSubscription();

    const run = (async () => {
      try {
        const [library, settings] = await Promise.all([
          this.db.getLibrarySnapshot(),
          this.db.getAllSettings(),
        ]);

        // Restore only safe, validated serializable settings (never triggers autoplay).
        if (isValidVolume(settings.volume)) {
          this.playbackEngine.setVolume(settings.volume);
        }
        if (isValidPlaybackRate(settings.playbackRate)) {
          this.playbackEngine.setPlaybackRate(settings.playbackRate);
        }
        if (typeof settings.repeat === 'string' && VALID_REPEAT.has(settings.repeat as RepeatMode)) {
          this.playbackEngine.setRepeatMode(settings.repeat as RepeatMode);
        }
        if (typeof settings.shuffle === 'boolean') {
          this.playbackEngine.setShuffle(settings.shuffle);
        }

        const losslessOnly = typeof settings.losslessOnly === 'boolean' ? settings.losslessOnly : false;
        const sortBy: SearchSortBy =
          typeof settings.sortBy === 'string' && VALID_SORT_BY.has(settings.sortBy as SearchSortBy)
            ? (settings.sortBy as SearchSortBy)
            : 'relevance';

        const localTrackAccess = await this.checkLocalTrackAccess(library.tracks);
        this.setState({
          initStatus: 'ready',
          libraryTracks: library.tracks,
          localTrackAccess,
          playlists: library.playlists,
          favorites: library.favorites,
          history: library.history,
          losslessOnly,
          sortBy,
          sourceStatuses: this.sourceManager.getAllStatuses(),
          playback: this.playbackEngine.getPlaybackState(),
          storageError: null,
        });
      } catch (err) {
        this.setState({
          initStatus: 'error',
          storageError: formatErrorMessage(err, 'Failed to initialize local library storage.'),
        });
      } finally {
        this.initPromise = null;
      }
    })();

    this.initPromise = run;
    return run;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.searchRequestSeq += 1;
    this.sourceManager.cancelActiveRequests();
    if (this.playbackUnsubscribe) {
      this.playbackUnsubscribe();
      this.playbackUnsubscribe = null;
    }
    this.listeners.clear();
  }

  // --- Navigation ---

  setActiveView = (view: AppView): void => {
    if (this.snapshot.activeView === view) return;
    this.setState({ activeView: view });
  };

  setSelectedPlaylist = (playlistId: string | null): void => {
    if (this.snapshot.selectedPlaylistId === playlistId) return;
    this.setState({ selectedPlaylistId: playlistId });
  };

  // --- Library Actions ---

  private isLocalTrack = (track: Track): boolean => track.sourceId === 'local' && Boolean(track.localFileId);

  private async checkLocalTrackAccess(tracks: Track[]): Promise<Record<string, LocalTrackAccessState>> {
    const access: Record<string, LocalTrackAccessState> = {};
    if (!this.localAdapter) return access;
    const localTracks = tracks.filter(this.isLocalTrack);
    await Promise.all(
      localTracks.map(async (track) => {
        try {
          access[track.id] = await this.localAdapter!.getTrackAccess(track);
        } catch {
          access[track.id] = 'missing';
        }
      }),
    );
    return access;
  }

  refreshLibrary = async (): Promise<void> => {
    this.setState({ libraryLoading: true, storageError: null });
    try {
      const tracks = await this.db.getAllTracks();
      const localTrackAccess = await this.checkLocalTrackAccess(tracks);
      this.setState({ libraryTracks: tracks, localTrackAccess, libraryLoading: false });
    } catch (err) {
      this.setState({
        libraryLoading: false,
        storageError: formatErrorMessage(err, 'Failed to refresh library.'),
      });
    }
  };

  private async finishLocalImport(result: LocalImportResult): Promise<LocalImportResult> {
    const tracks = await this.db.getAllTracks();
    const localTrackAccess = await this.checkLocalTrackAccess(tracks);
    this.setState({
      libraryTracks: tracks,
      localTrackAccess,
      libraryLoading: false,
      libraryImport: {
        status: result.errors.length > 0 ? 'error' : 'done',
        imported: result.tracks.length,
        skipped: result.skipped,
        failed: result.errors.length,
        errors: result.errors,
      },
      sourceStatuses: this.sourceManager.getAllStatuses(),
      storageError: null,
    });
    return result;
  }

  private async runLocalImport(
    run: (adapter: LocalSourceAdapter) => Promise<LocalImportResult>,
    fallbackMessage: string,
  ): Promise<LocalImportResult | null> {
    if (!this.localAdapter) {
      const error: SourceError = {
        sourceId: 'local',
        code: 'unavailable',
        message: 'Local file adapter is unavailable.',
        retryable: false,
      };
      this.setState({
        storageError: error.message,
        libraryImport: { status: 'error', imported: 0, skipped: 0, failed: 1, errors: [error] },
      });
      return { tracks: [], errors: [error], skipped: 0, skippedFiles: [] };
    }

    const seq = ++this.importSeq;
    this.setState({
      libraryLoading: true,
      storageError: null,
      libraryImport: { status: 'importing', imported: 0, skipped: 0, failed: 0, errors: [] },
    });
    try {
      const result = await run(this.localAdapter);
      if (seq !== this.importSeq || this.disposed) return result;
      return await this.finishLocalImport(result);
    } catch (err) {
      if (seq !== this.importSeq || this.disposed) return null;
      const message = formatErrorMessage(err, fallbackMessage);
      if (isSourceError(err) && err.code === 'aborted') {
        this.setState({
          libraryLoading: false,
          libraryImport: { status: 'idle', imported: 0, skipped: 0, failed: 0, errors: [] },
        });
        return null;
      }
      const error: SourceError = isSourceError(err)
        ? err
        : { sourceId: 'local', code: 'unknown', message, retryable: false };
      this.setState({
        libraryLoading: false,
        storageError: message,
        libraryImport: { status: 'error', imported: 0, skipped: 0, failed: 1, errors: [error] },
      });
      return null;
    }
  }

  importLocalFiles = async (files: Iterable<File>): Promise<LocalImportResult> => {
    const result = await this.runLocalImport(
      (adapter) => adapter.importFiles(files),
      'Failed to import local audio files.',
    );
    return result ?? { tracks: [], errors: [], skipped: 0, skippedFiles: [] };
  };

  pickLocalFiles = async (): Promise<LocalImportResult | null> => {
    return this.runLocalImport(
      (adapter) => adapter.pickFiles(),
      'Failed to import local audio files.',
    );
  };

  pickLocalDirectory = async (): Promise<LocalImportResult | null> => {
    return this.runLocalImport(
      (adapter) => adapter.pickDirectory(),
      'Failed to import local audio folder.',
    );
  };

  restoreLocalTrackAccess = async (trackId: string): Promise<LocalTrackAccessState> => {
    const track = this.snapshot.libraryTracks.find((item) => item.id === trackId);
    if (!track || !this.localAdapter || !this.isLocalTrack(track)) return 'missing';
    try {
      const state = await this.localAdapter.restoreTrackAccess(track);
      this.setState({
        localTrackAccess: { ...this.snapshot.localTrackAccess, [trackId]: state },
        storageError: null,
      });
      return state;
    } catch (err) {
      this.setState({
        localTrackAccess: { ...this.snapshot.localTrackAccess, [trackId]: 'missing' },
        storageError: formatErrorMessage(err, 'Failed to restore file access.'),
      });
      return 'missing';
    }
  };

  removeLibraryTrack = async (trackId: string): Promise<boolean> => {
    try {
      const existing = this.snapshot.libraryTracks.find((track) => track.id === trackId);
      const removed = await this.db.deleteTrack(trackId);
      if (removed) {
        if (existing?.localFileId) {
          this.localAdapter?.forgetTrack(existing.localFileId);
        }
        const snapshot = await this.db.getLibrarySnapshot();
        const localTrackAccess = { ...this.snapshot.localTrackAccess };
        delete localTrackAccess[trackId];
        this.setState({
          libraryTracks: snapshot.tracks,
          localTrackAccess,
          favorites: snapshot.favorites,
          playlists: snapshot.playlists,
          storageError: null,
        });
      }
      return removed;
    } catch (err) {
      this.setState({ storageError: formatErrorMessage(err, 'Failed to remove track.') });
      throw err;
    }
  };

  searchLocalLibrary = async (query: string): Promise<Track[]> => {
    try {
      return await this.db.searchTracks(query, 'local');
    } catch (err) {
      this.setState({ storageError: formatErrorMessage(err, 'Failed to search local library.') });
      throw err;
    }
  };

  // --- Discovery & Search Actions ---

  setSearchQuery = (query: string): void => {
    if (this.snapshot.searchQuery === query) return;
    this.setState({ searchQuery: query });
  };

  setActiveSources = (sources: SourceId[]): void => {
    const unique = Array.from(new Set(sources));
    this.setState({ activeSources: unique });
  };

  toggleSourceEnabled = (sourceId: SourceId): void => {
    try {
      if (this.sourceManager.isSourceEnabled(sourceId)) {
        this.sourceManager.disableSource(sourceId);
      } else {
        this.sourceManager.enableSource(sourceId);
      }
      this.setState({ sourceStatuses: this.sourceManager.getAllStatuses() });
    } catch (err) {
      this.setState({ storageError: formatErrorMessage(err, `Failed to toggle source "${sourceId}".`) });
    }
  };

  clearSearchResults = (): void => {
    this.searchRequestSeq += 1;
    this.sourceManager.cancelActiveRequests();
    this.setState({
      searchQuery: '',
      searchResults: [],
      searchLoading: false,
      searchPage: 1,
      searchHasMore: false,
      searchTotal: 0,
      discoveryErrors: [],
      discoveryWarnings: [],
    });
  };

  search = async (query?: string, options: { page?: number; sources?: SourceId[] } = {}): Promise<void> => {
    const term = (query ?? this.snapshot.searchQuery).trim();
    const page = Math.max(1, options.page ?? 1);
    const sources = options.sources ?? this.snapshot.activeSources;
    const seq = ++this.searchRequestSeq;

    this.setState({
      searchQuery: query ?? this.snapshot.searchQuery,
      searchLoading: true,
      discoveryErrors: [],
      discoveryWarnings: [],
      ...(page === 1 ? { searchResults: [] } : {}),
    });

    try {
      const result = await this.sourceManager.search(term, {
        sources,
        page,
        losslessOnly: this.snapshot.losslessOnly,
        sortBy: this.snapshot.sortBy,
        cancelPrevious: true,
      });

      if (seq !== this.searchRequestSeq || this.disposed) return;

      const combinedResults =
        page === 1 ? result.tracks : [...this.snapshot.searchResults, ...result.tracks];

      this.setState({
        searchResults: combinedResults,
        searchLoading: false,
        searchPage: page,
        searchHasMore: result.hasMore,
        searchTotal: result.total,
        discoveryErrors: result.errors,
        discoveryWarnings: result.warnings ?? [],
        sourceStatuses: result.statuses ?? this.sourceManager.getAllStatuses(),
      });
    } catch (err) {
      if (seq !== this.searchRequestSeq || this.disposed) return;
      if (isSourceError(err) && err.code === 'aborted') {
        return;
      }
      const sourceError: SourceError = isSourceError(err)
        ? err
        : {
            sourceId: 'local',
            code: 'unknown',
            message: formatErrorMessage(err, 'Search failed.'),
            retryable: false,
          };
      this.setState({
        searchLoading: false,
        discoveryErrors: [sourceError],
      });
    }
  };

  discover = async (options: { page?: number; sources?: SourceId[] } = {}): Promise<void> => {
    const page = Math.max(1, options.page ?? 1);
    const sources = options.sources ?? this.snapshot.activeSources;
    const seq = ++this.searchRequestSeq;

    this.setState({
      searchLoading: true,
      discoveryErrors: [],
      discoveryWarnings: [],
    });

    try {
      const result = await this.sourceManager.discover({
        sources,
        page,
        losslessOnly: this.snapshot.losslessOnly,
        sortBy: this.snapshot.sortBy,
        cancelPrevious: true,
      });

      if (seq !== this.searchRequestSeq || this.disposed) return;

      this.setState({
        searchResults: page === 1 ? result.tracks : [...this.snapshot.searchResults, ...result.tracks],
        searchLoading: false,
        searchPage: page,
        searchHasMore: result.hasMore,
        searchTotal: result.total,
        discoveryErrors: result.errors,
        discoveryWarnings: result.warnings ?? [],
        sourceStatuses: result.statuses ?? this.sourceManager.getAllStatuses(),
      });
    } catch (err) {
      if (seq !== this.searchRequestSeq || this.disposed) return;
      if (isSourceError(err) && err.code === 'aborted') return;
      const sourceError: SourceError = isSourceError(err)
        ? err
        : {
            sourceId: 'local',
            code: 'unknown',
            message: formatErrorMessage(err, 'Discovery failed.'),
            retryable: false,
          };
      this.setState({
        searchLoading: false,
        discoveryErrors: [sourceError],
      });
    }
  };

  cancelSearch = (): void => {
    this.searchRequestSeq += 1;
    this.sourceManager.cancelActiveRequests();
    if (this.snapshot.searchLoading) {
      this.setState({ searchLoading: false });
    }
  };

  // --- Playback Actions (delegated directly to PlaybackEngine) ---

  playTrack = async (track: Track, queue?: Track[]): Promise<void> => {
    this.attachPlaybackSubscription();
    if (queue && queue.length > 0) {
      const idx = Math.max(0, queue.findIndex((t) => t.id === track.id));
      await this.playbackEngine.setQueue(queue, idx, true);
    } else {
      await this.playbackEngine.loadTrack(track, { autoplay: true });
    }
  };

  pause = (): void => {
    this.playbackEngine.pause();
  };

  resume = async (): Promise<void> => {
    await this.playbackEngine.play();
  };

  togglePlayPause = async (): Promise<void> => {
    await this.playbackEngine.togglePlayPause();
  };

  seek = (positionSec: number): void => {
    this.playbackEngine.seek(positionSec);
  };

  setVolume = async (volume: number): Promise<void> => {
    if (!isValidVolume(volume)) {
      throw new RangeError('Volume must be a number between 0 and 1.');
    }
    this.playbackEngine.setVolume(volume);
    await this.persistSetting('volume', volume);
  };

  toggleMute = (): void => {
    this.playbackEngine.toggleMute();
  };

  setPlaybackRate = async (rate: number): Promise<void> => {
    if (!isValidPlaybackRate(rate)) {
      throw new RangeError('Playback rate must be between 0.25 and 4.');
    }
    this.playbackEngine.setPlaybackRate(rate);
    await this.persistSetting('playbackRate', rate);
  };

  playNext = async (): Promise<void> => {
    await this.playbackEngine.playNext();
  };

  playPrevious = async (): Promise<void> => {
    await this.playbackEngine.playPrevious();
  };

  setQueue = async (tracks: Track[], startIndex = 0, autoplay = false): Promise<void> => {
    await this.playbackEngine.setQueue(tracks, startIndex, autoplay);
  };

  addToQueue = (track: Track): void => {
    this.playbackEngine.addToQueue(track);
  };

  addNext = (track: Track): void => {
    this.playbackEngine.addNext(track);
  };

  removeFromQueue = (trackId: string): void => {
    this.playbackEngine.removeFromQueue(trackId);
  };

  clearQueue = (): void => {
    this.playbackEngine.clearQueue();
  };

  setRepeatMode = async (mode: RepeatMode): Promise<void> => {
    if (!VALID_REPEAT.has(mode)) return;
    this.playbackEngine.setRepeatMode(mode);
    await this.persistSetting('repeat', mode);
  };

  setShuffle = async (enabled: boolean): Promise<void> => {
    this.playbackEngine.setShuffle(enabled);
    await this.persistSetting('shuffle', enabled);
  };

  // --- Favorites & Playlists ---

  toggleFavorite = async (trackId: string): Promise<boolean> => {
    const exists = this.snapshot.favorites.includes(trackId);
    try {
      if (exists) {
        await this.db.removeFavorite(trackId);
        this.setState({
          favorites: this.snapshot.favorites.filter((id) => id !== trackId),
          storageError: null,
        });
        return false;
      }
      await this.db.addFavorite(trackId);
      this.setState({
        favorites: [trackId, ...this.snapshot.favorites],
        storageError: null,
      });
      return true;
    } catch (err) {
      this.setState({ storageError: formatErrorMessage(err, 'Failed to update favourites.') });
      throw err;
    }
  };

  createPlaylist = async (name: string, description?: string, trackIds?: string[]): Promise<Playlist> => {
    try {
      const created = await this.db.createPlaylist({ name, description, trackIds });
      this.setState({
        playlists: [created, ...this.snapshot.playlists],
        selectedPlaylistId: created.id,
        storageError: null,
      });
      return created;
    } catch (err) {
      this.setState({ storageError: formatErrorMessage(err, 'Failed to create playlist.') });
      throw err;
    }
  };

  renamePlaylist = async (playlistId: string, name: string, description?: string): Promise<Playlist> => {
    try {
      const updated = await this.db.updatePlaylist(playlistId, { name, description });
      this.setState({
        playlists: this.snapshot.playlists.map((p) => (p.id === playlistId ? updated : p)),
        storageError: null,
      });
      return updated;
    } catch (err) {
      this.setState({ storageError: formatErrorMessage(err, 'Failed to update playlist.') });
      throw err;
    }
  };

  deletePlaylist = async (playlistId: string): Promise<boolean> => {
    try {
      const deleted = await this.db.deletePlaylist(playlistId);
      if (deleted) {
        this.setState({
          playlists: this.snapshot.playlists.filter((p) => p.id !== playlistId),
          selectedPlaylistId:
            this.snapshot.selectedPlaylistId === playlistId ? null : this.snapshot.selectedPlaylistId,
          storageError: null,
        });
      }
      return deleted;
    } catch (err) {
      this.setState({ storageError: formatErrorMessage(err, 'Failed to delete playlist.') });
      throw err;
    }
  };

  addTrackToPlaylist = async (playlistId: string, track: Track): Promise<Playlist> => {
    try {
      // Save track metadata so playlist references remain resolvable after reload.
      await this.db.upsertTrack(track);
      const updated = await this.db.addTrackToPlaylist(playlistId, track.id);
      const libraryTracks = await this.db.getAllTracks();
      this.setState({
        libraryTracks,
        playlists: this.snapshot.playlists.map((p) => (p.id === playlistId ? updated : p)),
        storageError: null,
      });
      return updated;
    } catch (err) {
      this.setState({ storageError: formatErrorMessage(err, 'Failed to add track to playlist.') });
      throw err;
    }
  };

  removeTrackFromPlaylist = async (playlistId: string, trackId: string): Promise<Playlist> => {
    try {
      const updated = await this.db.removeTrackFromPlaylist(playlistId, trackId);
      this.setState({
        playlists: this.snapshot.playlists.map((p) => (p.id === playlistId ? updated : p)),
        storageError: null,
      });
      return updated;
    } catch (err) {
      this.setState({ storageError: formatErrorMessage(err, 'Failed to remove track from playlist.') });
      throw err;
    }
  };

  reorderPlaylistTracks = async (playlistId: string, orderedTrackIds: string[]): Promise<Playlist> => {
    try {
      const updated = await this.db.reorderPlaylistTracks(playlistId, orderedTrackIds);
      this.setState({
        playlists: this.snapshot.playlists.map((p) => (p.id === playlistId ? updated : p)),
        storageError: null,
      });
      return updated;
    } catch (err) {
      this.setState({ storageError: formatErrorMessage(err, 'Failed to reorder playlist.') });
      throw err;
    }
  };

  // --- History ---

  recordPlaybackHistory = async (track: Track, now = Date.now()): Promise<void> => {
    // Deduplicate rapid repeated notifications for the same track.
    if (
      this.lastRecordedTrackId === track.id &&
      now - this.lastRecordedAt < HISTORY_DEDUPE_WINDOW_MS
    ) {
      return;
    }
    this.lastRecordedTrackId = track.id;
    this.lastRecordedAt = now;

    try {
      const entry = await this.db.recordHistory(track, now);
      this.setState({
        history: [entry, ...this.snapshot.history].slice(0, 50),
        storageError: null,
      });
    } catch (err) {
      this.setState({ storageError: formatErrorMessage(err, 'Failed to record listening history.') });
    }
  };

  clearHistory = async (): Promise<void> => {
    try {
      await this.db.clearStores(['history']);
      this.lastRecordedTrackId = null;
      this.lastRecordedAt = 0;
      this.setState({ history: [], storageError: null });
    } catch (err) {
      this.setState({ storageError: formatErrorMessage(err, 'Failed to clear listening history.') });
      throw err;
    }
  };

  // --- Settings ---

  private async persistSetting<T>(key: keyof NoirSettingsState, value: T): Promise<void> {
    try {
      await this.db.saveSetting(key, value);
      if (this.snapshot.storageError) {
        this.setState({ storageError: null });
      }
    } catch (err) {
      this.setState({ storageError: formatErrorMessage(err, `Failed to save setting "${key}".`) });
      throw err;
    }
  }

  setLosslessOnly = async (enabled: boolean): Promise<void> => {
    await this.persistSetting('losslessOnly', enabled);
    this.setState({ losslessOnly: enabled });
  };

  setSortBy = async (sortBy: SearchSortBy): Promise<void> => {
    if (!VALID_SORT_BY.has(sortBy)) return;
    await this.persistSetting('sortBy', sortBy);
    this.setState({ sortBy });
  };

  clearStorageError = (): void => {
    if (this.snapshot.storageError !== null) {
      this.setState({ storageError: null });
    }
  };

  reportStorageError = (message: string): void => {
    const trimmed = message.trim();
    if (!trimmed || this.snapshot.storageError === trimmed) return;
    this.setState({ storageError: trimmed });
  };
}

export function createNoirStore(options?: NoirStoreOptions): NoirStore {
  return new NoirStore(options);
}

/** Shared application singleton store (never disposed when individual components unmount). */
export const noirStore = new NoirStore();

export function useNoirStore(store: NoirStore = noirStore): {
  state: NoirStoreState;
  store: NoirStore;
} {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return { state, store };
}

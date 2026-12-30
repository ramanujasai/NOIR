import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { PlaybackEngine } from '../src/audio/PlaybackEngine';
import { LocalSourceAdapter } from '../src/sources/localAdapter';
import { SourceManager } from '../src/sources/SourceManager';
import { NoirDatabase } from '../src/storage/db';
import { NoirStore } from '../src/state/useNoirStore';
import type { MusicSourceAdapter, SearchQuery, SearchResult } from '../src/types/source';
import type { Track } from '../src/types/track';
import { detectAudioQuality } from '../src/utils/audioFormat';
import { createSourceError } from '../src/utils/http';

function makeTrack(id: string, overrides: Partial<Track> = {}): Track {
  return {
    id,
    sourceId: 'archive',
    externalId: id,
    title: `Track ${id}`,
    artist: 'Noir Artist',
    album: 'Noir Album',
    durationSec: 180,
    streamUrl: `https://audio.example/${id}.flac`,
    quality: detectAudioQuality({ fileName: `${id}.flac` }),
    license: {
      name: 'CC BY 4.0',
      provider: 'archive',
      allowDownload: true,
      isVerified: true,
    },
    ...overrides,
  };
}

class StubAudio {
  src = '';
  preload = 'none';
  volume = 1;
  muted = false;
  paused = true;
  currentTime = 0;
  duration = 180;
  playbackRate = 1;
  error: MediaError | null = null;
  buffered = { length: 0, start: () => 0, end: () => 0 };
  private listeners = new Map<string, Set<EventListener>>();

  play = vi.fn(async () => {
    this.paused = false;
    this.dispatch('playing');
  });
  pause = vi.fn(() => {
    this.paused = true;
    this.dispatch('pause');
  });
  load = vi.fn();
  removeAttribute = vi.fn((name: string) => {
    if (name === 'src') this.src = '';
  });
  addEventListener(e: string, cb: EventListener) {
    let set = this.listeners.get(e);
    if (!set) {
      set = new Set();
      this.listeners.set(e, set);
    }
    set.add(cb);
  }
  removeEventListener(e: string, cb: EventListener) {
    this.listeners.get(e)?.delete(cb);
  }
  dispatch(e: string) {
    for (const cb of this.listeners.get(e) ?? []) cb(new Event(e));
  }
}

describe('NoirStore', () => {
  let db: NoirDatabase;
  let audio: StubAudio;
  let engine: PlaybackEngine;
  let sourceManager: SourceManager;
  let localAdapter: LocalSourceAdapter;
  let store: NoirStore;

  beforeEach(() => {
    db = new NoirDatabase({ name: 'NOIR_STORE_TEST', indexedDB: new IDBFactory() });
    audio = new StubAudio();
    localAdapter = new LocalSourceAdapter({
      db,
      createObjectUrl: () => 'blob:noir-store/1',
      revokeObjectUrl: vi.fn(),
    });
    sourceManager = new SourceManager();
    sourceManager.registerSource(localAdapter);

    engine = new PlaybackEngine({
      audioElement: audio as unknown as HTMLAudioElement,
      localAdapter,
      onTrackPlayed: (track) => {
        void store.recordPlaybackHistory(track);
      },
    });

    store = new NoirStore({ db, sourceManager, playbackEngine: engine, localAdapter });
  });

  afterEach(async () => {
    store.dispose();
    engine.dispose();
    localAdapter.dispose();
    await db.close();
    vi.restoreAllMocks();
  });

  it('has valid initial state and referentially stable getSnapshot()', () => {
    const s1 = store.getSnapshot();
    const s2 = store.getSnapshot();
    expect(s1).toBe(s2);
    expect(s1.initStatus).toBe('idle');
    expect(s1.libraryTracks).toEqual([]);
    expect(s1.playback.status).toBe('idle');
  });

  it('notifies subscribers and cleans up on unsubscribe', () => {
    const listener = vi.fn();
    const unsub = store.subscribe(listener);
    store.setActiveView('library');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().activeView).toBe('library');

    unsub();
    store.setActiveView('settings');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('initializes from IndexedDB and restores safe settings without autoplaying', async () => {
    await db.addTrack(makeTrack('lib-1'));
    await db.addFavorite('lib-1');
    await db.saveSetting('volume', 0.4);
    await db.saveSetting('repeat', 'all');
    await db.saveSetting('shuffle', true);
    await db.saveSetting('losslessOnly', true);
    await db.saveSetting('sortBy', 'quality');

    await store.init();
    const snap = store.getSnapshot();
    expect(snap.initStatus).toBe('ready');
    expect(snap.libraryTracks.map((t) => t.id)).toEqual(['lib-1']);
    expect(snap.favorites).toEqual(['lib-1']);
    expect(snap.playback.volume).toBe(0.4);
    expect(snap.playback.repeat).toBe('all');
    expect(snap.playback.shuffle).toBe(true);
    expect(snap.playback.status).toBe('idle');
    expect(snap.losslessOnly).toBe(true);
    expect(snap.sortBy).toBe('quality');
    expect(audio.play).not.toHaveBeenCalled();
  });

  it('handles init failure without getting stuck in loading and allows retry', async () => {
    const spy = vi.spyOn(db, 'getLibrarySnapshot').mockRejectedValueOnce(new Error('DB locked'));
    await store.init();
    expect(store.getSnapshot().initStatus).toBe('error');
    expect(store.getSnapshot().storageError).toContain('DB locked');

    spy.mockRestore();
    await store.init();
    expect(store.getSnapshot().initStatus).toBe('ready');
    expect(store.getSnapshot().storageError).toBeNull();
  });

  it('deduplicates concurrent and Strict-Mode repeated init() calls', async () => {
    const spy = vi.spyOn(db, 'getLibrarySnapshot');
    await Promise.all([store.init(), store.init(), store.init()]);
    await store.init();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().initStatus).toBe('ready');
  });

  it('delegates playback actions to PlaybackEngine and synchronizes state', async () => {
    await store.init();
    const t1 = makeTrack('p1');
    const t2 = makeTrack('p2');

    await store.playTrack(t1, [t1, t2]);
    expect(store.getSnapshot().playback.status).toBe('playing');
    expect(store.getSnapshot().playback.currentTrack?.id).toBe('p1');

    store.pause();
    expect(store.getSnapshot().playback.status).toBe('paused');

    store.seek(30);
    expect(store.getSnapshot().playback.currentTime).toBe(30);

    await store.setVolume(0.5);
    expect(store.getSnapshot().playback.volume).toBe(0.5);
    expect(await db.getSetting('volume')).toBe(0.5);

    await store.setPlaybackRate(1.25);
    expect(store.getSnapshot().playback.playbackRate).toBe(1.25);

    await store.playNext();
    expect(store.getSnapshot().playback.currentTrack?.id).toBe('p2');
  });

  it('imports local files including partial failures and supports removal', async () => {
    await store.init();
    const good = new File([new Uint8Array(64)], 'Good.mp3', { type: 'audio/mpeg' });
    const bad = new File(['text'], 'Bad.txt', { type: 'text/plain' });

    const result = await store.importLocalFiles([good, bad]);
    expect(result.tracks).toHaveLength(1);
    expect(result.errors).toHaveLength(1);
    expect(store.getSnapshot().libraryTracks).toHaveLength(1);

    const id = result.tracks[0]!.id;
    await store.removeLibraryTrack(id);
    expect(store.getSnapshot().libraryTracks).toEqual([]);
  });

  it('handles search success, partial errors, cancellation, and stale results', async () => {
    const slowArchive: MusicSourceAdapter = {
      id: 'archive',
      name: 'Archive',
      description: 'mock',
      capabilities: {
        canSearch: true,
        canDiscover: true,
        canStream: true,
        canDownload: false,
        requiresAuthConfig: false,
        supportsLocalImport: false,
      },
      getStatus: () => 'ready',
      search: ({ query, signal }: SearchQuery): Promise<SearchResult> =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            resolve({
              sourceId: 'archive',
              tracks: [makeTrack(query)],
              total: 1,
              page: 1,
              pageSize: 10,
              hasMore: false,
            });
          }, query === 'old' ? 50 : 5);
          signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
          }, { once: true });
        }),
    };
    const failingJamendo: MusicSourceAdapter = {
      id: 'jamendo',
      name: 'Jamendo',
      description: 'mock',
      capabilities: {
        canSearch: true,
        canDiscover: true,
        canStream: true,
        canDownload: false,
        requiresAuthConfig: true,
        supportsLocalImport: false,
      },
      getStatus: () => 'ready',
      search: async () => {
        throw createSourceError('jamendo', 'rate_limited', 'Rate limit hit', { retryable: true });
      },
    };
    sourceManager.registerSource(slowArchive);
    sourceManager.registerSource(failingJamendo);

    const oldSearch = store.search('old');
    const newSearch = store.search('new');
    await Promise.all([oldSearch, newSearch]);

    const snap = store.getSnapshot();
    expect(snap.searchResults.map((t) => t.id)).toEqual(['new']);
    expect(snap.discoveryErrors).toHaveLength(1);
    expect(snap.discoveryErrors[0]?.code).toBe('rate_limited');
    expect(snap.searchLoading).toBe(false);

    store.clearSearchResults();
    expect(store.getSnapshot().searchResults).toEqual([]);
  });

  it('persists favorites, playlists, and rejects failed writes without falsifying state', async () => {
    await store.init();
    const track = makeTrack('fav-1');

    expect(await store.toggleFavorite(track.id)).toBe(true);
    expect(store.getSnapshot().favorites).toEqual(['fav-1']);

    const pl = await store.createPlaylist('Night Drive', 'Late listening');
    expect(store.getSnapshot().playlists).toHaveLength(1);

    await store.addTrackToPlaylist(pl.id, track);
    expect(store.getSnapshot().playlists[0]?.trackIds).toEqual(['fav-1']);

    await store.renamePlaylist(pl.id, 'Night Drive II');
    expect(store.getSnapshot().playlists[0]?.name).toBe('Night Drive II');

    // Simulate persistence failure — state must NOT falsely update
    vi.spyOn(db, 'removeFavorite').mockRejectedValueOnce(new Error('Disk full'));
    await expect(store.toggleFavorite(track.id)).rejects.toThrow('Disk full');
    expect(store.getSnapshot().favorites).toEqual(['fav-1']);
    expect(store.getSnapshot().storageError).toContain('Disk full');

    await store.removeTrackFromPlaylist(pl.id, track.id);
    expect(store.getSnapshot().playlists[0]?.trackIds).toEqual([]);

    await store.deletePlaylist(pl.id);
    expect(store.getSnapshot().playlists).toEqual([]);
  });

  it('deduplicates rapid history entries and clears history', async () => {
    await store.init();
    const track = makeTrack('h1');
    await store.recordPlaybackHistory(track, 1000);
    await store.recordPlaybackHistory(track, 2000); // within 10s dedupe window
    expect(store.getSnapshot().history).toHaveLength(1);

    await store.recordPlaybackHistory(track, 20000);
    expect(store.getSnapshot().history).toHaveLength(2);

    await store.clearHistory();
    expect(store.getSnapshot().history).toEqual([]);
  });

  it('validates settings before applying or persisting and cleans up on dispose', async () => {
    await store.init();
    await expect(store.setVolume(2)).rejects.toThrow(RangeError);
    await expect(store.setPlaybackRate(0)).rejects.toThrow(RangeError);

    const listener = vi.fn();
    store.subscribe(listener);
    store.dispose();
    store.setActiveView('playlists');
    expect(listener).not.toHaveBeenCalled();
  });

  it('reports importing, imported, skipped, and failed counts reactively', async () => {
    await store.init();
    const good = new File([new Uint8Array(64)], 'Store - Good.mp3', { type: 'audio/mpeg' });
    const bad = new File(['text'], 'Store - Bad.txt', { type: 'text/plain' });
    const result = await store.importLocalFiles([good, bad, good]);

    expect(result.tracks).toHaveLength(1);
    expect(result.skipped).toBe(1);
    expect(result.errors).toHaveLength(1);
    const snap = store.getSnapshot();
    expect(snap.libraryImport).toMatchObject({ status: 'error', imported: 1, skipped: 1, failed: 1 });
    expect(snap.libraryImport.errors[0]?.code).toBe('unsupported');
    expect(snap.libraryTracks).toHaveLength(1);
    expect(snap.localTrackAccess[snap.libraryTracks[0]!.id]).toBe('ready');
  });

  it('imports through file and directory pickers and ignores picker cancellation', async () => {
    await store.init();
    const wav = new File([new Uint8Array(64)], 'Picker - Song.wav', { type: 'audio/wav' });
    const pickSpy = vi.spyOn(localAdapter, 'pickFiles');

    pickSpy.mockImplementation(async () => localAdapter.importFiles([wav]));
    await store.pickLocalFiles();
    expect(pickSpy).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().libraryImport).toMatchObject({ status: 'done', imported: 1, skipped: 0, failed: 0 });
    expect(store.getSnapshot().libraryTracks).toHaveLength(1);

    pickSpy.mockRejectedValueOnce(createSourceError('local', 'aborted', 'File selection was cancelled.', { retryable: false }));
    expect(await store.pickLocalFiles()).toBeNull();
    expect(store.getSnapshot().libraryImport.status).toBe('idle');
    expect(store.getSnapshot().libraryLoading).toBe(false);

    const fileHandle = {
      kind: 'file' as const,
      name: 'Dir - File.wav',
      getFile: async () => new File([new Uint8Array(16)], 'Dir - File.wav', { type: 'audio/wav' }),
      queryPermission: async () => 'granted' as PermissionState,
      requestPermission: async () => 'granted' as PermissionState,
    };
    Object.defineProperty(globalThis, 'showDirectoryPicker', {
      value: vi.fn().mockResolvedValue({
        values: () => (async function* () {
          yield fileHandle;
        })(),
      }),
      configurable: true,
      writable: true,
    });
    vi.spyOn(db, 'saveFileHandle').mockResolvedValue({
      localFileId: 'mock',
      handle: {} as never,
      savedAt: Date.now(),
    });
    try {
      await store.pickLocalDirectory();
      expect(store.getSnapshot().libraryImport).toMatchObject({ status: 'done', imported: 1 });
      expect(store.getSnapshot().libraryTracks).toHaveLength(2);
    } finally {
      delete (globalThis as { showDirectoryPicker?: unknown }).showDirectoryPicker;
    }
  });

  it('marks restored tracks as needing permission and restores access on request', async () => {
    const track = makeTrack('local-reload', {
      sourceId: 'local',
      externalId: 'lf-reload',
      localFileId: 'lf-reload',
      streamUrl: undefined,
    });
    await db.addTrack(track);
    const handle = {
      name: 'reload.wav',
      kind: 'file' as const,
      getFile: vi.fn().mockResolvedValue(new File([new Uint8Array(8)], 'reload.wav', { type: 'audio/wav' })),
      queryPermission: vi.fn().mockResolvedValue('prompt' as PermissionState),
      requestPermission: vi.fn().mockResolvedValue('granted' as PermissionState),
    };
    vi.spyOn(db, 'getFileHandle').mockResolvedValue(handle);

    await store.init();
    expect(store.getSnapshot().localTrackAccess[track.id]).toBe('needs_permission');

    expect(await store.restoreLocalTrackAccess(track.id)).toBe('ready');
    expect(handle.requestPermission).toHaveBeenCalledWith({ mode: 'read' });
    expect(store.getSnapshot().localTrackAccess[track.id]).toBe('ready');
  });

  it('removes local tracks with their stored handle, session file, and object URL', async () => {
    await store.init();
    const file = new File([new Uint8Array(64)], 'Remove - Me.wav', { type: 'audio/wav' });
    const result = await store.importLocalFiles([file]);
    const track = result.tracks[0]!;
    await db.saveFileHandle(track.localFileId!, {
      name: file.name,
      kind: 'file',
    } as never);
    const url = await localAdapter.resolvePlayableUrl(track);
    const revokeSpy = vi.spyOn(localAdapter, 'revokeObjectUrl');

    expect(await store.removeLibraryTrack(track.id)).toBe(true);
    expect(revokeSpy).toHaveBeenCalledWith(track.localFileId);
    expect(url).toMatch(/^blob:noir-store\//);
    expect(await db.getTrack(track.id)).toBeNull();
    expect(await db.getFileHandle(track.localFileId!)).toBeNull();
    expect(store.getSnapshot().libraryTracks).toEqual([]);
    expect(store.getSnapshot().localTrackAccess[track.id]).toBeUndefined();
  });
});
